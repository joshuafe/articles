"""Run from hub with python3 -B -m unittest discover -s tests -p test_doctor.py."""
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import doctor

HOST = "a" * 20 + ".supabase.co"
MAC = "fpm_mac_" + "1" * 48
ASSISTANT = "fpm_claude_" + "2" * 48


class DoctorTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.config = self.root / "hub.json"
        self.config.write_text(json.dumps({"url": "https://" + HOST + "/", "key": MAC}))
        (self.root / "hub-tokens.txt").write_text("Claude: " + ASSISTANT)
        (self.root / "ledger.json").write_text("DO NOT PRINT THIS")
        client = patch.object(doctor.http.client, "HTTPSConnection")
        self.client = client.start()
        self.addCleanup(client.stop)
        self.response = self.client.return_value.getresponse.return_value
        self.response.status = 200
        self.response.read.return_value = b'{"name":"frictionless-pm","version":"0.1.0"}'

    def report(self, *args):
        output = io.StringIO()
        with redirect_stdout(output):
            result = doctor.main(["--dir", str(self.root), *args])
        for private in (MAC, ASSISTANT, HOST, "DO NOT PRINT THIS", str(self.root)):
            self.assertNotIn(private, output.getvalue())
        return result, output.getvalue()

    def test_only_public_route(self):
        code, text = self.report()
        self.assertEqual(code, 0)
        self.assertIn("claude", text)
        self.assertIn("0.1.0", text)
        self.client.assert_called_once_with(HOST, timeout=6)
        self.client.return_value.request.assert_called_once_with("GET", "/functions/v1/mcp")
        self.client.return_value.close.assert_called_once()

    def test_offline(self):
        self.assertEqual(self.report("--offline")[0], 0)
        self.client.assert_not_called()

    def test_missing_or_unsafe_config(self):
        self.config.unlink()
        self.assertEqual(self.report()[0], 1)
        for url in ("https://evil.example", "http://" + HOST, "https://" + HOST + "?" + MAC,
                    "https://" + MAC + "@" + HOST, "https://" + HOST + "/mcp/" + ASSISTANT, None):
            self.config.write_text(json.dumps({"url": url, "key": MAC}))
            self.assertEqual(self.report()[0], 1)
        self.client.assert_not_called()

    def test_malformed_mac_key(self):
        self.config.write_text(json.dumps({"url": "https://" + HOST, "key": ASSISTANT}))
        self.assertEqual(self.report("--offline")[0], 1)

    def test_redirect_and_untrusted_response(self):
        self.response.status = 302
        self.assertEqual(self.report()[0], 1)
        self.response.read.assert_not_called()
        self.response.status = 200
        self.response.read.return_value = json.dumps({"name": "frictionless-pm", "version": MAC}).encode()
        self.assertEqual(self.report()[0], 1)
        self.response.read.side_effect = OSError(ASSISTANT)
        self.assertEqual(self.report()[0], 1)


if __name__ == "__main__":
    unittest.main()
