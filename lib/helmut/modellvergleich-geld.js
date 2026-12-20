"use strict";

// Freigabe und Preise für genau diesen Vergleich (Stand 20.12.2026).
// Geldbeträge intern in Mikro-USD. Preise in Mikro-USD je Mio. Token.
const TAG = "2026-12-20";
const BIS = "2026-12-20T23:00:00.000Z";
const TAGESGRENZE = 5_000_000;
const MAX_AUFRUFE = 45;
const SCHWELLE = 272_000;
const MAX_AUSGABE = 3_000;
const ENDPOINT = "https://helmut-openai-eu.services.ai.azure.com";

const MODELLE = Object.freeze({
  sol: { version: "gpt-6.2-sol-2026-11-17", deployment: "helmut-briefing-test-sol62",
    maxEingabe: 922_000, kurz: [2_400_000, 120_000, 12_000_000], lang: [4_800_000, 240_000, 18_000_000] },
  terra: { version: "gpt-6.1-terra-2026-10-26", deployment: "helmut-briefing-test-terra61",
    maxEingabe: 922_000, kurz: [1_200_000, 60_000, 6_000_000], lang: [2_400_000, 120_000, 9_000_000] },
  luna: { version: "gpt-6-luna-2026-09-22", deployment: "helmut-modelltest-luna6-eu",
    maxEingabe: 922_000, kurz: [120_000, 12_000, 600_000], lang: [240_000, 24_000, 900_000] },
  mini: { version: "gpt-5-mini-2025-08-07", deployment: "helmut-briefing-test-mini5",
    maxEingabe: 272_000, kurz: [275_000, 27_500, 2_200_000] },
  mistral: { version: "mistral-large-4-latest", deployment: "helmut-modelltest-mistral4-eu",
    maxEingabe: 128_000, maxAusgabe: 4096, kurz: [840_000, 84_000, 2_520_000] },
});

function exakt(obj, keys) {
  return obj && typeof obj === "object" && !Array.isArray(obj)
    && Object.keys(obj).sort().join() === [...keys].sort().join();
}

function fordere(ok, grund) {
  if (!ok) {
    throw Object.assign(new Error("betriebskosten-modellvergleich-" + grund),
      { code: "LLM_BUDGET_EXHAUSTED", reason: "betriebskosten-modellvergleich-" + grund });
  }
}

