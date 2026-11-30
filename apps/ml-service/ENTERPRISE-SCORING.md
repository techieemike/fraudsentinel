# Three-model scoring

`enterprise_model.py` trains genuine LightGBM 4.6.0, XGBoost 3.0.5 and a NumPy
GraphSAGE mean-aggregation network. The graph network learns historical
transaction-node embeddings, aggregates bounded prior transaction neighbours
through merchant/account/device/network relationships, and trains root
classification layers by minibatch backpropagation with Adam. It is inductive:
entity IDs and learned per-entity lookup embeddings are never inputs.

This is **synthetic-only validation**, not a real-world fraud performance claim.
The first `artifacts-v3` experiment had zero recall at40 because its generator
provided insufficient observable signal. Its artifacts are retained. The
separate `artifacts-v3-1` experiment adds coordinated shared-device/network rings.
Generator revision followed that diagnostic; the results remain simulation
development evidence and require independent representative external validation.

Four chronological, entity-disjoint cohorts provide12000 training,4000
calibration,4000 ensemble-selection and6000 final test transactions. Histories
are read before adding each transaction and have strictly earlier timestamps.
Labels are sampled after feature construction and never enter histories.
Disjoint entity namespaces prevent identity overlap. No future edges or labels
are supplied to inference. The feature contract includes log amount, UTC night,
prior mean log amounts and history counts capped at five per relation. Counts
are not advertised as complete hourly velocity. Amount distributions are NGN
synthetic distributions; deployment to other currencies/populations requires
representative retraining/validation.

Calibration uses its own cohort. All requested independent/combined candidates
are compared on selection and final test data. Selection minimizes validation
Brier score over nonnegative weights summing to one, without adjusting the
40/70/90 routing defaults. Selected weights: LightGBM60%, XGBoost0%, GraphSAGE40%.
XGBoost remains independently trained and evaluated; a three-positive-weight
ensemble is not imposed when selection does not justify it. Final synthetic
test: precision0.85965, recall0.88288, F1 0.87111, PR-AUC0.90359,
ROC-AUC0.98696. GraphSAGE-only PR-AUC is slightly higher; improvements over
simpler models are modest and not established statistically or externally.

Sparse-history inference uses separately calibrated and selected tabular
fallback (LightGBM25%, XGBoost75%). Its synthetic cold-start test recall is only
0.36036 and PR-AUC0.42928. This operational limitation must remain visible;
missing history does not justify fabricating graph confidence or lowering the
agreed defaults. See the full confusion matrices, calibration bins, routing,
candidate comparisons, split hashes and measured CPU latency in
`artifacts-v3-1/evaluation.json`.

`enterprise_server.py` serves loopback8001 by default, preserving legacy8000.
It returns individual calibrated model probabilities, effective weights,
fallback reason, versioned measured inputs, model latency, total inference
latency and optional explanation latency. Native LightGBM/XGBoost TreeSHAP
contributions sum to each model's **uncalibrated margin**, checked at runtime.
These are not additive contributions to the calibrated hybrid probability.
Graph attribution removes one actual relationship neighbourhood at a time and
measures calibrated probability differences. These are associations, not causal
claims. Optional explanation failure returns UNAVAILABLE with the valid score.

PowerShell (uv keeps dependencies outside the project):

```powershell
uv run --no-project --python 3.11 --with-requirements requirements.txt python -B -m unittest -v test_enterprise_model.py
uv run --no-project --python 3.11 --with-requirements requirements.txt python -B enterprise_server.py
```

For retraining, choose a new version/directory before running
`enterprise_model.py`; existing versioned artifacts are intentionally not
overwritten. Preserve datasets/provenance and re-evaluate all candidates.

References: [LightGBM API](https://lightgbm.readthedocs.io/en/stable/Python-API.html),
[XGBoost prediction](https://xgboost.readthedocs.io/en/stable/prediction.html),
[GraphSAGE](https://snap.stanford.edu/graphsage/).
