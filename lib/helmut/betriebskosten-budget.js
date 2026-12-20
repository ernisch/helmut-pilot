"use strict";

// Expliziter globaler Geldvertrag, optional getrennt von der Profilzulassung. Alte Testvertraege,
// Journale und Reserven bleiben unveraendert. Betraege intern in Mikro-USD.
const crypto = require("node:crypto");
const ENV = "HELMUT_BETRIEBSKOSTENVERTRAG_JSON", KEY = "betriebskostenBudget";
const ZULASSUNG_ENV = "HELMUT_BETRIEBSZULASSUNG_JSON";
const REDAKTION_MAX_MICRO_USD = 500000;
const REDAKTION_TESTDEPLOYMENT = "helmut-briefing-test-mini5";
const REDAKTION_MODELLVERSION = "2025-08-07";
const MODELLVERGLEICH_MAX_MICRO_USD = 1_000_000;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const INPUT_TOKENS = 400000, MAX_OUTPUT_TOKENS = 8000;
// Die versionierte Regel gilt nur für zustandslose GPT-5-mini-Textanfragen.
// JSON-Bytes umfassen Prompt und vollständiges Schema. Bei bytebasierter
// Tokenisierung kann jedes Textbyte im ungünstigsten Fall ein Token sein.
// Der Aufschlag simuliert Provider-Framing. Eine garantierte Obergrenze
// für dieses Framing liegt für die produktive Responses-Route nicht vor.
const ANFRAGERESERVE_VERSION = 1;
const PROVIDER_RAHMEN_TOKENS = 4096;
const EINMALFREIGABE = Object.freeze({
  tag: "2026-11-20",
  vertragsHash: "8c98b2e18ee5dc21c73561bbf5bad2d8cb6c76f8ccd533b3153270bbd7d9a348",
  grenzeMicroUsd: 2000000
});
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const integer = n => Number.isSafeInteger(n) && n >= 0;
function fehler(reason) {
  return Object.assign(new Error(reason), { code: "LLM_BUDGET_EXHAUSTED", reason, kiNichtGesendet: true });
}
function fordere(ok, reason) { if (!ok) throw fehler(`betriebskosten-${reason}`); }
function aktiv(env = process.env) { return Object.hasOwn(env, ENV) || Object.hasOwn(env, ZULASSUNG_ENV); }
function exakt(o, keys) { return o && typeof o === "object" && !Array.isArray(o)
  && Object.keys(o).sort().join() === [...keys].sort().join(); }
