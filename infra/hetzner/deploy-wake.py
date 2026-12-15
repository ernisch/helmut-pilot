#!/usr/bin/python3
"""Turn a signed successful GitHub CI notification into a local wake signal."""
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
from pathlib import Path
import re

REPOSITORY = "ernisch/helmut-pilot"
WORKFLOW_ID = 313506164
ENDPOINT = "/__helmut/github-release-wake"
MAX_BODY = 128 * 1024
SIGNATURE = re.compile(r"sha256=[a-f0-9]{64}")
SHA = re.compile(r"[a-f0-9]{40}")
SECRET = re.compile(rb"[a-f0-9]{64}")


def signature_matches(secret, body, signature):
    if not SIGNATURE.fullmatch(signature):
        return False
    expected = "sha256=" + hmac.new(secret, body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(signature, expected)


def matching_run(event, payload):
    if event != "workflow_run" or not isinstance(payload, dict) or payload.get("action") != "completed":
        return None
    repo = payload.get("repository")
    run = payload.get("workflow_run")
    if not isinstance(repo, dict) or repo.get("full_name") != REPOSITORY or not isinstance(run, dict):
        return None
    head = run.get("head_repository")
    if (run.get("workflow_id") != WORKFLOW_ID or run.get("event") != "push"
            or run.get("head_branch") != "main" or run.get("status") != "completed"
            or run.get("conclusion") != "success"
            or not isinstance(head, dict) or head.get("full_name") != REPOSITORY):
        return None
    commit, number, attempt = run.get("head_sha"), run.get("run_number"), run.get("run_attempt")
    if (not isinstance(commit, str) or not SHA.fullmatch(commit)
            or type(number) is not int or number < 1 or type(attempt) is not int or attempt < 1):
        return None
    return {"number": number, "attempt": attempt, "commit": commit}


def record_wake(path, run):
    try:
        prior = json.loads(path.read_text())
    except FileNotFoundError:
        prior = None
    if prior and (run["number"], run["attempt"]) <= (prior["number"], prior["attempt"]):
        return False

    temporary = path.with_suffix(".tmp")
    with temporary.open("w") as stream:
        json.dump(run, stream)
        stream.flush()
        os.fsync(stream.fileno())
    temporary.replace(path)
    return True


class WakeHandler(BaseHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(4)
        super().setup()

    def log_message(self, format, *args):
        pass

    def reply(self, status):
        self.send_response(status)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        self.reply(405)

    def do_POST(self):
        if self.path != ENDPOINT:
            self.reply(404)
            return
        sizes = self.headers.get_all("Content-Length", [])
        if (self.headers.get("Transfer-Encoding") is not None or len(sizes) != 1
                or not re.fullmatch(r"[0-9]{1,6}", sizes[0])):
            self.reply(400)
            return
        size = int(sizes[0])
        if size < 1 or size > MAX_BODY:
            self.reply(413)
            return

        signatures = self.headers.get_all("X-Hub-Signature-256", [])
        if len(signatures) != 1 or not SIGNATURE.fullmatch(signatures[0]):
            self.reply(403)
            return
        try:
            body = self.rfile.read(size)
        except OSError:
            self.reply(408)
            return
        if len(body) != size:
            self.reply(400)
            return
        if not signature_matches(self.server.secret, body, signatures[0]):
            self.reply(403)
            return

        try:
            payload = json.loads(body)
        except (ValueError, RecursionError):
            self.reply(400)
            return
        run = matching_run(self.headers.get("X-GitHub-Event"), payload)
        if run is None:
            self.reply(204)
            return
        try:
            accepted = record_wake(self.server.stamp, run)
        except (OSError, ValueError, KeyError, TypeError):
            print("GitHub-Deploy-Signal konnte nicht sicher gespeichert werden.", flush=True)
            self.reply(503)
            return
        if accepted:
            print(f"GitHub-Deploy-Signal für {run['commit']} angenommen.", flush=True)
        self.reply(202 if accepted else 204)


def main():
    secret_path = Path(os.environ["CREDENTIALS_DIRECTORY"]) / "github-webhook"
    secret = secret_path.read_bytes().strip()
    if not SECRET.fullmatch(secret):
        raise SystemExit("GitHub-Webhook-Secret hat ein ungültiges Format.")
    with HTTPServer(("127.0.0.1", 18083), WakeHandler) as server:
        server.secret = secret
        server.stamp = Path(os.environ["STATE_DIRECTORY"]) / "latest-run.json"
        server.serve_forever()


if __name__ == "__main__":
    main()
