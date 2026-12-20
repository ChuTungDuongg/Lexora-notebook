FROM python:3.12.12-slim-bookworm@sha256:593bd06efe90efa80dc4eee3948be7c0fde4134606dd40d8dd8dbcade98e669c
RUN python -m pip install --no-cache-dir --only-binary=:all: --no-deps pillow==13.0.0
COPY task.py /opt/task.py
USER 65532:65532
ENTRYPOINT ["python","-I","-B","/opt/task.py"]
