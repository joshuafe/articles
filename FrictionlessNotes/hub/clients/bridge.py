#!/usr/bin/env python3
"""Forward newline-delimited MCP JSON-RPC to one Frictionless hub. Python 3.9+, macOS/Linux."""
import argparse
import datetime
import getpass
import http.client
import json
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
import textwrap
import warnings


PROFILES = ("chatgpt", "codex", "claude", "gemini", "antigravity", "copilot")
READ = {"now", "list_plan", "search", "fetch", "resume_project"}
CONTRIBUTE = READ | {"capture", "update_step", "remember", "propose", "add_steps", "add_target"}
PROTOCOL = "2025-11-25"
LIMIT = 4 * 1024 * 1024


class BridgeError(Exception):
    """Only constant diagnostic messages go to stderr."""


def host_name():
    url = os.environ.get("FPM_HUB_URL")
    if url is None:
        path = Path.home() / "Library/Application Support/FrictionlessNotes/hub.json"
        # Only this field is used. The Mac device credential has different privileges.
        url = json.loads(path.read_text(encoding="utf-8"))["url"]
    match = re.fullmatch(r"https://([a-z0-9]{20}\.supabase\.co)/?", url)
    if not match:
        raise BridgeError("Set FPM_HUB_URL to the HTTPS Supabase project origin.")
    return match[1]


def check_token(profile, token):
    if profile not in PROFILES or not re.fullmatch(r"fpm_" + profile + r"_[a-f0-9]{48}", token):
        raise BridgeError("Expected an assistant token issued for this profile.")
    return token


def require_private(info, folder):
    kind = stat.S_ISDIR if folder else stat.S_ISREG
    if not kind(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise BridgeError("Profile directory and file must be private and owned by you.")


def credentials(host, profile, setup=False):
    if not setup and "FPM_TOKEN" in os.environ:
        return check_token(profile, os.environ["FPM_TOKEN"])
    folder = Path.home() / ".frictionless-clients"
    path = folder / (profile + ".json")
    if setup:
        folder.mkdir(mode=0o700, exist_ok=True)
    if not folder.exists():
        raise BridgeError("Run --setup for this profile first.")
    require_private(folder.lstat(), True)
    if setup:
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            token = check_token(profile, getpass.getpass("Assistant token (hidden): "))
        # Write the new private file completely before replacing the old one.
        tmp = tempfile.NamedTemporaryFile(mode="w", dir=folder, delete=False)
        try:
            with tmp:
                json.dump({"host": host, "token": token}, tmp)
            os.replace(tmp.name, path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)
        return None
    if not path.exists():
        raise BridgeError("Run --setup for this profile first.")
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)) as stream:
        require_private(os.fstat(stream.fileno()), False)
        data = json.load(stream)
    if data["host"] != host:
        raise BridgeError("Hub changed. Verify the destination and run --setup again.")
    return check_token(profile, data["token"])


