import hashlib
import hmac
import io
import sys
import time
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import engine  # noqa: E402
import main  # noqa: E402

SECRET = "s" * 40


def token(stamp=None, secret=SECRET):
    stamp = str(int(stamp if stamp is not None else time.time()))
    key = hmac.new(secret.encode(), b"fg-face-engine-v1", hashlib.sha256).digest()
    return "FG-Face " + stamp + "." + hmac.new(key, stamp.encode(), hashlib.sha256).hexdigest()


def jpeg(w=4000, h=3000, exif_orientation=None):
    buf = io.BytesIO()
    im = Image.fromarray(np.full((h, w, 3), (60, 140, 40), np.uint8))
    exif = Image.Exif()
    if exif_orientation:
        exif[0x0112] = exif_orientation
    im.save(buf, "JPEG", quality=90, exif=exif)
    return buf.getvalue()


@pytest.fixture(autouse=True)
def env(monkeypatch):
    monkeypatch.setenv("FG_SESSION_SECRET", SECRET)
    monkeypatch.setenv("R2_ENDPOINT", "https://acct.r2.cloudflarestorage.com")


def test_token_must_be_valid_and_fresh():
    now = time.time()
    assert main.authorized(token(now), now)
    assert not main.authorized(None, now)
    assert not main.authorized(token(now - 600), now)
    assert not main.authorized(token(now, secret="x" * 40), now)
    assert not main.authorized(token(now).replace("FG-Face ", "Bearer "), now)


def test_secret_too_short_disables_service(monkeypatch):
    monkeypatch.setenv("FG_SESSION_SECRET", "short")
    assert not main.authorized(token(secret="short"))


def test_only_app_storage_hosts_are_fetched():
    assert engine.allowed_host("www.googleapis.com")
    assert engine.allowed_host("bucket.acct.r2.cloudflarestorage.com")
    assert engine.allowed_host("acct.r2.cloudflarestorage.com")
    assert not engine.allowed_host("evil.example.com")
    assert not engine.allowed_host("169.254.169.254")
    assert not engine.allowed_host("doc-0s.googleusercontent.com")
    assert engine.allowed_host("doc-0s.googleusercontent.com", redirect=True)
    for url in ["http://www.googleapis.com/x", "https://evil.example.com/x", "file:///etc/passwd"]:
        with pytest.raises(engine.FetchError) as err:
            engine.fetch_image(url)
        assert err.value.code == "URL_NOT_ALLOWED"


def test_decode_downscales_and_applies_exif_orientation():
    img = engine.decode(jpeg(4000, 3000))
    assert img.shape[:2] == (1536, 2048)
    rotated = engine.decode(jpeg(4000, 3000, exif_orientation=6))
    assert rotated.shape[:2] == (2048, 1536)


def test_detect_endpoint(monkeypatch):
    calls = []

    def fake_fetch(url, bearer=None):
        calls.append((url, bearer))
        if url.endswith("broken"):
            return b"not an image"
        if url.endswith("missing"):
            raise engine.FetchError("FETCH_FAILED")
        return jpeg(1600, 1200)

    monkeypatch.setattr(main, "fetch_image", fake_fetch)
    client = TestClient(main.app)
    body = {"photos": [{"id": "a", "url": "https://www.googleapis.com/a", "bearer": "t"},
                       {"id": "b", "url": "https://www.googleapis.com/broken"},
                       {"id": "c", "url": "https://www.googleapis.com/missing"}]}
    assert client.post("/detect", json=body).status_code == 401
    res = client.post("/detect", json=body, headers={"Authorization": token()})
    assert res.status_code == 200
    out = res.json()
    assert out["model"] == engine.MODEL_ID
    assert out["results"] == [{"id": "a", "ok": True, "faces": []},
                              {"id": "b", "ok": False, "error": "DECODE_FAILED"},
                              {"id": "c", "ok": False, "error": "FETCH_FAILED"}]
    assert calls[0] == ("https://www.googleapis.com/a", "t")
    too_many = {"photos": [{"id": str(i), "url": "https://www.googleapis.com/a"} for i in range(9)]}
    assert client.post("/detect", json=too_many, headers={"Authorization": token()}).status_code == 422


def test_health_has_no_data():
    assert TestClient(main.app).get("/health").json() == {"ok": True, "model": engine.MODEL_ID}
