# Face engine (private Vercel Service)

Python service that finds faces in one photo and returns face boxes + 128-d embeddings. Used by
`/api/football-gallery/admin/face-groups` to suggest groups of photos of the same child; an admin
checks every group before tagging a player. Parents never see face data.

- **Private:** `vercel.json` has no public rewrite to this service. Only the `web` service reaches
  it, through the binding that injects `FG_FACE_ENGINE_URL` at runtime. Each call also carries a
  120-second HMAC token derived from `FG_SESSION_SECRET` (no extra secret to configure).
- **Stores nothing:** it downloads the photo from a 90-second R2 link or the Drive API (hosts are
  allow-listed), and returns results. Embeddings are stored by the web service in Neon
  (`db/football_gallery_011_face_groups.sql`) and deleted with the photo/album or by "ลบข้อมูลใบหน้า".
- **Fallback:** without the binding (local `next dev`, older deployments) the Studio keeps the
  older in-browser grouping.

## Models

| File | Model | Licence | SHA-256 |
|---|---|---|---|
| models/yunet_2023mar.onnx | YuNet face detector (opencv_zoo) | MIT (models/LICENSE-yunet) | 8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4 |
| models/sface_2021dec.onnx | SFace face recognition (opencv_zoo) | Apache 2.0 (models/LICENSE-sface) | 0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79 |

Do not swap in InsightFace packs (RetinaFace/SCRFD/ArcFace, buffalo_l): their pretrained models
are for non-commercial research only.

## Tuning on a real album (7 Dec 2026)

150 photos of a published album, 688 faces found at 2048 px (244 with the same detector on the
640 px THUMB). Each grouping was judged by a second model; "mixed" = faces the judge sees as a
different child from the rest of their group (mean similarity < 0.2).

| Embedding | linkSim | Groups | Photos in groups | Pairs judged different | Groups with a mixed face |
|---|---|---|---|---|---|
| SFace | 0.40 | 47 | 138 | 8.2% | 8 |
| SFace | 0.50 | 51 | 126 | 1.8% | 4 |
| **SFace** | **0.55** (default) | 47 | 120 | 0.7% | 0 |
| AuraFace v1 | 0.40 | 41 | 130 | 1.2% | 0 |

SFace at 0.55 is used: no mixed groups, no new infrastructure. AuraFace (Apache 2.0, 261 MB) groups
more photos into fewer groups at the same purity, but its model would not fit the 500 MB Python
Function bundle together with the current dependencies; consider it if admins find too many
split groups. Thresholds may need retuning for very different albums (lighting, age group).

## Test

```
uv venv -p 3.12 && uv pip install fastapi==0.165.2 opencv-python-headless==4.13.0.92 numpy==2.2.6 pillow==12.0.0 pytest httpx
python -m pytest -q services/face-engine/tests
```
