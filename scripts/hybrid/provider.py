#!/usr/bin/env python3
"""Bounded Responses transport; reuse the existing local budget ledger, never codex exec."""
import datetime as dt
import hashlib
import http.client
import importlib.util
import json
import os
from pathlib import Path
import re
import signal
import ssl
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROOT = Path.home() / '.codex-deepseek'
PINS = {
    'budget-runtime.py': 'e7e097afe4aed9de3063ec3213eda418d216c78ad1333f258fa998fc703e15f5',
    'budget.json': '47abcffe966f9fa5483313439e28d93ce95d9eb9bf38a46919c19bc98072058e',
}
MODEL_LIMITS = json.loads(Path(__file__).with_name('transport-limits.json').read_text())['models']
MODELS = {'deepseek-flash', 'deepseek-v4-pro'}
STATE = ROOT / 'helmut-hybrid'
RECEIPT = {'status': 'not-dispatched', 'budget_request': None, 'cost_micro_usd': None}
RESPONSE_LIMIT = 8 * 1024 * 1024
CATALOG_TIMEOUT_SECONDS = 120
TERMINAL = {'response.completed': 'completed', 'response.incomplete': 'incomplete', 'response.failed': 'failed'}


def persist_receipt(ticket_id):
    target = STATE / ('transport-' + ticket_id + '.json')
    temp = target.with_suffix('.' + os.urandom(8).hex() + '.tmp')
    try:
        with open(temp, 'x', opener=lambda name, flags: os.open(name, flags, 0o600)) as output:
            json.dump(RECEIPT, output)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temp, target)
    finally:
        temp.unlink(missing_ok=True)


def runtime():
    for name, digest in PINS.items():
        if hashlib.sha256((ROOT / name).read_bytes()).hexdigest() != digest:
            raise ValueError('local-budget-dependency-drift')
    spec = importlib.util.spec_from_file_location('helmut_existing_budget', ROOT / 'budget-runtime.py')
    module = importlib.util.module_from_spec(spec)
    sys.dont_write_bytecode = True
    spec.loader.exec_module(module)
    return module


def key():
    value = os.environ.get('DEEPSEEK_API_KEY')
    if value:
        return value
    return subprocess.check_output(
        ['/usr/bin/security', 'find-generic-password', '-a', os.environ['USER'],
         '-s', 'helmut-deepseek-api-key', '-w'], stderr=subprocess.DEVNULL, timeout=10
    ).decode().strip()


class StreamDeadline:
    def __init__(self, model):
        limits = MODEL_LIMITS[model]
        self.started = time.monotonic()
        self.end = self.started + limits['total_seconds']
        self.no_progress_seconds = limits['no_progress_seconds']
        self.idle = self.end
        self.ack = None
        self.first_delta = None
        self.last_delta = None
        self.deltas = 0

    def arm(self):
        now = self.check()
        self.idle = min(now + self.no_progress_seconds, self.end)
        signal.setitimer(signal.ITIMER_REAL, self.idle - now)

    def acknowledge(self):
        self.ack = self.check()
        self.arm()

    def progress(self):
        now = self.check()
        if self.first_delta is None:
            self.first_delta = now
        self.last_delta = now
        self.deltas += 1
        self.arm()

    def metrics(self):
        def elapsed(t):
            return round((t - self.started) * 1000) if t is not None else None
        return {
            'phase': 'model-output' if self.deltas else
                     'waiting-for-model-output' if self.ack is not None else 'waiting-for-provider-ack',
            'elapsed_ms': elapsed(time.monotonic()),
            'ack_ms': elapsed(self.ack),
            'first_delta_ms': elapsed(self.first_delta),
            'last_delta_ms': elapsed(self.last_delta),
            'delta_events': self.deltas,
        }

    def check(self):
        now = time.monotonic()
        if now >= self.idle:
            self.expire()
        return now

    def expire(self, *_):
        if time.monotonic() >= self.end:
            raise TimeoutError('stream-total-timeout')
        raise TimeoutError('stream-idle-timeout')


