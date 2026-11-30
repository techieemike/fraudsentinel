"""Train and evaluate a tabular classifier and inductive mean-aggregation GNN."""

import json
from pathlib import Path
from time import perf_counter

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import (
    average_precision_score, brier_score_loss, confusion_matrix, f1_score,
    precision_score, recall_score, roc_auc_score,
)

ARTIFACT = Path(__file__).with_name("hybrid-model.json")
REPORT = Path(__file__).with_name("hybrid-evaluation.json")
RELATIONS = ("merchant", "accountId", "deviceId", "networkId")


def sigmoid(value):
    return 1 / (1 + np.exp(-np.clip(value, -40, 40)))


def simulate(seed, count):
    """Each row is a disjoint transaction ego graph with observed prior neighbors."""
    rng = np.random.default_rng(seed)
    labels = (rng.random(count) < 0.02).astype(int)
    amount = rng.normal(4.6 + 1.1 * labels, 1.0)
    night = (rng.random(count) < (0.15 + 0.24 * labels)).astype(float)
    shifts = np.array([0.20, 0.75, 1.45, 1.15])
    prior = rng.normal(4.6 + labels[:, None, None] * shifts, 1.3, (count, 5, len(RELATIONS)))
    observed = rng.random(prior.shape) < np.array([0.9, 0.7, 0.65, 0.5])
    prior = np.where(observed, (prior - 4.6) / 1.3, np.nan)
    return np.column_stack([(amount - 4.6) / 1.3, night]), (
        prior
    ), labels


def relation_messages(neighbors):
    counts = np.isfinite(neighbors).sum(axis=1)
    means = np.nansum(neighbors, axis=1) / np.maximum(counts, 1)
    return np.column_stack([means, counts / 5])


def fit_graph(root, neighbors, labels):
    rng = np.random.default_rng(110)
    root_weights = rng.normal(0, 0.25, (2, 8))
    neighbor_weights = rng.normal(0, 0.25, (2 * len(RELATIONS), 8))
    bias = np.zeros(8)
    output = rng.normal(0, 0.25, 8)
    intercept = -3.9
    aggregate = relation_messages(neighbors)
    for _ in range(300):
        hidden = np.tanh(root @ root_weights + aggregate @ neighbor_weights + bias)
        delta = (sigmoid(hidden @ output + intercept) - labels) / len(labels)
        hidden_delta = (delta[:, None] * output) * (1 - hidden**2)
        output -= 0.25 * (hidden.T @ delta)
        intercept -= 0.25 * delta.sum()
        root_weights -= 0.25 * (root.T @ hidden_delta)
        neighbor_weights -= 0.25 * (aggregate.T @ hidden_delta)
        bias -= 0.25 * hidden_delta.sum(axis=0)
    return [item.tolist() for item in (root_weights, neighbor_weights, bias, output, np.asarray(intercept))]


def graph_probability(model, root, neighbors):
    root_weights, neighbor_weights, bias, output, intercept = model
    hidden = np.tanh(root @ root_weights + relation_messages(neighbors) @ neighbor_weights + bias)
    return sigmoid(hidden @ output + intercept)


def tabular_probability(model, root):
    return sigmoid(root @ model["weights"] + model["intercept"])


def calibrate(parameters, probabilities):
    slope, intercept = parameters
    values = np.clip(probabilities, 1e-8, 1 - 1e-8)
    return sigmoid(slope * np.log(values / (1 - values)) + intercept)


def fit_calibration(probabilities, labels):
    values = np.clip(probabilities, 1e-8, 1 - 1e-8)
    logits = np.log(values / (1 - values)).reshape(-1, 1)
    estimator = LogisticRegression(C=100).fit(logits, labels)
    return [float(estimator.coef_[0, 0]), float(estimator.intercept_[0])]


