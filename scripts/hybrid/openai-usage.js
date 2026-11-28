'use strict';
const fs = require('fs');
const METRICS = ['input_tokens', 'cached_input_tokens', 'output_tokens', 'reasoning_output_tokens', 'total_tokens'];
// Local Codex token telemetry is not a credit invoice. Attribute only observed
// cumulative increments; repeated quota/usage events must not count twice.
function measure(log, checkpoint = { total_tokens: 0 }) {
  let context, meta, previous = Object.fromEntries(METRICS.map(k => [k, checkpoint[k] || 0]));
  const models = {};
  for (const line of fs.readFileSync(log, 'utf8').trim().split('\n')) {
    const e = JSON.parse(line);
    if (e.type === 'session_meta') meta = e.payload;
    if (e.type === 'turn_context') context = e.payload;
    const usage = e.type === 'event_msg' && e.payload.type === 'token_count' && e.payload.info?.total_token_usage;
    if (!usage || usage.total_tokens <= previous.total_tokens) continue;
    if (!context?.model) throw new Error('usage-model-missing');
    const counters = models[context.model] ||= Object.fromEntries(METRICS.map(k => [k, 0]));
    for (const k of METRICS) {
      if (!Number.isSafeInteger(usage[k] || 0) || (usage[k] || 0) < previous[k]) throw new Error('usage-counter-drift');
      counters[k] += (usage[k] || 0) - previous[k];
    }
    previous = Object.fromEntries(METRICS.map(k => [k, usage[k] || 0]));
  }
  return { session: meta?.id || null, models, checkpoint: previous, openai_credits: null,
    note: 'Observed Codex tokens; credits unavailable. No token-to-credit conversion.' };
}
function checkpoint(log, previous, task) {
  const result = measure(log, previous);
  const baseline = !previous || previous.task !== task;
  return { ...result, models: baseline ? {} : result.models, baseline,
    note: baseline ? 'Baseline only; earlier cumulative tokens remain unattributed.' : result.note };
}
module.exports = { measure, checkpoint };
