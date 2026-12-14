FROM python:3.12-slim

RUN pip install --no-cache-dir openai-codex==0.171.0 \
    && useradd --create-home agent \
    && install -d -m 700 -o agent -g agent /home/agent/.codex

COPY assistant.py /opt/aeryth/assistant.py
USER agent
WORKDIR /home/agent
CMD ["python", "/opt/aeryth/assistant.py"]
