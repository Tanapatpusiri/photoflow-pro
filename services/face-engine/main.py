"""Private face engine (Vercel Service). No public route: only the web service reaches it, through
the FG_FACE_ENGINE_URL binding, and every call must also carry a short-lived HMAC token derived
from FG_SESSION_SECRET. It stores nothing: it returns face boxes and embeddings to the caller."""
from __future__ import annotations

import hashlib
import hmac
import os
import time

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from engine import MODEL_ID, FaceEngine, FetchError, fetch_image

TOKEN_WINDOW = 120
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
_engine: FaceEngine | None = None


def get_engine() -> FaceEngine:
    global _engine
    if _engine is None:
        _engine = FaceEngine()
    return _engine


def authorized(header: str | None, now: float | None = None) -> bool:
    secret = os.environ.get("FG_SESSION_SECRET", "")
    if len(secret) < 32 or not header or not header.startswith("FG-Face "):
        return False
    stamp, _, signature = header[8:].partition(".")
    if not stamp.isdigit() or abs((now or time.time()) - int(stamp)) > TOKEN_WINDOW:
        return False
    key = hmac.new(secret.encode(), b"fg-face-engine-v1", hashlib.sha256).digest()
    expected = hmac.new(key, stamp.encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature)


class Photo(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    url: str = Field(min_length=8, max_length=4096)
    bearer: str | None = Field(default=None, max_length=4096)


class DetectRequest(BaseModel):
    photos: list[Photo] = Field(min_length=1, max_length=8)


@app.get("/health")
def health():
    return {"ok": True, "model": MODEL_ID}


@app.post("/detect")
def detect(body: DetectRequest, authorization: str | None = Header(default=None)):
    if not authorized(authorization):
        raise HTTPException(status_code=401, detail="unauthorized")
    results = []
    for photo in body.photos:
        try:
            data = fetch_image(photo.url, photo.bearer)
        except FetchError as err:
            results.append({"id": photo.id, "ok": False, "error": err.code})
            continue
        try:
            faces = get_engine().detect(data)
        except Exception:  # corrupt or unsupported image: report it, keep the batch going
            results.append({"id": photo.id, "ok": False, "error": "DECODE_FAILED"})
            continue
        results.append({"id": photo.id, "ok": True, "faces": faces})
    return {"model": MODEL_ID, "results": results}