// HARTE OBERGRENZEN DES GELDVERTRAGS (Betreiberentscheidung 29.11.2026).
// Der Deckel hebt die zulaessigen Werte von 1/30 auf 2/60 USD an, damit der Durchsatz
// mit dem Nachrichtenzulauf mithaelt und an starken Tagen Luft fuer das Aufholen bleibt.
// Die Grenzen sind bewusst im Code verankert: kein Vertrag und keine Umgebungsvariable
// kann darueber hinausgehen. Eine weitere Erhoehung ist eine neue Betreiberentscheidung
// und braucht wieder eine Aenderung an genau diesen beiden Konstanten.
const DAILY_LIMIT_MAX_USD = 2;
const TOTAL_LIMIT_MAX_USD = 60;
function vertrag(env = process.env) {
  let c;
  try { c = JSON.parse(env[ENV]); } catch { throw fehler("betriebskosten-vertrag-ungueltig"); }
  fordere(exakt(c, ["version", "profileId", "startsAt", "dailyLimitUsd", "totalLimitUsd", "route"])
    && c.version === 1 && typeof c.profileId === "string" && /^[a-z0-9][a-z0-9-]{0,119}$/.test(c.profileId)
    && typeof c.startsAt === "string" && Number.isFinite(Date.parse(c.startsAt))
    && new Date(c.startsAt).toISOString() === c.startsAt
    && integer(c.dailyLimitUsd * 1e6) && c.dailyLimitUsd > 0 && c.dailyLimitUsd <= DAILY_LIMIT_MAX_USD
    && integer(c.totalLimitUsd * 1e6) && c.totalLimitUsd >= c.dailyLimitUsd
    && c.totalLimitUsd <= TOTAL_LIMIT_MAX_USD
    && exakt(c.route, ["provider", "responsesUrl", "model"])
    && c.route.provider === "azure" && ["gpt-5-mini", "gpt-5-mini-eu"].includes(c.route.model), "vertrag-ungueltig");
  const endpoint = require("./azure-endpunkt");
  let url;
  try { url = new URL(c.route.responsesUrl); } catch { throw fehler("betriebskosten-route-ungueltig"); }
  const base = `${url.protocol}//${url.host}`;
  fordere(endpoint.pruefeEndpunkt(base).gueltig && endpoint.baueResponsesUrl(base) === c.route.responsesUrl,
    "route-ungueltig");
  // Kanonische Reihenfolge: eine JSON-Umformatierung erzeugt keinen neuen Vertrag.
  const contract = { version: c.version, profileId: c.profileId, startsAt: c.startsAt,
    dailyLimitUsd: c.dailyLimitUsd, totalLimitUsd: c.totalLimitUsd,
    route: { provider: c.route.provider, responsesUrl: c.route.responsesUrl, model: c.route.model } };
  return { ...contract, contractHash: hash(contract) };
}
// Eine separate Freigabe aendert weder Geldvertragshash noch bestehendes Buch.
// Ohne sie bleibt der streng gebundene Einprofilbetrieb rueckwaertskompatibel.
function zulassung(c, env = process.env) {
  if (!Object.hasOwn(env, ZULASSUNG_ENV)) return null;
  let a;
  try { a = JSON.parse(env[ZULASSUNG_ENV]); } catch { throw fehler("betriebskosten-zulassung-ungueltig"); }
  fordere(exakt(a, ["version", "budgetContractHash", "profileIds"]) && a.version === 1
    && a.budgetContractHash === c.contractHash && Array.isArray(a.profileIds)
    && a.profileIds.length > 0 && a.profileIds.length <= 100
    && a.profileIds.every(id => typeof id === "string" && /^[a-z0-9][a-z0-9-]{0,119}$/.test(id))
    && new Set(a.profileIds).size === a.profileIds.length, "zulassung-ungueltig");
  const canonical = { version: 1, budgetContractHash: a.budgetContractHash, profileIds: [...a.profileIds].sort() };
  return { ...canonical, contractHash: hash(canonical) };
}
function pruefeProfile(c, profiles, env = process.env) {
  fordere(Array.isArray(profiles), "aktive-profile-nicht-lesbar");
  const T = require("./tenant-context"), a = zulassung(c, env);
  // Betrieb 09.12.2026: Ohne Zulassung muss genau cem-ince aktiv sein; mit Zulassung muss die
  // Profilliste exakt zum aktiven Bestand passen. Ein Mandatswechsel ohne gleichzeitig
  // angepasste Zulassung (Vercel UND worker.env) sperrt alle KI-Aufrufe aller Mandate.
  if (!a) {
    const active = profiles.filter(T.isActiveMandate);
    const ids = [...new Set(active.map(p => T.slugifyTenantId(p.id)).filter(Boolean))].sort();
    fordere(ids.length === 1 && ids[0] === c.profileId, "aktive-profile-abweichend");
    return { profileIds: ids, betriebskostenProfileId: c.profileId, zulassungHash: null };
  }
  const V = require("./profile-validation");
  const eligible = profiles.filter(p => T.isActiveMandate(p) && !V.isDisabled(p) && V.validateProfile(p).usable);
  const ids = eligible.map(p => p.id).sort();
  // Eine zusaetzliche aktive zulassungsfaehige Identitaet ist keine stillschweigende
  // Freigabe. Der explizite Zulassungsvertrag muss dem tatsaechlichen Bestand entsprechen.
  fordere(new Set(ids).size === ids.length && JSON.stringify(ids) === JSON.stringify(a.profileIds),
    "aktive-profile-abweichend");
  return { profileIds: ids, betriebskostenProfileId: c.profileId, zulassungHash: a.contractHash };
}
function kosten(input, output) {
  fordere(integer(input) && input <= INPUT_TOKENS && integer(output) && output <= MAX_OUTPUT_TOKENS,
    "token-unbekannt");
  return Math.ceil(input / 2 + output * 4); // Freigegebene Tarifobergrenze der Azure-Route, USD je Mio.
}

function maximaleEingabetokens(booking) {
  const regel = booking.anfragereserve;
  if (regel === undefined) return INPUT_TOKENS;
  fordere(exakt(regel, ["version", "bytes"]) && regel.version === ANFRAGERESERVE_VERSION
    && integer(regel.bytes) && regel.bytes > 0
    && regel.bytes * 2 + PROVIDER_RAHMEN_TOKENS < INPUT_TOKENS, "buch-anfragereserve-ungueltig");
  return regel.bytes * 2 + PROVIDER_RAHMEN_TOKENS;
}

function reserveAusAnfrage(args) {
  if (typeof args.requestBody !== "string") return undefined;
  const body = args.requestBody;
  const admission = require("./synthetik-500-kosten-admission");
  fordere(admission.requestHash(body) === args.actualRequestHash, "anfrage-payload-abweichend");
  const payload = JSON.parse(body);
  fordere(payload?.model === args.model && payload.max_output_tokens === args.maxOutputTokens,
    "anfrage-payload-abweichend");
  try { admission.pruefeRoutePayload(payload); } catch { return undefined; }
  const bytes = Buffer.byteLength(body, "utf8");
  if (bytes * 2 + PROVIDER_RAHMEN_TOKENS >= INPUT_TOKENS) return undefined;
  return { version: ANFRAGERESERVE_VERSION, bytes };
}

