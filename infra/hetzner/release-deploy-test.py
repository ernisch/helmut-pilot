"""Offline tests for the app/website release automation.

A simulated host provides systemd, loopback ports and the release directories.
The final test starts the real direct app from a release tree and checks the
asset versioning against it. Run only through scripts/lokal.js.
"""
import hashlib
import hmac
import http.client
from http.server import HTTPServer
import importlib.util
import itertools
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location("release_deploy", Path(__file__).with_name("release-deploy.py"))
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)

OLD = "a" * 40
TARGET = "b" * 40
ANCIENT = "c" * 40
APP_PORT, LISTENER_PORT, PROBE_PORT = 4381, 4382, 4390
APP_UNIT, LISTENER_UNIT = deploy.APP_SERVICES
REPO = Path(__file__).resolve().parents[2]


class Host:
    """Just enough systemd and HTTP for the release decisions."""

    def __init__(self, test):
        self.test = test
        self.pid = itertools.count(100)
        self.units = {name: {"state": "inactive", "pid": 0, "restarts": 0}
                      for name in (*deploy.APP_SERVICES, deploy.PROBE, *deploy.BRIEFING_RUNS)}
        self.cwd = {}
        self.calls = []
        self.broken, self.wrong_version = set(), set()
        self.website_down = False
        for name in deploy.APP_SERVICES:
            self.start(name, deploy.APP.store / OLD)

    def start(self, name, release):
        self.units[name] = {"state": "failed", "pid": 0, "restarts": 0}
        if release.name not in self.broken:
            self.units[name] = {"state": "active", "pid": next(self.pid), "restarts": 0}
            self.cwd[name] = release

    def command(self, *args, **kwargs):
        self.calls.append(args)
        out = ""
        if args[:2] == ("systemctl", "show"):
            current = self.units[args[2]]
            out = f"ActiveState={current['state']}\nMainPID={current['pid']}\nNRestarts={current['restarts']}\n"
        elif args[:2] == ("systemctl", "start"):
            if self.units[args[2]]["state"] != "active":  # wie systemd: aktive Einheit bleibt
                self.start(args[2], deploy.CANDIDATE.resolve())
        elif args[:2] == ("systemctl", "stop"):
            self.units[args[2]] = {"state": "inactive", "pid": 0, "restarts": 0}
        elif args[:2] == ("systemctl", "restart"):
            for name in args[2:]:
                self.start(name, (deploy.CANDIDATE if name == deploy.PROBE else deploy.APP.link).resolve())
        elif args[0] == "npm":
            (Path(kwargs["cwd"]) / "node_modules").mkdir()
        else:
            raise AssertionError(f"unerwarteter Befehl {args}")
        return subprocess.CompletedProcess(args, 0, out, "")

    def runs_release(self, name, release):
        return self.units[name]["state"] == "active" and self.cwd.get(name) == release

    def local(self, port, host=deploy.APP_HOST):
        service = {APP_PORT: APP_UNIT, LISTENER_PORT: LISTENER_UNIT, PROBE_PORT: deploy.PROBE}[port]

        def fetch(path):
            if self.units[service]["state"] != "active":
                raise ConnectionRefusedError
            release = self.cwd[service]
            if service == LISTENER_UNIT:
                self.test.assertEqual(host, f"127.0.0.1:{port}")
                return 404, b"Nicht gefunden."
            self.test.assertEqual(host, deploy.APP_HOST)
            version = (release / "release.env").read_text().splitlines()[-1].partition("=")[2]
            if release.name in self.wrong_version:
                version = "20261106-start1"
            if path == "/":
                return 200, f'<link href="styles.css?v={version}"><script src="client.js?v={version}">'.encode()
            return 200, (release / path[1:].partition("?")[0]).read_bytes()
        return fetch

    def public(self, host):
        if host == deploy.APP_HOST:
            return self.local(APP_PORT)

        def fetch(path):
            self.test.assertEqual((host, path), (deploy.WEBSITE_HOST, "/"))
            if self.website_down:
                return 503, b""
            return 200, (deploy.WEBSITE.link.resolve() / "index.html").read_bytes()
        return fetch

    def restarts(self):
        return [call for call in self.calls if call[:2] == ("systemctl", "restart") and deploy.PROBE not in call]


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        base = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        opt, etc, state = base / "opt", base / "etc", base / "state"
        for directory in (opt, etc, state):
            directory.mkdir()
        for name, value in ((deploy.APP, "app"), (deploy.WEBSITE, "website")):
            self.enterContext(patch.object(name, "link", opt / value))
            self.enterContext(patch.object(name, "store", opt / f"{value}-releases"))
        constants = {"CANDIDATE": opt / "candidate", "ENABLED": etc / "release-deploy.enabled",
                     "APP_ENV": etc / "app.env", "BRIEFING_ENV": etc / "briefing.env",
                     "PROBE_ENV": etc / "app-probe.env", "BRIEFING_LOCK": base / "ausgabe-offen"}
        for name, value in constants.items():
            self.enterContext(patch.object(deploy, name, value))
        for path, port in ((deploy.APP_ENV, APP_PORT), (deploy.BRIEFING_ENV, LISTENER_PORT),
                           (deploy.PROBE_ENV, PROBE_PORT)):
            path.write_text(f"PORT={port}\n")
        deploy.ENABLED.write_text("")
        for commit in (ANCIENT, OLD):
            self.app_release(commit)
            site = deploy.WEBSITE.store / commit
            site.mkdir(parents=True)
            (site / "index.html").write_text(f"site {commit}")
        os.symlink(deploy.APP.store / OLD, deploy.APP.link)
        os.symlink(deploy.WEBSITE.store / OLD, deploy.WEBSITE.link)

        self.host = Host(self)
        for name in ("command", "runs_release", "local", "public"):
            self.enterContext(patch.object(deploy, name, getattr(self.host, name)))
        clock = itertools.count(0, 5)
        self.enterContext(patch.object(deploy.time, "monotonic", side_effect=lambda: next(clock)))
        self.enterContext(patch.object(deploy.time, "sleep"))
        self.approval = self.enterContext(patch.object(deploy.worker, "approved", return_value=True))
        self.window = self.enterContext(patch.object(deploy.worker, "deployment_window", return_value=True))
        self.quiet = self.enterContext(patch.object(deploy, "quiet_hours", return_value=False))

        self.deployment = deploy.worker.Deployment(state)
        self.changes = {"app": True, "website": False}
        self.enterContext(patch.object(self.deployment, "fetch", return_value=TARGET))
        self.main = self.enterContext(patch.object(self.deployment, "main_commit", return_value=TARGET))
        self.enterContext(patch.object(self.deployment, "changed", side_effect=self.changed))
        self.enterContext(patch.object(self.deployment, "git",
                                       return_value=subprocess.CompletedProcess([], 0)))
        self.release = deploy.Release(self.deployment)
        self.enterContext(patch.object(self.release, "extract", side_effect=self.extract))

    def app_release(self, commit):
        release = deploy.APP.store / commit
        release.mkdir(parents=True)
        for name in deploy.SHELL_ASSETS:
            (release / name).write_text(f"{name} {commit}")
        (release / "release.env").write_text(deploy.release_env(commit))
        return release

    def changed(self, old, new, *paths):
        if old == new:
            return False
        return self.changes["app" if paths == deploy.APP_PATHS else "website"]

    def extract(self, tree, target):
        if tree == (f"{TARGET}:website",):
            (target / "index.html").write_text(f"site {TARGET}")
        else:
            self.assertEqual(tree, (TARGET, "--", *deploy.APP_PATHS))
            for name in (*deploy.SHELL_ASSETS, "server.js"):
                (target / name).write_text(f"{name} {TARGET}")

    def current(self, component):
        return Path(os.readlink(component.link)).name

    def test_disabled_automation_touches_nothing(self):
        deploy.ENABLED.unlink()
        self.release.run()
        self.assertEqual(self.host.calls, [])
        self.approval.assert_not_called()

    def test_app_release_is_probed_switched_verified_and_pruned(self):
        self.release.run()
        release = deploy.APP.store / TARGET
        self.assertEqual(self.current(deploy.APP), TARGET)
        self.assertEqual((release / "release.env").read_text(), deploy.release_env(TARGET))
        self.assertTrue((release / "node_modules").is_dir())
        self.assertEqual(release.stat().st_mode & 0o777, 0o755)
        self.assertEqual((release / "client.js").stat().st_mode & 0o777, 0o644)
        self.assertEqual(self.host.restarts(), [("systemctl", "restart", *deploy.APP_SERVICES)])
        self.assertIn(("systemctl", "stop", deploy.PROBE), self.host.calls)
        self.assertEqual(self.host.units[deploy.PROBE]["state"], "inactive")
        for name in deploy.APP_SERVICES:
            self.assertEqual(self.host.cwd[name], release)
        self.assertEqual(sorted(path.name for path in deploy.APP.store.iterdir()), [OLD, TARGET])
        self.assertIsNone(self.deployment.read("app-pending"))
        self.assertEqual(self.current(deploy.WEBSITE), OLD)
        self.assertEqual(self.approval.call_count, 2)

    def test_documentation_only_needs_no_release(self):
        self.changes["app"] = False
        self.release.run()
        self.assertEqual(self.host.calls, [])
        self.approval.assert_not_called()

    def test_website_only_switches_symlink_without_restarts(self):
        self.changes.update(app=False, website=True)
        self.release.run()
        self.assertEqual(self.current(deploy.WEBSITE), TARGET)
        self.assertEqual(self.current(deploy.APP), OLD)
        self.assertEqual(self.host.restarts(), [])
        self.assertEqual(sorted(path.name for path in deploy.WEBSITE.store.iterdir()), [OLD, TARGET])

    def test_failed_website_check_restores_previous_site(self):
        self.changes.update(app=False, website=True)
        self.host.website_down = True
        with self.assertRaisesRegex(deploy.DeployError, "Rückweg-Release der Website|nicht bestätigt"):
            self.release.run()
        self.assertEqual(self.current(deploy.WEBSITE), OLD)
        self.assertIsNotNone(self.deployment.read("website-pending"))
        self.host.website_down = False
        self.release.run()
        self.assertEqual(self.deployment.read("website-failed"), {"commit": TARGET, "reason": "rollback"})
        self.assertEqual(self.current(deploy.WEBSITE), OLD)

    def test_open_briefing_lock_or_run_defers_only_the_app(self):
        self.changes["website"] = True
        deploy.BRIEFING_LOCK.mkdir()
        self.release.run()
        self.assertEqual(self.current(deploy.APP), OLD)
        self.assertEqual(self.current(deploy.WEBSITE), TARGET)
        self.assertEqual(self.host.restarts(), [])
        self.assertTrue(deploy.BRIEFING_LOCK.is_dir(), "Sperre bleibt unangetastet")
        deploy.BRIEFING_LOCK.rmdir()
        self.host.units["helmut-briefing-morgen.service"]["state"] = "activating"
        self.release.run()
        self.assertEqual(self.host.restarts(), [])
        self.host.units["helmut-briefing-morgen.service"]["state"] = "inactive"
        self.release.run()
        self.assertEqual(self.current(deploy.APP), TARGET)

    def test_quiet_hours_window_and_missing_approval_do_not_switch(self):
        self.quiet.return_value = True
        self.release.run()
        self.assertEqual(self.host.calls, [])
        self.quiet.return_value = False
        self.approval.return_value = False
        self.release.run()
        self.assertFalse((deploy.APP.store / TARGET).exists())
        self.approval.return_value = True
        self.window.return_value = False
        self.release.run()
        self.assertTrue((deploy.APP.store / TARGET).is_dir(), "Vorbereitet für das nächste Fenster")
        self.assertEqual((self.current(deploy.APP), self.host.restarts()), (OLD, []))
        self.window.return_value = True
        self.main.return_value = "d" * 40
        self.release.run()
        self.assertEqual((self.current(deploy.APP), self.host.restarts()), (OLD, []))

    def test_window_closing_during_final_approval_defers_the_switch(self):
        self.window.side_effect = [True, False]
        self.release.run()
        self.assertEqual(self.current(deploy.APP), OLD)
        self.assertEqual(self.host.restarts(), [])

    def test_website_verification_can_defer_the_app_to_the_next_window(self):
        self.changes["website"] = True
        self.window.side_effect = [True, True, False]
        self.release.run()
        self.assertEqual(self.current(deploy.WEBSITE), TARGET)
        self.assertEqual(self.current(deploy.APP), OLD)
        self.assertEqual(self.host.restarts(), [])

    def test_report_covers_only_affected_components_and_requires_confirmation(self):
        reporter = deploy.ReleaseReports(self.release, Mock())
        reporter.confirmed = Mock(return_value=None)
        self.changes = {"app": False, "website": False}
        self.assertEqual(reporter.status(TARGET, TARGET)[0], "inactive")
        reporter.confirmed.assert_not_called()
        self.changes["app"] = True
        self.assertEqual(reporter.status(TARGET, TARGET)[0], "queued")
        self.deployment.record("app-failed", {"commit": TARGET, "reason": "rollback"})
        self.assertIn("Zurückgerollt", reporter.status(TARGET, TARGET)[1])
        reporter.confirmed.return_value = TARGET
        self.assertEqual(reporter.status(TARGET, TARGET)[0], "success")
        reporter.confirmed.assert_called_with(deploy.APP)

    def test_report_waits_for_both_app_and_website(self):
        reporter = deploy.ReleaseReports(self.release, Mock())
        self.changes["website"] = True
        reporter.confirmed = Mock(side_effect=lambda component: TARGET if component is deploy.APP else None)
        self.assertEqual(reporter.status(TARGET, TARGET)[0], "queued")
        self.deployment.record("website-failed", {"commit": TARGET, "reason": "probe"})
        self.assertIn("Vorabprüfung", reporter.status(TARGET, TARGET)[1])

    def test_report_marks_reverted_changes_as_no_deployment(self):
        reporter = deploy.ReleaseReports(self.release, Mock())
        reporter.confirmed = Mock(return_value=OLD)
        reporter.included = Mock(return_value=False)
        self.deployment.changed.side_effect = lambda old, new, *paths: old != OLD or new != ANCIENT
        self.assertEqual(reporter.status(TARGET, ANCIENT)[0], "inactive")
        self.assertEqual(reporter.status(ANCIENT, ANCIENT)[0], "inactive")

    def test_report_reuses_confirmed_status_and_later_recovers(self):
        github = Mock()
        reporter = deploy.ReleaseReports(self.release, github)
        reporter.status = Mock(return_value=("queued", "Wartet"))
        reporter.sync(TARGET)
        reporter.sync(TARGET)
        github.publish.assert_called_once_with(TARGET, ("queued", "Wartet"))
        self.deployment.git.return_value = subprocess.CompletedProcess([], 0, stdout=f"{OLD}\n{ANCIENT}\n")
        reporter.status.side_effect = lambda commit, target: ("inactive", "Keine Änderung") if commit == OLD else ("success", "Live")
        reporter.sync(ANCIENT)
        self.assertEqual([call.args for call in github.publish.call_args_list], [
            (TARGET, ("queued", "Wartet")), (TARGET, ("success", "Live")),
            (OLD, ("inactive", "Keine Änderung")), (ANCIENT, ("success", "Live")),
        ])
        self.assertEqual(self.deployment.read(deploy.REPORT_STATE), {"head": ANCIENT, "pending": {}})

    def test_old_queued_status_is_republished_at_the_pull_request(self):
        github = Mock()
        reporter = deploy.ReleaseReports(self.release, github)
        reporter.status = Mock(return_value=("queued", "Wartet"))
        self.deployment.record(deploy.REPORT_STATE, {"head": TARGET, "pending": {TARGET: ["queued", "Wartet"]}})
        reporter.sync(TARGET)
        reporter.sync(TARGET)
        github.publish.assert_called_once_with(TARGET, ("queued", "Wartet"))

    def test_report_keeps_queue_when_github_write_is_unknown(self):
        github = Mock()
        github.publish.side_effect = deploy.DeployError("Antwort verloren")
        reporter = deploy.ReleaseReports(self.release, github)
        reporter.status = Mock(return_value=("success", "Live"))
        with self.assertRaises(deploy.DeployError):
            reporter.sync(TARGET)
        self.assertEqual(self.deployment.read(deploy.REPORT_STATE)["pending"], {TARGET: None})
        github.publish.side_effect = None
        reporter.sync(TARGET)
        self.assertEqual(self.deployment.read(deploy.REPORT_STATE)["pending"], {})

    def test_probe_rejects_foreign_asset_version_without_touching_live_app(self):
        self.host.wrong_version.add(TARGET)
        with self.assertRaisesRegex(deploy.DeployError, "Vorabprüfung"):
            self.release.run()
        self.assertEqual(self.current(deploy.APP), OLD)
        self.assertEqual(self.host.restarts(), [])
        self.assertEqual(self.host.units[deploy.PROBE]["state"], "inactive")
        self.assertEqual(self.deployment.read("app-failed"), {"commit": TARGET, "reason": "probe"})
        self.host.calls.clear()
        self.release.run()
        self.assertEqual(self.host.calls, [], "Gleicher Inhalt wird nicht erneut versucht")

    def test_leftover_probe_from_aborted_run_is_replaced(self):
        # Ein abgebrochener Lauf ließ die Prüfeinheit mit altem Kandidaten laufen.
        self.host.start(deploy.PROBE, deploy.APP.store / OLD)
        self.release.run()
        self.assertIn(("systemctl", "restart", deploy.PROBE), self.host.calls)
        self.assertEqual(self.current(deploy.APP), TARGET)
        self.assertIsNone(self.deployment.read("app-failed"))
        self.assertEqual(self.host.units[deploy.PROBE]["state"], "inactive")

    def test_failed_start_restores_previous_release(self):
        self.host.broken.add(TARGET)
        self.enterContext(patch.object(self.release, "probe"))
        with self.assertRaisesRegex(deploy.DeployError, "Start nicht bestätigt"):
            self.release.run()
        self.assertEqual(self.current(deploy.APP), OLD)
        self.assertEqual(len(self.host.restarts()), 2)
        for name in deploy.APP_SERVICES:
            self.assertEqual(self.host.cwd[name], deploy.APP.store / OLD)
        self.assertEqual(self.deployment.read("app-failed"), {"commit": TARGET, "reason": "rollback"})
        self.assertIsNone(self.deployment.read("app-pending"))
        self.assertTrue((deploy.APP.store / ANCIENT).is_dir(), "Ohne Erfolg wird nichts entfernt")

    def test_rollback_cannot_start_old_code_until_database_gate_closes(self):
        self.app_release(TARGET)
        deploy.point(deploy.APP.link, deploy.APP.store / TARGET)
        for name in deploy.APP_SERVICES:
            self.host.start(name, deploy.APP.store / TARGET)
        pending = {"previous": OLD, "target": TARGET}
        with patch.object(self.deployment, "close_retention", create=True,
                          side_effect=deploy.DeployError("Sperre unbekannt")):
            with self.assertRaisesRegex(deploy.DeployError, "Sperre unbekannt"):
                self.release.rollback_app(pending)
        self.assertEqual(self.current(deploy.APP), TARGET)
        self.assertFalse(any(call[:2] == ("systemctl", "restart") for call in self.host.calls))
        with patch.object(self.deployment, "close_retention") as close:
            self.release.rollback_app(pending)
        close.assert_called_once_with()
        self.assertEqual(self.current(deploy.APP), OLD)

    def assert_app_gate_defers_then_retries(self, *answers):
        self.deployment.retention = Mock()
        self.deployment.retention.close.side_effect = answers
        outcome = deploy.stage("Test-App-Wechsel", self.release.run)
        self.assertIsNone(self.deployment.read("app-failed"))
        self.assertIsNone(self.deployment.read("app-pending"))
        self.assertEqual(self.current(deploy.APP), OLD)
        self.assertFalse(any(call[:2] == ("systemctl", "restart") and APP_UNIT in call
                             for call in self.host.calls))
        self.assertIsNone(outcome)
        self.assertTrue(deploy.stage("Test-App-Wechsel", self.release.run))
        self.assertEqual(self.current(deploy.APP), TARGET)
        self.assertEqual(self.deployment.retention.close.call_count, len(answers))

    def test_db_contention_before_app_probe_allows_same_revision_next_window(self):
        self.assert_app_gate_defers_then_retries(deploy.DeployError("Sperre unbekannt"), None, None)

    def test_db_contention_before_app_restart_leaves_no_failed_candidate(self):
        self.assert_app_gate_defers_then_retries(None, deploy.DeployError("Sperre unbekannt"), None, None)

    def test_retention_observation_rejects_mixed_revision_or_other_database(self):
        project = "a" * 20
        image = "sha256:" + "d" * 64
        expected_env = f"HELMUT_STORAGE_BACKEND=supabase\nSUPABASE_URL=https://{project}.supabase.co"
        worker_env = expected_env
        container = {"id": "c" * 64, "image": image, "commit": TARGET, "state": "running", "started": "test"}

        def commands(*args, **kwargs):
            if "--property=InvocationID" in args:
                return subprocess.CompletedProcess(args, 0, "f" * 32, "")
            if args[:2] == ("docker", "inspect"):
                return subprocess.CompletedProcess(args, 0, worker_env, "")
            return self.host.command(*args, **kwargs)

        with patch.object(deploy, "command", side_effect=commands), \
                patch.object(deploy.worker, "container", return_value=container), \
                patch.object(self.deployment, "changed", return_value=False), \
                patch.object(self.release, "healthy", return_value=True), \
                patch.object(Path, "read_bytes", return_value=expected_env.replace("\n", "\0").encode()):
            self.assertIsNone(self.release.retention_observation(OLD, image, project))
            container["commit"] = OLD
            self.assertIsNotNone(self.release.retention_observation(OLD, image, project))
            worker_env = expected_env.replace(project, "b" * 20)
            self.assertIsNone(self.release.retention_observation(OLD, image, project))

    def test_interrupted_switch_is_rolled_back_outside_briefing(self):
        os.remove(deploy.APP.link)
        os.symlink(deploy.APP.store / TARGET, deploy.APP.link)
        self.app_release(TARGET)
        self.deployment.record("app-pending", {"previous": OLD, "target": TARGET})
        self.quiet.return_value = True
        with self.assertRaisesRegex(deploy.DeployError, "Rückweg wartet"):
            self.release.run()
        self.assertEqual(self.host.restarts(), [])
        self.quiet.return_value = False
        self.release.run()
        self.assertEqual(self.current(deploy.APP), OLD)
        self.assertEqual(len(self.host.restarts()), 1)
        self.assertEqual(self.deployment.read("app-failed"), {"commit": TARGET, "reason": "rollback"})
        self.assertIsNone(self.deployment.read("app-pending"))

    def test_interruption_before_switch_keeps_running_incumbent(self):
        self.deployment.record("app-pending", {"previous": OLD, "target": TARGET})
        self.release.run()
        self.assertEqual(self.host.restarts(), [])
        self.assertEqual(self.deployment.read("app-failed"), {"commit": TARGET, "reason": "rollback"})

    def test_unmigrated_layout_is_refused(self):
        os.remove(deploy.APP.link)
        deploy.APP.link.mkdir()
        with self.assertRaisesRegex(deploy.DeployError, "nicht als Release-Verweis"):
            self.release.run()
        with self.assertRaisesRegex(deploy.DeployError, "kein Release-Verweis"):
            deploy.point(deploy.APP.link, deploy.APP.store / OLD)
        self.assertTrue(deploy.APP.link.is_dir() and not deploy.APP.link.is_symlink())

    def test_seal_rejects_links_out_of_the_release(self):
        work = deploy.APP.store / ".probe"
        work.mkdir()
        (work / "assets").mkdir()
        os.symlink("/etc/passwd", work / "assets" / "geheim")
        with self.assertRaisesRegex(deploy.DeployError, "außerhalb"):
            self.release.seal(work)


