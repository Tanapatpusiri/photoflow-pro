"""Face detection + embedding for Football Gallery face grouping.

Models (opencv_zoo, licences in models/): YuNet 2023mar (MIT) detects faces and 5 landmarks,
SFace 2021dec (Apache 2.0) turns the aligned 112 px face into a 128-d embedding.
InsightFace packs (RetinaFace/SCRFD/ArcFace) are non-commercial and must not be used here.
"""
from __future__ import annotations

import base64
import io
import os
import threading
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

import cv2
import numpy as np
from PIL import Image, ImageOps

MODEL_ID = "yunet-2023mar+sface-2021dec"
MODELS = Path(__file__).resolve().parent / "models"
MAX_SIDE = 2048            # the 640 px THUMB loses the small faces of wide shots
MAX_BYTES = 64 * 1024 * 1024
FETCH_TIMEOUT = 25
Image.MAX_IMAGE_PIXELS = 150_000_000

DET_SCORE = 0.6
KEEP_MIN_PX = 24           # faces smaller than this (at MAX_SIDE) are ignored
CORE_MIN_PX = 40           # "core" faces seed the groups; the rest only join a clear match
CORE_SCORE = 0.8
CORE_MAX_YAW = 0.35
CORE_MIN_SHARP = 30.0


class FetchError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _host(value: str | None) -> str | None:
    try:
        return urlsplit(value).hostname if value else None
    except ValueError:
        return None


def allowed_host(host: str | None, redirect: bool = False) -> bool:
    """Only the storage the app itself uses: R2 (S3 API) and the Google Drive API."""
    if not host:
        return False
    host = host.lower()
    exact = {"www.googleapis.com", _host(os.environ.get("R2_ENDPOINT")), _host(os.environ.get("GOOGLE_DRIVE_API_BASE"))}
    if host in exact or host.endswith(".r2.cloudflarestorage.com"):
        return True
    return redirect and host.endswith(".googleusercontent.com")


class _HttpsOnlyRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parts = urlsplit(newurl)
        if parts.scheme != "https" or not allowed_host(parts.hostname, redirect=True):
            raise FetchError("URL_NOT_ALLOWED")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_opener = urllib.request.build_opener(_HttpsOnlyRedirect)


def fetch_image(url: str, bearer: str | None = None) -> bytes:
    parts = urlsplit(url)
    if parts.scheme != "https" or not allowed_host(parts.hostname):
        raise FetchError("URL_NOT_ALLOWED")
    req = urllib.request.Request(url, method="GET")
    if bearer:
        # Unredirected: the Drive token is never sent on to a redirect target.
        req.add_unredirected_header("Authorization", "Bearer " + bearer)
    try:
        with _opener.open(req, timeout=FETCH_TIMEOUT) as res:
            declared = res.headers.get("Content-Length")
            if declared and declared.isdigit() and int(declared) > MAX_BYTES:
                raise FetchError("TOO_LARGE")
            data = res.read(MAX_BYTES + 1)
    except FetchError:
        raise
    except (urllib.error.URLError, TimeoutError, OSError, ValueError):
        raise FetchError("FETCH_FAILED") from None
    if len(data) > MAX_BYTES:
        raise FetchError("TOO_LARGE")
    return data


def decode(data: bytes) -> np.ndarray:
    """JPEG draft scaling + EXIF orientation (same orientation as the browser-made THUMB)."""
    with Image.open(io.BytesIO(data)) as im:
        im.draft("RGB", (MAX_SIDE, MAX_SIDE))
        im = ImageOps.exif_transpose(im).convert("RGB")
        scale = MAX_SIDE / max(im.size)
        if scale < 1:
            im = im.resize((max(1, round(im.width * scale)), max(1, round(im.height * scale))), Image.LANCZOS)
        return cv2.cvtColor(np.asarray(im), cv2.COLOR_RGB2BGR)


class FaceEngine:
    def __init__(self):
        self._lock = threading.Lock()  # OpenCV DNN objects are not thread safe
        self._detector = cv2.FaceDetectorYN.create(
            str(MODELS / "yunet_2023mar.onnx"), "", (320, 320),
            score_threshold=DET_SCORE, nms_threshold=0.3, top_k=5000)
        self._recognizer = cv2.FaceRecognizerSF.create(str(MODELS / "sface_2021dec.onnx"), "")

    def detect(self, data: bytes) -> list[dict]:
        img = decode(data)
        h, w = img.shape[:2]
        faces = []
        with self._lock:
            self._detector.setInputSize((w, h))
            _, rows = self._detector.detect(img)
            for row in [] if rows is None else rows:
                x, y, bw, bh = (float(v) for v in row[:4])
                size = min(bw, bh)
                if size < KEEP_MIN_PX:
                    continue
                score = float(row[14])
                lm = row[4:14].reshape(5, 2)  # right eye, left eye, nose, right mouth, left mouth
                eye_dist = max(float(np.linalg.norm(lm[0] - lm[1])), 1e-3)
                yaw = float((lm[2][0] - (lm[0][0] + lm[1][0]) / 2) / eye_dist)
                aligned = self._recognizer.alignCrop(img, row)
                sharp = float(cv2.Laplacian(cv2.cvtColor(aligned, cv2.COLOR_BGR2GRAY), cv2.CV_64F).var())
                emb = self._recognizer.feature(aligned).reshape(-1).astype("<f4")
                emb /= max(float(np.linalg.norm(emb)), 1e-9)
                # Clamp the box to the image; store it as fractions so it also fits the THUMB.
                x0, y0 = max(0.0, x), max(0.0, y)
                x1, y1 = min(float(w), x + bw), min(float(h), y + bh)
                faces.append({
                    "box": [round(x0 / w, 5), round(y0 / h, 5), round((x1 - x0) / w, 5), round((y1 - y0) / h, 5)],
                    "score": round(score, 4),
                    "sizePx": round(size, 1),
                    "core": bool(size >= CORE_MIN_PX and score >= CORE_SCORE
                                 and abs(yaw) <= CORE_MAX_YAW and sharp >= CORE_MIN_SHARP),
                    "embedding": base64.b64encode(emb.tobytes()).decode("ascii"),
                })
        return faces
