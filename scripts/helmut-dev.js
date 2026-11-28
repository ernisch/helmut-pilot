#!/usr/bin/env node
'use strict';
// Explicit new-session launcher. Existing sessions and global config stay untouched.
const cp = require('child_process');
const h = require('./helmut-hybrid');
function launch(argv, env = process.env, spawn = cp.spawnSync) {
  const [mode, effort = 'medium', ...rest] = argv;
  if (!['openai', 'hybrid'].includes(mode) || !['medium', 'high'].includes(effort) || rest.length) {
    throw new Error('usage: node scripts/helmut-dev.js <openai|hybrid> [medium|high]');
  }
  if (env.CODEX_THREAD_ID || env.HELMUT_AGENT_ROLE) throw new Error('nested-codex-start-denied');
  if (mode === 'hybrid' && h.mode().mode !== 'hybrid') throw new Error('hybrid-not-activated');
  // OpenAI-only means an explicit mode switch; no inference or fallback is performed here.
  if (mode === 'openai') {
    const result = spawn(process.execPath, [require('path').join(__dirname, 'helmut-hybrid.js'), 'openai'], { env, stdio: 'inherit' });
    if (result.error || result.status !== 0) throw new Error('openai-mode-switch-failed');
  }
  const instructions = 'HELMUT development orchestrator: GPT-6.2 Sol. Routine coordination Medium; ' +
    'security, architecture and final approval High. Do not silently change effort. Follow AGENTS.md and CLAUDE.md. ' +
    (mode === 'hybrid' ? 'Delegate bounded technical work only through scripts/helmut-hybrid.js. ' +
      'Never use legacy helmut-router or helmut-deepseek. Workers cannot initiate agents. ' +
      'Assess compact receipts and decisive evidence; do not repeat delegated implementation. ' : 'OpenAI-only development; do not dispatch DeepSeek. ') +
    'No additional paid OpenAI API calls. Never claim model identity or credit balance without actual telemetry.';
  const childEnv = { ...env };
  delete childEnv.OPENAI_API_KEY;
  delete childEnv.DEEPSEEK_API_KEY;
  return spawn('codex', ['--model', h.ORCHESTRATOR, '-c', 'model_provider="openai"',
    '-c', 'model_reasoning_effort=' + JSON.stringify(effort), '-c', 'forced_login_method="chatgpt"',
    '-c', 'developer_instructions=' + JSON.stringify(instructions)], {
    cwd: h.ROOT, env: childEnv, stdio: 'inherit',
  });
}
if (require.main === module) {
  try { const r = launch(process.argv.slice(2)); if (r.error) throw r.error; process.exitCode = r.status ?? 1; }
  catch (e) { process.stderr.write('[helmut-dev] ' + e.message + '\n'); process.exitCode = 1; }
}
module.exports = { launch };
