#!/usr/bin/env python3
"""Read-only Mac setup check. No tokens, URLs or ledger contents in the report."""
import argparse
import http.client
import json
import re
from pathlib import Path

DEFAULT_DIR = Path.home() / "Library/Application Support/FrictionlessNotes"
BASE_URL = re.compile(r"https://([a-z0-9]{20}\.supabase\.co)/?")
TOKEN = re.compile(r"\bfpm_(mac|feed|claude|chatgpt|gemini|siri|copilot)_[0-9a-f]{48}\b")


def read_small(path):
    if not path.is_file() or path.is_symlink():
        return ""
    with path.open("rb") as f:
        data = f.read(65537)
    return data.decode("utf-8-sig") if len(data) <= 65536 else ""


def check_health(host):
    """Contact just the public discovery route. Never follow redirects."""
    conn = http.client.HTTPSConnection(host, timeout=6)
    try:
        conn.request("GET", "/functions/v1/mcp")
        response = conn.getresponse()
        if response.status != 200:
            print(f"Public health check returned HTTP {response.status}. Check the MCP function deployment.")
            return False
        body = json.loads(response.read(8192))
        if isinstance(body, dict) and body.get("name") == "frictionless-pm":
            version = body.get("version")
            if isinstance(version, str) and re.fullmatch(r"[0-9]{1,4}(?:\.[0-9]{1,4}){2}", version):
                print(f"Frictionless PM MCP {version} responded. Authentication and database state are untested.")
                return True
        print("Unexpected MCP discovery response. Verify the function version in Supabase.")
    except (OSError, http.client.HTTPException, ValueError, RecursionError):
        print("Could not verify the public MCP endpoint. Check network access and project availability.")
    finally:
        conn.close()
    return False


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dir", type=Path, default=DEFAULT_DIR, help="FrictionlessNotes support folder")
    parser.add_argument("--offline", action="store_true", help="Skip the public HTTPS request")
    args = parser.parse_args(argv)
    folder = args.dir.expanduser()
    try:
        ledger = (folder / "ledger.json").is_file()
        print("Ledger cache present (contents not read)." if ledger else "No ledger cache found.")
        labels = sorted(set(TOKEN.findall(read_small(folder / "hub-tokens.txt"))))
        print("Recognized token labels:", ", ".join(labels) or "none")
        config = json.loads(read_small(folder / "hub.json"))
        url = config.get("url") if isinstance(config, dict) else None
        key = config.get("key") if isinstance(config, dict) else None
    except (OSError, ValueError, RecursionError):
        print("Configuration missing or unreadable. Check the support folder on the original Mac.")
        return 1
    match = BASE_URL.fullmatch(url) if isinstance(url, str) else None
    if not match:
        print("Invalid hub.json URL. Expected an HTTPS Supabase project origin without a path or credentials.")
        return 1
    valid_key = isinstance(key, str) and key.startswith("fpm_mac_") and TOKEN.fullmatch(key) is not None
    print("Mac key format recognized." if valid_key else "Mac key missing or malformed. Check hub.json locally.")
    if args.offline:
        print("Offline mode. No network request made.")
        return int(not valid_key)
    return int(not check_health(match.group(1)) or not valid_key)


if __name__ == "__main__":
    raise SystemExit(main())
