"""Private FastAPI inference endpoint used by the shared GarantiyAid API."""
import hmac
import os
from contextlib import asynccontextmanager
from pathlib import Path

import cv2
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse
from insightface.app import FaceAnalysis

MODEL = "InsightFace-buffalo_l-v1"
MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_PIXELS = 16_000_000


@asynccontextmanager
async def lifespan(app: FastAPI):
    secret = os.environ.get("BIOMETRIC_SERVICE_API_KEY", "")
    if len(secret) < 32:
        raise RuntimeError("Set a private BIOMETRIC_SERVICE_API_KEY of at least 32 characters")
    root = Path(os.environ.get("INSIGHTFACE_ROOT", "/models"))
    weights = root / "models" / "buffalo_l"
    if not all((weights / file).is_file() for file in ("det_10g.onnx", "w600k_r50.onnx")):
        raise RuntimeError("Mount the approved buffalo_l ONNX model pack under INSIGHTFACE_ROOT/models/buffalo_l")
    app.state.secret = f"Bearer {secret}".encode()
    threshold = float(os.environ.get("FACE_LIVENESS_THRESHOLD", "0.8"))
    if not 0.5 <= threshold <= 1:
        raise RuntimeError("FACE_LIVENESS_THRESHOLD must be between 0.5 and 1")
    app.state.faces = FaceAnalysis(
        name="buffalo_l", root=str(root), allowed_modules=["detection", "recognition"],
        providers=["CPUExecutionProvider"], addons=["liveness"], liveness_mode="observe",
        liveness_threshold=threshold,
    )
    app.state.faces.prepare(ctx_id=-1, det_size=(640, 640))
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware("http")
async def authorize_representation(request: Request, call_next):
    if request.url.path == "/represent":
        authorization = request.headers.get("authorization", "").encode()
        if not hmac.compare_digest(authorization, request.app.state.secret):
            return JSONResponse({"detail": "Unauthorized"}, status_code=401)
        length = request.headers.get("content-length", "")
        if not length.isdecimal():
            return JSONResponse({"detail": "Content length required"}, status_code=411)
        if int(length) > MAX_IMAGE_BYTES + 16_384:
            return JSONResponse({"detail": "Face image exceeds the size limit"}, status_code=413)
    return await call_next(request)


@app.get("/health")
def health():
    return {"status": "ready", "model": MODEL}


@app.post("/represent")
def represent(request: Request, img: UploadFile = File(), model_name: str = Form(),
              anti_spoofing: bool = Form()):
    if model_name != MODEL:
        raise HTTPException(422, "Face model mismatch")
    try:
        capture = img.file.read(MAX_IMAGE_BYTES + 1)
        if not capture or len(capture) > MAX_IMAGE_BYTES:
            raise HTTPException(422, "Face image exceeds the size limit")
        image = cv2.imdecode(np.frombuffer(capture, np.uint8), cv2.IMREAD_COLOR)
        if image is None or image.shape[0] * image.shape[1] > MAX_PIXELS:
            raise HTTPException(422, "Face image is unreadable or too large")
        faces = request.app.state.faces.get(image, max_num=2)
        if len(faces) != 1:
            raise HTTPException(422, "Show exactly one face")
        face = faces[0]
        if anti_spoofing:
            result = face.liveness
            if result is None or result.status == "input_rejected":
                raise HTTPException(422, "Move your face into the center of the camera")
            if result.status != "ok" or result.is_live is not True:
                raise HTTPException(422, "Spoof detected")
        embedding = face.normed_embedding
        if embedding is None or not np.isfinite(embedding).all():
            raise HTTPException(422, "Face embedding is unreadable")
        return {"model": MODEL, "liveness_passed": bool(anti_spoofing),
                "results": [{"embedding": embedding.tolist()}]}
    finally:
        img.file.close()
