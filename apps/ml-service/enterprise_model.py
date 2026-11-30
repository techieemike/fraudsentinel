"""CPU LightGBM, XGBoost and trained relation-aware GraphSAGE mean aggregation.

Synthetic evaluation only. Split entities and timestamps are disjoint. Labels
are sampled after prediction-time features/history have been constructed.
No labels, identifiers, split names or scenario names are model inputs.
"""
import hashlib
import json
from collections import defaultdict, deque
from datetime import datetime, timezone
from pathlib import Path
from time import perf_counter

import lightgbm as lgb
import numpy as np
import xgboost as xgb
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (average_precision_score, brier_score_loss,
    confusion_matrix, f1_score, precision_score, recall_score, roc_auc_score)

DIRECTORY = Path(__file__).with_name("artifacts-v3-1")
RELATIONS = ("merchant", "accountId", "deviceId", "networkId")
FEATURES = ["log_amount", "utc_night"] + [r+"_mean_log_amount" for r in RELATIONS] + [r+"_history_count_capped_5" for r in RELATIONS]
VERSION = "synthetic-trees-graphsage-v3.1"


def sigmoid(x):
    return 1 / (1 + np.exp(-np.clip(x, -35, 35)))


def tabular(root, neighbors):
    mask = np.isfinite(neighbors)
    counts = mask.sum(axis=2)
    means = np.nan_to_num(neighbors).sum(axis=2) / np.maximum(counts, 1)
    return np.column_stack([root, means, counts/5])


def dataset(seed, count, month):
    rng = np.random.default_rng(seed)
    histories = defaultdict(lambda: deque(maxlen=5))
    populations = [24, 350, 100, 90]
    risks = [rng.beta(1, 6, size=n) for n in populations]
    rings = rng.random(populations[1]) < .035
    roots, graphs, labels = [], [], []
    start = datetime(2026, month, 1, tzinfo=timezone.utc).timestamp()
    for index in range(count):
        ids = [int(rng.integers(n)) for n in populations]
        # Cohesive account/device/network neighbourhoods, occasionally shared.
        if rng.random() < .8:
            ids[2] = ids[1] % populations[2]
            ids[3] = ids[1] % populations[3]
        ring = float(rings[ids[1]])
        if ring and rng.random()<.9:
            ids[2] = ids[1]%2
            ids[3] = ids[1]%2
        latent = .25*risks[0][ids[0]] + .2*risks[1][ids[1]] + .3*risks[2][ids[2]] + .25*risks[3][ids[3]]
        timestamp = start + index*45
        night = float((timestamp % 86400)/3600 < 5)
        log_amount = rng.normal(4.8+1.2*latent+1.7*ring, .85)
        root = np.array([(log_amount-5)/1.3, night])
        graph = np.full((4, 5), np.nan)
        for relation, entity in enumerate(ids):
            previous = list(histories[(relation, entity)])
            assert all(t < timestamp for t, _ in previous)
            if previous:
                graph[relation, :len(previous)] = [a for _, a in previous]
        # Unobserved latent risk plus observable behaviour; irreducible noise.
        probability = float(sigmoid(-7.2 + 2.5*latent + 7.2*ring + 1.5*root[0] + .8*night))
        label = int(rng.random() < probability)
        roots.append(root); graphs.append(graph); labels.append(label)
        for relation, entity in enumerate(ids):
            histories[(relation, entity)].append((timestamp, root[0]))
    root, graph, y = np.asarray(roots), np.asarray(graphs), np.asarray(labels)
    metadata = {"seed":seed,"rows":count,"positive_rows":int(y.sum()),"prevalence":float(y.mean()),
        "entity_namespace":f"split-{seed}","first_timestamp":start,"last_timestamp":start+(count-1)*45,
        "data_sha256":hashlib.sha256(root.tobytes()+np.nan_to_num(graph).tobytes()+y.tobytes()).hexdigest()}
    return root, graph, y, metadata


def forward(parameters, root, neighbors, cache=False):
    # First layer learns historical transaction-node embeddings. Relation means
    # pass messages through merchant/account/device/network entity nodes. The
    # root layer concatenates these inductive messages with root attributes.
    wn, bn, wr, br, wo, bo = parameters
    mask = np.isfinite(neighbors)
    values = np.nan_to_num(neighbors)
    encoded = np.tanh(values[..., None]*wn + bn)
    encoded *= mask[..., None]
    counts = np.maximum(mask.sum(axis=2), 1)
    messages = encoded.sum(axis=2)/counts[..., None]
    joined = np.column_stack([root, messages.reshape(len(root), -1), mask.sum(axis=2)/5])
    hidden = np.tanh(joined @ wr + br)
    probability = sigmoid(hidden @ wo + bo)
    return (probability, (mask, values, encoded, counts, joined, hidden)) if cache else probability


