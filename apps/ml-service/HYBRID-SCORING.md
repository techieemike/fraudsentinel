# Synthetic model training and scoring

From the repository root, train and evaluate with:

```powershell
uv run --no-project --python 3.11 --with numpy==2.2.6 --with scikit-learn==1.6.1 python apps/ml-service/hybrid_model.py
uv run --no-project --python 3.11 --with numpy==2.2.6 --with scikit-learn==1.6.1 python -B -m unittest discover -s apps/ml-service -p test_hybrid_server.py
uv run --no-project --python 3.11 --with numpy==2.2.6 --with scikit-learn==1.6.1 python apps/ml-service/hybrid_server.py
```

The service listens on loopback port 8000. Point the development worker's
`FRAUD_SCORER_URL` at `http://127.0.0.1:8000/score`. Check `GET /health`
for the loaded version. This loopback service is intended for local development.

The tabular model is logistic regression. The NumPy GNN learns a nonlinear
combination of a root transaction's features and a mean message from earlier
related transactions. Separate synthetic train, validation, and test sets contain
disjoint ego graphs. The label is generated independently from any inference
request and used only to generate synthetic observations and supervise training.
Calibration and the fusion weight use validation samples. The held-out results
are in `hybrid-evaluation.json`.

The worker builds context from up to five earlier transactions per relationship:
merchant, account, device, and opaque IP/network identifier. Each lookup shares
the event tenant and currency, and separates synthetic from regular history.
Evaluation measures the synthetic task only.
With no history the scorer returns the calibrated tabular probability and a null
graph probability. Explanations compare each model against a reference input.
They describe model behavior and do not establish fraud causation.

The CLI samples synthetic fraud labels at the configured prevalence and uses
coordinated shared-device/network and amount-anomaly scenarios for positive
examples. Set `FRAUDSENTINEL_LABELS_PATH` to record accepted-event ground truth
locally in JSON Lines. Inference receives neither the label nor the scenario.
The synthetic label rate does not establish the expected rates of MEDIUM and
HIGH decisions. Representative temporal evaluation is required before release.
