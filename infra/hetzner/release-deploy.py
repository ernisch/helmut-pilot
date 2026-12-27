#!/usr/bin/python3
"""Release the CI-approved HELMUT app, website and private briefing listener.

The worker update keeps its own proven path (worker-deploy.py). This entry point
runs it first and then updates the app release under the same host lock, so no
worker and app switch overlap. Every release lives in its own root-owned
directory; a symlink switch makes code, assets and release identity change
together and gives an exact way back.
"""
import datetime as dt
import fcntl
import hashlib
import http.client
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import ssl
import stat
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

_spec = importlib.util.spec_from_file_location("worker_deploy", Path(__file__).with_name("worker-deploy.py"))
worker = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(worker)
DeployError = worker.DeployError
command = worker.command

STATE = Path("/var/lib/helmut-worker-deploy")
ENABLED = Path("/etc/helmut/release-deploy.enabled")
GITHUB_TOKEN_FILE = Path("/etc/helmut/github-deployments.token")
GITHUB_ENVIRONMENT = "Hetzner"
GITHUB_TASK = "helmut:release-status"
REPORT_STATE = "github-release-status"
REPORT_BATCH = 8
ROOT = Path("/opt/helmut")
CANDIDATE = ROOT / "candidate"
APP_ENV = Path("/etc/helmut/app.env")
BRIEFING_ENV = Path("/etc/helmut/briefing.env")
PROBE_ENV = Path("/etc/helmut/app-probe.env")
BRIEFING_LOCK = Path("/var/lib/helmut-briefing/ausgabe-offen")
APP_HOST = "app.mithelmut.de"
WEBSITE_HOST = "www.mithelmut.de"
APP_SERVICES = ("helmut-app.service", "helmut-briefing-listener.service")
BRIEFING_RUNS = ("helmut-briefing-lage.service", "helmut-briefing-morgen.service")
PROBE = "helmut-app-probe.service"
SHELL_ASSETS = ("client.js", "styles.css")
RELEASE_KEYS = ("HELMUT_COMMIT_SHA", "HELMUT_PRODUCTION_COMMIT", "HELMUT_ASSET_VERSION")
LOCAL_ENV_FILES = (".env.local", ".env", "env.local", "env.local.html")
# Everything the app process can load. Documentation, tests, CI, deployment
# tooling, migrations, the worker image and the website do not restart the app.
APP_PATHS = (
    ".", ":(exclude)docs", ":(exclude)belege", ":(exclude)audit", ":(exclude)test",
    ":(exclude).github", ":(exclude)infra", ":(exclude)supabase", ":(exclude)website",
    ":(exclude)lambda", ":(exclude)worker.js", ":(exclude)Dockerfile", ":(exclude).dockerignore",
    ":(exclude)compose.yaml", ":(exclude,glob)**/*.md", ":(exclude,glob)scripts/**/*-test.*",
    ":(exclude,glob)scripts/ci-*.js", ":(exclude,literal)scripts/bereichsauswahl.js",
    ":(exclude,literal)scripts/run-offline-tests.js",
    ":(exclude,literal)scripts/hetzner-native-automation-tests.py",
)
WEBSITE_PATHS = ("website",)
START_SECONDS = 60
SETTLE_SECONDS = 10


class Component:
    def __init__(self, name, link, store, paths):
        self.name, self.link, self.store, self.paths = name, link, store, paths


APP = Component("app", ROOT / "app", ROOT / "releases", APP_PATHS)
WEBSITE = Component("website", ROOT / "website", ROOT / "website-releases", WEBSITE_PATHS)


def release_env(commit):
    return "".join(f"{key}={commit}\n" for key in RELEASE_KEYS)


def env_port(path):
    ports = [line[5:] for line in path.read_text().splitlines() if line.startswith("PORT=")]
    if len(ports) != 1 or not re.fullmatch(r"[0-9]{4,5}", ports[0]) or not 1024 <= int(ports[0]) <= 65535:
        raise DeployError(f"Privater Port in {path.name} unlesbar")
    return int(ports[0])


