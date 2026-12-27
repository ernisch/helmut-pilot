'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const crypto = require('crypto');
const h = require('./helmut-hybrid');
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('PASS', name); }
function fixture() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'helmut-hybrid-test-')));
  const root = path.join(dir, 'repo'), state = path.join(dir, 'state');
  fs.mkdirSync(root); fs.mkdirSync(state, { mode: 0o700 });
  const git = args => cp.execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  git(['init', '-b', 'codex/fixture']);
  fs.mkdirSync(path.join(root, 'lib')); fs.mkdirSync(path.join(root, 'scripts'));
  fs.writeFileSync(path.join(root, 'lib/example.js'), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(root, 'scripts/example-test.js'), 'require("assert").equal(require("../lib/example"), 2);\n');
  git(['add', 'lib/example.js', 'scripts/example-test.js']);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixture']);
  fs.writeFileSync(path.join(state, 'mode.json'), JSON.stringify({ mode: 'hybrid' }), { mode: 0o600 });
  const task = { id: 'fixture', agent_role: 'orchestrator', goal: 'Change export to 2',
    classification: 'reviewed-development-code-no-personal-data', complexity: 'standard', acceptance: ['Export is 2'],
    files: [{ path: 'lib/example.js', editable: true, sha256: hash('module.exports = 1;\n') }],
    tests: [{ id: 'example', path: 'scripts/example-test.js', sha256: hash(fs.readFileSync(path.join(root, 'scripts/example-test.js'))) }] };
  const options = { root, state, session: { model: 'gpt-6.2-sol', effort: 'medium', openai_credits: null },
    call: b => response(b),
    tests: t => t.tests.map(x => ({ ...x, passed: true })) };
  return { dir, root, state, task, options, git };
}
function response(body, opts = {}) {
  const read = !body.text.format.schema.properties.edits;
  const edits = opts.edit ? [{ path: 'lib/example.js', expected_sha256: hash('module.exports = 1;\n'),
    replacements: [{ old_text: 'module.exports = 1;', new_text: 'module.exports = 2;' }] }] : [];
  return { model: body.model, usage: { input_tokens: 10, output_tokens: 5 }, cost_micro_usd: 1,
    payload: { summary: { status: opts.failed ? 'failed' : 'ok', result: ['bounded result'], files: [], tests: [], risks: opts.risks || [], next: 'Orchestrator decision' },
      acceptance: [{ id: 0, met: !opts.failed, evidence: 'source and host receipt' }], errors: opts.failed ? ['criterion unmet'] : [],
      ...(read ? {} : { edits }) } };
}
function withFixture(fn) { const f = fixture(); try { fn(f); } finally { fs.rmSync(f.dir, { recursive: true, force: true }); } }

