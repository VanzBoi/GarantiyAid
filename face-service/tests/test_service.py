"""Decision, storage and HTTP contract tests. No models or photos needed: measurements are synthetic."""
import json
import os
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import numpy as np

from face_service.decisions import FrameMeasure, check_liveness
from face_service.server import Service, handler_for
from face_service.store import MemoryStore, seal, unseal

SECRET = "s" * 40
VERSION = "test-version"
rng = np.random.default_rng(7)


def person() -> np.ndarray:
    vector = rng.normal(size=128).astype(np.float32)
    return vector / np.linalg.norm(vector)


def near(vector: np.ndarray, noise: float = 0.3) -> np.ndarray:
    moved = vector + rng.normal(scale=noise / np.sqrt(128), size=128).astype(np.float32)
    return moved / np.linalg.norm(moved)


def capture(face: np.ndarray, turn: bool = True, **changes) -> list[FrameMeasure]:
    frames = [
        FrameMeasure(1, 0.05, 0.30, 0.00, 1.0, near(face)),   # center
        FrameMeasure(1, 0.70, 0.12, 0.01, 2.0, near(face)),   # eyes closed
        FrameMeasure(1, 0.06, 0.29, 0.01, 1.5, near(face)),   # eyes reopened
        FrameMeasure(1, 0.04, 0.28, 0.15, 22.0, near(face)),  # head turned
    ][: 4 if turn else 3]
    for index, measure in changes.items():
        frames[int(index[1:])] = measure
    return frames


class FakeMeasurer:
    def __init__(self) -> None:
        self.next: list[FrameMeasure] = []

    def measure_all(self, frames):
        if any(frame == "broken" for frame in frames):
            raise ValueError("not an image")
        return self.next


class LivenessTests(unittest.TestCase):
    def test_a_guided_capture_passes(self):
        self.assertEqual(check_liveness(capture(person()), expect_turn=True), (True, "ok"))
        self.assertEqual(check_liveness(capture(person(), turn=False), expect_turn=False), (True, "ok"))

    def test_a_still_photo_fails_the_blink(self):
        face = person()
        still = FrameMeasure(1, 0.05, 0.30, 0.0, 1.0, near(face))
        self.assertEqual(check_liveness([still, still, still, FrameMeasure(1, 0.05, 0.3, 0.15, 22, near(face))], True), (False, "blink"))

    def test_blink_passes_on_eye_shape_alone(self):
        face = person()
        frames = capture(face, f1=FrameMeasure(1, 0.10, 0.12, 0.0, 1.0, near(face)))  # Low blink score, eyes clearly narrower.
        self.assertEqual(check_liveness(frames, True), (True, "ok"))

    def test_no_head_turn_fails(self):
        face = person()
        self.assertEqual(check_liveness(capture(face, f3=FrameMeasure(1, 0.05, 0.3, 0.02, 3.0, near(face))), True), (False, "turn"))

    def test_turn_passes_on_rotation_estimate_alone(self):
        face = person()
        self.assertEqual(check_liveness(capture(face, f3=FrameMeasure(1, 0.05, 0.3, 0.02, -15.0, near(face))), True), (True, "ok"))

    def test_another_face_or_none_fails(self):
        face = person()
        self.assertEqual(check_liveness(capture(face, f2=FrameMeasure(1, 0.05, 0.3, 0.0, 1.0, person())), True), (False, "identity_changed"))
        self.assertEqual(check_liveness(capture(face, f0=FrameMeasure(2, 0.05, 0.3, 0.0, 1.0, near(face))), True), (False, "face_count"))
        self.assertEqual(check_liveness(capture(face, f1=FrameMeasure(0, 0, 0, 0, 0, None)), True), (False, "face_count"))
        self.assertEqual(check_liveness(capture(face)[:3], True), (False, "frame_count"))


