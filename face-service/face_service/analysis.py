"""Turns camera photos into FrameMeasure values with OpenCV (YuNet + SFace) and MediaPipe Face Landmarker.

Photos are decoded in memory, measured and discarded; nothing here writes images anywhere.
"""
from __future__ import annotations

import base64
import binascii
import math
import re
import threading
from pathlib import Path

import cv2
import mediapipe as mp
import numpy as np
from mediapipe.tasks.python import BaseOptions, vision

from .decisions import FrameMeasure

MODELS = Path(__file__).resolve().parent.parent / "models"
MAX_SIDE = 960
_PREFIX = re.compile(r"^data:image/(jpeg|png);base64,")

# MediaPipe face mesh landmark indices.
_NOSE_TIP, _FACE_RIGHT_EDGE, _FACE_LEFT_EDGE = 1, 234, 454
_EYES = ((33, 133, 159, 145), (362, 263, 386, 374))  # (corner, corner, upper lid, lower lid) per eye

# Rotations tried when the first photo shows no upright face (some phones store sideways pixels).
_ROTATIONS = (None, cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_90_COUNTERCLOCKWISE, cv2.ROTATE_180)


class FrameError(ValueError):
    """A frame is not a readable image."""


def decode(frame: str) -> np.ndarray:
    try:
        raw = base64.b64decode(_PREFIX.sub("", frame), validate=True)
    except (binascii.Error, ValueError) as error:
        raise FrameError("not base64") from error
    image = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)  # Applies EXIF orientation.
    if image is None:
        raise FrameError("not an image")
    height, width = image.shape[:2]
    scale = MAX_SIDE / max(height, width)
    if scale < 1:
        image = cv2.resize(image, (round(width * scale), round(height * scale)), interpolation=cv2.INTER_AREA)
    return image


class Analyzer:
    """Holds the models. One lock: OpenCV DNN models and the landmarker are not safe to share across threads."""

    def __init__(self, models: Path = MODELS) -> None:
        self._lock = threading.Lock()
        self._detector = cv2.FaceDetectorYN.create(str(models / "face_detection_yunet_2023mar.onnx"), "", (320, 320), 0.7, 0.3, 5000)
        self._recognizer = cv2.FaceRecognizerSF.create(str(models / "face_recognition_sface_2021dec.onnx"), "")
        self._landmarker = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=str(models / "face_landmarker.task")),
            running_mode=vision.RunningMode.IMAGE, num_faces=2,
            min_face_detection_confidence=0.5, min_face_presence_confidence=0.5,
            output_face_blendshapes=True, output_facial_transformation_matrixes=True,
        ))

    def measure_all(self, frames: list[str]) -> list[FrameMeasure]:
        images = [decode(frame) for frame in frames]
        with self._lock:
            rotation = self._upright_rotation(images[0])
            return [self._measure(_rotate(image, rotation)) for image in images]

    def _upright_rotation(self, image: np.ndarray):
        for rotation in _ROTATIONS:
            turned = _rotate(image, rotation)
            if self._landmarks(turned).face_landmarks and self._embedding(turned) is not None:
                return rotation
        return None

    def _landmarks(self, image: np.ndarray):
        rgb = np.ascontiguousarray(cv2.cvtColor(image, cv2.COLOR_BGR2RGB))
        return self._landmarker.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb))

    def _embedding(self, image: np.ndarray) -> np.ndarray | None:
        height, width = image.shape[:2]
        self._detector.setInputSize((width, height))
        _, faces = self._detector.detect(image)
        if faces is None or len(faces) == 0:
            return None
        largest = max(faces, key=lambda face: face[2] * face[3])
        feature = self._recognizer.feature(self._recognizer.alignCrop(image, largest)).reshape(-1).astype(np.float32)
        return feature / (np.linalg.norm(feature) + 1e-12)

    def _measure(self, image: np.ndarray) -> FrameMeasure:
        result = self._landmarks(image)
        faces = len(result.face_landmarks)
        if faces == 0:
            return FrameMeasure(0, 0.0, 0.0, 0.0, 0.0, None)
        points = result.face_landmarks[0]
        scores = {item.category_name: item.score for item in result.face_blendshapes[0]} if result.face_blendshapes else {}
        blink = (scores.get("eyeBlinkLeft", 0.0) + scores.get("eyeBlinkRight", 0.0)) / 2

        def distance(a: int, b: int) -> float:
            return math.hypot(points[a].x - points[b].x, points[a].y - points[b].y)

        eye_ratio = sum(distance(upper, lower) / max(distance(c1, c2), 1e-6) for c1, c2, upper, lower in _EYES) / 2
        left, right, nose = points[_FACE_RIGHT_EDGE].x, points[_FACE_LEFT_EDGE].x, points[_NOSE_TIP].x
        yaw_shift = (nose - left) / (right - left) - 0.5 if abs(right - left) > 1e-6 else 0.0
        yaw_degrees = 0.0
        if result.facial_transformation_matrixes:
            rotation = np.asarray(result.facial_transformation_matrixes[0])[:3, :3]
            yaw_degrees = math.degrees(math.atan2(rotation[0, 2], rotation[2, 2]))
        return FrameMeasure(faces, float(blink), float(eye_ratio), float(yaw_shift), float(yaw_degrees), self._embedding(image))


def _rotate(image: np.ndarray, rotation) -> np.ndarray:
    return image if rotation is None else cv2.rotate(image, rotation)
