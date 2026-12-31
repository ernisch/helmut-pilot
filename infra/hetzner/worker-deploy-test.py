"""Offline tests for release approval and recovery."""
import datetime as dt
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location("worker_deploy", Path(__file__).with_name("worker-deploy.py"))
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)

OLD = "a" * 40
TARGET = "b" * 40
OLD_IMAGE = "sha256:" + "c" * 64
NEW_IMAGE = "sha256:" + "d" * 64
PROJECT = "f" * 20
CURRENT = {"id": "old-container", "state": "running", "restarts": 0, "commit": OLD, "image": OLD_IMAGE}
READY = f'{{"dienst":"quellenworker","ereignis":"bereit","ort":"hetzner-de","commit":"{TARGET}"}}'
COMPOSE = ("docker", "compose")


class ApprovalTest(unittest.TestCase):
    def test_exact_completed_push_and_merge(self):
        run = {"head_sha": TARGET, "head_branch": "main", "event": "push", "run_number": 12,
               "status": "completed", "conclusion": "success", "id": 42, "run_attempt": 2}
        jobs = [{"name": name, "status": "completed", "conclusion": "success"}
                for name in sorted(deploy.REQUIRED)]
        pull = {"merge_commit_sha": TARGET, "merged_at": "timestamp", "base": {"ref": "main"}}
        first_call = f"actions/workflows/ci.yml/runs?head_sha={TARGET}&branch=main&event=push&per_page=10"

        def result(runs, check_jobs, associated_pull):
            with patch.object(deploy, "api", side_effect=[
                {"workflow_runs": runs}, {"jobs": check_jobs}, [associated_pull]
            ]) as api:
                approved = deploy.approved(TARGET)
                self.assertEqual(api.call_args_list[0].args, (first_call,))
                if approved:
                    self.assertEqual(api.call_args_list[1].args,
                                     ("actions/runs/42/attempts/2/jobs?per_page=100",))
                return approved

        self.assertTrue(result([run], jobs, pull))
        for bad_run in ({"head_sha": OLD}, {"event": "pull_request"}, {"head_branch": "dev"},
                        {"status": "in_progress"}, {"conclusion": "cancelled"}):
            self.assertFalse(result([dict(run, **bad_run)], jobs, pull))
        self.assertFalse(result([run, dict(run, run_number=13, status="queued")], jobs, pull))
        self.assertFalse(result([run], jobs[:-1], pull))
        self.assertFalse(result([run], [jobs[0], dict(jobs[1], conclusion="skipped")], pull))
        self.assertFalse(result([run], jobs, dict(pull, merge_commit_sha=OLD)))
        self.assertFalse(result([run], jobs, dict(pull, merged_at=None)))

    def test_scoped_windows_and_structured_receipt(self):
        for hour, minute, allowed in [(5, 9, False), (5, 10, True), (6, 40, False),
                                      (7, 25, False), (7, 40, True), (7, 42, True), (7, 43, False)]:
            with self.subTest(hour=hour, minute=minute):
                self.assertEqual(deploy.deployment_window(dt.datetime(2026, 11, 25, hour, minute,
                                                                      tzinfo=deploy.BERLIN)), allowed)
        self.assertTrue(deploy.ready(READY, TARGET))
        self.assertFalse(deploy.ready(READY, OLD))
        run = ('{"dienst":"quellenworker","ereignis":"quellenfenster","gestartet":true,'
               '"laufId":"cron-crawl-1","status":"partial","quittungGespeichert":true}')
        self.assertEqual(deploy.regular_run(f"prefix\n{READY}\n{run}"), ("cron-crawl-1", "partial"))
        self.assertIsNone(deploy.regular_run(run.replace('"quittungGespeichert":true', '"quittungGespeichert":false')))


