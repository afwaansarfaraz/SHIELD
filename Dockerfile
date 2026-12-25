FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SHIELD_POLICY_PATH=/app/config/policy.yaml \
    SHIELD_AUDIT_LOG_PATH=/app/runs/proxy_audit.jsonl

WORKDIR /app

# Install Python dependencies before copying application code for layer caching.
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Copy only runtime assets needed by the proxy.
COPY config/ ./config/
COPY shield/ ./shield/
COPY proxy/ ./proxy/

# Run as an unprivileged user with a writable audit log directory.
RUN useradd --create-home --uid 10001 shield \
    && mkdir -p /app/runs \
    && chown -R shield:shield /app/runs

USER shield

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)"

CMD ["uvicorn", "proxy.app:app", "--host", "0.0.0.0", "--port", "8000"]

