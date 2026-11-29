# Kith's local photo checker: NudeNet and CLIP on the CPU, answering Kith's image-detector contract.
#   docker compose --profile photos up -d --build       (see docs/setup.md, "Photos in chat")
#
# The model weights are fetched here, at build time, each checked against a pinned SHA-256
# (fetch_models.py). At runtime the container has no internet (an internal Docker network).
# The build runs the tests against the real models; a failure stops it.
ARG PY=python:3.12.15-slim-trixie@sha256:a0f57064cbdcd6285fa45f51237ab0b35ea8ebaed06a1f5973e89e19dfb86704

FROM ${PY} AS models
WORKDIR /build
COPY requirements.txt requirements-build.txt ./
RUN pip install --no-cache-dir --require-hashes -r requirements.txt \
 && pip install --no-cache-dir --require-hashes --no-deps -r requirements-build.txt
COPY fetch_models.py prompts.py embed_prompts.py ./
# The text half of CLIP and its tokenizer only make the prompt vectors; they're left behind.
RUN python fetch_models.py /models && python embed_prompts.py /models \
 && rm /models/clip_text.onnx /models/clip_tokenizer.json

FROM ${PY} AS test
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir --require-hashes -r requirements.txt
COPY --from=models /models /models
COPY checker.py server.py ./
COPY tests tests
RUN IMAGECHECK_MODELS=/models python -m unittest discover -s tests -v && touch /tests-passed

FROM ${PY} AS imagecheck
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 IMAGECHECK_MODELS=/models IMAGECHECK_PORT=8080
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir --require-hashes -r requirements.txt && rm requirements.txt \
 && useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin imagecheck
COPY --from=test /tests-passed /app/.tests-passed
COPY --from=models /models /models
COPY checker.py server.py ./
USER imagecheck
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD ["python", "-c", "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8080/health', timeout=4).status == 200 else 1)"]
CMD ["python", "server.py"]