class RetentionGateTest(unittest.TestCase):
    def setUp(self):
        area = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(deploy, "RETENTION_AUTH", area))
        self.gate = deploy.RetentionGate()
        self.path = area / "release.json"
        (area / "project").write_text(PROJECT)
        self.path.write_text(json.dumps({"revision": TARGET, "workerImage": NEW_IMAGE, "scopeProof": "e" * 64}))
        self.enterContext(patch.object(self.gate, "protected", side_effect=lambda path: path.resolve(strict=True)))
        self.sql = self.enterContext(patch.object(self.gate, "sql"))

    def test_exact_repeat_observation_is_required(self):
        token = "12340000-0000-4000-8000-000000000001"
        self.sql.side_effect = [f"reserviert|{token}", "geloescht|1"]
        with patch.object(self.gate, "close") as close:
            self.gate.run(lambda revision, image, project: [revision, image, project, "beide Starts und Container"])
        reserve, execute = (call.args[0] for call in self.sql.call_args_list)
        parts = reserve.split("'")
        self.assertEqual(parts[1], TARGET)
        self.assertRegex(parts[3], r"^[0-9a-f]{64}$")
        self.assertIn(f"'{token}','{TARGET}','{parts[3]}'", execute)
        close.assert_not_called()

    def test_mixed_old_missing_or_interrupted_observation_leaves_no_execution(self):
        self.gate.run(lambda *_: None)
        self.sql.assert_not_called()
        self.sql.side_effect = ["reserviert|12340000-0000-4000-8000-000000000001", "t"]
        observations = iter(["zuerst erwartete Instanzen", "nach Neustart andere Instanz"])
        self.gate.run(lambda *_: next(observations))
        self.assertEqual(len(self.sql.call_args_list), 2)
        self.assertIn("deploy_sperren", self.sql.call_args_list[-1].args[0])

    def test_revocation_requires_exact_result(self):
        self.sql.return_value = "f"
        with self.assertRaisesRegex(deploy.DeployError, "nicht bestätigt"):
            self.gate.disarm()
        self.assertTrue(self.path.is_file())
        self.sql.return_value = "t"
        self.gate.disarm()
        self.assertFalse(self.path.exists())
        self.gate.run(lambda *_: self.fail("Ohne Freigabedatei darf keine Beobachtung beginnen"))
        self.assertEqual(self.sql.call_count, 2)

    def test_only_same_project_and_known_off_flags_confirm_admission(self):
        env = ["HELMUT_STORAGE_BACKEND=supabase", f"SUPABASE_URL=https://{PROJECT}.supabase.co"]
        self.assertTrue(deploy.retention_environment_ok(env, PROJECT))
        self.assertFalse(deploy.retention_environment_ok(env, "a" * 20))
        self.assertFalse(deploy.retention_environment_ok(env + ["HELMUT_RETENTION_AUTO=ja"], PROJECT))
        self.assertFalse(deploy.retention_environment_ok(env + ["HELMUT_LOKALER_SCHUTZ=aktiv"], PROJECT))
        self.assertFalse(deploy.retention_environment_ok(env + env, PROJECT))