class GitHubDeploymentTest(unittest.TestCase):
    def test_publish_links_the_pr_head_but_names_the_verified_merge(self):
        github = deploy.GitHubDeployments("synthetic")
        pull_requests = [
            {"number": 17, "merged_at": "confirmed", "merge_commit_sha": TARGET, "base": {"ref": "main"},
             "head": {"sha": OLD, "repo": {"full_name": deploy.worker.REPO}}},
        ]
        payload = {"merge_commit": TARGET, "pull_request": 17}
        record = {"sha": OLD, "environment": deploy.GITHUB_ENVIRONMENT, "task": deploy.GITHUB_TASK,
                  "id": 9, "payload": payload}
        previous = {**record, "id": 8, "payload": {"merge_commit": ANCIENT, "pull_request": 16}}
        state = "success"
        metadata = {"state": state, "description": f"Live (Merge {TARGET[:8]})."}
        github.request = Mock(side_effect=[
            pull_requests, [previous], record, [], None, pull_requests, [previous, record], [metadata],
        ])
        github.publish(TARGET, (state, "Live"))
        github.publish(TARGET, (state, "Live"))
        requests = github.request.call_args_list
        self.assertEqual(requests[0].args, (f"commits/{TARGET}/pulls",))
        self.assertEqual(requests[0].kwargs, {"authenticated": False})
        self.assertIn(f"sha={OLD}", requests[1].args[0])
        body = requests[2].args[1]
        self.assertEqual(body["ref"], OLD)
        self.assertEqual(body["payload"], payload)
        self.assertFalse(body["auto_merge"])
        self.assertEqual(body["task"], deploy.GITHUB_TASK)
        self.assertEqual([item.args[0] for item in requests if len(item.args) == 2],
                         ["deployments", "deployments/9/statuses"])
        self.assertEqual(requests[4].args[1]["description"], metadata["description"])

    def test_publish_uses_merge_ref_for_a_verified_external_pull_request(self):
        github = deploy.GitHubDeployments("synthetic")
        payload = {"merge_commit": TARGET}
        record = {"sha": TARGET, "environment": deploy.GITHUB_ENVIRONMENT, "task": deploy.GITHUB_TASK,
                  "id": 9, "payload": payload}
        external = {"number": 17, "merged_at": "confirmed", "merge_commit_sha": TARGET, "base": {"ref": "main"},
                    "head": {"sha": OLD, "repo": {"full_name": "contributor/helmut-pilot"}}}
        github.request = Mock(side_effect=[[external], [], record, [], None])
        github.publish(TARGET, ("queued", "Wartet"))
        self.assertEqual(github.request.call_args_list[2].args[1]["ref"], TARGET)
        self.assertEqual(github.request.call_args_list[2].args[1]["payload"], payload)

    def test_publish_waits_when_github_has_not_indexed_the_pull_request(self):
        github = deploy.GitHubDeployments("synthetic")
        github.request = Mock(return_value=[])
        with self.assertRaisesRegex(deploy.DeployError, "Zuordnung"):
            github.publish(TARGET, ("success", "Live"))
        github.request.assert_called_once_with(f"commits/{TARGET}/pulls", authenticated=False)

    def test_interrupted_github_response_becomes_a_status_error(self):
        github = deploy.GitHubDeployments("synthetic")
        github.opener.open = Mock(side_effect=http.client.IncompleteRead(b""))
        with self.assertRaisesRegex(deploy.DeployError, "nicht bestätigt"):
            github.request("deployments")


