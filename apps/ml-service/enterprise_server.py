"""Versioned inference with native TreeSHAP and measured graph relation ablations."""
import json
import math
import hmac
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from os import environ
from time import perf_counter

import lightgbm as lgb
import numpy as np
import xgboost as xgb

from enterprise_model import DIRECTORY, FEATURES, RELATIONS, calibrate, forward, tabular


class Engine:
    def __init__(self, directory=DIRECTORY):
        self.manifest = json.loads((directory/'manifest.json').read_text())
        self.light = lgb.Booster(model_file=str(directory/'lightgbm.txt'))
        self.boost = xgb.Booster(); self.boost.load_model(directory/'xgboost.json'); self.boost.set_param({'nthread':1})
        self.sage = [np.asarray(value) for value in json.loads((directory/'graphsage.json').read_text())]

    def inputs(self, payload):
        if not isinstance(payload,dict) or isinstance(payload.get('amount'),bool):
            raise ValueError('Invalid transaction')
        amount = float(payload['amount'])
        timestamp = datetime.fromisoformat(payload['timestamp'].replace('Z','+00:00'))
        if not math.isfinite(amount) or not 0 < amount < 1e16 or timestamp.utcoffset() is None:
            raise ValueError('Invalid transaction')
        hour = timestamp.astimezone(timezone.utc).hour
        root = np.array([[(math.log(amount)-5)/1.3,float(hour<5)]])
        graph = payload.get('graph',{})
        if not isinstance(graph,dict) or set(graph)-set(RELATIONS):
            raise ValueError('Invalid relationships')
        neighbors = np.full((1,4,5),np.nan)
        for index,relation in enumerate(RELATIONS):
            values = graph.get(relation,[])
            if not isinstance(values,list) or len(values)>5 or any(isinstance(v,bool) for v in values):
                raise ValueError('Invalid relationship history')
            values = np.asarray(values,dtype=float)
            if values.shape!=(len(values),) or not np.all(np.isfinite(values)&(values>0)&(values<1e16)):
                raise ValueError('Invalid relationship history')
            neighbors[0,index,:len(values)] = (np.log(values)-5)/1.3
        return root,neighbors

    def explain(self, root, neighbors, features, matrix, graph_probability):
        light = self.light.predict(features,pred_contrib=True,num_threads=1)[0]
        boost = self.boost.predict(matrix,pred_contribs=True)[0]
        light_margin = float(self.light.predict(features,raw_score=True,num_threads=1)[0])
        boost_margin = float(self.boost.predict(matrix,output_margin=True)[0])
        # Check the actual additive TreeSHAP identities, never relabel heuristics.
        if not np.isclose(light.sum(),light_margin,atol=1e-4) or not np.isclose(boost.sum(),boost_margin,atol=1e-4):
            raise RuntimeError('Attribution consistency failure')
        trees = {name:{'method':'native TreeSHAP','units':'uncalibrated log-odds','baseValue':float(values[-1]),'contributions':dict(zip(FEATURES,map(float,values[:-1])))} for name,values in [('lightgbm',light),('xgboost',boost)]}
        graph = {'method':'relation removal ablation','units':'calibrated probability difference','relations':{}}
        if graph_probability is not None:
            for index,relation in enumerate(RELATIONS):
                count = int(np.isfinite(neighbors[0,index]).sum())
                if count:
                    removed = neighbors.copy(); removed[:,index,:] = np.nan
                    reference = float(calibrate(self.manifest['calibration'][2],forward(self.sage,root,removed))[0])
                    graph['relations'][relation] = {'priorTransactionCount':count,'probabilityDelta':graph_probability-reference}
        return {'status':'AVAILABLE','version':'treeshap-relation-ablation-v1','models':trees,'graph':graph,'caveat':'Model associations and ablations are not proof of fraud or causal effects.'}

    def score(self, payload):
        started = perf_counter(); root,neighbors = self.inputs(payload)
        features = tabular(root,neighbors); matrix = xgb.DMatrix(features,nthread=1)
        has_graph = bool(np.isfinite(neighbors).any())
        probabilities = []; timings = {}
        for index,(name,call) in enumerate([
            ('lightgbm',lambda:self.light.predict(features,num_threads=1)),
            ('xgboost',lambda:self.boost.predict(matrix)),
            ('graphsage',lambda:forward(self.sage,root,neighbors))]):
            if index==2 and not has_graph:
                probabilities.append(0.);timings[name]=None;continue
            before = perf_counter()
            calibration = self.manifest['calibration'][index] if has_graph or index==2 else self.manifest['fallbackCalibration'][index]
            probabilities.append(float(calibrate(calibration,call())[0]))
            timings[name] = (perf_counter()-before)*1000
        weights = self.manifest['weights'] if has_graph else self.manifest['fallbackWeights']
        graph_probability = probabilities[2] if has_graph else None
        score = float(np.dot(weights,probabilities))*100
        tabular_probability = float(np.dot(self.manifest['fallbackWeights'],probabilities))
        inference_ms = (perf_counter()-started)*1000
        before = perf_counter()
        try:
            evidence = self.explain(root,neighbors,features,matrix,graph_probability)
            ranked = sorted(evidence['models']['lightgbm']['contributions'].items(),key=lambda item:abs(item[1]),reverse=True)[:2]
            explanation = 'LightGBM TreeSHAP strongest associations: '+', '.join(f'{name} {value:+.3f} log-odds' for name,value in ranked)+'. '
            explanation += 'Related earlier transactions: '+', '.join(f'{name} {int(np.isfinite(neighbors[0,i]).sum())}' for i,name in enumerate(RELATIONS))+'.'
        except Exception:
            # Optional attribution failure does not discard a valid prediction.
            evidence = {'status':'UNAVAILABLE','version':'treeshap-relation-ablation-v1','reason':'ATTRIBUTION_UNAVAILABLE'}
            explanation = 'Model explanation unavailable; review measured inputs and model probabilities.'
        return {'score':score,'version':self.manifest['version'],'tabularProbability':tabular_probability,'graphProbability':graph_probability,
            'explanation':explanation,'explanationEvidence':evidence,'explanationMs':(perf_counter()-before)*1000,
            'modelProbabilities':dict(zip(['lightgbm','xgboost','graphsage'],[probabilities[0],probabilities[1],graph_probability])),
            'ensembleWeights':dict(zip(['lightgbm','xgboost','graphsage'],weights)),
            'fallbackReason':None if has_graph else 'NO_PRIOR_RELATIONSHIPS',
            'inputFeatures':dict(zip(FEATURES,map(float,features[0]))),'inferenceMs':inference_ms,'modelInferenceMs':timings,
            'trainingDomain':'synthetic NGN amounts and chronological relationship histories; real-world validation pending'}