const NUTZUNGS_ID_PREFIX = "llm-betrieb-";
function nutzungsId(ticket) {
  return ticket?.anfragereserve && typeof ticket.id === "string" && UUID.test(ticket.id) ? NUTZUNGS_ID_PREFIX + ticket.id : undefined;
}

function nativeUsageGueltig(usage) {
  return usage && integer(usage.input_tokens) && integer(usage.output_tokens)
    && (usage.total_tokens === undefined || usage.total_tokens === usage.input_tokens + usage.output_tokens);
}

function nutzungsIdFuerProtokoll(ticket, usage) {
  const id = nutzungsId(ticket);
  if (!id) return undefined;
  // Ein Telemetrieeintrag ohne native Nutzungswerte bleibt diagnostisch
  // sichtbar, ist jedoch weder für diese noch für eine Altbuchung ein Beleg.
  return nativeUsageGueltig(usage) ? id : id + "-ohne-usage";
}

function kostenFuerBuchung(booking, input, output) {
  fordere(input <= maximaleEingabetokens(booking) && output <= booking.maxOutputTokens, "beleg-ueber-reserve");
  return kosten(input, output);
}

// Der Tageswert gilt auch beim spaeteren Lesen und Abrechnen alter Buchungen.
function tagesgrenzeMicroUsd(c, day) {
  return day === EINMALFREIGABE.tag && c.contractHash === EINMALFREIGABE.vertragsHash
    ? EINMALFREIGABE.grenzeMicroUsd : c.dailyLimitUsd * 1e6;
}
function pruefeAnfrage(c, { meta, model, maxOutputTokens, runtimeRouteSnapshot, actualRequestHash }, now, env = process.env) {
  fordere(now >= c.startsAt, "noch-nicht-gestartet");
  fordere(model === c.route.model && runtimeRouteSnapshot?.provider === c.route.provider
    && runtimeRouteSnapshot.responsesUrl === c.route.responsesUrl && runtimeRouteSnapshot.model === model
    && runtimeRouteSnapshot.authMode === "api-key", "route-abweichend");
  fordere(/^[a-f0-9]{64}$/.test(actualRequestHash || "")
    && integer(maxOutputTokens) && maxOutputTokens > 0 && maxOutputTokens <= MAX_OUTPUT_TOKENS, "anfrage-ungueltig");
  fordere(meta && !meta.budgetExempt && meta.costAdmission == null && meta.costInputVersionHash == null
    && meta._synthetik500ReviewReceipt == null && !meta.pruefaufwandNachweis
    && !require("./testkosten-budget").MANUELLE_RUN_ID.test(String(meta.runId || "")), "testauftrag-gesperrt");
  const admission = zulassung(c, env), ids = admission?.profileIds || [c.profileId];
  const global = meta.politicianId == null && meta.callType === "understanding"
    && meta.pipelineStep === "understanding" && meta.betriebskostenProfileId === c.profileId;
  const personal = ids.includes(meta.politicianId)
    && (["refineBriefingItem", "parliamentAssessment", "helmutAssessment", "lageBriefing"].includes(meta.callType)
      // Nur der quellengepruefte Buero-Generator setzt diesen internen Marker.
      // Freie Kommunikationsprompts bleiben ausserhalb der Betriebsfreigabe.
      || (meta.callType === "communicationDraft" && meta.office === true));
  fordere(global || personal, "profil-oder-aufgabe-gesperrt");
  for (const key of ["profileId", "tenantId", "userId"])
    fordere(meta[key] == null || meta[key] === (admission ? (global ? null : meta.politicianId) : c.profileId),
      "profilbezug-abweichend");
  fordere(meta.betriebskostenProfileId == null || meta.betriebskostenProfileId === c.profileId,
    "profilbezug-abweichend");
}
function pruefeBuch(book, c) {
  fordere(book?.version === 1 && book.contractHash === c.contractHash && book.calls
    && typeof book.calls === "object" && !Array.isArray(book.calls) && !book.frozen, "buch-oder-vertrag-ungueltig");
  const { contractHash, ...contract } = c;
  // JSONB ordnet auch verschachtelte Schluessel um. Derselbe strikte Parser
  // wie fuer die Env kanonisiert zur bestehenden Hash-Reihenfolge; zusaetzliche
  // Felder und Inhaltsaenderungen bleiben gesperrt. Den gespeicherten Vertrag
  // auch pruefen, wenn c bei der Reservierung aus der Laufzeitkonfiguration kommt.
  fordere(vertrag({ [ENV]: JSON.stringify(contract) }).contractHash === contractHash, "vertrag-im-buch-abweichend");
  if (book.contract !== c) {
    const { contractHash: storedHash, ...storedContract } = book.contract || {};
    fordere(storedHash === contractHash
      && vertrag({ [ENV]: JSON.stringify(storedContract) }).contractHash === contractHash, "vertrag-im-buch-abweichend");
  }
  let total = 0;
  const days = {};
  const receipts = new Set();
  for (const [id, call] of Object.entries(book.calls)) {
    fordere(call && call.id === id && /^[a-f0-9]{64}$/.test(call.requestHash || "")
      && /^\d{4}-\d{2}-\d{2}$/.test(call.day) && call.day === call.createdAt?.slice(0, 10)
      && call.createdAt >= c.startsAt && call.model === c.route.model && integer(call.maxOutputTokens)
      && call.maxOutputTokens > 0 && call.maxOutputTokens <= MAX_OUTPUT_TOKENS
      && (!call.anfragereserve || nutzungsId(call))
      && call.reserved === kosten(maximaleEingabetokens(call), call.maxOutputTokens)
      && ["reserviert", "ungeklaert", "abgerechnet", "nicht-gesendet"].includes(call.status), "buch-unlesbar");
    const settled = call.status === "abgerechnet" || call.status === "nicht-gesendet";
    if (settled) fordere(integer(call.cost) && call.cost <= call.reserved
      && (call.status !== "nicht-gesendet" || call.cost === 0), "buch-unlesbar");
    if (call.status === "abgerechnet") {
      fordere(typeof call.usageReceiptId === "string" && !receipts.has(call.usageReceiptId)
        && (!call.anfragereserve || call.usageReceiptId === nutzungsId(call)), "beleg-doppelt-oder-ungebunden");
      receipts.add(call.usageReceiptId);
    }
    const bound = settled ? call.cost : call.reserved;
    total += bound; days[call.day] = (days[call.day] || 0) + bound;
  }
  const reserve = book.redaktionsAbnahme;
  if (Object.hasOwn(book, "redaktionsAbnahme")) {
    pruefeRedaktionsreserve(reserve, c);
    total += reserve.betragMicroUsd;
    const day = reserve.gebundenAm.slice(0, 10);
    days[day] = (days[day] || 0) + reserve.betragMicroUsd;
  }
  if (Object.hasOwn(book, "modellvergleich")) {
    const vergleich = book.modellvergleich;
    pruefeModellvergleich(vergleich, c);
    const betrag = vergleich.abschluss?.abgerechnetMicroUsd ?? vergleich.betragMicroUsd;
    const day = vergleich.gebundenAm.slice(0, 10);
    total += betrag;
    days[day] = (days[day] || 0) + betrag;
  }
  fordere(integer(total) && book.bound === total && total <= c.totalLimitUsd * 1e6
    && Object.entries(days).every(([day, n]) => n <= tagesgrenzeMicroUsd(c, day)), "buch-grenze-verletzt");
  return { total, days };
}

