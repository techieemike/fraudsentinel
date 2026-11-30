FROM python:3.11-slim
WORKDIR /app
RUN apt-get update && apt-get install --yes --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
COPY apps/ml-service/requirements.txt ./
RUN pip install --no-cache-dir --requirement requirements.txt
RUN python -m pip install --no-cache-dir --upgrade \
    pip==26.2 setuptools==84.1.0 wheel==0.46.3 \
    && python -m pip check
COPY apps/ml-service/enterprise_model.py apps/ml-service/enterprise_server.py ./
COPY apps/ml-service/artifacts-v3-1 ./artifacts-v3-1
RUN useradd --uid 10001 --create-home scorer
# FINAL_ML_RUNTIME_PACKAGING_CLEANUP
# Dependencies are installed before this point.
# Remove installation tools not required for inference.
RUN python -m pip check && \
    python -m pip uninstall --yes pip && \
    rm -rf /usr/local/lib/python3.11/ensurepip && \
    rm -rf /root/.cache/pip && \
    python -B -c "import importlib.util; assert importlib.util.find_spec('pip') is None; assert importlib.util.find_spec('ensurepip') is None"

USER scorer
ENV NODE_ENV=production FRAUD_SCORER_HOST=0.0.0.0 FRAUD_SCORER_PORT=8001 OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
EXPOSE 8001
HEALTHCHECK --interval=15s --timeout=5s CMD ["python","-c","import urllib.request; urllib.request.urlopen('http://127.0.0.1:8001/health',timeout=3)"]
CMD ["python","-B","enterprise_server.py"]
