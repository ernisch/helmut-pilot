"""Offline-Abnahme des gemeinsamen Updaters mit systemd/Docker-/HTTP-Adapter."""
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import DEFAULT, patch

spec = importlib.util.spec_from_file_location("release_deploy", Path(__file__).with_name("release-deploy.py"))
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)

OLD_APP, OLD_WORKER, TARGET = "a" * 40, "b" * 40, "c" * 40
OLD_IMAGE, NEW_IMAGE = "sha256:" + "d" * 64, "sha256:" + "e" * 64


class MaintenanceTest(unittest.TestCase):
    def using(self, manager):
        value = manager.__enter__()
        self.addCleanup(manager.__exit__, None, None, None)
        return value

    def setUp(self):
        self.base = Path(self.using(tempfile.TemporaryDirectory())).resolve()
        self.state = self.base / "state"
        self.state.mkdir()
        self.root = self.base / "wartung"
        self.work = self.root / "arbeit" / str(os.getuid())
        self.work.mkdir(parents=True)
        (self.root / "protokoll").write_text("1\n")
        (self.root / "erststart-bestaetigt").mkdir()
        self.enabled = self.base / "enabled"
        self.enabled.touch()
        self.using(patch.object(deploy.MaintenanceRelease, "ENABLE", self.enabled))
        self.using(patch.object(deploy, "briefing_busy", return_value=None))
        self.adapter = deploy.worker.Deployment(self.state)
        self.release = deploy.Release(self.adapter)
        self.maintenance = deploy.MaintenanceRelease(self.release, self.root)
        self.old = {"app": OLD_APP, "units": [{"pid": 21}, {"pid": 22}], "worker": {
            "id": "1" * 64, "started": "2026-12-29T15:00:00Z", "commit": OLD_WORKER, "image": OLD_IMAGE, "state": "running"}}
        self.candidate = {"app": TARGET, "worker": {"commit": TARGET, "image": NEW_IMAGE, "tag": "candidate"}}
        self.plan = {"target": TARGET, "previous": self.old, "candidate": self.candidate, "until": time.time() + 10}
        self.phase = lambda: self.adapter.read(self.maintenance.JOURNAL)
        self.calls = []
        self.using(patch.object(self.maintenance, "allowed_window", return_value=True))
        self.using(patch.object(self.maintenance, "snapshot", return_value=self.old))
        self.using(patch.object(self.release, "current", return_value=OLD_APP))
        self.using(patch.object(deploy.worker, "container", return_value=self.old["worker"]))
        self.worker_logs = self.using(patch.object(deploy.worker, "logs", wraps=deploy.worker.logs))
        self.worker_logs.return_value = SimpleNamespace(stdout="", stderr="")

    def host(self, verify=None):
        def step(name):
            def run(*args, **kwargs):
                self.assertTrue(self.maintenance.gate.is_dir())
                self.assertEqual(self.maintenance.activity(), 0)
                self.assertIn(self.phase()["phase"], ("wechsel", "rueckweg"))
                self.calls.append((name, args))
                if name == "verweis":
                    self.release.current.return_value = args[1].name
            return run

        def check(binding, deadline, changed=(), app_started=None):
            self.calls.append(("pruefen", binding["app"]))
            self.assertTrue(self.maintenance.gate.exists())
            if verify:
                verify(binding)
            return binding["worker"]

        for name in ("stop_app", "stop_worker", "start_worker"):
            self.using(patch.object(self.maintenance, name, side_effect=step(name)))
        self.using(patch.object(self.maintenance, "check_pair", side_effect=check))
        self.using(patch.object(deploy, "point", side_effect=step("verweis")))
        self.using(patch.object(self.release, "prune"))
        self.using(patch.object(deploy, "command", side_effect=lambda *args, **kw: self.calls.append(("befehl", args))))

    def enter(self, plan=None):
        plan = self.maintenance.record(plan or self.plan, "drain")
        self.maintenance.close()
        return plan

    def test_prepared_before_gate_and_successful_pair_reopens_only_after_check(self):
        self.host()
        self.using(patch.object(self.adapter, "fetch", return_value=TARGET))
        self.using(patch.object(self.adapter, "main_commit", return_value=TARGET))
        self.using(patch.object(deploy.worker, "approved", return_value=True))
        self.using(patch.object(deploy, "quiet_hours", return_value=False))
        def prepare(*args, **kwargs):
            self.assertEqual(args[0], TARGET)
            self.assertFalse(self.maintenance.gate.exists())
            return self.candidate
        prepared = self.using(patch.object(self.maintenance, "prepare", side_effect=prepare))
        self.maintenance.run()
        self.assertEqual(self.phase()["reason"], "uebernommen")
        self.assertFalse(self.maintenance.gate.exists())
        self.assertLess(self.calls.index(("pruefen", TARGET)), len(self.calls))
        self.assertEqual([name for name, _ in self.calls if name.startswith("stop")], ["stop_worker", "stop_app"])
        # Der schon übernommene Zielkopf wird weder erneut vorbereitet noch gestartet.
        calls = list(self.calls)
        self.maintenance.run()
        self.assertEqual(self.calls, calls)
        self.assertEqual(prepared.call_count, 1)

    def test_proven_failed_start_returns_to_bound_pair_and_verifies_before_reopening(self):
        def fail_target(binding):
            if binding["app"] == TARGET:
                raise deploy.StartFailed("terminaler Kandidatenfehler", binding["worker"])
        self.host(fail_target)
        self.maintenance.resume(self.enter(), fresh=True)
        self.assertEqual(self.phase()["reason"], "rueckkehr-bestaetigt")
        self.assertEqual(self.phase()["result"]["worker"]["image"], OLD_IMAGE)
        self.assertIn(("pruefen", OLD_APP), self.calls)
        self.assertFalse(self.maintenance.gate.exists())

    def test_ambiguous_effect_holds_gate_and_later_run_never_restarts(self):
        def fail_target(binding):
            raise deploy.DeployError("Öffentliche Identität unklar")
        self.host(fail_target)
        with self.assertRaisesRegex(deploy.DeployError, "Öffentliche Identität unklar"):
            self.maintenance.resume(self.enter(), fresh=True)
        self.assertTrue(self.maintenance.gate.exists())
        self.assertEqual(self.phase()["phase"], "wechsel")
        calls = list(self.calls)
        with self.assertRaisesRegex(deploy.DeployError, "Ungeklärter Wechselzustand"):
            self.maintenance.run()
        self.assertEqual(self.calls, calls)

    def test_crash_between_two_starts_holds_gate_and_keeps_bound_rollback(self):
        self.host()
        self.maintenance.start_worker.side_effect = KeyboardInterrupt
        with self.assertRaises(KeyboardInterrupt):
            self.maintenance.resume(self.enter(), fresh=True)
        self.assertEqual(self.phase()["phase"], "wechsel")
        self.assertEqual(self.phase()["previous"]["worker"]["image"], OLD_IMAGE)
        self.assertTrue(self.maintenance.gate.exists())
        with self.assertRaisesRegex(deploy.DeployError, "Ungeklärter Wechselzustand"):
            self.maintenance.run()

    def test_start_failure_with_open_work_does_not_begin_rollback(self):
        def fail_target(binding):
            if binding["app"] == TARGET:
                (self.work / "offener-kandidat").touch()
                raise deploy.StartFailed("fehlgeschlagener Kandidat", binding["worker"])
        self.host(fail_target)
        with self.assertRaisesRegex(deploy.DeployError, "geschlossenes Tor und Arbeitsruhe"):
            self.maintenance.resume(self.enter(), fresh=True)
        self.assertEqual(self.phase()["phase"], "wechsel")
        self.assertTrue(self.maintenance.gate.is_dir())
        self.assertNotIn(("pruefen", OLD_APP), self.calls)

    def test_expired_drain_never_interrupts_active_work_and_resumes_old_pair_on_quiet(self):
        self.host()
        marker = self.work / "app-offen"
        marker.touch()
        self.enter(dict(self.plan, until=time.time() - 1))
        with self.assertRaisesRegex(deploy.DeployError, "Drain-Zeitgrenze"):
            self.maintenance.run()
        self.assertEqual(self.calls, [])
        self.assertTrue(self.maintenance.gate.exists())
        marker.unlink()
        self.maintenance.run()
        self.assertEqual(self.phase()["reason"], "drain-vertagt")
        self.assertEqual(self.calls, [("pruefen", OLD_APP)])
        self.assertFalse(self.maintenance.gate.exists())

    def test_restart_after_verification_or_after_reopening_is_idempotent(self):
        self.host()
        self.release.current.return_value = TARGET
        self.enter()
        self.maintenance.record(self.plan, "bestaetigt", result=self.candidate, reason="uebernommen")
        self.maintenance.run()
        self.assertEqual(self.calls, [("pruefen", TARGET)])
        self.assertFalse(self.maintenance.gate.exists())
        self.maintenance.record(self.plan, "bestaetigt", result=self.candidate, reason="uebernommen")
        self.maintenance.run()
        self.assertEqual(self.calls, [("pruefen", TARGET), ("pruefen", TARGET)])
        self.assertEqual(self.phase()["phase"], "offen")

    def test_protected_window_does_not_close_gate(self):
        self.using(patch.object(self.adapter, "fetch", return_value=TARGET))
        self.using(patch.object(deploy.worker, "approved", return_value=True))
        self.using(patch.object(deploy, "quiet_hours", return_value=True))
        preparation = self.using(patch.object(self.maintenance, "prepare"))
        self.maintenance.run()
        preparation.assert_not_called()
        self.assertFalse(self.maintenance.gate.exists())

    def test_worker_start_receipt_survives_log_rotation_for_only_the_bound_instance(self):
        current = self.old["worker"]
        event = {"dienst": "quellenworker", "ereignis": "bereit", "commit": current["commit"],
                 "ort": "hetzner-de", "wartungsprotokoll": "1"}
        output = self.using(patch.object(self.maintenance, "worker_start_output", return_value=json.dumps(event)))
        self.assertTrue(self.maintenance.worker_ready(current))
        output.return_value = ""
        restarted_updater = deploy.MaintenanceRelease(self.release, self.root)
        with patch.object(restarted_updater, "worker_start_output", return_value="") as rotated:
            self.assertTrue(restarted_updater.worker_ready(current))
            rotated.assert_not_called()
            for key, changed in (("id", "2" * 64), ("started", "2026-12-29T15:05:00Z"),
                                 ("commit", TARGET), ("image", NEW_IMAGE)):
                with self.subTest(key=key):
                    self.assertFalse(restarted_updater.worker_ready(dict(current, **{key: changed})))

    def test_worker_start_receipt_cannot_be_saved_after_the_same_container_restarts(self):
        current = self.old["worker"]
        event = {"dienst": "quellenworker", "ereignis": "bereit", "commit": current["commit"],
                 "ort": "hetzner-de", "wartungsprotokoll": "1"}
        deploy.worker.container.side_effect = [current, dict(current, started="2026-12-29T15:05:00Z")]
        self.using(patch.object(self.maintenance, "worker_start_output", return_value=json.dumps(event)))
        self.assertFalse(self.maintenance.worker_ready(current))
        self.assertIsNone(self.adapter.read("wartung-worker-bereit"))

    def test_worker_first_read_retains_start_receipt_with_161_following_lines(self):
        current = self.old["worker"]
        event = {"dienst": "quellenworker", "ereignis": "bereit", "commit": current["commit"],
                 "ort": "hetzner-de", "wartungsprotokoll": "1"}
        lines = [json.dumps(event)] + ["regulaere Ausgabe"] * 161

        def docker_logs(*args, timeout):
            self.assertEqual(args[:2], ("docker", "logs"))
            self.assertEqual(args[-1], current["id"])
            self.assertEqual(args[args.index("--since") + 1], current["started"])
            self.assertEqual(args[args.index("--until") + 1], "2026-12-29T15:01:40+00:00")
            selected = lines[-int(args[args.index("--tail") + 1]):] if "--tail" in args else lines
            return SimpleNamespace(stdout="\n".join(selected), stderr="")

        self.worker_logs.return_value = DEFAULT
        self.using(patch.object(deploy.worker, "command", side_effect=docker_logs))
        self.assertTrue(self.maintenance.worker_ready(current))

    def test_timer_records_new_worker_start_before_return_for_unchanged_target(self):
        current = self.old["worker"]
        restarted = dict(current, started="2026-12-29T15:05:00Z")
        event = {"dienst": "quellenworker", "ereignis": "bereit", "commit": current["commit"],
                 "ort": "hetzner-de", "wartungsprotokoll": "1"}
        output = self.using(patch.object(self.maintenance, "worker_start_output", return_value=json.dumps(event)))
        self.assertTrue(self.maintenance.worker_ready(current))
        self.adapter.proof = self.base / "worker-aktiv.json"
        self.using(patch.object(deploy.time, "time_ns", return_value=1819200001000000000))
        self.using(patch.object(self.adapter, "fetch", return_value=TARGET))
        preparation = self.using(patch.object(self.maintenance, "prepare"))
        self.maintenance.record(self.plan, "offen", reason="uebernommen")
        deploy.worker.container.return_value = restarted
        output.reset_mock()
        self.maintenance.run()
        output.assert_called_once_with(restarted)
        receipt = self.adapter.read("wartung-worker-bereit")
        self.assertEqual({key: receipt[key] for key in ("id", "started", "commit", "image")},
                         {key: restarted[key] for key in ("id", "started", "commit", "image")})
        self.assertEqual(json.loads(self.adapter.proof.read_text())["commit"], restarted["commit"])
        preparation.assert_not_called()
        output.reset_mock(return_value=True)
        self.assertTrue(self.maintenance.worker_ready(restarted))
        output.assert_not_called()

    def test_timer_refreshes_worker_proof_even_when_fetch_fails(self):
        current = self.old["worker"]
        self.adapter.proof = self.base / "worker-aktiv.json"
        self.using(patch.object(deploy.time, "time_ns", return_value=1819200001000000000))
        ready = self.using(patch.object(self.maintenance, "worker_ready", return_value=True))
        observe = self.using(patch.object(self.adapter, "observe", wraps=self.adapter.observe))
        fetch = self.using(patch.object(self.adapter, "fetch", side_effect=deploy.DeployError("GitHub nicht erreichbar")))
        preparation = self.using(patch.object(self.maintenance, "prepare"))
        with self.assertRaisesRegex(deploy.DeployError, "GitHub nicht erreichbar"):
            self.maintenance.run()
        self.assertTrue(self.adapter.proof.is_file(), "Worker-Istbeleg fehlt nach Fetch-Ausfall")
        proof = json.loads(self.adapter.proof.read_text())
        self.assertEqual((proof["commit"], proof["instanz"], proof["beobachtetMs"]),
                         (current["commit"], current["id"][:12], 1819200001000))
        ready.assert_called_once_with(current)
        observe.assert_called_once_with(current)
        fetch.assert_called_once_with()
        preparation.assert_not_called()
        self.assertIsNone(self.phase())
        self.assertFalse(self.maintenance.gate.exists())

        self.maintenance.close()
        with self.assertRaisesRegex(deploy.DeployError, "ungebundene Wartungssperre"):
            self.maintenance.run()
        self.assertTrue(self.maintenance.gate.is_dir())
        fetch.assert_called_once_with()
        ready.assert_called_once_with(current)
        observe.assert_called_once_with(current)
        preparation.assert_not_called()

    def test_timer_recovers_an_interrupted_website_switch_before_updating_again(self):
        self.using(patch.object(deploy, "STATE", self.state))
        self.using(patch.object(deploy, "ENABLED", self.enabled))
        self.using(patch.object(deploy.worker, "MAINTENANCE_ROOT", self.root))
        self.using(patch.object(deploy.worker, "WORKER_PROOF", self.base / "worker-aktiv.json"))
        self.using(patch.object(deploy.worker.Deployment, "fetch", return_value=TARGET))
        self.using(patch.object(deploy, "report"))
        website = deploy.Component("website", self.base / "website", self.base / "sites", deploy.WEBSITE.paths)
        self.using(patch.object(deploy, "WEBSITE", website))
        old_site = website.store / OLD_APP
        old_site.mkdir(parents=True)
        (old_site / "index.html").write_bytes(b"old")
        failed_site = website.store / TARGET
        failed_site.mkdir()
        (failed_site / "index.html").write_bytes(b"candidate")
        website.link.symlink_to(failed_site)
        pending = {"previous": OLD_APP, "target": TARGET}
        self.adapter.record("website-pending", pending)
        self.maintenance.record(self.plan, "offen", reason="uebernommen")
        health = self.using(patch.object(deploy, "public", return_value=lambda path: (503, b"")))
        normal_update = self.using(patch.object(deploy.Release, "run"))
        self.assertEqual(deploy.main(), 1)
        self.assertEqual(website.link.resolve(), old_site)
        self.assertEqual(self.adapter.read("website-pending"), pending)
        normal_update.assert_not_called()
        health.return_value = lambda path: (200, b"old")
        self.assertEqual(deploy.main(), 0)
        self.assertIsNone(self.adapter.read("website-pending"))
        self.assertEqual(self.adapter.read("website-failed"), {"commit": TARGET, "reason": "rollback"})
        normal_update.assert_called_once_with(components=(website,))

    def test_timer_checks_only_website_when_worker_exited_and_keeps_failure(self):
        self.using(patch.object(deploy, "STATE", self.state))
        self.using(patch.object(deploy, "ENABLED", self.enabled))
        self.using(patch.object(deploy.worker, "MAINTENANCE_ROOT", self.root))
        self.using(patch.object(deploy.worker, "WORKER_PROOF", self.base / "worker-aktiv.json"))
        self.using(patch.object(deploy.worker.Deployment, "fetch", return_value=TARGET))
        self.using(patch.object(deploy.worker.Deployment, "main_commit", return_value=TARGET))
        self.using(patch.object(deploy.worker.Deployment, "git", return_value=SimpleNamespace(returncode=0)))
        self.using(patch.object(deploy.worker, "approved", return_value=True))
        self.using(patch.object(deploy.worker, "deployment_window", return_value=True))
        self.using(patch.object(deploy, "quiet_hours", return_value=False))
        self.using(patch.object(deploy, "report"))
        deploy.worker.container.return_value = dict(self.old["worker"], state="exited")
        website = deploy.Component("website", self.base / "website", self.base / "sites", deploy.WEBSITE.paths)
        self.using(patch.object(deploy, "WEBSITE", website))
        old_site = website.store / OLD_APP
        old_site.mkdir(parents=True)
        (old_site / "index.html").write_bytes(b"old")
        website.link.symlink_to(old_site)
        self.using(patch.object(deploy.worker.Deployment, "changed", return_value=True))
        command = self.using(patch.object(deploy, "command", side_effect=AssertionError("unerwarteter Dienstbefehl")))

        def prepare(_release, component, target):
            self.assertEqual(component, website)
            self.assertEqual(target, TARGET)
            site = website.store / target
            site.mkdir()
            (site / "index.html").write_bytes(b"candidate")
            return site

        def lese_website(path):
            self.assertEqual(path, "/")
            with (self.state / "deploy.lock").open("r") as lock:
                with self.assertRaises(BlockingIOError):
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return 200, (website.link / "index.html").read_bytes()

        vorbereitet = self.using(patch.object(deploy.Release, "prepare", autospec=True, side_effect=prepare))
        self.using(patch.object(deploy, "public", return_value=lese_website))
        self.assertEqual(deploy.main(), 1)
        self.assertEqual(vorbereitet.call_count, 1)
        self.assertEqual(website.link.resolve(), website.store / TARGET)
        self.assertIsNone(self.adapter.read("website-pending"))
        self.assertIsNone(self.phase())
        self.assertFalse(self.maintenance.gate.exists())
        command.assert_not_called()

        vorbereitet.reset_mock()
        # Derselbe Website-Diff wäre in den Gegenproben weiterhin zu wechseln.
        website.link.unlink()
        website.link.symlink_to(old_site)
        self.maintenance.close()
        self.assertEqual(deploy.main(), 1)
        self.maintenance.gate.rmdir()

        self.maintenance.record(self.plan, "blockiert")
        self.assertEqual(deploy.main(), 1)
        self.adapter.forget(self.maintenance.JOURNAL)

        self.maintenance.initialized.rmdir()
        self.assertEqual(deploy.main(), 0)
        vorbereitet.assert_not_called()
        self.assertEqual(website.link.resolve(), old_site)

    def test_timer_keeps_failure_with_open_confirmed_journal_when_worker_exited(self):
        self.using(patch.object(deploy, "STATE", self.state))
        self.using(patch.object(deploy, "ENABLED", self.enabled))
        self.using(patch.object(deploy.worker, "MAINTENANCE_ROOT", self.root))
        self.using(patch.object(deploy.worker, "WORKER_PROOF", self.base / "worker-aktiv.json"))
        self.using(patch.object(deploy.worker.Deployment, "fetch", return_value=TARGET))
        self.using(patch.object(deploy.worker.Deployment, "main_commit", return_value=TARGET))
        self.using(patch.object(deploy.worker.Deployment, "git", return_value=SimpleNamespace(returncode=0)))
        self.using(patch.object(deploy.worker, "approved", return_value=True))
        self.using(patch.object(deploy.worker, "deployment_window", return_value=True))
        self.using(patch.object(deploy, "quiet_hours", return_value=False))
        self.using(patch.object(deploy, "report"))
        deploy.worker.container.return_value = dict(self.old["worker"], state="exited")
        website = deploy.Component("website", self.base / "website", self.base / "sites", deploy.WEBSITE.paths)
        self.using(patch.object(deploy, "WEBSITE", website))
        old_site = website.store / OLD_APP
        old_site.mkdir(parents=True)
        (old_site / "index.html").write_bytes(b"old")
        website.link.symlink_to(old_site)
        self.using(patch.object(deploy.worker.Deployment, "changed", return_value=True))
        command = self.using(patch.object(deploy, "command", side_effect=AssertionError("unerwarteter Dienstbefehl")))

        def prepare(_release, component, target):
            self.assertEqual(component, website)
            self.assertEqual(target, TARGET)
            site = website.store / target
            site.mkdir()
            (site / "index.html").write_bytes(b"candidate")
            return site

        self.using(patch.object(deploy.Release, "prepare", autospec=True, side_effect=prepare))
        self.using(patch.object(deploy, "public",
                                return_value=lambda path: (200, (website.link / "index.html").read_bytes())))
        self.maintenance.record(self.plan, "offen", reason="uebernommen")
        self.assertEqual(deploy.main(), 1)
        self.assertEqual(website.link.resolve(), website.store / TARGET)
        self.assertIsNone(self.adapter.read("website-pending"))
        self.assertEqual(self.phase()["phase"], "offen")
        self.assertEqual(self.phase()["reason"], "uebernommen")
        command.assert_not_called()

    def test_timer_refreshes_worker_proof_and_observes_run_for_unchanged_target(self):
        stable_time_ns = 1819200001000000000
        self.adapter.proof = self.base / "worker-aktiv.json"
        self.using(patch.object(deploy.time, "time_ns", return_value=stable_time_ns))
        self.using(patch.object(self.adapter, "fetch", return_value=TARGET))
        entry = {"dienst": "quellenworker", "ereignis": "quellenfenster", "gestartet": True,
                 "quittungGespeichert": True, "laufId": "fixture-1", "status": "success"}
        self.using(patch.object(deploy.worker, "logs",
                               return_value=SimpleNamespace(stdout=json.dumps(entry), stderr="")))
        for reason in ("uebernommen", "rueckkehr-bestaetigt"):
            with self.subTest(reason=reason):
                self.maintenance.record(self.plan, "offen", reason=reason)
                self.adapter.record("awaiting-run", {"commit": OLD_WORKER})
                self.adapter.proof.unlink(missing_ok=True)
                self.maintenance.run()
                proof = json.loads(self.adapter.proof.read_text())
                self.assertEqual(proof["beobachtetMs"], stable_time_ns // 1_000_000)
                self.assertEqual(proof["commit"], OLD_WORKER)
                self.assertIsNone(self.adapter.read("awaiting-run"))

    def test_reopening_a_confirmed_app_switch_keeps_only_live_and_bound_rollback(self):
        store, _, mount_reads, _ = self.reopening_pair()
        with patch.object(self.release, "prune", side_effect=OSError("Fixture: Bereinigung unterbrochen")):
            with self.assertRaises(OSError):
                self.maintenance.run()
        self.assertEqual(self.phase()["phase"], "bestaetigt")
        self.assertFalse(self.maintenance.gate.exists())
        self.maintenance.run()
        self.assertEqual(len(mount_reads), 2)
        self.assertEqual({entry.name for entry in store.iterdir()}, {OLD_APP, TARGET})
        self.assertEqual(deploy.APP.link.resolve(), store / TARGET)
        self.assertEqual(self.phase()["phase"], "offen")

    def test_resuming_after_opening_keeps_the_running_mixed_listener_release(self):
        store, mixed, mount_reads, _ = self.reopening_pair(listener_before=("active", 202, "c" * 32))
        with patch.object(deploy.time, "monotonic", side_effect=[0, 1, 101]):
            with self.assertRaisesRegex(deploy.DeployError, "Startzeitgrenze"):
                self.maintenance.run()
        self.assertEqual(mount_reads, [])
        self.assertEqual(self.phase()["phase"], "bestaetigt")
        self.assertTrue(self.maintenance.gate.is_dir())
        self.assertEqual({entry.name for entry in store.iterdir()}, {OLD_APP, TARGET, mixed})

    def test_resuming_after_opening_keeps_gate_closed_with_a_different_worker_image(self):
        deploy.worker.container.return_value = dict(self.old["worker"], commit=TARGET, image=OLD_IMAGE)
        self.release.current.return_value = TARGET
        prune = self.using(patch.object(self.release, "prune"))
        self.maintenance.record(self.plan, "bestaetigt", result=self.candidate, reason="uebernommen")
        with self.assertRaisesRegex(deploy.DeployError, "Versionen.*nicht eindeutig"):
            self.maintenance.run()
        prune.assert_not_called()
        self.assertEqual(self.phase()["phase"], "bestaetigt")
        self.assertTrue(self.maintenance.gate.is_dir())

    def reopening_pair(self, listener_before=None, listener_after=None, worker_start_after=None):
        store = self.base / "releases"
        app = deploy.Component("app", self.base / "app", store, deploy.APP.paths)
        self.using(patch.object(deploy, "APP", app))
        mixed = "f" * 40
        for commit in (OLD_APP, TARGET, mixed):
            release = store / commit
            (release / "lib/helmut").mkdir(parents=True)
            (release / "lib/helmut/release-wartung.js").touch()
            (release / "release.env").write_text(deploy.release_env(commit))
        app.link.symlink_to(store / TARGET)
        self.release.current.side_effect = lambda component: deploy.Release.current(self.release, component)
        self.maintenance.snapshot.side_effect = lambda: deploy.MaintenanceRelease.snapshot(self.maintenance)
        current = dict(self.old["worker"], commit=TARGET, image=NEW_IMAGE, restarts=0)
        deploy.worker.container.return_value = current
        event = {"dienst": "quellenworker", "ereignis": "bereit", "commit": TARGET,
                 "ort": "hetzner-de", "wartungsprotokoll": "1"}
        self.using(patch.object(self.maintenance, "worker_start_output", return_value=json.dumps(event)))
        app_name, listener_name = deploy.APP_SERVICES
        units = {app_name: ("active", 101, "a" * 32), listener_name: ("active", 201, "b" * 32)}
        if listener_before:
            units[listener_name] = listener_before
        cwd = {"/proc/101/cwd": store / TARGET, "/proc/201/cwd": store / TARGET,
               "/proc/202/cwd": store / mixed}
        original_readlink = os.readlink

        def readlink(path, *args, **kwargs):
            if str(path) in cwd:
                return str(cwd[str(path)])
            return original_readlink(path, *args, **kwargs)

        self.using(patch.object(deploy.os, "readlink", side_effect=readlink))
        self.using(patch.object(Path, "read_bytes", return_value=f"HELMUT_RELEASE_WARTUNG={self.root}".encode()))
        mount_reads = []

        def command(*args, **kwargs):
            if args[:2] == ("systemctl", "show"):
                state, pid, invocation = units[args[2]]
                return SimpleNamespace(stdout=f"ActiveState={state}\nMainPID={pid}\nInvocationID={invocation}\n"
                                             "NRestarts=0\nResult=success\nControlGroup=/fixture\n"
                                             "ExecMainCode=0\nExecMainStatus=0\n")
            self.assertEqual(args, ("docker", "inspect", "--format", "{{json .Mounts}}", current["id"]))
            self.assertTrue(self.maintenance.gate.is_dir())
            mount_reads.append(args)
            if listener_after:
                units[listener_name] = listener_after
            if worker_start_after:
                deploy.worker.container.return_value = dict(current, started=worker_start_after)
            return SimpleNamespace(stdout=json.dumps([{"Source": str(self.root), "Destination": str(self.root),
                                                       "Type": "bind", "RW": True}]))

        self.using(patch.object(deploy, "command", side_effect=command))
        self.using(patch.object(deploy, "env_port", return_value=12345))
        self.using(patch.object(deploy, "shell_ok", return_value=True))
        self.using(patch.object(self.maintenance, "listener_healthy", return_value=True))
        public = self.using(patch.object(deploy, "public", return_value=None))
        self.using(patch.object(deploy, "SETTLE_SECONDS", 0))
        self.using(patch.object(deploy.time, "sleep"))
        self.maintenance.record(self.plan, "bestaetigt", result=self.candidate, reason="uebernommen")
        return store, mixed, mount_reads, public

    def assert_interrupted_reopening_holds_pair(self, **drift):
        store, mixed, mount_reads, _ = self.reopening_pair(**drift)
        original = self.phase()
        with self.assertRaises(deploy.DeployError):
            self.maintenance.run()
        self.assertEqual(len(mount_reads), 1)
        self.assertEqual(self.phase(), original)
        self.assertTrue(self.maintenance.gate.is_dir())
        self.assertEqual({entry.name for entry in store.iterdir()}, {OLD_APP, TARGET, mixed})

    def test_listener_moves_to_foreign_release_during_mount_read_on_reopening(self):
        self.assert_interrupted_reopening_holds_pair(listener_after=("active", 202, "c" * 32))

    def test_listener_fails_during_mount_read_on_reopening(self):
        self.assert_interrupted_reopening_holds_pair(listener_after=("failed", 0, "b" * 32))

    def test_listener_reuses_pid_with_new_invocation_during_mount_read_on_reopening(self):
        self.assert_interrupted_reopening_holds_pair(listener_after=("active", 201, "c" * 32))

    def test_worker_restarts_during_mount_read_on_reopening(self):
        self.assert_interrupted_reopening_holds_pair(worker_start_after="2026-12-29T15:05:00Z")

    def test_stable_reopening_reuses_full_pair_check_before_pruning(self):
        store, _, mount_reads, public = self.reopening_pair()
        self.maintenance.run()
        self.assertEqual(len(mount_reads), 1)
        public.assert_called_once_with(deploy.APP_HOST, timeout=3)
        self.assertFalse(self.maintenance.gate.exists())
        self.assertEqual(self.phase()["phase"], "offen")
        self.assertEqual({entry.name for entry in store.iterdir()}, {OLD_APP, TARGET})

    def test_confirmed_reopening_waits_for_persisted_work_before_pruning(self):
        store, mixed, mount_reads, _ = self.reopening_pair()
        original = self.phase()
        self.assertFalse(self.maintenance.gate.exists())
        marker = self.work / "briefing-http-201-fixture"
        marker.touch()
        inode = marker.stat().st_ino
        with self.assertRaisesRegex(deploy.DeployError, "Arbeitsruhe"):
            self.maintenance.run()
        self.assertEqual(len(mount_reads), 1)
        self.assertTrue(self.maintenance.gate.is_dir())
        self.assertEqual(self.phase(), original)
        self.assertEqual(marker.stat().st_ino, inode)
        self.assertEqual({entry.name for entry in store.iterdir()}, {OLD_APP, TARGET, mixed})

        # Der zugelassene Vorgang entfernt seinen Marker nach dem Abschluss.
        marker.unlink()
        self.maintenance.run()
        self.assertEqual(len(mount_reads), 2)
        self.assertFalse(self.maintenance.gate.exists())
        self.assertEqual(self.phase()["phase"], "offen")
        self.assertEqual({entry.name for entry in store.iterdir()}, {OLD_APP, TARGET})

    def test_confirmed_reopening_stops_on_unclear_work_state_after_pair_check(self):
        store, mixed, mount_reads, public = self.reopening_pair()
        original = self.phase()
        unknown = self.root / "arbeit" / "unbekannte-uid"
        public.side_effect = lambda *args, **kwargs: unknown.mkdir()
        with self.assertRaisesRegex(deploy.DeployError, "Ungültiges Wartungs-Arbeitsverzeichnis"):
            self.maintenance.run()
        self.assertEqual(len(mount_reads), 1)
        self.assertTrue(self.maintenance.gate.is_dir())
        self.assertEqual(self.phase(), original)
        self.assertTrue(unknown.is_dir())
        self.assertEqual({entry.name for entry in store.iterdir()}, {OLD_APP, TARGET, mixed})

    def test_deferred_drain_guards_work_accepted_before_reopening(self):
        marker = self.work / "app-http-101-fixture"
        self.host(lambda binding: marker.touch())
        self.enter()
        with self.assertRaisesRegex(deploy.DeployError, "Arbeitsruhe"):
            self.maintenance.run()
        self.assertTrue(self.maintenance.gate.is_dir())
        self.assertEqual(self.phase()["phase"], "bestaetigt")
        self.assertEqual(self.phase()["reason"], "drain-vertagt")
        self.assertTrue(marker.is_file())
        self.release.prune.assert_not_called()

    def test_legacy_instances_cannot_be_switched_by_enabling_updater(self):
        self.using(patch.object(self.adapter, "fetch", return_value=TARGET))
        self.using(patch.object(deploy.worker, "approved", return_value=True))
        self.using(patch.object(deploy, "quiet_hours", return_value=False))
        self.maintenance.snapshot.side_effect = deploy.DeployError("Altpaar ohne Wartungsprotokoll")
        with self.assertRaisesRegex(deploy.DeployError, "ohne Wartungsprotokoll"):
            self.maintenance.run()
        self.assertFalse(self.maintenance.gate.exists())

    def test_the_real_verifier_counts_only_a_bound_terminal_candidate_as_start_failure(self):
        self.release.current.return_value = TARGET
        deploy.worker.container.return_value = dict(self.candidate["worker"], state="running", restarts=0)
        self.using(patch.object(self.maintenance, "app_unit_state",
                               side_effect=[{"ActiveState": "failed"}, {"ActiveState": "active"}]))
        with self.assertRaises(deploy.StartFailed):
            self.maintenance.check_pair(self.candidate, time.monotonic() + 1, changed=("app",))
        self.maintenance.app_unit_state.reset_mock()
        deploy.worker.container.return_value["image"] = OLD_IMAGE
        with self.assertRaisesRegex(deploy.DeployError, "nicht eindeutig") as failure:
            self.maintenance.check_pair(self.candidate, time.monotonic() + 1, changed=("app",))
        self.assertNotIsInstance(failure.exception, deploy.StartFailed)
        self.maintenance.app_unit_state.assert_not_called()

    def restart_candidate(self, steps, healthy_at=None, drift=None, stopped_restart_count="0"):
        self.release.current.return_value = TARGET
        deploy.worker.container.return_value = dict(self.candidate["worker"], state="running", restarts=0)
        self.enter()
        clock = [0]
        self.using(patch.object(deploy.time, "monotonic", side_effect=lambda: clock[0]))
        self.using(patch.object(deploy.time, "sleep", side_effect=lambda delay: clock.__setitem__(0, clock[0] + delay)))
        self.using(patch.object(deploy, "SETTLE_SECONDS", 1))
        self.using(patch.object(deploy, "shell_ok", return_value=True))
        def live_unit(name, *, invocation=False):
            state = self.maintenance.app_unit_state(name)
            current = {"state": state["ActiveState"], "pid": int(state["MainPID"]),
                       "restarts": int(state["NRestarts"])}
            if invocation:
                current["invocation"] = state["InvocationID"]
            return current
        self.using(patch.object(deploy, "unit", side_effect=live_unit))
        self.using(patch.object(self.maintenance, "snapshot", side_effect=lambda: {
            "app": TARGET, "units": [live_unit(name, invocation=True) for name in deploy.APP_SERVICES],
            "worker": deploy.worker.container.return_value,
        }))
        self.using(patch.object(self.maintenance, "worker_ready", return_value=True))
        self.using(patch.object(self.maintenance, "app_healthy", side_effect=lambda commit:
                               healthy_at is not None and clock[0] >= healthy_at))
        self.using(patch.object(deploy.os, "readlink", return_value=str(deploy.APP.store / TARGET)))
        previous = {name: {"ActiveState": "inactive", "MainPID": "0", "Job": "",
                           "WorkingDirectory": str(deploy.APP.link), "InvocationID": "a" * 32,
                           "NRestarts": stopped_restart_count if name == deploy.APP_SERVICES[0] else "0"}
                    for name in deploy.APP_SERVICES}

        def read(name):
            index = min(int(clock[0]), len(steps) - 1)
            count, substate = steps[index] if name == deploy.APP_SERVICES[0] else (0, "running")
            invocation = format(count + 1, "032x")
            start = str((count + 1) * 1000000)
            failed = substate == "auto-restart"
            state = {"NRestarts": str(count), "InvocationID": invocation,
                     "ExecMainStartTimestampMonotonic": start,
                     "ExecMainExitTimestampMonotonic": str(int(start) + 10) if failed else "0",
                     "ActiveState": "activating" if failed else "active", "SubState": substate,
                     "MainPID": "0" if failed else str(100 + count), "ExecMainCode": "1" if failed else "0",
                     "ExecMainStatus": "41" if failed else "0", "Result": "exit-code" if failed else "success",
                     "Job": "", "WorkingDirectory": str(deploy.APP.link)}
            if drift:
                drift(clock[0], name, state)
            return state

        self.using(patch.object(self.maintenance, "app_unit_state", side_effect=read))
        return 500000, previous, {}

    def test_repeated_candidate_exits_during_auto_restart_trigger_the_existing_rollback(self):
        started = self.restart_candidate([(0, "auto-restart"), (1, "running"), (1, "auto-restart")])
        with self.assertRaises(deploy.StartFailed) as failure:
            self.maintenance.check_pair(self.candidate, 4, changed=("app",), app_started=started)
        self.assertEqual(failure.exception.worker_instance["image"], NEW_IMAGE)
        self.assertTrue(self.maintenance.gate.is_dir())

    def test_followup_candidate_retries_are_counted_from_the_stopped_unit(self):
        started = self.restart_candidate([(32, "auto-restart"), (33, "running"), (33, "auto-restart")],
                                         stopped_restart_count="32")
        with self.assertRaises(deploy.StartFailed) as failure:
            self.maintenance.check_pair(self.candidate, 4, changed=("app",), app_started=started)
        self.assertEqual(failure.exception.worker_instance["image"], NEW_IMAGE)
        self.assertTrue(self.maintenance.gate.is_dir())

    def test_a_fresh_invocation_can_report_a_reset_counter(self):
        started = self.restart_candidate([(0, "auto-restart"), (1, "running"), (1, "auto-restart")],
                                         stopped_restart_count="32")
        with self.assertRaises(deploy.StartFailed):
            self.maintenance.check_pair(self.candidate, 4, changed=("app",), app_started=started)

    def test_a_counter_ahead_of_the_stopped_unit_does_not_prove_a_new_start(self):
        started = self.restart_candidate([(33, "auto-restart"), (34, "running"), (34, "auto-restart")],
                                         stopped_restart_count="32")
        with self.assertRaisesRegex(deploy.DeployError, "Startzeitgrenze") as failure:
            self.maintenance.check_pair(self.candidate, 4, changed=("app",), app_started=started)
        self.assertNotIsInstance(failure.exception, deploy.StartFailed)

    def test_a_missing_stopped_counter_does_not_prove_a_new_start(self):
        started = self.restart_candidate([(0, "auto-restart"), (1, "running"), (1, "auto-restart")],
                                         stopped_restart_count="")
        with self.assertRaisesRegex(deploy.DeployError, "Startzeitgrenze") as failure:
            self.maintenance.check_pair(self.candidate, 4, changed=("app",), app_started=started)
        self.assertNotIsInstance(failure.exception, deploy.StartFailed)

    def test_first_pid_snapshot_does_not_read_the_child_working_directory(self):
        started = self.restart_candidate([(0, "running"), (0, "auto-restart"), (1, "auto-restart")])
        readlink = deploy.os.readlink
        def child_directory(path):
            if time.monotonic() == 0:
                return "/"
            return str(deploy.APP.store / TARGET)
        readlink.side_effect = child_directory
        with self.assertRaises(deploy.StartFailed):
            self.maintenance.check_pair(self.candidate, 4, changed=("app",), app_started=started)

    def test_one_candidate_restart_can_still_pass_the_stability_check(self):
        started = self.restart_candidate([(0, "auto-restart"), (1, "running")], healthy_at=1)
        self.assertEqual(self.maintenance.check_pair(self.candidate, 4, changed=("app",), app_started=started),
                         deploy.worker.container.return_value)

    def test_one_failed_invocation_never_counts_as_repeated_start_failure(self):
        started = self.restart_candidate([(0, "auto-restart")])
        with self.assertRaisesRegex(deploy.DeployError, "Startzeitgrenze") as failure:
            self.maintenance.check_pair(self.candidate, 4, changed=("app",), app_started=started)
        self.assertNotIsInstance(failure.exception, deploy.StartFailed)

    def test_plain_timeout_or_old_systemd_exit_is_not_a_candidate_failure(self):
        def old_exit(timepoint, name, state):
            if name == deploy.APP_SERVICES[0]:
                state["ExecMainStartTimestampMonotonic"] = "42"
        started = self.restart_candidate([(0, "running"), (1, "auto-restart"), (2, "auto-restart")], drift=old_exit)
        with self.assertRaisesRegex(deploy.DeployError, "Startzeitgrenze") as failure:
            self.maintenance.check_pair(self.candidate, 4, changed=("app",), app_started=started)
        self.assertNotIsInstance(failure.exception, deploy.StartFailed)

    def test_retry_evidence_from_another_generation_cannot_trigger_rollback(self):
        def drift(timepoint, name, state):
            if timepoint >= 2 and name == deploy.APP_SERVICES[0]:
                state["InvocationID"] = "e" * 32
        started = self.restart_candidate([(0, "auto-restart"), (1, "running"), (1, "auto-restart")], drift=drift)
        with self.assertRaisesRegex(deploy.DeployError, "Startzeitgrenze") as failure:
            self.maintenance.check_pair(self.candidate, 4, changed=("app",), app_started=started)
        self.assertNotIsInstance(failure.exception, deploy.StartFailed)

    def test_bootstrap_cli_holds_gate_until_bound_pair_is_verified_and_resumes(self):
        self.legacy_bootstrap_host()
        arm = ("--wartung-erststart-sperren", TARGET)
        confirm = ("--wartung-erststart-bestaetigen", TARGET)
        with (self.state / "deploy.lock").open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.assertEqual(deploy.main(arm), 1)
        self.assertFalse(self.maintenance.gate.exists())
        with patch.object(deploy.MaintenanceRelease, "close", side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                deploy.main(arm)
        self.assertEqual(self.phase()["phase"], "erststart")
        self.assertFalse(self.maintenance.gate.exists())
        self.using(patch.object(deploy.MaintenanceRelease, "allowed_window", return_value=True))
        check = self.using(patch.object(deploy.MaintenanceRelease, "check_pair"))
        check.side_effect = deploy.DeployError("Ersatzpaar nicht bestätigt")
        self.assertEqual(deploy.main(arm), 0)
        self.assertTrue(self.maintenance.gate.exists())
        self.assertEqual(self.phase()["phase"], "erststart")
        self.assertEqual(deploy.main(("--wartung-erststart-bestaetigen", OLD_APP)), 1)
        check.assert_not_called()
        self.assertEqual(deploy.main(confirm), 1)
        self.assertTrue(self.maintenance.gate.exists())
        self.assertFalse((self.root / "erststart-bestaetigt").exists())
        self.assertEqual(deploy.main(arm), 0)
        check.side_effect = None
        with patch.object(deploy.MaintenanceRelease, "release_confirmed", side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                deploy.main(confirm)
        self.assertEqual(self.phase()["phase"], "bestaetigt")
        self.assertTrue(self.maintenance.gate.exists())
        self.assertFalse((self.root / "erststart-bestaetigt").exists())
        self.assertEqual(deploy.main(confirm), 0)
        self.assertTrue((self.root / "erststart-bestaetigt").is_dir())
        self.assertFalse(self.maintenance.gate.exists())
        self.assertEqual(self.phase()["reason"], "erststart-bestaetigt")

    def legacy_bootstrap_host(self):
        (self.root / "erststart-bestaetigt").rmdir()
        self.enabled.unlink()
        self.using(patch.object(deploy, "STATE", self.state))
        self.using(patch.object(deploy.worker, "MAINTENANCE_ROOT", self.root))
        self.using(patch.object(deploy, "SETTLE_SECONDS", 0))
        self.using(patch.object(deploy.time, "sleep"))
        self.using(patch.object(deploy, "env_port", return_value=12345))
        self.using(patch.object(deploy, "shell_ok", return_value=True))
        self.using(patch.object(deploy, "listener_ok", return_value=True))
        self.using(patch.object(deploy, "public", return_value=None))
        self.using(patch.object(deploy.worker, "logs", side_effect=lambda container, **options:
            SimpleNamespace(stdout=(
                '{"dienst":"quellenworker","ereignis":"bereit","ort":"hetzner-de","commit":"'
                + deploy.worker.container.return_value["commit"] + '"}'), stderr="")))
        folder = self.base / "app-releases"
        folder.mkdir()
        link = self.base / "app"
        next_target = "f" * 40
        for revision in (OLD_APP, TARGET, next_target):
            tree = folder / revision
            tree.mkdir()
            (tree / "release.env").write_text(deploy.release_env(revision))
            if revision != OLD_APP:
                (tree / "lib/helmut").mkdir(parents=True)
                (tree / "lib/helmut/release-wartung.js").touch()
        self.using(patch.object(deploy, "APP", deploy.Component("app", link, folder, deploy.APP.paths)))
        deploy.point(link, folder / OLD_APP)
        invocation = {name: {"pid": 21 + i, "id": str(i + 1) * 32, "commit": OLD_APP}
                      for i, name in enumerate(deploy.APP_SERVICES)}

        def systemctl(*args, **kwargs):
            self.assertEqual(args[:2], ("systemctl", "show"))
            if args[2] == deploy.PROBE:
                return SimpleNamespace(stdout="ActiveState=inactive\nMainPID=0\nNRestarts=0\n")
            entry = invocation[args[2]]
            return SimpleNamespace(stdout=f"ActiveState=active\nMainPID={entry['pid']}\n"
                                         f"NRestarts=0\nInvocationID={entry['id']}\n"
                                         f"ControlGroup=/system.slice/{args[2]}\nResult=success\n"
                                         "ExecMainCode=0\nExecMainStatus=0\nJob=0\n")
        self.using(patch.object(deploy, "command", side_effect=systemctl))
        original_readlink = os.readlink

        def readlink(path, *args, **kwargs):
            if str(path).startswith("/proc/"):
                for entry in invocation.values():
                    if path == f"/proc/{entry['pid']}/cwd":
                        return str(folder / entry["commit"])
                raise FileNotFoundError(path)
            return original_readlink(path, *args, **kwargs)
        self.using(patch.object(deploy.os, "readlink", side_effect=readlink))
        original_read_bytes = Path.read_bytes

        def read_bytes(path):
            if any(str(path) == f"/proc/{entry['pid']}/environ" for entry in invocation.values()):
                return f"HELMUT_RELEASE_WARTUNG={self.root}".encode()
            return original_read_bytes(path)

        self.using(patch.object(Path, "read_bytes", read_bytes))
        self.adapter.record(self.maintenance.PREPARED, {
            "binding": {"target": TARGET, "app": OLD_APP, "worker": OLD_IMAGE, "worker_commit": OLD_WORKER},
            "candidate": self.candidate})
        fetch = self.using(patch.object(deploy.worker.Deployment, "fetch", return_value=next_target))
        self.using(patch.object(deploy.worker, "approved", return_value=True))
        self.using(patch.object(deploy, "quiet_hours", return_value=False))
        return link, invocation, fetch, next_target

    def test_failed_bootstrap_cli_can_abort_and_prepare_a_successor(self):
        link, invocation, fetch, next_target = self.legacy_bootstrap_host()
        arm = ("--wartung-erststart-sperren", TARGET)
        confirm = ("--wartung-erststart-bestaetigen", TARGET)
        abort = ("--wartung-erststart-abbrechen", TARGET, "--ruhebeleg", "lokal/rueckweg-1")
        self.assertEqual(deploy.main(arm), 0)
        deploy.point(link, link.parent / "app-releases" / TARGET)
        for entry in invocation.values():
            entry.update(pid=entry["pid"] + 30, id="a" + entry["id"][1:], commit=TARGET)
        deploy.worker.container.return_value = dict(self.old["worker"], id="5" * 64, image=NEW_IMAGE,
                                                    commit=TARGET, state="exited")
        with patch.object(deploy.time, "monotonic", side_effect=[0, 1, 101]):
            self.assertEqual(deploy.main(confirm), 1)

        # Der gescheiterte Kandidat wurde über die alten Dienstwege zurückgebaut.
        deploy.point(link, link.parent / "app-releases" / OLD_APP)
        for entry in invocation.values():
            entry.update(pid=entry["pid"] + 20, id="b" + entry["id"][1:], commit=OLD_APP)
        deploy.worker.container.return_value = dict(self.old["worker"], id="2" * 64,
                                                    started="2026-12-29T15:05:00Z")
        self.assertEqual(deploy.main(confirm), 1)
        self.assertEqual(deploy.main(("--wartung-vorbereiten",)), 1)
        self.assertEqual(deploy.main(("--wartung-erststart-sperren", next_target)), 1)
        self.assertEqual(deploy.main(), 1)
        fetch.assert_not_called()
        self.assertEqual(deploy.main(abort), 0)
        self.assertEqual(self.phase()["previous"]["units"][0]["pid"], 21)
        self.assertEqual(self.phase()["restored"]["worker"]["id"], "2" * 64)
        self.assertEqual(self.phase()["reason"], "erststart-abgebrochen")
        self.assertEqual(self.phase()["quiet_reference"], "lokal/rueckweg-1")
        self.assertNotIn("result", self.phase())
        self.assertFalse(self.maintenance.gate.exists())
        self.assertFalse(self.maintenance.initialized.exists())
        self.assertEqual(deploy.main(abort), 0)
        self.assertEqual(deploy.main(confirm), 1)
        self.assertEqual(deploy.main(arm), 1)
        self.assertEqual(deploy.main(), 0)
        fetch.assert_not_called()

        self.using(patch.object(deploy.worker.Deployment, "git", return_value=SimpleNamespace(returncode=0)))
        self.using(patch.object(deploy.worker.Deployment, "changed", return_value=False))
        self.using(patch.object(deploy.Release, "prepare", return_value=link.parent / "app-releases" / next_target))
        probe = self.using(patch.object(deploy.Release, "probe"))
        self.using(patch.object(deploy.MaintenanceRelease, "prepare_worker", return_value={
            "commit": next_target, "image": NEW_IMAGE, "tag": "candidate"}))
        self.assertEqual(deploy.main(("--wartung-vorbereiten",)), 0)
        fetch.assert_called_once()
        probe.assert_called_once()
        self.assertEqual(deploy.main(("--wartung-erststart-sperren", next_target)), 0)
        self.assertEqual(self.phase()["target"], next_target)
        self.assertEqual(self.phase()["previous"]["worker"]["id"], "2" * 64)
        self.assertTrue(self.maintenance.gate.exists())
        deploy.point(link, link.parent / "app-releases" / next_target)
        for entry in invocation.values():
            entry.update(pid=entry["pid"] + 30, id="c" + entry["id"][1:], commit=next_target)
        deploy.worker.container.return_value = dict(self.old["worker"], id="4" * 64, image=NEW_IMAGE, commit=next_target)
        self.using(patch.object(deploy.MaintenanceRelease, "worker_ready", return_value=True))
        app_protocol = self.using(patch.object(deploy.MaintenanceRelease, "app_protocol", autospec=True,
                                               side_effect=deploy.MaintenanceRelease.app_protocol))
        worker_protocol = self.using(patch.object(deploy.MaintenanceRelease, "worker_protocol"))
        complete = ("--wartung-erststart-bestaetigen", next_target)
        self.assertEqual(deploy.main(complete), 0)
        self.assertEqual([call.args[1] for call in app_protocol.call_args_list], [next_target, next_target])
        worker_protocol.assert_called_once_with(deploy.worker.container.return_value)
        self.assertTrue(self.maintenance.initialized.is_dir())

    def test_bootstrap_abort_rejects_mixed_pairs_and_missing_quiet_evidence(self):
        _, invocation, fetch, _ = self.legacy_bootstrap_host()
        arm = ("--wartung-erststart-sperren", TARGET)
        abort = ("--wartung-erststart-abbrechen", TARGET, "--ruhebeleg", "lokal/rueckweg-2")
        deploy.worker.container.return_value = dict(self.old["worker"], commit="9" * 40)
        self.assertEqual(deploy.main(arm), 1)
        self.assertIsNone(self.phase())
        self.assertFalse(self.maintenance.gate.exists())
        deploy.worker.container.return_value = self.old["worker"]
        self.assertEqual(deploy.main(arm), 0)
        self.assertNotEqual(deploy.main(("--wartung-erststart-abbrechen", TARGET)), 0)
        marker = self.work / "offener-kandidatenauftrag"
        marker.touch()
        self.assertEqual(deploy.main(abort), 1)
        marker.unlink()
        deploy.worker.container.return_value = dict(self.old["worker"], image=NEW_IMAGE)
        self.assertEqual(deploy.main(abort), 1)
        deploy.worker.container.return_value = self.old["worker"]
        listener = invocation[deploy.APP_SERVICES[1]]
        listener["commit"] = TARGET
        self.assertEqual(deploy.main(abort), 1)
        listener["commit"] = OLD_APP
        plan = self.phase()
        self.adapter.record(self.maintenance.JOURNAL, {key: value for key, value in plan.items() if key != "previous"})
        self.assertEqual(deploy.main(abort), 1)
        self.adapter.record(self.maintenance.JOURNAL, plan)
        with patch.object(deploy, "briefing_busy", return_value="Ausgabe offen"):
            self.assertEqual(deploy.main(abort), 1)
        fetch.assert_not_called()
        self.assertEqual(self.phase()["phase"], "erststart")
        self.assertTrue(self.maintenance.gate.exists())
        self.assertFalse(self.maintenance.initialized.exists())
        self.assertEqual(deploy.main(abort), 0)

    def test_bootstrap_abort_rechecks_restoration_after_interruption(self):
        _, _, fetch, next_target = self.legacy_bootstrap_host()
        abort = ("--wartung-erststart-abbrechen", TARGET, "--ruhebeleg", "lokal/rueckweg-3")
        self.assertEqual(deploy.main(("--wartung-erststart-sperren", TARGET)), 0)
        with (self.state / "deploy.lock").open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.assertEqual(deploy.main(abort), 1)
        self.assertEqual(self.phase()["phase"], "erststart")
        with patch.object(deploy.MaintenanceRelease, "open", side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                deploy.main(abort)
        self.assertTrue(self.maintenance.gate.exists())
        self.assertEqual(self.phase()["phase"], "erststart-abbruch-bestaetigt")
        self.assertEqual(deploy.main(("--wartung-erststart-sperren", next_target)), 1)
        self.assertEqual(deploy.main(("--wartung-vorbereiten",)), 1)
        self.assertEqual(deploy.main(abort[:-1] + ("lokal/anderer-nachweis",)), 1)
        deploy.worker.container.return_value = dict(self.old["worker"], id="3" * 64)
        self.assertEqual(deploy.main(abort), 1)
        self.assertTrue(self.maintenance.gate.exists())
        deploy.worker.container.return_value = self.old["worker"]
        open_gate = deploy.MaintenanceRelease.open

        def completed_gate_step(updater):
            open_gate(updater)
            raise KeyboardInterrupt
        with patch.object(deploy.MaintenanceRelease, "open", completed_gate_step):
            with self.assertRaises(KeyboardInterrupt):
                deploy.main(abort)
        self.assertFalse(self.maintenance.gate.exists())
        self.assertEqual(self.phase()["phase"], "erststart-abbruch-bestaetigt")
        self.assertFalse(self.maintenance.initialized.exists())
        deploy.worker.container.return_value = dict(self.old["worker"], id="3" * 64)
        self.assertEqual(deploy.main(abort), 1)
        self.assertTrue(self.maintenance.gate.exists())
        deploy.worker.container.return_value = self.old["worker"]
        self.assertEqual(deploy.main(abort), 0)
        self.assertEqual(self.phase()["reason"], "erststart-abgebrochen")
        fetch.assert_not_called()

    def test_bootstrap_cli_restart_matrix(self):
        link, invocation, fetch, _ = self.legacy_bootstrap_host()
        self.using(patch.object(deploy.MaintenanceRelease, "worker_ready", return_value=True))
        self.using(patch.object(deploy.MaintenanceRelease, "worker_protocol"))
        arm = ("--wartung-erststart-sperren", TARGET)
        confirm = ("--wartung-erststart-bestaetigen", TARGET)
        prepare = ("--wartung-vorbereiten",)
        abort = ("--wartung-erststart-abbrechen", TARGET, "--ruhebeleg", "lokal/alt")
        open_gate = deploy.MaintenanceRelease.open

        def open_before_interrupt(updater):
            open_gate(updater)
            raise KeyboardInterrupt

        def start_pair(app, image, commit, generation):
            deploy.point(link, link.parent / "app-releases" / app)
            for entry in invocation.values():
                entry.update(pid=entry["pid"] + 20, id=generation + entry["id"][1:], commit=app)
            deploy.worker.container.return_value = dict(
                self.old["worker"], id=generation * 64, image=image, commit=commit,
                started=f"2026-12-29T15:0{generation}:00Z")

        cases = (
            ("Abbruch vor Toröffnung", abort, "open", False, "erststart-abbruch-bestaetigt", True, False),
            ("Abbruch nach Toröffnung", abort, "open", True, "erststart-abbruch-bestaetigt", False, False),
            ("Bestätigt vor Erstfreigabe", confirm, "release_confirmed", False, "bestaetigt", True, False),
            ("Erstfreigabe vor Toröffnung", confirm, "open", False, "bestaetigt", True, True),
            ("Erstfreigabe nach Toröffnung", confirm, "open", True, "bestaetigt", False, True),
            ("Erstfreigabe abgeschlossen", confirm, None, False, "offen", False, True),
        )
        for name, initial, interrupt, opens, phase, closed, initialized in cases:
            with self.subTest(name=name):
                fresh = abort[:-1] + ("lokal/frisch",)
                self.adapter.forget(self.maintenance.JOURNAL)
                if self.maintenance.gate.exists():
                    self.maintenance.open()
                if self.maintenance.initialized.exists():
                    self.maintenance.initialized.rmdir()
                start_pair(OLD_APP, OLD_IMAGE, OLD_WORKER, "1")
                fetch.reset_mock()
                self.assertEqual(deploy.main(arm), 0)
                if initial == confirm:
                    start_pair(TARGET, NEW_IMAGE, TARGET, "2")
                if interrupt:
                    failure = open_before_interrupt if opens else KeyboardInterrupt
                    with patch.object(deploy.MaintenanceRelease, interrupt, autospec=True, side_effect=failure):
                        with self.assertRaises(KeyboardInterrupt):
                            deploy.main(initial)
                else:
                    self.assertEqual(deploy.main(initial), 0)
                self.assertEqual(self.phase()["phase"], phase)
                self.assertEqual(self.maintenance.gate.is_dir(), closed)
                self.assertEqual(self.maintenance.initialized.is_dir(), initialized)

                if initialized:
                    start_pair(OLD_APP, OLD_IMAGE, OLD_WORKER, "3")
                    self.assertEqual(deploy.main(fresh), 1)
                    self.assertEqual(self.maintenance.gate.is_dir(), closed)
                    self.assertTrue(self.maintenance.initialized.is_dir())
                    self.assertEqual(self.phase()["phase"], phase)
                    start_pair(TARGET, NEW_IMAGE, TARGET, "4")
                    with patch.object(deploy.MaintenanceRelease, "check_pair", autospec=True,
                                      side_effect=deploy.MaintenanceRelease.check_pair) as verified:
                        self.assertEqual(deploy.main(confirm), 0)
                        self.assertEqual(verified.call_count, int(phase == "bestaetigt"))
                    self.assertEqual(self.phase()["reason"], "erststart-bestaetigt")
                    self.assertFalse(self.maintenance.gate.exists())
                    fetch.assert_not_called()
                    continue

                start_pair(OLD_APP, OLD_IMAGE, OLD_WORKER, "3")
                self.assertEqual(deploy.main(confirm), 1)
                self.assertEqual(deploy.main(prepare), 1)
                self.assertEqual(deploy.main(), 1)
                fetch.assert_not_called()
                if initial == abort:
                    self.assertEqual(deploy.main(abort), 1)
                    self.assertTrue(self.maintenance.gate.is_dir())
                    self.assertEqual(self.phase()["quiet_reference"], abort[-1])
                else:
                    self.maintenance.open()
                    self.assertEqual(deploy.main(fresh), 1)
                    self.assertEqual(deploy.main(confirm), 1)
                    self.assertFalse(self.maintenance.initialized.exists())
                    self.assertTrue(self.maintenance.gate.is_dir())
                marker = self.work / "offene-arbeit"
                marker.touch()
                self.assertEqual(deploy.main(fresh), 1)
                marker.unlink()
                with patch.object(deploy.worker, "container",
                                  return_value=dict(deploy.worker.container.return_value, image=NEW_IMAGE)):
                    self.assertEqual(deploy.main(fresh), 1)
                self.assertEqual(self.phase()["phase"], phase)
                self.assertTrue(self.maintenance.gate.is_dir())
                if initial == abort:
                    # Auch das Schreiben eines neu gebundenen Belegs kann
                    # unmittelbar vor dem Öffnen unterbrochen werden.
                    with patch.object(deploy.MaintenanceRelease, "open", side_effect=KeyboardInterrupt):
                        with self.assertRaises(KeyboardInterrupt):
                            deploy.main(fresh)
                    self.assertEqual(self.phase()["quiet_reference"], fresh[-1])
                    self.assertEqual(self.phase()["restored"]["worker"]["id"], "3" * 64)
                    start_pair(OLD_APP, OLD_IMAGE, OLD_WORKER, "4")
                    self.assertEqual(deploy.main(abort), 1)
                    self.assertEqual(deploy.main(fresh), 1)
                    fresh = abort[:-1] + ("lokal/erneut",)
                self.assertEqual(deploy.main(fresh), 0)
                self.assertEqual(self.phase()["reason"], "erststart-abgebrochen")
                self.assertEqual(self.phase()["quiet_reference"], fresh[-1])
                self.assertNotIn("result", self.phase())
                self.assertFalse(self.maintenance.gate.exists())
                self.assertFalse(self.maintenance.initialized.exists())
                self.assertEqual(deploy.main(abort), 1)
                with patch.object(deploy.MaintenanceRelease, "prepare") as prepared:
                    self.assertEqual(deploy.main(prepare), 0)
                    prepared.assert_called_once()
                fetch.assert_called_once()

    def test_window_expires_during_preparation_of_first_stop(self):
        stop_worker = self.maintenance.stop_worker
        self.host()
        self.maintenance.stop_worker.side_effect = stop_worker
        command = deploy.command
        def docker(*args, **kwargs):
            result = command(*args, **kwargs)
            if args[:2] == ("docker", "tag"):
                self.maintenance.allowed_window.return_value = False
            if args[:2] == ("docker", "inspect"):
                return type("Result", (), {"stdout": "exited 0 " + self.old["worker"]["started"]})()
            return result
        with patch.object(deploy, "command", side_effect=docker):
            self.maintenance.switch(self.enter())
        self.assertFalse(any(args[:2] == ("docker", "stop")
                             for name, args in self.calls if name == "befehl"))
        self.assertFalse(self.maintenance.gate.exists())
        self.assertEqual(self.phase()["reason"], "drain-vertagt")

    def test_same_worker_image_and_commit_do_not_authorize_another_container_or_restart(self):
        calls = self.using(patch.object(deploy, "command"))
        for replacement in ({"id": "2" * 64}, {"started": "2026-12-29T15:03:00Z"}):
            with self.subTest(replacement=replacement):
                deploy.worker.container.return_value = dict(self.old["worker"], **replacement)
                with self.assertRaisesRegex(deploy.DeployError, "Worker-Identität"):
                    self.maintenance.stop_worker(self.old["worker"])
                calls.assert_not_called()

    def test_replacement_during_bound_stop_prevents_next_service_step(self):
        old = self.old["worker"]
        deploy.worker.container.side_effect = [old, dict(old, id="2" * 64)]
        command = self.using(patch.object(deploy, "command"))
        command.return_value.stdout = "exited 0 " + old["started"]
        with self.assertRaisesRegex(deploy.DeployError, "beim Stopp geändert"):
            self.maintenance.stop_worker(old)
        self.assertEqual(command.call_args_list[0].args, ("docker", "stop", "--time", "-1", old["id"]))

    def test_doc_only_successor_after_rollback_skips_preparation_but_runtime_change_does_not(self):
        next_target = "f" * 40
        self.maintenance.record(self.plan, "offen", reason="rueckkehr-bestaetigt")
        self.using(patch.object(self.adapter, "fetch", return_value=next_target))
        self.using(patch.object(self.adapter, "main_commit", return_value=next_target))
        self.using(patch.object(deploy, "quiet_hours", return_value=False))
        self.using(patch.object(deploy.worker, "approved", return_value=True))
        observe = self.using(patch.object(self.adapter, "observe"))
        changed = self.using(patch.object(self.adapter, "changed", return_value=False))
        prepared = self.using(patch.object(self.maintenance, "prepare",
                                        return_value={"app": OLD_APP, "worker": self.old["worker"]}))
        self.maintenance.run()
        prepared.assert_not_called()
        observe.assert_called_once_with(self.old["worker"])
        changed.assert_any_call(TARGET, next_target, *deploy.APP.paths)
        changed.assert_any_call(TARGET, next_target, *deploy.worker.INPUTS)
        changed.return_value = True
        self.maintenance.run()
        prepared.assert_called_once()

    def test_existing_deploy_flock_refuses_parallel_run(self):
        self.using(patch.object(deploy, "STATE", self.state))
        self.using(patch.object(deploy.worker, "MAINTENANCE_ROOT", self.root))
        second = self.using(patch.object(deploy.MaintenanceRelease, "run"))
        with (self.state / "deploy.lock").open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.assertEqual(deploy.main(), 0)
        second.assert_not_called()

    def test_old_app_and_listener_have_a_separate_orderly_stop(self):
        calls = []
        previous_states = [
            {"ControlGroup": "/system.slice/unit", "ActiveState": "active", "MainPID": "10",
             "Result": "success", "ExecMainCode": "0", "ExecMainStatus": "0"},
            {"ControlGroup": "", "ActiveState": "inactive", "MainPID": "0",
             "Result": "success", "ExecMainCode": "1", "ExecMainStatus": "0", "Job": ""},
        ]
        self.using(patch.object(deploy.Path, "is_file", return_value=True))
        self.using(patch.object(deploy.Path, "exists", return_value=False))
        self.using(patch.object(self.maintenance, "app_unit_state",
                                    side_effect=[previous_states[0]] * 2 + [previous_states[1]] * 2))
        self.using(patch.object(deploy, "command", side_effect=lambda *args, **kw: calls.append(args)))
        self.maintenance.stop_app()
        self.assertEqual(calls, [("systemctl", "stop", *deploy.APP_SERVICES)])

    def test_queued_restart_must_be_gone_after_the_bound_stop(self):
        self.using(patch.object(deploy.Path, "is_file", return_value=True))
        self.using(patch.object(deploy.Path, "exists", return_value=False))
        self.using(patch.object(deploy, "command"))
        self.using(patch.object(self.maintenance, "app_unit_state", return_value={
            "ControlGroup": "", "ActiveState": "inactive", "MainPID": "0", "Job": "120",
        }))
        with self.assertRaisesRegex(deploy.DeployError, "geordneter Stopp nicht bestätigt"):
            self.maintenance.stop_app(allow_failed=True)


if __name__ == "__main__":
    unittest.main()