def serve():
    key=environ.get('FRAUD_SCORER_API_KEY','')
    if environ.get('NODE_ENV')=='production' and len(key)<32:
        raise RuntimeError('Production scoring requires a service authentication key.')
    engine = Engine()
    class Handler(BaseHTTPRequestHandler):
        disable_nagle_algorithm=True
        def log_message(self,*args):
            pass  # Never log payloads or identifiers.
        def reply(self,status,body):
            encoded = json.dumps(body,allow_nan=False).encode()
            self.send_response(status); self.send_header('Content-Type','application/json'); self.send_header('Content-Length',str(len(encoded))); self.end_headers(); self.wfile.write(encoded)
        def do_GET(self):
            self.reply(200,{'status':'ok','version':engine.manifest['version'],'syntheticTraining':True,'weights':engine.manifest['weights'],'fallbackWeights':engine.manifest['fallbackWeights']}) if self.path=='/health' else self.reply(404,{'error':'Unknown route'})
        def do_POST(self):
            if key and not hmac.compare_digest(self.headers.get('Authorization',''),'Bearer '+key):
                self.reply(401,{'error':'Service authentication required'}); return
            if self.path!='/score':
                self.reply(404,{'error':'Unknown route'}); return
            try:
                length = int(self.headers.get('Content-Length',0))
                if not 0 < length <= 8192:
                    raise ValueError('Invalid request size')
                result = engine.score(json.loads(self.rfile.read(length)))
            except (ValueError,TypeError,KeyError,AttributeError,OverflowError):
                self.reply(400,{'error':'Invalid scoring input'}); return
            except Exception:
                self.reply(503,{'error':'Model inference unavailable'}); return
            self.reply(200,result)
    with ThreadingHTTPServer((environ.get('FRAUD_SCORER_HOST','127.0.0.1'),int(environ.get('FRAUD_SCORER_PORT','8001'))),Handler) as server:
        server.serve_forever()


if __name__=='__main__':
    serve()