def point(link, target):
    """Atomically replace a release symlink; a real directory is never replaced."""
    if link.exists() and not link.is_symlink():
        raise DeployError(f"{link} ist kein Release-Verweis")
    scratch = link.with_name(f".{link.name}.neu")
    scratch.unlink(missing_ok=True)
    os.symlink(target, scratch)
    os.replace(scratch, link)
    directory = os.open(link.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def unit(name):
    output = command("systemctl", "show", name, "--property=ActiveState",
                     "--property=MainPID", "--property=NRestarts").stdout
    values = dict(line.split("=", 1) for line in output.splitlines() if "=" in line)
    return {"state": values.get("ActiveState", ""), "pid": int(values.get("MainPID") or 0),
            "restarts": int(values.get("NRestarts") or 0)}


def runs_release(name, release):
    current = unit(name)
    if current["state"] != "active" or current["pid"] <= 1:
        return False
    try:
        return Path(os.readlink(f"/proc/{current['pid']}/cwd")) == release
    except OSError:
        return False


def local(port, host=APP_HOST):
    def fetch(path):
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            connection.request("GET", path, headers={"Host": host})
            response = connection.getresponse()
            return response.status, response.read(8 * 1024 * 1024)
        finally:
            connection.close()
    return fetch


def public(host):
    def fetch(path):
        connection = http.client.HTTPSConnection(host, 443, timeout=15,
                                                 context=ssl.create_default_context())
        try:
            connection.request("GET", path)
            response = connection.getresponse()
            return response.status, response.read(8 * 1024 * 1024)
        finally:
            connection.close()
    return fetch


def digest(data):
    return hashlib.sha256(data).hexdigest()


def shell_ok(fetch, commit, release):
    """The shell names exactly this release and its assets are this release's bytes."""
    try:
        status, body = fetch("/")
        html = body.decode("utf-8")
        versions = set(re.findall(r'\?v=([^"&\s]+)"', html))
        if status != 200 or versions != {commit}:
            return False
        for name in SHELL_ASSETS:
            if f'{name}?v={commit}"' not in html:
                return False
            status, content = fetch(f"/{name}?v={commit}")
            if status != 200 or digest(content) != digest((release / name).read_bytes()):
                return False
        return True
    except (OSError, http.client.HTTPException, UnicodeDecodeError):
        return False


def listener_ok(port):
    try:
        status, body = local(port, f"127.0.0.1:{port}")("/")
        return status == 404 and body == "Nicht gefunden.".encode()
    except (OSError, http.client.HTTPException):
        return False


def quiet_hours(now):
    # Lage 06:45/06:55 and Morgen 07:10/07:20 run up to 310 seconds each.
    return dt.time(6, 30) <= now.time() < dt.time(7, 35)


def briefing_busy():
    if BRIEFING_LOCK.exists():
        return "Ausgabesperre ausgabe-offen besteht; Ausgang erst klären"
    for name in BRIEFING_RUNS:
        if unit(name)["state"] in ("active", "activating", "deactivating", "reloading"):
            return f"{name} läuft"
    return None


class Release:
    def __init__(self, deployment):
        self.deploy = deployment
        self.target = None

    # --- release layout -------------------------------------------------
    def current(self, component):
        if not component.link.is_symlink():
            raise DeployError(f"{component.link} ist nicht als Release-Verweis eingerichtet")
        target = Path(os.readlink(component.link))
        if (target.parent != component.store or not worker.SHA.fullmatch(target.name)
                or target.is_symlink() or not target.is_dir()):
            raise DeployError(f"{component.link} zeigt auf keinen gültigen Release")
        if component is APP and (target / "release.env").read_text() != release_env(target.name):
            raise DeployError("Release-Kennung der laufenden App unstimmig")
        return target.name

    def extract(self, tree, target):
        with tempfile.TemporaryDirectory(dir=self.deploy.state) as scratch:
            archive = Path(scratch) / "release.tar"
            self.deploy.git("archive", f"--output={archive}", *tree, timeout=240)
            command("tar", "--no-same-owner", "-xf", str(archive), "-C", str(target), timeout=240)

    def seal(self, work):
        for directory, folders, files in os.walk(work):
            for name in folders + files:
                path = Path(directory) / name
                if path.is_symlink():
                    resolved = path.resolve()
                    if resolved != work.resolve() and work.resolve() not in resolved.parents:
                        raise DeployError("Release enthält einen Verweis außerhalb des Release")
                    continue
                os.chmod(path, 0o755 if path.is_dir() or os.stat(path).st_mode & 0o100 else 0o644)
        os.chmod(work, 0o755)

    def prepare(self, component, commit):
        release = component.store / commit
        if release.is_dir() and not release.is_symlink():
            return release
        component.store.mkdir(mode=0o755, exist_ok=True)
        for stale in component.store.glob(".*"):
            shutil.rmtree(stale, ignore_errors=True)
        work = Path(tempfile.mkdtemp(prefix=f".{commit}-", dir=component.store))
        try:
            if component is WEBSITE:
                self.extract((f"{commit}:website",), work)
                if not (work / "index.html").is_file():
                    raise DeployError("Website-Release ohne index.html")
            else:
                self.extract((commit, "--", *APP_PATHS), work)
                if any((work / name).exists() for name in LOCAL_ENV_FILES):
                    raise DeployError("App-Release enthält eine lokale Umgebungsdatei")
                cache = self.deploy.state / "npm-cache"
                env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": str(self.deploy.state),
                       "npm_config_cache": str(cache), "npm_config_update_notifier": "false",
                       "NODE_ENV": "production"}
                command("npm", "ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund",
                        cwd=str(work), env=env, timeout=900)
                (work / "release.env").write_text(release_env(commit))
            self.seal(work)
            os.rename(work, release)
        except BaseException:
            shutil.rmtree(work, ignore_errors=True)
            raise
        return release

    def prune(self, component, keep):
        for entry in component.store.iterdir():
            if entry.name not in keep and not entry.is_symlink() and entry.is_dir():
                shutil.rmtree(entry)

    # --- app ------------------------------------------------------------
    def probe(self, release, commit):
        point(CANDIDATE, release)
        try:
            # restart, nicht start: Eine nach Abbruch noch laufende alte Prüfeinheit
            # würde sonst stehen bleiben und den neuen Kandidaten verdecken.
            command("systemctl", "restart", PROBE, timeout=60)
            fetch = local(env_port(PROBE_ENV))
            deadline = time.monotonic() + START_SECONDS
            while time.monotonic() < deadline:
                if runs_release(PROBE, release) and shell_ok(fetch, commit, release):
                    return
                time.sleep(1)
            raise DeployError(f"Vorabprüfung für {commit} ohne passende App-Shell")
        finally:
            command("systemctl", "stop", PROBE, timeout=60)

    def healthy(self, commit):
        release = APP.store / commit
        return (all(runs_release(name, release) for name in APP_SERVICES)
                and shell_ok(local(env_port(APP_ENV)), commit, release)
                and listener_ok(env_port(BRIEFING_ENV)))

    def verify_app(self, commit):
        deadline = time.monotonic() + START_SECONDS
        while not self.healthy(commit):
            if time.monotonic() >= deadline:
                raise DeployError(f"App {commit} hat den Start nicht bestätigt")
            time.sleep(2)
        before = [unit(name) for name in APP_SERVICES]
        time.sleep(SETTLE_SECONDS)
        if [unit(name) for name in APP_SERVICES] != before or not self.healthy(commit):
            raise DeployError(f"App {commit} blieb nach dem Start nicht stabil")
        if not shell_ok(public(APP_HOST), commit, APP.store / commit):
            raise DeployError(f"App {commit} ist über {APP_HOST} nicht bestätigt")

    def restart_app(self, commit):
        point(APP.link, APP.store / commit)
        command("systemctl", "restart", *APP_SERVICES, timeout=180)
        self.verify_app(commit)

    def rollback_app(self, pending):
        previous, target = pending["previous"], pending["target"]
        release = APP.store / previous
        if not worker.SHA.fullmatch(previous) or not (release / "release.env").is_file():
            raise DeployError("Rückweg-Release der App fehlt")
        # An interrupted switch may have left the incumbent untouched. A repeated
        # recovery does not restart a healthy previous release again.
        if not (self.current(APP) == previous and self.healthy(previous)):
            self.restart_app(previous)
        self.deploy.record("app-failed", {"commit": target, "reason": "rollback"})
        self.deploy.forget("app-pending")
        print(f"App-Rückweg bestätigt: {previous}. Release {target} zurückgestellt.", flush=True)

    # --- website --------------------------------------------------------
    def verify_website(self, commit):
        release = WEBSITE.store / commit
        if self.current(WEBSITE) != commit:
            raise DeployError("Website-Verweis nicht umgestellt")
        try:
            status, body = public(WEBSITE_HOST)("/")
        except (OSError, http.client.HTTPException):
            status, body = 0, b""
        if status != 200 or digest(body) != digest((release / "index.html").read_bytes()):
            raise DeployError(f"Website {commit} ist über {WEBSITE_HOST} nicht bestätigt")

    def rollback_website(self, pending):
        previous, target = pending["previous"], pending["target"]
        release = WEBSITE.store / previous
        if not worker.SHA.fullmatch(previous) or not (release / "index.html").is_file():
            raise DeployError("Rückweg-Release der Website fehlt")
        point(WEBSITE.link, release)
        self.verify_website(previous)
        self.deploy.record("website-failed", {"commit": target, "reason": "rollback"})
        self.deploy.forget("website-pending")
        print(f"Website-Rückweg bestätigt: {previous}. Release {target} zurückgestellt.", flush=True)

    # --- switching ------------------------------------------------------
    def switch(self, component, previous, target):
        pending = {"previous": previous, "target": target}
        self.deploy.record(f"{component.name}-pending", pending)
        try:
            if component is APP:
                self.restart_app(target)
            else:
                point(WEBSITE.link, WEBSITE.store / target)
                self.verify_website(target)
        except (DeployError, OSError):
            (self.rollback_app if component is APP else self.rollback_website)(pending)
            raise
        self.deploy.forget(f"{component.name}-pending")
        self.deploy.forget(f"{component.name}-failed")
        self.prune(component, {previous, target})
        print(f"{component.name}: Release {target} aktiv und bestätigt. Rückweg {previous}.", flush=True)

    def wanted(self, component, target):
        current = self.current(component)
        if current == target:
            print(f"{component.name}: auf {target}. Kein Update.", flush=True)
            return None
        if self.deploy.git("merge-base", "--is-ancestor", current, target, allowed=(0, 1)).returncode:
            raise DeployError(f"{component.name}: laufender Release liegt außerhalb von main")
        if not self.deploy.changed(current, target, *component.paths):
            print(f"{component.name}: auf {current}. Keine Änderung bis {target}.", flush=True)
            return None
        failed = self.deploy.read(f"{component.name}-failed")
        if failed and not self.deploy.changed(failed["commit"], target, *component.paths):
            print(f"{component.name}: Inhalt für {target} nach Rückweg zurückgestellt", flush=True)
            return None
        return current

    def run(self):
        if not ENABLED.is_file():
            print("Release-Automatik für App und Website ist nicht freigeschaltet.", flush=True)
            return
        for component, rollback in ((WEBSITE, self.rollback_website), (APP, self.rollback_app)):
            pending = self.deploy.read(f"{component.name}-pending")
            if pending:
                if component is APP:
                    busy = ("Ausgabefenster" if quiet_hours(dt.datetime.now(worker.BERLIN))
                            else briefing_busy())
                    if busy:
                        raise DeployError(f"Offener App-Wechsel; Rückweg wartet: {busy}")
                rollback(pending)
                return
        target = self.deploy.fetch()
        self.target = target
        todo = []
        for component in (WEBSITE, APP):
            previous = self.wanted(component, target)
            if previous:
                todo.append((component, previous))
        if not todo:
            return
        if quiet_hours(dt.datetime.now(worker.BERLIN)):
            print("Release-Vorbereitung ruht im Ausgabefenster", flush=True)
            return
        if not worker.approved(target):
            print(f"GitHub-Freigabe für {target} offen", flush=True)
            return

        ready, errors = [], []
        for component, previous in todo:
            release = self.prepare(component, target)
            if component is APP:
                try:
                    self.probe(release, target)
                except DeployError as error:
                    self.deploy.record("app-failed", {"commit": target, "reason": "probe"})
                    errors.append(str(error))
                    continue
            ready.append((component, previous))
        if ready and not worker.deployment_window(dt.datetime.now(worker.BERLIN)):
            print(f"Release {target} vorbereitet. Nächstes Updatefenster abwarten.", flush=True)
            ready = []
        if ready and (self.deploy.main_commit() != target or not worker.approved(target)):
            print(f"Wechsel auf {target} vertagt. Stand oder Freigabe hat sich geändert.", flush=True)
            ready = []
        for component, previous in ready:
            if component is APP:
                busy = briefing_busy()
                if busy:
                    print(f"App-Wechsel auf {target} vertagt: {busy}", flush=True)
                    continue
            try:
                if self.current(component) != previous:
                    raise DeployError(f"{component.name}: Release hat sich während der Vorbereitung geändert")
                if not worker.deployment_window(dt.datetime.now(worker.BERLIN)):
                    print(f"Wechsel auf {target} vertagt. Updatefenster geschlossen.", flush=True)
                    break
                self.switch(component, previous, target)
            except DeployError as error:
                errors.append(str(error))
        if errors:
            raise DeployError("; ".join(errors))


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class GitHubDeployments:
    """Only writes deployment metadata to the fixed, public project repository."""

    def __init__(self, token):
        self.token = token
        self.opener = urllib.request.build_opener(NoRedirect())

    def request(self, path, body=None, *, authenticated=True):
        headers = {"Accept": "application/vnd.github+json", "Content-Type": "application/json",
                   "User-Agent": "helmut-release", "X-GitHub-Api-Version": "2022-11-28"}
        if authenticated:
            headers["Authorization"] = f"Bearer {self.token}"
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(f"https://api.github.com/repos/{worker.REPO}/{path}",
                                         data=data, headers=headers)
        try:
            with self.opener.open(request, timeout=5) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            raise DeployError(f"GitHub-Deployments HTTP {error.code}") from None
        except (OSError, ValueError, http.client.HTTPException):
            raise DeployError("GitHub-Deployments nicht bestätigt") from None

    def publish(self, commit, status):
        state, description = status
        pull_requests = self.request(f"commits/{commit}/pulls", authenticated=False)
        linked = [pr for pr in pull_requests if pr["merged_at"] and pr["merge_commit_sha"] == commit
                  and pr["base"]["ref"] == "main"]
        if len(linked) != 1:
            raise DeployError("GitHub-Status: Eindeutige Zuordnung zum gemergten PR steht aus")
        pull_request = linked[0]
        # GitHub's PR sidebar indexes the head SHA. The installed main SHA stays
        # bound to the receipt in its payload and in the visible status text.
        payload = {"merge_commit": commit}
        ref = commit
        if (pull_request["head"]["repo"] or {}).get("full_name") == worker.REPO:
            ref = pull_request["head"]["sha"]
            if not worker.SHA.fullmatch(ref):
                raise DeployError("GitHub-Status: PR-Kennung unlesbar")
            payload["pull_request"] = pull_request["number"]

        description = f"{description.rstrip('.')} (Merge {commit[:8]})."
        query = urllib.parse.urlencode({"sha": ref, "task": GITHUB_TASK,
                                        "environment": GITHUB_ENVIRONMENT, "per_page": 100})
        deployments = [item for item in self.request(f"deployments?{query}") if item["payload"] == payload]
        if len(deployments) > 1:
            raise DeployError("Mehrere GitHub-Deployments für denselben Merge gefunden")
        # The host deployer already enforces CI. This API entry is a receipt and
        # must neither change a ref nor initiate a deployment.
        deployment = deployments[0] if deployments else self.request("deployments", {
            "ref": ref, "task": GITHUB_TASK, "environment": GITHUB_ENVIRONMENT,
            "auto_merge": False, "required_contexts": [], "production_environment": True,
            "payload": payload, "description": f"Hetzner über main {commit[:8]}",
        })
        if (deployment["sha"] != ref or deployment["environment"] != GITHUB_ENVIRONMENT
                or deployment["task"] != GITHUB_TASK or deployment["payload"] != payload):
            raise DeployError("GitHub-Deployment konnte nicht eindeutig zugeordnet werden")
        path = f"deployments/{int(deployment['id'])}/statuses"
        statuses = self.request(f"{path}?per_page=1")
        if statuses and (statuses[0]["state"], statuses[0]["description"]) == (state, description):
            return
        self.request(path, {"state": state, "description": description, "auto_inactive": False})