function tagesstand(book, day, env = process.env) {
  try {
    pruefeBuch(book, vertrag(env));
  } catch {
    return { verfuegbar: false };
  }

  let abgerechnet = 0, offen = 0, offeneBuchungen = 0;
  for (const call of Object.values(book.calls)) {
    if (call.day !== day) continue;
    if (call.status === "abgerechnet") {
      abgerechnet += call.cost;
    } else if (call.status === "reserviert" || call.status === "ungeklaert") {
      offen += call.reserved;
      offeneBuchungen += 1;
    }
  }
  if (book.redaktionsAbnahme?.gebundenAm.slice(0, 10) === day) {
    offen += book.redaktionsAbnahme.betragMicroUsd;
    offeneBuchungen++;
  }
  const vergleich = book.modellvergleich;
  if (vergleich?.gebundenAm.slice(0, 10) === day) {
    if (vergleich.abschluss) {
      abgerechnet += vergleich.abschluss.abgerechnetMicroUsd;
    } else {
      offen += vergleich.betragMicroUsd;
      offeneBuchungen++;
    }
  }
  return { verfuegbar: true, abgerechnetUsd: abgerechnet / 1e6, offenUsd: offen / 1e6, offeneBuchungen };
}

function zeitwert(wert) {
  return typeof wert === "string" && Number.isFinite(Date.parse(wert)) && new Date(wert).toISOString() === wert;
}

