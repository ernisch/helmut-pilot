"use strict";

// KI-Betriebsmodi der lokalen Testumgebung.
//
// Beide Modi laufen durch DENSELBEN Produktionscode (lib/helmut/ai.js, Prompts, Schemas, Modellparameter,
// Antwortpruefung, Fehlerbehandlung, Kostenvertrag/-buch). Der Unterschied liegt ausschliesslich
// hinter dem HTTP-Aufruf — an der Stelle, an der in Production der Azure-Dienst antwortet:
//
//   simuliert (Standard)  Der Pruefstand-Fixture liefert vertragskonforme Antworten (kein Netz, 0 USD).
//   azure                 Ein lokales Gateway (ki-gateway.js, AUSSERHALB der Netzsperre) leitet die
//                         Anfrage an eine getrennte Azure-Test-Ressource weiter. Nur mit ausdruecklicher
//                         Aktivierung (siehe pruefeAzureAktivierung).
//
// Fehlerinjektion (beide Modi): HELMUT_LOKAL_KI_FEHLER="art[:anzahl[:ab]],…" — die `anzahl` Modellaufrufe
// ab dem `ab`-ten Aufruf (Standard 1, absolut gezaehlt) werden gezielt gestoert. Arten:
//   timeout        Anbieter antwortet nicht; der Produktcode bricht nach seinem echten Timeout ab
//   fehlformat     200, aber abgeschnittenes/ungueltiges JSON im Antworttext
//   leer           200, leerer Antworttext
//   limit-429      HTTP 429 mit Retry-After (Anbieter-Ratenlimit)
//   serverfehler   HTTP 503
// Ausgeschoepftes KOSTENLIMIT wird nicht gespielt, sondern vom echten Kostenvertrag entschieden:
// HELMUT_LOKAL_KI_TAGESLIMIT_USD setzt dessen Tagesgrenze (der Produktcode lehnt dann selbst ab).

const ARTEN = Object.freeze(["timeout", "fehlformat", "leer", "limit-429", "serverfehler"]);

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

// Azure-Aktivierung: ausdruecklich, getrennter Testzugang, nie die Production-Kennungen der Sitzung.
function pruefeAzureAktivierung(env, { bestaetigt }) {
  const fehler = [];
  if (!bestaetigt) fehler.push("Echte KI nur mit ausdruecklicher Bestaetigung (--ki-ja).");
  const ep = env.HELMUT_LOKAL_AZURE_TEST_ENDPOINT, key = env.HELMUT_LOKAL_AZURE_TEST_KEY;
  if (!ep || !key) fehler.push("HELMUT_LOKAL_AZURE_TEST_ENDPOINT und HELMUT_LOKAL_AZURE_TEST_KEY (getrennte Test-Ressource) muessen gesetzt sein.");
  let host = null;
  if (ep) {
    try {
      const u = new URL(ep);
      host = u.hostname;
      if (u.protocol !== "https:") fehler.push("Der Testendpunkt muss https sein.");
      if (!/\.(openai\.azure\.com|cognitiveservices\.azure\.com)$/.test(u.hostname)) fehler.push("Der Testendpunkt muss eine Azure-OpenAI-Adresse sein.");
      if (u.username || u.password || u.search) fehler.push("Der Testendpunkt darf keine Zugangsdaten/Parameter enthalten.");
    } catch { fehler.push("Der Testendpunkt ist keine gueltige Adresse."); }
  }
  if (ep && env.AZURE_OPENAI_ENDPOINT && String(env.AZURE_OPENAI_ENDPOINT).replace(/\/+$/, "") === String(ep).replace(/\/+$/, ""))
    fehler.push("Der Testendpunkt ist identisch mit AZURE_OPENAI_ENDPOINT der Sitzung — das waere kein getrennter Zugang.");
  if (key && env.AZURE_OPENAI_KEY && env.AZURE_OPENAI_KEY === key)
    fehler.push("Der Testschluessel ist identisch mit AZURE_OPENAI_KEY der Sitzung — das waere kein getrennter Zugang.");
  return { ok: fehler.length === 0, fehler, host };
}

// Entscheidungslogik fuer Aufruf Nr. n (1-basiert). Rein, damit testbar.
function waehleFehler(fehlerListe, nr) {
  for (const f of fehlerListe) if (nr >= f.ab && nr <= f.ab + f.anzahl - 1) return f.art;
  return null;
}

function erzeugeKi(env = process.env) {
  const fehler = parseFehler(env.HELMUT_LOKAL_KI_FEHLER);
  const modus = env.HELMUT_LOKAL_KI_MODUS === "azure" ? "azure" : "simuliert";
  const protokoll = { modus, anfragen: 0, injiziert: {}, weitergeleitet: 0, tokens: { eingabe: 0, ausgabe: 0 } };
  return {
    modus, fehler, protokoll,
    gateway: env.HELMUT_LOKAL_KI_GATEWAY || null,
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

module.exports = { ARTEN, parseFehler, parseTageslimit, pruefeAzureAktivierung, waehleFehler, erzeugeKi, fehlerAntwort };
