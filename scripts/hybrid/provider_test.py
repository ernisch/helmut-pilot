"""Transport contract tests: synthetic ledger, synthetic session, zero network/keychain."""
import datetime as dt
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import types
import urllib.error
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
        self.body = {'model': 'deepseek-flash', 'stream': True, 'max_output_tokens': 100,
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
        p.RECEIPT.clear()
        p.RECEIPT.update(status='not-dispatched', budget_request=None, cost_micro_usd=None)

    def tearDown(self):
        self.temp.cleanup()

    def invoke(self, result=None, failure=None):
        with patch.object(p, 'STATE', self.state), patch.object(p, 'runtime', return_value=self.runtime), \
             patch.object(p, 'key', return_value='SYNTHETIC'), patch.object(p, 'request', side_effect=failure, return_value=result), \
             patch.object(p.Path, 'home', return_value=self.home), patch.dict(p.os.environ, {'CODEX_THREAD_ID': 'orchestrator'}), \
             patch.object(p.sys, 'argv', ['provider.py', 'call']), patch.object(p.sys, 'stdin', io.StringIO(self.envelope)):
            return p.main(transport=p.request)

    def test_usage_is_settled_even_when_content_is_incomplete(self):
        raw = self.event('response.incomplete', 0, response={
            'id': 'response-001', 'status': 'incomplete', 'model': 'deepseek-flash',
            'usage': {'input_tokens': 10, 'output_tokens': 5}})
        result = self.invoke(failure=lambda route, token, body, progress, observe:
                             p.read_stream(io.BytesIO(raw), body['model'], progress, observe))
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

    @staticmethod
    def event(name, sequence, **fields):
        return (f'event: {name}\ndata: ' + json.dumps({'type': name, 'sequence_number': sequence, **fields}) + '\n\n').encode()

    def test_slow_stream_settles_after_semantic_progress(self):
        created = self.event('response.created', 0, response={
            'id': 'response-001', 'status': 'in_progress', 'model': 'deepseek-flash'})
        partial = self.event('response.output_text.delta', 1, delta='synthetic content')
        final = self.event('response.completed', 2, response={
            'id': 'response-001', 'status': 'completed', 'model': 'deepseek-flash',
            'usage': {'input_tokens': 10, 'output_tokens': 5}})
        clock = [0]

        def reply(route, token, body, progress, observe):
            class SlowReader(io.BytesIO):
                def readline(self, size):
                    line = super().readline(size)
                    if line.startswith(b'event: response.output_text.delta'):
                        clock[0] = 90
                    if line.startswith(b'event: response.completed'):
                        clock[0] = 190
                    return line

            return p.read_stream(SlowReader(created + b': keep-alive\n\n' + partial + final),
                                 body['model'], progress, observe)

        with patch.object(p.time, 'monotonic', side_effect=lambda: clock[0]), \
             patch.object(p.signal, 'setitimer') as timer:
            result = self.invoke(failure=reply)
        self.assertEqual(result['response_id'], 'response-001')
        self.assertEqual(result['response_status'], 'completed')
        self.assertEqual(result['cost_micro_usd'], 12)
        self.assertEqual([x.args[1] for x in timer.call_args_list], [120, 120, 120, 0])
        self.assertEqual(result['timing'], {
            'phase': 'model-output', 'elapsed_ms': 190000, 'ack_ms': 0,
            'first_delta_ms': 90000, 'last_delta_ms': 90000, 'delta_events': 1})
        saved = (self.state / ('transport-' + self.ticket + '.json')).read_text()
        self.assertNotIn('synthetic content', saved)
        self.ledger.settle.assert_called_once()

    def test_keepalive_does_not_report_semantic_progress(self):
        progress = MagicMock()
        with self.assertRaises(EOFError):
            p.read_stream(io.BytesIO(b': keep-alive\n\n: another\n\n'), 'deepseek-flash', progress, MagicMock())
        progress.assert_not_called()

    def test_progress_deadline_keeps_its_absolute_cap(self):
        clock = [0]
        with patch.object(p.time, 'monotonic', side_effect=lambda: clock[0]), \
             patch.object(p.signal, 'setitimer') as timer:
            deadline = p.StreamDeadline('deepseek-flash')
            for now in (0, 90, 180, 270):
                clock[0] = now
                deadline.arm()
            clock[0] = 300
            with self.assertRaisesRegex(TimeoutError, 'stream-total-timeout'):
                deadline.check()
        self.assertEqual([x.args[1] for x in timer.call_args_list], [120, 120, 120, 30])

    def test_pro_waits_through_old_caps_and_remains_bounded_at_twenty_minutes(self):
        clock = [0]
        with patch.object(p.time, 'monotonic', side_effect=lambda: clock[0]), \
             patch.object(p.signal, 'setitimer') as timer:
            deadline = p.StreamDeadline('deepseek-v4-pro')
            deadline.arm()
            clock[0] = 301
            deadline.acknowledge()
            self.assertEqual(deadline.metrics()['phase'], 'waiting-for-model-output')
            self.assertIsNone(deadline.metrics()['first_delta_ms'])
            clock[0] = 1100
            deadline.progress()
            self.assertEqual(deadline.metrics()['phase'], 'model-output')
            self.assertEqual(deadline.metrics()['delta_events'], 1)
            clock[0] = 1200
            with self.assertRaisesRegex(TimeoutError, 'stream-total-timeout'):
                deadline.progress()
        self.assertEqual([x.args[1] for x in timer.call_args_list], [1200, 899, 100])

    def test_distinguishes_local_deadline_io_timeout_and_disconnect(self):
        self.assertEqual(p.transport_error(TimeoutError('stream-total-timeout')), 'stream-total-timeout')
        self.assertEqual(p.transport_error(urllib.error.URLError(TimeoutError())), 'transport-io-timeout')
        self.assertEqual(p.transport_error(ConnectionResetError()), 'stream-disconnected')
        self.assertEqual(p.transport_error(urllib.error.HTTPError('https://api.deepseek.com/responses',
                         503, 'provider response', None, None)), 'HTTPError')

    def test_only_first_bound_ack_and_nonempty_text_extend_idle_deadline(self):
        response = {'id': 'response-001', 'status': 'in_progress', 'model': 'deepseek-flash'}
        raw = b''.join([
            self.event('response.created', 0, response=response),
            self.event('response.created', 1, response=response),
            self.event('response.output_heartbeat', 2, delta='not semantic'),
            self.event('response.output_text.delta', 3),
            self.event('response.reasoning_text.delta', 4, delta=''),
        ])
        clock = [0]
        with patch.object(p.time, 'monotonic', side_effect=lambda: clock[0]), \
             patch.object(p.signal, 'setitimer'):
            deadline = p.StreamDeadline('deepseek-flash')
            deadline.arm()
            progress = MagicMock(side_effect=deadline.progress)
            observe = MagicMock(side_effect=lambda *_: deadline.acknowledge())
            with self.assertRaises(EOFError):
                p.read_stream(io.BytesIO(raw), 'deepseek-flash', progress, observe)
            observe.assert_called_once()
            progress.assert_not_called()
            clock[0] = 120
            with self.assertRaisesRegex(TimeoutError, 'stream-idle-timeout'):
                deadline.arm()

    def test_interrupted_stream_retains_bound_response_id(self):
        created = self.event('response.created', 0, response={
            'id': 'response-001', 'status': 'in_progress', 'model': 'deepseek-flash'})
        with self.assertRaises(EOFError):
            self.invoke(failure=lambda route, token, body, progress, observe:
                        p.read_stream(io.BytesIO(created), body['model'], progress, observe))
        saved = json.loads((self.state / ('transport-' + self.ticket + '.json')).read_text())
        self.assertEqual(saved['response_id'], 'response-001')
        self.assertEqual(saved['response_status'], 'in_progress')
        self.assertEqual(saved['transport_error'], 'stream-disconnected')
        self.assertEqual(saved['timing']['phase'], 'waiting-for-model-output')
        self.assertEqual(saved['timing']['delta_events'], 0)
        self.ledger.mark_unknown.assert_called_once_with('reservation-id')
        self.ledger.settle.assert_not_called()

    def test_terminal_id_and_model_must_match(self):
        created = self.event('response.created', 0, response={
            'id': 'response-001', 'status': 'in_progress', 'model': 'deepseek-flash'})
        for resp_id, model in [('another', 'deepseek-flash'), ('response-001', 'deepseek-v4-pro')]:
            final = self.event('response.completed', 1, response={
                'id': resp_id, 'status': 'completed', 'model': model})
            with self.assertRaisesRegex(ValueError, 'stream-response-binding-invalid'):
                p.read_stream(io.BytesIO(created + final), 'deepseek-flash', MagicMock(), MagicMock())

    def test_alarm_during_receipt_write_retains_id_and_unknown_reservation(self):
        created = self.event('response.created', 0, response={
            'id': 'response-001', 'status': 'in_progress', 'model': 'deepseek-flash'})
        dump = p.json.dump
        calls = []

        def interrupted_dump(*args):
            calls.append(None)
            if len(calls) == 2:
                raise TimeoutError('stream-idle-timeout')
            return dump(*args)

        with patch.object(p.json, 'dump', side_effect=interrupted_dump), \
             self.assertRaisesRegex(TimeoutError, 'stream-idle-timeout'):
            self.invoke(failure=lambda route, token, body, progress, observe:
                        p.read_stream(io.BytesIO(created), body['model'], progress, observe))
        saved = json.loads((self.state / ('transport-' + self.ticket + '.json')).read_text())
        self.assertEqual(saved['response_id'], 'response-001')
        self.assertEqual(saved['transport_error'], 'stream-idle-timeout')
        self.assertEqual(list(self.state.glob('*.tmp')), [])
        self.ledger.mark_unknown.assert_called_once_with('reservation-id')

    def test_failed_terminal_event_settles_with_usage(self):
        raw = self.event('response.failed', 0, response={
            'id': 'response-001', 'status': 'failed', 'model': 'deepseek-flash',
            'usage': {'input_tokens': 10, 'output_tokens': 5}})
        result = self.invoke(failure=lambda route, token, body, progress, observe:
                             p.read_stream(io.BytesIO(raw), body['model'], progress, observe))
        self.assertEqual(result['response_status'], 'failed')
        self.assertEqual(result['cost_micro_usd'], 12)
        self.ledger.settle.assert_called_once()

    def test_terminal_event_without_usable_usage_keeps_reservation(self):
        raw = self.event('response.failed', 0, response={
            'id': 'response-001', 'status': 'failed', 'model': 'deepseek-flash', 'usage': None})
        self.runtime.cost = MagicMock(side_effect=ValueError('unusable usage'))
        with self.assertRaisesRegex(ValueError, 'unusable usage'):
            self.invoke(failure=lambda route, token, body, progress, observe:
                        p.read_stream(io.BytesIO(raw), body['model'], progress, observe))
        self.assertEqual(p.RECEIPT['response_status'], 'failed')
        self.ledger.mark_unknown.assert_called_once_with('reservation-id')
        self.ledger.settle.assert_not_called()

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
