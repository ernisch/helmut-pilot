"""Offline-Abnahme des gemeinsamen Updaters mit systemd/Docker-/HTTP-Adapter."""
import fcntl
import importlib.util
import os
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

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
        self.base = Path(self.using(tempfile.TemporaryDirectory()))
        self.state = self.base / "state"
        self.state.mkdir()
        self.root = self.base / "wartung"
        self.work = self.root / "arbeit" / str(os.getuid())
        self.work.mkdir(parents=True)
        (self.root / "protokoll").write_text("1\n")
        self.enabled = self.base / "enabled"
        self.enabled.touch()
        self.using(patch.object(deploy.MaintenanceRelease, "ENABLE", self.enabled))
        self.using(patch.object(deploy, "briefing_busy", return_value=None))
        self.adapter = deploy.worker.Deployment(self.state)
        self.release = deploy.Release(self.adapter)
        self.maintenance = deploy.MaintenanceRelease(self.release, self.root)
        self.old = {"app": OLD_APP, "units": [{"pid": 21}, {"pid": 22}], "worker": {
            "id": "1" * 64, "commit": OLD_WORKER, "image": OLD_IMAGE, "state": "running"}}
        self.candidate = {"app": TARGET, "worker": {"commit": TARGET, "image": NEW_IMAGE, "tag": "candidate"}}
        self.plan = {"target": TARGET, "previous": self.old, "candidate": self.candidate, "until": time.time() + 10}
        self.phase = lambda: self.adapter.read(self.maintenance.JOURNAL)
        self.calls = []
        self.using(patch.object(self.maintenance, "allowed_window", return_value=True))
        self.using(patch.object(self.maintenance, "snapshot", return_value=self.old))
        self.using(patch.object(self.release, "current", return_value=OLD_APP))
        self.using(patch.object(deploy.worker, "container", return_value=self.old["worker"]))

    def host(self, verify=None):
        def step(name):
            def run(*args, **kwargs):
                self.assertTrue(self.maintenance.gate.is_dir())
                self.assertEqual(self.maintenance.activity(), 0)
                self.assertIn(self.phase()["phase"], ("wechsel", "rueckweg"))
                self.calls.append((name, args))
            return run

        def check(binding, deadline, changed=()):
            self.calls.append(("pruefen", binding["app"]))
            self.assertTrue(self.maintenance.gate.exists())
            if verify:
                verify(binding)
            return binding["worker"]

        for name in ("stop_app", "stop_worker", "start_worker"):
            self.using(patch.object(self.maintenance, name, side_effect=step(name)))
        self.using(patch.object(self.maintenance, "check_pair", side_effect=check))
        self.using(patch.object(deploy, "point", side_effect=step("verweis")))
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
                raise deploy.StartFailed("terminaler Kandidatenfehler")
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
        self.enter()
        self.maintenance.record(self.plan, "bestaetigt", result=self.candidate, reason="uebernommen")
        self.maintenance.run()
        self.assertEqual(self.calls, [("pruefen", TARGET)])
        self.assertFalse(self.maintenance.gate.exists())
        self.maintenance.record(self.plan, "bestaetigt", result=self.candidate, reason="uebernommen")
        self.maintenance.run()
        self.assertEqual(self.calls, [("pruefen", TARGET)])
        self.assertEqual(self.phase()["phase"], "offen")

    def test_protected_window_does_not_close_gate(self):
        self.using(patch.object(self.adapter, "fetch", return_value=TARGET))
        self.using(patch.object(deploy.worker, "approved", return_value=True))
        self.using(patch.object(deploy, "quiet_hours", return_value=True))
        preparation = self.using(patch.object(self.maintenance, "prepare"))
        self.maintenance.run()
        preparation.assert_not_called()
        self.assertFalse(self.maintenance.gate.exists())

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
             "Result": "success", "ExecMainCode": "1", "ExecMainStatus": "0"},
        ]
        self.using(patch.object(deploy.Path, "is_file", return_value=True))
        self.using(patch.object(deploy.Path, "exists", return_value=False))
        self.using(patch.object(self.maintenance, "app_unit_state",
                                    side_effect=[previous_states[0]] * 2 + [previous_states[1]] * 2))
        self.using(patch.object(deploy, "command", side_effect=lambda *args, **kw: calls.append(args)))
        self.maintenance.stop_app()
        self.assertEqual(calls, [("systemctl", "stop", *deploy.APP_SERVICES)])


if __name__ == "__main__":
    unittest.main()