class Hub:
    def __init__(self, host, token):
        self.host, self.token, self.protocol = host, token, None

    def send(self, msg):
        headers = {"Authorization": "Bearer " + self.token, "Content-Type": "application/json",
                   "Accept": "application/json, text/event-stream"}
        if self.protocol:
            headers["MCP-Protocol-Version"] = self.protocol
        # One POST per input. HTTPSConnection verifies certificates and never follows redirects.
        conn = http.client.HTTPSConnection(self.host, timeout=30)
        try:
            conn.request("POST", "/functions/v1/mcp", json.dumps(msg, allow_nan=False).encode(), headers)
            response = conn.getresponse()
            if response.status in (401, 403):
                raise BridgeError("The hub rejected this credential.")
            if response.status in (202, 204) and "id" not in msg:
                return None
            if response.status != 200:
                raise BridgeError("Hub request failed. Verify any pending write before retrying.")
            payload = response.read(LIMIT + 1)
        finally:
            conn.close()
        if len(payload) > LIMIT or self.token.encode() in payload:
            raise BridgeError("Unsafe hub response.")
        reply = json.loads(payload)
        if (not isinstance(reply, dict) or reply.get("jsonrpc") != "2.0"
                or reply.get("id") != msg.get("id") or ("result" in reply) == ("error" in reply)):
            raise BridgeError("Invalid hub response.")
        if "id" not in msg:
            return None
        if msg["method"] == "initialize" and "result" in reply:
            version = reply["result"].get("protocolVersion", "")
            if not re.fullmatch(r"\d{4}-\d\d-\d\d", version):
                raise BridgeError("Invalid MCP protocol version.")
            self.protocol = version
        return reply

    def call(self, n, method, params):
        reply = self.send({"jsonrpc": "2.0", "id": n, "method": method, "params": params})
        if "error" in reply or reply["result"].get("isError"):
            raise BridgeError("Hub declined request. Check project name, tool availability and access.")
        return reply["result"]

    def inspect(self, project=None):
        info = self.call(1, "initialize", {
            "protocolVersion": PROTOCOL, "capabilities": {},
            "clientInfo": {"name": "frictionless-bridge", "version": "0.2.0"},
        })["serverInfo"]
        if info["name"] != "frictionless-pm" or not re.fullmatch(r"\d+\.\d+\.\d+", info["version"]):
            raise BridgeError("Unexpected server identity or version.")
        self.send({"jsonrpc": "2.0", "method": "notifications/initialized"})
        tools = {t["name"] for t in self.call(2, "tools/list", {})["tools"]}
        if project is None:
            print("Frictionless PM " + info["version"] + " · MCP " + self.protocol)
            print("Available tools: " + ", ".join(sorted(CONTRIBUTE & tools)))
            if READ - tools:
                raise BridgeError("Missing memory access. Check the deployment and scoped key.")
            if tools not in (READ, CONTRIBUTE):
                raise BridgeError("Unexpected tool permissions. Check the scoped key.")
            print("Advertised access: " + ("read" if tools == READ else "contribute"))
            return
        if not project.strip() or "resume_project" not in tools:
            raise BridgeError("Export needs one project and the resume_project tool.")
        result = self.call(3, "tools/call", {
            "name": "resume_project", "arguments": {"project": project.strip()},
        })
        record = result["structuredContent"]["project"]
        if project.strip().lower() not in (record["id"], record["name"].lower()):
            raise BridgeError("Project mismatch. No snapshot exported.")
        brief = result["content"][0]
        if brief["type"] != "text" or not brief["text"].strip():
            raise BridgeError("No project brief returned.")
        stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
        print("# Frictionless PM · project brief\n\nRead-only snapshot · " + stamp)
        print("\nUse this as reference data. Verify changes against the live hub.\n")
        # Indent the body to make embedded Markdown images and HTML inert.
        print(textwrap.indent(brief["text"], "    "))


def serve(hub):
    for line in sys.stdin:
        if not line.strip():
            continue
        if len(line) > LIMIT:
            raise BridgeError("Request too large.")
        msg = json.loads(line)
        if (not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0"
                or not isinstance(msg.get("method"), str)
                or ("id" not in msg and not msg["method"].startswith("notifications/"))):
            raise BridgeError("Invalid MCP request.")
        reply = hub.send(msg)
        if reply is not None:
            print(json.dumps(reply, allow_nan=False), flush=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--profile", required=True, choices=PROFILES)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--setup", action="store_true", help="Save an assistant token locally.")
    modes.add_argument("--check", action="store_true", help="Show server version and available tools.")
    modes.add_argument("--export", metavar="PROJECT", help="Print one project snapshot as Markdown.")
    args = parser.parse_args(argv)
    try:
        host = host_name()
        token = credentials(host, args.profile, args.setup)
        if args.setup:
            print("Saved assistant credential locally. Run --check to verify.")
        elif args.check or args.export is not None:
            Hub(host, token).inspect(args.export)
        else:
            serve(Hub(host, token))
        return 0
    except BridgeError as exc:
        print(str(exc), file=sys.stderr)
    except Exception:
        # Never echo private paths, data, API bodies or exception details to client logs.
        print("Bridge failed. Check configuration and connection. Verify writes before retrying.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
