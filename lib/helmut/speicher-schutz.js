"use strict";

// Helmut — SPEICHERSCHUTZ (Absturzpraevention, 08.12.2026)
// =============================================================================================
// WAS BELEGT IST
//   * 07.12.2026, 07:10 Europe/Berlin: der Morgenlauf starb waehrend der
//     Morgenbriefing-Erzeugung; der letzte Datenbankaufruf war
//     `getBriefingFenstergrundlage` (docs/betrieb/morgenbriefing-speicherkette-20261207.md).
//     Die damals kumulativ >100 MB grosse Kettenabfrage ist mit `e89d987c` behoben.
//   * Einzelne `briefings`-Zeilen sind weiterhin sehr gross (bis 18,6 MB Text,
//     7,3 MB gespeichert). Der Speicherbedarf des Prozesses ist damit nicht auf null:
//     jede vollstaendige Zeile erzeugt beim Lesen eine JS-Objektkopie.
//   OOM als Ursache des 07:10-Abbruchs ist eine INFERENZ, kein Messwert. Diese Schicht
//   behebt die Inferenz nicht — sie verhindert, dass ein bereits knapper Prozess
//   weitere schwere Abrufe beginnt.
//
// WAS DIESE SCHICHT LEISTET
//   1. Sie misst den Speicherbedarf DIESER Anwendungsinstanz (process.memoryUsage()
//      und die V8-Heapgrenze) — nicht den Zustand des Supabase-Hosts.
//   2. Ist der Heap bereits weit ausgelastet, meldet sie "vertagen" und der Aufrufer
//      beginnt die schwere Arbeit gar nicht erst.
//   3. Die Vertagung ist ein EHRLICHER Skip: das Mandat wird nicht als versucht
//      registriert und steht im naechsten Lauf wieder vorn (Wiederaufnahme ueber die
//      bestehende Fairness-Reihenfolge, kein neuer Cron, keine neue Tabelle).
//
// WAS DIESE SCHICHT NICHT LEISTET
//   * Kein Schutz vor Plattform- oder Host-Neustarts. Der Absturz vom 07.12.2026 um
//     17:12 geschah OHNE laufenden Anwendungslauf (docs/betrieb/supabase-support-
//     abstuerze-20261207.md) — den kann eine prozesslokale Messung nicht verhindern.
//   * Keine Speicherfreigabe, kein erzwungenes GC: die Messung bremst, sie repariert nichts.
//   * Keine Aussage ueber den tatsaechlichen Container-Deckel. `heap_size_limit` ist die
//     im Prozess konfigurierte V8-Grenze; liegt sie ueber dem Containerlimit, greift die
//     Heap-Schwelle spaeter als das Betriebssystem. Deshalb ist die optionale RSS-Schwelle
//     da — sie muss aus ECHTEN Messwerten gesetzt werden, nicht geraten.
//
// SCHALTER: `HELMUT_SPEICHER_SCHUTZ=off|false|0` schaltet die Schaltung ab (Rueckweg ohne
// Codeaenderung). Standard AN, weil sie nur unter belegtem Speicherdruck bremst und im
// Normalbetrieb nichts veraendert.
// Schwellen: `HELMUT_SPEICHER_HEAP_ANTEIL` (0..1, Standard 0.85) und
// `HELMUT_SPEICHER_RSS_MB` (Standard 0 = nicht gesetzt, keine RSS-Grenze).

const VERTAGUNGSGRUND = "speicherdruck";

// Bewusst hoch angesetzt: die Schaltung soll den Notfall bremsen, nicht den Normalbetrieb.
// Bei 0,85 der V8-Heapgrenze bleibt rund ein Sechstel Reserve — genug fuer den Abschluss
// des laufenden Schritts, nicht genug fuer einen weiteren 18-MB-Payload.
const STANDARD_SCHWELLEN = Object.freeze({
  heapAnteil: 0.85,
  rssMb: 0
});

const MB = 1024 * 1024;

function schutzAktiv(env = process.env) {
  const roh = String((env && env.HELMUT_SPEICHER_SCHUTZ) || "").trim().toLowerCase();
  return !(roh === "off" || roh === "false" || roh === "0");
}

