"""Liveness and matching decisions, kept free of models and I/O so they can be tested directly.

Frame order from the mobile app (see mobile/src/automatic-face.ts):
  enroll: [center, eyes closed, eyes reopened, head turned]
  verify: [center, eyes closed, eyes reopened]

The phone already guides each pose with its own detector; these checks repeat them on the server
from the photos themselves, so a modified app cannot skip them. They stop a still photo held up to
the camera, but they are not certified presentation-attack detection (a video replay can pass).
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

# OpenCV's published cosine threshold for SFace (face_recognition_sface_2021dec).
MATCH_THRESHOLD = 0.363
# Every photo in one capture must show the person in the center photo (looser: eyes shut or head turned).
SAME_PERSON_THRESHOLD = 0.25
# The closed-eye photo must be clearly more closed than both open-eye photos (blendshape scores 0..1) ...
BLINK_SCORE_RISE = 0.20
# ... or its eye opening (landmark aspect ratio) must shrink to this share of the open-eye photos.
BLINK_EYE_RATIO = 0.75
# The turned photo must move the nose across the face by this share of the face width ...
TURN_SHIFT = 0.07
# ... or the estimated head rotation must change by this many degrees.
TURN_DEGREES = 10.0


@dataclass(frozen=True)
class FrameMeasure:
    faces: int  # faces in the photo (the landmarker looks for up to two)
    blink: float  # mean eyeBlinkLeft/Right blendshape: 0 open, 1 closed
    eye_ratio: float  # eye opening height / width from landmarks; smaller is more closed
    yaw_shift: float  # nose position across the face: 0 centered, +/- turned
    yaw_degrees: float  # head rotation from the landmarker's transformation matrix
    embedding: np.ndarray | None  # SFace 128-d face feature, L2-normalised; None when no face was aligned

    def summary(self) -> dict[str, float | int]:
        return {"faces": self.faces, "blink": round(self.blink, 2), "eye": round(self.eye_ratio, 3),
                "shift": round(self.yaw_shift, 3), "yaw": round(self.yaw_degrees, 1)}


def cosine(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-12))


def check_liveness(frames: list[FrameMeasure], expect_turn: bool) -> tuple[bool, str]:
    """Returns (passed, reason). The reason is logged, never sent to the phone."""
    if len(frames) != (4 if expect_turn else 3):
        return False, "frame_count"
    if any(frame.faces != 1 or frame.embedding is None for frame in frames):
        return False, "face_count"
    center, closed, reopened = frames[0], frames[1], frames[2]

    score_rise = closed.blink - max(center.blink, reopened.blink)
    open_eyes = min(center.eye_ratio, reopened.eye_ratio)
    if not (score_rise >= BLINK_SCORE_RISE or (open_eyes > 0 and closed.eye_ratio <= BLINK_EYE_RATIO * open_eyes)):
        return False, "blink"

    if expect_turn:
        turned = frames[3]
        if not (abs(turned.yaw_shift - center.yaw_shift) >= TURN_SHIFT
                or abs(turned.yaw_degrees - center.yaw_degrees) >= TURN_DEGREES):
            return False, "turn"

    for frame in frames[1:]:
        if cosine(frame.embedding, center.embedding) < SAME_PERSON_THRESHOLD:
            return False, "identity_changed"
    return True, "ok"


def face_template(frames: list[FrameMeasure]) -> np.ndarray:
    """Average of the two open-eye, frontal photos (center and reopened), L2-normalised."""
    joined = frames[0].embedding + frames[2].embedding
    return (joined / np.linalg.norm(joined)).astype(np.float32)


def match(template: np.ndarray, frames: list[FrameMeasure]) -> tuple[bool, float]:
    score = cosine(template, face_template(frames))
    return score >= MATCH_THRESHOLD, score
