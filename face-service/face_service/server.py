"""HTTP face processor for the GarantiyAid mobile API (backend/src/face-processor.ts holds the client side).

POST /v1/enroll and /v1/verify, Authorization: Bearer <FACE_PROCESSOR_SECRET>
  body:  {subject, challenge: {id, purpose, poses, ...}, frames: [base64 JPEG/PNG], processorVersion}
  reply: {subject, challengeId, processorVersion, simulated: false, livenessPassed,
          enrolled (enroll) | facesCompared + matched (verify)}
GET /health needs no key and reveals nothing about people.
"""
from __future__ import annotations

import base64
import binascii
import hmac
import json
import logging
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Protocol

import numpy as np

from .decisions import FrameMeasure, check_liveness, face_template, match

log = logging.getLogger("face")
MAX_BODY = 16 * 1024 * 1024  # 4 photos of up to 2 MB, base64 encoded, plus JSON.


class Measurer(Protocol):
    def measure_all(self, frames: list[str]) -> list[FrameMeasure]: ...


class Store(Protocol):
    def save(self, subject: str, version: str, template: np.ndarray) -> None: ...
    def load(self, subject: str, version: str) -> np.ndarray | None: ...


class Service:
    def __init__(self, secret: str, version: str, store: Store, measurer: Measurer) -> None:
        self.secret, self.version, self.store, self.measurer = secret, version, store, measurer

    def authorized(self, header: str | None) -> bool:
        return hmac.compare_digest((header or "").encode(), f"Bearer {self.secret}".encode())

    def process(self, purpose: str, payload: Any) -> tuple[int, dict[str, Any]]:
        if not isinstance(payload, dict):
            return 400, {"error": "INVALID_BODY"}
        subject, challenge, frames = payload.get("subject"), payload.get("challenge"), payload.get("frames")
        if not isinstance(subject, str) or not 16 <= len(subject) <= 256:
            return 400, {"error": "INVALID_SUBJECT"}
        if not isinstance(challenge, dict) or not isinstance(challenge.get("id"), str) or challenge.get("purpose") != purpose:
            return 400, {"error": "INVALID_CHALLENGE"}
        expected = 4 if purpose == "enroll" else 3
        if not isinstance(frames, list) or len(frames) != expected or not all(isinstance(frame, str) for frame in frames):
            return 400, {"error": "INVALID_FRAMES"}
        if payload.get("processorVersion") != self.version:
            return 409, {"error": "VERSION_MISMATCH"}

        reply: dict[str, Any] = {"subject": subject, "challengeId": challenge["id"], "processorVersion": self.version, "simulated": False}
        try:
            measures = self.measurer.measure_all(frames)
        except ValueError:
            log.info("%s rejected: unreadable photo", purpose)
            return 200, {**reply, "livenessPassed": False, **self._empty(purpose)}

        passed, reason = check_liveness(measures, expect_turn=purpose == "enroll")
        details = [measure.summary() for measure in measures]
        if not passed:
            log.info("%s rejected: %s %s", purpose, reason, details)
            return 200, {**reply, "livenessPassed": False, **self._empty(purpose)}

        if purpose == "enroll":
            self.store.save(subject, self.version, face_template(measures))
            log.info("enroll ok %s", details)
            return 200, {**reply, "livenessPassed": True, "enrolled": True}

        template = self.store.load(subject, self.version)
        if template is None:
            log.warning("verify: no saved face for this subject")
            return 404, {"error": "NOT_ENROLLED"}
        matched, score = match(template, measures)
        log.info("verify %s score=%.3f %s", "matched" if matched else "not matched", score, details)
        return 200, {**reply, "livenessPassed": True, "facesCompared": True, "matched": matched}

    @staticmethod
    def _empty(purpose: str) -> dict[str, Any]:
        return {"enrolled": False} if purpose == "enroll" else {"facesCompared": False, "matched": False}


def handler_for(service: Service):
    class Handler(BaseHTTPRequestHandler):
        server_version = "GarantiyAidFace"
        sys_version = ""

        def log_message(self, format: str, *args: Any) -> None:  # Access log without bodies or headers.
            log.debug("%s %s", self.command, self.path)

        def _send(self, status: int, body: dict[str, Any]) -> None:
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:
            if self.path == "/health":
                self._send(200, {"status": "ok", "processorVersion": service.version})
            else:
                self._send(404, {"error": "NOT_FOUND"})

        def do_POST(self) -> None:
            purpose = {"/v1/enroll": "enroll", "/v1/verify": "verify"}.get(self.path)
            if not purpose:
                self._send(404, {"error": "NOT_FOUND"})
                return
            if not service.authorized(self.headers.get("Authorization")):
                self._send(401, {"error": "UNAUTHORIZED"})
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = -1
            if length <= 0 or length > MAX_BODY:
                self._send(413, {"error": "BODY_SIZE"})
                return
            try:
                payload = json.loads(self.rfile.read(length))
            except (ValueError, UnicodeDecodeError):
                self._send(400, {"error": "INVALID_JSON"})
                return
            try:
                status, body = service.process(purpose, payload)
            except Exception:  # Never echo photos, templates or internals.
                log.exception("%s failed", purpose)
                status, body = 500, {"error": "PROCESSOR_ERROR"}
            self._send(status, body)

    return Handler


def _required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise SystemExit(f"{name} is required.")
    return value


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    secret = _required("FACE_PROCESSOR_SECRET")
    if len(secret) < 32:
        raise SystemExit("FACE_PROCESSOR_SECRET must contain at least 32 characters.")
    try:
        key = base64.b64decode(_required("FACE_TEMPLATE_KEY"), validate=True)
    except binascii.Error:
        key = b""
    if len(key) != 32:
        raise SystemExit("FACE_TEMPLATE_KEY must be 32 random bytes in base64.")

    from .analysis import Analyzer
    from .store import PostgresStore

    service = Service(secret, _required("FACE_PROCESSOR_VERSION"), PostgresStore(_required("DATABASE_URL"), key), Analyzer())
    port = int(os.environ.get("PORT", "8080"))
    server = ThreadingHTTPServer(("0.0.0.0", port), handler_for(service))
    log.info("face processor %s listening on port %d", service.version, port)
    server.serve_forever()


if __name__ == "__main__":
    main()
