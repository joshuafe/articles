"""Offline contract checks. Run python3 -B -m unittest -v test_configs here."""
import json
from pathlib import Path
import re
from string import Template
import unittest

ROOT = Path(__file__).resolve().parent
ENDPOINT = "https://zxslnlhnfsaglobsfodn.supabase.co/functions/v1/mcp"
READ = {"search", "fetch", "now", "list_plan", "resume_project"}


def load(path):
    return json.loads((ROOT / path).read_text())


class ConfigTests(unittest.TestCase):
    def check_http(self, entry, field, token_name):
        self.assertEqual(entry[field], ENDPOINT)
        self.assertNotIn("command", entry)
        self.assertEqual(entry["headers"], {"Authorization": "Bearer ${" + token_name + "}"})
        header = entry["headers"]["Authorization"]
        if not token_name.startswith("input:"):
            self.assertEqual(Template(header).substitute({token_name: "example"}), "Bearer example")

    def test_antigravity(self):
        manifest = load("antigravity/plugin.json")
        self.assertRegex(manifest["name"], "^[a-z0-9]+(-[a-z0-9]+)*$")
        self.assertRegex(manifest["version"], r"^\d+\.\d+\.\d+$")
        entry = load("antigravity/mcp_config.json")["mcpServers"]["hub"]
        variable, = entry["variables"]
        self.assertEqual(variable["name"], "FPM_ANTIGRAVITY_TOKEN")
        self.check_http(entry, "serverUrl", variable["name"])

    def test_gemini_cli(self):
        manifest = load("gemini-cli/gemini-extension.json")
        variable, = manifest["settings"]
        self.assertIs(variable["sensitive"], True)
        self.assertEqual(variable["envVar"], "FPM_GEMINI_TOKEN")
        entry = manifest["mcpServers"][manifest["name"]]
        self.assertEqual(set(entry["includeTools"]), READ)
        self.check_http(entry, "httpUrl", variable["envVar"])

    def test_copilot(self):
        profile = load("copilot/mcp-config.json")
        self.assertEqual(list(profile), ["mcpServers"])
        entry = profile["mcpServers"]["frictionless-pm"]
        self.assertEqual(entry["type"], "http")
        self.assertEqual(set(entry["tools"]), READ)
        self.check_http(entry, "url", "FPM_COPILOT_TOKEN")

    def test_vscode_local(self):
        profile = load("vscode-local/mcp.json")
        prompt, = profile["inputs"]
        self.assertIs(prompt["password"], True)
        self.assertEqual(prompt["type"], "promptString")
        entry = profile["servers"]["frictionless-pm"]
        self.assertEqual(entry["type"], "http")
        self.check_http(entry, "url", "input:" + prompt["id"])

    def test_no_issued_credential(self):
        for source in [*ROOT.rglob("*.json"), ROOT / "README.md"]:
            self.assertIsNone(re.search(r"\bfpm_[a-z]+_[a-f0-9]{48}\b", source.read_text()), str(source))


if __name__ == "__main__":
    unittest.main()