class EntryPointTest(unittest.TestCase):
    def test_deferred_regular_update_keeps_timer_eligible_and_skips_retention(self):
        state = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(deploy, "STATE", state))
        now = deploy.dt.datetime(2026, 12, 28, 10, tzinfo=deploy.worker.BERLIN)
        clock = self.enterContext(patch.object(deploy.dt, "datetime"))
        clock.now.return_value = now
        self.enterContext(patch.object(deploy.worker.Deployment, "run",
                                       side_effect=deploy.worker.RetentionDeferred("Sperre unbekannt")))
        release = self.enterContext(patch.object(deploy.Release, "run"))
        self.enterContext(patch.object(deploy, "report"))
        cleanup = self.enterContext(patch.object(deploy.worker.RetentionGate, "run"))
        self.assertEqual(deploy.main(), 0)
        release.assert_called_once_with()
        cleanup.assert_not_called()

    def test_github_failure_does_not_change_successful_release_exit_code(self):
        state = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(deploy, "STATE", state))
        self.enterContext(patch.object(deploy.worker.Deployment, "run"))
        self.enterContext(patch.object(deploy.Release, "run"))
        self.enterContext(patch.object(deploy, "report", side_effect=deploy.DeployError("Antwort verloren")))
        self.assertEqual(deploy.main(), 0)

    def test_worker_then_release_under_one_lock_and_both_reported(self):
        state = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(deploy, "STATE", state))
        order = []
        self.enterContext(patch.object(deploy.worker.Deployment, "run",
                                       side_effect=lambda: order.append("worker")))
        release = self.enterContext(patch.object(deploy.Release, "run"))
        release.side_effect = lambda: order.append("release")
        self.assertEqual(deploy.main(), 0)
        self.assertEqual(order, ["worker", "release"])
        release.side_effect = deploy.DeployError("Testfehler")
        self.assertEqual(deploy.main(), 1)
        self.assertEqual(order, ["worker", "release", "worker"])