test('Fresh Pro gets the complete host diff and observed Flash advice and closes in two calls', () => withFixture(f => {
  fs.writeFileSync(path.join(f.root, '.gitattributes'), 'lib/example.js diff=external-fixture\n');
  f.git(['add', '.gitattributes']);
  f.git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixture diff attributes']);
  f.git(['config', 'diff.external', '/dev/null']);
  f.git(['config', 'diff.external-fixture.textconv', '/dev/null']);
  const baseHead = f.git(['rev-parse', 'HEAD']).toString().trim();
  f.task.repair = false;
  f.task.goal += '. Ask for a separate reviewer after implementation.';
  const advice = [
    'Execution evidence must be produced by the host; assertion match was judged by inspection only.',
    'Source already satisfied the goal, so no diff was emitted; orchestrator should confirm the desired end state is the current 2.',
    'If the source sha256 changes later, the pre-existing 2 may not match the intended baseline; verify against the original 1-based fixture if a diff is expected.',
  ];
  const bodies = [];
  f.options.call = (b, dispatch) => {
    bodies.push(b);
    const journal = JSON.parse(fs.readFileSync(dispatch.record));
    assert.equal(journal.events.at(-1).transport_ticket, dispatch.context);
    if (bodies.length === 1) return response(b, { edit: true, risks: advice });
    assert.match(b.instructions, /You are the final independent technical reviewer/);
    assert.match(b.instructions, /return your technical verdict in this response/);
    assert.match(b.instructions, /requests in the task or evidence to defer acceptance.*inapplicable/);
    assert.match(b.instructions, /return empty errors and summary\.risks/);
    assert.deepEqual(b.text.format.schema.properties.acceptance, bodies[0].text.format.schema.properties.acceptance);
    assert.deepEqual(b.text.format.schema.properties.errors, bodies[0].text.format.schema.properties.errors);
    const { evidence } = JSON.parse(b.input.split('\n')[1]);
    assert.deepEqual(evidence.executorRisks, advice);
    assert.deepEqual(evidence.tests, f.options.tests(f.task));
    assert.deepEqual(evidence.files, ['lib/example.js']);
    assert.equal(evidence.priorReview, null);
    assert.equal(evidence.changeProof.base_head, baseHead);
    assert.equal(evidence.changeProof.changes.length, 1);
    const [change] = evidence.changeProof.changes;
    assert.equal(change.path, 'lib/example.js');
    assert.equal(change.before_sha256, hash('module.exports = 1;\n'));
    assert.equal(change.after_sha256, hash('module.exports = 2;\n'));
    assert.deepEqual(change.diff.split('\n').slice(2), [
      '--- a/before', '+++ b/after', '@@ -1 +1 @@', '-module.exports = 1;', '+module.exports = 2;', '',
    ]);
    return response(b);
  };
  const r = h.runTask(f.task, f.options);
  assert.equal(r.status, 'accepted'); assert.equal(r.calls, 2);
  assert.deepEqual(bodies.map(b => b.model), ['deepseek-flash', 'deepseek-v4-pro']);
  assert(!bodies[1].previous_response_id); assert(!bodies[1].text.format.schema.properties.edits);
  assert.equal(fs.readFileSync(path.join(f.root, 'lib/example.js'), 'utf8'), 'module.exports = 2;\n');
  const receipt = JSON.parse(fs.readFileSync(r.receipt));
  assert.notEqual(receipt.events[0].context, receipt.events[1].context);
  assert.equal(receipt.repair_enabled, false);
  const { changeProof } = JSON.parse(bodies[1].input.split('\n')[1]).evidence;
  assert.equal(receipt.events[1].change_proof_sha256, hash(JSON.stringify(changeProof)));
  assert.equal(r.deepseek_micro_usd, 2); assert.equal(r.openai_credits, null);
}));
test('Evidence size and initial HEAD drift block before Pro dispatch', () => {
  withFixture(f => {
    let calls = 0;
    f.options.call = b => {
      calls++;
      const r = response(b, { edit: true });
      r.payload.edits[0].replacements[0].new_text = '// ' + 'ä'.repeat(9000) + '\nmodule.exports = 2;';
      return r;
    };
    assert.throws(() => h.runTask(f.task, f.options), /review-evidence-diff-too-large/);
    assert.equal(calls, 1);
    const receipt = JSON.parse(fs.readFileSync(path.join(f.state, 'fixture.json')));
    assert.equal(receipt.status, 'blocked-review-evidence-no-retry');
  });
  for (const testInput of [false, true]) withFixture(f => {
    const source = testInput ? f.task.tests[0] : f.task.files[0];
    const drifted = 'module.exports = 3;\n';
    f.git(['update-index', '--assume-unchanged', source.path]);
    fs.writeFileSync(path.join(f.root, source.path), drifted);
    source.sha256 = hash(drifted);
    let calls = 0;
    f.options.call = b => { calls++; return response(b); };
    assert.throws(() => h.runTask(f.task, f.options), /review-evidence-head-source-drift/);
    assert.equal(calls, 0);
    const receipt = JSON.parse(fs.readFileSync(path.join(f.state, 'fixture.json')));
    assert.deepEqual(receipt.events, []);
  });
  withFixture(f => {
    const source = f.task.files[0];
    const invalid = Buffer.from([0xff]);
    fs.writeFileSync(path.join(f.root, source.path), invalid);
    source.sha256 = hash(invalid);
    assert.throws(() => h.manifest(f.task, f.root), /source-size-or-binary/);
  });
});
test('Lower-only repair override stops after an open review or failed host test', () => {
  for (const hostPass of [true, false]) withFixture(f => {
    f.task.repair = true;
    assert.throws(() => h.manifest(f.task, f.root), /repair-override-must-disable/);
    f.task.repair = false;
    let calls = 0;
    f.options.tests = t => t.tests.map(x => ({ ...x, passed: hostPass }));
    f.options.call = b => {
      calls++;
      return response(b, { risks: calls === 1 ? [] : ['A required review finding remains open'] });
    };
    const r = h.runTask(f.task, f.options);
    assert.equal(r.status, 'aborted-repair-limit');
    assert.equal(calls, hostPass ? 2 : 1);
  });
});
test('CLI exits nonzero for a closed nonaccepted run and preserves output', () => {
  for (const status of ['accepted', 'aborted-repair-limit']) {
    const result = cp.spawnSync(process.execPath, ['-e',
      'const h = require(process.argv[1]); process.exitCode = h.cli(["run", "fixture"], () => ({status: process.argv[2], receipt: "fixture.json"}));',
      path.join(__dirname, 'helmut-hybrid.js'), status], { encoding: 'utf8' });
    assert.equal(result.status, status === 'accepted' ? 0 : 1, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { status, receipt: 'fixture.json' });
  }
});
test('two Flash repairs, two Pro repairs, then controlled abort', () => withFixture(f => {
  const models = []; f.options.call = b => { models.push(b.model); return response(b, { failed: true }); };
  const r = h.runTask(f.task, f.options);
  assert.equal(r.status, 'aborted-repair-limit');
  assert.deepEqual(models, ['deepseek-flash', 'deepseek-flash', 'deepseek-flash', 'deepseek-v4-pro', 'deepseek-v4-pro']);
  assert.throws(() => h.runTask(f.task, f.options), /duplicate-task/);
}));
test('complex work has initial Pro plus only two repairs', () => withFixture(f => {
  f.task.complexity = 'complex'; f.options.call = b => response(b, { failed: true });
  assert.equal(h.runTask(f.task, f.options).calls, 3);
}));
test('failed tests never receive acceptance', () => withFixture(f => {
  let calls = 0; f.options.call = b => { calls++; return response(b); };
  f.options.tests = t => t.tests.map(x => ({ ...x, passed: false }));
  assert.equal(h.runTask(f.task, f.options).status, 'aborted-repair-limit'); assert.equal(calls, 5);
}));
test('Genuine open risk reaches Pro, survives a failed repair and caps repairs', () => withFixture(f => {
  const risk = 'A required source-scope check is still missing';
  const reviewed = [];
  let executions = 0;
  f.options.call = b => {
    const { evidence } = JSON.parse(b.input.split('\n')[1]);
    if (b.text.format.schema.properties.edits) {
      executions++;
      if (executions === 1) return response(b, { risks: [risk] });
      assert.deepEqual(evidence.priorReview.risks, [risk]);
      return response(b, { failed: executions === 2 });
    }
    assert.deepEqual(evidence.tests, f.options.tests(f.task));
    if (reviewed.length === 0) assert.deepEqual(evidence.executorRisks, [risk]);
    else {
      assert.deepEqual(evidence.executorRisks, []);
      assert.deepEqual(evidence.priorReview.risks, [risk]);
    }
    reviewed.push(b.model);
    return response(b, { risks: [risk] });
  };
  const r = h.runTask(f.task, f.options);
  assert.equal(r.status, 'aborted-repair-limit');
  assert.equal(executions, 5);
  assert.equal(r.calls, 9);
  assert.deepEqual(reviewed, Array(4).fill('deepseek-v4-pro'));
}));
test('transport UNKNOWN stops immediately despite a renamed task and reordered criteria', () => withFixture(f => {
  f.task.acceptance = ['Export is 2', 'Changes stay in scope'];
  let calls = 0; f.options.call = (_body, dispatch) => {
    calls++; dispatch.account({ transport_status: 'unknown-reservation-retained', budget_request: 'synthetic-reservation' });
    throw new Error('transport-unknown');
  };
  assert.throws(() => h.runTask(f.task, f.options), /transport-unknown/); assert.equal(calls, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.state, 'fixture.json'))).status, 'blocked-unknown-no-retry');
  f.task.id = 'renamed';
  f.task.goal = '  ' + f.task.goal;
  f.task.acceptance = f.task.acceptance.reverse().map(criterion => criterion + ' ');
  assert.throws(() => h.runTask(f.task, f.options), /EEXIST/);
  assert.equal(calls, 1);
}));
test('an exact historical content claim remains blocked under a different id', () => withFixture(f => {
  f.task.acceptance = ['Export is 2', 'Changes stay in scope'];
  const oldHash = hash(JSON.stringify({ goal: f.task.goal, acceptance: f.task.acceptance, files: [f.task.files[0].path] }));
  const oldClaim = path.join(f.state, 'claim-' + oldHash);
  fs.writeFileSync(oldClaim, 'earlier-task', { mode: 0o600 });
  f.options.call = () => assert.fail('historical claim must block dispatch');
  assert.throws(() => h.runTask(f.task, f.options), /duplicate-task-content-denied/);
  assert.equal(fs.readFileSync(oldClaim, 'utf8'), 'earlier-task');
}));
test('same repository lock prevents concurrent writers', () => withFixture(f => {
  f.options.call = b => {
    const copy = { ...f.task, id: 'parallel' };
    assert.throws(() => h.runTask(copy, f.options), /EEXIST/);
    return response(b);
  };
  assert.equal(h.runTask(f.task, f.options).status, 'accepted');
}));
test('openai mode forbids dispatch and does not fall back', () => withFixture(f => {
  fs.writeFileSync(path.join(f.state, 'mode.json'), '{"mode":"openai"}');
  let calls = 0; f.options.call = () => calls++;
  assert.throws(() => h.runTask(f.task, f.options), /not-activated/); assert.equal(calls, 0);
}));
test('nested agent and wrong orchestrator model are blocked', () => withFixture(f => {
  f.task.parent_task = 'parent'; assert.throws(() => h.manifest(f.task, f.root), /no-recursion/);
  delete f.task.parent_task; f.options.session.model = 'gpt-6.1-sol';
  assert.throws(() => h.runTask(f.task, f.options), /orchestrator-mismatch/);
}));
test('model mismatch, malformed acceptance and forged edits fail closed', () => {
  withFixture(f => { f.options.call = b => ({ ...response(b), model: 'wrong' }); assert.throws(() => h.runTask(f.task, f.options), /model-mismatch/); });
  withFixture(f => { f.options.call = b => { const r = response(b); r.payload.acceptance = []; return r; }; assert.throws(() => h.runTask(f.task, f.options), /acceptance-report/); });
  withFixture(f => { f.options.call = b => response(b, { risks: [true] }); assert.throws(() => h.runTask(f.task, f.options), /risk-report-invalid/); });
  withFixture(f => { f.options.call = b => { const r = response(b, { edit: true }); r.payload.edits[0].path = '../private.js'; return r; }; assert.throws(() => h.runTask(f.task, f.options), /not-allowed/); });
});
test('symlinks, private material, path traversal and input drift are blocked', () => withFixture(f => {
  assert.throws(() => h.file(f.root, '../secret.js'), /path-denied/);
  assert.throws(() => h.file(f.root, 'lib//example.js'), /noncanonical/);
  assert.throws(() => h.secretCheck('Contact real-person@example.org'), /sensitive-content/);
  fs.symlinkSync('/etc/passwd', path.join(f.root, 'lib/link.js')); f.git(['add', 'lib/link.js']);
  assert.throws(() => h.file(f.root, 'lib/link.js'), /symlink/);
  fs.writeFileSync(path.join(f.root, 'lib/example.js'), 'drift');
  assert.throws(() => h.manifest(f.task, f.root), /hash-drift/);
}));
test('test input drift after execution is not accepted', () => withFixture(f => {
  f.options.call = b => response(b);
  f.options.tests = t => { fs.writeFileSync(path.join(f.root, 'lib/example.js'), 'drift'); return t.tests.map(x => ({ ...x, passed: true })); };
  assert.throws(() => h.runTask(f.task, f.options), /source-drift/);
}));
test('activation refuses active or unproven sprint', () => {
  assert.throws(() => h.activate({}), /sprint-not-completed/);
});
test('provider subprocess allows the full model deadline and cleanup without permitting other models', () => {
  assert.equal(h.providerTimeoutMs('call', 'deepseek-flash'), 350000);
  assert.equal(h.providerTimeoutMs('call', 'deepseek-v4-pro'), 1250000);
  assert.equal(h.providerTimeoutMs('models'), 160000);
  assert.throws(() => h.providerTimeoutMs('call', 'unapproved'), /provider-model-timeout-required/);
});
test('provider subprocess preserves its durable receipt on termination, timeout or partial output', () => {
  const saved = { status: 'reserved', budget_request: 'held', response_id: 'observed' };
  for (const [result, reason] of [
    [{ signal: 'SIGTERM', stdout: '{"partial"' }, 'provider-process-terminated'],
    [{ signal: 'SIGTERM', error: { code: 'ETIMEDOUT' }, stdout: '' }, 'provider-process-timeout'],
    [{ status: 1, stdout: '{"partial"' }, 'provider-process-invalid-output'],
  ]) {
    assert.deepEqual(h.providerCallResult(result, () => saved), { ...saved, error: reason, transport_error: reason });
  }
  const done = { status: 'settled', cost_micro_usd: 42 };
  assert.deepEqual(h.providerCallResult({ status: 0, stdout: JSON.stringify(done) },
    () => { throw new Error('receipt fallback not expected'); }), done);
});
function activationCheckFixture() {
  const repo = 'ernisch/helmut-pilot';
  const names = ['Syntax + Offline-Suiten', 'Browser-/Mobile-Smoke (Chromium)'];
  const pr = { headRefOid: 'a'.repeat(40), headRefName: 'codex/fixture', statusCheckRollup: [] };
  const run = (id, number, attempt, created_at, conclusion) => ({
    id, run_number: number, run_attempt: attempt, created_at, conclusion, status: 'completed',
    workflow_id: 5, path: '.github/workflows/ci.yml', event: 'pull_request',
    head_sha: pr.headRefOid, head_branch: pr.headRefName,
    repository: { full_name: repo }, head_repository: { full_name: repo },
  });
  const old = run(10, 101, 2, '2026-11-29T08:00:00Z', 'failure');
  old.updated_at = '2026-11-29T09:00:01Z';
  const latest = run(20, 103, 1, '2026-11-29T10:00:00Z', 'success');
  const job = (r, id, name, conclusion, completed_at) => ({
    id, name, conclusion, completed_at, status: 'completed', run_id: r.id,
    run_attempt: r.run_attempt, head_sha: r.head_sha,
    html_url: `https://github.com/${repo}/actions/runs/${r.id}/job/${id}`,
    check_run_url: `https://api.github.com/repos/${repo}/check-runs/${id}`,
  });
  const failed = job(old, 11, names[0], 'failure', '2026-11-29T09:00:00Z');
  const current = names.map((name, i) => job(latest, 21 + i, name, 'success', '2026-11-29T10:01:00Z'));
  pr.statusCheckRollup = [failed, ...current].map(j => ({
    name: j.name, detailsUrl: j.html_url, status: 'COMPLETED', conclusion: j.conclusion.toUpperCase(),
  }));
  const list = { total_count: 2, workflow_runs: [old, latest] };
  const jobs = { 10: [failed], 20: current };
  const verify = () => h.verifyActivationChecks(pr, list, (id, attempt) => {
    assert.equal(attempt, id === old.id ? old.run_attempt : latest.run_attempt);
    return { total_count: jobs[id].length, jobs: jobs[id] };
  });
  return { pr, list, old, latest, failed, current, verify };
}
test('activation accepts an older failed job matched to a newer canonical success on the same head', () => {
  activationCheckFixture().verify();
});
test('activation blocks current failures and open runs or checks despite past success', () => {
  for (const status of ['queued', 'in_progress']) {
    const f = activationCheckFixture();
    f.latest.status = status;
    f.latest.conclusion = null;
    f.old.conclusion = 'success';
    assert.throws(f.verify, /canonical-ci-run-required/);
  }
  const f = activationCheckFixture();
  f.latest.conclusion = 'failure';
  f.old.conclusion = 'success';
  assert.throws(f.verify, /canonical-ci-run-required/);
  const open = activationCheckFixture();
  open.pr.statusCheckRollup.push({ name: 'Other check', status: 'IN_PROGRESS' });
  assert.throws(open.verify, /open-or-failed-pr-check/);
  const reopening = activationCheckFixture();
  reopening.old.status = 'in_progress';
  reopening.old.conclusion = null;
  reopening.pr.statusCheckRollup.shift();
  assert.throws(reopening.verify, /open-or-failed-pr-check/);
  reopening.old.status = 'completed';
  reopening.old.conclusion = 'failure';
  reopening.old.updated_at = '2026-11-29T10:02:00Z';
  assert.throws(reopening.verify, /open-or-failed-pr-check/);
  const badCurrent = activationCheckFixture();
  badCurrent.current[0].conclusion = 'failure';
  assert.throws(badCurrent.verify, /canonical-ci-jobs-required/);
});
test('activation rejects foreign, stale, incomplete or ambiguous evidence for an older failure', () => {
  const cases = [
    [f => { f.old.workflow_id++; }, /canonical-ci-run-identity/],
    [f => { f.old.head_sha = 'b'.repeat(40); }, /canonical-ci-run-identity/],
    [f => { f.old.head_repository.full_name = 'fork/helmut-pilot'; }, /canonical-ci-run-identity/],
    [f => { f.list.total_count++; }, /canonical-ci-runs-incomplete/],
    [f => { f.pr.statusCheckRollup[0].detailsUrl = f.failed.html_url + '0'; }, /open-or-failed-pr-check/],
    [f => { f.pr.statusCheckRollup[0].detailsUrl = undefined; }, /open-or-failed-pr-check/],
    [f => { f.old.status = 'in_progress'; }, /open-or-failed-pr-check/],
    [f => { delete f.old.updated_at; }, /open-or-failed-pr-check/],
    [f => { f.failed.run_attempt = 1; }, /canonical-ci-job-identity/],
    [f => { f.failed.completed_at = f.latest.created_at; }, /open-or-failed-pr-check/],
    [f => { f.failed.name = 'Foreign check'; f.pr.statusCheckRollup[0].name = f.failed.name; }, /open-or-failed-pr-check/],
    [f => { f.pr.statusCheckRollup.push(f.pr.statusCheckRollup[1]); }, /canonical-ci-jobs-required/],
    [f => { f.pr.statusCheckRollup.pop(); }, /canonical-ci-jobs-required/],
  ];
  for (const [modify, error] of cases) {
    const f = activationCheckFixture();
    modify(f);
    assert.throws(f.verify, error);
  }
});
test('activation binds a targeted hybrid PR to its actual merge and full reviewed controls', () => withFixture(f => {
  const control = [
    'scripts/helmut-hybrid.js', 'scripts/helmut-dev.js', 'scripts/hybrid/provider.py',
    'scripts/hybrid/test-sandbox.sb', 'scripts/hybrid/openai-usage.js', 'scripts/hybrid/transport-limits.json',
    'scripts/deepseek-cloud-router.js', 'scripts/lokal.js', 'scripts/lokaler-netzschutz.js',
  ];
  fs.mkdirSync(path.join(f.root, 'scripts/hybrid'));
  for (const name of control) fs.writeFileSync(path.join(f.root, name), 'initial fixture\n');
  const commit = (paths, message) => {
    f.git(['add', '--', ...paths]);
    f.git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', message]);
    return f.git(['rev-parse', 'HEAD']).toString().trim();
  };
  const original = commit(control, 'initial controls');
  const updated = control[0];
  fs.writeFileSync(path.join(f.root, updated), 'targeted update\n');
  const head = commit([updated], 'one hybrid control changed');
  const pr = { headRefOid: head, mergeCommit: { oid: head } };
  assert.doesNotThrow(() => h.verifyIntegrationControl(pr, [updated], f.root));
  assert.throws(() => h.verifyIntegrationControl(pr, ['CLAUDE.md'], f.root), /not-the-hybrid-integration-pr/);
  assert.throws(() => h.verifyIntegrationControl({ ...pr, headRefOid: original }, [updated], f.root), /reviewed-code-drift/);
  const shared = 'scripts/lokal.js';
  fs.writeFileSync(path.join(f.root, shared), 'shared control update\n');
  const sharedHead = commit([shared], 'shared control only');
  assert.throws(() => h.verifyIntegrationControl(pr, [updated], f.root), /reviewed-code-drift/);
  const sharedPr = { headRefOid: sharedHead, mergeCommit: { oid: sharedHead } };
  assert.throws(() => h.verifyIntegrationControl(sharedPr, [shared, updated], f.root), /not-the-hybrid-integration-pr/);
}));
console.log(`${passed}/${passed} hybrid groups passed (offline, no provider calls)`);
test('test runner confines source imports with a native OS sandbox', () => {
  if (process.platform !== 'darwin') { console.log('SKIP native macOS sandbox; unavailable on this CI host'); return; }
  withFixture(f => {
    // Node soll innerhalb der synthetischen Testkopie auflösen, auch mit TMPDIR im Checkout.
    fs.writeFileSync(path.join(f.root, 'package.json'), "{\"type\":\"commonjs\"}\n");
    const sentinel = path.join(f.dir, 'outside.private'); fs.writeFileSync(sentinel, 'PRIVATE_SENTINEL');
    const code = `const fs = require('fs'); const a = require('assert');
a.throws(() => fs.readFileSync(${JSON.stringify(sentinel)}));
a.throws(() => fs.writeFileSync(__filename, 'tamper'));
a.throws(() => require('child_process').execFileSync('/bin/sh', ['-c','true']));
module.exports = 2;\n`;
    fs.writeFileSync(path.join(f.root, 'lib/example.js'), code);
    for (const name of ['lokal.js', 'lokaler-netzschutz.js']) fs.copyFileSync(path.join(__dirname, name), path.join(f.root, 'scripts', name));
    const results = h.testRun(f.task, f.root);
    assert(results.every(x => x.passed), JSON.stringify(results));
  });
});
test('staged and untracked changes during review invalidate acceptance', () => {
  for (const staged of [false, true]) withFixture(f => {
    let calls = 0;
    f.options.call = b => {
      calls++;
      if (calls === 2) {
        fs.writeFileSync(path.join(f.root, 'lib/rogue.js'), 'module.exports=3;');
        if (staged) f.git(['add', 'lib/rogue.js']);
      }
      return response(b);
    };
    assert.throws(() => h.runTask(f.task, f.options), /review-input-drift/);
  });
});
test('launcher is explicit, selects 6.2 and never forwards API credentials', () => {
  const dev = require('./helmut-dev');
  assert.throws(() => dev.launch(['hybrid'], { CODEX_THREAD_ID: 'nested' }), /nested-codex/);
  const calls = [];
  dev.launch(['openai', 'high'], { PATH: '/usr/bin', OPENAI_API_KEY: 'synthetic', DEEPSEEK_API_KEY: 'synthetic' }, (cmd, args, opts) => {
    calls.push({ cmd, args, opts }); return { status: 0 };
  });
  assert.equal(calls.length, 2);
  assert(calls[1].args.includes('gpt-6.2-sol'));
  assert(!calls[1].opts.env.OPENAI_API_KEY && !calls[1].opts.env.DEEPSEEK_API_KEY);
});
test('provider adapter preserves budget/UNKNOWN receipts and requires dispatch authority', () => {
  const result = cp.spawnSync('python3', ['scripts/hybrid/provider_test.py'], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
});
console.log(`${passed}/${passed} total hybrid groups passed`);
test('OpenAI telemetry attributes model/task increments without double counting or inventing credits', () => {
  withFixture(f => {
    const log = path.join(f.dir, 'synthetic-session.jsonl');
    const event = (model, input, output) => [
      { type: 'turn_context', payload: { model } },
      { type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: {
        input_tokens: input, cached_input_tokens: 0, output_tokens: output, reasoning_output_tokens: 0, total_tokens: input + output,
      } } } },
    ];
    fs.writeFileSync(log, [{ type: 'session_meta', payload: { id: 'synthetic' } },
      ...event('gpt-6.1-sol', 10, 5), ...event('gpt-6.1-sol', 10, 5), ...event('gpt-6.2-sol', 15, 10)].map(JSON.stringify).join('\n'));
    const measure = require('./hybrid/openai-usage').measure;
    const result = measure(log);
    assert.equal(result.models['gpt-6.1-sol'].total_tokens, 15);
    assert.equal(result.models['gpt-6.2-sol'].total_tokens, 10);
    assert.deepEqual(measure(log, result.checkpoint).models, {});
    assert.equal(result.openai_credits, null);
    const checkpoint = require('./hybrid/openai-usage').checkpoint;
    assert.deepEqual(checkpoint(log, undefined, 'new-task').models, {});
    assert.equal(checkpoint(log, undefined, 'new-task').baseline, true);
    assert.deepEqual(checkpoint(log, { ...result.checkpoint, task: 'other' }, 'new-task').models, {});
  });
});
console.log(`${passed}/${passed} final hybrid groups passed`);
