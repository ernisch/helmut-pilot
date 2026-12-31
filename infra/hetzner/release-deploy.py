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


def unit(name, *, invocation=False):
    fields = ("ActiveState", "MainPID", "NRestarts")
    if invocation:
        fields += ("InvocationID",)
    output = command("systemctl", "show", name, *(f"--property={key}" for key in fields), timeout=5).stdout
    values = dict(line.split("=", 1) for line in output.splitlines() if "=" in line)
    state = {"state": values.get("ActiveState", ""), "pid": int(values.get("MainPID") or 0),
             "restarts": int(values.get("NRestarts") or 0)}
    if invocation:
        state["invocation"] = values.get("InvocationID", "")
    return state


def runs_release(name, release, *, current=None):
    if current is None:
        current = unit(name)
    if current["state"] != "active" or current["pid"] <= 1:
        return False
    try:
        return Path(os.readlink(f"/proc/{current['pid']}/cwd")) == release
    except OSError:
        return False


def local(port, host=APP_HOST, timeout=10):
    def fetch(path):
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=timeout)
        try:
            connection.request("GET", path, headers={"Host": host})
            response = connection.getresponse()
            return response.status, response.read(8 * 1024 * 1024)
        finally:
            connection.close()
    return fetch


def public(host, timeout=15):
    def fetch(path):
        connection = http.client.HTTPSConnection(host, 443, timeout=timeout,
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


def listener_ok(port, fetch=None):
    try:
        status, body = (fetch or local(port, f"127.0.0.1:{port}"))("/")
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
        self.deploy.close_retention()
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
            self.deploy.close_retention()
            self.restart_app(previous)
        self.deploy.record("app-failed", {"commit": target, "reason": "rollback"})
        self.deploy.forget("app-pending")
        print(f"App-Rückweg bestätigt: {previous}. Release {target} zurückgestellt.", flush=True)

    def retention_observation(self, revision, image, project):
        if (self.deploy.read("pending") or self.deploy.read("app-pending")
                or unit(PROBE)["state"] not in ("inactive", "failed") or briefing_busy()
                or self.current(APP) != revision
                or self.deploy.changed(worker.RETENTION_ADMISSION, revision, *worker.RETENTION_ADMISSION_FILES)
                or not self.healthy(revision)):
            return None
        identities = {}
        for name in APP_SERVICES:
            current = unit(name)
            invocation = command("systemctl", "show", name, "--property=InvocationID", "--value").stdout.strip()
            if (not runs_release(name, APP.store / revision) or unit(name) != current
                    or not re.fullmatch(r"[0-9a-f]{32}", invocation)):
                return None
            entries = Path(f"/proc/{current['pid']}/environ").read_bytes().split(b"\0")
            flags = [entry.decode() for entry in entries
                     if entry.partition(b"=")[0] in tuple(key.encode() for key in worker.RETENTION_ENV)]
            if not worker.retention_environment_ok(flags, project):
                return None
            identities[name] = [current, invocation]
        current = worker.container()
        if (not current or current["state"] != "running" or current["commit"] != revision
                or current["image"] != image or not worker.CONTAINER_ID.fullmatch(current["id"])
                or not current["started"]):
            return None
        filter_keys = " ".join(f'(eq $key "{key}")' for key in worker.RETENTION_ENV)
        env_filter = ('{{range .Config.Env}}{{ $key := index (split . "=") 0 }}'
                      + "{{if or " + filter_keys + "}}{{println .}}{{end}}{{end}}")
        flags = command("docker", "inspect", "--format", env_filter, current["id"]).stdout.splitlines()
        if not worker.retention_environment_ok(flags, project):
            return None
        return [identities, current]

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
        if component is APP:
            self.deploy.close_retention()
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

    def run(self, components=(WEBSITE, APP)):
        if not ENABLED.is_file():
            print("Release-Automatik für App und Website ist nicht freigeschaltet.", flush=True)
            return
        for component, rollback in ((WEBSITE, self.rollback_website), (APP, self.rollback_app)):
            if component not in components:
                continue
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
        for component in components:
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
        deferred = None
        for component, previous in todo:
            release = self.prepare(component, target)
            if component is APP:
                if (release / "lib/helmut/release-wartung.js").is_file():
                    raise DeployError("Protokoll-App erfordert die separate Wartungs-Ersteinführung")
                try:
                    self.probe(release, target)
                except worker.RetentionDeferred as error:
                    deferred = error
                    continue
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
            except worker.RetentionDeferred as error:
                deferred = error
            except DeployError as error:
                errors.append(str(error))
        if errors:
            raise DeployError("; ".join(errors))
        if deferred is not None:
            raise deferred


class StartFailed(DeployError):
    """Der Startversuch ist am gebundenen Kandidaten terminal fehlgeschlagen."""

    def __init__(self, message, worker_instance):
        super().__init__(message)
        self.worker_instance = worker_instance


class WindowClosed(DeployError):
    """Das Fenster ist vor dem ersten Dienststopp abgelaufen."""


class AppStartAttempts:
    """A chain of observed systemd invocations after one bound start."""

    def __init__(self, previous, since):
        self.old_invocation = previous.get("InvocationID")
        stopped_restarts = previous.get("NRestarts", "")
        self.stopped_restarts = int(stopped_restarts) if re.fullmatch(r"[0-9]+", stopped_restarts) else None
        self.since = since
        self.invocations = set()
        self.latest = None
        self.live_process = None
        self.bound = False
        self.valid = self.stopped_restarts is not None and previous.get("WorkingDirectory") == str(APP.link)
        self.failures = 0
        self.failed_exit = None
        self.failed_now = False

    def observe(self, state, target):
        self.bound = self.failed_now = False
        if not self.valid:
            return
        try:
            count = int(state["NRestarts"])
            started = int(state["ExecMainStartTimestampMonotonic"])
            exited = int(state["ExecMainExitTimestampMonotonic"])
            invocation = state["InvocationID"]
            pid = int(state["MainPID"])
        except (KeyError, ValueError):
            self.valid = False
            return
        if state.get("WorkingDirectory") != str(APP.link):
            self.valid = False
            return
        # A queued restart can already report the new counter alongside
        # the previous invocation. It does not yet identify a new process.
        if state.get("SubState") == "auto-restart-queued":
            if self.latest:
                last_count, last_started, last_invocation = self.latest
                self.valid = (count in (last_count, last_count + 1)
                              and started == last_started and invocation == last_invocation)
            return
        if (started < self.since or not re.fullmatch(r"[0-9a-f]{32}", invocation)
                or invocation in ("0" * 32, self.old_invocation)):
            self.valid = not self.latest and pid == 0
            return
        attempt = (count, started, invocation)
        if attempt != self.latest:
            if self.latest:
                last_count, last_started, _ = self.latest
                if count != last_count + 1 or started <= last_started or invocation in self.invocations:
                    self.valid = False
                    return
            # The first fresh invocation either retains the stopped unit's
            # counter or reports an actual reset. Other values miss evidence.
            elif count not in (0, self.stopped_restarts):
                self.valid = False
                return
            if self.failed_exit is None:
                self.failures = 0
            self.failed_exit = None
            self.latest = attempt
            self.invocations.add(invocation)
        if pid > 1:
            # systemd can expose the PID before its child changes directory.
            # Check the directory only after a second sighting of that process.
            process = (attempt, pid)
            if process != self.live_process:
                self.live_process = process
                return
            try:
                cwd = Path(os.readlink(f"/proc/{pid}/cwd"))
            except FileNotFoundError:
                return
            if cwd != target:
                self.valid = False
                return
        else:
            self.live_process = None
        self.bound = True
        if (state.get("SubState") == "auto-restart" and pid == 0 and exited >= started
                and state["Result"] == "exit-code" and state["ExecMainCode"] == "1"
                and state["ExecMainStatus"].isdigit() and int(state["ExecMainStatus"]) > 0):
            if self.failed_exit is None:
                self.failures += 1
                self.failed_exit = exited
            elif self.failed_exit != exited:
                self.valid = self.bound = False
                return
            self.failed_now = self.failures >= 2


class MaintenanceRelease:
    # Die Zeitgrenze beendet nur das Warten des Updaters. Ein aktiver Vorgang
    # bleibt bestehen, auch wenn dadurch kein Wechsel in diesem Fenster möglich ist.
    DRAIN_SECONDS = 20
    SWITCH_SECONDS = 100
    BRIEFING_RESERVE = dt.timedelta(minutes=5)
    JOURNAL = "wartung"
    PREPARED = "wartung-vorbereitet"
    DEFERRED = "wartung-zurueckgestellt"
    WORKER_READY = "wartung-worker-bereit"
    PROTOCOL = "1"
    ENABLE = Path("/etc/helmut/release-wartung.enabled")

    def __init__(self, release, root=None):
        self.release = release
        self.deploy = release.deploy
        self.root = root or worker.MAINTENANCE_ROOT
        self.gate = self.root / "gesperrt"
        self.initialized = self.root / "erststart-bestaetigt"

    def record(self, plan, phase, **details):
        plan = dict(plan, phase=phase, **details)
        self.deploy.record(self.JOURNAL, plan)
        print(f"Wartung {plan['target']}: {phase} ({plan.get('reason', 'OK')})", flush=True)
        return plan

    def sync_root(self):
        fd = os.open(self.root, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)

    def verify_protocol(self):
        if (self.root.is_symlink() or (self.root / "protokoll").read_text() != self.PROTOCOL + "\n"
                or not (self.root / "arbeit").is_dir() or (self.root / "arbeit").is_symlink()):
            raise DeployError("Wartungsprotokoll des Hosts fehlt")

    def activity(self):
        count = 0
        for directory in (self.root / "arbeit").iterdir():
            if not directory.name.isdecimal() or directory.is_symlink() or not directory.is_dir():
                raise DeployError("Ungültiges Wartungs-Arbeitsverzeichnis")
            with os.scandir(directory) as entries:
                count += sum(1 for _ in entries)
        return count

    def app_protocol(self, commit):
        target = APP.store / commit
        if not (target / "lib/helmut/release-wartung.js").is_file():
            raise DeployError("Laufende App/Listener ohne Wartungsprotokoll; Ersteinführung erforderlich")
        binding = f"HELMUT_RELEASE_WARTUNG={self.root}".encode()
        units = []
        for name in APP_SERVICES:
            live = unit(name, invocation=True)
            invocation = live["invocation"]
            if (not re.fullmatch(r"[0-9a-f]{32}", invocation) or invocation == "0" * 32
                    or not runs_release(name, target, current=live)):
                raise DeployError(f"{name}: aktive Identität unklar")
            if binding not in Path(f"/proc/{live['pid']}/environ").read_bytes().split(b"\0"):
                raise DeployError(f"{name}: laufende Einheit ohne gebundenes Wartungsprotokoll")
            if unit(name, invocation=True) != live:
                raise DeployError(f"{name}: aktive Identität unklar")
            units.append(live)
        return units

    def worker_start_output(self, current):
        start = dt.datetime.fromisoformat(current["started"][:19] + "+00:00")
        end = (start + dt.timedelta(seconds=self.SWITCH_SECONDS)).isoformat()
        output = worker.logs(current["id"], since=current["started"], until=end, timeout=5)
        return output.stdout + output.stderr

    def worker_ready(self, current):
        if current["state"] != "running":
            return False
        receipt = {key: current[key] for key in ("id", "started", "commit", "image")}
        receipt["protocol"] = self.PROTOCOL
        if self.deploy.read(self.WORKER_READY) == receipt:
            return True
        if worker.container(timeout=5) != current:
            return False
        ready = any(event.get("ereignis") == "bereit" and event.get("commit") == current["commit"]
                    and event.get("ort") == "hetzner-de" and event.get("wartungsprotokoll") == self.PROTOCOL
                    for event in worker.events(self.worker_start_output(current)))
        if not ready or worker.container(timeout=5) != current:
            return False
        # Docker can rotate away the one-time receipt. Keep the evidence for
        # this start only, after reading the same running instance again.
        self.deploy.record(self.WORKER_READY, receipt)
        return True

    def worker_protocol(self, current):
        if not current or current["state"] != "running" or not worker.SHA.fullmatch(current["commit"]):
            raise DeployError("Regulärer Worker ohne bestätigte Identität")
        if not self.worker_ready(current):
            raise DeployError("Regulärer Worker ohne Wartungsprotokoll oder Bereitschaft")
        mounts = json.loads(command("docker", "inspect", "--format", "{{json .Mounts}}",
                                    current["id"], timeout=5).stdout)
        if not any(mount.get("Source") == mount.get("Destination") == str(self.root)
                   and mount.get("Type") == "bind" and mount.get("RW") is True for mount in mounts):
            raise DeployError("Regulärer Worker ohne gemeinsamen Wartungszustand")

    def snapshot(self):
        app = self.release.current(APP)
        units = self.app_protocol(app)
        current = worker.container(timeout=5)
        self.worker_protocol(current)
        if (worker.container(timeout=5) != current or self.app_protocol(app) != units
                or self.release.current(APP) != app):
            raise DeployError("Paar hat sich während der Prüfung geändert")
        return {"app": app, "units": units, "worker": current}

    def legacy_snapshot(self):
        app = self.release.current(APP)
        release = APP.store / app
        if (release / "lib/helmut/release-wartung.js").exists():
            raise DeployError("Protokollfreier App-/Listener-Stand nicht bestätigt")
        units = []
        for name in APP_SERVICES:
            live = unit(name, invocation=True)
            invocation = live["invocation"]
            if (live["state"] != "active" or live["pid"] <= 1
                    or not re.fullmatch(r"[0-9a-f]{32}", invocation) or invocation == "0" * 32
                    or Path(os.readlink(f"/proc/{live['pid']}/cwd")) != release
                    or unit(name, invocation=True) != live):
                raise DeployError(f"{name}: aktive Altidentität unklar")
            units.append(live)
        current = worker.container(timeout=5)
        if (not current or current["state"] != "running" or not worker.SHA.fullmatch(current["commit"])
                or not worker.IMAGE_ID.fullmatch(current["image"]) or not worker.CONTAINER_ID.fullmatch(current["id"])
                or not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z", current["started"])):
            raise DeployError("Regulärer Altworker ohne bestätigte Identität")
        return {"app": app, "units": units, "worker": current}

    def prepare_worker(self, target):
        tag = f"{worker.IMAGE}:wartung-kandidat"
        with tempfile.TemporaryDirectory(dir=self.deploy.state) as scratch:
            compose = self.deploy.prepare(target, tag, Path(scratch), maintenance=self.root)
            env = dict(os.environ, HELMUT_COMMIT_SHA=target)
            command(*compose, "build", "worker", env=env, timeout=480)
            image = worker.image_id(tag)
            result = command(*compose, "run", "-T", "--rm", "--no-deps", "worker", "node",
                             "worker.js", "--check", env=env, timeout=90)
            if not any(event.get("ereignis") == "bereit" and event.get("commit") == target
                       and event.get("ort") == "hetzner-de" and event.get("wartungsprotokoll") == self.PROTOCOL
                       for event in worker.events(result.stdout)):
                raise DeployError("Worker-Kandidat hat Wartungsbereitschaft nicht bestätigt")
        return {"commit": target, "image": image, "tag": tag}

    def prepare(self, target, app_commit, current, bootstrap=False):
        for commit in (app_commit, current["commit"]):
            if (not worker.SHA.fullmatch(commit) or
                    self.deploy.git("merge-base", "--is-ancestor", commit, target, allowed=(0, 1)).returncode):
                raise DeployError("Aktive Version liegt außerhalb der freigegebenen main-Historie")
        need_app = bootstrap or self.deploy.changed(app_commit, target, *APP.paths)
        need_worker = bootstrap or self.deploy.changed(current["commit"], target, *worker.INPUTS)
        if need_worker and self.deploy.changed(current["commit"], target, "compose.yaml"):
            raise DeployError("Geänderte Compose-Datei erfordert eine manuelle Freigabe auf Hetzner")
        binding = {"target": target, "app": app_commit, "worker": current["image"], "worker_commit": current["commit"],
                   "need_app": need_app, "need_worker": need_worker}
        prepared = self.deploy.read(self.PREPARED)
        if prepared and prepared["binding"] == binding:
            candidate = prepared["candidate"]
            try:
                reused = not need_worker or worker.image_id(candidate["worker"]["tag"]) == candidate["worker"]["image"]
            except DeployError:
                reused = False
            if reused:
                print(f"Wartung {target}: Vorabprüfung bereits bestätigt.", flush=True)
                return candidate
        if need_app:
            app_release = self.release.prepare(APP, target)
            if not (app_release / "lib/helmut/release-wartung.js").is_file():
                raise DeployError("App-Kandidat ohne Wartungsprotokoll")
            self.release.probe(app_release, target)
        candidate = {"app": target if need_app else app_commit,
                     "worker": self.prepare_worker(target) if need_worker else {
                         "commit": current["commit"], "image": current["image"], "tag": None}}
        self.deploy.record(self.PREPARED, {"binding": binding, "candidate": candidate})
        print(f"Wartung {target}: Vorabprüfung bestätigt.", flush=True)
        return candidate

    @classmethod
    def allowed_window(cls):
        if briefing_busy():
            return False
        now = dt.datetime.now(worker.BERLIN)
        return worker.deployment_window(now) and not quiet_hours(now + cls.BRIEFING_RESERVE)

    def require_stop_window(self):
        if not self.allowed_window():
            raise WindowClosed("Wechselzeitfenster vor dem ersten Dienststopp abgelaufen")

    def bootstrap(self, target, confirm=False):
        self.verify_protocol()
        plan = self.deploy.read(self.JOURNAL)
        if confirm:
            if not plan or not plan.get("bootstrap") or plan["target"] != target:
                raise DeployError("Erststart ist nicht an diesen Zielkopf gebunden")
            if plan["phase"] == "offen" and plan["reason"] == "erststart-bestaetigt":
                if self.initialized.is_dir() and not self.initialized.is_symlink() and not self.gate.exists():
                    return
                raise DeployError("Erststart-Freigabe widerspricht dem Journal")
            if plan["phase"] == "bestaetigt":
                return self.finish(plan)
            if plan["phase"] != "erststart" or not self.gate.is_dir() or self.activity():
                raise DeployError("Erststart-Tor oder Arbeitsruhe nicht bestätigt")
            candidate = plan["candidate"]
            self.check_pair(candidate, time.monotonic() + self.SWITCH_SECONDS)
            plan = self.record(plan, "bestaetigt", result=candidate, reason="erststart-bestaetigt")
            return self.release_confirmed(plan)

        if (self.initialized.exists() or self.initialized.is_symlink()
                or any(self.deploy.read(name) for name in ("pending", "app-pending", "website-pending"))):
            raise DeployError("Erststart nach Freigabe oder bei offenem Altwechsel gesperrt")
        aborted = plan and plan.get("bootstrap") and plan["phase"] == "offen" and plan["reason"] == "erststart-abgebrochen"
        if plan and not aborted:
            if not plan.get("bootstrap") or plan["target"] != target or plan["phase"] != "erststart":
                raise DeployError("Anderer Wartungsvorgang im Journal")
            if not plan.get("previous"):
                raise DeployError("Altidentität des Erststarts fehlt")
            if not self.gate.exists() and self.legacy_snapshot() != plan["previous"]:
                raise DeployError("Altidentität seit unterbrochenem Erststart verändert")
        else:
            if aborted and plan["target"] == target:
                raise DeployError("Abgebrochener Erststart bleibt für diesen Zielkopf abgeschlossen")
            if self.gate.exists():
                raise DeployError("Ungebundenes Wartungstor")
            prepared = self.deploy.read(self.PREPARED)
            if not prepared or prepared["binding"]["target"] != target:
                raise DeployError("Erststart-Kandidat nicht für diesen Kopf vorbereitet")
            candidate = prepared["candidate"]
            if candidate["app"] != target or candidate["worker"]["commit"] != target:
                raise DeployError("Erststart verlangt ein vollständig vorbereitetes Protokollpaar")
            previous = self.legacy_snapshot()
            binding = prepared["binding"]
            if (previous["app"] != binding.get("app") or previous["worker"]["commit"] != binding.get("worker_commit")
                    or previous["worker"]["image"] != binding.get("worker")):
                raise DeployError("Aktives Altpaar weicht von der Kandidatenvorbereitung ab")
            self.record({"target": target, "candidate": candidate, "previous": previous, "bootstrap": True}, "erststart")
        if not self.gate.exists():
            self.close()
        if not self.gate.is_dir() or self.gate.is_symlink():
            raise DeployError("Erststart-Tor nicht bestätigt")
        print(f"Wartung {target}: Erststart-Tor geschlossen; fachlicher Altabschluss separat erforderlich.", flush=True)

    def verify_bootstrap_restoration(self, previous):
        def require_quiet():
            if self.activity() or briefing_busy() or unit(PROBE)["state"] != "inactive":
                raise DeployError("Arbeitsruhe für Erststart-Abbruch nicht bestätigt")

        require_quiet()
        actual = self.legacy_snapshot()
        current = actual["worker"]
        if (actual["app"] != previous["app"] or current["commit"] != previous["worker"]["commit"]
                or current["image"] != previous["worker"]["image"]):
            raise DeployError("Wiederhergestelltes Altpaar weicht von der Erststart-Bindung ab")
        app = actual["app"]
        if not worker.ready(self.worker_start_output(current), current["commit"]) or not self.app_healthy(app):
            raise DeployError("Wiederhergestelltes Altpaar meldet keine bestätigte Gesundheit")
        time.sleep(SETTLE_SECONDS)
        if (not self.app_healthy(app) or not shell_ok(public(APP_HOST, timeout=3), app, APP.store / app)
                or self.legacy_snapshot() != actual):
            raise DeployError("Wiederhergestelltes Altpaar nicht stabil bestätigt")
        require_quiet()
        return actual

    def abort_bootstrap(self, target, quiet_reference):
        self.verify_protocol()
        plan = self.deploy.read(self.JOURNAL)
        if not plan or not plan.get("bootstrap") or plan["target"] != target or not plan.get("previous"):
            raise DeployError("Abbruch verlangt den Erststartkopf mit gebundener Altidentität")
        if self.initialized.exists() or self.initialized.is_symlink():
            raise DeployError("Erststartmarker vorhanden. Bootstrap-Abbruch gesperrt")
        phase = plan["phase"]
        if (phase == "offen" and plan["reason"] == "erststart-abgebrochen"
                and plan.get("quiet_reference") == quiet_reference
                and not (self.gate.exists() or self.gate.is_symlink())):
            return
        if any(self.deploy.read(name) for name in ("pending", "app-pending", "website-pending")):
            raise DeployError("Erststart-Abbruch bei offenem Altwechsel gesperrt")
        if (phase not in ("erststart", "bestaetigt", "erststart-abbruch-bestaetigt") or self.gate.is_symlink()
                or (self.gate.exists() and not self.gate.is_dir())):
            raise DeployError("Kein offener Erststart-Abbruch mit gebundenem Tor")
        if phase == "bestaetigt" and (plan.get("reason") != "erststart-bestaetigt"
                                     or plan.get("result") != plan["candidate"] or not self.gate.is_dir()):
            raise DeployError("Bestätigter Erststart verlangt ein nachweislich geschlossenes Tor")
        pending_abort = phase == "erststart-abbruch-bestaetigt"
        if pending_abort and not (plan.get("restored") and plan.get("quiet_reference")):
            raise DeployError("Unterbrochener Erststart-Abbruch ohne gebundenen Beleg")
        if not self.gate.exists():
            self.close()

        restored = self.verify_bootstrap_restoration(plan["previous"])
        if pending_abort and restored == plan["restored"]:
            if quiet_reference != plan["quiet_reference"]:
                raise DeployError("Unveränderte Dienstinstanzen verlangen den gebundenen Ruhebeleg")
        else:
            if pending_abort:
                superseded = [*plan.get("superseded_quiet_references", []), plan["quiet_reference"]]
                if quiet_reference in superseded:
                    raise DeployError("Neustart des Altpaares verlangt einen frischen Ruhebeleg")
                plan["superseded_quiet_references"] = superseded
            plan.pop("result", None)
            plan = self.record(plan, "erststart-abbruch-bestaetigt", restored=restored,
                               quiet_reference=quiet_reference, reason="altpaar-wiederhergestellt")
        # Auch nach der Toröffnung bleibt die Erststart-Freigabe aus.
        self.open()
        self.record(plan, "offen", reason="erststart-abgebrochen")

    def close(self):
        self.gate.mkdir(mode=0o755)
        self.sync_root()

    def open(self):
        self.gate.rmdir()
        self.sync_root()

    def drain(self, plan):
        deadline = min(plan["until"], time.time() + self.DRAIN_SECONDS)
        while self.activity() or briefing_busy():
            if time.time() >= deadline:
                self.record(plan, "drain", reason="arbeits-oder-ausgabeabschluss-offen")
                raise DeployError("Drain-Zeitgrenze erreicht; Arbeits- oder Ausgabeabschluss offen; Tor bleibt geschlossen")
            time.sleep(0.25)

    def app_unit_state(self, name):
        required = ("ActiveState", "MainPID", "Result", "ControlGroup", "ExecMainCode", "ExecMainStatus")
        fields = required + ("Job", "SubState", "InvocationID", "NRestarts", "WorkingDirectory",
                             "ExecMainStartTimestampMonotonic", "ExecMainExitTimestampMonotonic")
        output = command("systemctl", "show", name, *(f"--property={key}" for key in fields), "--all", timeout=5).stdout
        values = dict(line.split("=", 1) for line in output.splitlines() if "=" in line)
        if any(key not in values for key in required):
            raise DeployError(f"{name}: systemd-Zustand unvollständig")
        return values

    def stop_app(self, allow_failed=False, first_stop=False):
        groups = [self.app_unit_state(name)["ControlGroup"] for name in APP_SERVICES]
        if not Path("/sys/fs/cgroup/cgroup.controllers").is_file():
            raise DeployError("Einheitliche Linux-CGroup-Hierarchie nicht bestätigt")
        if not allow_failed and not all(groups):
            raise DeployError("App/Listener ohne belegte CGroup")
        if first_stop:
            self.require_stop_window()
        # A synchronous stop cancels a queued auto-restart. Prove that the
        # old unit has neither a process nor a job before starting either pair.
        command("systemctl", "stop", *APP_SERVICES, timeout=15)
        stopped = {}
        for name, group in zip(APP_SERVICES, groups):
            state = self.app_unit_state(name)
            if (state["ActiveState"] not in (("inactive", "failed") if allow_failed else ("inactive",))
                    or state["MainPID"] != "0" or state.get("Job") not in ("", "0")
                    or (not allow_failed and (state["Result"], state["ExecMainCode"], state["ExecMainStatus"])
                        != ("success", "1", "0"))):
                raise DeployError(f"{name}: geordneter Stopp nicht bestätigt")
            if group:
                group_path = Path("/sys/fs/cgroup") / group.lstrip("/") / "cgroup.events"
                if group_path.exists() and "populated 0" not in group_path.read_text().splitlines():
                    raise DeployError(f"{name}: CGroup nicht leer")
            stopped[name] = state
        return stopped

    def stop_worker(self, expected, allow_exited=False, first_stop=False):
        current = worker.container(timeout=5)
        identity = ("id", "started", "image", "commit")
        if not current or any(not current.get(key) or current[key] != expected.get(key) for key in identity):
            raise DeployError("Worker-Identität vor dem Stopp unklar")
        if first_stop:
            self.deploy.record_active_worker(None)
            self.require_stop_window()
        if current["state"] != "exited" or not allow_exited:
            command("docker", "stop", "--time", "-1", current["id"], timeout=20)
        state = command("docker", "inspect", "--format", "{{.State.Status}} {{.State.ExitCode}} {{.State.StartedAt}}",
                        current["id"], timeout=5).stdout.split()
        if len(state) != 3 or state[2] != expected["started"]:
            raise DeployError("Worker-Startzeit beim Stopp nicht bestätigt")
        if state[0] != "exited" or not (state[1] == "0" or (allow_exited and state[1].isdigit())):
            raise DeployError("Geordneter Worker-Stopp nicht bestätigt")
        stopped = worker.container(timeout=5)
        if not stopped or stopped["state"] != "exited" or any(stopped[key] != expected[key] for key in identity):
            raise DeployError("Regulärer Worker hat sich beim Stopp geändert")

    def start_worker(self, binding):
        if worker.image_id(binding["tag"]) != binding["image"]:
            raise DeployError("Gebundenes Worker-Image hat sich geändert")
        with tempfile.TemporaryDirectory(dir=self.deploy.state) as scratch:
            compose = self.deploy.prepare(binding["commit"], binding["tag"], Path(scratch),
                                          maintenance=self.root, launch_only=True)
            command(*compose, "up", "-d", "--no-deps", "--no-build", "--force-recreate", "worker",
                    env=dict(os.environ, HELMUT_COMMIT_SHA=binding["commit"]), timeout=25)

    def app_healthy(self, commit):
        target = APP.store / commit
        return (all(runs_release(name, target) for name in APP_SERVICES)
                and shell_ok(local(env_port(APP_ENV), timeout=2), commit, target)
                and self.listener_healthy())

    @staticmethod
    def listener_healthy():
        port = env_port(BRIEFING_ENV)
        return listener_ok(port, local(port, f"127.0.0.1:{port}", timeout=2))

    def check_pair(self, binding, deadline, changed=(), app_started=None):
        stable = None
        stable_since = 0
        app = binding["app"]
        target = APP.store / app
        attempts = {}
        if app_started:
            since, stopped, initial = app_started
            attempts = {name: AppStartAttempts(state, since) for name, state in stopped.items()}
            for name, state in initial.items():
                attempts[name].observe(state, target)
        initial_worker = None
        worker_unchanged = True
        while time.monotonic() < deadline:
            current = worker.container(timeout=5)
            desired_worker = binding["worker"]
            if not current or (current["image"], current["commit"]) != (desired_worker["image"], desired_worker["commit"]):
                raise DeployError("Versionen des Worker-/App-Paars nicht eindeutig")
            if self.release.current(APP) != app:
                raise DeployError("App-Release-Verweis weicht vom Wechseljournal ab")
            if initial_worker is None:
                initial_worker = current
            elif initial_worker != current:
                worker_unchanged = False
            app_units = {name: self.app_unit_state(name) for name in APP_SERVICES}
            for name, attempt in attempts.items():
                attempt.observe(app_units[name], target)
            if ("app" in changed and all(attempt.bound for attempt in attempts.values())
                    and any(state["ActiveState"] == "failed" for state in app_units.values())):
                raise StartFailed("Gebundene App oder Listener hat terminalen Startfehler", current)
            if "worker" in changed and (current["state"] == "exited" or current["restarts"] > 0):
                raise StartFailed("Gebundener Worker hat einen belegten Startfehler", current)
            if current["state"] == "running" and self.worker_ready(current) and self.app_healthy(app):
                identity = [unit(name, invocation=True) for name in APP_SERVICES], current
                if stable != identity:
                    stable, stable_since = identity, time.monotonic()
                elif time.monotonic() - stable_since >= SETTLE_SECONDS:
                    if not shell_ok(public(APP_HOST, timeout=3), app, APP.store / app):
                        raise DeployError("Öffentliche App-Antwort für Paar nicht bestätigt")
                    if self.snapshot() != {"app": app, "units": identity[0], "worker": current}:
                        raise DeployError("Paar hat sich während der Prüfung geändert")
                    if time.monotonic() >= deadline:
                        break
                    return current
            else:
                stable = None
            time.sleep(1)
        if (attempts and initial_worker is not None and worker_unchanged
                and all(attempt.bound for attempt in attempts.values())
                and any(attempt.failed_now for attempt in attempts.values())):
            # At the end of the original start budget, re-read both units and
            # the pair. A recovered, replaced or still ambiguous start holds the gate.
            for name, attempt in attempts.items():
                attempt.observe(self.app_unit_state(name), target)
            if (self.release.current(APP) == app and worker.container(timeout=5) == initial_worker
                    and all(attempt.bound for attempt in attempts.values())
                    and any(attempt.failed_now for attempt in attempts.values())):
                raise StartFailed("Gebundene App oder Listener nach wiederholten Startfehlern nicht bereit", current)
        raise DeployError("Startzeitgrenze erreicht; Wirkung des Paarwechsels unklar")

    def release_confirmed(self, plan):
        retained = None
        if plan.get("reason") == "uebernommen":
            active, previous = plan["result"]["app"], plan["previous"]["app"]
            if active != previous:
                if self.release.current(APP) != active:
                    raise DeployError("Aktives App-Release vor Bereinigung nicht bestätigt")
                retained = {active, previous}
        if self.gate.is_symlink() or not self.gate.is_dir() or self.activity():
            raise DeployError("Freigabe verlangt geschlossenes Tor und belegte Arbeitsruhe")
        if plan.get("bootstrap"):
            if self.initialized.is_symlink():
                raise DeployError("Dauerhafte Erststart-Freigabe fehlt")
            self.initialized.mkdir(mode=0o755, exist_ok=True)
            self.sync_root()
            if not self.initialized.is_dir() or self.initialized.is_symlink():
                raise DeployError("Dauerhafte Erststart-Freigabe fehlt")
        self.open()
        if retained is not None:
            # Keep the confirmed journal until cleanup has completed. A
            # resumed timer can verify the pair and retry without restarting it.
            self.release.prune(APP, retained)
        self.record(plan, "offen")

    def finish(self, plan):
        # Die Bestätigung ist vor dem Öffnen dauerhaft. Eine Unterbrechung
        # nach der Freigabe darf das gesunde Paar nicht erneut starten.
        if not self.gate.exists():
            self.close()
        self.check_pair(plan["result"], time.monotonic() + self.SWITCH_SECONDS)
        self.release_confirmed(plan)

    def switch(self, plan):
        previous, candidate = plan["previous"], plan["candidate"]
        change_app = previous["app"] != candidate["app"]
        change_worker = previous["worker"]["commit"] != candidate["worker"]["commit"]
        if self.activity() or not self.gate.is_dir() or not self.allowed_window():
            raise DeployError("Arbeitsruhe oder Wechselzeitfenster nicht bestätigt")
        if self.snapshot() != previous:
            raise DeployError("Altpaar hat sich seit Zustandserfassung geändert")
        incumbent = previous
        old_worker = previous["worker"]
        if change_worker:
            backup = f"{worker.IMAGE}:wartung-rueckweg"
            command("docker", "tag", old_worker["image"], backup, timeout=5)
            previous = dict(previous, worker=dict(old_worker, tag=backup))
        plan = self.record(plan, "wechsel", previous=previous)
        deadline = time.monotonic() + self.SWITCH_SECONDS
        stopped_app = None
        try:
            if change_worker:
                self.stop_worker(old_worker, first_stop=True)
            if change_app:
                stopped_app = self.stop_app(first_stop=not change_worker)
        except WindowClosed:
            plan = self.record(plan, "drain", previous=incumbent, reason="wechselzeitfenster-geschlossen")
            return self.resume(plan)
        try:
            app_started = None
            if change_app:
                point(APP.link, APP.store / candidate["app"])
                since = time.monotonic_ns() // 1000
                command("systemctl", "--no-block", "start", *APP_SERVICES, timeout=5)
                if stopped_app:
                    app_started = (since, stopped_app, {name: self.app_unit_state(name) for name in APP_SERVICES})
            if change_worker:
                self.start_worker(candidate["worker"])
            changed = [name for name, needs_switch in (("app", change_app), ("worker", change_worker)) if needs_switch]
            live = self.check_pair(candidate, deadline, changed=changed, app_started=app_started)
            result, reason = candidate, "uebernommen"
        except StartFailed as failure:
            if not self.gate.is_dir() or self.gate.is_symlink() or self.activity() or briefing_busy():
                raise DeployError("Rückweg nach Startfehler verlangt geschlossenes Tor und Arbeitsruhe")
            deadline = time.monotonic() + self.SWITCH_SECONDS
            plan = self.record(plan, "rueckweg", reason="startfehler")
            if change_worker:
                self.stop_worker(failure.worker_instance, allow_exited=True)
            if change_app:
                self.stop_app(allow_failed=True)
                point(APP.link, APP.store / previous["app"])
                command("systemctl", "--no-block", "start", *APP_SERVICES, timeout=5)
            if change_worker:
                self.start_worker(previous["worker"])
            live = self.check_pair(previous, deadline)
            result, reason = previous, "rueckkehr-bestaetigt"
        if change_worker:
            command("docker", "tag", live["image"], f"{worker.IMAGE}:latest", timeout=5)
            self.deploy.record_active_worker(live)
            self.deploy.record("awaiting-run", {"commit": live["commit"]})
        if reason == "rueckkehr-bestaetigt":
            self.deploy.record(self.DEFERRED, {"commit": plan["target"]})
        plan = self.record(plan, "bestaetigt", result=result, reason=reason)
        self.release_confirmed(plan)

    def resume(self, plan, fresh=False):
        if plan["phase"] == "bestaetigt":
            self.finish(plan)
            return
        if plan["phase"] != "drain":
            raise DeployError(f"Ungeklärter Wechselzustand {plan['phase']} für {plan['target']}; Tor bleibt geschlossen")
        if not self.gate.exists():
            # Unterbrechung vor dem Schließen des Tors, noch kein Dienstschritt.
            self.record(plan, "offen", reason="vor-sperre-unterbrochen")
            return
        self.drain(plan)
        if not fresh or time.time() >= plan["until"] or not self.allowed_window():
            # Kein Dienstschritt lief. Erst das unveränderte Altpaar prüfen,
            # dann den abgebrochenen Versuch für einen späteren Termin öffnen.
            if plan["previous"] != self.snapshot():
                raise DeployError("Altpaar nach abgebrochenem Drain nicht eindeutig")
            live = self.check_pair(plan["previous"], time.monotonic() + self.SWITCH_SECONDS)
            self.deploy.record_active_worker(live)
            plan = self.record(plan, "bestaetigt", result=plan["previous"], reason="drain-vertagt")
            self.release_confirmed(plan)
            return
        self.switch(plan)

    def run(self, prepare_only=False):
        try:
            self.run_release(prepare_only)
        except (DeployError, OSError, ValueError, KeyError, TypeError) as error:
            plan = self.deploy.read(self.JOURNAL)
            if plan and plan["phase"] in ("wechsel", "rueckweg"):
                reason = str(error) if isinstance(error, DeployError) else "Betriebszustand nicht sicher lesbar"
                self.record(plan, "blockiert", step=plan["phase"], reason=reason)
            raise

    def run_release(self, prepare_only):
        self.verify_protocol()
        plan = self.deploy.read(self.JOURNAL)
        if plan and plan["phase"] == "erststart-abbruch-bestaetigt":
            raise DeployError("Erststart-Abbruch unterbrochen; bei Instanzwechsel ist ein frischer Ruhebeleg erforderlich")
        if plan and plan["phase"] == "erststart":
            raise DeployError("Erststart offen; gebundenen Versuch ausdrücklich bestätigen oder abbrechen")
        if plan and plan["phase"] != "offen":
            if prepare_only:
                raise DeployError("Offener Wartungszustand; kein weiterer Kandidat")
            self.release.target = plan["target"]
            return self.resume(plan)
        if self.gate.exists() or any(self.deploy.read(name) for name in ("pending", "app-pending")):
            raise DeployError("Ein früherer Wechsel oder eine ungebundene Wartungssperre ist offen")
        if not prepare_only and (not self.ENABLE.is_file() or not self.initialized.is_dir()
                                 or self.initialized.is_symlink()):
            print("Wartungswechsel wartet auf Freigabe der Ersteinführung.", flush=True)
            return
        website_pending = self.deploy.read("website-pending")
        if website_pending:
            if prepare_only or not ENABLED.is_file():
                raise DeployError("Offener Website-Wechsel wartet auf den freigegebenen Rückweg")
            self.release.rollback_website(website_pending)
        # Der lokale Istbeleg muss auch bei einem GitHub-Ausfall frisch bleiben.
        if not prepare_only:
            current = worker.container(timeout=5)
            self.deploy.record_active_worker(current)
            if current and current["state"] == "running":
                self.worker_ready(current)
            self.deploy.observe(current)
        target = self.deploy.fetch()
        self.release.target = target
        # Ein offenes Journal darf den fehlenden Worker nicht als Erfolg verdecken.
        # Der Website-Wechsel bleibt unter den Guards möglich; der Gesamtstatus
        # bleibt fehlgeschlagen.
        if not prepare_only and (not current or current["state"] != "running"):
            raise DeployError("Kein eindeutig laufender regulärer Worker")
        if (plan and plan["target"] == target
                and plan.get("reason") in ("uebernommen", "rueckkehr-bestaetigt", "erststart-abgebrochen")):
            return
        deferred = self.deploy.read(self.DEFERRED)
        failed = (deferred["commit"] if deferred else
                  plan["target"] if plan and plan.get("reason") == "rueckkehr-bestaetigt" else None)
        if (not prepare_only and failed and not self.deploy.changed(failed, target, *APP.paths)
                and not self.deploy.changed(failed, target, *worker.INPUTS)):
            print(f"Wartung {target}: Laufzeitinhalt nach bestätigtem Rückweg zurückgestellt.", flush=True)
            return
        if quiet_hours(dt.datetime.now(worker.BERLIN)) or not worker.approved(target):
            print(f"Wartung {target}: Vorabprüfung wartet auf CI-Freigabe oder Ausgabefenster.", flush=True)
            return
        if prepare_only:
            current = worker.container(timeout=5)
        if not current or current["state"] != "running":
            raise DeployError("Kein eindeutig laufender regulärer Worker")
        previous = None if prepare_only else self.snapshot()
        if previous and current != previous["worker"]:
            raise DeployError("Worker-Identität während der Zustandserfassung geändert")
        app = self.release.current(APP) if prepare_only else previous["app"]
        candidate = self.prepare(target, app, current, bootstrap=prepare_only)
        if prepare_only or (candidate["app"] == app and candidate["worker"]["commit"] == current["commit"]):
            return
        if (not self.allowed_window() or self.deploy.main_commit() != target or not worker.approved(target)
                or not self.allowed_window()):
            print(f"Wartung {target}: vorbereitet, Wechsel wartet auf Freigabe und Zeitfenster.", flush=True)
            return
        if previous != self.snapshot():
            raise DeployError("Altpaar hat sich während der Vorabprüfung geändert")
        if self.activity() or not self.allowed_window():
            print(f"Wartung {target}: vorhandene Arbeit läuft, Wechsel vertagt.", flush=True)
            return
        # Das Journal wird vor dem Tor und vor jedem Dienstschritt geschrieben.
        plan = self.record({"target": target, "previous": previous, "candidate": candidate,
                            "until": time.time() + self.DRAIN_SECONDS}, "drain")
        self.close()
        self.resume(plan, fresh=True)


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
    except worker.RetentionDeferred as error:
        print(f"{label} vertagt: {error}", flush=True)
        return None
    except DeployError as error:
        print(f"{label}: {error}", file=sys.stderr, flush=True)
    except (OSError, ValueError, KeyError, TypeError):
        print(f"{label}: Betriebszustand konnte nicht sicher geprüft werden", file=sys.stderr, flush=True)
    return False


def main(args=()):
    args = tuple(args)
    disarm = args == ("--retention-sperren",)
    bootstrap = (len(args) == 2 and args[0] in
                 ("--wartung-erststart-sperren", "--wartung-erststart-bestaetigen")
                 and worker.SHA.fullmatch(args[1]))
    abort = (len(args) == 4 and args[0] == "--wartung-erststart-abbrechen" and worker.SHA.fullmatch(args[1])
             and args[2] == "--ruhebeleg" and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}", args[3]))
    if args and args != ("--wartung-vorbereiten",) and not bootstrap and not abort and not disarm:
        print("Unbekannter Aufruf für den Release-Updater (Erststart-Abbruch verlangt --ruhebeleg)", file=sys.stderr)
        return 2
    try:
        with (STATE / "deploy.lock").open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            retention = worker.RetentionGate()
            if disarm:
                return 0 if stage("Telemetrie-Sperre", retention.disarm) else 1
            deployment = worker.Deployment(STATE, proof=worker.WORKER_PROOF, retention=retention)
            release = Release(deployment)
            if abort:
                return 0 if stage("Wartungs-Erststart-Abbruch", lambda: MaintenanceRelease(release).abort_bootstrap(
                    args[1], args[3])) else 1
            if bootstrap:
                return 0 if stage("Wartungs-Erststart", lambda: MaintenanceRelease(release).bootstrap(
                    args[1], confirm=args[0] == "--wartung-erststart-bestaetigen")) else 1
            if args:
                return 0 if stage("Wartungsvorbereitung", lambda: MaintenanceRelease(release).run(prepare_only=True)) else 1
            if worker.MAINTENANCE_ROOT.exists() or deployment.read(MaintenanceRelease.JOURNAL):
                maintenance = MaintenanceRelease(release)
                ok = stage("Wartungswechsel", maintenance.run)
                plan = deployment.read(MaintenanceRelease.JOURNAL)
                # Die Website braucht ein freies Journal, aber keinen laufenden Worker.
                # Der gebundene main-Kopf belegt den Ablauf nach Protokoll- und Journalprüfung.
                if (release.target is not None and (not plan or plan["phase"] == "offen")
                        and not (maintenance.gate.exists() or maintenance.gate.is_symlink())
                        and not any(deployment.read(name) for name in ("pending", "app-pending", "website-pending"))
                        and maintenance.ENABLE.is_file()
                        and maintenance.initialized.is_dir() and not maintenance.initialized.is_symlink()):
                    ok = stage("Website-Update", lambda: release.run(components=(WEBSITE,))) and ok
                    stage("GitHub-Status", lambda: report(release))
            else:
                worker_status = stage("Worker-Update", deployment.run)
                release_status = stage("Release-Update", release.run)
                stage("GitHub-Status", lambda: report(release))
                if worker_status is True and release_status is True and 10 <= dt.datetime.now(worker.BERLIN).hour < 12:
                    return 0 if stage("Telemetrie-Bereinigung", lambda: retention.run(release.retention_observation)) else 1
                ok = worker_status is not False and release_status is not False
    except BlockingIOError:
        print("HELMUT-Update läuft bereits", flush=True)
        return 1 if args else 0
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
