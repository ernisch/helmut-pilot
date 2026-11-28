"""Transport contract tests: synthetic ledger, synthetic session, zero network/keychain."""
import datetime as dt
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import types
import unittest
from unittest.mock import patch, MagicMock

spec = importlib.util.spec_from_file_location('provider', Path(__file__).with_name('provider.py'))
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)


class TransportTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.home = Path(self.temp.name).resolve()
        self.state = self.home / '.codex-deepseek/helmut-hybrid'
        self.state.mkdir(parents=True, mode=0o700)
        self.ticket = '00000000-0000-4000-8000-000000000001'
        self.log = self.home / '.codex/sessions/session.jsonl'
        self.log.parent.mkdir(parents=True)
        self.log.write_text('\n'.join(json.dumps(x) for x in [
            {'type': 'session_meta', 'payload': {'id': 'orchestrator'}},
            {'type': 'turn_context', 'payload': {'model': 'gpt-6.2-sol', 'effort': 'high'}},
            {'type': 'event_msg', 'payload': {'type': 'task_started'}},
        ]))
        self.body = {'model': 'deepseek-flash', 'stream': False, 'max_output_tokens': 100,
                     'reasoning': {'effort': 'high'}, 'input': 'synthetic development code'}
        body_json = json.dumps(self.body)
        (self.state / 'mode.json').write_text(json.dumps({'mode': 'hybrid', 'integrated_head': 'a', 'generation': 'g'}))
        (self.state / 'dispatch.lock').mkdir()
        (self.state / 'task.json').write_text(json.dumps({'state': 'running', 'events': [{'context': 'c', 'transport_status': 'not-dispatched'}]}))
        self.ticket_path = self.state / ('ticket-' + self.ticket + '.json')
        self.ticket_path.write_text(json.dumps({'generation': 'g', 'task_id': 'task', 'context': 'c', 'session_log': str(self.log),
            'request_sha256': hashlib.sha256(body_json.encode()).hexdigest(), 'created': dt.datetime.now().timestamp() * 1000}))
        self.ticket_path.chmod(0o600)
        self.envelope = json.dumps({'ticket': self.ticket, 'body_json': body_json})
        self.ledger = MagicMock()
        self.ledger.reserve.return_value = 'reservation-id'
        self.runtime = types.SimpleNamespace(config=lambda: {'budgets_usd': {'flash-high': 2, 'pro-high': 4}},
            peak=lambda: False, Ledger=lambda: self.ledger, micro=lambda v: int(v * 1000000),
            utcnow=lambda: dt.datetime.now(dt.timezone.utc), day=lambda v: v.date().isoformat(),
            estimate=lambda *args: 100, cost=lambda *args: 12)
        p.RECEIPT.update(status='not-dispatched', budget_request=None, cost_micro_usd=None)

    def tearDown(self):
        self.temp.cleanup()

    def invoke(self, result=None, failure=None):
        with patch.object(p, 'STATE', self.state), patch.object(p, 'runtime', return_value=self.runtime), \
             patch.object(p, 'key', return_value='SYNTHETIC'), patch.object(p, 'request', side_effect=failure, return_value=result), \
             patch.object(p.Path, 'home', return_value=self.home), patch.dict(p.os.environ, {'CODEX_THREAD_ID': 'orchestrator'}), \
             patch.object(p.sys, 'argv', ['provider.py', 'call']), patch.object(p.sys, 'stdin', io.StringIO(self.envelope)):
            return p.main()

    def test_usage_is_settled_even_when_content_is_incomplete(self):
        result = self.invoke({'model': 'deepseek-flash', 'status': 'incomplete', 'usage': {'input_tokens': 10, 'output_tokens': 5}})
        self.assertEqual(result['cost_micro_usd'], 12)
        self.assertEqual(result['budget_request'], 'reservation-id')
        self.ledger.settle.assert_called_once()
        self.ledger.mark_unknown.assert_not_called()
        self.assertFalse(self.ticket_path.exists())

    def test_unknown_retains_ident_and_no_retry(self):
        with self.assertRaises(TimeoutError): self.invoke(failure=TimeoutError())
        self.ledger.mark_unknown.assert_called_once_with('reservation-id')
        self.assertEqual(p.RECEIPT['status'], 'unknown-reservation-retained')
        self.assertEqual(p.RECEIPT['budget_request'], 'reservation-id')
        self.ledger.reserve.assert_called_once()

    def test_direct_call_without_ticket_cannot_dispatch(self):
        self.ticket_path.unlink()
        with self.assertRaises(FileNotFoundError): self.invoke({})
        self.ledger.reserve.assert_not_called()

    def test_peak_transition_releases_and_records_known_preflight_stop(self):
        self.runtime.peak = MagicMock(side_effect=[False, True])
        with self.assertRaisesRegex(ValueError, 'peak-block'): self.invoke({})
        self.ledger.release.assert_called_once_with('reservation-id')
        self.assertEqual(p.RECEIPT['status'], 'released-before-dispatch')
        saved = json.loads((self.state / ('transport-' + self.ticket + '.json')).read_text())
        self.assertEqual(saved['status'], 'released-before-dispatch')
        self.ledger.mark_unknown.assert_not_called()

    def test_stale_mode_generation_cannot_dispatch(self):
        (self.state / 'mode.json').write_text(json.dumps({'mode': 'hybrid', 'integrated_head': 'a', 'generation': 'other'}))
        with self.assertRaisesRegex(ValueError, 'mode-or-lock'): self.invoke({})
        self.ledger.reserve.assert_not_called()

    def test_wrong_actual_orchestrator_cannot_dispatch(self):
        self.log.write_text(self.log.read_text().replace('gpt-6.2-sol', 'gpt-6.1-sol'))
        with self.assertRaisesRegex(ValueError, 'orchestrator'): self.invoke({})
        self.ledger.reserve.assert_not_called()

    def test_redirect_is_always_denied(self):
        with self.assertRaisesRegex(ValueError, 'redirect'): p.NoRedirect().redirect_request(None)


if __name__ == '__main__':
    unittest.main()