def evaluate(labels, probability):
    predicted = probability >= 0.4
    tn, fp, fn, tp = confusion_matrix(labels, predicted).ravel()
    return {
        "pr_auc_average_precision": average_precision_score(labels, probability),
        "roc_auc": roc_auc_score(labels, probability),
        "brier_score": brier_score_loss(labels, probability),
        "precision_at_40": precision_score(labels, predicted, zero_division=0),
        "recall_at_40": recall_score(labels, predicted),
        "f1_at_40": f1_score(labels, predicted),
        "false_positive_rate_at_40": float(fp / (fp + tn)),
        "confusion_matrix_at_40": [int(tn), int(fp), int(fn), int(tp)],
        "routing_at_demonstration_defaults": {
            "low": int((probability < 0.4).sum()),
            "medium": int(((probability >= 0.4) & (probability < 0.7)).sum()),
            "high": int((probability >= 0.7).sum()),
            "fraud_classified_low": int(((probability < 0.4) & (labels == 1)).sum()),
            "genuine_classified_medium_or_high": int(((probability >= 0.4) & (labels == 0)).sum()),
        },
        "calibration_bins": [
            {
                "count": int(mask.sum()),
                "mean_probability": float(probability[mask].mean()),
                "observed_fraud_rate": float(labels[mask].mean()),
            }
            for lower, upper in zip([0, 0.05, 0.2, 0.4, 0.7], [0.05, 0.2, 0.4, 0.7, 1.01])
            if (mask := (probability >= lower) & (probability < upper)).any()
        ],
    }


def train():
    root, graph, labels = simulate(11, 12000)
    validation, validation_graph, validation_labels = simulate(12, 4000)
    test, test_graph, test_labels = simulate(13, 6000)
    estimator = LogisticRegression().fit(root, labels)
    forest = RandomForestClassifier(n_estimators=40, min_samples_leaf=25, random_state=110, n_jobs=1).fit(root, labels)
    tabular = {"weights": estimator.coef_[0].tolist(), "intercept": float(estimator.intercept_[0])}
    gnn = fit_graph(root, graph, labels)
    val_tab = tabular_probability(tabular, validation)
    val_gnn = graph_probability(gnn, validation, validation_graph)
    calibration = {
        "tabular": fit_calibration(val_tab, validation_labels),
        "graph": fit_calibration(val_gnn, validation_labels),
    }
    val_tab = calibrate(calibration["tabular"], val_tab)
    val_gnn = calibrate(calibration["graph"], val_gnn)
    weight = min(
        np.linspace(0, 1, 21),
        key=lambda w: brier_score_loss(validation_labels, w * val_gnn + (1 - w) * val_tab),
    )
    started = perf_counter()
    tab = calibrate(calibration["tabular"], tabular_probability(tabular, test))
    graph_scores = calibrate(calibration["graph"], graph_probability(gnn, test, test_graph))
    hybrid = weight * graph_scores + (1 - weight) * tab
    elapsed = perf_counter() - started
    timings = []
    for index in range(200):
        started = perf_counter()
        calibrate(calibration["tabular"], tabular_probability(tabular, test[index:index + 1]))
        calibrate(calibration["graph"], graph_probability(gnn, test[index:index + 1], test_graph[index:index + 1]))
        timings.append((perf_counter() - started) * 1000)
    artifact = {
        "version": "synthetic-relational-v2", "tabular": tabular, "gnn": gnn,
        "graph_weight": float(weight), "calibration": calibration,
    }
    report = {
        "dataset": "synthetic disjoint ego graphs; no real-world validation",
        "train_rows": len(labels), "validation_rows": len(validation_labels),
        "test_rows": len(test_labels), "positive_test_rows": int(test_labels.sum()),
        "graph_weight": float(weight), "test_batch_seconds": elapsed,
        "single_row_both_models_ms": {
            "p50": float(np.percentile(timings, 50)),
            "p95": float(np.percentile(timings, 95)),
        },
        "tabular": evaluate(test_labels, tab),
        "random_forest_baseline": evaluate(test_labels, forest.predict_proba(test)[:, 1]),
        "gnn": evaluate(test_labels, graph_scores),
        "hybrid": evaluate(test_labels, hybrid),
    }
    ARTIFACT.write_text(json.dumps(artifact, indent=2) + "\n", encoding="utf-8")
    REPORT.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    train()