class ReleasePathsTest(unittest.TestCase):
    def test_ci_and_tests_need_no_release_but_runtime_changes_do(self):
        state = Path(self.enterContext(tempfile.TemporaryDirectory()))
        work = state / "work"
        work.mkdir()
        deployment = deploy.worker.Deployment(state)
        deployment.git("init", "--bare", "--template=")

        def commit(files, content):
            for name in files:
                path = work / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content)
            deployment.git(f"--work-tree={work}", "add", "--", *files)
            deployment.git(f"--work-tree={work}", "-c", "user.name=Release Test",
                           "-c", "user.email=release@example.invalid", "commit", "-m", content)
            return deployment.git("rev-parse", "HEAD").stdout.strip()

        ci_files = ("scripts/ci-pruefplan.js", "scripts/ci-pruefplan-test.js",
                    "scripts/bereichsauswahl.js", "scripts/run-offline-tests.js",
                    "scripts/hetzner-native-automation-tests.py")
        runtime = ("server.js", "scripts/hetzner-app-direkt.js", "lib/helmut/briefing-lauf.js")
        old = commit((*ci_files, *runtime), "old")
        ci = commit(ci_files, "CI")
        self.assertFalse(deployment.changed(old, ci, *deploy.APP.paths))
        report = deploy.ReleaseReports(deploy.Release(deployment), Mock())
        self.assertEqual(report.status(ci, ci)[0], "inactive")
        app_only = commit(("client.js",), "App-only")
        self.assertTrue(deployment.changed(ci, app_only, *deploy.APP.paths))
        self.assertFalse(deployment.changed(ci, app_only, *deploy.worker.INPUTS))

        previous = app_only
        for name in runtime:
            with self.subTest(path=name):
                target = commit((name,), name)
                self.assertTrue(deployment.changed(previous, target, *deploy.APP.paths))
                previous = target


