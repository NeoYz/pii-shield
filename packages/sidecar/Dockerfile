FROM python:3.12-slim

WORKDIR /app

# NLP_ENGINE: spacy (default) | stanza | transformers
ARG NLP_ENGINE=spacy
ENV NLP_ENGINE=${NLP_ENGINE}

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
    && if [ "$NLP_ENGINE" = "stanza" ]; then pip install --no-cache-dir stanza; \
       elif [ "$NLP_ENGINE" = "transformers" ]; then pip install --no-cache-dir transformers torch; \
       fi

# Download the model matching the chosen engine.
RUN if [ "$NLP_ENGINE" = "spacy" ]; then python -m spacy download en_core_web_lg; \
    elif [ "$NLP_ENGINE" = "stanza" ]; then python -c "import stanza; stanza.download('en')"; \
    else python -m spacy download en_core_web_sm; fi

COPY app.py .

# Run as an unprivileged user; the model files are already readable.
RUN groupadd --system sidecar \
    && useradd --system --gid sidecar --uid 10002 --home-dir /app sidecar \
    && chown -R sidecar:sidecar /app
USER sidecar

EXPOSE 5002
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "5002"]
