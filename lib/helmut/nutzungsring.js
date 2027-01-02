"use strict";

// Kürzt die KI-Nutzungsliste im Kontenspeicher wieder auf ihren Ring.
//
// Anlass (02.01.2027): Der EU-Testauftrag vom Oktober 2026 hebt die Kürzung beim Schreiben auf
// (`retainUsage`), damit ein laufender Auftrag keine Quittung verliert. Der Auftrag ist beendet, sein
// Eintrag steht aber weiter im Speicher. Die Liste wuchs deshalb auf über 10.000 Einträge.
//
// Das Entfernen ist ein Löschen von Produktionsdaten und läuft nur mit HELMUT_LLM_USAGE_RING=an.
// Erhalten bleibt, was noch eine Zahl oder einen Beleg trägt:
//   1. die neuesten 5.000 Einträge (bestehender Ring),
//   2. alles aus den letzten 92 Tagen (Tages-, Monats- und die längste Kostenansicht mit 90 Tagen),
//   3. alles im Zuordnungsfenster einer offenen Buchung, auch des alten Testbuchs,
//   4. Einträge ohne lesbaren Zeitpunkt.
// Der Gelddeckel rechnet ausschließlich aus dem Betriebsbuch, der Aufrufdeckel aus
// llm_budget_counters. Keiner der beiden Werte wird hier geändert.
const betriebskosten = require("./betriebskosten-budget");
const abgleich = require("./betriebskosten-abgleich");
const EU = require("./synthetik-500-eu-service-contract");

const SCHUTZ_TAGE = 92;
const TAG_MS = 86400000;
const FELDER = Object.freeze(["llmUsage", "testKostenAuftrag", betriebskosten.KEY, "testKostenTage"]);

function modus(env = process.env) {
  const wert = String(env.HELMUT_LLM_USAGE_RING || "").trim().toLowerCase();
  return wert === "an" ? "an" : wert === "trocken" ? "trocken" : "aus";
}

function offeneBuchungszeiten(auth) {
  const buecher = [auth[betriebskosten.KEY], ...Object.values(auth.testKostenTage || {})];
  return buecher.flatMap(buch => Object.values(buch?.calls || {}))
    .filter(call => call && ["reserviert", "ungeklaert"].includes(call.status))
    .map(call => Date.parse(call.createdAt));
}

// Derselbe Abgleich muss vor und nach der Kürzung dieselben Buchungen abrechnen. Sonst könnte das
// Entfernen eines zweiten Kandidaten einen mehrdeutigen Beleg scheinbar eindeutig machen.
const abgleichsbild = (buch, liste, jetztMs) => JSON.stringify(
  buch ? abgleich.bewerteOffene(buch, liste, { jetztMs, stalenessMs: 0 }) : null);

// Reine Planung, schreibt nichts.
function plane(auth, { jetztMs = Date.now(), ringMax } = {}) {
  const liste = Array.isArray(auth?.llmUsage) ? auth.llmUsage : [];
  const nichts = grund => ({ liste, entfernt: 0, grund });
  if (!Number.isSafeInteger(ringMax) || ringMax < 1) throw Error("nutzungsring-grenze-ungueltig");
  const auftrag = auth?.testKostenAuftrag;
  if (auftrag?.version !== EU.ORDER_VERSION || auftrag.serviceContractHash !== EU.HASH) return nichts("kein-testauftrag");
  if (jetztMs <= Date.parse(EU.CONTRACT.priceEndsUTC)) return nichts("testauftrag-laeuft");
  if (liste.length <= ringMax) return nichts("ring-nicht-voll");
  const offen = offeneBuchungszeiten(auth);
  if (offen.some(zeit => !Number.isFinite(zeit))) return nichts("offene-buchung-ohne-zeitpunkt");
  const grenze = jetztMs - SCHUTZ_TAGE * TAG_MS;
  const behalten = liste.filter((eintrag, stelle) => {
    if (stelle < ringMax) return true;
    const zeit = Date.parse(eintrag?.createdAt);
    return !Number.isFinite(zeit) || zeit >= grenze
      || offen.some(start => Math.abs(zeit - start) <= abgleich.DEFAULT_FENSTER_MS);
  });
  if (behalten.length === liste.length) return nichts("alles-geschuetzt");
  const buch = auth[betriebskosten.KEY];
  if (abgleichsbild(buch, liste, jetztMs) !== abgleichsbild(buch, behalten, jetztMs)) return nichts("abgleich-abweichend");
  return { liste: behalten, entfernt: liste.length - behalten.length, grund: null };
}

// Plant auf jedem frischen Lesestand neu. Gemeldet wird erst nach bestätigtem Schreiben.
async function kuerze(storage, { jetztMs = Date.now() } = {}) {
  const stand = { jetztMs, ringMax: storage.LLM_USAGE_RING_MAX };
  const vorab = plane(await storage.readAuthStore({ strict: true, fields: FELDER }), stand);
  if (!vorab.entfernt) return { entfernt: 0, verbleibend: vorab.liste.length, grund: vorab.grund };
  return storage.mutateAuthStore(auth => {
    const plan = plane(auth, stand);
    if (plan.entfernt) auth.llmUsage = plan.liste;
    return { entfernt: plan.entfernt, verbleibend: plan.liste.length, grund: plan.grund };
  }, { fields: FELDER });
}

module.exports = { modus, plane, kuerze, FELDER, SCHUTZ_TAGE };