def read_stream(reader, model, progress, observe):
    remaining = RESPONSE_LIMIT
    event_name, data, response_id, sequence = None, [], None, -1
    while remaining > 0:
        line = reader.readline(remaining + 1)
        if not line:
            raise EOFError('stream-ended-before-terminal')
        remaining -= len(line)
        if remaining < 0:
            break
        line = line.rstrip(b'\r\n')
        if line.startswith(b'event:'):
            event_name = line[6:].strip().decode('ascii')
        elif line.startswith(b'data:'):
            data.append(line[5:].removeprefix(b' '))
        elif not line:
            if not data:
                event_name = None
                continue
            event = json.loads(b'\n'.join(data))
            number = event.get('sequence_number')
            if event_name is None or type(number) is not int or number <= sequence or event.get('type') != event_name:
                raise ValueError('stream-event-invalid')
            sequence = number
            if event_name in TERMINAL or event_name in ('response.created', 'response.in_progress'):
                response = event['response']
                ident = response.get('id')
                expected = TERMINAL.get(event_name, 'in_progress')
                if not isinstance(ident, str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,96}', ident) \
                    or (response_id is not None and response_id != ident) \
                    or response.get('model') != model or response.get('status') != expected:
                    raise ValueError('stream-response-binding-invalid')
                if event_name in TERMINAL:
                    return response
                first_response = response_id is None
                if first_response:
                    observe(ident, expected)
                    response_id = ident
            elif response_id and event_name in ('response.output_text.delta', 'response.reasoning_text.delta') \
                and isinstance(event.get('delta'), str) and event['delta']:
                progress()
            event_name, data = None, []
    raise ValueError('provider-response-bound')


def request(route, token, body=None, progress=None, observe=None):
    if route not in ('models', 'responses'):
        raise ValueError('provider-route-denied')
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request('https://api.deepseek.com/' + route, data=data,
        headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'})
    ctx = ssl.create_default_context(cafile='/etc/ssl/cert.pem')
    # No redirects (authorization must never follow a redirect), proxy, retries or tools.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}),
        urllib.request.HTTPSHandler(context=ctx), NoRedirect())
    timeout = MODEL_LIMITS[body['model']]['total_seconds'] if route == 'responses' else CATALOG_TIMEOUT_SECONDS
    with opener.open(req, timeout=timeout) as response:
        if route == 'responses':
            if response.headers.get_content_type() != 'text/event-stream':
                raise ValueError('stream-content-type-invalid')
            return read_stream(response, body['model'], progress, observe)
        raw = response.read(RESPONSE_LIMIT + 1)
        if len(raw) > RESPONSE_LIMIT:
            raise ValueError('provider-response-bound')
        return json.loads(raw)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError('provider-redirect-denied')


def transport_error(error):
    if isinstance(error, urllib.error.URLError) and not isinstance(error, urllib.error.HTTPError):
        error = error.reason
    if isinstance(error, TimeoutError):
        return str(error) if str(error) in ('stream-idle-timeout', 'stream-total-timeout') else 'transport-io-timeout'
    if isinstance(error, (EOFError, ConnectionError, http.client.IncompleteRead, ssl.SSLEOFError)):
        return 'stream-disconnected'
    return type(error).__name__