function pruefeModellvergleich(vergleich, c) {
  const { contractHash, ...basis } = c;
  const ursprung = vertrag({ [ENV]: JSON.stringify({ ...basis, dailyLimitUsd: DAILY_LIMIT_MAX_USD,
    totalLimitUsd: TOTAL_LIMIT_MAX_USD }) });
  fordere(exakt(vergleich, ["id", "planSha256", "budgetVertrag", "betragMicroUsd", "gebundenAm", "bis", "abschluss"])
    && typeof vergleich.id === "string" && UUID.test(vergleich.id)
    && typeof vergleich.planSha256 === "string" && /^[a-f0-9]{64}$/.test(vergleich.planSha256)
    && vergleich.budgetVertrag === ursprung.contractHash && c.route.model === "gpt-5-mini-eu"
    && integer(vergleich.betragMicroUsd) && vergleich.betragMicroUsd > 0
    && vergleich.betragMicroUsd <= MODELLVERGLEICH_MAX_MICRO_USD
    && zeitwert(vergleich.gebundenAm) && zeitwert(vergleich.bis) && vergleich.gebundenAm >= c.startsAt
    && vergleich.gebundenAm.slice(0, 10) === vergleich.bis.slice(0, 10)
    && Date.parse(vergleich.bis) > Date.parse(vergleich.gebundenAm)
    && Date.parse(vergleich.bis) - Date.parse(vergleich.gebundenAm) <= 2 * 60 * 60 * 1000,
  "modellvergleich-reserve-ungueltig");
  const abschluss = vergleich.abschluss;
  if (abschluss !== null) {
    fordere(exakt(abschluss, ["belegSha256", "abgerechnetMicroUsd", "abgeschlossenAm"])
      && typeof abschluss.belegSha256 === "string" && /^[a-f0-9]{64}$/.test(abschluss.belegSha256)
      && integer(abschluss.abgerechnetMicroUsd) && abschluss.abgerechnetMicroUsd <= vergleich.betragMicroUsd
      && zeitwert(abschluss.abgeschlossenAm) && abschluss.abgeschlossenAm >= vergleich.bis,
    "modellvergleich-abschluss-ungueltig");
  }
}

async function modellvergleichBuchen(auftrag, deps = {}) {
  const c = vertrag(deps.env || process.env);
  fordere(c.dailyLimitUsd === DAILY_LIMIT_MAX_USD && c.totalLimitUsd === TOTAL_LIMIT_MAX_USD,
    "modellvergleich-deckel-abweichend");
  fordere(exakt(auftrag, ["id", "planSha256", "betragMicroUsd", "bis"]), "modellvergleich-auftrag-ungueltig");
  const storage = deps.storage || require("./storage");
  return storage.mutateAuthStore(auth => {
    const book = auth[KEY], stand = pruefeBuch(book, c);
    if (book.modellvergleich) {
      fordere(Object.keys(auftrag).every(k => book.modellvergleich[k] === auftrag[k]),
        "modellvergleich-existiert");
      return book.modellvergleich;
    }
    const jetzt = (deps.now || (() => new Date()))().toISOString();
    const reserve = { ...auftrag, gebundenAm: jetzt, budgetVertrag: c.contractHash, abschluss: null };
    pruefeModellvergleich(reserve, c);
    fordere(Date.parse(reserve.bis) - Date.parse(jetzt) > 30_000, "modellvergleich-ablauf-zu-nah");
    const bedarf = reserve.betragMicroUsd + kosten(INPUT_TOKENS, MAX_OUTPUT_TOKENS);
    fordere((stand.days[jetzt.slice(0, 10)] || 0) + bedarf <= tagesgrenzeMicroUsd(c, jetzt.slice(0, 10))
      && stand.total + bedarf <= c.totalLimitUsd * 1e6, "modellvergleich-betriebspuffer");
    book.modellvergleich = reserve;
    book.bound += reserve.betragMicroUsd;
    pruefeBuch(book, c);
    return reserve;
  }, { fields: [KEY] });
}

async function modellvergleichAbschliessen(auftrag, deps = {}) {
  const c = vertrag(deps.env || process.env);
  fordere(exakt(auftrag, ["id", "planSha256", "belegSha256", "abgerechnetMicroUsd"]),
    "modellvergleich-abschluss-ungueltig");
  const storage = deps.storage || require("./storage");
  return storage.mutateAuthStore(auth => {
    const book = auth[KEY];
    pruefeBuch(book, c);
    const vergleich = book.modellvergleich;
    fordere(vergleich?.id === auftrag.id && vergleich.planSha256 === auftrag.planSha256,
      "modellvergleich-reserve-abweichend");
    const { belegSha256, abgerechnetMicroUsd } = auftrag;
    if (vergleich.abschluss) {
      fordere(vergleich.abschluss.belegSha256 === belegSha256
        && vergleich.abschluss.abgerechnetMicroUsd === abgerechnetMicroUsd, "modellvergleich-abschluss-existiert");
      return vergleich;
    }
    const abschluss = { belegSha256, abgerechnetMicroUsd, abgeschlossenAm: (deps.now || (() => new Date()))().toISOString() };
    const neu = { ...vergleich, abschluss };
    pruefeModellvergleich(neu, c);
    book.modellvergleich = neu;
    book.bound -= vergleich.betragMicroUsd - abgerechnetMicroUsd;
    pruefeBuch(book, c);
    return neu;
  }, { fields: [KEY] });
}