class StoreTests(unittest.TestCase):
    def test_templates_are_encrypted_and_bound_to_subject_and_version(self):
        key = os.urandom(32)
        template = person()
        nonce, sealed = seal(key, "subject-a", VERSION, template)
        self.assertNotIn(template.astype("<f4").tobytes()[:16], sealed)
        np.testing.assert_array_equal(unseal(key, "subject-a", VERSION, nonce, sealed), template)
        for subject, version in (("subject-b", VERSION), ("subject-a", "other")):
            with self.assertRaises(Exception):
                unseal(key, subject, version, nonce, sealed)


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.measurer = FakeMeasurer()
        self.service = Service(SECRET, VERSION, MemoryStore(os.urandom(32)), self.measurer)

    def call(self, purpose, frames=None, **overrides):
        count = 4 if purpose == "enroll" else 3
        payload = {"subject": "subject-" + "a" * 20, "challenge": {"id": "challenge-1", "purpose": purpose, "poses": []},
                   "frames": frames or ["photo"] * count, "processorVersion": VERSION, **overrides}
        return self.service.process(purpose, payload)

    def test_enroll_then_verify_the_same_person_and_reject_another(self):
        face = person()
        self.measurer.next = capture(face)
        status, body = self.call("enroll")
        self.assertEqual(status, 200)
        self.assertEqual(body, {"subject": "subject-" + "a" * 20, "challengeId": "challenge-1", "processorVersion": VERSION,
                                "simulated": False, "livenessPassed": True, "enrolled": True})
        self.measurer.next = capture(face, turn=False)
        status, body = self.call("verify")
        self.assertEqual((status, body["livenessPassed"], body["facesCompared"], body["matched"]), (200, True, True, True))
        self.measurer.next = capture(person(), turn=False)
        status, body = self.call("verify")
        self.assertEqual((status, body["facesCompared"], body["matched"]), (200, True, False))

    def test_failed_liveness_saves_nothing(self):
        face = person()
        self.measurer.next = capture(face, f1=FrameMeasure(1, 0.05, 0.30, 0.0, 1.0, near(face)))
        status, body = self.call("enroll")
        self.assertEqual((status, body["livenessPassed"], body["enrolled"]), (200, False, False))
        self.measurer.next = capture(face, turn=False)
        self.assertEqual(self.call("verify")[0], 404)

    def test_unreadable_photos_fail_liveness_instead_of_erroring(self):
        status, body = self.call("enroll", frames=["broken"] * 4)
        self.assertEqual((status, body["livenessPassed"]), (200, False))

    def test_bad_requests(self):
        self.assertEqual(self.call("enroll", frames=["photo"] * 3)[0], 400)
        self.assertEqual(self.call("verify", challenge={"id": "c", "purpose": "enroll"})[0], 400)
        self.assertEqual(self.call("enroll", subject="short")[0], 400)
        self.assertEqual(self.call("enroll", processorVersion="old")[0], 409)


class HttpTests(unittest.TestCase):
    def setUp(self):
        self.measurer = FakeMeasurer()
        service = Service(SECRET, VERSION, MemoryStore(os.urandom(32)), self.measurer)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), handler_for(service))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def post(self, path, body, token=SECRET):
        request = urllib.request.Request(self.base + path, data=json.dumps(body).encode(), method="POST",
                                         headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"})
        try:
            with urllib.request.urlopen(request) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read())

    def test_health_key_and_enroll(self):
        with urllib.request.urlopen(self.base + "/health") as response:
            self.assertEqual(json.loads(response.read()), {"status": "ok", "processorVersion": VERSION})
        body = {"subject": "subject-" + "b" * 20, "challenge": {"id": "c-2", "purpose": "enroll", "poses": []},
                "frames": ["photo"] * 4, "processorVersion": VERSION}
        self.assertEqual(self.post("/v1/enroll", body, token="wrong")[0], 401)
        self.measurer.next = capture(person())
        status, reply = self.post("/v1/enroll", body)
        self.assertEqual((status, reply["enrolled"], reply["challengeId"]), (200, True, "c-2"))
        self.assertEqual(self.post("/v1/unknown", body)[0], 404)


if __name__ == "__main__":
    unittest.main()