def main(transport=None):
    action = sys.argv[1]
    if action in ('models', 'call') and transport is None:
        raise ValueError('legacy-hybrid-disabled')
    m = runtime()
    c = m.config()
    if action == 'status':
        return {'budget': m.Ledger(read_only=True).snapshot(c=c), 'pins': PINS}
    if action == 'models':
        result = transport('models', key())
        return {'models': [x for x in result['data'] if x['id'] in MODELS]}
    if action != 'call':
        raise ValueError('provider-action-denied')
    # The orchestrator is the sole caller. Workers get text only, no executable tools.
    activation = json.loads((STATE / 'mode.json').read_text())
    if activation.get('mode') != 'hybrid' or not activation.get('integrated_head'):
        raise ValueError('hybrid-not-activated')
    envelope = json.load(sys.stdin)
    ticket_id = envelope.get('ticket', '')
    if not re.fullmatch(r'[a-f0-9-]{36}', ticket_id):
        raise ValueError('dispatch-ticket-required')
    ticket_path = STATE / ('ticket-' + ticket_id + '.json')
    if ticket_path.is_symlink() or ticket_path.stat().st_mode & 0o077:
        raise ValueError('dispatch-ticket-not-private')
    ticket = json.loads(ticket_path.read_text())
    ticket_path.unlink()  # Once only, including preflight failure.
    if ticket['generation'] != activation['generation'] or not (STATE / 'dispatch.lock').is_dir():
        raise ValueError('dispatch-mode-or-lock-mismatch')
    if abs(dt.datetime.now().timestamp() * 1000 - ticket['created']) > 30000:
        raise ValueError('dispatch-ticket-expired')
    if hashlib.sha256(envelope['body_json'].encode()).hexdigest() != ticket['request_sha256']:
        raise ValueError('dispatch-request-mismatch')
    if not re.fullmatch(r'[a-zA-Z0-9_-]{1,80}', ticket['task_id']):
        raise ValueError('dispatch-task-invalid')
    record = json.loads((STATE / (ticket['task_id'] + '.json')).read_text())
    if record.get('state') != 'running' or not any(e['context'] == ticket['context'] and e['transport_status'] == 'not-dispatched' for e in record['events']):
        raise ValueError('dispatch-journal-mismatch')
    log = Path(ticket['session_log']).resolve()
    if not str(log).startswith(str(Path.home() / '.codex/sessions') + '/'):
        raise ValueError('dispatch-session-path')
    meta = context = last = None
    for line in log.read_text().splitlines():
        event = json.loads(line)
        if event['type'] == 'session_meta': meta = event['payload']
        if event['type'] == 'turn_context': context = event['payload']
        if event['type'] == 'event_msg' and event['payload'].get('type') in ('task_started', 'task_complete', 'turn_aborted'): last = event['payload']
    if not meta or meta.get('id') != os.environ.get('CODEX_THREAD_ID') or not context or context.get('model') != 'gpt-6.2-sol' or context.get('effort') not in ('medium', 'high') or not last or last['type'] != 'task_started':
        raise ValueError('dispatch-current-orchestrator-required')
    body = json.loads(envelope['body_json'])
    if body.get('model') not in MODELS or body.get('tools') or body.get('previous_response_id'):
        raise ValueError('provider-route-denied')
    if body.get('stream') is not True or not 1 <= body.get('max_output_tokens', 0) <= 32768:
        raise ValueError('provider-bounds-invalid')
    if body.get('reasoning') != {'effort': 'high'}:
        raise ValueError('provider-effort-denied')
    token = key()
    if not token:
        raise ValueError('deepseek-key-missing')
    # No automatic budget/token doubling from the old interactive launcher.
    if m.peak():
        raise ValueError('existing-peak-block')
    ledger = m.Ledger()
    ceiling = c['budgets_usd']['flash-high' if body['model'] == 'deepseek-flash' else 'pro-high']
    run = ledger.new_run(m.micro(ceiling))
    began = m.utcnow()
    ident = ledger.reserve(run, m.estimate(c, body['model'], body, body['max_output_tokens']), c,
        [m.day(began), m.day(began + dt.timedelta(days=1))])
    RECEIPT.update(status='reserved', budget_request=ident)
    persist_receipt(ticket_id)
    if m.peak():
        ledger.release(ident)
        RECEIPT.update(status='released-before-dispatch')
        persist_receipt(ticket_id)
        raise ValueError('existing-peak-block')
    # Bound real progress independently from the life of the connection.
    # After the final event, only the existing ledger settles the reservation.
    deadline = StreamDeadline(body['model'])
    def observe(ident, status):
        RECEIPT.update(response_id=ident, response_status=status)
        deadline.acknowledge()
        RECEIPT['timing'] = deadline.metrics()
        persist_receipt(ticket_id)

    def progress():
        deadline.progress()
        if deadline.deltas == 1:
            RECEIPT['timing'] = deadline.metrics()
            persist_receipt(ticket_id)

    try:
        signal.signal(signal.SIGALRM, deadline.expire)
        deadline.arm()
        try:
            response = transport('responses', token, body, progress, observe)
            deadline.check()
        finally:
            signal.setitimer(signal.ITIMER_REAL, 0)
        RECEIPT.update(response_id=response['id'], response_status=response['status'], timing=deadline.metrics())
        ended = m.utcnow()
        usage = response['usage']
        actual = max(m.cost(c, body['model'], usage, began), m.cost(c, body['model'], usage, ended))
        ledger.settle(ident, actual, list(dict.fromkeys([m.day(began), m.day(ended)])))
        # Even malformed/incomplete results carry billable usage, recorded before parsing.
        RECEIPT.update(status='settled', cost_micro_usd=actual)
        persist_receipt(ticket_id)
        return {**RECEIPT, 'response': response}
    except BaseException as error:
        ledger.mark_unknown(ident)
        RECEIPT.update(status='unknown-reservation-retained', transport_error=transport_error(error),
                       timing=deadline.metrics())
        persist_receipt(ticket_id)
        raise


if __name__ == '__main__':
    try:
        print(json.dumps(main()))
    except BaseException as error:
        # Never print provider text, inputs, credentials or a traceback.
        print(json.dumps({**RECEIPT, 'error': type(error).__name__}))
        sys.exit(1)