function pruefeRedaktionsreserve(r, c) {
  // Der bestehende Deckel-Rückweg ändert nur zwei Grenzen. Die historische
  // Freigabe und ihr Betrag bleiben beim ursprünglichen 2/60-Vertrag gebunden.
  const { contractHash, ...basis } = c;
  const ursprung = vertrag({ [ENV]: JSON.stringify({ ...basis, dailyLimitUsd: DAILY_LIMIT_MAX_USD,
    totalLimitUsd: TOTAL_LIMIT_MAX_USD }) });
  fordere(exakt(r, ["id", "commit", "datenSha256", "budgetVertrag", "testDeployment", "modellVersion",
    "betragMicroUsd", "gebundenAm", "bis"])
    && typeof r.id === "string" && UUID.test(r.id)
    && typeof r.commit === "string" && /^[a-f0-9]{40}$/.test(r.commit)
    && typeof r.datenSha256 === "string" && /^[a-f0-9]{64}$/.test(r.datenSha256)
    && ursprung.contractHash === r.budgetVertrag && c.route.model === "gpt-5-mini-eu"
    && r.testDeployment === REDAKTION_TESTDEPLOYMENT && r.modellVersion === REDAKTION_MODELLVERSION
    && integer(r.betragMicroUsd) && r.betragMicroUsd > 0 && r.betragMicroUsd <= REDAKTION_MAX_MICRO_USD
    && zeitwert(r.gebundenAm) && zeitwert(r.bis) && r.gebundenAm >= c.startsAt
    && r.gebundenAm.slice(0, 10) === r.bis.slice(0, 10)
    && Date.parse(r.bis) > Date.parse(r.gebundenAm)
    && Date.parse(r.bis) - Date.parse(r.gebundenAm) <= 2 * 60 * 60 * 1000, "redaktionsreserve-ungueltig");
}

async function redaktionsreserveBuchen(auftrag, deps = {}) {
  const c = vertrag(deps.env || process.env);
  fordere(c.dailyLimitUsd === DAILY_LIMIT_MAX_USD && c.totalLimitUsd === TOTAL_LIMIT_MAX_USD, "redaktionsreserve-deckel-abweichend");
  fordere(exakt(auftrag, ["id", "commit", "datenSha256", "betragMicroUsd", "bis"]), "redaktionsauftrag-ungueltig");
  const storage = deps.storage || require("./storage");
  return storage.mutateAuthStore(auth => {
    const book = auth[KEY], stand = pruefeBuch(book, c);
    if (book.redaktionsAbnahme) {
      const alt = book.redaktionsAbnahme;
      fordere(Object.keys(auftrag).every(k => alt[k] === auftrag[k]), "redaktionsreserve-existiert");
      return alt;
    }
    const jetzt = (deps.now || (() => new Date()))().toISOString();
    const reserve = { ...auftrag, gebundenAm: jetzt, budgetVertrag: c.contractHash,
      testDeployment: REDAKTION_TESTDEPLOYMENT, modellVersion: REDAKTION_MODELLVERSION };
    pruefeRedaktionsreserve(reserve, c);
    // Der Kontenspeicher begrenzt eine Mutation auf 30 s. Vor Ende lässt
    // sich deshalb selbst ein zur Bestätigung noch laufender CAS abschließen.
    fordere(Date.parse(reserve.bis) - Date.parse(jetzt) > 30000, "redaktionsreserve-ablauf-zu-nah");
    const tag = jetzt.slice(0, 10);
    // Ein regulärer Aufruf mit maximalem Kontext muss zusätzlich reservierbar bleiben.
    const betriebspuffer = kosten(INPUT_TOKENS, MAX_OUTPUT_TOKENS);
    const bedarf = reserve.betragMicroUsd + betriebspuffer;
    fordere((stand.days[tag] || 0) + bedarf <= tagesgrenzeMicroUsd(c, tag)
      && stand.total + bedarf <= c.totalLimitUsd * 1e6, "redaktionsreserve-betriebspuffer");
    book.redaktionsAbnahme = reserve;
    book.bound += reserve.betragMicroUsd;
    pruefeBuch(book, c);
    return reserve;
  }, { fields: [KEY] });
}

