"""Face templates (128 numbers per person, never photos), encrypted with AES-256-GCM before saving.

The subject is the opaque key the mobile API sends; it changes with consent, so withdrawn or replaced
consent leaves the old template unreachable. The template is bound to the subject and processor version.
"""
from __future__ import annotations

import os

import numpy as np
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


def _aad(subject: str, version: str) -> bytes:
    return f"{subject}\n{version}".encode()


def seal(key: bytes, subject: str, version: str, template: np.ndarray) -> tuple[bytes, bytes]:
    nonce = os.urandom(12)
    return nonce, AESGCM(key).encrypt(nonce, template.astype("<f4").tobytes(), _aad(subject, version))


def unseal(key: bytes, subject: str, version: str, nonce: bytes, ciphertext: bytes) -> np.ndarray:
    return np.frombuffer(AESGCM(key).decrypt(nonce, ciphertext, _aad(subject, version)), dtype="<f4").copy()


class MemoryStore:
    """For tests."""

    def __init__(self, key: bytes) -> None:
        self._key, self._rows = key, {}

    def save(self, subject: str, version: str, template: np.ndarray) -> None:
        self._rows[subject] = (version, *seal(self._key, subject, version, template))

    def load(self, subject: str, version: str) -> np.ndarray | None:
        row = self._rows.get(subject)
        if not row or row[0] != version:
            return None
        return unseal(self._key, subject, version, row[1], row[2])


class PostgresStore:
    """Keeps templates in their own schema of the app's PostgreSQL database, apart from Prisma's tables."""

    def __init__(self, url: str, key: bytes) -> None:
        import psycopg

        self._connect = lambda: psycopg.connect(url, autocommit=True, connect_timeout=10)
        self._key = key
        with self._connect() as db:
            db.execute("CREATE SCHEMA IF NOT EXISTS face_processor")
            db.execute("""CREATE TABLE IF NOT EXISTS face_processor.templates (
                subject text PRIMARY KEY,
                processor_version text NOT NULL,
                nonce bytea NOT NULL,
                ciphertext bytea NOT NULL,
                updated_at timestamptz NOT NULL DEFAULT now())""")

    def save(self, subject: str, version: str, template: np.ndarray) -> None:
        nonce, ciphertext = seal(self._key, subject, version, template)
        with self._connect() as db:
            db.execute("""INSERT INTO face_processor.templates (subject, processor_version, nonce, ciphertext)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (subject) DO UPDATE SET processor_version = EXCLUDED.processor_version,
                  nonce = EXCLUDED.nonce, ciphertext = EXCLUDED.ciphertext, updated_at = now()""",
                       (subject, version, nonce, ciphertext))

    def load(self, subject: str, version: str) -> np.ndarray | None:
        with self._connect() as db:
            row = db.execute("SELECT nonce, ciphertext FROM face_processor.templates WHERE subject = %s AND processor_version = %s",
                             (subject, version)).fetchone()
        return unseal(self._key, subject, version, bytes(row[0]), bytes(row[1])) if row else None
