"""Presidio NER sidecar for the NestJS PII Shield API.

The NestJS service does regex detection and `compromise` NER itself, and can
optionally call this sidecar for Presidio-grade NER. The NLP engine is selected
with ``NLP_ENGINE`` (``spacy`` | ``stanza`` | ``transformers``), mirroring the
original Python service.

ONNX note: ONNX inference is handled in-process by the NestJS API through
Transformers.js, so this sidecar covers the three Presidio NLP engines.

Run locally:
    pip install -r requirements.txt
    python -m spacy download en_core_web_lg
    uvicorn app:app --port 5002
"""

from __future__ import annotations

import logging
import os

from fastapi import FastAPI
from pydantic import BaseModel, Field
from presidio_analyzer import AnalyzerEngine
from presidio_analyzer.nlp_engine import NlpEngineProvider

logger = logging.getLogger("presidio-sidecar")
logging.basicConfig(level=logging.INFO)

NLP_ENGINE = os.getenv("NLP_ENGINE", "spacy").lower()

_SPACY_MODELS = {
    "spacy": os.getenv("SPACY_MODEL", "en_core_web_lg"),
    "stanza": "en",
    "transformers": os.getenv("TRANSFORMERS_SPACY_MODEL", "en_core_web_sm"),
}

_DEFAULT_ENTITIES = ["PERSON", "LOCATION", "ORGANIZATION", "NRP"]


def _create_engine() -> AnalyzerEngine:
    """Build the Presidio analyzer for the requested NLP backend."""
    engine_name = NLP_ENGINE
    if engine_name == "onnx":
        logger.warning(
            "NLP_ENGINE=onnx is handled in-process by the NestJS API; "
            "this sidecar falls back to the transformers engine."
        )
        engine_name = "transformers"
    if engine_name not in ("spacy", "stanza", "transformers"):
        raise ValueError(f"Unsupported NLP_ENGINE: {NLP_ENGINE}")

    configuration = {
        "nlp_engine_name": engine_name,
        "models": [
            {"lang_code": "en", "model_name": _SPACY_MODELS[engine_name]},
        ],
    }
    if engine_name == "transformers":
        configuration["models"][0]["model_name"] = {
            "spacy": os.getenv("TRANSFORMERS_SPACY_MODEL", "en_core_web_sm"),
            "transformers": os.getenv("TRANSFORMERS_MODEL", "dslim/bert-base-NER"),
        }

    provider = NlpEngineProvider(nlp_configuration=configuration)
    nlp_engine = provider.create_engine()
    logger.info("Presidio NLP engine ready: %s", engine_name)
    return AnalyzerEngine(nlp_engine=nlp_engine, supported_languages=["en"])


app = FastAPI(title="PII Shield Presidio sidecar", version="0.1.0")
analyzer = _create_engine()


class AnalyzeRequest(BaseModel):
    text: str = Field(..., description="Text to analyze")
    language: str = "en"
    entities: list[str] | None = None
    score_threshold: float = 0.35


class EntityResponse(BaseModel):
    entity_type: str
    start: int
    end: int
    score: float


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "nlp_engine": NLP_ENGINE}


@app.post("/analyze", response_model=list[EntityResponse])
def analyze(request: AnalyzeRequest) -> list[EntityResponse]:
    results = analyzer.analyze(
        text=request.text,
        language=request.language,
        entities=request.entities or _DEFAULT_ENTITIES,
        score_threshold=request.score_threshold,
    )
    return [
        EntityResponse(
            entity_type=result.entity_type,
            start=result.start,
            end=result.end,
            score=result.score,
        )
        for result in results
    ]
