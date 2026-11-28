#!/usr/bin/env python3
"""Bounded Responses transport; reuse the existing local budget ledger, never codex exec."""
import datetime as dt
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import signal
import ssl
import subprocess
import sys
import urllib.request

ROOT = Path.home() / '.codex-deepseek'
PINS = {
    'budget-runtime.py': 'ab173f983f1effdcb60e03e3652988d5acb61dc0c767f03a905dc69a0a90dcc9',
    'budget.json': '5be7cac87ebd8f2dc87209658004b6391b3f1a4e6e7f5dbbfb28a66dddcfe9f7',
}
MODELS = {'deepseek-flash', 'deepseek-v4-pro'}
STATE = ROOT / 'helmut-hybrid'
RECEIPT = {'status': 'not-dispatched', 'budget_request': None, 'cost_micro_usd': None}


def persist_receipt(ticket_id):
    target = STATE / ('transport-' + ticket_id + '.json')
    temp = target.with_suffix('.tmp')
    with temp.open('x') as output:
        os.chmod(temp, 0o600)
        json.dump(RECEIPT, output)
        output.flush()
        os.fsync(output.fileno())
    os.replace(temp, target)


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


def request(route, token, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request('https://api.deepseek.com/' + route, data=data,
        headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'})
    ctx = ssl.create_default_context(cafile='/etc/ssl/cert.pem')
    # No redirects (authorization must never follow a redirect), proxy, retries or tools.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}),
        urllib.request.HTTPSHandler(context=ctx), NoRedirect())
    with opener.open(req, timeout=120) as response:
        raw = response.read(8 * 1024 * 1024 + 1)
        if len(raw) > 8 * 1024 * 1024:
            raise ValueError('provider-response-bound')
        return json.loads(raw)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError('provider-redirect-denied')


def main():
    action = sys.argv[1]
    m = runtime()
    c = m.config()
    if action == 'status':
        return {'budget': m.Ledger(read_only=True).snapshot(c=c), 'pins': PINS}
    if action == 'models':
        result = request('models', key())
        return {'models': [x for x in result['data'] if x['id'] in MODELS]}
    if action != 'call':
        raise ValueError('provider-action-denied')
    # The orchestrator is the sole caller. Workers get text only, no executable tools.
    activation = json.loads((STATE / 'mode.json').read_text())
    if activation.get('mode') != 'hybrid' or not activation.get('integrated_head'):
        raise ValueError('hybrid-not-activated')
    envelope = json.load(sys.stdin)
    import re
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
    if body.get('stream') is not False or not 1 <= body.get('max_output_tokens', 0) <= 32768:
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
    # The reservation persists even after kill, signal, timeout or unknown network outcome.
    try:
        signal.signal(signal.SIGALRM, lambda *_: (_ for _ in ()).throw(TimeoutError()))
        signal.alarm(150)
        response = request('responses', token, body)
        signal.alarm(0)
        ended = m.utcnow()
        usage = response['usage']
        actual = max(m.cost(c, body['model'], usage, began), m.cost(c, body['model'], usage, ended))
        ledger.settle(ident, actual, list(dict.fromkeys([m.day(began), m.day(ended)])))
        # Even malformed/incomplete results carry billable usage, recorded before parsing.
        RECEIPT.update(status='settled', cost_micro_usd=actual)
        persist_receipt(ticket_id)
        return {**RECEIPT, 'response': response}
    except BaseException:
        ledger.mark_unknown(ident)
        RECEIPT.update(status='unknown-reservation-retained')
        persist_receipt(ticket_id)
        raise


if __name__ == '__main__':
    try:
        print(json.dumps(main()))
    except BaseException as error:
        # Never print provider text, inputs, credentials or a traceback.
        print(json.dumps({**RECEIPT, 'error': type(error).__name__}))
        sys.exit(1)
