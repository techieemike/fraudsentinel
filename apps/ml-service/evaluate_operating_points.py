"""Fixed-model diagnostics at the unchanged40/70/90 operating points; no tuning."""
import json
import numpy as np
import xgboost as xgb
from enterprise_model import DIRECTORY, calibrate, dataset, evaluate, forward, tabular
from enterprise_server import Engine


def main():
    engine=Engine();meta=engine.manifest['datasetSplits'][-1]
    root,graph,labels,actual=dataset(meta['seed'],meta['rows'],4)
    assert actual['data_sha256']==meta['data_sha256'],'Evaluation data changed'
    features=tabular(root,graph)
    probabilities=np.column_stack([calibrate(engine.manifest['calibration'][0],engine.light.predict(features,num_threads=1)),calibrate(engine.manifest['calibration'][1],engine.boost.predict(xgb.DMatrix(features))),calibrate(engine.manifest['calibration'][2],forward(engine.sage,root,graph))])
    selected=probabilities@engine.manifest['weights'];result={}
    for name,values in [('lightgbm',probabilities[:,0]),('xgboost',probabilities[:,1]),('graphsage',probabilities[:,2]),('selected',selected)]:
        result[name]={}
        for threshold in [.4,.7,.9]:
            detected=values>=threshold;tp=int((detected&(labels==1)).sum());fp=int((detected&(labels==0)).sum());fn=int((~detected&(labels==1)).sum());tn=int((~detected&(labels==0)).sum())
            result[name][str(int(threshold*100))]={'precision':tp/max(1,tp+fp),'recall':tp/max(1,tp+fn),'f1':2*tp/max(1,2*tp+fp+fn),'truePositive':tp,'falsePositive':fp,'falseNegative':fn,'trueNegative':tn}
    report={'domain':'same held-out synthetic cohort; diagnostic only, no model/weight/threshold changes','version':engine.manifest['version'],'testDataSha256':meta['data_sha256'],'operatingPoints':result}
    filename=DIRECTORY/'operating-points.json'
    if filename.exists():raise RuntimeError('Diagnostic already exists; preserve it instead of overwriting')
    filename.write_text(json.dumps(report,indent=2),encoding='utf8');print(json.dumps({'selectedOperatingPoints':result['selected']}))


if __name__=='__main__':main()