function istHash(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function zeitwert(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

function modell(name) {
  fordere(typeof name === "string" && Object.hasOwn(MODELLE, name), "modell");
  return MODELLE[name];
}

function kosten(name, { eingabe, cache, ausgabe }) {
  const tarif = modell(name);
  fordere([eingabe, cache, ausgabe].every(n => Number.isSafeInteger(n) && n >= 0)
    && cache <= eingabe && eingabe <= tarif.maxEingabe
    && ausgabe <= (tarif.maxAusgabe || MAX_AUSGABE), "nutzung");
  // GPT-6-Aufrufe müssen explizites Caching ohne Breakpoints verwenden.
  fordere(!tarif.lang || cache === 0, "cache");
  const [preis, cached, output] = eingabe > SCHWELLE ? (tarif.lang || tarif.kurz) : tarif.kurz;
  return Math.ceil(((eingabe - cache) * preis + cache * cached + ausgabe * output) / 1_000_000);
}

function obergrenze(name) {
  const tarif = modell(name);
  return kosten(name, { eingabe: tarif.maxEingabe, cache: 0, ausgabe: tarif.maxAusgabe || MAX_AUSGABE });
}

function pruefeAufruf(a) {
  fordere(exakt(a, ["requestHash", "name", "begonnenAm", "beleg"])
    && istHash(a.requestHash) && zeitwert(a.begonnenAm)
    && a.begonnenAm.slice(0, 10) === TAG && a.begonnenAm < BIS, "versandbindung");
  const grenze = obergrenze(a.name);
  if (a.beleg === null) return { offen: grenze, abgerechnet: 0 };
  const b = a.beleg;
  fordere(exakt(b, ["azureId", "eingabe", "cache", "ausgabe"])
    && typeof b.azureId === "string" && /^[a-zA-Z0-9_-]{8,150}$/.test(b.azureId), "beleg");
  return { offen: 0, abgerechnet: kosten(a.name, b) };
}

function pruefe(v, hash) {
  fordere(exakt(v, ["planSha256", "budgetVertrag", "beendetAm", "aufrufe"])
    && istHash(v.planSha256) && v.budgetVertrag === hash
    && (v.beendetAm === null || zeitwert(v.beendetAm))
    && Array.isArray(v.aufrufe) && v.aufrufe.length > 0 && v.aufrufe.length <= MAX_AUFRUFE, "buch");
  const requests = new Set(), belege = new Set();
  let offen = 0, abgerechnet = 0;
  for (const [index, a] of v.aufrufe.entries()) {
    const stand = pruefeAufruf(a);
    fordere(!requests.has(a.requestHash) && (v.beendetAm === null || v.beendetAm >= a.begonnenAm)
      && (!stand.offen || index === v.aufrufe.length - 1), "doppelung-oder-reihenfolge");
    requests.add(a.requestHash);
    if (a.beleg) {
      fordere(!belege.has(a.beleg.azureId), "beleg-doppelt");
      belege.add(a.beleg.azureId);
    }
    offen += stand.offen;
    abgerechnet += stand.abgerechnet;
  }
  return { offen, abgerechnet };
}

function reservieren(v, auftrag, hash, jetzt) {
  fordere(exakt(auftrag, ["planSha256", "requestHash", "name"]) && istHash(auftrag.planSha256)
    && jetzt.slice(0, 10) === TAG && Date.parse(BIS) - Date.parse(jetzt) > 65_000, "fenster-oder-auftrag");
  const buch = v || { planSha256: auftrag.planSha256, budgetVertrag: hash, beendetAm: null, aufrufe: [] };
  fordere(buch.planSha256 === auftrag.planSha256 && !buch.beendetAm
    && (!v || pruefe(v, hash).offen === 0), "voriger-ausgang");
  const neu = { ...buch, aufrufe: [...buch.aufrufe, { requestHash: auftrag.requestHash,
    name: auftrag.name, begonnenAm: jetzt, beleg: null }] };
  pruefe(neu, hash);
  return neu;
}

function abrechnen(v, auftrag, hash) {
  fordere(exakt(auftrag, ["planSha256", "requestHash", "beleg"]) && v?.planSha256 === auftrag.planSha256,
    "abschlussbindung");
  const teil = v.aufrufe.at(-1);
  fordere(teil.requestHash === auftrag.requestHash, "fremder-abschluss");
  if (teil.beleg) {
    fordere(exakt(auftrag.beleg, Object.keys(teil.beleg))
      && Object.keys(teil.beleg).every(feld => teil.beleg[feld] === auftrag.beleg[feld]), "beleg-abweichend");
    return v;
  }
  fordere(auftrag.beleg !== null, "beleg-fehlt");
  const neu = { ...v, aufrufe: [...v.aufrufe.slice(0, -1), { ...teil, beleg: auftrag.beleg }] };
  pruefe(neu, hash);
  return neu;
}

function beenden(v, auftrag, hash, jetzt) {
  fordere(exakt(auftrag, ["planSha256"]) && v?.planSha256 === auftrag.planSha256, "abschlussbindung");
  const neu = v.beendetAm ? v : { ...v, beendetAm: jetzt };
  pruefe(neu, hash);
  return neu;
}

module.exports = { TAG, BIS, ENDPOINT, TAGESGRENZE, MAX_AUSGABE, MODELLE, kosten, obergrenze,
  pruefe, reservieren, abrechnen, beenden };