class DeploymentTest(unittest.TestCase):
    def setUp(self):
        temporary = self.enterContext(tempfile.TemporaryDirectory())
        self.worker = deploy.Deployment(Path(temporary))
        self.old = self.enterContext(patch.object(deploy, "container", return_value=CURRENT.copy()))
        self.approval = self.enterContext(patch.object(deploy, "approved", return_value=True))
        self.cmd = self.enterContext(patch.object(deploy, "command", side_effect=self.docker_command))
        self.images = self.enterContext(patch.object(deploy, "image_id", return_value=NEW_IMAGE))
        self.started = self.enterContext(patch.object(deploy, "wait_ready"))
        self.enterContext(patch.object(deploy, "deployment_window", return_value=True))
        self.enterContext(patch.object(self.worker, "fetch", return_value=TARGET))
        self.main = self.enterContext(patch.object(self.worker, "main_commit", return_value=TARGET))
        self.enterContext(patch.object(self.worker, "prepare", return_value=COMPOSE))
        self.diff = self.enterContext(patch.object(self.worker, "changed", side_effect=lambda old, new, *paths:
                                                 old != new and paths != ("compose.yaml",)))
        self.enterContext(patch.object(self.worker, "git", return_value=subprocess.CompletedProcess([], 0)))
        self.probe = READY

    def docker_command(self, *args, **kwargs):
        return subprocess.CompletedProcess(args, 0, self.probe if "run" in args else "", "")

    def test_update_records_commit_and_waits_for_regular_run(self):
        self.worker.run()
        self.started.assert_called_once_with(TARGET, NEW_IMAGE, CURRENT["id"])
        self.assertEqual(self.worker.read("awaiting-run"), {"commit": TARGET})
        self.assertIsNone(self.worker.read("pending"))
        self.assertIsNone(self.worker.read("failed"))
        self.assertEqual(self.approval.call_count, 2)

    def test_unconfirmed_database_gate_prevents_worker_probe_and_recreate(self):
        with patch.object(self.worker, "close_retention", create=True,
                          side_effect=deploy.DeployError("Sperre unbekannt")):
            with self.assertRaisesRegex(deploy.DeployError, "Sperre unbekannt"):
                self.worker.run()
        self.assertFalse(any("up" in call.args or "run" in call.args for call in self.cmd.call_args_list))
        self.assertIsNone(self.worker.read("pending"))

    def test_db_contention_before_worker_recreate_leaves_no_failed_candidate(self):
        self.worker.retention = Mock()
        self.worker.retention.close.side_effect = [None, deploy.DeployError("Sperre unbekannt"), None, None]
        with self.assertRaises(deploy.DeployError):
            self.worker.run()
        self.assertIsNone(self.worker.read("failed"))
        self.assertIsNone(self.worker.read("pending"))
        self.assertFalse(any("up" in call.args for call in self.cmd.call_args_list))
        self.worker.run()
        self.assertEqual(self.worker.read("awaiting-run"), {"commit": TARGET})
        self.assertEqual(self.worker.retention.close.call_count, 4)

    def test_active_proof_follows_container_not_app_target(self):
        self.worker.proof = self.worker.state / "active.json"
        current = dict(CURRENT, id="e" * 64, started="2026-12-27T21:00:00.012345678Z")
        clock = int(dt.datetime(2026, 12, 27, 21, 10, tzinfo=dt.timezone.utc).timestamp() * 1_000_000_000)
        self.old.return_value = current
        self.diff.return_value = False
        self.diff.side_effect = None
        with patch.object(deploy.time, "time_ns", return_value=clock):
            self.worker.run()
        observed = json.loads(self.worker.proof.read_text())
        self.assertEqual(observed, {"version": 1, "commit": OLD, "instanz": "e" * 12,
                                    "gestartetMs": 1798405200012, "beobachtetMs": clock // 1_000_000})
        self.assertEqual(self.worker.proof.stat().st_mode & 0o777, 0o644)
        self.cmd.assert_not_called()
        self.old.return_value = dict(current, state="exited")
        with self.assertRaisesRegex(deploy.DeployError, "Kein laufender"):
            self.worker.run()
        self.assertFalse(self.worker.proof.exists())

    def test_active_proof_is_revoked_before_worker_switch(self):
        self.worker.proof = self.worker.state / "active.json"
        current = dict(CURRENT, id="e" * 64, started="2026-12-27T21:00:00Z")
        activated = dict(current, id="f" * 64, commit=TARGET, image=NEW_IMAGE)
        self.old.return_value = current
        seen = []

        def start_after_revocation(*args):
            seen.append(self.worker.proof.exists())
            return activated

        self.started.side_effect = start_after_revocation
        self.worker.run()
        self.assertEqual(seen, [False])
        self.assertEqual(json.loads(self.worker.proof.read_text())["commit"], TARGET)

    def test_documentation_does_not_touch_docker(self):
        self.diff.side_effect = None
        self.diff.return_value = False
        self.worker.run()
        self.approval.assert_not_called()
        self.cmd.assert_not_called()

    def test_compose_edit_requires_manual_release(self):
        self.diff.side_effect = None
        self.diff.return_value = True
        with self.assertRaisesRegex(deploy.DeployError, "Compose"):
            self.worker.run()
        self.cmd.assert_not_called()

    def test_unapproved_release_does_not_touch_docker(self):
        self.approval.return_value = False
        self.worker.run()
        self.cmd.assert_not_called()

    def test_preflight_requires_exact_readiness_and_preserves_incumbent(self):
        self.probe = READY.replace(TARGET, OLD)
        with self.assertRaisesRegex(deploy.DeployError, "Vorabprüfung"):
            self.worker.run()
        self.assertFalse(any("up" in call.args for call in self.cmd.call_args_list))
        self.assertIsNone(self.worker.read("pending"))

    def test_moved_main_or_revoked_ci_does_not_switch(self):
        self.main.return_value = OLD
        self.worker.run()
        self.assertFalse(any("up" in call.args for call in self.cmd.call_args_list))
        self.main.return_value = TARGET
        self.approval.side_effect = [True, False]
        self.worker.run()
        self.assertFalse(any("up" in call.args for call in self.cmd.call_args_list))

    def test_failed_start_restores_pinned_image_and_blocks_same_release(self):
        candidate = dict(CURRENT, id="candidate", image=NEW_IMAGE, commit=TARGET)
        self.old.side_effect = [CURRENT, CURRENT, candidate]
        self.images.side_effect = [NEW_IMAGE, OLD_IMAGE]
        self.started.side_effect = [deploy.DeployError("Startfehler"), CURRENT]
        with self.assertRaisesRegex(deploy.DeployError, "Startfehler"):
            self.worker.run()
        self.assertEqual([call.args[0] for call in self.started.call_args_list], [TARGET, OLD])
        self.assertEqual(sum("up" in call.args for call in self.cmd.call_args_list), 2)
        self.assertEqual(self.worker.read("failed"), {"commit": TARGET})
        self.assertIsNone(self.worker.read("pending"))
        self.old.side_effect = None
        self.cmd.reset_mock()
        self.worker.run()
        self.cmd.assert_not_called()

    def test_real_worker_failure_keeps_journal_until_rollback_fence_is_confirmed(self):
        candidate = dict(CURRENT, id="candidate", image=NEW_IMAGE, commit=TARGET)
        self.old.side_effect = [CURRENT, CURRENT, candidate, candidate]
        self.images.side_effect = [NEW_IMAGE, OLD_IMAGE, OLD_IMAGE]
        self.started.side_effect = [deploy.DeployError("Startfehler"), CURRENT]
        self.worker.retention = Mock()
        self.worker.retention.close.side_effect = [None, None, deploy.DeployError("Sperre unbekannt"), None]
        with self.assertRaises(deploy.RetentionDeferred):
            self.worker.run()
        self.assertIsNone(self.worker.read("failed"))
        self.assertEqual(self.worker.read("pending")["target"], TARGET)
        self.assertEqual(sum("up" in call.args for call in self.cmd.call_args_list), 1)
        self.worker.run()
        self.assertIsNone(self.worker.read("pending"))
        self.assertEqual(self.worker.read("failed"), {"commit": TARGET})
        self.assertEqual([call.args[0] for call in self.started.call_args_list], [TARGET, OLD])

    def test_documentation_after_rollback_does_not_restart_failed_worker(self):
        failed = "e" * 40
        self.worker.record("failed", {"commit": failed})
        self.diff.side_effect = lambda old, new, *paths: (
            old != failed and old != new and paths != ("compose.yaml",)
        )
        self.worker.run()
        self.approval.assert_not_called()
        self.cmd.assert_not_called()

    def test_interruption_before_swap_keeps_incumbent(self):
        self.worker.record("pending", {"previous": CURRENT, "target": TARGET})
        self.worker.run()
        self.assertIsNone(self.worker.read("pending"))
        self.assertEqual(self.worker.read("failed"), {"commit": TARGET})
        self.cmd.assert_not_called()

    def test_wrong_rollback_image_keeps_recovery_journal(self):
        self.old.return_value = None
        self.worker.record("pending", {"previous": CURRENT, "target": TARGET})
        with self.assertRaisesRegex(deploy.DeployError, "Rückweg-Image"):
            self.worker.run()
        self.assertIsNotNone(self.worker.read("pending"))
        self.cmd.assert_not_called()


if __name__ == "__main__":
    unittest.main()
