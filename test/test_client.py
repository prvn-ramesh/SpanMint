"""Integration tests against a temporary SpanMint server."""

import json
import os
import subprocess
import unittest
from http.cookiejar import CookieJar
from urllib.request import HTTPCookieProcessor, Request, build_opener

from spanmint import SpanMint, SpanMintError


class TestClient(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = subprocess.Popen(
            ["node", "server.js"],
            env={
                **os.environ,
                "HOST": "127.0.0.1",
                "PORT": "0",
                "DATABASE_URL": "sqlite:///:memory:",
                "SECURE_COOKIE": "false",
            },
            stdout=subprocess.PIPE,
            text=True,
        )
        cls.addClassCleanup(cls.server.stdout.close)
        cls.addClassCleanup(cls.server.wait, timeout=5)
        cls.addClassCleanup(cls.server.terminate)
        cls.base = "http://127.0.0.1:" + cls.server.stdout.readline().split()[-1]
        cls.http = build_opener(HTTPCookieProcessor(CookieJar()))
        cls.call(
            "signup", name="Client", email="client@example.org", password="testpass123"
        )
        cls.project = cls.call("state")["projects"][0]["id"]
        key = cls.call("key", project=cls.project, name="sdk")["secret"]
        cls.client = SpanMint(key, cls.base)

    @classmethod
    def call(cls, path, **data):
        req = Request(
            cls.base + "/api/" + path,
            data=json.dumps(data).encode(),
            headers={"Content-Type": "application/json"},
        )
        with cls.http.open(req, timeout=5) as res:
            return json.load(res)

    def test_trace(self):
        with (
            self.client.trace("assistant", sessionId="test") as trace,
            trace.span("tool", type="TOOL") as span,
        ):
            span["output"] = "Paris"
        data = self.call("detail", project=self.project, id=trace["id"])
        self.assertEqual(data["spans"][0]["output"], "Paris")
        self.assertEqual(data["sessionId"], "test")
        self.assertGreaterEqual(data["latencyMs"], data["spans"][0]["latencyMs"])

    def test_error(self):
        with (
            self.assertRaisesRegex(ValueError, "sensitive"),
            self.client.trace("failed") as trace,
        ):
            raise ValueError("sensitive")
        data = self.call("detail", project=self.project, id=trace["id"])
        self.assertEqual(data["status"], "error")
        self.assertNotIn("sensitive", json.dumps(data))

    def test_invalid_key(self):
        with self.assertRaisesRegex(SpanMintError, "401"):
            SpanMint("invalid", self.base).send_trace("test")