def fit_graph(root, neighbors, labels):
    rng = np.random.default_rng(110)
    parameters = [rng.normal(0,.2,8), np.zeros(8), rng.normal(0,.15,(38,16)), np.zeros(16), rng.normal(0,.15,16), np.asarray(-3.)]
    first = [np.zeros_like(p) for p in parameters]; second = [np.zeros_like(p) for p in parameters]
    step = 0
    for _ in range(35):
        for indexes in np.array_split(rng.permutation(len(labels)), max(1,len(labels)//256)):
            step += 1
            probability, (mask, values, encoded, counts, joined, hidden) = forward(parameters, root[indexes], neighbors[indexes], True)
            delta = (probability-labels[indexes])/len(indexes)
            dh = delta[:,None]*parameters[4]*(1-hidden**2)
            djoined = dh @ parameters[2].T
            dm = djoined[:,2:34].reshape(-1,4,8)
            de = dm[:,:,None,:]/counts[:,:,None,None]
            de = de*mask[...,None]*(1-encoded**2)
            gradients = [(de*values[...,None]).sum(axis=(0,1,2)),de.sum(axis=(0,1,2)),joined.T@dh,dh.sum(axis=0),hidden.T@delta,np.asarray(delta.sum())]
            for i, gradient in enumerate(gradients):
                first[i] = .9*first[i]+.1*gradient; second[i] = .999*second[i]+.001*gradient**2
                parameters[i] -= .003*(first[i]/(1-.9**step))/(np.sqrt(second[i]/(1-.999**step))+1e-8)
    return parameters


def calibrator(probability, labels):
    logits = np.log(np.clip(probability,1e-7,1-1e-7)/np.clip(1-probability,1e-7,1)).reshape(-1,1)
    model = LogisticRegression(C=10).fit(logits,labels)
    return [float(model.coef_[0,0]),float(model.intercept_[0])]


def calibrate(parameters, probability):
    p = np.clip(probability,1e-7,1-1e-7)
    return sigmoid(parameters[0]*np.log(p/(1-p))+parameters[1])


def evaluate(y, probability):
    predicted = probability >= .4
    return {"precision":float(precision_score(y,predicted,zero_division=0)),"recall":float(recall_score(y,predicted,zero_division=0)),
        "f1":float(f1_score(y,predicted,zero_division=0)),"pr_auc":float(average_precision_score(y,probability)),"roc_auc":float(roc_auc_score(y,probability)),
        "brier":float(brier_score_loss(y,probability)),"confusion_matrix":confusion_matrix(y,predicted,labels=[0,1]).tolist(),
        "routing_40_70_90":{"LOW":int((probability<.4).sum()),"MEDIUM":int(((probability>=.4)&(probability<.7)).sum()),"HIGH":int(((probability>=.7)&(probability<.9)).sum()),"CRITICAL":int((probability>=.9).sum())},
        "calibration_bins":[{"count":int(mask.sum()),"predicted":float(probability[mask].mean()),"observed":float(y[mask].mean())} for lower,upper in zip([0,.05,.2,.4,.7,.9],[.05,.2,.4,.7,.9,1.01]) if (mask:=(probability>=lower)&(probability<upper)).any()]}


def train():
    DIRECTORY.mkdir(exist_ok=True)
    if (DIRECTORY/'manifest.json').exists():
        raise RuntimeError('Versioned artifact already exists; choose a new artifact directory rather than overwriting it.')
    splits = [dataset(110,12000,1),dataset(111,4000,2),dataset(112,4000,3),dataset(113,6000,4)]
    root, graph, y, _ = splits[0]; features = tabular(root,graph)
    light = lgb.LGBMClassifier(n_estimators=100,num_leaves=12,min_child_samples=35,learning_rate=.05,n_jobs=2,verbosity=-1,random_state=110).fit(features,y)
    boost = xgb.XGBClassifier(n_estimators=100,max_depth=3,min_child_weight=12,learning_rate=.05,n_jobs=2,random_state=110).fit(features,y)
    sage = fit_graph(root,graph,y)
    def raw(split):
        r,g,_,_ = split; x = tabular(r,g)
        return np.column_stack([light.booster_.predict(x),boost.predict_proba(x)[:,1],forward(sage,r,g)])
    calibration_raw = raw(splits[1]); calibration = [calibrator(calibration_raw[:,i],splits[1][2]) for i in range(3)]
    selected_raw = raw(splits[2]); selected = np.column_stack([calibrate(calibration[i],selected_raw[:,i]) for i in range(3)])
    candidates = {"lightgbm":[1,0,0],"xgboost":[0,1,0],"graphsage":[0,0,1],"tabular":[.5,.5,0],"equal":[1/3]*3,"experimental_30_30_40":[.3,.3,.4],"tabular_emphasis":[.45,.45,.1],"graph_emphasis":[.15,.15,.7]}
    grid = [[a/10,b/10,(10-a-b)/10] for a in range(11) for b in range(11-a)]
    optimal = min(grid,key=lambda weights:brier_score_loss(splits[2][2],selected@weights))
    candidates['validation_optimized'] = optimal
    fallback_weights = min([[w,1-w,0] for w in np.linspace(0,1,21)],key=lambda weights:brier_score_loss(splits[2][2],selected@weights))
    # Sparse-history fallback has its own held-out calibration and selection.
    cold_cal_x = tabular(splits[1][0],np.full_like(splits[1][1],np.nan))
    cold_cal_raw = [light.booster_.predict(cold_cal_x),boost.predict_proba(cold_cal_x)[:,1]]
    fallback_calibration = [calibrator(p,splits[1][2]) for p in cold_cal_raw]
    cold_val_x = tabular(splits[2][0],np.full_like(splits[2][1],np.nan))
    cold_selected = np.column_stack([calibrate(fallback_calibration[0],light.booster_.predict(cold_val_x)),calibrate(fallback_calibration[1],boost.predict_proba(cold_val_x)[:,1]),np.zeros(len(cold_val_x))])
    fallback_weights = min([[w,1-w,0] for w in np.linspace(0,1,21)],key=lambda weights:brier_score_loss(splits[2][2],cold_selected@weights))
    test_raw = raw(splits[3]); test = np.column_stack([calibrate(calibration[i],test_raw[:,i]) for i in range(3)])
    cold_root,cold_graph,cold_labels,_ = splits[3]
    cold_graph = np.full_like(cold_graph,np.nan)
    cold_x = tabular(cold_root,cold_graph)
    cold = np.column_stack([calibrate(fallback_calibration[0],light.booster_.predict(cold_x)),calibrate(fallback_calibration[1],boost.predict_proba(cold_x)[:,1]),np.zeros(len(cold_labels))])
    light.booster_.save_model(str(DIRECTORY/'lightgbm.txt')); boost.save_model(DIRECTORY/'xgboost.json')
    (DIRECTORY/'graphsage.json').write_text(json.dumps([p.tolist() for p in sage]),encoding='utf8')
    manifest = {"version":VERSION,"training":"synthetic only; no real-world validation","features":FEATURES,"relations":RELATIONS,"calibration":calibration,"fallbackCalibration":fallback_calibration,"weights":optimal,"fallbackWeights":fallback_weights,"selectionMetric":"validation Brier score","datasetSplits":[s[3] for s in splits]}
    report = {"version":VERSION,"limitation":"Synthetic entity-disjoint chronological cohorts; not evidence of real-world effectiveness. Graph attribution is relation ablation, not causal proof.","splits":manifest['datasetSplits'],"validation":{name:evaluate(splits[2][2],selected@w) for name,w in candidates.items()},"test":{name:evaluate(splits[3][2],test@w) for name,w in candidates.items()},"selectedWeights":optimal,"fallbackWeights":fallback_weights,"cold_start_test":evaluate(cold_labels,cold@fallback_weights)}
    timings = {name:[] for name in ['lightgbm','xgboost','graphsage']}
    for i in range(100):
        r,g = cold_root[i:i+1],splits[3][1][i:i+1]; x = tabular(r,g)
        for name,call in [('lightgbm',lambda:light.booster_.predict(x,num_threads=1)),('xgboost',lambda:boost.predict_proba(x)),('graphsage',lambda:forward(sage,r,g))]:
            started=perf_counter();call();timings[name].append((perf_counter()-started)*1000)
    report['single_inference_ms'] = {name:{'p50':float(np.percentile(values,50)),'p95':float(np.percentile(values,95))} for name,values in timings.items()}
    (DIRECTORY/'manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf8')
    (DIRECTORY/'evaluation.json').write_text(json.dumps(report,indent=2),encoding='utf8')
    print(json.dumps({"trained":VERSION,"weights":optimal,"fallbackWeights":fallback_weights,"test":report['test']['validation_optimized'],"latency":report['single_inference_ms']}))


if __name__ == '__main__':
    train()
