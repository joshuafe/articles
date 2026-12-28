"""No real hub, network, home directory or credentials required."""
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

if __package__:
    from . import bridge
else:
    import bridge

HOST = "a" * 20 + ".supabase.co"
URL = "https://" + HOST
TOKEN = "fpm_claude_" + "a" * 48
PROFILE = ["--profile", "claude"]


class BridgeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        env = patch.dict(os.environ, {"HOME": temp.name, "FPM_TOKEN": TOKEN, "FPM_HUB_URL": URL}, clear=True)
        env.start()
        self.addCleanup(env.stop)
        fake = patch.object(bridge.http.client, "HTTPSConnection")
        self.https = fake.start()
        self.addCleanup(fake.stop)
        self.conn = self.https.return_value
        self.conn.request.side_effect = self.respond
        self.sent = []
        self.available = bridge.CONTRIBUTE
        self.project = {"id": "e1d0318b-a485-4af6-8010-5b6733fd3bb9", "name": "Frictionless PM"}
        self.status = 200
        self.error = False

    def respond(self, method, path, payload, headers):
        msg = json.loads(payload)
        self.sent.append(msg)
        result = {
            "initialize": {"serverInfo": {"name": "frictionless-pm", "version": "0.2.0"},
                           "protocolVersion": "2025-06-18"},
            "tools/list": {"tools": [{"name": n} for n in self.available]},
            "tools/call": {"content": [{"type": "text", "text": "Résumé\n![remote](https://example.org/)"}],
                           "structuredContent": {"project": self.project}, "isError": self.error},
        }.get(msg["method"], {})
        response = self.conn.getresponse.return_value
        response.status = self.status if "id" in msg else 202
        response.read.return_value = json.dumps(
            {"jsonrpc": "2.0", "result": result, "id": msg.get("id")}).encode()

    def run_cli(self, *args, stdin=""):
        out, err = io.StringIO(), io.StringIO()
        with patch("sys.stdout", out), patch("sys.stderr", err), patch("sys.stdin", io.StringIO(stdin)):
            code = bridge.main(PROFILE + list(args))
        self.assertNotIn(TOKEN, out.getvalue() + err.getvalue())
        return code, out.getvalue(), err.getvalue()

    def test_check_only_discovers_and_uses_bearer_header(self):
        code, out, err = self.run_cli("--check")
        self.assertEqual((code, err), (0, ""))
        self.assertIn("0.2.0", out)
        self.assertIn("resume_project", out)
        self.assertIn("Advertised access: contribute", out)
        self.assertEqual([msg["method"] for msg in self.sent],
                         ["initialize", "notifications/initialized", "tools/list"])
        self.https.assert_called_with(HOST, timeout=30)
        for call in self.conn.request.call_args_list:
            method, path, body, headers = call.args
            self.assertEqual((method, path), ("POST", "/functions/v1/mcp"))
            self.assertNotIn(TOKEN.encode(), body)
            self.assertEqual(headers["Authorization"], "Bearer " + TOKEN)
        self.assertEqual(headers["MCP-Protocol-Version"], "2025-06-18")

    def test_check_flags_incomplete_deployment(self):
        self.available = {"now", "capture", "update_step"}
        code, out, err = self.run_cli("--check")
        self.assertEqual(code, 1)
        self.assertIn("now", out)
        self.assertIn("Missing memory access", err)

    def test_check_and_export_with_read_profile(self):
        self.available = {"search", "fetch", "resume_project", "now", "list_plan"}
        code, out, err = self.run_cli("--check")
        self.assertEqual((code, err), (0, ""))
        self.assertIn("Advertised access: read", out)
        self.assertNotIn("remember", out)
        self.assertFalse(any(msg["method"] == "tools/call" for msg in self.sent))
        for project in ("frictionless PM", self.project["id"]):
            code, out, err = self.run_cli("--export", project)
            self.assertEqual((code, err), (0, ""))
            self.assertIn("Résumé", out)
        self.assertEqual(self.run_cli("--export", "different project")[:2], (1, ""))
        self.assertEqual(self.run_cli("--export", "Frictionless")[:2], (1, ""))
        self.assertTrue(all(msg["params"]["name"] == "resume_project"
                            for msg in self.sent if msg["method"] == "tools/call"))

    def test_check_rejects_unknown_grants(self):
        self.available = bridge.READ | {"accept_proposal"}
        self.assertEqual(self.run_cli("--check")[0], 1)

    def test_export_one_project_or_nothing(self):
        code, out, err = self.run_cli("--export", "Frictionless PM")
        self.assertEqual((code, err), (0, ""))
        self.assertIn("Read-only snapshot", out)
        self.assertIn("UTC", out)
        self.assertIn("    Résumé\n    ![remote]", out)
        self.assertEqual(self.sent[-1]["params"],
                         {"name": "resume_project", "arguments": {"project": "Frictionless PM"}})
        self.assertEqual(sum(msg["method"] == "tools/call" for msg in self.sent), 1)
        self.error = True
        self.assertEqual(self.run_cli("--export", "secret project")[:2], (1, ""))
        self.assertEqual(self.run_cli("--export", "  ")[:2], (1, ""))

    def test_stdio_preserves_ids_params_and_suppresses_notifications(self):
        requests = [{"jsonrpc": "2.0", "method": "initialize", "id": 0},
                    {"jsonrpc": "2.0", "method": "notifications/initialized"},
                    {"jsonrpc": "2.0", "method": "tools/call", "id": "X",
                     "params": {"name": "search", "arguments": {"query": "two\nlines"}}}]
        code, out, err = self.run_cli(stdin="\n".join(map(json.dumps, requests)))
        self.assertEqual((code, err), (0, ""))
        self.assertEqual(self.sent, requests)
        self.assertEqual([json.loads(line)["id"] for line in out.splitlines()], [0, "X"])

    def test_ignore_mac_key_and_reject_insecure_files_or_switch_of_host(self):
        os.environ.pop("FPM_TOKEN")
        os.environ.pop("FPM_HUB_URL")
        config = self.home / "Library/Application Support/FrictionlessNotes/hub.json"
        config.parent.mkdir(parents=True)
        config.write_text(json.dumps({"url": URL + "/", "key": "fpm_mac_" + "d" * 48}))
        self.assertEqual(self.run_cli("--check")[0], 1)
        self.https.assert_not_called()
        with patch("getpass.getpass", return_value=TOKEN):
            self.assertEqual(self.run_cli("--setup")[0], 0)
        path = self.home / ".frictionless-clients/claude.json"
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(path.parent.stat().st_mode & 0o777, 0o700)
        self.assertEqual(self.run_cli("--check")[0], 0)
        self.https.reset_mock()
        path.chmod(0o644)
        self.assertEqual(self.run_cli("--check")[0], 1)
        path.chmod(0o600)
        os.environ["FPM_HUB_URL"] = "https://" + "b" * 20 + ".supabase.co"
        self.assertEqual(self.run_cli("--check")[0], 1)
        self.https.assert_not_called()

    def test_invalid_hosts_and_non_profile_keys_never_connect(self):
        for bad in ("http://" + HOST, URL + "/secret", URL + ".invalid", URL + "?x", URL + "@evil"):
            os.environ["FPM_HUB_URL"] = bad
            self.assertEqual(self.run_cli("--check")[0], 1)
        os.environ["FPM_HUB_URL"] = URL
        for bad in ("mac", "feed", "cron", "codex", "device", "other"):
            os.environ["FPM_TOKEN"] = "fpm_" + bad + "_" + "a" * 48
            self.assertEqual(self.run_cli("--check")[0], 1)
        self.https.assert_not_called()

    def test_reject_redirects_and_never_retry_or_log_body(self):
        for status in (302, 307, 401, 403, 500):
            self.https.reset_mock()
            self.status = status
            self.assertEqual(self.run_cli("--check")[:2], (1, ""))
            self.https.assert_called_once()
        self.conn.request.side_effect = OSError(TOKEN)
        self.assertEqual(self.run_cli("--check")[:2], (1, ""))

    def test_no_anonymous_writes_or_malformed_stdio(self):
        for bad in ("secret-project", '{"method":"tools/call","jsonrpc":"2.0"}'):
            code, out, err = self.run_cli(stdin=bad)
            self.assertEqual((code, out), (1, ""))
            self.assertNotIn("secret-project", err)
        self.https.assert_not_called()


if __name__ == "__main__":
    unittest.main()