def github_token(path):
    try:
        descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return None
    with os.fdopen(descriptor, encoding="ascii") as file:
        meta = os.fstat(file.fileno())
        if not stat.S_ISREG(meta.st_mode) or meta.st_uid != 0 or stat.S_IMODE(meta.st_mode) not in (0o400, 0o600):
            raise DeployError("GitHub-Statusdatei muss Root gehören und 0400 oder 0600 haben")
        token = file.read(160).strip()
    if not re.fullmatch(r"github_pat_[A-Za-z0-9_]{30,130}", token):
        raise DeployError("GitHub-Status erwartet einen fein begrenzten Token")
    return token


class ReleaseReports:
    def __init__(self, release, github):
        self.release = release
        self.deploy = release.deploy
        self.github = github
        self.live = {}

    def included(self, commit, head):
        return self.deploy.git("merge-base", "--is-ancestor", commit, head, allowed=(0, 1)).returncode == 0

    def confirmed(self, component):
        if component not in self.live:
            current = None
            if not self.deploy.read(f"{component.name}-pending"):
                try:
                    current = self.release.current(component)
                    if component is WEBSITE:
                        self.release.verify_website(current)
                    elif not self.release.healthy(current):
                        current = None
                except (DeployError, OSError):
                    current = None
            self.live[component] = current
        return self.live[component]

    def status(self, commit, target):
        affected = [component for component in (APP, WEBSITE) if
                    self.deploy.changed(f"{commit}^1", commit, *component.paths)]
        if not affected:
            return "inactive", "Kein Release für App, Website oder Briefing-Listener nötig."

        waiting = False
        live = False
        for component in affected:
            current = self.confirmed(component)
            if current and self.included(commit, current):
                live = True
                continue
            if current and not self.deploy.changed(current, target, *component.paths):
                continue
            failed = self.deploy.read(f"{component.name}-failed")
            if failed and self.included(commit, failed["commit"]):
                if failed.get("reason") == "rollback":
                    return "failure", "Zurückgerollt. Hetzner hat den Rückweg der betroffenen Komponente bestätigt."
                if failed.get("reason") == "probe":
                    return "failure", "Vorabprüfung auf Hetzner fehlgeschlagen."
                return "failure", "Release auf Hetzner zurückgestellt."
            waiting = True
        if waiting:
            return "queued", "Wartet auf ein freies Fenster und die Hetzner-Bestätigung."
        if live:
            return "success", "Live auf Hetzner. Betroffene Dienste und Inhalte sind bestätigt."
        return "inactive", "Kein Wechsel nötig. Der gültige Laufzeitstand ist bereits aktiv."

    def sync(self, target):
        state = self.deploy.read(REPORT_STATE) or {"head": None, "pending": {}}
        previous = state["head"]
        pending = state["pending"]
        if previous != target:
            if previous and not self.included(previous, target):
                raise DeployError("GitHub-Status: main-Historie hat sich geändert")
            commits = (self.deploy.git("rev-list", "--reverse", "--first-parent", f"{previous}..{target}")
                       .stdout.split() if previous else [target])
            for commit in commits:
                if not worker.SHA.fullmatch(commit):
                    raise DeployError("GitHub-Status: Commit-Kennung unlesbar")
                pending.setdefault(commit, None)
            state["head"] = target
            self.deploy.record(REPORT_STATE, state)
        for commit in list(pending)[:REPORT_BATCH]:
            last = pending.pop(commit)
            status = self.status(commit, target)
            receipt = [*status, "pr-head"]
            if receipt != last:
                self.github.publish(commit, status)
            if status[0] in ("queued", "failure"):
                pending[commit] = receipt
            self.deploy.record(REPORT_STATE, state)


def report(release):
    if not ENABLED.is_file():
        return
    token = github_token(GITHUB_TOKEN_FILE)
    if token is None:
        return
    # The release stage sets this only after fetching the bound main ref.
    if release.target is not None:
        ReleaseReports(release, GitHubDeployments(token)).sync(release.target)


def stage(label, run):
    try:
        run()
        return True
    except DeployError as error:
        print(f"{label}: {error}", file=sys.stderr, flush=True)
    except (OSError, ValueError, KeyError, TypeError):
        print(f"{label}: Betriebszustand konnte nicht sicher geprüft werden", file=sys.stderr, flush=True)
    return False


def main():
    try:
        with (STATE / "deploy.lock").open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            ok = stage("Worker-Update", worker.Deployment(STATE, proof=worker.WORKER_PROOF).run)
            release = Release(worker.Deployment(STATE))
            ok = stage("Release-Update", release.run) and ok
            stage("GitHub-Status", lambda: report(release))
    except BlockingIOError:
        print("HELMUT-Update läuft bereits", flush=True)
        return 0
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