class RealAppShellTest(unittest.TestCase):
    """The real direct app must name exactly the release in its shell."""

    def start_app(self, tree, version):
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        wartung = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        (wartung / "arbeit" / str(os.getuid())).mkdir(parents=True)
        (wartung / "protokoll").write_text("1\n")
        (wartung / "erststart-bestaetigt").mkdir()
        env = dict(os.environ, NODE_ENV="production", HELMUT_AUTH_MODE="accounts",
                   HELMUT_CRAWL_EXECUTOR="hetzner", HELMUT_PUBLIC_URL=f"https://{deploy.APP_HOST}",
                   HELMUT_CANONICAL_HOST=deploy.APP_HOST, HELMUT_MAIL_TRANSPORT="off", PORT=str(port),
                   HELMUT_RELEASE_WARTUNG=str(wartung),
                   HELMUT_COMMIT_SHA=TARGET, HELMUT_PRODUCTION_COMMIT=TARGET, HELMUT_ASSET_VERSION=version)
        process = subprocess.Popen(["node", str(tree / "scripts/hetzner-app-direkt.js")], cwd=tree, env=env,
                                   stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        self.addCleanup(lambda: (process.terminate(), process.wait(10), process.stdout.close()))
        self.assertIn("lauscht", process.stdout.readline())
        return deploy.local(port)

    def test_shell_and_assets_follow_release_env(self):
        self.assertIn("lokaler-netzschutz", os.environ.get("NODE_OPTIONS", ""), "Nur über scripts/lokal.js")
        if not (REPO / "node_modules").is_dir():
            self.skipTest("node_modules fehlt")
        tree = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve() / TARGET
        files = subprocess.run(["git", "ls-files", "-z", "--", *deploy.APP_PATHS], cwd=REPO,
                               capture_output=True, check=True).stdout.decode().split("\0")
        for name in filter(None, files):
            (tree / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(REPO / name, tree / name)
        self.assertTrue((tree / "index.html").is_file(), "Statische Repo-Shell liegt bewusst im Release")
        os.symlink(REPO / "node_modules", tree / "node_modules")
        self.assertTrue(deploy.shell_ok(self.start_app(tree, TARGET), TARGET, tree))
        self.assertFalse(deploy.shell_ok(self.start_app(tree, OLD), TARGET, tree))


wake_spec = importlib.util.spec_from_file_location("deploy_wake", Path(__file__).with_name("deploy-wake.py"))
wake = importlib.util.module_from_spec(wake_spec)
wake_spec.loader.exec_module(wake)
SECRET = b"a" * 64


def completed(number=45, attempt=1, **overrides):
    run = {"workflow_id": wake.WORKFLOW_ID, "event": "push", "head_branch": "main",
           "status": "completed", "conclusion": "success", "head_sha": "b" * 40,
           "head_repository": {"full_name": wake.REPOSITORY}, "run_number": number, "run_attempt": attempt}
    run.update(overrides)
    return {"action": "completed", "repository": {"full_name": wake.REPOSITORY}, "workflow_run": run}


class ReceiverTest(unittest.TestCase):
    def setUp(self):
        directory = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.stamp = directory / "latest-run.json"
        self.server = HTTPServer(("127.0.0.1", 0), wake.WakeHandler)
        self.server.secret = SECRET
        self.server.stamp = self.stamp
        self.thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02})
        self.thread.start()
        self.addCleanup(self.close_server)

    def close_server(self):
        self.server.shutdown()
        self.thread.join()
        self.server.server_close()

    def post(self, payload, event="workflow_run", *, path=wake.ENDPOINT, secret=SECRET):
        body = json.dumps(payload).encode()
        headers = {"Content-Type": "application/json", "X-GitHub-Event": event}
        if secret is not None:
            headers["X-Hub-Signature-256"] = "sha256=" + hmac.new(secret, body, hashlib.sha256).hexdigest()
        conn = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=1)
        try:
            conn.request("POST", path, body=body, headers=headers)
            return conn.getresponse().status
        finally:
            conn.close()

    def test_correct_success_records_bounded_signal_without_event_payload(self):
        event = completed()
        event["irrelevant"] = "must not be persisted"
        self.assertEqual(self.post(event), 202)
        self.assertEqual(json.loads(self.stamp.read_text()), {
            "number": 45, "attempt": 1, "commit": "b" * 40,
        })

    def test_no_wake_for_unsigned_invalid_or_wrong_path(self):
        self.assertEqual(self.post(completed(), secret=None), 403)
        self.assertEqual(self.post(completed(), secret=b"different"), 403)
        self.assertEqual(self.post(completed(), path=wake.ENDPOINT + "/other"), 404)
        self.assertFalse(self.stamp.exists())

    def test_no_wake_for_non_ci_non_main_fork_or_unsuccessful_events(self):
        for run in (completed(workflow_id=4), completed(head_branch="dev"), completed(event="pull_request"),
                    completed(head_repository={"full_name": "other/project"}), completed(conclusion="failure"),
                    completed(status="queued"), completed(head_sha="main"), completed(number=True),
                    completed(attempt=-1)):
            with self.subTest(payload=run):
                self.assertEqual(self.post(run), 204)
        wrong_repo = completed()
        wrong_repo["repository"]["full_name"] = "other/project"
        self.assertEqual(self.post(wrong_repo), 204)
        self.assertEqual(self.post(completed(), event="ping"), 204)
        self.assertFalse(self.stamp.exists())

    def test_replay_does_not_touch_marker_but_next_green_attempt_does(self):
        self.assertEqual(self.post(completed()), 202)
        before = self.stamp.stat()
        self.assertEqual(self.post(completed()), 204)
        self.assertEqual(self.post(completed(number=44, attempt=99)), 204)
        after = self.stamp.stat()
        self.assertEqual((before.st_ino, before.st_mtime_ns), (after.st_ino, after.st_mtime_ns))
        self.assertEqual(self.post(completed(attempt=2)), 202)
        self.assertEqual(json.loads(self.stamp.read_text())["attempt"], 2)

    def test_oversize_payload_is_rejected_without_wake(self):
        self.assertEqual(self.post({"too_large": "x" * wake.MAX_BODY}), 413)
        self.assertFalse(self.stamp.exists())

    def test_apache_match_forwards_exactly_one_copy_of_the_path(self):
        config = Path(__file__).with_name("apache-deploy-wake.conf").read_text()
        directive = next(line for line in config.splitlines() if line.startswith("ProxyPassMatch "))
        _, pattern, target, *_ = shlex.split(directive)
        match = re.fullmatch(pattern, wake.ENDPOINT)
        self.assertIsNotNone(match)
        self.assertIsNone(re.fullmatch(pattern, wake.ENDPOINT + "/extra"))
        self.assertIn("$1", target, "Without a substitution Apache appends the incoming path")
        backend = target.replace("$1", match.group(1))
        self.assertEqual(backend, f"http://127.0.0.1:18083{wake.ENDPOINT}")

    def test_path_unit_calls_only_the_existing_updater(self):
        units = Path(__file__).parent
        trigger = (units / "helmut-deploy-wake.path").read_text()
        self.assertIn("PathChanged=/var/lib/helmut-deploy-wake/latest-run.json\n", trigger)
        self.assertIn("Unit=helmut-worker-deploy.service\n", trigger)
        self.assertIn("OnCalendar=*-*-* *:10,25,40,55:00\n", (units / "helmut-worker-deploy.timer").read_text())


if __name__ == "__main__":
    unittest.main()
