"use strict";

// Azure EU Data Zone Standard, Sweden Central, version fest gebunden.
const DEPLOYMENT = "helmut-modelltest-luna6-eu";
const VERSION = "gpt-6-luna-2026-09-22";
const RESPONSES_URL = "https://helmut-openai-eu.services.ai.azure.com/openai/v1/responses";
const MAX_INPUT_TOKENS = 922_000;
const LONG_CONTEXT_THRESHOLD = 272_000;

function kostenMicroUsd(input, output) {
  const [eingabe, ausgabe] = input > LONG_CONTEXT_THRESHOLD ? [24, 90] : [12, 60];
  return Math.ceil((input * eingabe + output * ausgabe) / 100);
}

function gueltigeNutzung(usage) {
  return usage && [usage.input_tokens, usage.output_tokens, usage.total_tokens]
    .every(value => Number.isSafeInteger(value) && value >= 0)
    && usage.total_tokens === usage.input_tokens + usage.output_tokens
    && usage.input_tokens_details?.cached_tokens === 0
    && usage.input_tokens_details?.cache_write_tokens === 0
    && (usage.cache_write_tokens ?? 0) === 0;
}

function gueltigeAntwortId(id) {
  return typeof id === "string" && /^resp_[a-zA-Z0-9_-]{1,140}$/.test(id);
}

function gueltigeAntwort(antwort, bedienteVersion) {
  // Azure kann im Antwortkörper den Deploymentnamen zurückgeben. In diesem
  // Fall muss die Version im Header derselben HTTPS-Antwort exakt passen.
  const modell = antwort?.model;
  const gebunden = (modell === VERSION && bedienteVersion === undefined)
    || (bedienteVersion === VERSION && [VERSION, DEPLOYMENT].includes(modell));
  return gebunden && gueltigeAntwortId(antwort.id) && gueltigeNutzung(antwort.usage);
}

function providerVerstoss(antwort, bedienteVersion) {
  const modell = antwort?.model, usage = antwort?.usage;
  return Boolean((typeof modell === "string" && modell && ![VERSION, "gpt-6-luna", DEPLOYMENT].includes(modell))
    || (bedienteVersion !== undefined && bedienteVersion !== VERSION)
    || [usage?.input_tokens_details?.cached_tokens, usage?.input_tokens_details?.cache_write_tokens, usage?.cache_write_tokens]
      .some(value => Number.isSafeInteger(value) && value > 0));
}

function gueltigerPayload(body, maxOutputTokens) {
  let payload;
  try { payload = JSON.parse(body); } catch { return false; }
  return payload && Object.keys(payload).every(k =>
    ["model", "input", "max_output_tokens", "reasoning", "store", "prompt_cache_options", "text"].includes(k))
    && payload.model === DEPLOYMENT && typeof payload.input === "string" && payload.input.length > 0
    && payload.max_output_tokens === maxOutputTokens && payload.store === false
    && payload.prompt_cache_options?.mode === "explicit" && Object.keys(payload.prompt_cache_options).length === 1
    && ["low", "medium"].includes(payload.reasoning?.effort) && Object.keys(payload.reasoning).length === 1;
}

module.exports = { DEPLOYMENT, VERSION, RESPONSES_URL, MAX_INPUT_TOKENS, kostenMicroUsd, gueltigeNutzung,
  gueltigeAntwort, gueltigeAntwortId, providerVerstoss, gueltigerPayload };
