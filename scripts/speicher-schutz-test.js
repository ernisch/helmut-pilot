"use strict";

// Helmut — Testsuite: Speicherschutz vor schwerer Arbeit (08.12.2026)
// =============================================================================================
// Prüft `lib/helmut/speicher-schutz.js` deterministisch und offline: injizierte Messwerte,
// injizierte Heapgrenze, reine Env-Objekte. Kein Netz, keine Uhr, keine KI, kein Schreibvorgang.
//
// Der Kern ist die Entscheidung, nicht die Zahl: unter Druck wird VERTAGT (ehrlicher Skip),
// bei nicht messbarem Speicher wird NICHT gebremst (fail open), und der Rueckweg
// `HELMUT_SPEICHER_SCHUTZ=off` stellt das alte Verhalten her.

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const MODUL = path.join(ROOT, "lib", "helmut", "speicher-schutz.js");
const S = require(MODUL);
const F = require(path.join(ROOT, "lib", "helmut", "cron-fairness.js"));

let pass = 0;
let fail = 0;
function check(name, ok, detail = "") {
  if (ok) { pass += 1; console.log(`  PASS  ${name}`); } else { fail += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`); }
}
function abschnitt(titel) { console.log(`\n== ${titel} ==`); }

const MB = 1024 * 1024;

// Messstand mit festen Zahlen: 100 MB von 1000 MB Heap = Anteil 0,1.
function stand({ heapMb = 100, grenzeMb = 1000, rssMb = 200 } = {}) {
  return {
    memoryUsage: () => ({ heapUsed: heapMb * MB, rss: rssMb * MB }),
    heapGrenze: () => grenzeMb * MB
  };
}

// ── 1) Messung und Entscheidung ─────────────────────────────────────────────────────────────
abschnitt("1) Messung und Entscheidung");
{
  const m = S.messe(stand({ heapMb: 100, grenzeMb: 1000, rssMb: 200 }));
  check("Messung liefert Anteil 0,1 und gerundete MB-Werte",
    m.verfuegbar === true && m.heapAnteil === 0.1 && m.heapUsedMb === 100 && m.heapGrenzeMb === 1000 && m.rssMb === 200,
    JSON.stringify(m));
}

{
  const r = S.pruefe({ env: {}, deps: stand({ heapMb: 100, grenzeMb: 1000 }) });
  check("Ohne Speicherdruck wird die Arbeit erlaubt",
    r.erlaubt === true && r.vertagen === false && r.grund === "speicher-frei", JSON.stringify(r));
  check("Die Entscheidung nennt den Messwert (keine Blackbox)",
    r.messwert && r.messwert.heapAnteil === 0.1 && r.schwelle && r.schwelle.heapAnteil === 0.85);
}

{
  // Genau auf der Schwelle (0,85) ist bereits Druck — nicht erst darueber.
  const r = S.pruefe({ env: {}, deps: stand({ heapMb: 850, grenzeMb: 1000 }) });
  check("Genau an der Schwelle (0,85) wird vertagt",
    r.erlaubt === false && r.vertagen === true && r.grund === "speicherdruck", JSON.stringify(r));
  check("Der Vertagungsgrund nennt die Messgroesse",
    typeof r.detail === "string" && /^heap-0\.85$/.test(r.detail), r.detail);
}

{
  const r = S.pruefe({ env: {}, deps: stand({ heapMb: 950, grenzeMb: 1000 }) });
  check("Deutlicher Speicherdruck vertagt ebenfalls",
    r.vertagen === true && r.messwert.heapAnteil === 0.95);
}

// ── 2) Fail open: kaputte Messung bremst den Betrieb nicht ──────────────────────────────────
abschnitt("2) Fail open (kaputte Messung)");
{
  const r = S.pruefe({ env: {}, deps: { memoryUsage: () => { throw new Error("kaputt"); }, heapGrenze: () => 1000 * MB } });
  check("Wirft die Messung, wird NICHT vertagt (fail open)",
    r.erlaubt === true && r.vertagen === false && r.grund === "nicht-messbar", JSON.stringify(r));
  check("Der Messfehler bleibt sichtbar statt still zu verschwinden",
    r.messwert && r.messwert.verfuegbar === false && /kaputt/.test(String(r.messwert.fehler || "")));
}

{
  // Ohne Heapgrenze ist kein Anteil berechenbar: auch das darf nicht bremsen.
  const r = S.pruefe({ env: {}, deps: { memoryUsage: () => ({ heapUsed: 900 * MB, rss: 900 * MB }), heapGrenze: () => 0 } });
  check("Unbekannte Heapgrenze ergibt keinen erfundenen Anteil und keine Vertagung",
    r.erlaubt === true && r.messwert.heapAnteil === null, JSON.stringify(r));
}

// ── 3) Rueckweg: Schalter aus ───────────────────────────────────────────────────────────────
abschnitt("3) Rueckweg HELMUT_SPEICHER_SCHUTZ");
{
  let messungen = 0;
  const deps = { memoryUsage: () => { messungen += 1; return { heapUsed: 990 * MB, rss: 990 * MB }; }, heapGrenze: () => 1000 * MB };
  const r = S.pruefe({ env: { HELMUT_SPEICHER_SCHUTZ: "off" }, deps });
  check("Schalter 'off' erlaubt die Arbeit ohne Vertagung",
    r.erlaubt === true && r.vertagen === false && r.grund === "schutz-aus", JSON.stringify(r));
  check("Schalter 'off' misst nicht einmal (kein Seiteneffekt)", messungen === 0, String(messungen));
}

for (const wert of ["false", "0", " OFF "]) {
  check(`Schalterwert ${JSON.stringify(wert)} schaltet ebenfalls ab`, S.schutzAktiv({ HELMUT_SPEICHER_SCHUTZ: wert }) === false);
}

check("Standard ist AN (nur 'off'/'false'/'0' schalten ab)",
  S.schutzAktiv({}) === true && S.schutzAktiv({ HELMUT_SPEICHER_SCHUTZ: "on" }) === true);

// ── 4) Schwellen ────────────────────────────────────────────────────────────────────────────
abschnitt("4) Schwellen");
{
  const r = S.pruefe({ env: { HELMUT_SPEICHER_HEAP_ANTEIL: "0.5" }, deps: stand({ heapMb: 600, grenzeMb: 1000 }) });
  check("Env-Schwelle 0,5 greift vor dem Standard 0,85",
    r.vertagen === true && r.schwelle.heapAnteil === 0.5, JSON.stringify(r));
}

for (const unbrauchbar of ["0", "1", "1.5", "-0.2", "abc", "0.85abc"]) {
  const s = S.schwellen({ HELMUT_SPEICHER_HEAP_ANTEIL: unbrauchbar });
  check(`Unbrauchbare Schwelle ${JSON.stringify(unbrauchbar)} faellt auf 0,85 zurueck`,
    s.heapAnteil === 0.85, String(s.heapAnteil));
}

{
  const aus = S.pruefe({ env: {}, deps: stand({ heapMb: 200, grenzeMb: 1000, rssMb: 600 }) });
  check("Ohne RSS-Schwelle wird RSS nicht bewertet",
    aus.vertagen === false && aus.schwelle.rssMb === 0);
  const an = S.pruefe({ env: { HELMUT_SPEICHER_RSS_MB: "500" }, deps: stand({ heapMb: 200, grenzeMb: 1000, rssMb: 600 }) });
  check("Gesetzte RSS-Schwelle 500 MB vertagt bei 600 MB RSS",
    an.vertagen === true && /rss-600mb/.test(String(an.detail)), JSON.stringify(an));
  const knapp = S.pruefe({ env: { HELMUT_SPEICHER_RSS_MB: "500" }, deps: stand({ heapMb: 200, grenzeMb: 1000, rssMb: 499 }) });
  check("Unter der RSS-Schwelle wird nicht vertagt", knapp.vertagen === false);
}

// ── 5) Vertrag mit dem Fairnesspfad ─────────────────────────────────────────────────────────
abschnitt("5) Vertrag mit cron-fairness");
check("Der Vertagungsgrund ist woertlich der Fairness-Ausgang",
  S.VERTAGUNGSGRUND === "speicherdruck" && F.AUSGANG_SPEICHERDRUCK === S.VERTAGUNGSGRUND,
  `${S.VERTAGUNGSGRUND} / ${F.AUSGANG_SPEICHERDRUCK}`);

{
  // Eine Vertagung darf den Laufdatensatz nicht als "abgeschlossen" ausgeben.
  const patch = F.laufAbschlussPatch({
    cronName: "morning-briefing", laufId: "lauf-1", startAt: Date.now(),
    speicherdruck: ["mdb-a"], kapazitaet: 0
  });
  check("Vertagte Mandate machen den Lauf 'teilweise' statt 'abgeschlossen'",
    patch && patch.laeufe && patch.laeufe["morning-briefing"].status === "teilweise"
    && patch.laeufe["morning-briefing"].ausgaenge["mdb-a"] === "speicherdruck",
    JSON.stringify(patch));
}

// ── 6) Logzeile ─────────────────────────────────────────────────────────────────────────────
abschnitt("6) Logzeile");
check("beschreibe() liefert eine Zeile ohne JSON-Objekt",
  !/[{}]/.test(S.beschreibe(S.messe(stand({ heapMb: 100, grenzeMb: 1000 }))))
  && /heap=100\/1000mb/.test(S.beschreibe(S.messe(stand({ heapMb: 100, grenzeMb: 1000 })))),
  S.beschreibe(S.messe(stand({ heapMb: 100, grenzeMb: 1000 }))));
check("beschreibe() benennt eine nicht messbare Lage ehrlich",
  /nicht-messbar/.test(S.beschreibe({ verfuegbar: false, fehler: "kaputt" })),
  S.beschreibe({ verfuegbar: false, fehler: "kaputt" }));

// ── 7) Grenzen des Moduls ───────────────────────────────────────────────────────────────────
abschnitt("7) Grenzen des Moduls");
{
  // Das Modul ist eine reine Mess-/Entscheidungsschicht: kein Netz, kein Schreibvorgang,
  // keine Uhr, keine KI. Nur die Kern-API `v8` fuer die Heapgrenze.
  const quelle = fs.readFileSync(MODUL, "utf8");
  const requires = (quelle.match(/require\((["'])[^"']+\1\)/g) || []).join(",");
  check("Keine Netz-, Datenbank-, Kindprozess- oder KI-Abhaengigkeit",
    requires === 'require("v8")', requires);
  check("Kein Schreib- oder Loeschzugriff (kein fs, kein fetch, kein supabaseRequest)",
    !/\bfs\.|\bfetch\(|supabaseRequest|writeAuthStore/.test(quelle));
}

// ── Ergebnis ────────────────────────────────────────────────────────────────────────────────
console.log(`\n== ERGEBNIS ==\nPASS ${pass}  FAIL ${fail}  (gesamt ${pass + fail})`);
if (fail) {
  console.log("Der Speicherschutz vertagt unter Druck, misst ehrlich und bremst nie wegen einer kaputten Messung —\n"
    + "genau das ist hier NICHT belegt.");
  process.exitCode = 1;
} else {
  console.log("Vertagung ist ein ehrlicher Skip: kein Versuch, kein Fehler, Wiederaufnahme im naechsten Lauf.");
}