function schwellen(env = process.env) {
  const anteil = Number(env && env.HELMUT_SPEICHER_HEAP_ANTEIL);
  const rss = Number(env && env.HELMUT_SPEICHER_RSS_MB);
  return {
    // Nur echte Anteile 0 < x < 1 werden uebernommen; alles andere faellt auf den
    // sicheren Standard zurueck. 1 waere "nie bremsen", 0 waere "immer bremsen".
    heapAnteil: Number.isFinite(anteil) && anteil > 0 && anteil < 1 ? anteil : STANDARD_SCHWELLEN.heapAnteil,
    rssMb: Number.isFinite(rss) && rss > 0 ? rss : STANDARD_SCHWELLEN.rssMb
  };
}

let heapGrenzeCache = null;
function heapGrenze(deps = {}) {
  if (typeof deps.heapGrenze === "function") return deps.heapGrenze();
  if (heapGrenzeCache !== null) return heapGrenzeCache;
  // v8 ist eine Kern-API; das require kann nicht fehlen. Der try bleibt trotzdem,
  // weil ein Messfehler NICHT blockieren darf (siehe pruefe: fail open).
  heapGrenzeCache = Number(require("v8").getHeapStatistics().heap_size_limit) || 0;
  return heapGrenzeCache;
}

// Reine Messung: nur Zahlen, keine Entscheidung. `verfuegbar: false` bedeutet, dass
// gemessen werden sollte und nicht ging — der Aufrufer entscheidet dann bewusst.
function messe(deps = {}) {
  try {
    const speicher = (deps.memoryUsage || process.memoryUsage)();
    const grenze = heapGrenze(deps);
    const heapUsed = Number(speicher && speicher.heapUsed) || 0;
    const rss = Number(speicher && speicher.rss) || 0;
    return {
      verfuegbar: true,
      heapUsedMb: Math.round(heapUsed / MB),
      heapGrenzeMb: grenze > 0 ? Math.round(grenze / MB) : null,
      heapAnteil: grenze > 0 ? Math.round((heapUsed / grenze) * 1000) / 1000 : null,
      rssMb: Math.round(rss / MB)
    };
  } catch (fehler) {
    return { verfuegbar: false, fehler: String((fehler && fehler.message) || "messung-fehlgeschlagen").slice(0, 200) };
  }
}

// Die Entscheidung. Rueckgabe:
//   { erlaubt: true,  vertagen: false, grund }                        -> Arbeit darf beginnen
//   { erlaubt: false, vertagen: true,  grund: "speicherdruck", detail } -> Arbeit VERTAGEN
//
// Fail open: ist die Messung nicht moeglich, wird NICHT gebremst. Eine kaputte Messung
// darf den Betrieb nicht anhalten; der Grund steht trotzdem im Ergebnis und im Log.
function pruefe({ env = process.env, deps = {} } = {}) {
  if (!schutzAktiv(env)) {
    return { erlaubt: true, vertagen: false, grund: "schutz-aus", messwert: null, schwelle: null };
  }
  const messwert = messe(deps);
  const grenzen = schwellen(env);
  if (!messwert.verfuegbar) {
    return { erlaubt: true, vertagen: false, grund: "nicht-messbar", messwert, schwelle: grenzen };
  }
  const gruende = [];
  if (messwert.heapAnteil !== null && messwert.heapAnteil >= grenzen.heapAnteil) {
    gruende.push(`heap-${messwert.heapAnteil}`);
  }
  if (grenzen.rssMb > 0 && messwert.rssMb >= grenzen.rssMb) {
    gruende.push(`rss-${messwert.rssMb}mb`);
  }
  if (!gruende.length) {
    return { erlaubt: true, vertagen: false, grund: "speicher-frei", messwert, schwelle: grenzen };
  }
  return {
    erlaubt: false,
    vertagen: true,
    grund: VERTAGUNGSGRUND,
    detail: gruende.join("+"),
    messwert,
    schwelle: grenzen
  };
}

// Kompakte, logbare Beschreibung ohne Objektausgabe (eine Zeile statt JSON).
function beschreibe(messwert) {
  if (!messwert) return "speicher=unbekannt";
  if (!messwert.verfuegbar) return `speicher=nicht-messbar (${messwert.fehler || "unbekannt"})`;
  return `heap=${messwert.heapUsedMb}/${messwert.heapGrenzeMb}mb`
    + `${messwert.heapAnteil !== null ? ` (${messwert.heapAnteil})` : ""}`
    + ` rss=${messwert.rssMb}mb`;
}

module.exports = {
  VERTAGUNGSGRUND,
  STANDARD_SCHWELLEN,
  schutzAktiv,
  schwellen,
  messe,
  pruefe,
  beschreibe
};