async function reserviere(args, deps = {}) {
  const env = deps.env || process.env;
  const c = vertrag(env), now = (deps.now || (() => new Date()))().toISOString();
  pruefeAnfrage(c, args, now, env);
  const storage = deps.storage || require("./storage");
  let profiles;
  try { profiles = await storage.listFullProfiles(); } catch { throw fehler("betriebskosten-aktive-profile-nicht-lesbar"); }
  const admission = pruefeProfile(c, profiles, env);
  const id = crypto.randomUUID(), day = now.slice(0, 10);
  // Messung mit einem injizierten Prüfspeicher. Der reguläre Sender kann
  // die geschätzte kleinere Reserve weder per Flag noch per Modelloption wählen.
  const anfragereserve = deps.storage && deps.simuliereAnfragereserve === true ? reserveAusAnfrage(args) : undefined;
  const reserved = kosten(maximaleEingabetokens({ anfragereserve }), args.maxOutputTokens);
  const basisMicroUsd = c.dailyLimitUsd * 1e6;
  const limitMicroUsd = env.VERCEL_ENV === "production" ? tagesgrenzeMicroUsd(c, day) : basisMicroUsd;
  const buchen = (auth) => {
    if (auth[KEY] == null) {
      // Erstanlage braucht die Nutzungshistorie fuer die Rueckdatierungspruefung.
      // Ein feldbezogener Stand ohne sie fordert den vollen Pfad an.
      if (!Array.isArray(auth.llmUsage)) {
        throw Object.assign(new Error("auth-scope-needs-full"), { code: "AUTH_SCOPE_NEEDS_FULL" });
      }
      fordere(limitMicroUsd === basisMicroUsd, "freigabe-betriebsbuch-fehlt");
      // Keine Rueckdatierung ueber bereits erfolgte Calls: ein solcher Start
      // verlangt eine eigene belegte Uebernahme statt stiller Nullbaseline.
      fordere(Array.isArray(auth.llmUsage) && !auth.llmUsage.some(r => r.createdAt >= c.startsAt
        && r.keinAufruf !== true), "start-hat-ungebuchte-nutzung");
      auth[KEY] = { version: 1, contractHash: c.contractHash, contract: c, bound: 0, calls: {}, frozen: null };
    }
    const book = auth[KEY], bound = pruefeBuch(book, c);
    // Der Quellenworker gibt die Queue-UUID als runId mit. Beim erneuten Claim
    // kann sich die fachliche Vorgang-ID aendern. Eine offene Altbuchung sperrt
    // daher atomar den ganzen Auftrag vor einer zweiten Anbieterreservierung.
    const { callType, runId } = args.meta;
    if (callType === "understanding" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(runId || "")) {
      fordere(!Object.values(book.calls).some(call => call.callType === callType && call.runId === runId
        && ["reserviert", "ungeklaert"].includes(call.status)), "auftragsausgang-ungeklaert");
    }
    fordere(bound.total + reserved <= c.totalLimitUsd * 1e6
      && (bound.days[day] || 0) + reserved <= limitMicroUsd, "grenze-erreicht");
    fordere(Object.keys(book.calls).length < 20000 && !book.calls[id], "buch-voll");
    const ticket = { id, day, reserved, maxOutputTokens: args.maxOutputTokens, model: args.model,
      requestHash: args.actualRequestHash, createdAt: now, contractHash: c.contractHash,
      runId: args.meta.runId || null, callType: args.meta.callType, politicianId: args.meta.politicianId || null };
    if (anfragereserve) ticket.anfragereserve = anfragereserve;
    if (admission.zulassungHash) ticket.zulassungHash = admission.zulassungHash;
    book.calls[id] = { ...ticket, status: "reserviert" };
    book.bound += reserved;
    return ticket;
  };
  try {
    // Feldbezogen: nur Buch lesen/schreiben. Ein Speicher ohne diese Auswahl
    // (alte Testdoppel) ignoriert das zweite Argument und nutzt den vollen Pfad.
    return await storage.mutateAuthStore(buchen, { fields: [KEY] });
  } catch (e) {
    if (e?.code === "AUTH_SCOPE_NEEDS_FULL") {
      try { return await storage.mutateAuthStore(buchen); } catch (e2) { e = e2; }
    }
    if (e?.code === "LLM_BUDGET_EXHAUSTED") throw e;
    throw fehler("betriebskosten-reservierung-unbestaetigt");
  }
}
function pruefeSendung(ticket, args, deps = {}) {
  const c = vertrag(deps.env || process.env), now = (deps.now || (() => new Date()))().toISOString();
  pruefeAnfrage(c, args, now, deps.env || process.env);
  const admission = zulassung(c, deps.env || process.env);
  const anfragereserve = ticket?.anfragereserve === undefined ? undefined : reserveAusAnfrage(args);
  fordere(ticket?.anfragereserve === undefined
    || (anfragereserve && maximaleEingabetokens(ticket) === maximaleEingabetokens({ anfragereserve })),
    "sender-abweichend");
  fordere((ticket?.zulassungHash || null) === (admission?.contractHash || null)
    && ticket?.politicianId === (args.meta?.politicianId || null)
    && ticket?.callType === args.meta?.callType && ticket?.runId === (args.meta?.runId || null)
    && ticket?.contractHash === c.contractHash && ticket.day === now.slice(0, 10)
    && ticket.requestHash === args.actualRequestHash && ticket.maxOutputTokens === args.maxOutputTokens
    && ticket.model === args.model
    && ticket.reserved === kosten(maximaleEingabetokens(ticket), args.maxOutputTokens), "sender-abweichend");
}
async function abschliessen(ticket, receipt, deps = {}) {
  if (!ticket) return;
  const storage = deps.storage || require("./storage");
  let known;
  try {
    // Buch und (fuer die Belegpruefung) Nutzungshistorie lesen; geschrieben wird
    // nur das Buch. testKostenAuftrag haelt die Retention unveraendert.
    known = await storage.mutateAuthStore(auth => {
      const book = auth[KEY], c = book?.contract;
      pruefeBuch(book, c);
      const call = book.calls[ticket.id];
      fordere(call && call.contractHash === ticket.contractHash && call.reserved === ticket.reserved
        && call.requestHash === ticket.requestHash, "ticket-fehlt");
      if (call.status === "abgerechnet" || call.status === "nicht-gesendet") return true;
      if (call.status === "ungeklaert") return false;
      let cost;
      try {
        const usage = deps.providerUsage;
        fordere(nativeUsageGueltig(usage), "native-usage-fehlt");
        fordere(receipt?._ablage?.blob === true && typeof receipt.id === "string"
          && (call.anfragereserve ? receipt.id === nutzungsId(call) : !receipt.id.startsWith(NUTZUNGS_ID_PREFIX))
          && receipt.model === call.model && integer(receipt.promptTokens) && integer(receipt.completionTokens)
          && receipt.promptTokens === usage.input_tokens && receipt.completionTokens === usage.output_tokens
          && receipt.completionTokens <= call.maxOutputTokens
          && receipt.totalTokens === receipt.promptTokens + receipt.completionTokens
          && receipt.createdAt >= call.createdAt && receipt.runId === call.runId
          && receipt.callType === call.callType && receipt.politicianId === call.politicianId
          && !Object.values(book.calls).some(x => x.id !== call.id && x.usageReceiptId === receipt.id), "beleg-fehlt");
        const rows = (auth.llmUsage || []).filter(r => r.id === receipt.id);
        fordere(rows.length === 1 && ["model", "promptTokens", "completionTokens", "totalTokens", "createdAt", "runId", "callType", "politicianId"]
          .every(k => rows[0][k] === receipt[k]), "beleg-unbestaetigt");
        cost = kostenFuerBuchung(call, receipt.promptTokens, receipt.completionTokens);
        fordere(cost <= call.reserved, "beleg-ueber-reserve");
      } catch {
        call.status = "ungeklaert";
        const usage = deps.providerUsage;
        const maxInput = maximaleEingabetokens(call);
        if ((integer(receipt?.promptTokens) && receipt.promptTokens > maxInput)
          || (integer(usage?.input_tokens) && usage.input_tokens > maxInput)
          || (integer(receipt?.completionTokens) && receipt.completionTokens > call.maxOutputTokens)
          || (integer(usage?.output_tokens) && usage.output_tokens > call.maxOutputTokens)
          || (receipt?.model && receipt.model !== call.model)) book.frozen = "beleg-obergrenze-verletzt";
        return book.frozen ? false : "reserve-gebunden";
      }
      call.status = "abgerechnet"; call.cost = cost; call.usageReceiptId = receipt.id;
      book.bound -= call.reserved - cost;
      return true;
    }, { fields: [KEY, "llmUsage", "testKostenAuftrag"] });
  } catch { /* Kein bestätigter Abschluss. */ }
  // Eine fehlende Usage bleibt unaufgeklärt. Der bestätigte Übergang mit
  // voller Reserve ist von einem unbestätigten Schreibausgang unterscheidbar.
  if (known !== true)
    throw Object.assign(new Error("betriebskosten-abschluss-unbestaetigt"), { code: "BETRIEBSKOSTEN_UNKNOWN",
      reserveGebunden: known === "reserve-gebunden" });
}
async function nichtGesendet(ticket, error, deps = {}) {
  if (!ticket || error?.kiNichtGesendet !== true) return;
  const storage = deps.storage || require("./storage");
  await storage.mutateAuthStore(auth => {
    const book = auth[KEY]; pruefeBuch(book, book?.contract);
    const call = book.calls[ticket.id];
    fordere(call && call.requestHash === ticket.requestHash && call.reserved === ticket.reserved, "ticket-fehlt");
    if (call.status === "reserviert") { call.status = "nicht-gesendet"; call.cost = 0; book.bound -= call.reserved; }
  }, { fields: [KEY] });
}
module.exports = { ENV, KEY, ZULASSUNG_ENV, aktiv, vertrag, zulassung, pruefeProfile,
  kosten, kostenFuerBuchung, nutzungsId, nutzungsIdFuerProtokoll, NUTZUNGS_ID_PREFIX, reserviere, pruefeSendung, abschliessen, nichtGesendet, pruefeBuch, tagesstand, tagesgrenzeMicroUsd,
  DAILY_LIMIT_MAX_USD, TOTAL_LIMIT_MAX_USD, redaktionsreserveBuchen, modellvergleichBuchen, modellvergleichAbschliessen };
