"use strict";

// Synthetische Modellantworten und Fehler auf der HTTP-Ebene.
// Fehlerinjektion: HELMUT_LOKAL_KI_FEHLER="art[:anzahl[:ab]],…" — die `anzahl` Modellaufrufe
// ab dem `ab`-ten Aufruf (Standard 1, absolut gezaehlt) werden gezielt gestoert. Arten:
//   timeout        Anbieter antwortet nicht; der Produktcode bricht nach seinem echten Timeout ab
//   fehlformat     200, aber abgeschnittenes/ungueltiges JSON im Antworttext
//   leer           200, leerer Antworttext
//   limit-429      HTTP 429 mit Retry-After (Anbieter-Ratenlimit)
//   serverfehler   HTTP 503
// Ausgeschoepftes KOSTENLIMIT wird nicht gespielt, sondern vom echten Kostenvertrag entschieden:
// HELMUT_LOKAL_KI_TAGESLIMIT_USD setzt dessen Tagesgrenze (der Produktcode lehnt dann selbst ab).

const ARTEN = Object.freeze(["timeout", "fehlformat", "leer", "limit-429", "serverfehler"]);

function azureVermittlung(env = process.env) {
  if (!Object.hasOwn(env, "HELMUT_LOKAL_AZURE_VERMITTLUNG")) return null;
  const a = JSON.parse(env.HELMUT_LOKAL_AZURE_VERMITTLUNG);
  if (env.HELMUT_LOKAL_PLATTFORM !== "mac" || env.HELMUT_LOKAL_KI_FEHLER
    || !Number.isInteger(a?.port) || a.port < 1024 || a.port > 65535
    || !/^[0-9a-f]{64}$/.test(a.token) || a.model !== "gpt-5-mini-eu"
    || !Number.isSafeInteger(a.budgetMicroUsd) || a.budgetMicroUsd <= 0 || a.budgetMicroUsd > 2_000_000)
    throw Error("azure-lokal-vermittlung-ungueltig");
  return a;
}

function parseFehler(spec) {
  if (!spec) return [];
  return String(spec).split(",").map(t => t.trim()).filter(Boolean).map(teil => {
    const [art, anzahl = "1", ab = "1"] = teil.split(":");
    if (!ARTEN.includes(art)) throw new Error(`KI-Fehlerart unbekannt: ${art} (erlaubt: ${ARTEN.join(", ")})`);
    const n = Number(anzahl), a = Number(ab);
    if (!Number.isInteger(n) || n < 1 || n > 50 || !Number.isInteger(a) || a < 1) throw new Error(`KI-Fehlerangabe ungueltig: ${teil}`);
    return { art, anzahl: n, ab: a };
  });
}

function parseTageslimit(wert) {
  if (wert === undefined || wert === "") return null;
  const n = Number(wert);
  if (!Number.isFinite(n) || n <= 0 || n > 1) throw new Error("HELMUT_LOKAL_KI_TAGESLIMIT_USD muss in (0, 1] liegen");
  return n;
}

// Entscheidungslogik fuer Aufruf Nr. n (1-basiert). Rein, damit testbar.
function waehleFehler(fehlerListe, nr) {
  for (const f of fehlerListe) if (nr >= f.ab && nr <= f.ab + f.anzahl - 1) return f.art;
  return null;
}

function erzeugeKi(env = process.env) {
  const fehler = parseFehler(env.HELMUT_LOKAL_KI_FEHLER);
  const protokoll = { modus: "simuliert", anfragen: 0, injiziert: {} };
  return {
    protokoll,
    naechste() {
      protokoll.anfragen++;
      const art = waehleFehler(fehler, protokoll.anfragen);
      if (art) protokoll.injiziert[art] = (protokoll.injiziert[art] || 0) + 1;
      this.sichere();
      return art;
    },
    // Zaehler (keine Inhalte) fuer den Lauf-Bericht.
    sichere() {
      if (env.HELMUT_LOKAL_KI_PROTOKOLL) require("node:fs").writeFileSync(env.HELMUT_LOKAL_KI_PROTOKOLL, JSON.stringify(protokoll));
    }
  };
}

// Antworten der Fehlerarten (HTTP-Ebene, wie sie der Azure-Dienst liefern wuerde).
function fehlerAntwort(art) {
  switch (art) {
    case "fehlformat":
      return { type: "application/json", body: JSON.stringify({ id: "fehlformat", status: "completed",
        output_text: "{\"absaetze\": [{\"text\": \"abgeschnitten", usage: { input_tokens: 400, output_tokens: 3 } }) };
    case "leer":
      return { type: "application/json", body: JSON.stringify({ id: "leer", status: "completed", output_text: "",
        output: [{ type: "message", content: [{ type: "output_text", text: "" }] }], usage: { input_tokens: 400, output_tokens: 0 } }) };
    case "limit-429":
      return { status: 429, type: "application/json", headers: { "retry-after": "1" },
        body: JSON.stringify({ error: { code: "429", message: "Requests to the Responses API have exceeded call rate limit (lokale Fehlerinjektion)." } }) };
    case "serverfehler":
      return { status: 503, type: "application/json", body: JSON.stringify({ error: { code: "503", message: "Service unavailable (lokale Fehlerinjektion)." } }) };
    default:
      return null; // timeout: bewusst keine Antwort
  }
}

module.exports = { ARTEN, parseFehler, parseTageslimit, waehleFehler, erzeugeKi, fehlerAntwort, azureVermittlung };
