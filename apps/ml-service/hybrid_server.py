"""Loopback scoring service. Model artifacts are produced by hybrid_model.py."""

import json
import math
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from os import environ

import numpy as np

from hybrid_model import ARTIFACT, RELATIONS, calibrate, graph_probability, tabular_probability


def score(model, payload):
    amount = float(payload["amount"])
    timestamp = datetime.fromisoformat(payload["timestamp"].replace("Z", "+00:00"))
    if not math.isfinite(amount) or amount <= 0 or timestamp.utcoffset() is None:
        raise ValueError("Invalid transaction amount or timestamp")
    hour = (timestamp.hour * 60 + timestamp.minute - timestamp.utcoffset().total_seconds() / 60) % 1440 / 60
    root = np.array([[(math.log(amount) - 4.6) / 1.3, float(hour < 5)]])
    calibration = model["calibration"]
    tabular = float(calibrate(calibration["tabular"], tabular_probability(model["tabular"], root))[0])
    prior = payload.get("graph", {})
    if not isinstance(prior, dict) or set(prior) - set(RELATIONS):
        raise ValueError("Invalid graph neighborhood")
    graph = None
    baseline = float(calibrate(calibration["tabular"], tabular_probability(model["tabular"], np.zeros((1, 2))))[0])
    evidence = [
        f"Tabular probability is {tabular:.1%} versus {baseline:.1%} at the reference amount "
        f"and a daytime transaction. Observed amount is {amount:.2f}; UTC hour is {hour:.2f}."
    ]
    neighbors = np.full((1, 5, len(RELATIONS)), np.nan)
    counts = {}
    for index, relation in enumerate(RELATIONS):
        amounts = prior.get(relation, [])
        if not isinstance(amounts, list) or len(amounts) > 5:
            raise ValueError("Invalid graph neighborhood")
        values = np.asarray(amounts, dtype=float)
        if values.shape != (len(amounts),) or not np.all(np.isfinite(values) & (values > 0)):
            raise ValueError("Invalid neighbor amount")
        if amounts:
            neighbors[0, :len(amounts), index] = (np.log(values) - 4.6) / 1.3
            counts[relation] = len(amounts)
    if counts:
        graph = float(calibrate(calibration["graph"], graph_probability(model["gnn"], root, neighbors))[0])
        reference_neighbors = np.where(np.isfinite(neighbors), 0, np.nan)
        reference = float(calibrate(calibration["graph"], graph_probability(model["gnn"], root, reference_neighbors))[0])
        evidence_sources = {"merchant": "merchant", "accountId": "account", "deviceId": "device", "networkId": "IP/network"}
        evidence.append(
            f"Graph probability is {graph:.1%} versus {reference:.1%} with reference neighbor amounts. "
            "Earlier transaction counts by relationship: "
            + ", ".join(f"{evidence_sources[key]} {count}" for key, count in counts.items()) + "."
        )
    else:
        evidence.append("No related transaction history was supplied. The tabular model provided the score.")
    weight = model["graph_weight"]
    probability = tabular if graph is None else weight * graph + (1 - weight) * tabular
    return {
        "score": probability * 100,
        "version": model["version"],
        "tabularProbability": tabular,
        "graphProbability": graph,
        "explanation": " ".join(evidence),
    }


def serve():
    model = json.loads(ARTIFACT.read_text(encoding="utf-8"))

    class Handler(BaseHTTPRequestHandler):
        def reply(self, status, body):
            encoded = json.dumps(body, allow_nan=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)

        def do_GET(self):
            if self.path == "/health":
                self.reply(200, {"status": "ok", "version": model["version"]})
            else:
                self.reply(404, {"error": "Unknown route"})

        def do_POST(self):
            if self.path != "/score":
                self.reply(404, {"error": "Unknown route"})
                return
            try:
                length = int(self.headers.get("Content-Length", 0))
                if not 0 < length <= 8192:
                    raise ValueError("Invalid request size")
                payload = json.loads(self.rfile.read(length))
                result = score(model, payload)
            except (KeyError, TypeError, ValueError, AttributeError, OverflowError):
                self.reply(400, {"error": "Invalid scoring input"})
                return
            self.reply(200, result)

    with ThreadingHTTPServer(("127.0.0.1", int(environ.get("FRAUD_SCORER_PORT", "8000"))), Handler) as server:
        server.serve_forever()


if __name__ == "__main__":
    serve()
