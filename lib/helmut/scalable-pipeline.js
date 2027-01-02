"use strict";

// Helmut — SKALIERBARER PFAD (OP-30): Scheduler und Worker ueber der Arbeitswarteschlange.
// =============================================================================================
// FLAGGRENZE — das Erste, was hier steht, weil es das Wichtigste ist:
//
//   `HELMUT_SCALABLE_PIPELINE` ist DEFAULT AUS und fail closed. Ohne ausdrueckliches `on`
//   wird von hier NICHTS aufgerufen. Der bestehende Cron-Pfad (`cronSchwererPfad` ->
//   `runCronForTenants` bzw. `runCronMitGlobalerPhase`) bleibt byte-gleich unberuehrt.
//   Es gibt in diesem Modul keinen Codepfad, der ohne gesetztes Flag externe Arbeit
//   ausloest — auch keinen Schattenlauf, auch keine Messung.
//
// KEINE DOPPELTE EXTERNE ARBEIT (Auftrag §13.4): der Riegel dafuer ist strukturell und nicht
// eine Absprache. `waehleVerarbeitungspfad()` liefert GENAU EINEN Pfad. Ist das Flag an, gibt
// es fuer die schweren Crons nur noch den Warteschlangenpfad; ist es aus, nur den bisherigen.
// Es existiert keine Konstellation, in der beide dieselbe Quelle abrufen.
//
// WAS DIESES MODUL BEWUSST NICHT TUT:
//   - Es schreibt KEINE V3-Funktion um. Handler rufen die unveraenderten Produktionsfunktionen
//     auf (`crawlAllSources`, `runUnderstandingShadow`, `runMatchingShadow`,
//     `runDecisionShadow`, `buildV3Briefing`). AUSNAHME seit Option B (Reparatursprint
//     2026-08-19): die Rohdokument-Persistenz des Warteschlangenpfads ist
//     `persistiereRohdokumenteWarteschlange` (relational, gebuendelt, ohne Blob) — der
//     Altpfad (`saveRawItems` + `persistRawDocumentsShadow`) bleibt fuer den Motor mit
//     Flag AUS byte-identisch bestehen.
//     Wo eine Bestandsfunktion nicht sicher wiederverwendbar ist, wird der Handler ehrlich als
//     `nicht-implementiert` gemeldet statt eine zweite Fachlogik zu bauen (Auftrag §6).
//   - Es aendert KEINE Cron-Zeit, KEIN Zeitbudget, KEIN Flag, KEINE Env.
//   - Es fuehrt KEINEN eigenen KI-Aufruf. Verstehen laeuft ueber den unveraenderten
//     V3-Pfad und damit ueber dessen unveraenderten globalen Deckel; das Lage-Narrativ
//     (fuenfter Auftragstyp `tenant_narrative`, E1) laeuft ueber die unveraenderte
//     Produktionsfunktion `lage.buildLageBriefing` und deren unveraenderte Gates.

const crypto = require("crypto");
const { isDeepStrictEqual } = require("node:util");
const { abschlussKlasse, istGewolltGeschlossen, istTitelOnly, grundFuerInhaltsbefund, nachschauAbschluss } = require("./quellen-abschluss");
const { istExternBlockiert } = require("./befundklassen");
const Reden = require("./reden-plaetze");
const DIP_MORGEN_PRIORITAET = 35;
const MORGENBERICHT_PRIORITAET = 55;
// NEUESTE TAGESARBEIT VOR DEM RUECKSTAND (Betreiberentscheidung 29.11.2026).
// Ohne eigene Prioritaet erbten frisch abgerufene Artikel die Vorgabe 80 — genau den
// Wert des liegen gebliebenen Rueckstands. Der Claim sortiert `priority asc, due_at asc`,
// also wurde der ALTE Stapel zuerst gelesen: Artikel waren bei der Auswertung 1-3 Tage alt,
// Verlage hatten sie geaendert, und die Analyse endete terminal. Der Wert liegt bewusst
// ZWISCHEN 50 und 80: 35-50 bleibt dem amtlichen/Termin-Pflichtbereich und der
// Morgen-Pflichtphase vorbehalten (worker-betrieb), 80 bleibt der alte Rueckstand.
const ARTIKEL_AKTUALITAET_PRIORITAET = 60;
// OP-30 CAS: nur die Flagpruefung (`casAktiv`) wird hier gebraucht — die Klassengrenze
// `verstehen` darf 1 nur ueberschreiten, wenn der atomare Vertrag aktiv ist.
const verstehenVertrag = require("./verstehen-vertrag");

// --- Flaggrenze -------------------------------------------------------------------------------

// Fail closed, exakt wie `vorgangskontext.kontextpfadEnabled`: nur eine ausdrueckliche Zusage
// schaltet ein; jeder andere Wert — leer, `off`, Tippfehler — bedeutet AUS.
function skalierbarerPfadAktiv(env = process.env) {
  const roh = String((env && env.HELMUT_SCALABLE_PIPELINE) || "").trim().toLowerCase();
  return roh === "on" || roh === "true" || roh === "1" || roh === "an";
}

// Genau EIN Pfad. Der Aufrufer bekommt eine Entscheidung, keine Menge.
function waehleVerarbeitungspfad(env = process.env) {
  return skalierbarerPfadAktiv(env)
    ? { pfad: "warteschlange", grund: "HELMUT_SCALABLE_PIPELINE" }
    : { pfad: "bestand", grund: "flag-aus" };
}

// ── EINREIHEN MIT ODER OHNE VERSANDABSICHT (OP-30-Zielarchitektur, 2026-08-13) ───────────────
// Der EINE Bauplatz der Enqueue-Wahl: ist der Dispatch aktiv (HELMUT_JOB_DISPATCH_MODE
// shadow/queue UND Warteschlange an), laeuft jedes Einreihen durch
// helmut_enqueue_job_mit_outbox — Auftrag und Versandabsicht entstehen in EINER
// Datenbanktransaktion. Ist er aus (Default), bleibt das Einreihen byte-identisch zum
// Bestand. Kein Handler und kein Planer trifft diese Wahl selbst.
function standardEnqueue(env = null) {
  const normal = (auftrag) => {
    const dispatch = require("./job-dispatch");
    if (dispatch.dispatchAktiv(env || process.env)) {
      return require("./storage").jobQueueEnqueueMitOutbox({
        ...auftrag, schemaVersion: dispatch.SCHEMA_VERSION
      });
    }
    return require("./storage").jobQueueEnqueue(auftrag);
  };
  return async (auftrag, optionen) => {
    const artikel = require("./artikel-warteschlange");
    const ergebnis = await artikel.einreihen(auftrag, normal, { env: env || process.env, ...optionen });
    return artikel.bestaetigePlanprioritaet(auftrag, ergebnis, optionen);
  };
}

// ── VERTEILTE ARBEITSKLASSENGRENZEN (OP-30-Zielarchitektur, DEFAULT AUS, fail closed) ────────
// Prozesslokale Grenzen (Worker-Parallelitaet 1–8, Google-Gate 5/Prozess) addieren sich bei
// mehreren Instanzen unkontrolliert. Mit HELMUT_KLASSEN_GRENZEN=on belegt jede Arbeit einer
// Klasse VOR der Ausfuehrung einen datenbank-atomaren Slot (Migration 20260813,
// helmut_klasse_belege) und gibt ihn danach frei; Abstuerze heilen ueber die Slot-TTL.
// FAIL CLOSED in beide Richtungen: Flag aus -> Adapter null -> Verhalten byte-identisch;
// Flag an, aber Grenze nicht pruefbar (Migration fehlt, DB-Fehler) -> es wird NICHT
// gearbeitet, die Arbeit wird ehrlich zurueckgestellt (Auftrag §12.10).
const KLASSEN_STANDARD = Object.freeze({
  // Quellenabruf: identisch zum prozesslokalen Google-Gate (Parallelitaet 5) — die Grenze
  // wandert von "je Prozess" zu "gesamtes System", sie erhoeht nichts.
  quellenabruf: 5,
  // Verstehen: 1 = die heutige globale Serialisierung, jetzt ehrlich verteilt. Mehr als 1
  // ist NUR zusammen mit HELMUT_VERSTEHEN_KONKURRENZ (Vorgangswache) sicher.
  verstehen: 1,
  // Schwere relationale Projektionen und individuelle Pakete zusammen begrenzen.
  mandatsarbeit: 2,
  // Wecksignal-Verbraucher: wie viele Drain-Laeufe gleichzeitig (Selbstweck-Kette).
  "worker-drain": 1
});

function klassenGrenzenAktiv(env = process.env) {
  const roh = String((env && env.HELMUT_KLASSEN_GRENZEN) || "").trim().toLowerCase();
  return roh === "on" || roh === "true" || roh === "1" || roh === "an";
}

// HARTER RIEGEL FUER `verstehen` (OP-30 CAS): eine Klassengrenze groesser 1 ist nur mit dem
// ATOMAREN VERSTEHENSVERTRAG sicher. Vor diesem Sprint war das eine Kommentarzeile — jetzt
// ist es Code. Ohne HELMUT_VERSTEHEN_CAS wird die konfigurierte Zahl auf 1 GEKLEMMT und
// einmalig gemeldet: Konfiguration darf eine Sicherheitszusage nie aushebeln (und ein
// vergessenes Flag darf nicht in doppelte KI-Kosten muenden).
let verstehenGrenzeGemeldet = false;

function klassenMax(klasse, env = process.env) {
  const schluessel = `HELMUT_KLASSE_${String(klasse).toUpperCase().replace(/-/g, "_")}_MAX`;
  const roh = String((env && env[schluessel]) ?? "").trim();
  const n = Number(roh);
  const gewuenscht = (roh !== "" && Number.isFinite(n) && n > 0) ? Math.floor(n) : (KLASSEN_STANDARD[klasse] ?? 1);
  if (klasse === "mandatsarbeit") return Math.min(2, gewuenscht);
  if (klasse === "verstehen" && gewuenscht > 1 && !verstehenVertrag.casAktiv(env)) {
    if (!verstehenGrenzeGemeldet) {
      verstehenGrenzeGemeldet = true;
      try {
        console.warn(`[klassen] HELMUT_KLASSE_VERSTEHEN_MAX=${gewuenscht} wird auf 1 geklemmt:`
          + " ohne HELMUT_VERSTEHEN_CAS gibt es keinen atomaren Verstehensvertrag"
          + " (Vormerkungen wuerden sich gegenseitig ueberschreiben).");
      } catch (_) { /* ignore */ }
    }
    return 1;
  }
  return gewuenscht;
}

function klassenAdapter({ env = process.env, owner = null, deps = {} } = {}) {
  if (!klassenGrenzenAktiv(env)) return null;
  const speicher = deps.klassenSpeicher || {
    belege: (o) => require("./storage").klasseBelege(o),
    // ERNEUERUNG (Korrekturlauf 2026-08-14/3): ein festes TTL ist nur dann eine echte
    // Grenze, wenn die Arbeit garantiert kuerzer ist. Externe Anbieteraufrufe sind das
    // nicht — wer laenger arbeitet, erneuert seinen Slot; scheitert die Erneuerung, hat
    // er die Grenze verloren und muss abbrechen.
    erneuere: async (slot, { ttlMs = 60000 } = {}) => {
      const r = await (deps.klasseErneuere || ((o) => require("./storage").klasseErneuere(o)))({
        slot, owner: wer, ttlMs
      }).catch(() => ({ verfuegbar: false }));
      return { erneuert: Boolean(r && r.verfuegbar !== false && r.erneuert === true) };
    },
    gebeFrei: (o) => require("./storage").klasseGebeFrei(o)
  };
  const wer = String(owner || `klassen-${crypto.randomUUID()}`);
  return {
    aktiv: true,
    erneuere: (slot, optionen) => speicher.erneuere(slot, optionen),
    belege: async (klasse, { ttlMs = 180000 } = {}) => {
      const antwort = await speicher.belege({
        klasse, max: klassenMax(klasse, env), ttlMs, owner: wer
      }).catch((error) => ({ verfuegbar: false, grund: bereinigeFehler(error) }));
      if (!antwort || antwort.verfuegbar === false) {
        return { erlaubt: false, grund: `grenze-nicht-verfuegbar:${(antwort && antwort.grund) || "unbekannt"}`, slot: null };
      }
      return {
        erlaubt: antwort.erlaubt === true,
        grund: antwort.erlaubt === true ? null : "klasse-voll",
        slot: antwort.slot || null,
        belegt: antwort.belegt
      };
    },
    gebeFrei: async (slot) => {
      if (!slot) return;
      await speicher.gebeFrei({ slot, owner: wer }).catch(() => null);
    }
  };
}

// ── FUENFTER AUFTRAGSTYP: das Lage-Narrativ ueber die Warteschlange (E1, 2026-08-09) ──────────
//
// ENTSCHEIDUNG E1 (Gruenderfreigabe nach PR #235): der einzige mandatsbezogene KI-Pfad —
// das Lage-Narrativ (`lage.buildLageBriefing`, bisher Cron `lage-briefing`, EIN Slot mit
// `maxDuration 300`) — wird als Auftragstyp `tenant_narrative` in die bestehende
// Warteschlange integriert. Kein paralleles System; der Handler ruft die UNVERAENDERTE
// Produktionsfunktion auf (Inhalt, Prompt, Modell und sichtbare Qualitaet bleiben identisch).
//
// DRITTES, EIGENES FLAG — und warum es sein MUSS (Auftrag §7: nur wenn eine unabhaengige
// sichere Kontrolle sonst unmoeglich ist — genau das ist hier der Fall):
//   1. Der Aktivierungsplan (op30-aktivierungsreife §8) schaltet die Warteschlange in
//      Stufe 2 mit 5 Mandaten scharf, E1 aber erst ab Stufe 5. Ohne eigenes Flag wuerde
//      `HELMUT_SCALABLE_PIPELINE=on` das Narrativ SOFORT mit umziehen — zwei Entscheidungen
//      an einem Schalter, bei einem Fehler nicht auswertbar (dieselbe Begruendung wie bei
//      `HELMUT_LLM_FAIRNESS`).
//   2. Der Rueckweg muss unabhaengig sein: ein Fehler im Narrativpfad darf ohne Abschaltung
//      der gesamten Warteschlange zuruecknehmbar sein — Flag `off` + Redeploy stellt den
//      bisherigen Cron-Direktpfad wieder her, die uebrigen vier Auftragstypen laufen weiter.
//
// Fail closed wie alle OP-30-Flags: nur eine ausdrueckliche Zusage schaltet ein.
function narrativFlagAktiv(env = process.env) {
  const roh = String((env && env.HELMUT_NARRATIV_QUEUE) || "").trim().toLowerCase();
  return roh === "on" || roh === "true" || roh === "1" || roh === "an";
}

// Wirksam ist der fuenfte Auftragstyp NUR mit BEIDEN Flags: ohne Warteschlange gibt es
// niemanden, der ihn plant oder abarbeitet — ein einzeln gesetztes `HELMUT_NARRATIV_QUEUE`
// ist vollstaendig wirkungslos (keine teilweise Aktivierung, Auftrag §7.2).
function narrativUeberWarteschlange(env = process.env) {
  return skalierbarerPfadAktiv(env) && narrativFlagAktiv(env);
}

// --- Fehlerbereinigung ------------------------------------------------------------------------

// Was in `last_error` landen darf. Der Auftrag verlangt: keine Geheimnisse, keine
// vollstaendigen externen Antworten, keine unnoetigen personenbezogenen Inhalte.
// Vorgehen: erst maskieren, dann kappen. Die Reihenfolge ist wichtig — ein gekappter
// Token waere immer noch ein Teiltoken.
const GEHEIMNIS_MUSTER = [
  // Bearer-/Basic-Token, JWTs, API-Keys, Supabase-/OpenAI-Schluessel, Query-Secrets
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\bBasic\s+[A-Za-z0-9+/=]{8,}/gi,
  /\beyJ[A-Za-z0-9._-]{20,}/g,                       // JWT
  /\bsk-[A-Za-z0-9_-]{16,}/g,                        // OpenAI-artig
  /\bsb[a-z]*_[A-Za-z0-9_-]{16,}/gi,                 // Supabase-artig
  // BELEGTER FEHLER (gefunden von jobqueue-sicherheit-test.js 8.1): die erste Fassung
  // verlangte den Parameternamen EXAKT — `?key=` wurde maskiert, `?service_key=` nicht.
  // Genau die zusammengesetzten Namen sind aber die haeufigen (`service_key`, `apikey`,
  // `access_token`, `anon_key`). Deshalb ist jetzt ein beliebiges Wortpraefix erlaubt.
  /([?&][\w.-]*(?:secret|token|key|password|passwd|pwd|signature|credential)=)[^&\s"']+/gi,
  /("?[\w.-]*(?:secret|token|key|password|authorization|credential)"?\s*[:=]\s*"?)[^\s",}]{6,}/gi
];

// URSACHE DER KI-FEHLER BLEIBT BELEGBAR (08.12.2026). Scheitert die KI-Stufe eines Artikels, steht beim
// ersten Versuch ein konkreter Grund in `last_error`. Die Wiederholungen (CAS-Sperre, geparkter Vorgang)
// ueberschrieben ihn mit der allgemeinen Meldung — 10 Pflichtauftraege des 08.12. standen so ohne
// erkennbare Ursache. Der bereits bereinigte fruehere Grund wird als `| zuvor: …` weitergetragen
// (nie zweimal, hoechstens 200 Zeichen); allgemeine Folgemeldungen zaehlen nicht als Grund.
const ALLGEMEINE_FOLGE = /^(?:modellausgang-unbekannt: artikel bleibt durch CAS gesperrt|artikel-pruefung-fehlgeschlagen: skipped-failed)(?: \||$)/;
function fruehGrund(lastError) {
  const alt = bereinigeFehler(lastError, 400);
  if (!alt) return "";
  const text = alt.replace(/^zurueckgestellt:\s*/i, "").trim();
  const getragen = /\| zuvor: (.+)$/.exec(text);
  if (getragen) return getragen[1].slice(0, 200);
  if (!text || ALLGEMEINE_FOLGE.test(text)) return "";
  return text.slice(0, 200);
}
function mitFruehGrund(meldung, lastError) {
  const grund = fruehGrund(lastError);
  return grund && !meldung.includes("| zuvor:") ? `${meldung} | zuvor: ${grund}`.slice(0, 400) : meldung;
}
function bereinigeFehler(roh, maxLaenge = 300) {
  let text = roh instanceof Error ? String(roh.message || roh) : String(roh == null ? "" : roh);
  if (!text) return null;
  for (const muster of GEHEIMNIS_MUSTER) {
    // ACHTUNG (belegter Fehler, beim ersten Smoke-Test gefunden): bei einem Muster OHNE
    // Fanggruppe ist das zweite Callback-Argument der OFFSET (eine Zahl), nicht die Gruppe.
    // Ein blosses `praefix ? …` haette die Trefferstelle in den Text geschrieben
    // ("13<entfernt>"). Deshalb wird ausdruecklich auf `string` geprueft.
    text = text.replace(muster, (treffer, praefix) =>
      (typeof praefix === "string" ? `${praefix}<entfernt>` : "<entfernt>"));
  }
  // Absolute URLs mit Zugangsdaten im Autoritaetsteil.
  text = text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, "$1<entfernt>@");
  // Mehrzeilige Stacktraces auf die erste Zeile reduzieren: der Rest ist Dateisystempfad-Rauschen.
  text = text.split("\n")[0].trim();
  return text.length > maxLaenge ? `${text.slice(0, maxLaenge)}…` : text;
}

// Vorübergehend oder endgueltig? Vorübergehende Fehler bekommen Backoff, endgueltige nicht.
// Konservativ: im Zweifel VORUEBERGEHEND, damit ein unbekannter Fehler nicht sofort einen
// Auftrag verbrennt. Die Versuchsobergrenze faengt den Dauerfall ohnehin ab.
function istEndgueltig(fehlertext) {
  // `budget-dauerhaft-erschoepft` (Befund O4) gehoert ausdruecklich hierher: nach der
  // Wartefrist ist weiteres Wiederholen keine Fehlerbehandlung mehr, sondern Leerlauf.
  // Endgueltig heisst hier NICHT "fuer immer verloren" — die Wiedervorlage (Befund O5)
  // holt solche Auftraege begrenzt oft zurueck.
  // `narrativ-nicht-moeglich` (fuenfter Auftragstyp): der zugrunde liegende Zustand
  // (V3-Ablage abgeschaltet, kein Profil) erledigt sich nicht durch Wiederholen.
  // `…-uebersprungen-dauerhaft`: ein V3-Lauf, der laenger als die Budgetwartefrist
  // uebersprungen wurde (Sperre, abgeschalteter Pfad), ist ein Zustand, kein Warten —
  // dieselbe Obergrenzen-Logik wie `budget-dauerhaft-erschoepft`.
  // Ein bestaetigt entfallener Quellenbedarf ist ein negativer Abschluss, kein
  // Abrufbeleg. Nur der native Claim/Finish verbraucht die verbleibenden Versuche.
  return /^quellenbedarf-entfallen(?::|$)/i.test(String(fehlertext || ""))
    || /unbekannter-aufgabentyp|payload-ungueltig|nicht-implementiert|profil-nicht-gefunden|budget-dauerhaft-erschoepft|narrativ-nicht-moeglich|verstehen-uebersprungen-dauerhaft|projektion-uebersprungen-dauerhaft|nicht-mehr-relevant/i
    .test(String(fehlertext || ""));
}

// Nur ein belegter Publikationszeitpunkt vor dem jeweiligen Fenster schliesst
// den Auftrag. Jeder Rohbeleg behaelt seine eigene Frist.
function relevanzAbschluss(dokumente, { jetztMs, env = process.env, prioritaet = null } = {}) {
  if (!Array.isArray(dokumente) || !dokumente.length || !Number.isFinite(jetztMs)) return false;
  const R = require("./artikel-tagesrelevanz");
  return dokumente.every(d => R.istBestaetigtAbgelaufen(d,
    { jetztMs, env, tage: R.fensterTageFuerDokument(d, prioritaet) }));
}

// Exponentieller Backoff mit stabiler Streuung (kein Math.random: der Test muss ihn
// nachrechnen koennen). Streuung aus der Auftrags-ID — verhindert, dass 1000 gleichzeitig
// gescheiterte Auftraege synchron wiederkommen.
function backoffMs(versuche, auftragsId, { basisMs = 30000, deckelMs = 30 * 60 * 1000 } = {}) {
  const n = Math.max(1, Number(versuche) || 1);
  const roh = Math.min(deckelMs, basisMs * Math.pow(2, n - 1));
  const streu = crypto.createHash("sha256").update(String(auftragsId || "x"), "utf8").digest().readUInt32BE(0);
  // Halb fest, halb gestreut (dasselbe Muster wie google-news-hardening.computeRetryDelayMs).
  return Math.floor(roh / 2 + (streu % Math.max(1, Math.floor(roh / 2))));
}

// Zeitgrenze EINES Auftrags. Ohne sie kann der Worker sein Laufzeitbudget nicht halten:
// `crawlAllSources` hat je EINZELNER Anfrage ein Timeout (`CRAWLER_TIMEOUT_MS`), aber KEINE
// Gesamtgrenze — belegt in docs/betrieb/vorgangskontext.md §7.6 (Befund F-REQ: einzelne
// Production-Quellen liefen 41 892 ms bei 7 000 ms Anfragelimit und `retry_count = 0`, weil
// eine Google-Quelle eine Kette von 37–98 Anfragen ausloest). Ein einziger haengender Auftrag
// wuerde sonst den ganzen Slot verbrauchen.
//
// EHRLICHE GRENZE, ausdruecklich: `Promise.race` BEENDET die urspruengliche Promise nicht
// (dieselbe Einschraenkung wie beim aeusseren Cron-Zeitlimit, R-6). Der Auftrag laeuft im
// Hintergrund weiter; der Worker gibt ihn aber NICHT als erledigt aus, sondern als
// voruebergehend gescheitert — die Lease laeuft aus und der Auftrag kehrt zurueck.
// 150000 statt 120000 (03.12.2026): Der Warteschlangen-Verstehensauftrag beschafft
// zuerst den Artikeltext (Restzeitreserve 85 s in quellen-inhaltsversorgung.js) und ruft
// danach das Modell auf (Vor-Modellstart-Reserve 55 s in verstehen-restzeit.js). Zusammen
// uebersteigen beide die bisherigen 120 s; die halbe Lease (300 s / 2 = 150 s) ist die
// harte sichere Obergrenze, darunter bleibt der Wert. Keine Aufhebung der Leaseregeln.
const AUFTRAG_MAX_MS = Math.max(5000, Number(process.env.HELMUT_JOB_TIMEOUT_MS) || 150000);

// ── EIGENE ZEITGRENZE JE AUFGABENTYP (Kapazitaetssprint 2026-08-09) ─────────────────────────
// WARUM: 120 s sind fuer einen QUELLENABRUF richtig (eine Personenquelle loest eine Kette von
// 37–98 Anfragen aus, Befund F-REQ) — fuer ein LAGE-NARRATIV sind sie zu grosszuegig. Ein
// Morgenslot hat 230 s Arbeitsbudget je Worker; ein einziger haengender Narrativauftrag
// verbraucht davon mehr als die Haelfte, und der Wiederholungslauf noch einmal so viel.
//
// DIE MESSUNG, DIE DEN WERT BEGRUENDET (Production, `llmUsage`, n = 134, 2026-07-10 bis
// 2026-08-09, rein lesend erhoben): Median 5 033 ms · p90 7 765 ms · p95 32 201 ms ·
// Maximum 471 985 ms. Entscheidend ist NICHT das Perzentil, sondern der Zusammenhang mit dem
// Ausgang: von den sieben Aufrufen ueber 21 s ist KEIN EINZIGER erfolgreich gewesen
// (20 004 / 32 201 / 63 704 / 71 189 / 171 730 / 207 215 / 450 867 / 471 985 ms — alle
// `success:false`), der langsamste ERFOLGREICHE Aufruf lag bei 20 012 ms. Ein Narrativ, das
// laenger als ~21 s braucht, ist in der gemessenen Geschichte nie fertig geworden.
//
// 45 000 ms sind daher mit Absicht mehr als das Doppelte des langsamsten je erfolgreichen
// Aufrufs: die Grenze kostet in der gemessenen Reihe KEIN einziges Narrativ und nimmt einem
// haengenden Auftrag 75 s Slotzeit ab. Sie kann nur SENKEN, nie erhoehen (`Math.min`), und
// ist ueber `HELMUT_NARRATIV_TIMEOUT_MS` verstellbar.
//
// WIRKT NUR IM WARTESCHLANGENPFAD. Der Altpfad (Cron-Direktschleife) kennt diese Grenze
// nicht und bleibt unveraendert.
const TYP_ZEITGRENZE_MS = Object.freeze({
  tenant_narrative: Math.max(5000, Number(process.env.HELMUT_NARRATIV_TIMEOUT_MS) || 45000)
});

function typZeitgrenze(typ) {
  const eigen = TYP_ZEITGRENZE_MS[String(typ || "")];
  return Number.isFinite(eigen) && eigen > 0 ? Math.min(AUFTRAG_MAX_MS, eigen) : AUFTRAG_MAX_MS;
}

function mitZeitgrenze(promise, maxMs, kennung) {
  let zeiger = null;
  const wecker = new Promise((_, ablehnen) => {
    zeiger = setTimeout(() => ablehnen(new Error(`auftrag-zeitlimit (${kennung}, ${maxMs} ms)`)), maxMs);
  });
  return Promise.race([require("./release-wartung").verfolge(promise), wecker]).finally(() => { if (zeiger) clearTimeout(zeiger); });
}

// --- Scheduler --------------------------------------------------------------------------------

// Der Scheduler PLANT nur. Er fuehrt keinen schweren externen Abruf aus (Auftrag §8) und
// gibt ehrliche Zaehler zurueck.
async function planeArbeit({
  deps = {},
  jetztMs = Date.now(),
  env = process.env,
  ganztags = false,
  // ABSOLUTES Ende der Planungsphase. Die Grenze sitzt bewusst IN der begrenzten
  // Einreiheschleife und nicht als Promise.race beim Aufrufer: Promise.race beendet
  // den Planer nicht. Der alte Aufruf konnte deshalb bereits `neu: 0` melden, waehrend
  // dieselbe Planungs-Promise im Hintergrund weiter Auftraege schrieb. Hier wird ein
  // bereits gestartetes (im Produktionsadapter selbst zeitbegrenztes) Einreihen noch
  // abgewartet; danach beginnt garantiert kein weiterer Schreibvorgang.
  planungsDeadlineMs = null
} = {}) {
  if (!skalierbarerPfadAktiv(env)) {
    return { uebersprungen: true, grund: "flag-aus", geplant: 0, neu: 0, vorhanden: 0 };
  }
  const sourceDemand = deps.sourceDemand || require("./source-demand");
  const listFullProfiles = deps.listFullProfiles || (() => require("./storage").listFullProfiles());
  // LAUFWEITER PLAN-ZWISCHENSPEICHER (Sprint 02.09.): der relationale Crawlplan
  // ist profilunabhaengig und wurde bisher je Profil neu geladen. Genau EIN
  // Objekt je Planungslauf — kein Modulzustand, keine TTL, keine Wiederverwendung
  // ueber Laeufe hinweg.
  const planCache = {};
  const quellenFuerProfil = deps.quellenFuerProfil
    || ((p) => require("./scheduler").getSourcesForProfile(p, { planCache }));
  // Zielarchitektur: mit aktivem Dispatch entstehen Auftrag UND Versandabsicht atomar.
  const enqueue = deps.enqueue || standardEnqueue(env);

  const alleProfile = await listFullProfiles();
  // AKTIVE Profile. KEINE Obergrenze, kein `slice` (Auftrag §7.12): wer aktiv ist, wird geplant.
  //
  // BELEGTER FEHLER (Abschlussreview 2026-08-08): hier stand `p.disabled !== true`. Ein
  // Mandatsprofil traegt aber gar kein Feld `disabled` — das gibt es nur am ERGEBNIS von
  // `profile-validation.validateProfile`. `p.disabled` war also immer `undefined`, die
  // Bedingung immer wahr, und der Scheduler haette JEDES Profil geplant: auch die
  // deaktivierten (`profileActive === false`) und die soft-geloeschten (`deletedAt` /
  // `geloescht_at`). In Production sind das heute drei von acht Profilen — es waeren also
  // Personensuchen, Projektionen und Briefings fuer Mandate entstanden, die der Betreiber
  // ausdruecklich abgeschaltet hat (und deren m5-Mandatswahrheit OP-25 absichert).
  // Verbindlich ist das Praedikat des Projekts, nicht ein eigenes.
  const { isDisabled } = deps.profilPruefung || require("./profile-validation");
  const aktiveProfile = (Array.isArray(alleProfile) ? alleProfile : [])
    .filter((p) => p && p.id && !isDisabled(p));
  const loeschung = require("./mandatsloeschung");
  const gesperrt = loeschung.aktiv(env)
    ? await loeschung.gesperrte(aktiveProfile.map(profil => profil.id),
      deps.mandatsloeschungRpc || require("./storage").mandatsloeschungRpc)
    : new Set();
  const profile = aktiveProfile.filter(profil => !gesperrt.has(profil.id));

  const uhr = typeof deps.now === "function" ? deps.now : Date.now;
  const planungsEnde = Number(planungsDeadlineMs);
  const hatPlanungsDeadline = Number.isFinite(planungsEnde) && planungsEnde > 0;
  // Tagesplanung liest ausschliesslich den aktuellen Quellenbedarf. Historische
  // Vormerkungen werden durch vorhandene Queue-/Recoveryauftraege bearbeitet;
  // ihre Lesefehler und Textluecken koennen den heutigen Plan nicht verhindern.

  // ── TAGESPLAN UND ROTATION (OP-30, Befund O1) ────────────────────────────────────────────
  // `llm-budget-fair` war gebaut, getestet und im Produktionspfad UNBENUTZT: weder
  // `tagesplan` noch `rotationsReihenfolge` noch `mandantenDeckel` wurden je aufgerufen, und
  // `scopeMax` war immer `null`. Damit war die Zusage "faire Rotation" eine Behauptung.
  //
  // Hier wird sie eingeloest. Der Tagesplan entscheidet NICHT, wer geplant wird — es wird
  // weiterhin jedes aktive Mandat geplant. Er liefert die REIHENFOLGE des Tages, und die
  // wandert taeglich. Der Rest (Faelligkeit im Phasenfenster) haengt daran.
  //
  // Die Schrittweite der Rotation kommt aus `tagesplan` selbst: reicht das Budget fuer alle,
  // ist die Reihenfolge stabil (dann verhungert auch niemand); reicht es NICHT, wandert sie
  // um genau die Zahl der Plaetze weiter — nach `ceil(n / Plaetze)` Tagen war jedes Mandat
  // einmal vorn (Nachweis: `llm-budget-fair.bedienteMandateUeberTage`).
  const fair = deps.fair || require("./llm-budget-fair");
  const mandatsIds = profile.map((p) => String(p.id));
  const tagesplan = fair.tagesplan({
    mandate: mandatsIds,
    deckel: globalerTagesdeckel(env),
    tag: fair.tagesSchluessel(jetztMs),
    env
  });

  const bedarf = await sourceDemand.kompiliereQuellenbedarf({
    profile, quellenFuerProfil, jetztMs, env, ganztags, rotation: tagesplan.reihenfolge
  });
  // Zeitgebundener Planungsstand fuer den spaeteren Abgleich. Er wird nur aus
  // dem tatsaechlich geladenen relationalen Plan und dem Personenkatalog
  // gebildet und in tagesplan.quellenstand (manifestHash-gebunden) abgelegt.
  // Ohne relationalen Plan bleibt er aus; der Abgleich meldet dann fail closed.
  let quellenstand = null;
  if (planCache.plan && planCache.personenkatalog) {
    try {
      quellenstand = require("./quellenarchitektur/planstand").erstelle({
        plan: planCache.plan, katalog: planCache.personenkatalog, profiles: profile
      });
    } catch (_) { quellenstand = null; }
  }
  // Der Compiler isoliert einzelne Profilfehler. Eine fehlende globale
  // Quellenfreigabe ist dagegen kein vollstaendiges, speicherbares Manifest.
  if (planCache.relationalerFehler) {
    const { KATALOG_503, KATALOG_NICHT_BESTAETIGT } = require("./quellen-planungsrest");
    const grund = planCache.relationalerFehler === KATALOG_503 && hatPlanungsDeadline && uhr() >= planungsEnde
      ? KATALOG_NICHT_BESTAETIGT : planCache.relationalerFehler;
    return { ok: false, grund, neuGeplant: false, neu: 0, vorhanden: 0 };
  }
  const mandatsarbeit = sourceDemand.planeMandatsarbeit({
    profile, jetztMs, env, ganztags, rotation: tagesplan.reihenfolge,
    morgenarbeit: true,
    // FUENFTER AUFTRAGSTYP (E1): nur mit BEIDEN Flags werden `tenant_narrative`-Auftraege
    // geplant. Ohne das Narrativflag ist der Plan byte-gleich zu vorher — der bisherige
    // Cron `lage-briefing` bleibt der einzige Narrativpfad (kein Doppelpfad, Auftrag §7.6).
    narrativAktiv: narrativUeberWarteschlange(env)
  });
  const morgenfenster = require("./quellen-arbeitsfenster").aktiv(env);
  const tagInfo = require("./quellen-tagesbetrieb").betriebstag(jetztMs, ganztags);
  if (!tagInfo) throw Error("planung-tag-unbestimmt");
  const tagesstart = tagInfo.startMs;
  // Der DB-Claim klassifiziert Morgenpflichten am UTC-Tag (`first_due_at >= v_tag`).
  // Der 24h-Plan startet am Berliner Tag; seine Pflichtfälligkeit liegt auf der
  // UTC-Tageskennung dieses Berliner Datums (01:00/02:00 Berlin), damit due_at
  // weiterhin erst nach Berliner Mitternacht liegt und der Claim sie als heute führt.
  const dbTagesbeginn = Date.parse(`${tagInfo.tag}T00:00:00Z`);
  const ersterSlot = new Date(ganztags ? dbTagesbeginn : tagesstart + 3 * 3600000).toISOString();
  // DIP hat einen eigenen API-Leser und faellt deshalb aus dem RSS-Plan.
  // Derselbe bestaetigte Tagesplan/Sourcejob traegt auch dessen begrenzte Arbeit.
  const dip = require("./dip");
  const dipProfile = dip.isDipEnabled(env) ? profile.filter(dip.mandatZulaessig).map(p => ({ p,
    status: require("./profile-validation").validateProfile(p) })).filter(({ status }) => status.usable) : [];
  const dipQuelle = { id: "dip", retrievalPathId: "rp-dip", url: "https://search.dip.bundestag.de/api/v1", crawlMethod: "dip" };
  const dipAuftraege = morgenfenster && dipProfile.length ? [{
    jobType: "source_fetch", idempotencyKey: `source_fetch|dip|geteilt|${mandatsarbeit.fenster}`,
    freshnessWindow: mandatsarbeit.fenster, tenantId: null, priority: DIP_MORGEN_PRIORITAET, maxAttempts: 5,
    dueAt: ersterSlot, payload: { art: "dip-geteilt", quelle: dipQuelle }
  }] : dipProfile.map(({ p }) => ({
    jobType: "source_fetch", idempotencyKey: `source_fetch|dip|${p.id}|${mandatsarbeit.fenster}`,
    freshnessWindow: mandatsarbeit.fenster, tenantId: p.id,
    priority: 95, maxAttempts: 5, dueAt: ersterSlot,
    payload: { mandatsId: p.id, quelle: dipQuelle }
  }));
  // Zwei aufeinanderfolgende Tagespläne können sich dasselbe UTC-Abruffenster
  // teilen. Archivaufträge behalten ihre Identität für die volle Archivwoche.
  const quellenArbeit = [...bedarf.auftraege, ...dipAuftraege].map(job =>
    ganztags && job.payload?.art !== "person-archiv"
      ? { ...job, idempotencyKey: require("./source-demand").tagesplanSchluessel(job.idempotencyKey, tagInfo.tag) }
      : job);
  const roheAuftraege = [...quellenArbeit, ...mandatsarbeit.auftraege];
  const morgenarbeit = [], profilArbeit = [], geteilteArbeit = [];
  for (const auftrag of roheAuftraege) {
    const geteilterAbruf = auftrag.jobType === "source_fetch" && auftrag.payload.art === "geteilt";
    const fruehePrioritaet = morgenfenster && auftrag.jobType === "source_fetch"
      && (auftrag.priority === DIP_MORGEN_PRIORITAET ? DIP_MORGEN_PRIORITAET
        : geteilterAbruf && (sourceDemand.amtlicheMorgenPrioritaet(auftrag.payload.quelle)
          || (ganztags && sourceDemand.berichtsquelleAmMorgen(auftrag.payload.quelle) && MORGENBERICHT_PRIORITAET)));
    if (fruehePrioritaet) morgenarbeit.push({ ...auftrag, priority: fruehePrioritaet, dueAt: ersterSlot });
    else if (auftrag.tenantId) profilArbeit.push(auftrag);
    else geteilteArbeit.push(auftrag);
  }
  // Der Journal-Cursor reiht die Morgenquellen zuerst ein. Amtliche Quellen
  // behalten den Vorrang vor den Leit- und Fachmedien.
  morgenarbeit.sort((a, b) => a.priority - b.priority);
  const alle = [...profilArbeit, ...geteilteArbeit];

  if (morgenfenster) {
    const journal = planungsrestAdapter(env, deps);
    const tag = tagInfo.tag;
    const vor = await journal.lesen(tag);
    const sicht = tagesplanSicht(tagesplan, fair, mandatsIds.length, env);
    const manifest = vor || await journal.sichereManifest(tag, {
      auftraege: [...new Map([...morgenarbeit, ...alle].map(job => [job.idempotencyKey, job])).values()]
        .map(job => job.jobType !== "source_fetch" ? job : { ...job, payload: { ...job.payload,
          faelligkeit: require("./quellen-faelligkeit").fristen(job, job.dueAt, bedarf.konfig?.archivStundenFenster, ganztags) } }),
      tagesplan: quellenstand ? { ...sicht, quellenstand } : sicht
    });
    const result = await fuehrePlanungsrestFort(manifest, { journal, enqueue, now: uhr, planungsDeadlineMs });
    return { ...result, neuGeplant: !vor, bedarf: bedarf.statistik,
      fehlerhafteProfile: bedarf.fehlerhafteProfile, fenster: mandatsarbeit.fenster };
  }
  let neu = 0, vorhanden = 0, nichtEingereiht = 0, versucht = 0, geloescht = 0;
  const gruende = new Set();
  // Production 08.09.: Bei 500 Profilen passten 1.678 Auftraege seriell nicht
  // in die bestehenden 60 s. Ab 100 Profilen hoechstens vier unabhaengige,
  // atomare Enqueues zugleich; kleine Bestaende behalten ihren seriellen Pfad.
  // Keine Erhoehung von Worker-, KI-, Abruf- oder Zeitbudgets. Die Vorranggruppen
  // bleiben getrennt: erst alle Mandate, dann geteilte Arbeit.
  const einreihParallelitaet = profile.length >= 100 ? 4 : 1;
  planen: for (const gruppe of [profilArbeit, geteilteArbeit]) {
    for (let start = 0; start < gruppe.length; start += einreihParallelitaet) {
      if (hatPlanungsDeadline && uhr() >= planungsEnde) break planen;
      const antworten = await Promise.allSettled(gruppe.slice(start, start + einreihParallelitaet)
        .map(async (auftrag) => {
          // Vor JEDEM wirklichen Schreibbeginn pruefen, auch innerhalb einer Gruppe.
          if (hatPlanungsDeadline && uhr() >= planungsEnde) return { begonnen: false };
          return { begonnen: true, ergebnis: await enqueue(auftrag) };
        }));
      // Auch bei einem Fehler erst alle schon gestarteten RPCs beobachten. Ein
      // frueher Promise.all-Abbruch liesse sonst Hintergrundschreiber zurueck.
      const fehler = antworten.find((a) => a.status === "rejected");
      if (fehler) throw fehler.reason;
      for (const antwort of antworten) {
        if (!antwort.value.begonnen) continue;
        const ergebnis = antwort.value.ergebnis;
        versucht += 1;
        if (!ergebnis || ergebnis.verfuegbar === false) {
          nichtEingereiht += 1;
          if (ergebnis && ergebnis.grund) gruende.add(String(ergebnis.grund));
          continue;
        }
        if (ergebnis.geloescht === true) geloescht += 1;
        else if (ergebnis.neu) neu += 1;
        else vorhanden += 1;
      }
    }
  }

  const ausstehend = Math.max(0, alle.length - versucht);
  const zeitbudgetErschoepft = ausstehend > 0
    && hatPlanungsDeadline
    && uhr() >= planungsEnde;

  return {
    uebersprungen: false,
    profile: profile.length,
    geplant: alle.length,
    neu,
    vorhanden,
    geloescht,
    versucht,
    ausstehend,
    zeitbudgetErschoepft,
    ...(zeitbudgetErschoepft ? { grund: "planung-zeitbudget" } : {}),
    // EHRLICH: was nicht eingereiht werden konnte, wird benannt — nicht verschwiegen
    // (CLAUDE.md §4.4). Ein Scheduler, der 7000 Auftraege plant und 7000 stillschweigend
    // verliert, wuerde sonst wie ein erfolgreicher Lauf aussehen.
    nichtEingereiht,
    gruende: [...gruende],
    ok: nichtEingereiht === 0 && ausstehend === 0,
    bedarf: bedarf.statistik,
    fehlerhafteProfile: bedarf.fehlerhafteProfile,
    fenster: mandatsarbeit.fenster,
    // Der Tagesplan wird MITGEGEBEN, nicht nur benutzt: der Worker braucht ihn fuer die
    // Budgetdeckel (`scopeMax`), und der Betreiber soll die Rotation sehen koennen.
    tagesplan: quellenstand ? { ...tagesplanSicht(tagesplan, fair, mandatsIds.length, env), quellenstand }
      : tagesplanSicht(tagesplan, fair, mandatsIds.length, env)
  };
}

// Tagesmanifest vor der ersten Einreihung; reine Folgefenster greifen nur auf
// bestaetigte Reste zu und kompilieren keine Quellen erneut.
function planungsrestAdapter(env, deps) {
  if (deps.planungsrest) return deps.planungsrest;
  return require("./quellen-planungsrest").erzeugePlanungsrest({
    request: deps.request || require("./storage").supabaseRequest,
    storeId: env.HELMUT_SUPABASE_STORE_ID || "main"
  });
}
async function fuehrePlanungsrestFort(plan, { journal, enqueue, now = Date.now, planungsDeadlineMs, maxSchritte = Infinity }) {
  let neu = 0, vorhanden = 0, geloescht = 0, versucht = 0, grund = null;
  let archivUrspruenge, planreparaturHash;
  // Pending-Altaufträge ohne eigenes Fenster erben das tatsächliche Planfenster
  // (UTC-Tag des Planbeginns), nicht den Berliner Plandag. Ohne eindeutige
  // Fensterinfo wird fail-closed weder geraten noch eingereiht.
  const fensterTag = require("./quellen-tagesbetrieb").planfensterTag(plan, now());
  const zeitAbgelaufen = () => Number.isFinite(planungsDeadlineMs) && now() >= planungsDeadlineMs;
  while (plan.cursor < plan.auftraege.length && versucht < maxSchritte) {
    if (zeitAbgelaufen()) { grund = "planung-zeitbudget"; break; }
    let job = plan.auftraege[plan.cursor];
    if (job.jobType === "source_fetch" && job.payload?.art === "person-archiv") {
      const { leseArchivUrspruenge, gleicherArchivursprung, ARCHIVLESEFEHLER, archivlesefehler, archivfehlerBindung }
        = require("./quellen-planungsrest");
      try { archivUrspruenge ||= await leseArchivUrspruenge(plan, journal); }
      catch (error) {
        grund = archivlesefehler(error) ? ARCHIVLESEFEHLER : "planung-archivursprung-nicht-bestaetigt";
        break;
      }
      if (zeitAbgelaufen()) { grund = "planung-zeitbudget"; break; }
      const alt = archivUrspruenge.get(job.idempotencyKey);
      if (alt) {
        if (!gleicherArchivursprung(alt, job)) {
          grund = "planung-archivursprung-abweichend";
          planreparaturHash = archivfehlerBindung(plan);
          break;
        }
        job = alt;
      }
    }
    // Alte bestaetigte Manifeste bleiben bytegleich. Nur der bekannte Pending-
    // Altauftrag erhaelt in der RPC-Kopie sein urspruengliches Planfenster.
    const pendingFenster = job.jobType === "document_understanding" && job.freshnessWindow == null;
    if (pendingFenster && !fensterTag) { grund = "planung-fenster-tag-unbestimmt"; break; }
    const result = await enqueue(pendingFenster
      ? { ...job, freshnessWindow: fensterTag + "T00Z" } : job); versucht++;
    if (!result || result.verfuegbar === false) { grund = "planung-einreihung-nicht-bestaetigt"; break; }
    if (result.geloescht === true) geloescht++;
    else if (result.neu) neu++;
    else vorhanden++;
    plan = await journal.bewegeCursor(plan.tag, plan, plan.cursor + 1);
  }
  return { ok: !grund, geplant: plan.auftraege.length, neu, vorhanden, geloescht, versucht,
    ausstehend: plan.auftraege.length - plan.cursor, grund,
    ...(planreparaturHash ? { planreparaturHash } : {}),
    planfensterTag: fensterTag,
    tagesplan: plan.tagesplan, planungsrest: { tag: plan.tag, cursor: plan.cursor, zustand: plan.zustand } };
}
async function setzePlanungFort({ jetztMs = Date.now(), planungsDeadlineMs = null,
  darfNeuPlanen = false, historisch = false, ganztags = false, nurProfilnachlauf = null, env = process.env, deps = {} } = {}) {
  if (!skalierbarerPfadAktiv(env) || !require("./quellen-arbeitsfenster").aktiv(env))
    return { ok: false, grund: "arbeitsfenster-aus", neuGeplant: false };
  const tagInfo = require("./quellen-tagesbetrieb").betriebstag(jetztMs, ganztags);
  if (!tagInfo) return { ok: false, grund: "planung-tag-unbestimmt", neuGeplant: false };
  const journal = planungsrestAdapter(env, deps), tag = tagInfo.tag;
  const enqueue = deps.enqueue || standardEnqueue(env), now = deps.now || Date.now;
  // Der explizite Wiederaufnahmeweg behält seine bisherige Quittung.
  if (historisch) {
    const offen = await journal.offene({ bisTag: tag, limit: 7 });
    for (const plan of offen.plaene) {
      const result = await fuehrePlanungsrestFort(plan, { journal, enqueue, now, planungsDeadlineMs });
      if (!result.ok || result.ausstehend > 0) return { ...result, neuGeplant: false };
    }
    if (offen.weitereVorhanden) return { ok: false, grund: "planung-altreste-weiter", neuGeplant: false };
  }
  const heute = await journal.lesen(tag);
  if (nurProfilnachlauf && heute?.zustand !== "fertig")
    return { ok: false, grund: "profilnachlauf-planstand-geaendert", neuGeplant: false };
  if (heute) {
    const optionen = { journal, enqueue, now, planungsDeadlineMs };
    const fenster = require("./quellen-arbeitsfenster");
    const tagesslot = ganztags && require("./quellen-tagesbetrieb").quellenslot(jetztMs);
    const altSlot = ganztags ? tagesslot && !tagesslot.pflicht && fenster.altarbeitSlot(tagesslot.slot, true)
      : fenster.altarbeitSlot(fenster.slotFuerZeit(jetztMs));
    const naechster = heute.auftraege[heute.cursor];
    const amtlicheVorarbeit = naechster?.jobType === "source_fetch" && naechster.priority >= 35 && naechster.priority <= 50;
    let altrest = null;
    async function setzeAeltestenFort(maxSchritte) {
      if (Number.isFinite(planungsDeadlineMs) && now() >= planungsDeadlineMs) return null;
      const gestern = tagInfo.gestern;
      const { plaene } = await journal.offene({ bisTag: gestern, limit: 1 });
      if (!plaene.length) return null;
      const { planungsrest, grund, ausstehend, neu, vorhanden } =
        await fuehrePlanungsrestFort(plaene[0], { ...optionen, maxSchritte });
      return { ...planungsrest, grund, ausstehend, neu, vorhanden };
    }
    // Bei langer Tagesplanung erhält der Altbestand an zwei bestehenden Terminen
    // je einen Cursor-Schritt. Amtliche heutige Einreihungen bleiben zuerst.
    if (!nurProfilnachlauf && !historisch && altSlot && naechster && !amtlicheVorarbeit) altrest = await setzeAeltestenFort(1);
    const result = await fuehrePlanungsrestFort(heute, optionen);
    if (!nurProfilnachlauf && !historisch && result.ok && altrest === null) altrest = await setzeAeltestenFort(Infinity);
    // Nach der Morgenfrist kann ein geänderter Profilstand die zwei KI-freien
    // Mandatsaufträge ergänzen. Das Quellenmanifest und die Morgenläufe bleiben bindend.
    const nachlaufJetzt = now();
    const nachlaufFrist = Math.min(planungsDeadlineMs ?? Infinity, nachlaufJetzt + 8000);
    const profilnachlauf = ganztags && !historisch && darfNeuPlanen && result.ok && result.ausstehend === 0
      && jetztMs >= require("./quellen-tagesbetrieb").zeiten(jetztMs)?.frist && nachlaufJetzt < nachlaufFrist
      ? await require("./quellen-profilnachlauf").einreihen(heute, { deps, enqueue, now, deadlineMs: nachlaufFrist,
        mandate: nurProfilnachlauf })
        .catch(() => ({ grund: "profilnachlauf-planung-nicht-bestaetigt" })) : null;
    return { ...result, neuGeplant: false, ...(altrest ? { altrest } : {}), ...(profilnachlauf ? { profilnachlauf } : {}) };
  }
  if (!darfNeuPlanen) return { ok: false, grund: "planung-fehlt", neuGeplant: false };
  if (Number.isFinite(planungsDeadlineMs) && now() >= planungsDeadlineMs)
    return { ok: false, grund: "planung-zeitbudget", neuGeplant: false };
  return planeArbeit({ jetztMs, planungsDeadlineMs, env, deps, ganztags });
}

// Die EINE Form, in der ein Tagesplan den Worker erreicht. Bewusst als eigene Funktion,
// damit es nicht zwei Bauplaetze gibt: `planeArbeit` (schwere Crons) und
// `tagesplanFuerLauf` (Narrativslot) liefern dasselbe Objekt.
function tagesplanSicht(plan, fair, mandatsBedarf, env) {
  return {
    tag: plan.tag,
    mandate: plan.mandate,
    deckel: plan.deckel,
    plaetze: plan.reihenfolge.length,
    reihenfolge: plan.reihenfolge,
    reichtFuerAlleNotwendigen: plan.reichtFuerAlleNotwendigen,
    notwendigOffen: plan.notwendigOffen,
    zuteilung: plan.zuteilung,
    global: fair.globalerTopf({ deckel: plan.deckel, mandatsBedarf, env })
  };
}

// ── Tagesplan OHNE Planung (Befund R2, Abschlussreview PR #236) ─────────────────────────────
//
// BELEGTER FEHLER: der Cron `lage-briefing` startet im Narrativzweig einen Worker, uebergab
// ihm aber KEINEN Tagesplan. Damit war `scopeMax` in jeder Reservierung `null`, die SQL-
// Funktion uebersprang den Mandantenanteil vollstaendig (`p_scope <> 'global' and
// p_scope_max is not null`), `llm-budget-fair.mandantenDeckel` blieb unbenutzt und in
// `llm_budget_counters` entstand nicht eine einzige `tenant:<id>`-Zeile — der Betreiber
// haette den mandatsbezogenen KI-Verbrauch nirgends gesehen. Das ist exakt Befund O1, und
// zwar bei genau dem Verbraucher, fuer den O1 gebaut wurde. An echter PostgreSQL 16.13
// nachgemessen (Review 2026-08-09).
//
// Dieser Einstieg liefert den Tagesplan OHNE zu planen: er kompiliert keinen Quellenbedarf
// und reiht nichts ein — er liest die aktiven Profile und rechnet die Zuteilung. Das ist
// dieselbe eine Profilabfrage, die der Altpfad an dieser Stelle ohnehin machte.
//
// EHRLICH: schlaegt etwas fehl, gibt es `null` zurueck statt zu raten. Der Worker meldet
// das dann als `budgetSchicht: "ohne-tagesplan"` — kein stiller, erfundener Deckel.
async function tagesplanFuerLauf({ deps = {}, jetztMs = Date.now(), env = process.env } = {}) {
  if (!skalierbarerPfadAktiv(env)) return null;
  try {
    const listFullProfiles = deps.listFullProfiles || (() => require("./storage").listFullProfiles());
    const { isDisabled } = deps.profilPruefung || require("./profile-validation");
    const fair = deps.fair || require("./llm-budget-fair");
    const alle = await listFullProfiles();
    const mandatsIds = (Array.isArray(alle) ? alle : [])
      .filter((p) => p && p.id && !isDisabled(p))
      .map((p) => String(p.id));
    if (!mandatsIds.length) return null;
    const plan = fair.tagesplan({
      mandate: mandatsIds,
      deckel: globalerTagesdeckel(env),
      tag: fair.tagesSchluessel(jetztMs),
      env
    });
    return tagesplanSicht(plan, fair, mandatsIds.length, env);
  } catch (_) {
    return null;
  }
}

// Der globale KI-Tagesdeckel, wie ihn der Rest des Systems liest. EINE Wahrheit: derselbe
// fail-closed-Rueckfall (50) wie in `storage.js` und im Budgetadapter unten. Er wird hier
// ausschliesslich GELESEN — dieses Modul setzt keinen Deckel und hebt keinen an.
function globalerTagesdeckel(env = process.env) {
  const roh = String((env && env.HELMUT_MAX_LLM_CALLS_PER_DAY) ?? "").trim();
  const n = Number(roh);
  return roh !== "" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 50;
}

// --- Handler ----------------------------------------------------------------------------------

// Jeder Handler bekommt (auftrag, deps) und liefert { ok, ... } oder wirft.
// Sie rufen ausschliesslich UNVERAENDERTE Bestandsfunktionen auf.

// Nur echte Crawl-Messungen quittieren. Die Diagnose darf weder den Fachausgang
// aendern noch eine neue Phase nach der Auftragsfrist starten.
async function quittiereQuellenabruf(auftrag, quelle, crawl, persistenz, fehler, deps, kontext) {
  if (typeof deps.sourceTelemetryEnabled !== "function" || !deps.sourceTelemetryEnabled()
    || typeof deps.buildSourceTelemetryRows !== "function" || typeof deps.persistSourceCrawlTelemetry !== "function"
    || typeof deps.insertSourceCrawlTelemetry !== "function") return;
  const now = typeof deps.now === "function" ? deps.now : Date.now;
  const deadline = Number(kontext.auftragsDeadlineMs), env = deps.env || process.env;
  const timeout = require("./verstehen-restzeit").speicherTimeoutMs(env);
  if (!Number.isFinite(deadline) || deadline - now() < timeout + 1000) return;
  const measured = (crawl?.results || []).filter(r => r?.sourceId === quelle.id
    && Number.isFinite(Date.parse(r.startedAt)) && Number.isFinite(Date.parse(r.finishedAt))
    && Number.isFinite(r.durationMs) && r.durationMs >= 0
    && Number.isInteger(r.itemCount) && r.itemCount >= 0);
  if (!measured.length) return; // Insbesondere keine erfundenen DIP-/Fehlermessungen.
  const loaded = measured.flatMap(r => Array.isArray(r.items) ? r.items : []);
  const incoming = loaded.length ? loaded : (Array.isArray(crawl.rawItems) ? crawl.rawItems : []);
  const persistedUnknown = incoming.length > 0 && persistenz?.ok !== true;
  const results = measured.map(r => ({ ...r,
    ...(quelle.type === "person" ? { sourceName: null } : {}),
    ...(r.ok && (fehler || persistedUnknown) ? { ok: false, status: "error", error: "persistenz-oder-verarbeitung-nicht-bestaetigt" } : {}) }));
  const confirmed = new Set(persistenz?.ok === true ? persistenz.neuIds || [] : persistenz?.bestaetigteIds || []);
  const fresh = new Set((persistenz?.neuIds || []).filter(id => confirmed.has(id)));
  const counted = new Set(), newBySource = new Map();
  for (const item of incoming) {
    if ((item?.sourceId || item?.source_id) !== quelle.id) continue;
    for (const id of rohdokumentKennungen([item], deps)) {
      if (!fresh.has(id) || counted.has(id)) continue;
      counted.add(id); newBySource.set(quelle.id, (newBySource.get(quelle.id) || 0) + 1);
    }
  }
  const rows = deps.buildSourceTelemetryRows({ runId: auftrag.id, plannedProcess: "source_fetch",
    followUpProcess: "understanding", sourceMode: require("./quellenarchitektur/source-mode").sourceMode(env),
    location: require("./source-telemetry").executionLocation(env),
    results, sourcesById: { [quelle.id]: { name: quelle.type === "person" ? null : quelle.name,
      category: quelle.category, politicalLevel: quelle.politicalLevel, level: quelle.level } },
    newBySource, retryBySource: new Map(measured.map(r => [r.sourceId, r.retryCount || 0])) });
  // Der vorhandene Writer bestaetigt die exakte Zeilenzahl. Ein Skip/UNKNOWN ist
  // keine persistierte Quittung, auch wenn der Persist-Wrapper fail-safe bleibt.
  if (deadline - now() < timeout + 1000) return;
  await mitZeitgrenze(deps.persistSourceCrawlTelemetry(rows, { enabled: deps.sourceTelemetryEnabled,
    insert: async values => {
      const written = await deps.insertSourceCrawlTelemetry(values);
      if (written?.inserted !== values.length) throw Error("quellentelemetrie-schreibausgang-unbestaetigt");
    } }), timeout, "source-telemetry");
}

const BUNDESTAG_ABRUFPAUSEN = ["bundestag-termine-zugriff-gesperrt", "bundestag-termine-http-429", "bundestag-termine-http-503"];
const LANDESFAKTEN_ABRUFPAUSEN = ["landesfakten-zugriff-nicht-bestaetigt", "landesfakten-http-429"];
const BUNDESTAG_503_WARTE_MS = 3600000;
function bundestagAbrufpause(grund, dauerMs) {
  const ms = Math.max(1000, dauerMs);
  return { ok: false, zurueckgestellt: true, grund, langeWarten: ms > 5 * 60000, bundestagAbrufpauseMs: ms };
}

async function leseQuellenAbrufpause(id, jetzt, request, gruende, fehlergrund) {
  // Eine neue Tagesplanung darf eine noch gültige Sperre für denselben Weg
  // nicht verkürzen. Die vorhandene Queue enthält Grund und Fälligkeit.
  const praefix = "zurueckgestellt: ";
  const query = new URLSearchParams({
    job_type: "eq.source_fetch", "payload->quelle->>id": "eq." + id,
    last_error: "in.(" + gruende.map(g => `"${praefix}${g}"`).join(",") + ")",
    due_at: "gt." + new Date(jetzt).toISOString(),
    select: "last_error,due_at", order: "due_at.desc", limit: "1"
  });
  const rows = await request("/rest/v1/helmut_jobs?" + query);
  if (!Array.isArray(rows) || rows.length > 1) throw Error(fehlergrund);
  if (!rows.length) return null;
  const { last_error, due_at } = rows[0];
  const grund = String(last_error || "").slice(praefix.length);
  const rest = Date.parse(due_at) - jetzt;
  if (!gruende.includes(grund) || !Number.isSafeInteger(rest) || rest <= 0) throw Error(fehlergrund);
  return bundestagAbrufpause(grund, rest);
}

function abgeschlossenerHeutigerQuellenplan(plan, tag) {
  // Die Production-Lesung validiert bereits den Planungsrest. Fuer einen
  // permanenten Negativabschluss muss auch eine injizierte Lesung denselben
  // vollstaendigen Speichervertrag tragen; ein Minimal-/Teilplan reicht nicht.
  try {
    return Boolean(plan && isDeepStrictEqual(Object.keys(plan).sort(),
      ["auftraege", "cursor", "manifestHash", "tag", "tagesplan", "version", "zustand"].sort())
      && plan.version === 1 && plan.tag === tag && Array.isArray(plan.auftraege)
      && plan.auftraege.every(j => j && typeof j === "object" && !Array.isArray(j)
        && typeof j.idempotencyKey === "string" && j.idempotencyKey)
      && new Set(plan.auftraege.map(j => j.idempotencyKey)).size === plan.auftraege.length
      && Number.isSafeInteger(plan.cursor) && plan.cursor === plan.auftraege.length && plan.zustand === "fertig"
      && Buffer.byteLength(JSON.stringify(plan)) <= require("./quellen-planungsrest").MAX_BYTES
      && plan.manifestHash === require("./briefing-speicher").hash([tag, plan.auftraege, plan.tagesplan]));
  } catch { return false; }
}

async function handleSourceFetch(auftrag, deps, kontext = {}) {
  const F = require("./quellen-faelligkeit");
  const quelle = auftrag?.payload?.quelle;
  // Ein bereits eingefrorener Tagesplan kann noch vor der Rechtepause erstellt
  // worden sein. Entscheidend ist die Laufzeit ab wirksamer Katalogpause.
  const pausierteQuelle = require("./sources").v1Sources.find(q => q.id === quelle?.id && q.rechtePause === true);
  if (pausierteQuelle && !(Date.now() < Date.parse(pausierteQuelle.rechtePauseSeit)))
    return { ok: true, uebersprungen: true, grund: "quellenrechte-pausiert" };
  const serienauftrag = require("./landesfakten-abruf").serienWeg(quelle);
  const bindung = F.quellbindung(auftrag);
  if (serienauftrag && !bindung) throw new Error("landesfakten-quittungsbindung-fehlt");
  const arbeitsfenster = require("./quellen-arbeitsfenster-aktiv").aktiv(deps.env || process.env);
  if (require("./quellen-wirtschaftsdienst").beansprucht(quelle)
    && (!arbeitsfenster || !bindung || !skalierbarerPfadAktiv(deps.env || process.env)
      || auftrag.tenantId != null || auftrag.payload.art !== "geteilt" || !kontext.auftragsBesitzer))
    throw Error("wirtschaftsdienst-quellenauftrag-ungueltig");
  // Ein Anbieter mit Abrufabstand braucht mehrere Läufe. Ohne Lease und Zwischenstand gingen die übrigen Beiträge still verloren.
  const abrufstand = require("./quellen-abrufstand"), mitAbstand = Boolean(abrufstand.anbieterFuer(quelle));
  if (mitAbstand && (!arbeitsfenster || !bindung || auftrag.tenantId != null || auftrag.payload.art !== "geteilt"
    || (auftrag.payload.abrufFortsetzung && !abrufstand.gueltig(auftrag.payload.abrufFortsetzung, quelle))))
    throw Error("abrufabstand-quellenauftrag-ungueltig");
  if (!arbeitsfenster || !bindung) return fuehreQuellenabrufAus(auftrag, deps, kontext);
  const now = deps.now || Date.now;
  const deadlineMs = kontext.auftragsDeadlineMs;
  const speicher = deps.quellenbelegSpeicher({ now, deadlineMs });
  if (auftrag.attempts > 1) {
    if (await speicher.lesen(auftrag)) return { ok: true };
    if (serienauftrag) return bundestagAbrufpause("landesfakten-quittung-unbekannt", 24 * 3600000);
  }
  const W = require("./quellen-wirtschaftsdienst");
  const ausgang = await (W.istFeed(quelle) ? fuehreWirtschaftsdienstAbrufAus(auftrag, deps, kontext, bindung)
    : fuehreQuellenabrufAus(auftrag, deps, mitAbstand ? { ...kontext, abrufStand: auftrag.payload.abrufFortsetzung?.stand } : kontext));
  // Die Beiträge dieses Laufs sind gespeichert und eingereiht. Der Auftrag wartet ohne Quittung auf den nächsten Lauf und
  // verbraucht keinen Versuch. Den Zwischenstand schreibt der gemeinsame Auftragskern unter derselben Lease.
  if (ausgang?.ok === true && ausgang.abrufRest)
    return { ok: false, zurueckgestellt: true, grund: "anbietergrenze: abrufabstand-fortsetzung",
      fortschrittPayload: { ...auftrag.payload, abrufFortsetzung: abrufstand.erstelle(ausgang.abrufRest.stand) } };
  if (ausgang?.ok === true && ausgang.abrufErgebnis) await speicher.sichern(auftrag, ausgang.abrufErgebnis, now());
  return ausgang;
}

async function fuehreWirtschaftsdienstAbrufAus(auftrag, deps, kontext, bindung) {
  const W = require("./quellen-wirtschaftsdienst");
  const leer = { art: "keine-funde", rohIds: [], analyse: [] };
  let stand = auftrag.payload.wirtschaftsdienstFortsetzung;
  if (stand && (!W.fortsetzungGueltig(stand) || stand.bindung !== bindung))
    throw Error("wirtschaftsdienst-fortsetzung-ungueltig");
  const gespeicherteFehler = W.leseEingangsfehler(stand, auftrag.payload.wirtschaftsdienstEingangsfehler) || [];
  // Ein Abschluss ohne Quittung wird mit derselben Fortsetzungsfassung und
  // ihrer gebundenen Diagnose fertiggestellt, ohne neue Originalabrufe.
  if (stand && !stand.offen.length) return { ok: true, abrufErgebnis: { ...stand.ergebnis,
    ...(gespeicherteFehler.length ? { eingangsfehler: gespeicherteFehler } : {}) } };
  const sichern = async (offen, ergebnis) => {
    const vorher = auftrag.payload;
    const { eingangsfehler, ...ergebnisKern } = ergebnis;
    const neu = W.fortsetzungsstand(bindung, offen, ergebnisKern);
    // Das Fortsetzungsformat ist Teil des Rückwegs. Die zusätzlichen Belege
    // werden daneben im selben CAS gespeichert und gelten nur für diesen Hash.
    const payload = { ...vorher, wirtschaftsdienstFortsetzung: neu };
    if (eingangsfehler?.length)
      payload.wirtschaftsdienstEingangsfehler = { fortsetzungsHash: neu.hash, belege: eingangsfehler };
    else delete payload.wirtschaftsdienstEingangsfehler;
    if (kontext.auftragsSignal?.aborted || (deps.now || Date.now)() >= kontext.auftragsDeadlineMs)
      throw Error("wirtschaftsdienst-fortsetzung-zeitbudget");
    const r = await deps.fortschritt({ id: auftrag.id, owner: kontext.auftragsBesitzer, jobType: "source_fetch", vorher, payload });
    if (r?.verfuegbar !== true || r.uebernommen !== true) throw Error("wirtschaftsdienst-fortsetzung-unbestaetigt");
    stand = neu;
    auftrag.payload = payload;
  };
  const ausgang = await fuehreQuellenabrufAus(auftrag, deps, { ...kontext,
    wirtschaftsdienstOriginale: stand?.offen,
    // Die Liste vor dem ersten Originalabruf an dieselbe Lease binden.
    sichereWirtschaftsdienstOriginale: offen => sichern(offen, leer)
  });
  if (ausgang?.ok !== true || !stand) return ausgang;
  const { wirtschaftsdienstOffen: offen = [], wirtschaftsdienstWarteMs, abrufErgebnis: aktuell } = ausgang;
  if (!W.originalListe(offen) || !offen.every(url => stand.offen.includes(url)) || !aktuell)
    throw Error("wirtschaftsdienst-fortsetzung-ungueltig");
  if (aktuell.art === "abruf-unbestaetigt" && ausgang.rohitems > 0)
    throw Error("wirtschaftsdienst-rohfassungen-unbestaetigt");
  const rohIds = [...new Set([...stand.ergebnis.rohIds, ...aktuell.rohIds])].sort();
  const analyse = new Map([...stand.ergebnis.analyse, ...aktuell.analyse].map(a => [JSON.stringify(a), a]));
  const teilfehler = [stand.ergebnis.art, aktuell.art].includes("teilweise");
  const eingangsfehler = new Map([...gespeicherteFehler, ...(aktuell.eingangsfehler || [])]
    .map(beleg => [beleg.jobId, beleg]));
  const ergebnis = { art: teilfehler ? "teilweise" : rohIds.length ? "rohfassungen" : "keine-funde",
    rohIds, analyse: [...analyse.values()], ...(eingangsfehler.size ? { eingangsfehler: [...eingangsfehler.values()] } : {}) };
  if (offen.length) {
    await sichern(offen, ergebnis);
    // Die Originale des erfolgreichen Teils sind bereits gespeichert und
    // idempotent zur Verarbeitung eingereiht. Nur der Abrufjob geht in den
    // vorhandenen begrenzten Wiederanlauf; keine vorzeitige Vollquittung.
    throw Object.assign(Error("wirtschaftsdienst-originalabruf-offen"), { retryAfterMs: wirtschaftsdienstWarteMs });
  }
  if (!rohIds.length) throw Error("wirtschaftsdienst-abstracts-unbestaetigt");
  await sichern([], ergebnis);
  return { ...ausgang, abrufErgebnis: ergebnis };
}

function bestaetigterRohdokumentKonflikt(error, id, stand) {
  const beleg = require("./storage").leseRohdokumentKonfliktBeleg(error);
  if (!beleg || beleg.id !== id || beleg.stand !== stand || beleg.dokument?.id !== id) return null;
  // ZWEI HASH-FORMEN WIE BEIM ARCHIVLESEN (F15b/F15c). Auftraege, die VOR F9
  // erzeugt wurden, tragen den damaligen Stand (volles raw, kanonisch). Wird hier
  // nur die neue Inhaltsformel geprueft, scheitert Regel A fuer jeden solchen
  // Auftrag mit `quellenstand-metadatenabweichung`, obwohl der Artikel unveraendert
  // ist (Production 03.12.2026: 21 Analysen in einem Lauf, alle aus Auftraegen
  // vom 30.11./01.12.). Geschrieben wird weiterhin ausschliesslich die neue Form.
  const roh = require("./roh-quellenstaende");
  if (!(roh.standHash(beleg.dokument) === stand || roh.standHashMitRaw(beleg.dokument) === stand)) return null;
  // Die Altform (vor F9) wird ausschliesslich fuer den belegten Ausschuss-Zweig
  // unter einem eigenen Feld freigegeben. Der allgemeine Regel-A-Pfad sieht
  // unveraendert nur den neuen kanonischen Stand und den Feedtext.
  return beleg.aussDublette === true && /^[a-f0-9]{64}$/.test(beleg.kanonischerStandAlt || "")
    ? { ...beleg, aussKanonischerStandAlt: beleg.kanonischerStandAlt }
    : beleg;
}

// Ein neuer Suchindex-Zeitstempel liefert keinen Publikationsbeleg. Der gebundene
// amtliche Original-RSS-Stand darf jedoch einen älteren textlosen Suchfund ablösen.
function istBelegteNeuereFassung(beleg) {
  // Andere Ueberschrift ohne Text: eigener Auftrag statt Eingangsfehler, er endet ehrlich als Nur-Titel.
  if (beleg?.textloserNeufund === true) return true;
  const neuDatum = Date.parse(beleg?.dokument?.published_at);
  const altDatum = Date.parse(beleg?.kanonischPublishedAt);
  return Number.isFinite(neuDatum) && Number.isFinite(altDatum) && neuDatum > altDatum
    && (beleg.dokument.source_id === beleg.kanonischSourceId || beleg.amtlicheNeufassungNachSuchfund === true)
    && beleg.dokument.url === beleg.kanonischUrl;
}

async function fuehreQuellenabrufAus(auftrag, deps, kontext) {
  let quelle = auftrag && auftrag.payload && auftrag.payload.quelle;
  if (!quelle || !quelle.id) throw new Error("payload-ungueltig: quelle fehlt");
  const modernerKern = skalierbarerPfadAktiv(deps.env || process.env);
  const arbeitsfensterAktiv = require("./quellen-arbeitsfenster-aktiv").aktiv(deps.env || process.env);
  const D = require("./source-demand");
  const art = auftrag.payload.art;
  const personAuftrag = art === "person-aktuell" || art === "person-archiv";
  const pruefePerson = personAuftrag || require("./oeffentliche-suchbegriffe").istProfilNamenssuche(quelle)
    || arbeitsfensterAktiv && D.istPersoenlich(quelle);
  const dipArtikelFehler = [];
  const btTermine = require("./quellen-bundestag-termine");
  const landesfakten = require("./landesfakten-abruf");
  const landesfaktenSerie = quelle.crawlMethod === landesfakten.SERIENMETHODE || landesfakten.serienKennung(quelle.id);
  if (landesfaktenSerie && (!landesfakten.serienWeg(quelle) || art !== "geteilt" || auftrag.tenantId != null))
    throw new Error("landesfakten-auftrag-ungueltig");
  const terminQuelle = String(quelle.id).startsWith("bt-termine-");
  if (terminQuelle && !btTermine.quelle(quelle)) throw Error("bundestag-termine-quelle");
  // Eine gesperrte Quelle endet gewollt, auch wenn sie nicht oder nicht mehr im Katalog steht. Es entscheidet die Rechteliste
  // zur Adresse im Auftrag. Die Prüfung steht vor dem Tagesplan: Ein entfernter Weg fehlt dort, und ein Altauftrag endete
  // sonst als `quellenbedarf-entfallen` oder an der Rechteschranke, also als Fehler. Ohne Abruf entsteht keine Quittung.
  if (require("./quellenrechte").quelleGesperrt(quelle))
    return { ok: true, uebersprungen: true, grund: "quellenrechte-pausiert" };
  // Der aeussere Worker-Timeout beendet nur das Warten, nicht diese Promise.
  // Nach einer verspaeteten Antwort darf deshalb keine neue Phase mehr starten.
  // Bereits gestartete Netz-/Speicheraufrufe werden hierdurch NICHT abgebrochen.
  const now = typeof deps.now === "function" ? deps.now : Date.now;
  const deadline = Number(kontext.auftragsDeadlineMs);
  const zeitAbgelaufen = () => kontext.auftragsSignal?.aborted === true
    || (Number.isFinite(deadline) && deadline > 0 && now() >= deadline);
  const zeitVertagt = () => ({ ok: false, zurueckgestellt: true,
    zeitbudgetErschoepft: true, grund: "quellenabruf-zeitbudget" });
  if (zeitAbgelaufen()) return zeitVertagt();
  if (landesfaktenSerie && (!arbeitsfensterAktiv || !modernerKern))
    return { ok: false, zurueckgestellt: true, grund: "landesfakten-nur-quellenarbeitsfenster" };
  if (terminQuelle) {
    const warteMs = require("./quellen-arbeitsfenster").wartezeitFuerAltenTerminauftrag(auftrag.firstDueAt);
    if (warteMs) return bundestagAbrufpause("bundestag-termine-heutige-pflichtquellen-vorrang", warteMs);
  }
  const ganztags = deps.ganztags === true;
  const tagInfo = require("./quellen-tagesbetrieb").betriebstag(now(), ganztags);
  if (!tagInfo) return bundestagAbrufpause("quellen-tag-unbestimmt", 60000);
  const tag = tagInfo.tag;
  const alteFaelligkeit = arbeitsfensterAktiv && Date.parse(auftrag.firstDueAt) < tagInfo.startMs;
  const historisch = alteFaelligkeit && !terminQuelle && quelle.crawlMethod !== "dip";
  if (historisch) {
    // Ein alter Payload erteilt kein aktuelles Abrufrecht. Die heutige
    // Definition muss einschließlich des Mandats und der Nutzungsflags passen.
    let plan;
    try { plan = await deps.leseHeutigenQuellenplan(tag); }
    catch (error) {
      return bundestagAbrufpause("quellenplan-lesefehler: " + (bereinigeFehler(error) || "unbekannt"), 24 * 3600000);
    }
    if (zeitAbgelaufen()) return zeitVertagt();
    const F = require("./quellen-faelligkeit");
    const identitaet = F.abrufIdentitaet(auftrag);
    const bestaetigt = Array.isArray(plan?.auftraege) && plan.auftraege.find(j => {
      const q = j?.payload?.quelle;
      if (j?.jobType !== "source_fetch" || !q || (quelle.retrievalPathId && quelle.retrievalPathId !== q.retrievalPathId)) return false;
      if (F.abrufIdentitaet(j) === identitaet) return true;
      if (art === "person-archiv" && j.payload.art === art && auftrag.tenantId && j.tenantId === auftrag.tenantId
        && isDeepStrictEqual(D.archivQuelleZumVergleich(q), D.archivQuelleZumVergleich(quelle))) return true;
      // Der aktuelle öffentliche Suchweg darf einen alten HTML-Ersatz entfernen.
      // Der ursprüngliche Feed und die Katalogbindung müssen exakt übereinstimmen.
      return art === "geteilt" && j.payload.art === "geteilt" && auftrag.tenantId == null && j.tenantId == null
        && quelle.retrievalPathId && q.type === quelle.type && q.category === quelle.category && !D.istPersoenlich(q)
        && q.crawlMethod === "rss" && q.url === q.rssUrl && String(q.url).startsWith("https://news.google.com/rss/search?")
        && D.abrufwege(q).length === 1
        && F.abrufIdentitaet({ ...auftrag, payload: { quelle: { ...quelle, url: q.url } } }) === F.abrufIdentitaet(j);
    });
    if (!bestaetigt) {
      const abgeschlossen = abgeschlossenerHeutigerQuellenplan(plan, tag);
      if (zeitAbgelaufen()) return zeitVertagt();
      if (abgeschlossen && require("./quellen-tagesbetrieb").betriebstag(now(), ganztags)?.tag === tag)
        throw Error("quellenbedarf-entfallen: heutiger Tagesplan bestaetigt keinen identischen Abruf");
      return bundestagAbrufpause("quellenbedarf-nicht-mehr-bestaetigt", 24 * 3600000);
    }
    quelle = bestaetigt.payload.quelle;
    if (zeitAbgelaufen()) return zeitVertagt();
  }
  if (pruefePerson || (historisch && auftrag.tenantId != null)) {
    const mandatsId = auftrag.tenantId;
    const profil = mandatsId ? await deps.leseQuellenprofil(mandatsId) : null;
    if (zeitAbgelaufen()) return zeitVertagt();
    if (!profil || profil.id !== mandatsId || require("./profile-validation").isDisabled(profil))
      return bundestagAbrufpause("quellenmandat-nicht-mehr-aktiv", 24 * 3600000);
    if (pruefePerson) {
      const S = require("./scheduler");
      const katalog = await deps.lesePersonenkatalog();
      if (zeitAbgelaufen()) return zeitVertagt();
      const erwartet = S.personNewsSourceAusKatalog(profil, katalog);
      const [feed, weitererFeed] = D.abrufwege(quelle);
      const archiv = art === "person-archiv";
      const suchlink = q => archiv ? D.archivQuelleZumVergleich(q, feed).url : q.url;
      if (!personAuftrag || quelle.type !== "person" || quelle.crawlMethod !== "rss"
        || !S.profilQuellenErlaubt(profil, deps.env || process.env) || require("./config").profileCompleteness(profil).empty
        || erwartet.id !== quelle.id || suchlink(erwartet) !== suchlink(quelle) || !erwartet.rssUrls.includes(feed)
        || weitererFeed || D.istArchivweg(feed) !== archiv || !erwartet.queryTerms.length)
        return bundestagAbrufpause("personensuche-nicht-mehr-bestaetigt", 24 * 3600000);
      // Suchbegriffe aus dem gebundenen Profil ergänzen. Der gespeicherte
      // Archivauftrag und seine ursprüngliche Fälligkeit bleiben erhalten.
      quelle = { ...erwartet, url: feed, rssUrl: feed, rssUrls: [feed] };
    }
  }
  // Das Netz muss VOR dem harten Promise.race enden: Providerquittung und
  // Klassenfreigabe benoetigen danach je eine bestehende Speicherfrist.
  // Dies begrenzt keine bereits gestartete Persistenz und bestaetigt keinen
  // unbekannten Schreibausgang. Deren bestehende UNKNOWN-Wachen bleiben aktiv.
  const netzDeadline = Number.isFinite(deadline) && deadline > 0
    ? deadline - 2 * require("./verstehen-restzeit").speicherTimeoutMs(deps.env || process.env) - 1000 : null;
  const netzZeitFehlt = () => zeitAbgelaufen() || (netzDeadline !== null && now() >= netzDeadline);
  if (quelle.crawlMethod !== "dip" && netzZeitFehlt()) return zeitVertagt();

  // VERTEILTE KLASSENGRENZE (Auftrag §12, DEFAULT INERT): mit aktiven Klassengrenzen
  // belegt der Abruf einen systemweiten `quellenabruf`-Slot. Ist die Klasse voll oder
  // die Grenze nicht pruefbar, wird EHRLICH zurueckgestellt — kein Versuch verbraucht,
  // kein Abruf ohne Grenze (fail closed). Der moderne Worker verlangt den Adapter.
  let klassenSlot = null;
  if (deps.klassen && typeof deps.klassen.belege === "function") {
    const freigabe = await deps.klassen.belege("quellenabruf", { ttlMs: 360000 });
    if (!freigabe || freigabe.erlaubt !== true) {
      return {
        ok: false, zurueckgestellt: true,
        grund: `klassengrenze-belegt: quellenabruf${freigabe && freigabe.grund ? ` (${freigabe.grund})` : ""}`
      };
    }
    klassenSlot = freigabe.slot;
  }
  let bilanz = null, persistenz = null, verarbeitungsFehler = null;
  try {
  if (zeitAbgelaufen()) return zeitVertagt();

  // Öffentliche Faktenstände nutzen den Abrufslot und Rohspeicher, ohne
  // Analysejobs für Kalender- oder Verzeichnisfassungen anzulegen.
  if (landesfaktenSerie) {
    const env = deps.env || process.env;
    const [katalog, profiles] = await Promise.all([deps.leseLandesfaktenKatalog(), deps.listFullProfiles()]);
    if (netzZeitFehlt()) return zeitVertagt();
    const pause = await deps.leseLandesfaktenAbrufpause(quelle.id, now());
    if (pause) return pause;
    if (netzZeitFehlt()) return zeitVertagt();
    let schreibt = false;
    try {
      return await landesfakten.serienAufnahme(quelle, {
        katalog, profiles, env, now, deadlineMs: netzDeadline, abbruchSignal: kontext.auftragsSignal,
        reserveOriginal: () => deps.reserviereBundestagOriginal({ env }),
        fetchUrl: (url, depth, opts) => deps.bundestagTermineFetch(url, depth,
          { ...opts, env, klassen: deps.klassen, klassenSlot }),
        persist: rows => {
          schreibt = true;
          return deps.persistRohdokumente(rows, { runId: auftrag.id });
        }
      });
    } catch (error) {
      // Nach Beginn der Speicherung muss der Versuch gebucht bleiben.
      // Eine Fristvertagung würde den Wiederholungs-Readback überspringen.
      if (schreibt) throw new Error("landesfakten-speicherausgang-unbekannt", { cause: error });
      if (error.statusCode === 429) {
        const retryAfter = Number.isSafeInteger(error.retryAfterMs) ? error.retryAfterMs : 0;
        return bundestagAbrufpause("landesfakten-http-429", Math.max(retryAfter, backoffMs(auftrag.attempts, auftrag.id)));
      }
      if (error.statusCode === 403 || error.statusCode === 451
          || /(?:robots-(?:format|gesperrt)|nutzungsvorbehalt|termine-weiterleitung)$/.test(error.message))
        return bundestagAbrufpause("landesfakten-zugriff-nicht-bestaetigt", 24 * 3600000);
      if (netzZeitFehlt() || error.message === "landesfakten-zeitbudget") return zeitVertagt();
      throw error;
    }
  }
  // 1. Abruf — die unveraenderte Produktionsfunktion, mit derselben Google-Haertung.
  if (terminQuelle) {
    // Frische Katalog-/Rechtepruefung VOR Netz. Die Ausgabe liest nur gespeicherte
    // Belege; dieser Quellenauftrag erzeugt weder private Termine noch KI-Arbeit.
    const katalog = await deps.leseBundestagTermineKatalog();
    if (!btTermine.freigabe(quelle, katalog))
      return bundestagAbrufpause("bundestag-termine-rechte-oder-aktivierung-offen", 24 * 3600000);
    if (netzZeitFehlt()) return zeitVertagt();
    const pause = await deps.leseBundestagAbrufpause(quelle.id, now());
    if (pause) return pause;
    if (netzZeitFehlt()) return zeitVertagt();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(Error("bundestag-termine-zeitbudget")),
      Math.max(0, (netzDeadline ?? now()) - now()));
    try {
      const signal = kontext.auftragsSignal ? AbortSignal.any([controller.signal, kontext.auftragsSignal]) : controller.signal;
      const optionen = { now, deadlineMs: netzDeadline, signal };
      const terminstand = await btTermine.aufnahme(quelle, { katalog, now, deadlineMs: netzDeadline,
        signal, save: deps.sichereBundestagTerminstand,
        auftragId: auftrag.id,
        teilspeicher: deps.bundestagTerminTeilspeicher?.(optionen),
        originaleWiederverwendenSeit: alteFaelligkeit ? Date.parse(tag) : null,
        reserveOriginal: () => deps.reserviereBundestagOriginal({ env: deps.env || process.env, pflichtOriginal: true }),
        fetchUrl: (url, depth, opts) => deps.bundestagTermineFetch(url, depth, {
          ...opts, env: deps.env || process.env, klassen: deps.klassen, klassenSlot }) });
      return terminstand.ok !== true ? terminstand : { ...terminstand, abrufErgebnis: { art: "terminstand",
        standHash: terminstand.standHash, belegHash: terminstand.belegHash,
        ...(terminstand.listenErsatz ? { listenErsatz: true } : {}),
        ...(terminstand.wiederverwendet ? { wiederverwendet: true } : {}),
        ...(terminstand.conflicts.length ? { quellenkonflikt: true } : {}),
        ...(terminstand.unveraendertBelegHash ? { unveraendertBelegHash: terminstand.unveraendertBelegHash } : {}) } };
    } catch (error) {
      if (error.statusCode === 403 || error.statusCode === 451
        || /^bundestag-termine-(?:robots-gesperrt|nutzungsvorbehalt)$/.test(error.message)) {
        return bundestagAbrufpause("bundestag-termine-zugriff-gesperrt", 24 * 3600000);
      }
      if (error.statusCode === 429) {
        const retryAfter = Number.isSafeInteger(error.retryAfterMs) ? error.retryAfterMs : 0;
        return bundestagAbrufpause("bundestag-termine-http-429", Math.max(retryAfter, backoffMs(auftrag.attempts, auftrag.id)));
      }
      if (error.statusCode === 503 && arbeitsfensterAktiv) {
        const alterMs = now() - Date.parse(auftrag.firstDueAt);
        // Stundenlange Überlastung soll die Versuche eines Tagesauftrags nicht
        // in den ersten Fenstern verbrauchen. Danach gilt die normale Fehlergrenze.
        if (alterMs >= 0 && alterMs < 24 * BUNDESTAG_503_WARTE_MS) {
          const retryAfter = Number.isSafeInteger(error.retryAfterMs) ? error.retryAfterMs : 0;
          return bundestagAbrufpause("bundestag-termine-http-503", Math.max(retryAfter, BUNDESTAG_503_WARTE_MS));
        }
      }
      if (controller.signal.aborted || error.message === "bundestag-termine-zeitbudget") return zeitVertagt();
      throw error;
    } finally { clearTimeout(timer); }
  } else if (quelle.crawlMethod === "dip") {
    const dip = require("./dip"), env = deps.env || process.env;
    const geteilt = auftrag.payload.art === "dip-geteilt";
    if (quelle.id !== "dip" || quelle.retrievalPathId !== "rp-dip" || quelle.url !== "https://search.dip.bundestag.de/api/v1"
      || (geteilt ? auftrag.tenantId != null || Object.hasOwn(auftrag.payload, "mandatsId")
        : typeof auftrag.payload.mandatsId !== "string" || auftrag.tenantId !== auftrag.payload.mandatsId))
      throw Error("dip-auftrag-ungueltig");
    const [profile, katalog] = await Promise.all([deps.listFullProfiles(), deps.leseDipKatalog()]);
    if (zeitAbgelaufen()) return zeitVertagt();
    if (!Array.isArray(profile) || !Array.isArray(katalog?.retrievalPaths)) throw Error("dip-zulassung-nicht-pruefbar");
    const V = require("./profile-validation"), aktive = profile.filter(p => dip.mandatZulaessig(p)
      && !V.isDisabled(p) && V.validateProfile(p).usable);
    const ziel = geteilt ? aktive : aktive.find(p => p.id === auftrag.payload.mandatsId);
    if (!ziel || (geteilt && !ziel.length) || !dip.quellenwegAktiv(katalog) || !dip.isDipEnabled(env))
      return bundestagAbrufpause("dip-quelle-oder-profil-nicht-aktiv", 24 * 3600000);
    const kosten = require("./betriebskosten-budget");
    if (kosten.aktiv(env)) kosten.pruefeProfile(kosten.vertrag(env), profile, env);
    const now = deps.now || Date.now;
    // KONKRETE AUFTRAGSGRENZE statt fester 12 (Befund 30.11.2026): Die gezielte
    // Termin-Nachladung ergaenzt bis zu 8 Drucksachen aus den Tagesordnungen. Mit dem
    // alten festen Deckel 12 endete der Abruf dann mit "dip-eingang-ungueltig" und es
    // wurde NICHTS gespeichert — die Nachladung waere wirkungslos geblieben.
    // Je Profil 12 Titeltreffer, die Drucksachen aus Ausschuss- und Personenbezug
    // und die Reden der Person und zu den Themen.
    const Bezug = require("./dip-bezug");
    const jeProfil = 12 + Bezug.UEBERWEISUNGEN_JE_PROFIL + Bezug.JE_PROFIL + 2 * require("./dip-reden").JE_PROFIL;
    const dipHoechstzahl = (geteilt ? jeProfil * ziel.length : jeProfil) + require("./dip-terminnachladung").MAX;
    // An DIP geht nur der im Quellenkatalog freigegebene öffentliche Name des Mandats.
    const { katalogPersonenname } = require("./oeffentliche-suchbegriffe");
    const personen = new Map([].concat(ziel).map(p => [String(p.id), katalogPersonenname(p.id, katalog)]));
    const deadlineMs = Number(kontext.auftragsDeadlineMs) - 3 * require("./verstehen-restzeit").speicherTimeoutMs(env) - 1000;
    if (!Number.isFinite(deadlineMs) || deadlineMs <= now())
      return { zurueckgestellt: true, grund: "dip-zeitbudget" };
    let docs;
    try { docs = await deps.dipQueueDocuments(ziel, { deadlineMs, now, env, klassen: deps.klassen, slot: klassenSlot, personen }); }
    catch (error) {
      if (error?.code === "DIP_TIME_BUDGET") return { zurueckgestellt: true, grund: "dip-zeitbudget" };
      if (error?.code === "DIP_ANBIETERSTEUERUNG_INAKTIV")
        return bundestagAbrufpause("dip-anbietersteuerung-nicht-aktiv", 60 * 60000);
      throw error;
    }
    if (zeitAbgelaufen()) return zeitVertagt();
    if (!Array.isArray(docs) || docs.length > dipHoechstzahl) throw Error("dip-eingang-ungueltig");
    const items = [], Q = require("./dip-quellfelder");
    const grund = "dip-quellfelder-nicht-bestaetigt";
    const fingerabdruck = require("./briefing-speicher").hash;
    for (const doc of docs) {
      let item = null, diagnose;
      const beiAblehnung = befund => { diagnose = befund; };
      try { item = { ...deps.dipDocToRawItem(doc, beiAblehnung), retrievalPathId: "rp-dip" }; }
      catch (error) {
        if (!modernerKern) throw error;
        diagnose = Q.diagnose("abbildung", "dokument", "abbildung-fehlgeschlagen");
      }
      if (item && Q.lese(item, diagnose ? undefined : beiAblehnung)) { items.push(item); continue; }
      if (!modernerKern) throw Error(grund);
      diagnose = dip.quellfelderDiagnose(doc) || diagnose;
      // Diagnosefingerabdruck und reproduzierbare Regelverletzung, keine Rohdaten.
      const stand = fingerabdruck({ version: 2, quelle: "dip", dokument: doc ?? null, diagnose });
      let id = `rd-${stand}`;
      try { id = require("./dedup").toRawDocumentRow(item)?.id || id; } catch { /* Diagnose bleibt identifizierbar. */ }
      dipArtikelFehler.push({ id, stand, grund, diagnose,
        ...(/^\d{1,20}$/.test(String(doc?.id || "")) ? { dipDokumentId: String(doc.id) } : {}) });
    }
    if (modernerKern) for (const fehlend of dip.ausgelasseneQueueEingaenge(docs)) {
      const { dipDokumentId, diagnose, seite, position } = fehlend;
      const stand = fingerabdruck({ version: 2, quelle: "dip", diagnose,
        ...(dipDokumentId ? { dipDokumentId } : { seite, position }) });
      dipArtikelFehler.push({ id: `rd-${stand}`, stand, grund, diagnose,
        ...(dipDokumentId ? { dipDokumentId } : {}) });
    }
    // AMTLICHER VOLLTEXT (§ 5 UrhG, amtliches Werk): Der Text kommt mit der DIP-Antwort.
    // Fehlt er dort noch, folgt hier der Auszug aus der Drucksachen-PDF.
    // Fail-open — ohne Text bleibt das Dokument unveraendert beim Titel. Der Abruf
    // laeuft ueber den bereits injizierten, gehaerteten Quellenweg; ohne diesen Weg
    // wird NICHTS abgerufen (kein impliziter Fallback — Offline-Tests bleiben netzfrei).
    const dipVolltextAbruf = deps.dipVolltextFetch || deps.bundestagTermineFetch;
    if (items.length && typeof dipVolltextAbruf === "function") {
      try {
        const V = require("./dip-volltext");
        if (V.aktiv(env)) {
          const dipVolltext = await V.anreichern(items, {
            fetchUrl: dipVolltextAbruf,
            signal: kontext.auftragsSignal, deadlineMs, now, env, maxDokumente: Math.min(items.length, 12)
          });
          if (dipVolltext.fehlgeschlagen)
            console.warn("[dip-volltext]", JSON.stringify({ angereichert: dipVolltext.angereichert,
              fehlgeschlagen: dipVolltext.fehlgeschlagen, gruende: dipVolltext.gruende }));
        }
      } catch (error) { console.warn("[dip-volltext] fehlgeschlagen:", error && error.message); }
    }
    const dipAusschuesse = dip.queueAusschussstand(docs);
    bilanz = { rawItems: items, results: [{ ok: true, status: items.length ? "ok" : "empty", items,
      ...(dipAusschuesse.length ? { dipAusschuesse } : {}) }] };
  } else {
    // Nach der Klassenreservierung neu pruefen: ihre Laufzeit darf die absolute
    // Frist nicht verschieben. Ein zu kurzer Rest startet weder Netz noch Retry.
    if (netzZeitFehlt()) return zeitVertagt();
    const controller = netzDeadline === null ? null : new AbortController();
    const abbruchSignal = controller && kontext.auftragsSignal
      ? AbortSignal.any([controller.signal, kontext.auftragsSignal]) : controller?.signal || kontext.auftragsSignal;
    const fristFehler = Object.assign(new Error("quellenabruf-zeitbudget"), { code: "HELMUT_SOURCE_DEADLINE" });
    const timer = controller ? setTimeout(() => controller.abort(fristFehler), Math.max(0, netzDeadline - now())) : null;
    const sleep = controller ? ms => new Promise((resolve, reject) => {
      if (abbruchSignal.aborted) { reject(abbruchSignal.reason); return; }
      let t;
      const fertig = () => { abbruchSignal.removeEventListener("abort", abbrechen); resolve(); };
      const abbrechen = () => { clearTimeout(t); abbruchSignal.removeEventListener("abort", abbrechen); reject(abbruchSignal.reason); };
      t = setTimeout(fertig, ms); abbruchSignal.addEventListener("abort", abbrechen, { once: true });
    }) : undefined;
    try {
    const hardening = deps.hardeningConfig();
    const gate = hardening.enabled ? deps.createGate(hardening, sleep ? { sleep } : {}) : null;
    if (netzZeitFehlt()) return zeitVertagt();
    bilanz = await deps.crawlAllSources([quelle], {
    googleGate: gate,
    cooldown: { active: false, skipGoogle: false, reason: null },
    hardeningConfig: hardening,
    ...(abbruchSignal ? { abbruchSignal, sleep, deadlineMs: netzDeadline, now } : {}),
    // Nur der native Quellenauftrag erlaubt den geprueften Originalauszug.
    cellarExcerpt: (items, source, fetchUrl) => deps.enrichEurlexExcerpt(items, source,
      { env: deps.env || process.env, now, deadlineMs: netzDeadline ?? deadline,
        fetchUrl: abbruchSignal ? (url, depth, opts = {}) => {
          if (abbruchSignal.aborted) return Promise.reject(abbruchSignal.reason);
          const signal = opts.abbruchSignal ? AbortSignal.any([abbruchSignal, opts.abbruchSignal]) : abbruchSignal;
          if (signal.aborted) return Promise.reject(signal.reason);
          return fetchUrl(url, depth, { ...opts, abbruchSignal: signal });
        } : fetchUrl }),
    // Der Compiler dedupliziert bereits die Abrufdefinition pro Zeitfenster;
    // UNIQUE-Schluessel und Auftragslease verhindern parallele Doppelarbeit.
    // Das alte Prozessgedaechtnis merkt einen Versuch VOR Abruf/Persistenz.
    // Es darf einen echten Queue-Retry deshalb nicht als leeren Erfolg ersetzen.
      sharedLedger: null,
      ...(kontext.abrufStand ? { abrufStand: kontext.abrufStand } : {}),
      ...(deps.leseQuellenbeitraege ? { leseQuellenbeitraege: deps.leseQuellenbeitraege } : {}),
      ...(kontext.wirtschaftsdienstOriginale ? { wirtschaftsdienstOriginale: kontext.wirtschaftsdienstOriginale } : {}),
      ...(kontext.sichereWirtschaftsdienstOriginale
        ? { sichereWirtschaftsdienstOriginale: kontext.sichereWirtschaftsdienstOriginale } : {}),
      googleOriginale: deps.googleOriginale && quelle.type === "person" ? new Map() : deps.googleOriginale,
      ...(auftrag.tenantId == null && auftrag.payload.art === "geteilt" && deps.googleOriginale
        ? { leseGoogleArtikelfundstellen: deps.leseGoogleArtikelfundstellen } : {})
    });
    } catch (error) {
      // Erst die tatsaechlich beendete Crawl-Promise erlaubt eine bekannte
      // Vertagung. Ein haengender Handler bleibt im aeusseren UNKNOWN-Riegel.
      if (!abbruchSignal?.aborted) throw error;
      return zeitVertagt();
    } finally { if (timer !== null) clearTimeout(timer); }
    if (abbruchSignal?.aborted || netzZeitFehlt()) return zeitVertagt();
  }
  if (zeitAbgelaufen()) return zeitVertagt();

  const ergebnis = (bilanz.results || [])[0] || {};
  if (modernerKern && /^skipped(?:-|$)/.test(ergebnis.status || ""))
    return { ok: false, zurueckgestellt: true, grund: "abruf-uebersprungen-" + ergebnis.status };
  if (ergebnis.ok === false) {
    // Eine belegte Anbieterpause muss den gemeinsamen Worker erreichen: dort
    // wird ohne Fehlversuchsverbrauch vertagt. Ein neuer nackter Error verlor
    // diesen Beleg und konnte sogar den letzten erlaubten Versuch verbrauchen.
    const error = new Error(ergebnis.error || "abruf-fehlgeschlagen");
    if (ergebnis.anbieterVertagung && typeof ergebnis.anbieterVertagung === "object")
      error.anbieterVertagung = ergebnis.anbieterVertagung;
    throw error;
  }

  // 2. OPTION B (Reparatursprint 2026-08-19): Rohitems werden KANONISCH RELATIONAL
  //    persistiert (`raw_documents`, gebuendelt, ignore-duplicates) — der Warteschlangenpfad
  //    fasst die zentralen Blob-Zeilen `main`/`main-auth` JE AUFTRAG NICHT MEHR an.
  //    Belegter Anlass: Row-Lock-Konvoi auf der 1,29-MB-Zeile `main` unter Parallelitaet 4
  //    (jeder Auftrag las UND schrieb die volle Zeile via `saveRawItems`), 0 von 193
  //    Auftraegen im Aktivierungslauf 18.08. 20:00 UTC — Runbook
  //    op30-aktivierung-5-mandate.md §27. Die NEU-Erkennung liegt jetzt in der relationalen
  //    Ablage selbst (`ignore-duplicates` + `return=representation` liefert exakt die neu
  //    eingefuegten Kennungen) statt in der Blob-Deduplizierung.
  const roh = bilanz.rawItems || [];
  // Auch Archivfundstellen ausserhalb der Kandidatenauswahl bleiben erhalten.
  // Die vollstaendige Ablage ist keine Freigabe fuer neue Tages-Modellarbeit.
  const geladen = (bilanz.results || []).flatMap(r => Array.isArray(r.items) ? r.items : []);
  const eingang = geladen.length ? geladen : roh;
  const tagesauswahl = modernerKern && auftrag.payload.art !== "person-archiv";
  if (zeitAbgelaufen()) return zeitVertagt();
  persistenz = eingang.length
    ? await deps.persistRohdokumente(eingang, { runId: auftrag.id,
      tagesauswahl: tagesauswahl && auftrag.tenantId == null && auftrag.payload.art === "geteilt",
      ...(auftrag.tenantId == null && auftrag.payload.art === "geteilt" && deps.googleOriginale instanceof Map
        && ergebnis.gespeicherteGoogleLinks !== eingang.length ? { googleFundstellenQuelle: quelle } : {}) })
    : { ok: true, neuIds: [], vorhandene: 0, anfragen: 0 };
  if (zeitAbgelaufen()) return zeitVertagt();
  const persistenzArtikelFehler = modernerKern && Array.isArray(persistenz?.artikelFehler) ? persistenz.artikelFehler : [];
  let artikelFehler = [...dipArtikelFehler, ...persistenzArtikelFehler];
  const persistenzOffen = eingang.length && (!persistenz || persistenz.ok !== true);

  // ERFOLG WIRD GEGEN DIE ABLAGE GEPRUEFT (CLAUDE.md §4.10): gab es Dokumente, muss die
  // relationale Persistenz sie angenommen haben. Sonst ist der Auftrag NICHT erledigt —
  // der Fehler ist voruebergehend (Timeout, Netz) -> Backoff, kein Endzustand.
  if (persistenzOffen && (!modernerKern || (!persistenz?.bestaetigteIds?.length && !persistenzArtikelFehler.length))) {
    if (persistenz?.transportOffen > 0) throw Error("rohbestand-transport-nicht-bestaetigt");
    throw new Error("persistenz-fehlgeschlagen-oder-unbekannt"
      + `${persistenz && persistenz.grund ? `: ${String(persistenz.grund).slice(0, 160)}` : ""}`);
  }

  // LESESPIEGEL, NIE JE AUFTRAG: die Rohitems dieses Auftrags werden fuer den EINEN
  // Blob-Write am SLOTENDE gesammelt (`worker-betrieb.durchlauf` -> `blobSpiegel`) — der
  // Blob versorgt weiterhin Lage-Check (`getRawItemsSince`) und Admin-Zaehler. Ohne Sammler
  // (Direktaufruf `arbeite`, verwalteter Verbraucher) entfaellt der Spiegel ehrlich; die
  // kanonische relationale Ablage ist davon unabhaengig.
  let blobSpiegel = roh.length ? "kein-sammler" : "leer";
  if (roh.length && deps.blobSpiegel && typeof deps.blobSpiegel.sammle === "function") {
    try { deps.blobSpiegel.sammle(roh, mandatsKennungVon(auftrag)); blobSpiegel = "gesammelt"; }
    catch (_) { blobSpiegel = "sammler-fehler"; }
  }

  // 3. VERSTEHEN EINREIHEN — die Stufe, die bisher fehlte.
  //    Bis zu diesem Sprint erzeugte der Compiler `source_fetch`, `mandate_projection` und
  //    `briefing_materialization`, aber NIEMAND reihte `document_understanding` ein. Der
  //    Handler existierte und war getestet — er wurde nur nie aufgerufen. Damit endete der
  //    Warteschlangenpfad faktisch beim Rohdokument.
  //
  //    Der Schluessel ist der INHALT, nicht die Zeit: die Dokumentkennung ist `rd-<hash>`
  //    (siehe `dedup.toRawDocumentRow`), also ein Inhaltsfingerabdruck. Derselbe Artikel
  //    erzeugt morgen dieselbe Kennung, dieselbe Kennungsmenge denselben Auftragsschluessel —
  //    und `helmut_enqueue_job` legt ihn kein zweites Mal an. Ein Aktualitaetsfenster waere
  //    hier FALSCH: es wuerde denselben Artikel in jedem Fenster erneut zum Verstehen
  //    anmelden.
  const einreihen = typeof deps.enqueue === "function" ? deps.enqueue : null;
  const amtlichePrioritaet = art === "dip-geteilt" ? DIP_MORGEN_PRIORITAET
    : D.amtlicheArtikelPrioritaet(auftrag.payload.quelle);
  // Die fruehe Einplanung eines exakt gebundenen Berichtsfeeds gilt auch
  // fuer seine Tagesanalyse, nach den amtlichen Auftraegen.
  const morgenbericht = modernerKern && auftrag.priority === MORGENBERICHT_PRIORITAET
    && auftrag.tenantId == null && art === "geteilt"
    && D.berichtsquelleAmMorgen(auftrag.payload.quelle);
  const artikelPrioritaet = amtlichePrioritaet
    || (morgenbericht ? MORGENBERICHT_PRIORITAET : ARTIKEL_AKTUALITAET_PRIORITAET);
  // Plenarreden warten hinter aller neuen Tagesarbeit, auch wenn ihr Abruf amtlich und früh läuft.
  const redenIds = new Set(roh.filter(Reden.istRede).map(item => require("./dedup").toRawDocumentRow(item)?.id));
  const prioritaetFuer = ids => ids.every(id => redenIds.has(id)) ? Reden.PRIORITAET : artikelPrioritaet;
  const abrufFenster = auftrag.freshnessWindow || auftrag.freshness_window;
  const enqueueOptionen = { presseHinweis: require("./gdelt-suche").istGdeltQuelle(auftrag.payload.quelle),
    quelleId: auftrag.payload.quelle?.id };
  let verstehensAuftraege = 0;
  const analyse = [];
  let verstehenNeu = 0;
  let verstehenNichtEingereiht = 0;
  let verstehenDoppelt = 0;
  let kanonischHaengend = 0;
  let abgelaufeneErsterfassungen = 0;
  const nichtEingereihtGruende = new Set();
  // Nur von der relationalen Persistenz bestaetigte `rd-<hash>`-Kennungen.
  // Auch bestaetigte Dubletten einreihen: nach einem Enqueuefehler hat der
  // Wiederholungsabruf keine neuIds mehr. Der bestehende Jobschluessel dedupliziert.
  const neueKennungen = [...new Set((persistenz.neuIds || []).map(String))];
  const bestaetigteKennungen = [...new Set((persistenz.bestaetigteIds || persistenz.neuIds || []).map(String))].sort();
  let tagesKennungen = null;
  let tagesfenster;
  const tagesKandidaten = new Map(), tagesDokumente = new Map();
  if (tagesauswahl) {
    const R = require("./artikel-tagesrelevanz");
    const pruefe = R.pruefe;
    const jetztMs = now();
    // RELEVANZFENSTER DER QUELLE (Betreiberentscheidung 29.11.2026): amtliche/Termin-
    // Arbeit bleibt 14 Tage zulaessig, jede andere Quelle ist Tagesnachricht (72 h).
    let amtlich = null;
    try {
      const quelle = auftrag.payload.quelle;
      // DIP ist amtlich, auch im mandatsbezogenen Einzelabruf (crawlMethod "dip").
      amtlich = auftrag.payload.art === "dip-geteilt" || quelle?.crawlMethod === "dip" || quelle?.id === "dip"
        ? DIP_MORGEN_PRIORITAET
        : D.amtlicheArtikelPrioritaet(quelle);
    } catch { amtlich = null; }
    tagesfenster = { jetztMs, tage: R.fensterTage(amtlich) };
    // Auswahl VOR enqueue: die idempotente Wiederbeobachtung wuerde sonst auch
    // alte Artikelversionen per last_seen_window in die heutige Arbeit heben.
    for (const item of roh) {
      if (!pruefe(item, tagesfenster).geeignet) continue;
      const row = require("./dedup").toRawDocumentRow(item);
      if (!row) continue;
      if (!tagesKandidaten.has(row.id)) tagesKandidaten.set(row.id, []);
      tagesKandidaten.get(row.id).push({ item, row });
    }
    tagesKennungen = new Set(tagesKandidaten.keys());
  }
  const kennungen = tagesKennungen ? bestaetigteKennungen.filter(id => tagesKennungen.has(id)) : bestaetigteKennungen;
  if (einreihen && kennungen.length) {
    const utcTag = new Date(now()).toISOString().slice(0, 10);
    if (ganztags && tagesauswahl && auftrag.tenantId == null && (morgenbericht || (amtlichePrioritaet
      && auftrag.priority >= 35 && auftrag.priority <= 50))
      && abrufFenster?.slice(0, 10) === tagInfo.gestern && utcTag === tag
      && Date.parse(auftrag.firstDueAt) >= tagInfo.startMs
      && typeof deps.leseHeutigenQuellenplan === "function") {
      const plan = await deps.leseHeutigenQuellenplan(tag);
      if (zeitAbgelaufen()) return zeitVertagt();
      const planfensterTag = require("./quellen-tagesbetrieb").planfensterTag(plan, now());
      if (plan?.tag === tag && planfensterTag === tagInfo.gestern
        && plan.auftraege?.some(job => job.jobType === "source_fetch" && job.tenantId == null
          && job.idempotencyKey === auftrag.idempotencyKey && job.freshnessWindow === abrufFenster
          && Date.parse(job.dueAt) === Date.parse(auftrag.firstDueAt)
          && job.priority === auftrag.priority && isDeepStrictEqual(job.payload?.quelle, auftrag.payload.quelle))) {
        enqueueOptionen.planfensterTag = planfensterTag;
        enqueueOptionen.morgenplanTag = tag;
      }
    }
    const alleVersionen = persistenz.quellenversionen || bestaetigteKennungen.map(id => ({ id, stand: persistenz.quellenstaende?.[id] }));
    if (!Array.isArray(alleVersionen) || alleVersionen.some(v => !bestaetigteKennungen.includes(v?.id))
      || bestaetigteKennungen.some(id => !alleVersionen.some(v => v.id === id)))
      throw Error("quellenstaende-persistenz-abweichend");
    let versionen = alleVersionen.filter(v => kennungen.includes(v.id)).slice()
      .sort((a, b) => a.id.localeCompare(b.id) || String(a.stand).localeCompare(String(b.stand)));
    if (tagesKennungen) {
      const geeignet = [], bestaetigt = new Set(), archivKandidaten = new Map(), alteErsterfassungen = new Set();
      const relevanz = require("./artikel-tagesrelevanz");
      const dublettenStaende = new Map();
      for (const v of versionen) {
        if (zeitAbgelaufen()) return zeitVertagt();
        try {
          // Nur diese unveraenderliche Version nachlesen, niemals einen Korpus.
          // Sequentiell: Originaltexte koennen wesentlich groesser als RSS sein.
          const rows = await deps.ladeRohdokumentStaende([v.id], { [v.id]: v.stand });
          if (zeitAbgelaufen()) return zeitVertagt();
          if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.id !== v.id
            || require("./roh-quellenstaende").standHash(rows[0]) !== v.stand)
            throw Error("tageskandidat-version-nicht-bestaetigt");
          const kandidaten = tagesKandidaten.get(v.id);
          const gespeichert = relevanz.pruefe(rows[0], tagesfenster);
          const gleicheKandidaten = kandidaten.filter(k => relevanz.gleicheFassung(k, rows[0]));
          if (gespeichert.geeignet && gleicheKandidaten.length) {
            tagesDokumente.set(`${v.id}:${v.stand}`, rows[0]);
            dublettenStaende.set(v, { dokument: rows[0], beobachtungen: gleicheKandidaten });
            geeignet.push(v); bestaetigt.add(v.id);
          } else if (gleicheKandidaten.length && relevanz.istAbgelaufeneErsterfassung(rows[0], tagesfenster)) {
            // Beim Wiederabruf behalten die nachweislich gleichen Fassungen ihre Ersterfassung.
            for (const kandidat of gleicheKandidaten) alteErsterfassungen.add(kandidat);
          } else if (auftrag.tenantId == null && auftrag.payload.art === "geteilt"
            && kandidaten.some(k => require("./quellenstand-bindung").hibFundBestaetigtOriginal(rows[0], k.row))
            && gespeichert.geeignet) {
            // Der textlose Indexfund darf nur einen vorhandenen Abschluss belegen.
            // Ausschließlich direkt beobachtete Versionen gehen unten an enqueue.
            const jobId = await leseErledigtenArtikelauftrag(v, now(), deps.request || require("./storage").supabaseRequest);
            if (zeitAbgelaufen()) return zeitVertagt();
            if (jobId) { analyse.push({ rohId: v.id, stand: v.stand, jobId }); bestaetigt.add(v.id); }
          }
        } catch (error) {
          // Der Fehlertext allein unterschied bisher nicht zwischen fehlender
          // Canonical-Zeile und nachweislich vorhandenem Versionskonflikt.
          const beleg = bestaetigterRohdokumentKonflikt(error, v.id, v.stand);
          if (beleg) {
            // Amtliche Fassungsgleichheit (belegte Dublette): derselbe Artikel liegt
            // bereits als kanonischer Stand vor. Ein erledigter kanonischer Analysejob
            // loest die Luecke direkt; fehlt er, wird der kanonische Stand VERIFIZIERT
            // eingereiht (siehe unten). Der Fundstellen-Stand selbst wird nie analysiert
            // und nie eingereiht.
            if (beleg.aussDublette === true) {
              // Eine undatierte amtliche Ausschuss-Fundstelle erbt das Datum
              // ihres exakt gebundenen Originals. Die Ersterfassung darf die
              // bereits belegte ältere Veröffentlichung nicht neu einreihen.
              const originalDatum = require("./quellen-zeitvertrag").publikationsdatum(beleg.kanonischPublishedAt);
              const originalZeit = Date.parse(originalDatum?.iso || "");
              const fundstelle = beleg.dokument;
              const amtlichesFenster = require("./artikel-tagesrelevanz").TAGE_AMTLICH * 86400000;
              if (["bundestag", "general-hib"].includes(beleg.kanonischSourceId)
                && /^bt-fach-[a-z0-9-]+-rss$/.test(fundstelle.source_id || "") && fundstelle.published_at === null
                && originalDatum?.original.includes("T") && originalZeit % 86400000 !== 0
                && originalZeit < now() - amtlichesFenster
                && tagesKandidaten.get(v.id).every(k => require("./roh-quellenstaende").standHash(k.row) === v.stand)) {
                const stand = beleg.kanonischerStand;
                let archiviert;
                try { archiviert = await deps.ladeRohdokumentStaende([v.id], { [v.id]: stand }); }
                catch { /* Ohne bestätigten Archivstand gilt weiterhin die normale Prüfung. */ }
                if (zeitAbgelaufen()) return zeitVertagt();
                if (archiviert?.length === 1 && archiviert[0]?.id === v.id
                  && require("./roh-quellenstaende").standHash(archiviert[0]) === stand
                  && Date.parse(archiviert[0].published_at) === originalZeit) {
                  // Auch der Auszug selbst kann schon vor dem Tagesfenster
                  // unverändert archiviert worden sein. Das alte Originaldatum
                  // allein belegt das bei einem textlosen Suchstand nicht.
                  if (Date.parse(beleg.archiviertAm) < tagesfenster.jetztMs - amtlichesFenster) {
                    for (const kandidat of tagesKandidaten.get(v.id)) alteErsterfassungen.add(kandidat);
                    continue;
                  }
                  const original = archiviert[0];
                  const gleicherAuszug = typeof fundstelle.summary === "string" && Boolean(fundstelle.summary.trim())
                    && fundstelle.summary === original.summary;
                  const belegteTextloseFundstelle = fundstelle.summary === null
                    && (Boolean(original.summary) || original.title === fundstelle.title
                      || original.title === `${fundstelle.title} - Deutscher Bundestag`);
                  // Der Titel-/URL-Alias eines HIB-Suchfunds bindet keine
                  // abweichende Textfassung an dessen früheres Datum.
                  let ausArchivBestaetigt = false;
                  if (!gleicherAuszug && !belegteTextloseFundstelle && original.source_id === "general-hib"
                    && original.summary === null && typeof deps.leseEindeutigeBundestagFassung === "function") {
                    try {
                      const amtlich = await deps.leseEindeutigeBundestagFassung(v.id);
                      const { amtlicherAusschussFeedstand, amtlicherHibFeedstand } = require("./quellenstand-bindung");
                      ausArchivBestaetigt = amtlich && Date.parse(amtlich.published_at) < now() - amtlichesFenster
                        && amtlicherAusschussFeedstand({ ...amtlich, quellenabrufpfad: amtlich.raw?.retrievalPathId },
                          { ...fundstelle, quellenabrufpfad: fundstelle.raw?.retrievalPathId })
                        && amtlicherHibFeedstand(amtlich, { ...original, quellenabrufpfad: original.raw?.retrievalPathId });
                    } catch { /* Kein eindeutiger amtlicher Originalstand. */ }
                    if (zeitAbgelaufen()) return zeitVertagt();
                  }
                  if (!gleicherAuszug && !belegteTextloseFundstelle && !ausArchivBestaetigt)
                    artikelFehler.push({ id: v.id, stand: v.stand, grund: "quellenstand-nicht-bestaetigt" });
                  bestaetigt.add(v.id);
                  continue;
                }
              }
              // Erst die neue Form, dann die belegte Altform (vor F9). Beide werden
              // exakt gegen den erledigten Artikeljob gebunden; ohne Treffer bleibt
              // der Feedstand unversorgt und wird nie zum Modelltext.
              const staende = [beleg.kanonischerStand, beleg.aussKanonischerStandAlt]
                .filter((s, i, a) => /^[a-f0-9]{64}$/.test(s || "") && a.indexOf(s) === i);
              let jobId = null, verwendeterStand = null;
              for (const stand of staende) {
                try {
                  jobId = await leseErledigtenArtikelauftrag({ id: v.id, stand },
                    now(), deps.request || require("./storage").supabaseRequest);
                } catch { jobId = null; }
                if (zeitAbgelaufen()) return zeitVertagt();
                if (jobId) { verwendeterStand = stand; break; }
              }
              if (jobId) {
                analyse.push({ rohId: v.id, stand: verwendeterStand, jobId });
                bestaetigt.add(v.id);
                continue;
              }
              // EIN OFFENER KANONISCHER ARTIKELAUFTRAG VERTAGT DEN FEED NIE.
              // Die Quittung des Abrufs belegt Abruf und Ablage, nicht die Analyse eines
              // fremden Auftrags. Belegt 08.12.2026: zehn seit 01.12. haengende
              // Artikelkontexte (`originalinhalt-fehlt`) hielten `bundestag` bis 08:45 UTC
              // und vier `bt-fach-*-rss` bis 14:15 UTC im Stundentakt — Pflichtquellen 35/41,
              // obwohl jeder Abruf um 00:01 UTC erfolgreich war. Wiederholung hilft nicht:
              // ein haengender Auftrag wird dadurch nicht fertig.
              //  * Aktiver Auftrag (laeuft / wartend ohne Fehler): an den bestehenden Auftrag
              //    binden (Schluessel = belegter kanonischer Stand, wie beim erledigten
              //    Auftrag) — die Pflichtanalyse bleibt sichtbar offen, bis er fertig ist.
              //  * Haengender Auftrag (wartend mit Fehlertext): Artikel gilt als abgelegt
              //    und bleibt in der Warteschlange sichtbar; er blockiert keine
              //    unabhaengige Quelle. Gezaehlt in `kanonischHaengend`.
              let offenerAuftrag = null, offenerStand = null;
              for (const stand of staende) {
                try {
                  offenerAuftrag = await leseOffenenArtikelauftrag({ id: v.id, stand },
                    deps.request || require("./storage").supabaseRequest, { detail: true });
                } catch { offenerAuftrag = null; }
                if (zeitAbgelaufen()) return zeitVertagt();
                if (offenerAuftrag) { offenerStand = stand; break; }
              }
              if (offenerAuftrag && (!enqueueOptionen.morgenplanTag || offenerAuftrag.haengend)) {
                if (offenerAuftrag.haengend) kanonischHaengend += 1;
                else if (typeof offenerAuftrag.id === "string")
                  analyse.push({ rohId: v.id, stand: offenerStand, jobId: offenerAuftrag.id });
                else { verstehenNichtEingereiht++; nichtEingereihtGruende.add("artikelauftrag-ohne-kennung"); continue; }
                bestaetigt.add(v.id);
                continue;
              }
              // Den kanonischen Stand vor dem Einreihen exakt aus dem Archiv
              // bestätigen. Ein bereits offener, aktiver Auftrag kann dabei den
              // aktuellen Morgenplan belegen, falls derselbe Stand erneut bestätigt wird.
              let kanonischBestaetigt = false;
              for (const stand of offenerStand ? [offenerStand] : staende) {
                let geprueft;
                try {
                  geprueft = await deps.ladeRohdokumentStaende([v.id], { [v.id]: stand });
                } catch { continue; }
                if (zeitAbgelaufen()) return zeitVertagt();
                if (!Array.isArray(geprueft) || geprueft.length !== 1 || geprueft[0]?.id !== v.id
                  || require("./roh-quellenstaende").standHash(geprueft[0]) !== stand) continue;
                let r;
                try {
                  r = await einreihen(einzelArtikelAuftrag({ id: v.id, stand,
                    fenster: abrufFenster, priority: prioritaetFuer([v.id]) }), enqueueOptionen);
                } catch (error) { r = { verfuegbar: false, grund: bereinigeFehler(error) }; }
                if (zeitAbgelaufen()) return zeitVertagt();
                bestaetigt.add(v.id);
                kanonischBestaetigt = true;
                if (r?.verfuegbar === true && typeof r.id === "string" && typeof r.neu === "boolean") {
                  analyse.push({ rohId: v.id, stand, jobId: r.id });
                  verstehensAuftraege += 1;
                  if (r.neu) verstehenNeu += 1;
                } else {
                  verstehenNichtEingereiht++;
                  if (r?.grund) nichtEingereihtGruende.add(String(r.grund));
                }
                break;
              }
              if (kanonischBestaetigt) continue;
              if (offenerAuftrag?.id) {
                analyse.push({ rohId: v.id, stand: offenerStand, jobId: offenerAuftrag.id });
                bestaetigt.add(v.id);
                continue;
              }
            }
            // Suchüberschriften bleiben getrennt im Archiv. Ein bestätigter
            // Nur-Titel-Auftrag derselben Adresse braucht keinen weiteren Auftrag.
            const auftragsQuelle = auftrag.payload.quelle;
            if (beleg.kanonischerSuchstand && auftrag.tenantId == null && auftrag.payload.art === "geteilt"
              && require("./storage").istOeffentlicheGoogleSuche(auftragsQuelle, { ohneKatalogpfad: true })
              && auftragsQuelle.id === beleg.dokument.source_id
              && (auftragsQuelle.retrievalPathId ?? null) === (beleg.dokument.raw?.retrievalPathId ?? null)) {
              let geparkt = false;
              try {
                geparkt = await leseOffenenArtikelauftrag({ id: v.id, stand: beleg.kanonischerSuchstand },
                  deps.request || require("./storage").supabaseRequest, { nurTitel: true });
              } catch { /* Ohne bestätigten Auftrag bleibt der Versionskonflikt offen. */ }
              if (zeitAbgelaufen()) return zeitVertagt();
              if (geparkt) {
                kanonischHaengend += 1;
                bestaetigt.add(v.id);
                continue;
              }
            }
            const neuer = beleg.dokument;
            // Für die Einreihung gilt dieselbe Versionsbindung wie beim Lesen im Analyseworker.
            const neueste = istBelegteNeuereFassung(beleg);
            const passend = tagesKandidaten.get(v.id).filter(k => relevanz.versionPasst(k, neuer, tagesfenster));
            if (beleg.inhaltlichAbweichend === true && !(neueste && passend.length)) {
              // Inhaltliche Abweichung, die heute NICHT mehr die neueste
              // tagesrelevante Fassung ist: weiterhin ehrlich unversorgt.
              //
              // AUSNAHME TIMING-RACE (Klasse C, belegt05.12.2026): Liefert der
              // Quellenabruf, bevor die kanonische Analyse fertig ist, existiert fuer
              // den kanonischen Stand bereits ein wartender oder laufender Job. Dann
              // ist der fehlende Abschluss KEIN endgueltiger Eingangsfehler, sondern
              // nur noch nicht eingetreten. Die ganze Quellenquittung wird non-terminal
              // vertagt (Versuch zurueckgenommen, ~1 h); der naechste Versuch bindet den
              // dann erledigten Job ueber den Pfad oben. Erst wenn weder erledigter noch
              // offener Job existiert, bleibt der Artikel ehrlich unversorgt.
              artikelFehler.push({ id: v.id, stand: v.stand, grund: "quellenstand-nicht-bestaetigt" });
              bestaetigt.add(v.id);
            } else if (passend.length) {
              archivKandidaten.set(v.id + ":" + v.stand, v);
              dublettenStaende.set(v, { dokument: neuer, beobachtungen: passend });
            }
          } else {
            verstehenNichtEingereiht++; nichtEingereihtGruende.add("tageskandidat-version-nicht-pruefbar");
          }
        }
      }
      // Eine bestaetigte Archivversion ersetzt keinen fehlenden aktuellen Stand.
      for (const id of kennungen) if (!bestaetigt.has(id)) {
        const archiviert = [...archivKandidaten.values()].filter(k => k.id === id);
        if (archiviert.length) {
          // NEUESTE FASSUNG GEWINNT: bei mehreren abweichenden Versionen derselben
          // ID nur die juengste einreihen (idempotenter Verstehensauftrag).
          archiviert.sort((a, b) => (Date.parse(dublettenStaende.get(b).dokument.published_at) || 0)
            - (Date.parse(dublettenStaende.get(a).dokument.published_at) || 0));
          // Regel A: archivierte Fassung durchreichen statt Eingangsfehler.
          geeignet.push(archiviert[0]); bestaetigt.add(id);
        }
        else if (tagesKandidaten.get(id).every(k => alteErsterfassungen.has(k))) abgelaufeneErsterfassungen++;
        else { verstehenNichtEingereiht++; nichtEingereihtGruende.add("tageskandidat-version-fehlt"); }
      }
      versionen = geeignet;
      // FAST-DUPLIKAT-FILTER nur fuer Medienberichte: amtliche Dokumente (DIP,
      // Bundestag, Ministerien, Termine) sind auch bei aehnlichem Titel eigene
      // Drucksachen und werden nie zusammengefasst.
      const quelle = auftrag.payload.quelle;
      let amtlicheQuelle = auftrag.payload.art === "dip-geteilt"
        || quelle?.crawlMethod === "dip" || quelle?.id === "dip";
      if (!amtlicheQuelle && quelle) {
        try {
          if (require("./source-demand").amtlicheMorgenPrioritaet(quelle) != null) amtlicheQuelle = true;
        } catch {
          // Fail closed: wenn die Amtsprüfung nicht gelingt, NICHT filtern.
          amtlicheQuelle = true;
        }
      }
      if (!amtlicheQuelle) {
        const doppelt = require("./doppelungsfilter");
        const { plain, hatOriginalinhalt } = require("./quellen-auszug");
        const auswahl = versionen.map((version) => {
          const { dokument, beobachtungen } = dublettenStaende.get(version);
          // Historische Linkarten sind kein Abrufbeleg. Der aktuelle Direktweg
          // muss den exakt bestätigten Archivtext geliefert haben.
          const text = plain(dokument.summary);
          const direktBeobachtet = text && beobachtungen.some(({ row, item }) => row.link_type === "direct"
            && [row.summary, item.summary, item.content, item.excerpt].some(wert => plain(wert) === text));
          return { id: version.id, version, titel: dokument.title || "", text: dokument.summary || "",
            datum: dokument.published_at || null,
            belegterDirekttext: Boolean(direktBeobachtet && hatOriginalinhalt({ ...dokument, link_type: "direct" })) };
        });
        const { verworfen } = doppelt.filtere(auswahl);
        if (verworfen.length) {
          // Eine Rohkennung kann mehrere unveränderlich bestätigte Fassungen
          // tragen. Nur die verworfene Fassung verliert ihren Analyseauftrag.
          const weg = new Set(verworfen.map(x => x.version));
          versionen = versionen.filter(v => !weg.has(v));
          // Zusammengefasst ist kein Fehlschlag und kein offener Auftrag: eigener Zaehler.
          verstehenDoppelt += verworfen.length;
        }
      }
    }
    const portionen = []; let aktuell = [];
    for (const v of versionen) {
      if (aktuell.length >= (skalierbarerPfadAktiv(deps.env || process.env) ? 1 : UNDERSTANDING_BUENDEL)
        || aktuell.some(a => a.id === v.id)) { portionen.push(aktuell); aktuell = []; }
      aktuell.push(v);
    }
    if (aktuell.length) portionen.push(aktuell);
    for (const portion of portionen) {
      if (zeitAbgelaufen()) return zeitVertagt();
      const teil = portion.map(v => v.id);
      const staende = persistenz.quellenstaende
        ? Object.fromEntries(portion.map(v => [v.id, v.stand])) : null;
      if (staende && Object.values(staende).some(h => !/^[a-f0-9]{64}$/.test(h || "")))
        throw Error("quellenstaende-persistenz-unvollstaendig");
      const einzelauftrag = skalierbarerPfadAktiv(deps.env || process.env)
        ? einzelArtikelAuftrag({ id: teil[0], stand: staende?.[teil[0]],
          priority: prioritaetFuer(teil),
          fenster: abrufFenster }) : null;
      let schluessel;
      if (!einzelauftrag) {
        const version = staende ? "|" + buendelHash(teil.map(id => id + ":" + staende[id])) : "";
        schluessel = `document_understanding|${buendelHash(teil)}${version}`;
      }
      let ergebnis;
      try { ergebnis = await einreihen(einzelauftrag || {
        jobType: "document_understanding",
        idempotencyKey: schluessel,
        // Das Fenster dient hier NUR der Auswertbarkeit (Vorbedingungszaehlung), nicht der
        // Idempotenz — die steckt vollstaendig im Schluessel oben.
        freshnessWindow: auftrag.freshnessWindow || auftrag.freshness_window || null,
        // GETEILTE, GLOBALE ARBEIT: kein Mandatsbezug (CLAUDE.md §4.2). Ein Vorgang gehoert
        // keinem Mandanten, auch dann nicht, wenn ihn eine persoenliche Suche gefunden hat.
        tenantId: null,
        priority: prioritaetFuer(teil),        // neueste Tagesarbeit zuerst; vor Projektion (200) und Briefing (250)
        maxAttempts: 3,
        payload: { dokumentIds: teil, ...(staende ? { quellenstaende: staende } : {}) } // Kennungen/Hashes, keine Inhalte
      }, { ...enqueueOptionen,
        dokument: einzelauftrag ? tagesDokumente.get(`${teil[0]}:${staende[teil[0]]}`) : undefined }); } catch (error) { ergebnis = { verfuegbar: false, grund: bereinigeFehler(error) }; }
      if (zeitAbgelaufen()) return zeitVertagt();
      // BELEGTER FEHLER (Abschlussreview 2026-08-08): hier wurde `verstehensAuftraege`
      // bedingungslos hochgezaehlt und danach `ok: true` gemeldet — auch dann, wenn
      // `enqueue` `verfuegbar:false` zurueckgab. Der Auftrag galt damit als erledigt,
      // obwohl die Ablage KEINEN Verstehensauftrag traegt. Weil der Idempotenzschluessel
      // des Abrufs sein Aktualitaetsfenster enthaelt, waere er im selben Fenster nie
      // wiederholt worden — und die relationale Persistenz meldet beim naechsten Fenster
      // nur NEUE Zeilen als `neuIds`, die Dokumente waeren also nie verstanden worden.
      // CLAUDE.md §4.10: Wer einen Erfolg meldet, prueft ihn gegen den persistierten Stand.
      if (!ergebnis || ergebnis.verfuegbar === false || (modernerKern
        && (ergebnis.verfuegbar !== true || typeof ergebnis.id !== "string" || typeof ergebnis.neu !== "boolean"))) {
        verstehenNichtEingereiht += 1;
        if (ergebnis && ergebnis.grund) nichtEingereihtGruende.add(String(ergebnis.grund));
        continue;
      }
      verstehensAuftraege += 1;
      if (einzelauftrag && staende?.[teil[0]]) analyse.push({ rohId: teil[0], stand: staende[teil[0]], jobId: ergebnis.id });
      if (ergebnis.neu) verstehenNeu += 1;
    }
  }

  // Unbestaetigte Artikel bekommen einen eigenen sichtbaren Fehlerauftrag.
  // Der Abrufbeleg bindet den Auftrag auch dann, wenn die abgewiesene
  // Fassung keinen Platz unter den bestätigten Rohfassungen hat.
  const eingangsfehler = new Map();
  for (const fehler of artikelFehler) {
    if (zeitAbgelaufen()) return zeitVertagt();
    try {
      if (!["quellenstand-nicht-bestaetigt", "dip-quellfelder-nicht-bestaetigt"].includes(fehler?.grund))
        throw Error("artikel-eingangsfehler-ungueltig");
      const fenster = auftrag.freshnessWindow || auftrag.freshness_window;
      const job = einzelArtikelAuftrag({ id: fehler.id, stand: fehler.stand,
        fenster,
        maxAttempts: 1,
        payload: { artikelFehler: fehler.grund,
          ...(fehler.dipDokumentId ? { dipDokumentId: fehler.dipDokumentId } : {}),
          ...(fehler.diagnose ? { dipFehlerdiagnose: fehler.diagnose } : {}) } });
      job.idempotencyKey += "|eingangsfehler";
      const r = einreihen && await einreihen(job);
      if (!r || r.verfuegbar !== true || typeof r.id !== "string" || typeof r.neu !== "boolean")
        throw Error("artikel-fehlerstatus-nicht-bestaetigt");
      eingangsfehler.set(r.id, { rohId: fehler.id, stand: fehler.stand, jobId: r.id, grund: fehler.grund });
      verstehensAuftraege++;
      if (r.neu) verstehenNeu++;
    } catch { verstehenNichtEingereiht++; }
  }
  if (modernerKern && !einreihen && kennungen.length) verstehenNichtEingereiht += kennungen.length;

  if (verstehenNichtEingereiht > 0) {
    // Voruebergehend, nicht endgueltig: `istEndgueltig` trifft auf diesen Text nicht zu,
    // der Auftrag bekommt also Backoff und kommt wieder.
    throw new Error(`verstehen-nicht-eingereiht: ${verstehenNichtEingereiht} Auftrag(e)`
      + `${nichtEingereihtGruende.size ? ` (${[...nichtEingereihtGruende].join(", ")})` : ""}`);
  }
  if (modernerKern && persistenz?.fundstellenBestaetigt === false)
    throw Error("fundstellen-persistenz-nicht-bestaetigt");
  if (modernerKern && persistenz?.transportOffen > 0)
    throw Error("rohbestand-transport-nicht-bestaetigt");
  if (persistenzOffen && !persistenzArtikelFehler.length)
    throw Error("persistenz-teilweise-nicht-bestaetigt");
  if (zeitAbgelaufen()) return zeitVertagt();

  // Eine Fundstelle und der direkte Abruf können denselben Job belegen.
  // Nur exakt identische Bindungen aus derselben Quittung zusammenfassen.
  const analysen = new Map(analyse.map(beleg => [JSON.stringify([beleg.rohId, beleg.stand, beleg.jobId]), beleg]));
  const abrufwege = D.abrufwege(quelle);
  const rssBuendel = quelle.crawlMethod === "rss" && abrufwege.length > 1;
  const rssBuendelBestaetigt = rssBuendel && ergebnis.rssBuendelBestaetigt === true;
  const rssBuendelOffen = rssBuendel && !rssBuendelBestaetigt && auftrag.tenantId == null
    && auftrag.payload.art === "geteilt" && D.anbieterVonWegen(abrufwege) !== "google-news";
  return {
    ok: true,
    quellen: 1,
    rohitems: eingang.length,
    sofortKandidaten: roh.length,
    ...(tagesKennungen ? { bestaetigtOhneTagesauftrag: bestaetigteKennungen.length - kennungen.length + abgelaufeneErsterfassungen } : {}),
    // Seit Option B zaehlt `gespeichert` die NEU in `raw_documents` eingefuegten Zeilen —
    // dieselbe fachliche Bedeutung wie zuvor (neu erkannte Dokumente), nur aus der
    // kanonischen relationalen Ablage statt aus der Blob-Deduplizierung.
    gespeichert: neueKennungen.length,
    neueRohdokumente: neueKennungen.length,
    bereitsVorhanden: Number.isFinite(persistenz && persistenz.vorhandene) ? persistenz.vorhandene : null,
    blobSpiegel,
    verstehensAuftraege,
    verstehenNeu,
    ...(ergebnis.abrufRest ? { abrufRest: ergebnis.abrufRest } : {}),
    ...(ergebnis.wirtschaftsdienstOffen ? { wirtschaftsdienstOffen: ergebnis.wirtschaftsdienstOffen,
      wirtschaftsdienstWarteMs: ergebnis.wirtschaftsdienstWarteMs } : {}),
    ...(verstehenDoppelt ? { zusammengefasst: verstehenDoppelt } : {}),
    ...(kanonischHaengend ? { kanonischHaengend } : {}),
    ...(modernerKern ? { abrufErgebnis: { art: artikelFehler.length ? "teilweise"
      : bestaetigteKennungen.length ? (rssBuendelOffen || ergebnis.teilausfall === true ? "teilweise" : "rohfassungen")
        : ergebnis.ok === true && ergebnis.status === "empty" && !eingang.length && !rssBuendelOffen
          ? "keine-funde" : "abruf-unbestaetigt", rohIds: bestaetigteKennungen, analyse: [...analysen.values()],
      ...(eingangsfehler.size ? { eingangsfehler: [...eingangsfehler.values()] } : {}),
      ...(rssBuendelBestaetigt ? { rssBuendelBestaetigt: true } : {}),
      ...(ergebnis.dipAusschuesse ? { dipAusschuesse: ergebnis.dipAusschuesse } : {}),
      ...(ergebnis.gespeicherteGoogleLinks ? { gespeicherteGoogleLinks: ergebnis.gespeicherteGoogleLinks } : {}) } } : {}),
    ...(dipArtikelFehler.length ? { vollstaendig: false, abgewieseneDipArtikel: dipArtikelFehler.map(
      ({ id, dipDokumentId, grund }) => ({ id, ...(dipDokumentId ? { dipDokumentId } : {}), status: "abgewiesen", grund })) } : {}),
    ...(artikelFehler.length ? { teilfehler: artikelFehler.length, vollstaendig: false, grund: "artikel-eingangsfehler" } : {})
  };

  // Slot IMMER freigeben — auch im Fehlerpfad. Bei Absturz uebernimmt die Slot-TTL.
  } catch (error) {
    verarbeitungsFehler = error;
    throw error;
  } finally {
    if (klassenSlot && deps.klassen && typeof deps.klassen.gebeFrei === "function") {
      await Promise.resolve(deps.klassen.gebeFrei(klassenSlot)).catch(() => {});
    }
    // Telemetriefehler duerfen bestaetigte Facharbeit nie wiederholen/verwerfen.
    await quittiereQuellenabruf(auftrag, quelle, bilanz, persistenz, verarbeitungsFehler, deps, kontext).catch(() => {});
  }
}

// Die Kennungen, unter denen gespeicherte Dokumente in `raw_documents` LIEGEN.
//
// SEIT OPTION B (Reparatursprint 2026-08-19) braucht `handleSourceFetch` diese Ableitung
// nicht mehr: `persistiereRohdokumenteWarteschlange` liefert die `rd-<hash>`-Kennungen der
// neu eingefuegten Zeilen direkt aus der Ablage. Die Funktion bleibt als EINE
// Kennungswahrheit fuer Tests und Auswertungen erhalten (dieselbe Ableitung wie
// `dedup.toRawDocumentRow`).
//
// BELEGTER FEHLER (Abschlussreview 2026-08-08): hier stand `gespeichert.map((d) => d.id)`.
// `storage.saveRawItems` liefert aber die BLOB-Zeilen, und deren Kennung ist
// `raw-<hash16>` (crawler.js: `id: \`raw-${hash.slice(0, 16)}\``). In `raw_documents`
// steht dasselbe Dokument unter `rd-<inhaltsfingerabdruck>` (dedup.toRawDocumentRow).
// Die beiden Kennungen koennen sich nie treffen — `storage.getRawDocumentsByIds` haette
// also IMMER eine leere Menge geliefert, und `handleDocumentUnderstanding` haette jeden
// Auftrag mit `ok:true, verstanden:0, grund:"keine-dokumente-mehr-vorhanden"` beantwortet.
// Der Warteschlangenpfad haette damit NIE ein Dokument verstanden und das auch noch als
// Erfolg gemeldet. Nachgewiesen mit den echten Funktionen; Regression:
// `scripts/jobqueue-vertrag-test.js` §12.
//
// Die Ableitung benutzt dieselbe Funktion wie `scheduler.persistRawDocumentsShadow`
// (`dedup.toRawDocumentRow`) — es gibt damit genau EINE Kennungswahrheit statt zweier.
function rohdokumentKennungen(items = [], deps = {}) {
  const zuKennung = typeof deps.dokumentKennung === "function"
    ? deps.dokumentKennung
    : (item) => { const zeile = require("./dedup").toRawDocumentRow(item); return zeile && zeile.id; };
  const kennungen = [];
  for (const item of Array.isArray(items) ? items : []) {
    let k = null;
    try { k = zuKennung(item); } catch (_) { k = null; }
    if (k) kennungen.push(String(k));
  }
  return [...new Set(kennungen)].sort();
}

// Wie viele Dokumentkennungen kommen in EINEN Verstehensauftrag? Klein genug, dass ein
// Auftrag in seinem Zeitbudget bleibt; gross genug, dass nicht je Artikel ein Auftrag
// entsteht. Der V3-Clusterschritt arbeitet ohnehin ueber die uebergebene Menge.
const UNDERSTANDING_BUENDEL = Math.max(1, Number(process.env.HELMUT_UNDERSTANDING_BUENDEL) || 25);

function buendelHash(kennungen) {
  return crypto.createHash("sha256").update(kennungen.join("\n"), "utf8").digest("hex").slice(0, 32);
}

// Die bestehende Jobzeile ist zugleich der nachvollziehbare Artikelstatus.
// Gleiche Artikelversionen aus verschiedenen Abrufen teilen exakt einen Job.
function einzelArtikelAuftrag({ id, stand, fenster, payload = {}, maxAttempts = 3, priority = 80 } = {}) {
  if (!/^rd-[a-f0-9]{64}$/.test(id || "") || !/^[a-f0-9]{64}$/.test(stand || ""))
    throw Error("artikelversion-nicht-bestaetigt");
  return { jobType: "document_understanding",
    idempotencyKey: `document_understanding|${buendelHash([id])}|${buendelHash([id + ":" + stand])}`,
    freshnessWindow: fenster, tenantId: null, priority, maxAttempts,
    payload: { ...payload, dokumentIds: [id], quellenstaende: { [id]: stand } } };
}

async function leseErledigtenArtikelauftrag(version, jetztMs, request) {
  const soll = einzelArtikelAuftrag(version);
  const query = new URLSearchParams({ job_type: "eq.document_understanding", tenant_id: "is.null",
    status: "eq.erledigt", idempotency_key: "eq." + soll.idempotencyKey, limit: "2",
    select: "id,job_type,tenant_id,status,idempotency_key,finished_at,payload" });
  const rows = await request("/rest/v1/helmut_jobs?" + query);
  if (!Array.isArray(rows) || rows.length > 1) throw Error("artikelabschluss-leseantwort");
  if (!rows.length) return null;
  const job = rows[0];
  const { quellenRestDokumentIds = [], quellenAbschnitte = {}, artikelWartebeleg, morgenplanTag, ...bindung } = job?.payload || {};
  if (artikelWartebeleg && (artikelWartebeleg.version !== 1 || !Number.isFinite(Date.parse(artikelWartebeleg.aktiviertAm))))
    throw Error("artikelabschluss-nicht-bestaetigt");
  if (job?.job_type !== soll.jobType || job.tenant_id !== null || job.status !== "erledigt"
    || job.idempotency_key !== soll.idempotencyKey || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(job.id || "")
    || !(Date.parse(job.finished_at) <= jetztMs) || !isDeepStrictEqual(bindung, soll.payload)
    || !isDeepStrictEqual(quellenRestDokumentIds, []) || !isDeepStrictEqual(quellenAbschnitte, {}))
    throw Error("artikelabschluss-nicht-bestaetigt");
  return job.id;
}

// Liegt fuer exakt diese Artikelversion bereits ein noch OFFENER (wartender oder
// laufender) Analyseauftrag vor? Ein fehlender Abschluss ist dann KEIN endgueltiger
// Eingangsfehler, sondern ein reines Timing-Race zwischen Quellenabruf und Analyse.
// Das darf nie terminal versiegelt werden (belegt05.12.2026: Klasse C).
async function leseOffenenArtikelauftrag(version, request, { detail = false, nurTitel = false } = {}) {
  const soll = einzelArtikelAuftrag(version);
  const query = new URLSearchParams({ job_type: "eq.document_understanding", tenant_id: "is.null",
    status: nurTitel ? "in.(wartend,fehlgeschlagen)" : "in.(wartend,laeuft)",
    idempotency_key: "eq." + soll.idempotencyKey, limit: "2",
    select: nurTitel ? "id,status,last_error,job_type,tenant_id,idempotency_key,payload" : "id,status,last_error" });
  const rows = await request("/rest/v1/helmut_jobs?" + query);
  if (!Array.isArray(rows) || rows.length > 1) throw Error("artikeloffen-leseantwort");
  if (!rows.length) return false;
  if (nurTitel) {
    const offen = rows[0];
    return ["wartend", "fehlgeschlagen"].includes(offen?.status) && offen.job_type === "document_understanding" && offen.tenant_id === null
      && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(offen.id || "")
      && offen.idempotency_key === soll.idempotencyKey && !offen.payload?.artikelFehler
      && isDeepStrictEqual(offen.payload?.dokumentIds, soll.payload.dokumentIds)
      && isDeepStrictEqual(offen.payload?.quellenstaende, soll.payload.quellenstaende)
      && ((offen.last_error === "zurueckgestellt: titel-only: artikeltext-fehlt" && offen.status === "wartend")
        || (offen.last_error === "titel-only: artikeltext-fehlt" && offen.status === "fehlgeschlagen"));
  }
  // Ein bewusst geparkter Abschluss (z. B. `zurueckgestellt: titel-only: …`) ist
  // keine offene Arbeit: er wartet nur auf die geplante Nachschau und darf die
  // Abrufabdeckung nicht sperren (quellen-abschluss.js: Nur-Titel/gewollt blockieren
  // den Betrieb nicht). Sonst hielte ein geparkter Artikel seinen Feed bis zu sieben
  // Tage lang fuer unversorgt. Ein laufender oder ein noch nicht klassifizierter
  // wartender Auftrag bleibt offen.
  const offen = rows[0];
  if (offen.status === "wartend") {
    const klasse = abschlussKlasse(offen.last_error);
    // Ein belegter Nur-Titel-Bestand deckt die Fundstelle ab und bleibt geparkt.
    if (klasse === "titel" && detail) return { id: offen.id, haengend: true };
    if (klasse !== "fehler") return false;
  }
  // Haengend = wartet mit Fehlertext auf den naechsten Versuch. Ein laufender oder
  // fehlerfreier wartender Auftrag ist aktiv und wird gebunden, nicht uebergangen.
  if (detail) return { id: offen.id, haengend: offen.status === "wartend" && String(offen.last_error || "").trim() !== "" };
  return true;
}

// Bis zum 01.01.2027 wurden DIP-Fassungen abgewiesen, die vollständig im Archiv lagen (roh-quellenstaende.js `wieGespeichert`).
// Der Fehler ist erst erledigt, wenn das Archiv genau die gelieferte Fassung belegt UND nichts mehr zu lesen bleibt: Das
// Dokument ist ausgewertet oder liegt außerhalb des amtlichen Zeitfensters und wäre auch ohne Fehler nie eingereiht worden.
// Jeder andere Eingangsfehler ergibt null und bleibt stehen. Kein Modellaufruf.
async function belegeAbgewieseneDipFassung(id, stand, { leseAbgewieseneDipFassung, request, now = Date.now, env = process.env }) {
  if (typeof leseAbgewieseneDipFassung !== "function") return null;
  const dokument = await leseAbgewieseneDipFassung(id, stand);
  if (!dokument) return null;
  const jetztMs = now(), bestaetigt = require("./roh-quellenstaende").standHash(dokument);
  const jobId = await leseErledigtenArtikelauftrag({ id, stand: bestaetigt }, jetztMs, request);
  if (jobId) return { stand: bestaetigt, jobId, grund: "dip-fassung-bestaetigt-und-ausgewertet" };
  return relevanzAbschluss([dokument], { jetztMs, env })
    ? { stand: bestaetigt, jobId: null, grund: "dip-fassung-bestaetigt-ausserhalb-zeitfenster" } : null;
}

// Loest einen beim Einreihen gesetzten Eingangsfehler nur dann auf, wenn der
// aktuelle Bestand inzwischen als belegte Dublette (Ausschuss-/HIB-/DIP-Feed)
// auf einen ERLEDIGTEN kanonischen Analysejob zeigt. Liefert "erledigt",
// "wartend" (offener kanonischer Job) oder "kein-beleg".
async function loeseEingangsfehlerAuf(id, stand, deps) {
  if (!id || !/^[a-f0-9]{64}$/.test(stand || "") || typeof deps.ladeRohdokumentStaende !== "function")
    return { status: "kein-beleg" };
  let beleg = null;
  try {
    // Unveraenderter Feed-Stand: der Eingangsfehler ist weiterhin echt.
    const docs = await deps.ladeRohdokumentStaende([id], { [id]: stand });
    if (Array.isArray(docs) && docs.length === 1 && docs[0]?.id === id) return { status: "kein-beleg" };
    return { status: "kein-beleg" };
  } catch (error) {
    beleg = bestaetigterRohdokumentKonflikt(error, id, stand);
  }
  if (!beleg) {
    const dip = await belegeAbgewieseneDipFassung(id, stand, { leseAbgewieseneDipFassung: deps.leseAbgewieseneDipFassung,
      request: deps.request || require("./storage").supabaseRequest, now: deps.now, env: deps.env }).catch(() => null);
    if (dip) return { status: "erledigt", ...dip };
  }
  if (!beleg || beleg.aussDublette !== true) return { status: "kein-beleg" };
  const staende = [beleg.kanonischerStand, beleg.aussKanonischerStandAlt]
    .filter((s, i, a) => /^[a-f0-9]{64}$/.test(s || "") && a.indexOf(s) === i);
  const request = deps.request || require("./storage").supabaseRequest;
  const jetztMs = (deps.now || Date.now)();
  for (const kanonischerStand of staende) {
    let jobId = null;
    try { jobId = await leseErledigtenArtikelauftrag({ id, stand: kanonischerStand }, jetztMs, request); }
    catch { jobId = null; }
    if (jobId) return { status: "erledigt", stand: kanonischerStand, jobId };
  }
  for (const kanonischerStand of staende) {
    let offen = false;
    try { offen = await leseOffenenArtikelauftrag({ id, stand: kanonischerStand }, request); }
    catch { offen = false; }
    if (offen) return { status: "wartend" };
  }
  return { status: "kein-beleg" };
}

async function teileArtikelauftrag(auftrag, deps, kontext) {
  const payload = auftrag.payload || {};
  const ids = payload.dokumentIds;
  if (!Array.isArray(ids) || !ids.length || ids.length > 200)
    throw Error("payload-ungueltig: dokumentIds");
  const rest = payload.quellenRestDokumentIds === undefined ? ids : payload.quellenRestDokumentIds;
  if (!Array.isArray(rest) || new Set(rest).size !== rest.length || rest.some(id => !ids.includes(id)))
    throw Error("payload-ungueltig: quellenRestDokumentIds");
  if (!rest.length) return { ok: true, verstanden: 0, grund: "quellenrest-abgeschlossen" };
  let eingereiht = 0, fehlgeschlagen = 0;
  for (const id of rest) {
    if (Number(kontext.auftragsDeadlineMs) > 0 && deps.now() >= kontext.auftragsDeadlineMs)
      return { zurueckgestellt: true, zeitbudgetErschoepft: true, grund: "artikelaufteilung-zeitbudget" };
    try {
      const staende = payload.quellenstaende || await deps.bindeRohdokumentStaende([id]);
      const teilPayload = {};
      if (payload.quellenAbschnitte && Object.hasOwn(payload.quellenAbschnitte, id))
        teilPayload.quellenAbschnitte = { [id]: payload.quellenAbschnitte[id] };
      const teil = einzelArtikelAuftrag({ id, stand: staende[id], payload: teilPayload,
        fenster: auftrag.freshnessWindow || auftrag.freshness_window,
        // Aufgeteilte Buendel erben die Prioritaet des Elternauftrags; frische
        // Tagesarbeit bleibt damit auch nach einer Aufteilung vorn.
        ...(Number.isInteger(auftrag.priority) ? { priority: auftrag.priority } : {}),
        maxAttempts: auftrag.maxAttempts || auftrag.max_attempts || 3 });
      const r = await deps.enqueue(teil);
      if (!r || r.verfuegbar !== true || typeof r.id !== "string" || typeof r.neu !== "boolean")
        throw Error("artikelaufteilung-nicht-bestaetigt");
      eingereiht++;
    } catch { fehlgeschlagen++; }
  }
  // Bereits bestaetigte Kinder bleiben erhalten. Der Elternjob wiederholt nur
  // idempotente Einreihungen und endet nach seinem bestehenden Versuchslimit.
  if (fehlgeschlagen) throw Error(`artikelaufteilung-nicht-bestaetigt: ${fehlgeschlagen}`);
  return { ok: true, verstanden: 0, artikelauftraege: eingereiht, grund: "artikelweise-eingereiht" };
}

// Wann ist dieser Auftrag entstanden? Primär als Ablage-Spalte, sonst die vorhandene
// camelCase-Form (die Ablagezeile traegt `created_at`). Die Warteobergrenze wird gegen die
// ENTSTEHUNG gemessen, nicht gegen `due_at` — das verschiebt genau das Zurueckstellen.
function entstehungszeitMs(auftrag) {
  return Date.parse(auftrag?.created_at || auftrag?.createdAt || "") || null;
}

async function handleDocumentUnderstanding(auftrag, deps, kontext = {}) {
  // V3-VERTRAG: ein Dokument wird GLOBAL nur einmal verstanden. Dieser Handler ruft die
  // unveraenderte `runUnderstandingShadow` auf; deren `existing`-Kurzschluss und deren
  // GLOBALER Budgetdeckel (`canSpendLlm(null)`) bleiben die einzige Wahrheit.
  // Es wird KEIN mandatsbezogener KI-Deckel belastet — globale Dokumente werden keinem
  // zufaelligen Mandanten zugerechnet (Auftrag §13.6).
  //
  // DREI SCHICHTEN GEGEN DOPPELTES VERSTEHEN, bewusst uebereinander:
  //   1. Auftragsebene: der Idempotenzschluessel ist der Inhaltsfingerabdruck der
  //      Dokumentmenge -> dieselbe Menge wird nie zweimal eingereiht.
  //   2. Budgetebene: die Reservierung ist an den `result_key` gebunden -> eine WIEDERHOLUNG
  //      desselben Auftrags zahlt NICHT ein zweites Mal.
  //   3. V3-Ebene: `runUnderstandingShadow` kurzschliesst bereits verstandene Vorgaenge
  //      (`existing` -> `duplicate`) ohne Modellaufruf. Diese Schicht ist die eigentliche
  //      Garantie; die beiden darueber sparen die Arbeit, die sie sonst leisten muesste.
  const payload = (auftrag && auftrag.payload) || {};
  const kern = skalierbarerPfadAktiv(deps.env || process.env);
  const wiederaufnahme = payload.wiederaufnahme;
  const jetzt = wiederaufnahme ? (deps.now || Date.now)() : 0;
  if (Object.hasOwn(payload, "wiederaufnahme") && (!kern || !/^vg-[a-z0-9äöüß-]{1,120}$/i.test(wiederaufnahme?.vorgangId || "")
    || !Number.isSafeInteger(wiederaufnahme?.bisMs) || wiederaufnahme.bisMs <= jetzt
    || wiederaufnahme.bisMs - jetzt > 30 * 60 * 1000 || payload.dokumentIds?.length !== 1))
    throw Error("payload-ungueltig: wiederaufnahme");
  if (kern && Object.hasOwn(payload, "artikelFehler")) {
    if (!["quellenstand-nicht-bestaetigt", "dip-quellfelder-nicht-bestaetigt"].includes(payload.artikelFehler))
      throw Error("payload-ungueltig: artikelFehler");
    // EIN EINGANGSFEHLER KANN SICH ERLEDIGEN (05.12.2026): Der Fehler entstand beim
    // Einreihen, als der kanonische Stand noch nicht bestaetigt war. Traegt der
    // aktuelle Bestand inzwischen einen belegten kanonischen Stand mit ERLEDIGTEM
    // Analysejob (Ausschuss-/HIB-/DIP-Dublette), ist der Feed-Fehler gegenstandslos.
    // Nur ein solcher Abschluss loest ihn; ein noch offener Job vertagt ehrlich und
    // ohne Modelaufruf. Ohne Beleg bleibt der Eingangsfehler bestehen.
    const fehlerId = payload.dokumentIds?.[0], fehlerStand = payload.quellenstaende?.[fehlerId];
    const aufloesung = await loeseEingangsfehlerAuf(fehlerId, fehlerStand, deps);
    if (aufloesung.status === "erledigt")
      return { ok: true, verstanden: 0, grund: aufloesung.grund || "kanonischer-stand-bestaetigt",
        kanonischerStand: aufloesung.stand, kanonischerJobId: aufloesung.jobId };
    if (aufloesung.status === "wartend")
      return { ok: false, zurueckgestellt: true, langeWarten: true, grund: "artikel-abschluss-noch-offen" };
    throw Error("artikel-eingangsfehler: " + payload.artikelFehler);
  }
  if (kern && Object.hasOwn(payload, "dokumente"))
    throw Error("payload-ungueltig: artikelinhalt-statt-speicherbindung");
  // Alte Buendel werden nur noch idempotent aufgeteilt. Erst bestaetigte
  // Einzeljobs loesen den Elternjob ab; hier beginnt niemals ein Modellaufruf.
  if (kern && Array.isArray(payload.dokumentIds) && (payload.dokumentIds.length > 1 || !payload.quellenstaende))
    return teileArtikelauftrag(auftrag, deps, kontext);
  if (kern && (!Array.isArray(payload.dokumentIds) || payload.dokumentIds.length !== 1
    || !/^[a-f0-9]{64}$/.test(payload.quellenstaende?.[payload.dokumentIds[0]] || "")))
    throw Error("payload-ungueltig: artikelversion");
  if (kern && !verstehenVertrag.casAktiv(deps.env || process.env))
    return { zurueckgestellt: true, langeWarten: true, grund: "verstehen-cas-erforderlich" };
  if (Object.hasOwn(payload, "artikelVerarbeitungszustand")) {
    const A = require("./artikel-verarbeitungszustand"), zustand = A.lese(payload.artikelVerarbeitungszustand, payload);
    if (!zustand) return { ok: false, zurueckgestellt: true, langeWarten: true, grund: "artikelstatus-nicht-pruefbar" };
    if (kern && A.kannWiedergewinnen(zustand, deps, payload)) {
      try {
        const docs = await deps.ladeRohdokumentStaende(payload.dokumentIds, payload.quellenstaende);
        if (!Array.isArray(docs) || docs.length !== 1) throw Error("artikelversion-nicht-verfuegbar");
        const r = await A.wiedergewinnen({ zustand, dokument: docs[0], payload,
          now: deps.now || Date.now, deadlineMs: kontext.auftragsDeadlineMs }, deps);
        if (r?.wiedergewonnen) {
          const next = { ...payload, artikelWiedergewinnung: r.nachweis }; delete next.artikelVerarbeitungszustand;
          // Zuerst ausschliesslich den Originaljob-CAS bestaetigen. Modellarbeit
          // darf erst beim naechsten normalen Claim unter dem alten V-Vertrag folgen.
          return { ok: false, zurueckgestellt: true, grund: "artikel-wiedergewonnen", fortschrittPayload: next };
        }
        if (r?.offen) return { ok: false, zurueckgestellt: true, langeWarten: true, grund: "artikel-wiedergewinnung-offen" };
        return { ok: false, artikelAbseits: zustand, grund: "artikel-abseits", fortschrittPayload: { ...payload,
          artikelWiedergewinnung: { version: 1, vorherigerZustandsHash: zustand.zustandsHash,
            extraktorRevision: (deps.wiedergewinnung || require("./artikelkontext-wiedergewinnung").standard).revision,
            ergebnis: "kein-positiver-reparaturbeleg" } } };
      } catch { return { ok: false, zurueckgestellt: true, langeWarten: true, grund: "artikel-wiedergewinnung-nicht-pruefbar" }; }
    }
    // Nur den bestaetigten Status wieder quittieren. Auch eine allgemeine
    // Wiedervorlage oeffnet weder Extraktion noch bezahlte Altvertraege erneut.
    return { ok: false, artikelAbseits: zustand, grund: "artikel-abseits" };
  }
  let dokumente = Array.isArray(payload.dokumente) ? payload.dokumente : null;
  let archivLektuereErforderlich = false;
  const kennungen = Array.isArray(payload.dokumentIds) ? payload.dokumentIds : null;

  if (!dokumente && !kennungen) throw new Error("payload-ungueltig: weder dokumente noch dokumentIds");
  if (dokumente && !Array.isArray(dokumente)) throw new Error("payload-ungueltig: dokumente kein Array");

  // Kennungen -> minimierte Zeilen aus der Ablage. Der Auftrag traegt bewusst KEINE Inhalte
  // (Datensparsamkeit); die Zeilen kommen aus `raw_documents`.
  if (!dokumente) {
    if (typeof deps.ladeRohdokumente !== "function") throw new Error("dokumentladen-nicht-verfuegbar");
    if (payload.quellenstaende) {
      if (typeof deps.ladeRohdokumentStaende !== "function") throw Error("quellenstaende-leser-fehlt");
      try {
        dokumente = await deps.ladeRohdokumentStaende(kennungen, payload.quellenstaende, { pruefeBregArchivNachfolge: Boolean(kern) });
      } catch (error) {
        if (!kern) throw error;
        // Regel A gilt für den gebundenen Einzelauftrag auch beim späteren Lesen.
        const id = kennungen[0];
        const beleg = bestaetigterRohdokumentKonflikt(error, id, payload.quellenstaende[id]);
        // Der belegte Nachfolger wird unter seinem eigenen Stand verarbeitet.
        if (beleg?.durchNeuereSeiteAbgeloest === true) throw Error(beleg.bregArchivNachfolge
          ? "nicht-mehr-relevant: amtliche-regierungsfassung" : "nicht-mehr-relevant: neuere-bundestagsseite");
        // NEUESTE FASSUNG GEWINNT (Betreiberentscheidung 01.12.2026): Hat der
        // gebundene Archivstand ein belegtes, STRIKT spaeteres
        // Veroeffentlichungsdatum als die vorhandene Kanon-Zeile, wurde er genau
        // deshalb eingereiht. Er darf auch hier gelesen werden; die kanonische
        // Zeile bleibt unveraendert. Aeltere oder undatierbare Fassungen bleiben
        // fail-closed abgelehnt.
        // Ein Fund ohne Text darf nur dorthin, wo die Originalpruefung ihn als Nur-Titel abschliesst.
        if (!(beleg?.inhaltlichAbweichend === false || istBelegteNeuereFassung(beleg))
          || (beleg.textloserNeufund === true && beleg.inhaltlichAbweichend === true
            && !require("./quellen-auszug").inhaltsauftragAusEnv(deps.env || process.env))) throw error;
        dokumente = [require("./quellen-auszug").geleseneQuelle(beleg.dokument)];
        if (beleg.amtlicheNeufassungNachSuchfund === true)
          dokumente = [{ ...dokumente[0], bregOriginalNachSuchfund: true }];
        // Bei zwei verschiedenen belegten Auszügen beweist der alte KO-Link
        // keine Lektüre der Archivfassung. Nutze den vorhandenen Lektüre-/CAS-Pfad,
        // auch wenn kein zusätzlicher Originalabruf konfiguriert ist.
        if (beleg.amtlicheDirektNachfolge === true && istBelegteNeuereFassung(beleg))
          dokumente = [{ ...dokumente[0], amtlicheDirektNachfolge: true,
            ...(beleg.amtlicherNeuerFeedtext === true ? { amtlicherNeuerFeedtext: true } : {}) }];
        archivLektuereErforderlich = beleg.bestaetigterAuszugAbweichend === true
          || beleg.amtlicheNeufassungNachSuchfund === true || dokumente[0].amtlicheDirektNachfolge === true;
      }
    } else dokumente = await deps.ladeRohdokumente(kennungen);
    if (!Array.isArray(dokumente)) throw new Error("dokumentladen-fehlgeschlagen");
    if (kern && (dokumente.length !== 1 || dokumente[0]?.id !== kennungen[0]))
      throw Error("artikelversion-nicht-verfuegbar");
    // EHRLICH: sind Dokumente verschwunden (Aufbewahrung, Loeschung), ist das kein Fehler
    // des Auftrags — aber es wird gezaehlt und nicht stillschweigend als Erfolg verbucht.
    if (!dokumente.length) {
      return { ok: true, verstanden: 0, zurueckgestellt: 0, dokumenteGefunden: 0, grund: "keine-dokumente-mehr-vorhanden" };
    }
  }

  // RELEVANZFENSTER IM ANALYSEPFAD (Betreiberentscheidung 29.11.2026): Amtliche/
  // Termin-Arbeit bleibt 14 Tage zulaessig, alles andere ist Tagesnachricht und endet
  // nach 72 Stunden. Die Klasse kommt aus der Auftragsprioritaet (35-50) oder — bei
  // Legacy-Buendeln ohne Klassenprioritaet — aus der belegten Quelle des Dokuments.
  // Der Abschluss kostet nichts: keine Reservierung, kein Modellaufruf. Der Zustand ist
  // ueber istEndgueltig endgueltig; einzelne kostenlose Wiederholungen bis Versuchslimit
  // und Wiedervorlage bleiben begrenzt moeglich (Prueferhinweis 29.11.).
  // Ein unbestaetigtes Publikationsdatum schliesst NICHTS; bestaetigte Artikelstaende
  // (artikelstand-tagesfenster) werden bewusst ebenfalls nicht geschlossen.
  if (kern && relevanzAbschluss(dokumente, { jetztMs: (deps.now || Date.now)(),
    env: deps.env || process.env, prioritaet: auftrag.priority }))
    throw Error("nicht-mehr-relevant");

  // Das Rohdokument bleibt erhalten. Der Abschluss erfolgt vor Originalabruf und Analyse.
  if (kern && dokumente.length) {
    const gruende = dokumente.map(require("./nicht-politisch").nichtPolitischerGrund);
    if (gruende.every(Boolean)) {
      const grund = gruende.every(wert => wert === gruende[0]) ? gruende[0] : "unpolitische-fundstellen";
      throw Error(`nicht-mehr-relevant: ${grund}`);
    }
  }

  // Wartende Reden können nach 00:00 UTC vor der Morgenarbeit laufen, sobald nichts Wichtigeres bereitsteht. Sie dürfen
  // dort nur einen kleinen, mit der Uhrzeit wachsenden Teil des neuen Tagesrahmens nutzen (`darfAuswerten`). Eine bereits
  // begonnene Auswertung belegt einen Platz bis zu ihrem Ende. Sonst wartet die Rede.
  if (dokumente.length && dokumente.every(Reden.istRede) && !Reden.darfAuswerten(await deps.leseRedenRahmen().catch(() => ({})),
    typeof deps.now === "function" ? deps.now() : Date.now()))
    return { ok: false, zurueckgestellt: true, langeWarten: true, grund: "rede-wartet-auf-freien-tagesrahmen" };

  // VERTEILTE VERSTEHENSGRENZE (Auftrag §12, DEFAULT INERT): Standard-Maximum 1 ist die
  // heutige globale Serialisierung — nur ehrlich verteilt statt prozesslokal erhofft.
  // Mehr als 1 ist ausschliesslich zusammen mit der Vorgangswache
  // (HELMUT_VERSTEHEN_KONKURRENZ) sicher; ohne sie bleibt die Grenze bei 1.
  let verstehenSlot = null;
  if (deps.klassen && typeof deps.klassen.belege === "function") {
    const freigabe = await deps.klassen.belege("verstehen", { ttlMs: 360000 });
    if (!freigabe || freigabe.erlaubt !== true) {
      return {
        ok: false, zurueckgestellt: true,
        grund: `klassengrenze-belegt: verstehen${freigabe && freigabe.grund ? ` (${freigabe.grund})` : ""}`
      };
    }
    verstehenSlot = freigabe.slot;
  }
  try {

  const env = deps.env || process.env;
  const now = typeof deps.now === "function" ? deps.now : Date.now;
  const inhalteVertagen = (grund, extra = {}) => {
    const jetztMs = now();
    const entstanden = entstehungszeitMs(auftrag);
    if (entstanden) {
      const ausgang = verstehensFristAusgang({ dokumente, prioritaet: auftrag.priority,
        alterMs: jetztMs - entstanden, jetztMs, env });
      if (ausgang === "nicht-mehr-relevant")
        throw new Error(`nicht-mehr-relevant: verstehen-uebersprungen (${grund}) ausserhalb-relevanzfensters`);
      if (ausgang === "dauerhaft")
        throw new Error(nachschauAbschluss(grund) || `verstehen-uebersprungen-dauerhaft: ${grund}`);
    }
    return { ok: false, zurueckgestellt: true, grund, dokumenteGefunden: dokumente.length,
      langeWarten: Boolean(inhalte && !kurzeInhaltsFortsetzung()), ...extra };
  };
  const auftragsDeadline = Number(kontext.auftragsDeadlineMs) || 0;
  const deadlineMs = wiederaufnahme ? Math.min(auftragsDeadline, wiederaufnahme.bisMs) : auftragsDeadline;
  const inhaltsauftrag = require("./quellen-auszug").inhaltsauftragAusEnv(env);
  if (inhaltsauftrag && deps.pflichtanalyse === true)
    inhaltsauftrag.modellstartReserveMs = require("./verstehen-restzeit").reserveVorModellstartMs(env);
  // Bestehender Worker-Riegel source-mode=off gilt auch fuer die neue
  // Originalversorgung; belegter Cache bleibt lesbar, kein neuer Abruf.
  if (inhaltsauftrag && (wiederaufnahme || String(env.HELMUT_SOURCE_MODE || "").trim().toLowerCase() === "off"))
    inhaltsauftrag.hosts = [];
  const kosten = require("./betriebskosten-budget");
  let betriebskostenProfileId = null, inhalte = null;
  if (dokumente.some(d => d.amtlicheDirektNachfolge === true && Date.parse(d.published_at) > now()))
    return inhalteVertagen("amtliche-direktfassung-noch-nicht-publiziert");
  if (dokumente.some(d => d.amtlicheDirektNachfolge === true) && !inhaltsauftrag)
    return inhalteVertagen("amtliche-direktfassung-originalversorgung-fehlt");
  if (wiederaufnahme && (!inhaltsauftrag || !kosten.aktiv(env)))
    throw Error("payload-ungueltig: wiederaufnahme-ohne-betriebsvertrag");
  const lektuereGebunden = archivLektuereErforderlich
    || (kern && payload.quellenstaende && Object.hasOwn(payload, "quellenRestDokumentIds"));
  const alleDokumentIds = [...new Set((kennungen || dokumente.map(d => d.id)).map(String))];
  const abschnittsweise = require("./quellen-arbeitsfenster").aktiv(env) || Object.hasOwn(payload, "quellenAbschnitte");
  const abschnittFortschritt = { ...(payload.quellenAbschnitte || {}) };
  if (payload.quellenAbschnitte !== undefined && (!payload.quellenAbschnitte || Array.isArray(payload.quellenAbschnitte)
    || typeof payload.quellenAbschnitte !== "object" || Object.entries(payload.quellenAbschnitte).some(([id, n]) =>
      !alleDokumentIds.includes(id) || !Number.isSafeInteger(n) || n < 0 || n >= 256)))
    throw Error("payload-ungueltig: quellenAbschnitte");
  let restDokumentIds = alleDokumentIds;
  if (Object.hasOwn(payload, "quellenRestDokumentIds")) {
    const rest = payload.quellenRestDokumentIds;
    if (!Array.isArray(rest) || new Set(rest).size !== rest.length
      || rest.some(id => typeof id !== "string" || !alleDokumentIds.includes(id)))
      throw new Error("payload-ungueltig: quellenRestDokumentIds");
    restDokumentIds = rest;
  }
  if ((inhaltsauftrag || lektuereGebunden) && !restDokumentIds.length)
    return { ok: true, verstanden: 0, dokumenteGefunden: dokumente.length, grund: "quellenrest-abgeschlossen" };
  const inhalteOffen = () => inhalte?.fortsetzungOffen === true
    || (Array.isArray(inhalte?.befund) && inhalte.befund.some(b => restDokumentIds.includes(b.id)
      && ["luecke", "vertagt"].includes(b.status)));
  const offeneAbschnitte = () => Object.keys(abschnittFortschritt).some(id => restDokumentIds.includes(id));
  const kurzeInhaltsFortsetzung = () => offeneAbschnitte() || inhalte?.fortsetzungOffen === true
    || (inhalte?.befund || []).some(b => restDokumentIds.includes(b.id)
      && (b.status === "vertagt" || /^(?:restzeit-|laufgrenze$|kandidatenkontingent$|unklarkontingent$|lesepoolgrenze$)/.test(b.reason || "")));
  if (inhaltsauftrag || kosten.aktiv(env)) {
    if (typeof deps.listFullProfiles !== "function") throw new Error("verstehen-profile-nicht-pruefbar");
    const alle = await deps.listFullProfiles();
    if (!Array.isArray(alle)) throw new Error("verstehen-profile-nicht-pruefbar");
    const V = require("./profile-validation"), aktive = alle.filter(p => p && !V.isDisabled(p));
    if (kosten.aktiv(env)) {
      const vertrag = kosten.vertrag(env);
      try { betriebskostenProfileId = kosten.pruefeProfile(vertrag, alle, env).betriebskostenProfileId; }
      catch (error) {
        // Die Profilbindung gilt für den Betrieb. Ein erneuter Artikelversuch
        // kann sie nicht herstellen. Der nächste reguläre Versuch prüft neu.
        if (error.reason === "betriebskosten-aktive-profile-abweichend")
          return { ok: false, zurueckgestellt: true, langeWarten: true, grund: "betriebskosten-profilbindung-abweichend" };
        throw new Error("betriebskosten-profilbindung-abweichend", { cause: error });
      }
    }
    if (inhaltsauftrag) {
      if (!deadlineMs || deadlineMs <= now())
        return inhalteVertagen("artikelkontext-zeitbudget");
      if (typeof deps.vorbereiteGespeicherteInhalte !== "function") throw new Error("inhaltsvorbereitung-nicht-verfuegbar");
      try {
        inhalte = await deps.vorbereiteGespeicherteInhalte({ auftrag: inhaltsauftrag, dokumente,
          profile: aktive.filter(p => V.validateProfile(p).usable), laufId: auftrag.id, deadlineMs, now, quellenstaende: payload.quellenstaende });
      } catch (error) {
        // Diese Wache liegt VOR Quellenlesung, Beschaffung und Modellstart.
        // Ein knappes Slotende ist kein Fehlversuch, auch bei einem alten Job.
        if (error?.message !== "restzeit-vor-quellenbindung") throw error;
        return { ok: false, zurueckgestellt: true, grund: "artikelkontext-zeitbudget",
          zeitbudgetErschoepft: true, dokumenteGefunden: dokumente.length };
      }
      if (!inhalte || !Array.isArray(inhalte.dokumente) || typeof inhalte.artikelkontextVersorgung !== "function")
        throw new Error("inhaltsvorbereitung-nicht-pruefbar");
      if (kern) {
        const zustand = await require("./artikel-verarbeitungszustand").pruefe({ dokument: dokumente[0],
          payload, befund: inhalte.befund, deadlineMs, now }, deps);
        if (zustand) return { ok: false, artikelAbseits: zustand, grund: "artikel-abseits",
          fortschrittPayload: { ...payload, artikelVerarbeitungszustand: zustand } };
      }
      const belegt = new Set((inhalte.befund || []).filter(b => ["belegt", "vorhanden"].includes(b.status)).map(b => b.id));
      // Offene Dokumente bleiben Jobrest. Sie duerfen weder einen bereiten Cluster
      // blockieren noch als ungelesene Quelle an dessen Modellausgang gebunden werden.
      dokumente = inhalte.dokumente.filter(d => belegt.has(d.id)
        || (d.amtlicheDirektNachfolge !== true && !require("./quellen-auszug").brauchtInhalt(d)));
      if (!dokumente.length) {
        // Ein bestaetigtes Tageslimit kennt den naechsten zulaessigen Zeitpunkt.
        // Nur den gebundenen Einzelartikel vertagen; keine Mischauftraege sperren.
        const sperre = kern && restDokumentIds.length === 1 && inhalte.befund?.find(b => b.id === restDokumentIds[0]
          && b.status === "vertagt" && b.reason === "original-tagesgrenze" && Number.isSafeInteger(b.wiederFaelligMs));
        if (sperre) return inhalteVertagen(sperre.reason, { langeWarten: true, wiederFaelligMs: sperre.wiederFaelligMs });
        // F5 (02.12.2026): Strukturell textlose Artikel (RSS liefert nur die Ueberschrift und
        // kein Versorgungsweg ist zustaendig) werden nicht mehr im Stundentakt wiederholt.
        // Sie bleiben sichtbar und behalten eine Nachschau nach sieben Tagen: Kommt der Text
        // nach, greift der naechste Lauf; bleibt er aus, kostet der Artikel keinen Durchsatz.
        // Voruebergehende Abrufluecken (Medium mit freigegebenem Host) bleiben beim kurzen Takt.
        const hostsErlaubt = new Set((inhaltsauftrag && inhaltsauftrag.hosts) || []);
        // "Nur Titel" gilt AUSSCHLIESSLICH, wenn es keinen Beschaffungsweg gibt.
        // Der Beschaffungsweg ist ein direkter Artikel-Link auf einem freigegebenen
        // Host — identisch zu quellen-inhaltsversorgung-anschluss.js (dort:
        // !brauchtInhalt -> vorhanden, link_type !== 'direct' -> nicht versorgbar).
        // Quelle ist der Quellentyp (Medien, Bundestag, Verband) NICHT das Kriterium:
        // darf HELMUT einen Artikel lesen, fehlt aber gerade der Text, ist das
        // "Textbeschaffung offen" und bleibt im kurzen Takt. Nur strukturell
        // nicht lesbare Artikel (kein direkter Link / kein freigegebener Host)
        // werden geparkt, damit sie keine offene Arbeit vortaeuschen.
        const { zielOhneTextleser } = require("./quellen-inhaltstyp");
        // Kein Mandatsthema in Titel, Ressort und gespeichertem Textanfang: bestehende
        // Titel-Klasse mit Nachschau nach sieben Tagen (keine Luecke). So wirken spaetere
        // Profilthemen. Nach Ablauf der Aufgabenfrist beendet die vorhandene Fristlogik
        // den Auftrag ebenfalls in der Titel-Klasse. Nur wenn das fuer JEDES offene
        // Dokument gilt.
        if (restDokumentIds.length && restDokumentIds.every(id => {
          const eigene = (inhalte.befund || []).filter(b => b.id === id);
          return eigene.length === 1 && eigene[0].reason === "mandatsthema-nicht-erkannt";
        })) return inhalteVertagen(require("./quellen-abschluss").THEMA_OFFEN, {
          wiederFaelligMs: now() + 7 * 24 * 60 * 60 * 1000
        });
        const einzelBefunde = restDokumentIds.length === 1
          ? (inhalte.befund || []).filter(b => b.id === restDokumentIds[0]) : [];
        const luecke = einzelBefunde.length === 1 && einzelBefunde[0].status === "luecke" ? einzelBefunde[0] : null;
        const artikel = luecke && inhalte.dokumente.find(d => d.id === luecke.id && d.link_type === "direct");
        // Ein Fragment am gebundenen Mediathekziel bleibt im Abrufschutz
        // gesperrt. Der exakt bekannte Zieltyp bestimmt trotzdem den Abschluss.
        const befund = luecke?.reason === "quelle-nicht-gebunden" && artikel
          ? zielOhneTextleser(artikel.url, env) : luecke?.reason;
        const grund = befund === "herausgeber-nicht-freigegeben" && !artikel ? null : grundFuerInhaltsbefund(befund);
        if (grund) return inhalteVertagen(grund, {
          langeWarten: true, wiederFaelligMs: now() + 7 * 24 * 60 * 60 * 1000
        });
        const versorgbar = d => {
          try { return !zielOhneTextleser(d.url, env) && d.link_type === "direct" && hostsErlaubt.has(new URL(d.url).hostname); }
          catch { return false; }
        };
        const textlos = restDokumentIds.length > 0 && restDokumentIds.every(id => {
          const d = (inhalte.dokumente || []).find(x => x.id === id);
          return Boolean(d) && require("./quellen-auszug").brauchtInhalt(d) && !versorgbar(d);
        });
        if (textlos) return inhalteVertagen("titel-only: artikeltext-fehlt", {
          wiederFaelligMs: now() + 7 * 24 * 60 * 60 * 1000
        });
        // Den belegten Befundgrund mitfuehren (03.12.2026): `artikelkontext-offen` allein
        // machte in Production nicht unterscheidbar, ob die Beschaffung am Zeitgate
        // (`restzeit-vor-abruf`), am Herausgeber, an einem Kontingent oder am Extraktor
        // scheiterte — 48 Auftraege standen ohne sichtbaren Grund still. Der Grund ist
        // ein bereits vorhandener Befundwert, keine neue Bewertung.
        // 03.12.2026 ergaenzt: auch `nicht-ausgewaehlt` (kein vorlaeufiger Bezug) ist
        // ein belegter Befund; ohne ihn blieb der Auftrag ohne erkennbaren Grund.
        const offenerGrund = (inhalte?.befund || [])
          .filter(b => restDokumentIds.includes(b.id) && !["belegt", "vorhanden"].includes(b.status))
          .map(b => String(b.reason || b.status || ""))
          .filter(reason => /^[a-z0-9-]{1,80}$/.test(reason)).sort()[0];
        return inhalteVertagen(offenerGrund ? `artikelkontext-offen: ${offenerGrund}`
          : "artikelkontext-offen: befund-ohne-grund");
      }
      if (!dokumente.some(d => restDokumentIds.includes(d.id))) return inhalteVertagen("artikelkontext-rest-offen");
    }
  }
  // Beschaffung verbraucht das gemeinsame absolute Fenster, nicht das folgende
  // Modellteilbudget. Default bleibt 60 s; Konfiguration erweitert nie die Jobfrist.
  const positivEndlich = value => Number.isFinite(Number(value)) && Number(value) > 0;
  const angefordertMs = positivEndlich(payload.budgetMs) ? Number(payload.budgetMs)
    : positivEndlich(env.HELMUT_UNDERSTANDING_JOB_BUDGET_MS) ? Number(env.HELMUT_UNDERSTANDING_JOB_BUDGET_MS) : 60000;
  const restbudget = () => kontext.auftragsSignal?.aborted ? 0
    : deadlineMs ? Math.min(angefordertMs, deadlineMs - now()) : angefordertMs;
  const slotrestVertagen = () => ({ ok: false, zurueckgestellt: true, zeitbudgetErschoepft: true,
    grund: "analyse-slotrest-erschoepft", dokumenteGefunden: dokumente.length });
  if (restbudget() <= 0) return kern && deadlineMs && deadlineMs <= now()
    ? slotrestVertagen() : inhalteVertagen("artikelkontext-zeitbudget");

  // BUDGETRESERVIERUNG (nur wenn der Aufrufer sie mitgibt — ohne sie verhaelt sich der
  // Handler exakt wie bisher, damit bestehende Tests und der Flag-aus-Pfad unberuehrt sind).
  const budget = deps.budget || null;
  let reservierung = null;
  if (budget && typeof budget.reserviere === "function") {
    reservierung = await budget.reserviere({
      art: "understanding",
      gegenstand: auftrag.idempotencyKey || auftrag.idempotency_key || auftrag.id,
      mandatsId: null                      // GLOBAL — niemals einem Mandanten zugerechnet
    });
    if (reservierung && reservierung.erlaubt === false) {
      // OBERGRENZE DES BUDGETWARTENS (Befund O4 des Abschlussreviews — hier behoben).
      // Ohne sie pendelt ein Verstehensauftrag bei dauerhaft erschoepftem Tagesbudget
      // UNBEGRENZT zwischen `wartend` und `laeuft`: `helmut_defer_job` nimmt den Versuch
      // ausdruecklich zurueck, es gibt also keine Zaehlung, die ihn je beendet. Er bleibt
      // dann fuer immer in der Warteschlange, erzeugt bei jedem Durchlauf Datenbanklast und
      // haelt einen Rueckstand offen, der nie kleiner wird.
      //
      // Bezugspunkt ist die ENTSTEHUNG, nicht die Faelligkeit — aus demselben Grund wie bei
      // `VORBEDINGUNG_MAX_WARTE_MS`: `due_at` verschiebt genau das Zurueckstellen nach vorn.
      const jetztMs = typeof deps.now === "function" ? deps.now() : Date.now();
      const entstanden = entstehungszeitMs(auftrag);
      const fristAusgang = entstanden
        ? verstehensFristAusgang({ dokumente, prioritaet: auftrag.priority,
          alterMs: jetztMs - entstanden, jetztMs, env }) : null;
      if (fristAusgang === "nicht-mehr-relevant") {
        // Das Fenster ist belegt abgelaufen: das ist kein Budgetproblem, sondern der ehrliche
        // Abschluss. Die bestehende Klasse traegt ihn, ohne neuen Status und ohne Migration.
        throw new Error("nicht-mehr-relevant: verstehen-uebersprungen (budget) ausserhalb-relevanzfensters");
      }
      if (fristAusgang === "dauerhaft") {
        // ENDGUELTIG und EHRLICH benannt: nach dieser Frist gilt das Verstehen dieser
        // Dokumentmenge als aufgegeben. `istEndgueltig` kennt den Text, der Auftrag wird
        // also nicht noch fuenfmal wiederholt. Er ist damit NICHT fuer immer verloren:
        // `helmut_jobs_wiedervorlage` (Migration 20260809) legt endgueltig gescheiterte
        // Verstehensauftraege spaeter begrenzt oft wieder vor (Befund O5).
        throw new Error(`budget-dauerhaft-erschoepft: ${Math.round((jetztMs - entstanden) / 3600000)} h`
          + ` ohne freies KI-Budget (${reservierung.grund || "unbekannt"})`);
      }
      // KEIN Fehler, kein falsches Gruen: der Auftrag bleibt ehrlich offen und kommt wieder,
      // wenn wieder Budget da ist. Ein "erledigt" waere hier eine Luege ueber die Ablage.
      //
      // LANGE Wartezeit, nicht die kurze. BELEGTER ANLASS (2026-08-08,
      // scripts/skalierung-simulation-test.js): mit erschoepftem Tagesbudget wurde derselbe
      // Auftrag in jeder Runde erneut geholt und erneut abgelehnt — gemessen **38 549
      // abgelehnte Reservierungen** an einem simulierten Tag. Das ist keine Arbeit, das ist
      // Leerlauf, der echte Datenbanklast erzeugt und die Warteschlange blockiert.
      // Ein erschoepftes TAGESBUDGET loest sich nicht in zwei Minuten, sondern beim
      // Tageswechsel. Also wird entsprechend lange zurueckgestellt.
      return {
        ok: false,
        zurueckgestellt: true,
        langeWarten: true,
        grund: `budget-nicht-verfuegbar: ${reservierung.grund || "unbekannt"}`
      };
    }
  }

  // KLEINSTE SICHERE ABLOESUNG DES GLOBALEN SCHLOSSES (Auftrag §8): mit
  // HELMUT_VERSTEHEN_KONKURRENZ ersetzt die VORGANGSWACHE (understanding.defaultDeps →
  // storage.vorgangsWache, datenbank-atomar je Vorgang) das globale Schloss fuer DIESEN
  // Lauf — zwei Worker verstehen verschiedene Vorgaenge parallel, derselbe Vorgang
  // bleibt exklusiv. Ohne das Flag bleibt das globale Schloss byte-identisch bestehen.
  const konkurrenz = typeof deps.verstehenKonkurrenz === "function"
    ? deps.verstehenKonkurrenz()
    : require("./storage").verstehenKonkurrenzEnabled();

  let ergebnis = null;
  try {
    const budgetMs = restbudget();
    ergebnis = budgetMs <= 0 ? { skipped: true, reason: "zeitbudget", processed: 0,
      restzeitVorErstemClusterErschoepft: deadlineMs > 0 && deadlineMs <= now() } : await deps.eagerUnderstanding(dokumente, {
      budgetMs,
      // RESTZEITWACHE (§29): das absolute Auftragsfensterende aus fuehreAuftragAus —
      // kein Modellaufruf beginnt mehr, der nicht mehr in dieses Fenster passt.
      deadlineMs,
      runId: auftrag.id,
      // Regelbetrieb: eine belegt verworfene Antwort wird genau einmal nachgefragt.
      zweiterVersuch: true,
      ...(wiederaufnahme ? { wiederaufnahmeVorgangId: wiederaufnahme.vorgangId } : {}),
      ...(betriebskostenProfileId ? { betriebskostenProfileId } : {}),
      ...(payload.quellenstaende ? { quellenstaende: payload.quellenstaende } : {}),
      ...(abschnittsweise ? { quellenAbschnitte: abschnittFortschritt } : {}),
      ...(inhalte ? { artikelkontextVersorgung: inhalte.artikelkontextVersorgung } : {}),
      ...(inhalte || lektuereGebunden
        ? { quellenRestDokumentIds: restDokumentIds.filter(id => dokumente.some(d => d.id === id)) } : {}),
      ...(konkurrenz ? {
        acquireLock: async () => ({ granted: true, active: false, ersetzt: "vorgangswache" }),
        releaseLock: async () => {}
      } : {})
    });
  } catch (error) {
    if (budget && reservierung && typeof budget.melde === "function") {
      await budget.melde({ reservierung, ok: false, note: "understanding-fehler" });
    }
    throw error;
  }

  let fortschrittPayload = null;
  if (inhalte || lektuereGebunden) {
    const gelesen = new Set();
    let abschnittGeaendert = false;
    for (const r of ergebnis?.results || []) {
      if (r.status === "duplicate" && r.begruendung === "amtliche-direktfassung-text-unveraendert"
        && dokumente.some(d => d.amtlicheDirektNachfolge === true && d.id === r.unveraenderterOriginaltextId)) {
        gelesen.add(r.unveraenderterOriginaltextId);
        continue;
      }
      if (r.status === "duplicate" && r.begruendung === "kurzmeldung-bereits-voll-gelesen"
        && dokumente.some(d => d.id === r.bereitsGeleseneId)) {
        gelesen.add(r.bereitsGeleseneId);
        if (Object.hasOwn(abschnittFortschritt, r.bereitsGeleseneId)) {
          delete abschnittFortschritt[r.bereitsGeleseneId];
          abschnittGeaendert = true;
        }
        continue;
      }
      const bestaetigterReplay = r.status === "duplicate" && r.begruendung === "eingabe-bereits-verstanden"
        && r.promptBereitsGespeichert === true;
      if (!["saved", "updated"].includes(r.status) && !bestaetigterReplay) continue;
      if (!Array.isArray(r.promptDokumentIds)) continue;
      for (const id of r.promptDokumentIds) {
        // Ein Update darf bereits gebundene Quellen eines frueheren Jobs als
        // Kontext enthalten. Nur die aktuelle Jobmenge kann hier Fortschritt machen.
        if (!dokumente.some(d => d.id === id)) continue;
        const piece = r.promptAbschnitte?.[id];
        if (piece) {
          require("./artikel-abschnitte").pruefe(piece);
          if (piece.index !== (abschnittFortschritt[id] || 0)) throw Error("quellen-abschnittsfortschritt-abweichend");
          abschnittGeaendert = true;
          if (piece.index + 1 < piece.count) { abschnittFortschritt[id] = piece.index + 1; continue; }
          delete abschnittFortschritt[id];
        }
        gelesen.add(id);
      }
    }
    const rest = restDokumentIds.filter(id => !gelesen.has(id));
    if (rest.length !== restDokumentIds.length || abschnittGeaendert) fortschrittPayload = { ...payload,
      quellenRestDokumentIds: rest, ...(abschnittsweise ? { quellenAbschnitte: abschnittFortschritt } : {}) };
    restDokumentIds = rest;
  }

  if (budget && reservierung && typeof budget.melde === "function") {
    // Hat der V3-Kurzschluss gegriffen (nichts verarbeitet, kein Modellaufruf), wird die
    // Reservierung AUSDRUECKLICH zurueckgegeben — das ist der einzige Fall, in dem der
    // Aufrufer beweisen kann, dass kein Aufruf stattgefunden hat.
    //
    // ABER NIE BEI EINER WIEDERVERWENDETEN RESERVIERUNG. BELEGTER FEHLER (2026-08-08, von
    // dieser Suite gefunden): beim zweiten Lauf desselben Auftrags greift oben die Idempotenz
    // (`wiederverwendet`), unten meldet V3 dann folgerichtig "0 verarbeitet" — und die
    // urspruengliche, laengst VERBRAUCHTE Reservierung wurde daraufhin zurueckgegeben. Der
    // Zaehler waere gesunken, obwohl der Aufruf beim ERSTEN Mal wirklich stattgefunden hat.
    // Aus einer Idempotenzzusage waere so eine Budgetleckage geworden.
    const kontextOffen = Number(ergebnis?.counts?.["skipped-artikelkontext"]) || 0;
    const kontextZeitOffen = Number(ergebnis?.artikelkontextZeitVertagt) || 0;
    const zeitOhneModell = kontextZeitOffen > 0 ? Number(ergebnis?.counts?.["skipped-zeitbudget"]) || 0 : 0;
    // `processed` zaehlt hier auch besuchte Cluster. Ausschliesslich vor dem
    // Modell vertagte Kontextfaelle duerfen kein ungenutztes Jobbudget verbrauchen.
    // Mischungen mit anderen Ausgaengen geben dagegen nichts pauschal zurueck.
    const nurKontextVertagt = kontextOffen + zeitOhneModell > 0
      && kontextOffen + zeitOhneModell === Number(ergebnis.processed)
      && Object.entries(ergebnis.counts).every(([k, n]) => k === "skipped-artikelkontext"
        || (kontextZeitOffen > 0 && k === "skipped-zeitbudget") || Number(n) === 0);
    const nurBudgetVertagt = Number(ergebnis?.counts?.["skipped-budget"]) > 0
      && Number(ergebnis.counts["skipped-budget"]) === Number(ergebnis.processed)
      && Object.entries(ergebnis.counts).every(([k, n]) => k === "skipped-budget" || Number(n) === 0);
    const nichtsGetan = Number((ergebnis && ergebnis.processed) || 0) === 0 || nurKontextVertagt || nurBudgetVertagt;
    const darfFreigeben = nichtsGetan && !reservierung.wiederverwendet;
    await budget.melde({
      reservierung, ok: true, ungenutzt: darfFreigeben,
      note: darfFreigeben ? "v3-kurzschluss" : null
    });
  }

  if (kern) {
    const resultate = Array.isArray(ergebnis?.results) ? ergebnis.results : [];
    const counts = ergebnis?.counts || {};
    const diagnose = require("./understanding-diagnose");
    const unbekannt = resultate.some(r => r.ausgang === "unbekannt" || r.status === "skipped-ausgang-unbekannt")
      || Number(counts["skipped-ausgang-unbekannt"]) > 0;
    if (unbekannt) {
      const bestaetigtVerworfen = resultate.length > 0 && resultate.every(r => r.status === "skipped-invalid")
        && Object.entries(counts).every(([status, anzahl]) => !anzahl || status === "skipped-invalid");
      if (bestaetigtVerworfen) {
        const codes = diagnose.sichereValidierungsfehler(resultate.flatMap(r => r.errors || []));
        const zusatz = codes.length ? ` [${codes.join(",")}]` : "";
        // CAS bleibt gesperrt. Der Artikelbefund unterscheidet eine empfangene und
        // verworfene Antwort von einem tatsächlich unbestätigten Modellausgang.
        throw Error(mitFruehGrund(`artikel-pruefung-fehlgeschlagen: modellantwort-verworfen${zusatz}`, auftrag.lastError));
      }
      const vorher = bereinigeFehler(auftrag.lastError, 400);
      if (resultate.length > 0 && resultate.every(r => r.status === "skipped-ausgang-unbekannt")
        && /^artikel-pruefung-fehlgeschlagen: modellantwort-verworfen(?= \[| \||$)/.test(vorher || "")) throw Error(vorher);
      const gesperrtNachValidierung = resultate.length > 0
        && resultate.every(r => r.status === "skipped-ausgang-unbekannt" && r.vorherigeValidierungVerworfen === true)
        && Object.entries(counts).every(([status, anzahl]) => !anzahl || status === "skipped-ausgang-unbekannt");
      if (gesperrtNachValidierung)
        throw Error(mitFruehGrund("artikel-pruefung-fehlgeschlagen: vorgang-gesperrt [validierung-fehlgeschlagen]", auftrag.lastError));
      const codes = diagnose.sichereValidierungsfehler(resultate.flatMap(r => r.errors || []));
      throw Error(mitFruehGrund(`modellausgang-unbekannt: ${codes.join(",") || "artikel bleibt durch CAS gesperrt"}`, auftrag.lastError));
    }
    if (resultate.length > 0 && resultate.every(r => r.status === "skipped-invalid"
        && r.vorherigeValidierungVerworfen === true)
      && Object.entries(counts).every(([status, anzahl]) => !anzahl || status === "skipped-invalid")) {
      const vorher = bereinigeFehler(auftrag.lastError, 400);
      if (/^artikel-pruefung-fehlgeschlagen: modellantwort-verworfen(?= \[| \||$)/.test(vorher || "")) throw Error(vorher);
      throw Error(mitFruehGrund("artikel-pruefung-fehlgeschlagen: vorgang-gesperrt [validierung-fehlgeschlagen]", auftrag.lastError));
    }
    const gruppen = require("./understanding").ERGEBNISGRUPPEN;
    const status = [...new Set([...Object.keys(counts).filter(k => Number(counts[k]) > 0), ...resultate.map(r => r.status)])];
    if (Number(ergebnis?.processed) > 0 && !status.length)
      throw Error("artikel-pruefung-fehlgeschlagen: bestaetigter-ausgang-fehlt");
    if (status.some(s => !gruppen[s] || gruppen[s] === "fehlgeschlagen")) {
      const fehlerStatus = status.filter(s => !gruppen[s] || gruppen[s] === "fehlgeschlagen");
      // F10 (02.12.2026): Den sicheren Validierungsgrund dauerhaft mitfuehren. Bisher stand
      // in `helmut_jobs.last_error` nur "skipped-failed"; der konkrete Grund (z. B. welcher
      // Quellenbindungs-Code) war nach dem Lauf nicht mehr belegbar. Es gehen ausschliesslich
      // die bereits geprueften, wertfreien Codes aus `understanding-diagnose` hinein.
      const codes = diagnose.sichereValidierungsfehler(resultate.flatMap(r => r.errors || []));
      // Befund 07.12.2026 (belegt an zwei Production-Jobs): `skipped-failed` heisst, dass der
      // Vorgang nach einer ungueltigen Modellantwort bereits geparkt ist
      // (`understanding_status='failed'`). Der CAS-Vertrag erlaubt dann ohne ausdrueckliche
      // Betreiberfreigabe KEINEN zweiten bezahlten Aufruf — der Wiederholungslauf bringt also
      // KEINE neue Information. Frueher ueberschrieb er trotzdem die Diagnose von Versuch 1
      // (`skipped-invalid [<codes>]`) mit dem nichtssagenden `skipped-failed`; nach drei
      // Versuchen war der konkrete Grund nicht mehr belegbar. Darum hier die bereits belegte
      // `artikel-pruefung-fehlgeschlagen`-Diagnose unveraendert weitertragen.
      if (!codes.length && fehlerStatus.every(s => s === "skipped-failed")) {
        const vorher = bereinigeFehler(auftrag.lastError, 320);
        // Der belegte CAS-Sperrgrund bleibt die primäre Diagnose. Die Automatik
        // erkennt daran den ungeklärten Modellausgang auch nach einer Wiederholung.
        const frueherAusgang = /^modellausgang-unbekannt:/i.test(vorher || "") ? vorher : fruehGrund(vorher);
        if (/^modellausgang-unbekannt:/i.test(frueherAusgang)) throw Error(frueherAusgang);
        if (vorher && /^artikel-pruefung-fehlgeschlagen:/i.test(vorher)) {
          throw Error(vorher.slice(0, 400));
        }
      }
      const zusatz = codes.length ? ` [${codes.join(",")}]` : "";
      throw Error(mitFruehGrund(`artikel-pruefung-fehlgeschlagen: ${fehlerStatus.join(",").slice(0, 160)}${zusatz}`, auftrag.lastError).slice(0, 400));
    }
    // Der alte Linkabschluss gilt nur für Aufträge ohne Einzelquellen-Lektüreplicht.
    // Ein Vorgang kann complete sein, während der gebundene Artikel noch ungelesen ist.
    // Für diese Aufträge quittiert ausschließlich der oben geprüfte Promptfortschritt.
    const einzel = Array.isArray(payload?.dokumentIds) && payload.dokumentIds.length === 1;
    if (einzel && !inhalte && !lektuereGebunden && resultate.length === 1 && Number(ergebnis?.processed) === 1
      && resultate[0].status === "skipped-bestandslesefehler"
      && resultate[0].begruendung === "artikel-bestandszuordnung-konflikt"
      && resultate[0].lesefehler === "artikel-bereits-zugeordnet"
      && resultate[0].bestandStatus === "complete" && status.length === 1)
      return { ok: true, verstanden: 0, zurueckgestellt: 0, grund: "artikel-bereits-zugeordnet",
        vorgangId: resultate[0].vorgangId || null, dokumenteGefunden: dokumente.length,
        budgetWiederverwendet: Boolean(reservierung && reservierung.wiederverwendet) };
    // Speicher-/Lesefehler und belegte Sperren sind kein bestaetigter Artikel.
    // Die vorhandene endliche Wartefrist unten bleibt fuer diese Ausgaenge aktiv.
    if (status.some(s => gruppen[s] === "erneut"))
      ergebnis = { ...ergebnis, skipped: true, reason: "artikel-verarbeitung-offen" };
  }

  // Verbraucht die Vorbereitung den letzten Slotrest, hat kein Modellstart
  // stattgefunden. Die Altersgrenze bleibt für echte Verarbeitungshindernisse.
  if (kern && ergebnis?.restzeitVorErstemClusterErschoepft === true && ergebnis.processed === 0)
    return slotrestVertagen();

  // EIN AUSDRUECKLICH UEBERSPRUNGENER V3-LAUF IST KEIN ERLEDIGTER AUFTRAG.
  //
  // BELEGTER FEHLER (adversariale Nachpruefung des Abschlussreviews 2026-08-08, Fix bis
  // 2026-08-11 nur auf dem nie gemergten Branch `claude/helmut_scaling_foundation_1000`):
  // `runUnderstandingShadow` liefert in mehreren Faellen `{ skipped: true, reason }` —
  // darunter `understanding-locked` (ein anderer Lauf haelt die Sperre) und `ai-disabled`.
  // Der Handler meldete darauf `ok:true, verstanden:0`, und der Auftrag galt als ERLEDIGT.
  // Weil der Idempotenzschluessel des Verstehens bewusst KEIN Aktualitaetsfenster traegt,
  // waere dieselbe Dokumentmenge nie wieder eingereiht worden: eine VORUEBERGEHENDE
  // Sperrkollision haette die Dokumente DAUERHAFT unverstanden gelassen — gemeldet als
  // Erfolg (CLAUDE.md §4.10: eine Meldung behauptet nur, was die Ablage traegt).
  //
  // Jetzt wird zurueckgestellt statt abgeschlossen (`helmut_defer_job` nimmt den Versuch
  // zurueck — Warten ist kein Fehlversuch). Die Reservierung ist oben bereits zurueck-
  // gegeben (nichts verarbeitet, nicht wiederverwendet). Und mit derselben Obergrenze
  // wie das Budgetwarten (Befund O4): ein Zustand, der sich nach der Wartefrist nicht
  // aufgeloest hat, ist kein Warten mehr, sondern ein Befund — er endet ENDGUELTIG und
  // sichtbar; die Wiedervorlage (O5) holt ihn spaeter begrenzt oft zurueck.
  if (ergebnis && (ergebnis.skipped === true || Number(ergebnis.counts?.["skipped-artikelkontext"]) > 0
    || Number(ergebnis.artikelkontextZeitVertagt) > 0 || Number(ergebnis.deferred) > 0
    || Number(ergebnis.counts?.["skipped-zeitbudget"]) > 0 || Number(ergebnis.counts?.["skipped-budget"]) > 0 || inhalteOffen()
    || ((inhalte || lektuereGebunden) && restDokumentIds.length > 0))) {
    const resultatGrund = (Array.isArray(ergebnis.results) ? ergebnis.results : [])
      .map(r => r?.reason === "bestandslesefehler" && BESTANDSLESEGRUENDE.has(r.begruendung)
        ? r.begruendung : abweisungsgrund(r?.reason)).filter(g => /^[a-z0-9-]{1,80}$/.test(g)).sort()[0];
    const zuordnungsgrund = resultatGrund === "artikel-bestandszuordnung-konflikt"
      ? ergebnis.results.map(r => r.zuordnungsgrund).filter(g => VORGANGSBINDUNGSGRUENDE.has(g)).sort()[0] : null;
    const grund = offeneAbschnitte() ? "artikelabschnitt-fortsetzung" : Number(ergebnis.counts?.["skipped-budget"]) > 0 ? "budget-nicht-verfuegbar"
      : Number(ergebnis.counts?.["skipped-artikelkontext"]) > 0
      ? `artikelkontext-offen${resultatGrund ? `: ${resultatGrund}` : ""}` : Number(ergebnis.artikelkontextZeitVertagt) > 0
        ? "artikelkontext-zeitbudget" : inhalteOffen() ? "artikelkontext-fortsetzung"
          : Number(ergebnis.deferred) > 0 || Number(ergebnis.counts?.["skipped-zeitbudget"]) > 0
            ? "verstehen-fortsetzung"
            : `${String(ergebnis.reason || "unbekannt")}${ergebnis.reason === "artikel-verarbeitung-offen" && resultatGrund
              ? `: ${resultatGrund}${zuordnungsgrund ? ` (${zuordnungsgrund})` : ""}` : ""}`;
    const jetztUeberspringen = typeof deps.now === "function" ? deps.now() : Date.now();
    const entstandenUeberspringen = entstehungszeitMs(auftrag);
    // Ein exakt gebundener expliziter Leserest kann auch bei unveraenderter
    // Archivfassung noch ungelesene Abschnitte enthalten. Nur bestaetigter
    // Saved-/Replay-Fortschritt oben darf diese endliche Arbeit fortsetzen.
    const belegterArchivFortschritt = lektuereGebunden && fortschrittPayload && offeneAbschnitte();
    if (!belegterArchivFortschritt && entstandenUeberspringen) {
      const fristAusgang = verstehensFristAusgang({ dokumente, prioritaet: auftrag.priority,
        alterMs: jetztUeberspringen - entstandenUeberspringen, jetztMs: jetztUeberspringen, env });
      // Abgelaufen heisst: der Artikel liegt bestaetigt ausserhalb seines Relevanzfensters.
      // Statt der unehrlichen Meldung "Budget nicht verfuegbar" endet er in der bestehenden
      // ehrlichen Klasse `nicht-mehr-relevant` (kein neuer Status, keine Migration) — und
      // wird damit auch von der Betriebsanzeige nicht mehr als Fehler gezaehlt.
      if (fristAusgang === "nicht-mehr-relevant")
        throw new Error(`nicht-mehr-relevant: verstehen-uebersprungen (${grund}) ausserhalb-relevanzfensters`);
      if (fristAusgang === "dauerhaft")
        throw new Error(`verstehen-uebersprungen-dauerhaft: ${grund} seit `
          + `${Math.round((jetztUeberspringen - entstandenUeberspringen) / 3600000)} h`);
    }
    const resultate = ergebnis.results;
    const tagesbudgetErschoepft = kern && grund === "budget-nicht-verfuegbar" && Array.isArray(resultate)
      && resultate.length > 0 && resultate.length === Number(ergebnis.processed)
      && resultate.every(r => r.status === "skipped-budget" && r.reason === "daily-llm-budget-reached");
    return {
      ok: false,
      zurueckgestellt: true,
      // Eine Sperrkollision loest sich in Sekunden — kurze Wartezeit reicht. Ein
      // abgeschalteter Pfad (`ai-disabled`, `v3-store-disabled`) loest sich nicht von
      // selbst — lange Wartezeit, sonst entsteht genau der Leerlauf, den die Budget-
      // messung belegt hat (38 549 abgelehnte Reservierungen an einem simulierten Tag).
      langeWarten: /disabled/.test(grund) || Number(ergebnis.counts?.["skipped-budget"]) > 0
        || Boolean(inhalte && !fortschrittPayload
        && !kurzeInhaltsFortsetzung() && !Number(ergebnis.deferred)
        && !Number(ergebnis.counts?.["skipped-zeitbudget"]) && !Number(ergebnis.artikelkontextZeitVertagt)),
      grund: `verstehen-uebersprungen: ${grund}`,
      ...(tagesbudgetErschoepft ? { wiederFaelligMs: new Date(jetztUeberspringen).setUTCHours(24, 0, 0, 0) } : {}),
      dokumenteGefunden: dokumente.length,
      ...(fortschrittPayload ? { fortschrittPayload } : {})
    };
  }

  return {
    ok: true,
    verstanden: (ergebnis && ergebnis.processed) || 0,
    zurueckgestellt: (ergebnis && ergebnis.deferred) || 0,
    dokumenteGefunden: dokumente.length,
    budgetWiederverwendet: Boolean(reservierung && reservierung.wiederverwendet),
    ...(fortschrittPayload ? { fortschrittPayload } : {})
  };

  // Verstehens-Slot IMMER freigeben; bei Absturz uebernimmt die Slot-TTL.
  } finally {
    if (verstehenSlot && deps.klassen && typeof deps.klassen.gebeFrei === "function") {
      await Promise.resolve(deps.klassen.gebeFrei(verstehenSlot)).catch(() => {});
    }
  }
}

// Sind die Vorbedingungen dieses Auftrags im SELBEN Aktualitaetsfenster fertig?
//
// WARUM UEBERHAUPT: der skalierbare Pfad trennt Planung und Verarbeitung, damit ist die
// Reihenfolge Abruf -> Verstehen -> Projektion -> Briefing nicht mehr durch den Programm-
// ablauf gesichert. Die Phasenfenster der Faelligkeit sind eine gute Naeherung, aber eine
// Annahme ueber die Laufzeit. Hier wird daraus eine Pruefung.
//
// WAS SIE NICHT TUT: sie wartet nicht auf Auftraege, die ENDGUELTIG gescheitert sind. Ein
// Briefing darf nicht ewig auf einen Abruf warten, den Google nie beantwortet — es entsteht
// dann eben mit weniger Belegen oder als ehrlicher Leerzustand. Genau diese Unterscheidung
// liefert `helmut_jobs_offen` mit (`offen` gegen `fehlgeschlagen`).
//
// Ohne verfuegbare Zaehlung (Migration fehlt, Attrappe ohne diese Faehigkeit) gilt der
// bisherige Zustand: die Faelligkeit entscheidet. Das ist der Rueckfall, nicht der Normalfall.
const VORBEDINGUNGEN = {
  mandate_projection: ["source_fetch", "document_understanding"],
  briefing_materialization: ["source_fetch", "document_understanding", "mandate_projection"],
  // FUENFTER AUFTRAGSTYP (E1): das Narrativ wartet auf Abruf und Verstehen — NICHT auf die
  // Projektion desselben Fensters. Das ist kein Zufall, sondern der bestehende Produktvertrag:
  // der frühere Termin für das Lage-Briefing (vor dem Hostingwechsel) las
  // die GESPEICHERTEN Matches des Vortags (`storage.listMatchingResults`); die Projektion des
  // eigenen Fensters wird erst ab 50 % des Tages faellig und wuerde die Morgenlage bis in den
  // Nachmittag verschieben. Gleiche Eingangsbasis wie der Altpfad, erzwungen statt gehofft.
  tenant_narrative: ["source_fetch", "document_understanding"]
};
const VORBEDINGUNG_WARTE_MS = Math.max(10000, Number(process.env.HELMUT_VORBEDINGUNG_WARTE_MS) || 120000);
// OBERGRENZE DES WARTENS. Ohne sie wartet ein Briefing UNBEGRENZT.
//
// BELEGTER FEHLER (2026-08-08, von scripts/skalierung-simulation-test.js gefunden):
// bei einem vollstaendigen Google-Ausfall und bei erschoepftem KI-Budget blieben die
// Abruf- und Verstehensauftraege dauerhaft offen. Die Briefingauftraege wurden daraufhin
// in JEDER Runde erneut zurueckgestellt — und die Mandate bekamen am Ende **gar kein
// Briefing**, nicht einmal einen leeren. Gemessen: 0 von 200 Briefings.
//
// Das ist schlimmer als ein Leerzustand: ein leeres Briefing sagt "heute nichts Belastbares",
// gar kein Briefing sagt nichts. Genau das verbietet die Ehrlichkeitsregel (CLAUDE.md §4.4).
//
// Deshalb: nach `VORBEDINGUNG_MAX_WARTE_MS` ab Faelligkeit wird NICHT mehr gewartet. Der
// Auftrag laeuft mit dem, was da ist, und meldet ausdruecklich, dass er ohne vollstaendige
// Vorbedingung gelaufen ist. Zeitbasiert und damit ohne zusaetzlichen Zustand — ein Zaehler
// im Auftrag waere bei jedem Neustart wieder bei null.
// Wartezeit bei erschoepftem Tagesbudget. Standard: eine Stunde. Kuerzer waere Leerlauf,
// laenger wuerde freiwerdendes Budget (Tageswechsel, zurueckgegebene Reservierung) zu
// lange ungenutzt lassen.
const BESTANDSLESEGRUENDE = new Set(["kurzmeldung-lesefehler", "amtliche-direktfassung-bestand-nicht-bestaetigt", "artikel-bestandszuordnung-konflikt", "artikel-bestandszuordnung-nicht-pruefbar",
  "bundestagsseite-lesefehler", "bundestags-sitzungskonflikt", "destatis-serienkonflikt", "dip-vorgangsbezug-konflikt",
  "eurlex-rechtsaktkonflikt", "kleine-anfrage-konflikt", "g-ba-verfahrenskonflikt", "exakt-lesefehler", "kandidaten-lesefehler"]);
const VORGANGSBINDUNGSGRUENDE = new Set(["vorgang-voll", "bestand-ohne-kern", "bestand-mehrere-ereignisse",
  "cluster-ohne-kern", "vorgang-zu-alt", "jahreskonflikt", "bestand-nur-generisch", "kein-spezifischer-kerntreffer",
  "kernueberdeckung-zu-schwach", "titelbeleg-fehlt", "einzelvorgang-zu-wenig-familien",
  "einzelvorgang-evidenz-generisch", "datumskonflikt", "kern-ohne-ereignisbeleg", "schwacher-kern-ohne-ereignisbeleg"]);
// Weist die Datenbank einen Analysestart ab, steht der Grund nur im Rohtext der RPC-Antwort.
// Bis 22.12.2026 fiel er hier weg: 406 gleiche Abweisungen an einem Tag trugen alle nur
// `artikel-verarbeitung-offen`. Weitergegeben wird ausschliesslich der feste Code.
function abweisungsgrund(reason) {
  const text = String(reason || "");
  const code = /\bko-quellenfassung-[a-z]+(?:-[a-z]+)*\b/.exec(text);
  if (code) return code[0].slice(0, 80);
  return /^(?:modellstart-abgelehnt:)?vertrag-nicht-pruefbar:/.test(text) ? "vertrag-nicht-pruefbar" : text;
}
const BUDGET_WARTE_MS = Math.max(60000, Number(process.env.HELMUT_BUDGET_WARTE_MS) || 3600 * 1000);

// WARTEZEIT NACH OFFENEM ARTIKEL-ABSCHLUSS (Befund 08.12.2026).
//
// Ein Pflicht-Feed wird vertagt, solange eine als Dublette belegte, kanonische
// Artikelversion noch analysiert wird (`artikelabschluss-noch-offen`). Frueher
// galt dabei die volle Budgetwartezeit (Default 1 h). Damit schob jeder Versuch
// den Feed genau eine Stunde weiter — bis er hinter dem Redaktionsschluss lag
// und im Morgenfenster gar kein Quittungsbeleg mehr entstand (belegt: vier
// `bt-fach-*-rss` standen am 08.12. um 11:00 UTC bei `due_at` 12:00 UTC).
//
// Derselbe Zeitbezug gilt fuer den offenen Artikelkontext
// (`artikelkontext-offen: …`): der Bundestagsabruf wurde am 08.12. ab 00:01 UTC
// im Stundentakt zurueckgestellt und schloss erst 08:45 UTC ab — nach seinem
// Morgenfenster (06:30 UTC). Beide Gruende bezeichnen dieselbe Sache: der
// Artikel ist noch nicht belegbar fertig und wird kurz vor dem Schluss erneut
// versucht.
//
// Solange die Quellenfrist (`payload.faelligkeit.frist`, z. B. 05:45 UTC) noch
// aussteht, wird die Wartezeit deshalb auf die halbe Restzeit begrenzt (nie
// unter die kurze Vorbedingungswarte, nie ueber die Budgetwarte). So finden vor
// dem Schluss mehrere echte Versuche statt. Nach der Frist bleibt das bisherige
// Verhalten unveraendert (dann hilft kurzes Wiederholen nicht mehr).
function quellenAbschlussWarteMs(typ, grund, fristIso, jetztMs) {
  if (typ !== "source_fetch" || !/^(?:artikelabschluss-noch-offen|artikelkontext-offen)(?:: |$)/.test(String(grund || ""))) return null;
  const fristMs = Date.parse(fristIso);
  if (!Number.isFinite(fristMs) || fristMs <= jetztMs) return null;
  return Math.min(BUDGET_WARTE_MS,
    Math.max(VORBEDINGUNG_WARTE_MS, Math.floor((fristMs - jetztMs) / 2)));
}

// OBERGRENZE des Budgetwartens (Befund O4). Standard 48 h — bewusst laenger als ein
// Tageswechsel, damit ein einzelner ausgeschoepfter Tag NICHT dazu fuehrt, dass Dokumente
// ungelesen aufgegeben werden. Erst wenn ZWEI volle Tagesbudgets nichts frei gemacht haben,
// ist das kein Warten mehr, sondern ein Zustand — und der gehoert benannt.
const BUDGET_MAX_WARTE_MS = Math.max(
  3600 * 1000, Number(process.env.HELMUT_BUDGET_MAX_WARTE_MS) || 48 * 3600 * 1000
);

// FRISTEN JE ARTIKEL (Befund 30.11.2026). Vorher galt fuer das Aufgeben eines Verstehens-
// auftrags ueberall die feste Warteobergrenze (48 h). Ein Medienartikel ist aber 72 Stunden
// relevant: nach 48 h warf der Handler `verstehen-uebersprungen-dauerhaft` (bzw.
// `budget-dauerhaft-erschoepft`) fuer Arbeit, die noch voll ins Fenster passte — gemessen am
// 30.11.2026 bei 92 Auftraegen. Deshalb gibt es jetzt ZWEI Schwellen, beide aus der
// Dokumentklasse (Medien 72 h, amtlich 14 Tage):
//   * `fensterMs`  — ab hier ist der Artikel bestaetigt ausserhalb seines Relevanzfensters.
//                    Ist das belegt, endet der Auftrag in der bestehenden ehrlichen Klasse
//                    `nicht-mehr-relevant` (kein neuer Status, keine Migration).
//   * `aufgabeMs`  — `fensterMs` plus die bestehende Warteobergrenze. Erst hier endet ein
//                    Auftrag, dessen Fenster NICHT belegt abgelaufen ist, als `dauerhaft`.
// Damit gilt: innerhalb des Fensters wird nie aufgegeben, danach nie ohne Beleg "dauerhaft",
// und ohne Beleg gibt es weiterhin eine feste Obergrenze (keine Endlosschleife). Die kurze
// und lange Zurueckstellung selbst bleibt unveraendert; ohne `created_at` wird nie
// abgebrochen (fail closed Richtung Warten). Die Projektion betrifft eine Mandatslage, nicht
// den einzelnen Artikel, und behaelt die unveraenderte Budgetfrist.
function artikelFristen(dokumente, prioritaet) {
  const R = require("./artikel-tagesrelevanz");
  const liste = Array.isArray(dokumente) && dokumente.length ? dokumente : [null];
  // Mehrere Dokumente: die LAENGSTE Frist gewinnt — fail closed, nichts wird zu frueh aufgegeben.
  const fensterMs = liste.reduce((max, d) => Math.max(max, fensterTageFailClosed(d, prioritaet, R)), 0) * 86400000;
  return { fensterMs, aufgabeMs: fensterMs + BUDGET_MAX_WARTE_MS };
}

// FAIL CLOSED (Auftrag 30.11.2026): `fensterTageFuerDokument` liefert fuer eine unbekannte
// Quelle die kurze Tagesnachrichtenfrist. Fuer das AUFGEBEN heisst unklare Klasse aber
// ausdruecklich LAENGER, nicht kuerzer — dieselbe Ableitung wie beim Aufraeumen: Medienfrist
// nur fuer eine POSITIV bekannte Quelle, sonst gilt das amtliche Fenster.
function fensterTageFailClosed(dokument, prioritaet, R) {
  const tage = R.fensterTageFuerDokument(dokument, prioritaet);
  if (tage === R.TAGE_AMTLICH) return tage;
  const id = dokument?.source_id ?? dokument?.sourceId ?? null;
  try {
    return require("./quellen-medienfrist").istBekannt(id) ? tage : R.TAGE_AMTLICH;
  } catch { return R.TAGE_AMTLICH; }
}

// Was folgt aus dem Alter dieses Auftrags? `null` heisst warten (unveraenderte Wartelogik).
function verstehensFristAusgang({ dokumente, prioritaet, alterMs, jetztMs, env }) {
  if (!Number.isFinite(alterMs) || alterMs < 0) return null;
  const { fensterMs, aufgabeMs } = artikelFristen(dokumente, prioritaet);
  if (alterMs <= fensterMs) return null;                       // noch im Relevanzfenster
  if (relevanzAbschluss(dokumente, { jetztMs, env, prioritaet }))
    return "nicht-mehr-relevant";                             // Fenster belegt abgelaufen
  return alterMs > aufgabeMs ? "dauerhaft" : null;             // ohne Beleg: feste Obergrenze
}

const VORBEDINGUNG_MAX_WARTE_MS = Math.max(
  60000, Number(process.env.HELMUT_VORBEDINGUNG_MAX_WARTE_MS) || 6 * 3600 * 1000
);

// Welche Aktualitaetsfenster gehoeren zu DIESEM Auftrag?
//
// BELEGTER FEHLER (Abschlussreview 2026-08-08, Befund O3 — hier behoben): die Pruefung fragte
// mit dem EINEN Fenster des Auftrags. Ein Projektions-/Briefingauftrag traegt aber das
// 24-h-Mandatsfenster (`2026-08-08T00Z`), waehrend die geteilten Abrufe in 8-h-Fenstern liegen
// (`…T00Z`, `…T08Z`, `…T16Z`) und die Verstehensauftraege das Fenster ihres Abrufs erben.
// Zwei Drittel der Vorbedingungen waren damit unsichtbar, und ein Briefing hielt sich fuer
// vorbedingungsfrei, obwohl seine Abrufe noch liefen.
//
// Zurueckgegeben werden alle Fenster der konfigurierten Breiten, die VOLLSTAENDIG im Fenster
// des Auftrags liegen. „Vollstaendig enthalten" ist die richtige Grenze:
//   * die drei 8-h-Abruffenster eines Tages liegen im 24-h-Mandatsfenster  -> zaehlen mit,
//   * das 7-Tage-Archivfenster ist GROESSER als der Tag                     -> zaehlt NICHT.
// Genau so soll es sein: ein Briefing darf nicht auf eine Hintergrundsuche mit Wochenkadenz
// warten (die Archivsuche traegt deshalb auch Prioritaet 300).
function enthalteneFenster(fenster, env = process.env, { mitArchiv = true } = {}) {
  const startMs = Date.parse(String(fenster || "").replace(/Z$/, ":00:00.000Z"));
  if (!Number.isFinite(startMs)) return [];
  const konfig = require("./source-demand").fensterKonfig(env);
  // Die Breite DES AUFTRAGS ist nicht im Fensterschluessel kodiert. Sie ergibt sich daraus,
  // welche konfigurierte Breite diesen Startzeitpunkt erzeugen wuerde — die groesste, die
  // passt, ist die des Auftrags. Konservativ: im Zweifel die kleinste (dann fragt der Auftrag
  // nur nach sich selbst und verhaelt sich wie vorher).
  const breiten = [...new Set([
    konfig.geteiltStundenFenster, konfig.personStundenFenster,
    mitArchiv ? konfig.archivStundenFenster : null, konfig.mandatMaxAlterStunden
  ])].filter((h) => Number.isFinite(h) && h > 0).sort((a, b) => a - b);
  const eigeneBreite = breiten.filter((h) => startMs % (h * 3600 * 1000) === 0).pop() || breiten[0];
  const endeMs = startMs + eigeneBreite * 3600 * 1000;

  const raus = new Set();
  for (const h of breiten) {
    if (h > eigeneBreite) continue;                 // groessere Fenster ragen hinaus
    const breiteMs = h * 3600 * 1000;
    for (let t = startMs; t < endeMs; t += breiteMs) {
      raus.add(new Date(t).toISOString().slice(0, 13) + "Z");
    }
  }
  return [...raus].sort();
}

// WELCHES MANDAT FRAGT? (Befund Z22)
//
// Die Vorbedingungszaehlung war bis 2026-08-26 mandatsblind: sie zaehlte JEDEN offenen
// Auftrag im Fenster, auch den eines fremden Mandats. Ein einziges Mandat mit einem
// dauerhaft nicht antwortenden persoenlichen Abrufweg hielt damit die Projektion und das
// Briefing ALLER anderen Mandate zurueck (Belegdatei z3-realistiknachweis-2026-08-26.md
// §7/§10.5: langsamster Slot +93 % bei 5 Mandaten).
//
// Massgeblich ist die SPALTE `tenant_id` der Warteschlange, nicht `payload.mandatsId`: nach
// ihr filtert die Zaehlung, und nur sie ist fuer jeden Auftragstyp gesetzt. Die Nutzlast
// wird NICHT als Ersatz herangezogen — zwei Wahrheiten waeren hier eine Einladung zum
// Auseinanderlaufen (der Realistiklauf prueft ihre Gleichheit eigens, Kriterium Z9).
//
// FAIL CLOSED: ist die Kennung leer, kein String oder unbrauchbar, wird KEIN Filter
// uebergeben. Dann zaehlt die Datenbank wie bisher global — der Auftrag wartet also auf
// MEHR, nie auf weniger. Ein stiller Sicherheitsverlust durch eine fehlende Kennung ist
// damit ausgeschlossen.
function mandatsKennungVon(auftrag) {
  const roh = auftrag && (auftrag.tenantId ?? auftrag.tenant_id);
  return typeof roh === "string" && roh.trim() !== "" ? roh.trim() : null;
}

async function vorbedingungOffen(auftrag, deps, vorgaengerTypen = null) {
  const nichtPruefbar = () => vorgaengerTypen ? { verfuegbar: false, offen: null } : null;
  if (typeof deps.offeneVorbedingungen !== "function") return nichtPruefbar();
  const typen = vorgaengerTypen || VORBEDINGUNGEN[auftrag.jobType || auftrag.job_type] || null;
  const fenster = auftrag.freshnessWindow || auftrag.freshness_window || null;
  if (!typen || !fenster) return nichtPruefbar();

  // Wartefrist abgelaufen? Dann NICHT mehr fragen — der Auftrag laeuft.
  //
  // BEZUGSPUNKT IST DIE ENTSTEHUNG, NICHT DIE FAELLIGKEIT. Belegter Fehler (2026-08-08,
  // von scripts/skalierung-simulation-test.js gefunden): die erste Fassung verglich gegen
  // `due_at`. Genau die verschiebt das Zurueckstellen aber bei JEDEM Mal nach vorn
  // (`helmut_defer_job` setzt `due_at = now() + delay`). Die Frist konnte damit NIE ablaufen —
  // ein Briefing wartete unendlich, und bei erschoepftem Budget entstanden am Ende
  // **0 von 200 Briefings**. `created_at` steht fest und wandert nie.
  const jetzt = typeof deps.now === "function" ? deps.now() : Date.now();
  const entstanden = Date.parse(auftrag.createdAt || auftrag.created_at || "") || null;
  const faellig = Date.parse(auftrag.dueAt || auftrag.due_at || "") || null;
  const bezug = entstanden || faellig;
  if (!vorgaengerTypen && bezug && jetzt - bezug > VORBEDINGUNG_MAX_WARTE_MS) return null;

  // Ganztägige Ausgaben hängen von den Mandatsaufträgen ihres eigenen
  // Berliner Plans ab. Das Auftragsfenster bindet diesen Plandag direkt.
  const fensterListe = auftrag.payload?.tagesbetrieb === true && vorgaengerTypen
    ? [fenster] : enthalteneFenster(fenster, deps.env || process.env);
  const stand = await deps.offeneVorbedingungen({
    fenster: fensterListe.length ? fensterListe : [fenster], typen,
    mandat: mandatsKennungVon(auftrag)
  });
  const dauerhaftOffen = vorgaengerTypen && bezug && jetzt - bezug > BUDGET_MAX_WARTE_MS;
  if (!stand || stand.verfuegbar === false) {
    if (dauerhaftOffen) throw Error("mandatsvorbedingung-dauerhaft-nicht-pruefbar");
    return nichtPruefbar();
  }
  if (vorgaengerTypen && (stand.verfuegbar !== true || !Number.isSafeInteger(stand.offen) || stand.offen < 0)) {
    if (dauerhaftOffen) throw Error("mandatsvorbedingung-dauerhaft-nicht-pruefbar");
    return nichtPruefbar();
  }
  if (dauerhaftOffen && Number(stand.offen) > 0) throw Error("mandatsvorbedingung-dauerhaft-offen");
  return Number(stand.offen) > 0 ? { ...stand, fenster: fensterListe } : null;
}

async function handleMandateProjection(auftrag, deps) {
  const mandatsId = auftrag && auftrag.payload && auftrag.payload.mandatsId;
  if (!mandatsId) throw new Error("payload-ungueltig: mandatsId fehlt");
  if (skalierbarerPfadAktiv(deps.env || process.env) && mandatsKennungVon(auftrag) !== mandatsId)
    throw Error("payload-ungueltig: mandatsbindung-abweichend");
  const offen = skalierbarerPfadAktiv(deps.env || process.env) ? null : await vorbedingungOffen(auftrag, deps);
  if (offen) {
    return {
      ok: false, zurueckgestellt: true,
      grund: `vorbedingung-offen: ${offen.offen} Auftrag(e) im Fenster (${offen.wartend} wartend, ${offen.laufend} laufend)`
    };
  }
  const nachlauf = auftrag.payload.profilnachlauf && require("./quellen-profilnachlauf");
  const profil = nachlauf ? await nachlauf.ladeProfil(mandatsId, deps) : await deps.getActiveProfile(mandatsId);
  if (nachlauf) {
    const blockiert = await nachlauf.pruefeAuftrag(auftrag, deps, profil);
    if (blockiert) return blockiert;
  }
  if (!profil) throw new Error("profil-nicht-gefunden");
  // Beides KI-frei (V3-Vertrag §13.3/§13.4) — belegt in docs/betrieb/llm-pfad-karte.md 14/15.
  const matching = await deps.matching({ profile: profil, pipelineRunId: auftrag.id, ausloeser: "warteschlange" });
  const decisions = await deps.decisions({ profile: profil });

  // GLEICHE LEHRE WIE BEIM VERSTEHEN (Abschlussreview 2026-08-08, Fix bis 2026-08-11 nur
  // auf dem nie gemergten Branch): `runMatchingShadow` und `runDecisionShadow` liefern
  // `{ skipped: true, reason }` — u. a. bei `matching-locked`, also einer VORUEBERGEHENDEN
  // Sperrkollision. Ein solcher Lauf wurde als erfolgreiche Projektion verbucht; weil der
  // Idempotenzschluessel der Projektion das Aktualitaetsfenster TRAEGT, haette das Mandat
  // seine Projektion fuer das GANZE Fenster (Standard 24 h) verloren — als Erfolg gemeldet.
  //
  // DREI FAELLE, ehrlich getrennt:
  //   * `no-vorgaenge` ist ein EHRLICHER LEERZUSTAND, kein Hindernis: es gibt in diesem
  //     Fenster nichts zu projizieren. Erledigt mit 0 — kein Zurueckstellen, sonst
  //     pendelte ein gesundes leeres Mandat bis zur Wartefrist-Obergrenze.
  //   * `decision-error` verpackt einen ECHTEN Fehler als Ueberspringen
  //     (decisions.js faengt ihn ab). Er wird als Fehler GEWORFEN: er verbraucht einen
  //     Versuch, bekommt Backoff und endet nach `max_attempts` SICHTBAR als
  //     `fehlgeschlagen` — Zurueckstellen wuerde ihn unbegrenzt verstecken.
  //   * alles andere (Sperren, abgeschaltete Pfade) wird zurueckgestellt, mit derselben
  //     Obergrenze wie das Budgetwarten (O4): danach endgueltig und sichtbar.
  if (decisions && decisions.skipped === true && decisions.reason === "decision-error") {
    throw new Error(`projektion-entscheidungen-fehler: ${decisions.error || "unbekannt"}`);
  }
  const uebersprungen = [
    matching && matching.skipped === true ? `matching:${matching.reason || "unbekannt"}` : null,
    decisions && decisions.skipped === true && decisions.reason !== "no-vorgaenge"
      ? `entscheidungen:${decisions.reason || "unbekannt"}` : null
  ].filter(Boolean);
  if (uebersprungen.length) {
    const jetztUeberspringen = typeof deps.now === "function" ? deps.now() : Date.now();
    const entstandenUeberspringen = Date.parse(auftrag.createdAt || auftrag.created_at || "") || null;
    if (entstandenUeberspringen && jetztUeberspringen - entstandenUeberspringen > BUDGET_MAX_WARTE_MS) {
      throw new Error(`projektion-uebersprungen-dauerhaft: ${uebersprungen.join(", ")}`);
    }
    return {
      ok: false,
      zurueckgestellt: true,
      langeWarten: uebersprungen.every((g) => /disabled/.test(g)),
      grund: `projektion-uebersprungen: ${uebersprungen.join(", ")}`
    };
  }

  return {
    ok: true,
    matched: (matching && (matching.matched ?? matching.count)) || 0,
    entscheidungen: (decisions && (decisions.saved ?? decisions.count)) || 0
  };
}

async function handleBriefingMaterialization(auftrag, deps) {
  const mandatsId = auftrag && auftrag.payload && auftrag.payload.mandatsId;
  if (!mandatsId) throw new Error("payload-ungueltig: mandatsId fehlt");
  if (skalierbarerPfadAktiv(deps.env || process.env) && mandatsKennungVon(auftrag) !== mandatsId)
    throw Error("payload-ungueltig: mandatsbindung-abweichend");
  const modern = skalierbarerPfadAktiv(deps.env || process.env);
  const jetzt = typeof deps.now === "function" ? deps.now : Date.now;
  const ganztags = auftrag.payload.tagesbetrieb === true;
  const faellig = Date.parse(auftrag.firstDueAt);
  const tagesbetrieb = ganztags || Number.isFinite(faellig) ? require("./quellen-tagesbetrieb") : null;
  const auftragsSchnitt = tagesbetrieb?.zeiten(faellig)?.redaktionsschluss;
  const quellenBis = ganztags ? auftragsSchnitt : null;
  const veraltet = { ok: true, uebersprungen: true, grund: "briefing-tagesauftrag-veraltet" };
  if (tagesbetrieb) {
    const heute = tagesbetrieb.zeiten(jetzt())?.redaktionsschluss;
    if (!Number.isFinite(auftragsSchnitt) || !Number.isFinite(heute) || auftragsSchnitt > heute)
      throw Error("payload-ungueltig: briefing-tagesauftrag-tag");
    if (auftragsSchnitt < heute) return veraltet;
  }
  const nachlauf = auftrag.payload.profilnachlauf && require("./quellen-profilnachlauf");
  const offen = nachlauf ? null : await vorbedingungOffen(auftrag, deps, modern
    ? ["mandate_projection", ...(narrativUeberWarteschlange(deps.env || process.env) ? ["tenant_narrative"] : [])] : null);
  if (offen) {
    return {
      ok: false, zurueckgestellt: true,
      grund: offen.verfuegbar === false ? "mandatsvorbedingung-nicht-pruefbar"
        : `vorbedingung-offen: ${offen.offen} Auftrag(e) im Fenster (${offen.wartend} wartend, ${offen.laufend} laufend)`
    };
  }
  const profil = nachlauf ? await nachlauf.ladeProfil(mandatsId, deps) : await deps.getActiveProfile(mandatsId);
  if (nachlauf) {
    const blockiert = await nachlauf.pruefeAuftrag(auftrag, deps, profil);
    if (blockiert) return blockiert;
    if (!ganztags) throw Error("profilnachlauf-tagesbetrieb-fehlt");
    if (!await nachlauf.projektionErledigt(auftrag, deps))
      return { zurueckgestellt: true, grund: "profilnachlauf-projektion-offen" };
  }
  if (!profil) throw new Error("profil-nicht-gefunden");
  // `buildV3Briefing` ist eine reine Lese-Transformation, 0 KI (llm-pfad-karte.md Zeile 15).
  // Ein Leerzustand ist ein EHRLICHES Ergebnis, kein Fehler: `available:false` heisst
  // "keine belastbare Lage", nicht "Auftrag gescheitert" (CLAUDE.md §4.3).
  const versorgung = nachlauf ? nachlauf.VERSORGUNG : await require("./quellen-versorgungsstand").lese({ mandat: mandatsKennungVon(auftrag),
    jetztMs: jetzt(), profil,
    fenster: auftrag.freshnessWindow || auftrag.freshness_window,
    quellenBis, env: deps.env || process.env, deps });
  const briefing = await deps.buildV3Briefing(profil, mandatsId,
    versorgung || quellenBis ? { ...(versorgung ? { versorgung } : {}), ...(quellenBis ? { quellenBis } : {}) } : undefined);
  const lageAnsicht = skalierbarerPfadAktiv(deps.env || process.env)
    ? await deps.lageNarrativ(profil, { politicianId: mandatsId, cacheOnly: true,
      ...(versorgung ? { versorgung } : {}), ...(quellenBis ? { quellenBis } : {}) }) : null;
  if (nachlauf) {
    const stand = await nachlauf.ladeProfil(mandatsId, deps);
    const blockiert = await nachlauf.pruefeAuftrag(auftrag, deps, stand);
    if (blockiert) return blockiert;
  }
  const speicherZeit = tagesbetrieb ? jetzt() : null;
  if (tagesbetrieb && tagesbetrieb.zeiten(speicherZeit)?.redaktionsschluss !== auftragsSchnitt) return veraltet;
  const materialisiere = deps.materialisiereBriefing || require("./briefing-speicher").materialisiere;
  const gespeichert = await materialisiere({ profile: profil, userId: mandatsId, briefing,
    ...(modern ? { lageAnsicht } : {}), ...(tagesbetrieb ? { now: new Date(speicherZeit) } : {}),
    ...(nachlauf ? { profilnachlauf: auftrag.payload.profilnachlauf } : ganztags ? { nurAnlegen: true } : {}) });
  if (gespeichert?.ok !== true || gespeichert.gespeichert !== true)
    throw new Error("briefing-speicherung-nicht-bestaetigt");
  if (ganztags && gespeichert.bereitsVorhanden)
    return { ok: true, gespeichert: true, uebersprungen: true, grund: "briefing-bereits-gespeichert", briefingId: gespeichert.id };
  return {
    ok: true,
    gespeichert: true,
    briefingId: gespeichert.id,
    qualitaetBestanden: gespeichert.qualitaetBestanden === true,
    verfuegbar: Boolean(briefing && briefing.available),
    grund: (briefing && briefing.reason) || null,
    positionen: (briefing && Array.isArray(briefing.items) ? briefing.items.length : 0)
  };
}

// ── FUENFTER AUFTRAGSTYP: `tenant_narrative` (E1, 2026-08-09) ─────────────────────────────────
//
// Der EINZIGE mandatsbezogene KI-Verbraucher der Warteschlange. Der Handler baut KEINE eigene
// Fachlogik: er ruft die unveraenderte Produktionsfunktion `lage.buildLageBriefing` auf —
// dieselbe, die der Cron `lage-briefing` je Profil aufruft. Damit bleiben Inhalt, Prompt,
// Modell, Budget-Gates, Sperre, Tagescache und Veroeffentlichungsweg IDENTISCH (Auftrag §3).
//
// WAS DIE BESTANDSFUNKTION BEREITS GARANTIERT (und hier deshalb nicht dupliziert wird):
//   * ATOMARE VEROEFFENTLICHUNG: sichtbar wird das Narrativ ausschliesslich ueber den
//     idempotenten Tagescache (`bf-<mandat>-lage-<Berlin-Tag>`); jeder Fehler davor laesst
//     den sichtbaren Stand unveraendert (`available:false` liefert nur einen Grund).
//   * SCHUTZ VOR VERALTETEN ERGEBNISSEN: der Cache traegt den Fingerabdruck der Eingangsdaten
//     (`koSetHash`); neue Eingangsdaten machen ihn ungueltig, ein unveraenderter Datenstand
//     erzeugt KEINEN zweiten Modellaufruf.
//   * NUR EIN GENERATOR: `acquirePipelineLock('lage-briefing-<mandat>')` — auch gegen den
//     Altpfad und gegen den App-Start-Nachzieher, falls beide gleichzeitig laufen.
//   * BUDGET: globaler Tagesdeckel + per-Mandat-EUR-Deckel aus dem Profil, fail closed.
//
// WAS DER HANDLER DAZUGIBT: Idempotenz je Mandat und Fenster (Auftragsschluessel),
// Vorbedingungspruefung, Wiederholungen mit Backoff, die faire Mandatsreservierung der
// Budgetschicht (`scopeMax` aus dem Tagesplan — der Verbraucher, der O1 bisher fehlte) und
// die erneute Pruefung deaktivierter Mandate unmittelbar VOR der Ausfuehrung.
async function handleTenantNarrative(auftrag, deps, kontext = {}) {
  // FLAGGRENZE IM HANDLER, nicht nur im Planer. Nach einem Rueckbau (Flag wieder aus)
  // koennen Auftraege aus dem laufenden Fenster uebrig sein. Sie werden hier OHNE
  // Modellaufruf als uebersprungen abgeschlossen — der Altpfad (Cron-Direktschleife)
  // versorgt das Produkt dann wieder, und die Warteschlange altert nicht mit Arbeit,
  // die niemand mehr will. Kein stiller Doppelpfad in beide Richtungen.
  const env = deps.env || process.env;
  if (!narrativUeberWarteschlange(env)) {
    return { ok: true, uebersprungen: true, veroeffentlicht: false, grund: "narrativ-flag-aus" };
  }

  const mandatsId = auftrag && auftrag.payload && auftrag.payload.mandatsId;
  if (!mandatsId) throw new Error("payload-ungueltig: mandatsId fehlt");
  if (skalierbarerPfadAktiv(env) && mandatsKennungVon(auftrag) !== mandatsId)
    throw Error("payload-ungueltig: mandatsbindung-abweichend");
  const jetztMs = typeof deps.now === "function" ? deps.now() : Date.now();
  const ganztags = auftrag?.payload?.tagesbetrieb === true;
  // Nur die unveraenderliche erste Faelligkeit aus dem DB-Mapper (`first_due_at`)
  // traegt den Tagesbetrieb; `due_at` ist durch Rueckstellung veraenderlich.
  const faellig = Date.parse(auftrag?.firstDueAt);
  const fensterTag = /^(\d{4}-\d{2}-\d{2})T00Z$/.exec(auftrag?.freshnessWindow || auftrag?.freshness_window || "")?.[1] || null;
  const tagesbetrieb = require("./quellen-tagesbetrieb");
  const faelligTag = Number.isFinite(faellig) ? tagesbetrieb.betriebstag(faellig)?.tag : null;
  const tagesbetriebAuftrag = ganztags && Boolean(fensterTag) && faelligTag === fensterTag;
  if (ganztags && !tagesbetriebAuftrag) throw Error("payload-ungueltig: narrativ-tagesauftrag-tag");
  const auftragsSchnitt = tagesbetriebAuftrag ? tagesbetrieb.zeiten(faellig)?.redaktionsschluss : null;
  const jetztSchnitt = tagesbetriebAuftrag ? tagesbetrieb.zeiten(jetztMs)?.redaktionsschluss : null;
  if (tagesbetriebAuftrag) {
    if (!Number.isFinite(auftragsSchnitt) || !Number.isFinite(jetztSchnitt) || auftragsSchnitt > jetztSchnitt)
      throw Error("payload-ungueltig: narrativ-tagesauftrag-tag");
    if (auftragsSchnitt < jetztSchnitt)
      return { ok: true, uebersprungen: true, veroeffentlicht: false, grund: "narrativ-tagesauftrag-veraltet" };
  }
  const quellenBis = tagesbetriebAuftrag ? auftragsSchnitt : null;

  const offen = await vorbedingungOffen(auftrag, deps, skalierbarerPfadAktiv(env) ? ["mandate_projection"] : null);
  if (offen) {
    return {
      ok: false, zurueckgestellt: true,
      grund: offen.verfuegbar === false ? "mandatsvorbedingung-nicht-pruefbar"
        : `vorbedingung-offen: ${offen.offen} Auftrag(e) im Fenster (${offen.wartend} wartend, ${offen.laufend} laufend)`
    };
  }

  const profil = await deps.getActiveProfile(mandatsId);
  if (!profil) throw new Error("profil-nicht-gefunden");
  // DEAKTIVIERTE MANDATE, unmittelbar vor der Ausfuehrung erneut geprueft (Auftrag §5.10):
  // zwischen Planung und Ausfuehrung koennen Stunden liegen, und ein KI-Aufruf fuer ein
  // inzwischen abgeschaltetes Mandat waere Geld fuer Arbeit, die niemand sehen darf.
  // Verbindlich ist das Praedikat des Projekts (dasselbe wie im Scheduler, Befund 12.12).
  const istDeaktiviert = typeof deps.istDeaktiviert === "function"
    ? deps.istDeaktiviert
    : (p) => require("./profile-validation").isDisabled(p);
  if (istDeaktiviert(profil)) {
    return { ok: true, uebersprungen: true, veroeffentlicht: false, grund: "profil-deaktiviert" };
  }

  const versorgung = await require("./quellen-versorgungsstand").lese({ mandat: mandatsKennungVon(auftrag),
    profil, jetztMs, fenster: auftrag.freshnessWindow || auftrag.freshness_window,
    ...(quellenBis !== null ? { quellenBis } : {}), env, deps });
  // FAIRE MANDATSRESERVIERUNG (O1 — hier bekommt `mandantenDeckel` seinen Verbraucher).
  // Nur mit aktiver Budgetschicht; ohne sie gelten unveraendert die Gates in der
  // Bestandsfunktion selbst (globaler Tagesdeckel + Profil-EUR-Deckel).
  const budget = deps.budget || null;
  let reservierung = null;
  const melde = async (ok, ungenutzt, note) => {
    if (budget && reservierung && typeof budget.melde === "function") {
      await budget.melde({
        reservierung, ok,
        ungenutzt: Boolean(ungenutzt) && !reservierung.wiederverwendet,
        note: note || null
      });
    }
  };
  if (budget && typeof budget.reserviere === "function") {
    reservierung = await budget.reserviere({
      art: "lageBriefing",
      // Gegenstand = Aktualitaetsfenster: ein bezahltes Narrativ je Mandat und Fenster.
      // Eine WIEDERHOLUNG desselben Auftrags zahlt nicht ein zweites Mal (Idempotenz der
      // Reservierung), ein neues Fenster ist eine neue Absicht.
      gegenstand: auftrag.freshnessWindow || auftrag.freshness_window || auftrag.id,
      mandatsId
    });
    if (reservierung && reservierung.erlaubt === false) {
      // OBERGRENZE DES BUDGETWARTENS — dieselbe O4-Disziplin wie beim Verstehen: nach
      // zwei vollen Tagesbudgets ohne freien Aufruf ist das kein Warten mehr, sondern
      // ein Zustand, und der wird endgueltig benannt (und von der Betriebsanzeige gesehen).
      const jetztMs = typeof deps.now === "function" ? deps.now() : Date.now();
      const entstanden = Date.parse(auftrag.createdAt || auftrag.created_at || "") || null;
      if (entstanden && jetztMs - entstanden > BUDGET_MAX_WARTE_MS) {
        throw new Error(`budget-dauerhaft-erschoepft: ${Math.round((jetztMs - entstanden) / 3600000)} h`
          + ` ohne freies KI-Budget (${reservierung.grund || "unbekannt"})`);
      }
      return {
        ok: false, zurueckgestellt: true, langeWarten: true,
        grund: `budget-nicht-verfuegbar: ${reservierung.grund || "unbekannt"}`
      };
    }
  }

  let ergebnis = null;
  try {
    ergebnis = await deps.lageNarrativ(profil, { politicianId: mandatsId,
      ...(Number.isFinite(kontext.auftragsDeadlineMs) ? { narrativFristMs: kontext.auftragsDeadlineMs } : {}),
      ...(quellenBis !== null ? { quellenBis } : {}),
      ...(versorgung ? { versorgung } : {}) });
  } catch (error) {
    await melde(false, false, "narrativ-fehler");
    throw error;
  }

  if (ergebnis && ergebnis.available === true) {
    const ausCache = Boolean(ergebnis.fromCache);
    // Kam das Ergebnis aus dem Tagescache, hat KEIN Modellaufruf stattgefunden — die
    // Reservierung wird ausdruecklich zurueckgegeben (nie bei einer wiederverwendeten,
    // dieselbe Budgetleckage-Lehre wie beim Verstehen).
    await melde(true, ausCache, ausCache ? "narrativ-cache" : null);
    return {
      ok: true,
      veroeffentlicht: true,
      ausCache,
      absaetze: Array.isArray(ergebnis.paragraphs) ? ergebnis.paragraphs.length : 0,
      vorgaenge: Array.isArray(ergebnis.vorgaenge) ? ergebnis.vorgaenge.length : 0,
      modell: ergebnis.model || null
    };
  }

  // KEIN veroeffentlichtes Narrativ. Die Bestandsfunktion liefert dafuer einen GRUND —
  // und der entscheidet ueber Zurueckstellen, Wiederholen oder endgueltiges Scheitern.
  const grund = String((ergebnis && ergebnis.reason) || "unbekannt");

  if (grund === "verarbeitung-ausgang-unklar") {
    await melde(false, false, "narrativ-ausgang-unklar");
    return { ok: false, zurueckgestellt: true, langeWarten: true,
      grund: "narrativ-ausgang-unklar" };
  }

  if (grund === "budget") {
    // Nach einem bestaetigten Entwurf kann erst die Pruefung am Gate scheitern.
    // Diese Arbeit ist bereits kostenwirksam; ihre Reservierung bleibt gebunden.
    await melde(false, ergebnis.kostenPhaseBestaetigt !== true, "narrativ-budget");
    const jetztMs = typeof deps.now === "function" ? deps.now() : Date.now();
    const entstanden = Date.parse(auftrag.createdAt || auftrag.created_at || "") || null;
    if (entstanden && jetztMs - entstanden > BUDGET_MAX_WARTE_MS) {
      throw new Error(`budget-dauerhaft-erschoepft: ${Math.round((jetztMs - entstanden) / 3600000)} h`
        + " ohne freies KI-Budget (inneres Gate)");
    }
    return { ok: false, zurueckgestellt: true, langeWarten: true, grund: "budget-nicht-verfuegbar: inneres Gate" };
  }

  if (grund === "generating") {
    // Ein anderer Generator haelt die Sperre (Altpfad-Restlauf, App-Start-Nachzieher).
    // Kein Fehler, kein Versuch verbraucht: kurz zurueckstellen und wiederkommen —
    // beim naechsten Anlauf liegt das Ergebnis im Cache und wird ohne Aufruf uebernommen.
    await melde(false, true, "narrativ-gesperrt");
    return { ok: false, zurueckgestellt: true, grund: "narrativ-wird-bereits-erzeugt" };
  }

  if (grund === "no-vorgaenge" || grund === "no-current-sources") {
    // EHRLICHER LEERZUSTAND, kein Fehlschlag (CLAUDE.md §4.3): es gibt heute keine
    // belastbare Lage fuer dieses Mandat. Kein Modellaufruf, kein erfundener Inhalt.
    await melde(false, true, "narrativ-leer");
    return { ok: true, veroeffentlicht: false, grund };
  }

  if (grund === "v3-disabled" || grund === "no-profile") {
    // Erledigt sich nicht durch Wiederholen — endgueltig, mit dem Wort, das
    // `istEndgueltig` dafuer kennt.
    await melde(false, true, `narrativ-${grund}`);
    throw new Error(`narrativ-nicht-moeglich: ${grund}`);
  }

  // `ai-unavailable`, `store-error` und alles Unbekannte: VORUEBERGEHEND. Bei
  // `ai-unavailable` KANN ein Modellaufruf stattgefunden und gescheitert sein — die
  // Reservierung wird deshalb NICHT zurueckgegeben (konservativ: lieber eine Reservierung
  // zu viel gezaehlt als ein bezahlter Aufruf zu wenig). `store-error` ist ein Lesefehler
  // VOR jedem Aufruf, gibt also zurueck.
  await melde(false, grund === "store-error", `narrativ-${grund}`);
  throw new Error(`narrativ-voruebergehend: ${grund}`);
}

const HANDLER = {
  source_fetch: handleSourceFetch,
  document_understanding: handleDocumentUnderstanding,
  mandate_projection: handleMandateProjection,
  briefing_materialization: handleBriefingMaterialization,
  tenant_narrative: handleTenantNarrative
};

// --- KI-Budget als Worker-Abhaengigkeit (OP-30, DEFAULT AUS) ---------------------------------
//
// ZWEITE FLAGGRENZE, bewusst getrennt von der ersten. `HELMUT_SCALABLE_PIPELINE` entscheidet,
// OB der Warteschlangenpfad laeuft. `HELMUT_LLM_FAIRNESS` entscheidet, ob dabei die neue
// ergebnisbezogene Budgetschicht dazwischenliegt. Beide sind fail closed und beide sind aus.
//
// WARUM ZWEI FLAGGEN: die Budgetschicht kann Arbeit ZURUECKSTELLEN. Das ist genau richtig,
// wenn das Budget knapp ist — aber es ist eine Verhaltensaenderung, die man getrennt vom
// Warteschlangenumbau erproben koennen muss. Ein Flag, das zwei Dinge zugleich einschaltet,
// ist bei einem Fehler nicht auswertbar.
//
// WAS SIE NIE TUT: sie erhoeht keinen Deckel. `HELMUT_MAX_LLM_CALLS_PER_DAY` bleibt der
// globale Notfallwert; die Schicht kann nur WENIGER zulassen, nie mehr.
function budgetFairnessAktiv(env = process.env) {
  const roh = String((env && env.HELMUT_LLM_FAIRNESS) || "").trim().toLowerCase();
  return roh === "on" || roh === "true" || roh === "1" || roh === "an";
}

function budgetAdapter({ env = process.env, deps = {}, tagesplan = null } = {}) {
  if (!budgetFairnessAktiv(env)) return null;
  const fair = deps.fair || require("./llm-budget-fair");
  const speicher = deps.budgetSpeicher || {
    reserviere: (o) => require("./storage").llmReserveResult(o),
    melde: (o) => require("./storage").llmSettleResult(o),
    gib_frei: (o) => require("./storage").llmReleaseResult(o)
  };
  const jetzt = typeof deps.now === "function" ? deps.now : () => Date.now();
  // Der globale Deckel wird GELESEN, nie gesetzt. Fehlt er, gilt derselbe fail-closed-Wert
  // wie in storage.js (Schutzlimit 50) — nicht "unbegrenzt".
  const globalMax = (() => {
    const roh = String(env.HELMUT_MAX_LLM_CALLS_PER_DAY ?? "").trim();
    const n = Number(roh);
    return roh !== "" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 50;
  })();

  // ── `scopeMax` — der Befund O1, hier eingeloest ─────────────────────────────────────────
  // Bis zum Abschlussreview uebergab dieser Adapter `scopeMax` IMMER als `null`. Die
  // Bereichsspalte in `helmut_reserve_llm_result` war damit reine Buchhaltung ohne Grenze,
  // und `llm-budget-fair.mandantenDeckel` wurde nie aufgerufen. Jetzt kommt fuer jede
  // Reservierung ein echter Deckel aus dem Tagesplan:
  //
  //   GLOBAL (Verstehen)  -> `globalerTopf`: der Tagesdeckel MINUS dem, was die
  //                          mandatsbezogene KI an diesem Tag tatsaechlich braucht
  //                          (ein Lage-Narrativ je aktivem Mandat), hoechstens jedoch der
  //                          konfigurierte Mandatsanteil. Er verhindert genau das, was ohne
  //                          ihn passieren wuerde: das Verstehen raeumt den Tagesdeckel leer
  //                          und die sichtbaren Lage-Narrative fallen aus.
  //   MANDATSBEZOGEN      -> `mandantenDeckel`: die Zuteilung dieses Mandats aus dem Plan.
  //
  // EHRLICHE GRENZE, ausdruecklich (CLAUDE.md §4.4): im heutigen Warteschlangenpfad gibt es
  // KEINEN mandatsbezogenen KI-Verbraucher — Projektion und Briefing sind KI-frei. Der
  // mandatsbezogene Zweig ist also verdrahtet, vertraglich geprueft und in der Simulation
  // belegt, aber im Betrieb erst wirksam, wenn das Lage-Narrativ in die Warteschlange
  // kommt. Das ist eine Architekturentscheidung des Betreibers und wird hier NICHT getroffen
  // (docs/betrieb/op30-aktivierungsreife-2026-08-09.md §3, Entscheidungsfrage E1).
  const deckelFuer = (art, mandatsId) => {
    if (!tagesplan) return null;
    if (fair.istGlobaleArt(art)) {
      const g = tagesplan.global;
      return g && Number.isFinite(g.globalTopf) ? g.globalTopf : null;
    }
    return fair.mandantenDeckel(tagesplan, mandatsId);
  };

  return {
    aktiv: true,
    tagesplanVorhanden: Boolean(tagesplan),
    async reserviere({ art, gegenstand, mandatsId = null, workClass = "notwendig", scopeMax = undefined } = {}) {
      const tag = fair.tagesSchluessel(jetzt());
      const resultKey = fair.ergebnisSchluessel({ art, gegenstand, mandatsId });
      const scope = fair.scopeFuer({ art, mandatsId });
      // Ein ausdruecklich uebergebener Wert hat Vorrang (Tests, Sonderfaelle); sonst
      // entscheidet der Tagesplan. `null` bleibt moeglich — aber nur, wenn es KEINEN Plan
      // gibt, und dann ist das die ehrliche Aussage "kein Bereichsdeckel bekannt".
      const wirksamerScopeMax = scopeMax === undefined ? deckelFuer(art, mandatsId) : scopeMax;
      const antwort = await speicher.reserviere({
        resultKey, day: tag, scope, workClass,
        globalMax, scopeMax: wirksamerScopeMax
      });
      if (antwort && antwort.verfuegbar !== false) {
        // Der wirksame Deckel wandert mit zurueck, damit der Aufrufer ihn melden kann und
        // eine Ablehnung nachvollziehbar ist statt nur "nicht erlaubt".
        antwort.scopeMax = wirksamerScopeMax;
        antwort.scope = scope;
      }
      if (!antwort || antwort.verfuegbar === false) {
        // Steht die Budgetschicht nicht zur Verfuegung (Migration fehlt), wird NICHT
        // stillschweigend durchgelassen und auch nicht blockiert: der Aufrufer bekommt
        // `null` und faellt auf den bestehenden Deckel im V3-Pfad zurueck. Genau der greift
        // ohnehin und war vor diesem Sprint die einzige Schranke.
        return null;
      }
      return { ...antwort, resultKey };
    },
    async melde({ reservierung, ok = true, ungenutzt = false, note = null } = {}) {
      if (!reservierung || !reservierung.resultKey) return null;
      if (ungenutzt) return speicher.gib_frei({ resultKey: reservierung.resultKey, note });
      return speicher.melde({ resultKey: reservierung.resultKey, ok, note });
    }
  };
}

// --- Worker -----------------------------------------------------------------------------------

function workerDeps(overrides = {}) {
  const lazy = (modul, name) => (...args) => require(modul)[name](...args);
  return {
    now: () => Date.now(),
    claim: (o) => require("./storage").jobQueueClaim(o),
    finish: (o) => require("./storage").jobQueueFinish(o),
    extendLease: (o) => require("./storage").jobQueueExtendLease(o),
    mandatsloeschungRpc: (name, args) => require("./storage").mandatsloeschungRpc(name, args),
    // NEU in diesem Sprint — die drei fehlenden Verbindungen zum V3-Ablauf.
    // Zielarchitektur: die Enqueue-Wahl (mit/ohne Versandabsicht) liegt an EINER Stelle.
    enqueue: (o, optionen) => standardEnqueue()(o, optionen),
    ladeRohdokumente: (ids) => require("./storage").getRawDocumentsByIds(ids),
    ladeRohdokumentStaende: (ids, hashes, optionen) => require("./storage").ladeRohdokumentStaende(ids, hashes,
      { pruefeBregArchivNachfolge: optionen?.pruefeBregArchivNachfolge === true }),
    leseAbgewieseneDipFassung: (id, stand) => require("./storage").leseAbgewieseneDipFassung(id, stand),
    leseEindeutigeBundestagFassung: id => require("./roh-quellenstaende").erzeuge({
      request: require("./storage").supabaseRequest,
      storeId: process.env.HELMUT_SUPABASE_STORE_ID || "main"
    }).leseEindeutigeBundestagFassung(id),
    leseRedenRahmen: () => require("./storage").leseRedenRahmen(),
    bindeRohdokumentStaende: (ids) => require("./storage").bindeRohdokumentStaende(ids),
    offeneVorbedingungen: (o) => require("./storage").jobQueueOffeneVorbedingungen(o),
    zurueckstellen: (o, auftrag) => require("./storage").jobQueueDefer(o, auftrag),
    fortschritt: (o) => require("./storage").jobQueueFortschritt(o),
    // OP-30/O5:
    wiedervorlage: (o) => require("./storage").jobQueueWiedervorlage(o),
    blockierte: (o) => require("./storage").jobQueueBlockiert(o),
    crawlAllSources: lazy("./crawler", "crawlAllSources"),
    leseGoogleArtikelfundstellen: lazy("./storage", "leseGoogleArtikelfundstellen"),
    leseQuellenbeitraege: lazy("./storage", "leseQuellenbeitraege"),
    sourceTelemetryEnabled: lazy("./source-telemetry", "sourceTelemetryEnabled"),
    leseQuellenprofil: lazy("./storage", "getProfile"),
    lesePersonenkatalog: lazy("./storage", "listSourceArchitectureRows"),
    enrichEurlexExcerpt: lazy("./quellen-eurlex-auszug", "enrich"),
    buildSourceTelemetryRows: lazy("./source-telemetry", "buildSourceTelemetryRows"),
    persistSourceCrawlTelemetry: lazy("./source-telemetry", "persistSourceCrawlTelemetry"),
    insertSourceCrawlTelemetry: lazy("./storage", "insertSourceCrawlTelemetry"),
    // OPTION B (Reparatursprint 2026-08-19): der Warteschlangenpfad persistiert Rohdokumente
    // KANONISCH RELATIONAL und fasst die Blob-Zeilen `main`/`main-auth` je Auftrag nicht
    // mehr an. `saveRawItems`/`persistRawDocumentsShadow` sind hier bewusst NICHT mehr
    // verdrahtet — ihre Rueckkehr in die Worker-Deps macht der Waechtertest
    // `scripts/warteschlange-blob-entkopplung-test.js` rot. Der Blob-Lesespiegel laeuft
    // ausschliesslich ueber `blobSpiegel` (worker-betrieb.durchlauf, einmal je Slot).
    persistRohdokumente: lazy("./storage", "persistiereRohdokumenteWarteschlange"),
    listFullProfiles: lazy("./storage", "listFullProfiles"),
    leseDipKatalog: lazy("./storage", "listSourceArchitectureRows"),
    leseLandesfaktenKatalog: lazy("./storage", "listSourceArchitectureRows"),
    leseBundestagTermineKatalog: lazy("./storage", "listSourceArchitectureRows"),
    leseHeutigenQuellenplan: tag => planungsrestAdapter(process.env, {}).lesen(tag),
    quellenbelegSpeicher: options => require("./quellen-faelligkeit").speicher({
      request: require("./storage").supabaseRequest,
      storeId: process.env.HELMUT_SUPABASE_STORE_ID || "main", ...options
    }),
    leseBundestagAbrufpause: (id, jetzt) => leseQuellenAbrufpause(id, jetzt, require("./storage").supabaseRequest,
      BUNDESTAG_ABRUFPAUSEN, "bundestag-termine-abrufpause-unbekannt"),
    leseLandesfaktenAbrufpause: (id, jetzt) => leseQuellenAbrufpause(id, jetzt, require("./storage").supabaseRequest,
      LANDESFAKTEN_ABRUFPAUSEN, "landesfakten-abrufpause-unbekannt"),
    bundestagTermineFetch: lazy("./crawler", "fetchUrl"),
    reserviereBundestagOriginal: lazy("./quellen-arbeitsfenster", "reserviereOriginal"),
    bundestagTerminTeilspeicher: options => require("./quellen-bundestag-termine").speicher({
      request: require("./storage").supabaseRequest,
      storeId: process.env.HELMUT_SUPABASE_STORE_ID || "main", ...options
    }),
    sichereBundestagTerminstand: (stand, options = {}) => require("./quellen-bundestag-termine").speicher({
      request: require("./storage").supabaseRequest,
      storeId: process.env.HELMUT_SUPABASE_STORE_ID || "main", ...options
    }).sichern(stand),
    dipQueueDocuments: lazy("./dip", "getQueueDocuments"),
    dipDocToRawItem: (doc, beiAblehnung) => {
      const S = require("./scheduler");
      return S.dipDocToRawItem(doc, { primary: S.dipPrimaryEnabled(), beiAblehnung });
    },
    vorbereiteGespeicherteInhalte: lazy("./quellen-inhaltsversorgung-anschluss", "vorbereiteGespeicherteInhalte"),
    eagerUnderstanding: lazy("./artikelkontext-lauf", "runUnderstandingShadow"),
    matching: lazy("./matching", "runMatchingShadow"),
    decisions: lazy("./decisions", "runDecisionShadow"),
    getActiveProfile: lazy("./scheduler", "getActiveProfile"),
    // FUENFTER AUFTRAGSTYP (E1): die unveraenderte Produktionsfunktion des Lage-Narrativs —
    // dieselbe, die der Cron `lage-briefing` je Profil aufruft. Sie traegt ihre eigenen
    // Gates (Budget, Sperre, Tagescache, Datenstand-Fingerabdruck) selbst.
    lageNarrativ: lazy("./lage", "buildLageBriefing"),
    // Dasselbe Praedikat wie im Scheduler (Befund 12.12): verbindlich ist die
    // Projektdefinition eines deaktivierten Profils, kein eigenes Feld.
    istDeaktiviert: (p) => require("./profile-validation").isDisabled(p),
    // BELEGTER FEHLER (Abschlussreview 2026-08-08): hier stand
    // `lazy("./briefingContract", "buildV3Briefing")`. `lib/helmut/briefingContract.js`
    // exportiert diesen Namen NICHT — `buildV3Briefing` ist eine Funktion in `server.js`
    // (dort ab Zeile ~2234). Jeder Briefingauftrag scheiterte damit an
    // `require(...)[name] is not a function`, wurde fuenfmal wiederholt und endete
    // `fehlgeschlagen`: die gesamte Briefingstufe des Warteschlangenpfads war tot, und der
    // Fehlertext zeigte nicht darauf. Nachgewiesen zur Laufzeit; Regression:
    // `scripts/jobqueue-vertrag-test.js` §12.9/§12.10 prueft ALLE Abhaengigkeiten.
    //
    // `server.js` reicht die echte Funktion jetzt ein (`runCronUeberWarteschlange`). Sie
    // hierher zu verschieben waere ein Umbau von Production-Code und gehoert nicht in einen
    // Review. Ohne Einreichung bricht der Handler EHRLICH ab — mit dem Wort, das dieses
    // Modul dafuer vorsieht (`nicht-implementiert`, endgueltig statt endlos wiederholt).
    buildV3Briefing: async () => {
      throw new Error("nicht-implementiert: buildV3Briefing wird vom Aufrufer eingereicht "
        + "(server.js runCronUeberWarteschlange) und ist in dieser Umgebung nicht verfuegbar");
    },
    hardeningConfig: lazy("./google-news-hardening", "googleHardeningConfig"),
    createGate: lazy("./google-news-hardening", "createGoogleNewsGate"),
    sharedLedger: lazy("./google-news-hardening", "sharedFetchLedger"),
    handler: HANDLER,
    ...overrides
  };
}

// Der Worker baut den Budgetadapter EINMAL je Lauf und reicht ihn den Handlern durch.
// Ist die Fairness aus, ist `budget` schlicht `null` und jeder Handler verhaelt sich exakt
// wie vor diesem Sprint.
function mitBudget(d, env, tagesplan = null) {
  if (d.budget !== undefined) return d;                 // Test-/Aufruferschicht hat Vorrang
  return { ...d, budget: budgetAdapter({ env, deps: d, tagesplan }) };
}

// Ein Worker-Durchlauf. Haelt ein FESTES Laufzeitbudget ein und verlaengert bei Bedarf die
// Lease. Er verliert nach einem Absturz keine Arbeit: was reserviert und nicht abgeschlossen
// wurde, wird nach Ablauf der Lease vom naechsten Claim wieder aufgenommen (der Riegel dafuer
// steht in der SQL-Funktion, nicht hier).
// ═══ EINE AUSFUEHRUNG EINES AUFTRAGS — DER GETEILTE KERN (Haertungssprint 2026-08-14) ═══
// Bis hierher lag diese Logik als Schleifenrumpf IN `arbeite`. Der verwaltete
// Queue-Verbraucher (SQS/Lambda) muss GENAU dieselbe Ausfuehrung verwenden — sonst
// entstuende eine zweite Fachimplementierung mit eigener Wiederholungs-, Zurueckstellungs-
// und Abschlusslogik (Auftrag Phase 2, Punkt 17). Deshalb ist der Rumpf jetzt eine
// exportierte Funktion, die `arbeite` UND der Verbraucher aufrufen. Das Verhalten im
// Cron-/Warteschlangenpfad ist unveraendert (Bestandssuiten belegen das).
//
// Sie erledigt genau vier Dinge, in dieser Reihenfolge:
//   1. Lease verlaengern, wenn die verbleibende Lease knapp wird (fremder Halter -> Finger weg),
//   2. den FACHHANDLER unter harter Zeitgrenze ausfuehren,
//   3. eine ehrliche Zurueckstellung (Warten ist kein Fehler) ohne Versuchsverbrauch,
//   4. sonst den Abschluss buchen (erledigt | wiederholt | endgueltig fehlgeschlagen).
//
// `restzeitMs` ist die vom AUFRUFER verantwortete Restzeit fuer diesen einen Auftrag.
// `bilanz` wird fortgeschrieben; fehlt sie, wird eine eigene angelegt und zurueckgegeben.
function leereAuftragsBilanz() {
  return {
    nachTyp: {}, erledigt: 0, wiederholt: 0, endgueltigFehlgeschlagen: 0, gewolltGeschlossen: 0,
    abseitsGeschlossen: 0, nurTitelGeschlossen: 0,
    zurueckgestellt: 0, kurzZurueckgestellt: 0, zurueckstellGruende: {}, zurueckstellungNichtVerfuegbar: 0,
    leaseVerloren: 0, nichtUebernommen: 0
  };
}

async function handlerMitMandatsgrenze(handler, auftrag, deps, kontext) {
  if (!skalierbarerPfadAktiv(deps.env || process.env)
    || !["mandate_projection", "briefing_materialization", "tenant_narrative"].includes(auftrag.jobType))
    return handler(auftrag, deps, kontext);
  const beleg = await deps.klassen.belege("mandatsarbeit", { ttlMs: 360000 });
  if (!beleg || beleg.erlaubt !== true || !beleg.slot)
    return { zurueckgestellt: true, grund: "klassengrenze-belegt: mandatsarbeit" };
  try {
    if (deps.now() >= kontext.auftragsDeadlineMs)
      return { zurueckgestellt: true, zeitbudgetErschoepft: true, grund: "mandatsarbeit-zeitbudget" };
    return await handler(auftrag, deps, kontext);
  } finally {
    // Dieser finally gehoert der tatsaechlichen Arbeit, nicht Promise.race.
    // Ein unklar weiterlaufender Aufruf behaelt seinen systemweiten Platz.
    await Promise.resolve(deps.klassen.gebeFrei(beleg.slot)).catch(() => null);
  }
}

async function fuehreAuftragAus({
  auftrag, deps, besitzer, leaseMs = 120000, restzeitMs = AUFTRAG_MAX_MS, bilanz = null
} = {}) {
  const d = deps;
  const b = bilanz || leereAuftragsBilanz();
  const typ = auftrag.job_type;
  b.nachTyp[typ] = b.nachTyp[typ] || { erledigt: 0, fehler: 0, gewolltGeschlossen: 0, abseitsGeschlossen: 0, nurTitelGeschlossen: 0 };
  const handler = d.handler[typ];

  let ergebnis = null;
  let fehler = null;
  let fehlerRoh = null;
  const abbruch = new AbortController();
  if (skalierbarerPfadAktiv(d.env || process.env) && !d.klassen) {
    ergebnis = { zurueckgestellt: true, langeWarten: true, grund: "verteilte-klassengrenzen-erforderlich" };
  } else if (typeof handler !== "function") {
    fehler = "unbekannter-aufgabentyp";           // endgueltig, kein Backoff
  } else {
    try {
      // Derselbe Halter bleibt fuer den gesamten Quellenauftrag gebunden.
      const leaseEnde = Date.parse(auftrag.lease_expires_at || "") || 0;
      const heartbeatAktiv = leaseEnde && ["source_fetch", "document_understanding"].includes(typ);
      let heartbeat = null, offen = null, leaseAusgang = null;
      const erneuern = async () => {
        try {
          const v = await d.extendLease({ id: auftrag.id, owner: besitzer, leaseMs });
          if (v?.verfuegbar === true && v.verlaengert === true) return;
          leaseAusgang = v?.verfuegbar === true && v.verlaengert === false
            ? "lease-verloren" : "lease-unbestaetigt";
        } catch {
          leaseAusgang = "lease-unbestaetigt";
        }
        abbruch.abort(new Error(leaseAusgang));
      };
      if (leaseEnde && leaseEnde - d.now() < leaseMs / 2) await erneuern();
      if (heartbeatAktiv && !leaseAusgang) {
        heartbeat = setInterval(() => {
          if (offen || leaseAusgang) return;
          offen = erneuern().finally(() => { offen = null; });
        }, Math.max(1000, Math.floor(leaseMs / 4)));
        heartbeat.unref?.();
      }
      try {
        if (leaseAusgang) throw abbruch.signal.reason;
        // Die Auftragsgrenze ist zusaetzlich durch die RESTZEIT gedeckelt: ein Auftrag
        // darf nie ueber die Abschlussreserve des Aufrufers hinaus laufen.
        //
        // UND durch die halbe LEASE (Abschlussreview 2026-08-08): die Verlaengerung oben
        // greift nur VOR dem Auftrag. Ein einzelner Auftrag, der genauso lange laufen
        // darf wie seine Lease, ueberlebt sie — ein zweiter Worker uebernaehme ihn dann
        // MITTEN in der Ausfuehrung, und derselbe Quellenabruf liefe doppelt. Mit der
        // halben Lease als Obergrenze ist das strukturell ausgeschlossen.
        const auftragsBudget = Math.max(1000, Math.min(
          typZeitgrenze(typ),
          restzeitMs,
          Math.floor(Number(leaseMs) / 2) || AUFTRAG_MAX_MS
        ));
        // RESTZEITWACHE (§29): der Handler erfaehrt sein ABSOLUTES Zeitfensterende.
        // `mitZeitgrenze` ist nur ein Promise.race — es bricht die Arbeit nicht ab; ohne
        // diese Deadline konnte ein Verstehens-Handler nach seiner Zeitgrenze im
        // Hintergrund weiterlaufen und noch bezahlte Modellaufrufe starten.
        const auftragsDeadlineMs = d.now() + auftragsBudget;
        ergebnis = await mitZeitgrenze(
          require("./mandatsloeschung").mitAusfuehrungsnachweis({ auftrag, besitzer, deps: d }, () => {
            if (abbruch.signal.aborted || d.now() >= auftragsDeadlineMs) {
              return { zurueckgestellt: true, zeitbudgetErschoepft: true, grund: "mandatsarbeit-zeitbudget" };
            }
            return handlerMitMandatsgrenze(handler, normalisiereAuftrag(auftrag), d, {
              auftragsDeadlineMs, auftragsBesitzer: besitzer,
              ...(heartbeatAktiv ? { auftragsSignal: abbruch.signal } : {})
            });
          }),
          auftragsBudget,
          typ
        );
      } finally {
        if (heartbeat) clearInterval(heartbeat);
        if (offen) await offen;
        if (leaseAusgang) {
          if (leaseAusgang === "lease-verloren") b.leaseVerloren += 1;
          else b.nichtUebernommen += 1;
          return { bilanz: b, ausgang: leaseAusgang };
        }
      }
    } catch (error) {
      abbruch.abort(error);
      fehlerRoh = error;
      fehler = bereinigeFehler(error);
    }
  }

  // ANBIETERGRENZE = VERTAGUNG, NICHT FEHLER (Korrekturlauf 2026-08-14/3). Die Engstellen
  // (crawler.fetchUrl, ai.requestOpenAI) werfen bei ausgeschoepfter Grenze einen Fehler mit
  // `anbieterVertagung`. Hier wird daraus die bekannte, ehrliche Zurueckstellung: der Auftrag
  // wartet bis zum FRUEHESTEN zulaessigen Zeitpunkt, verbraucht keinen Versuch und behauptet
  // keine Stoerung. Eine Warteschleife innerhalb der Function gibt es nicht.
  let googleNewsMinutenpauseMs = null;
  if (!ergebnis && fehlerRoh && fehlerRoh.anbieterVertagung) {
    const v = fehlerRoh.anbieterVertagung;
    if (typ === "source_fetch") googleNewsMinutenpauseMs = require("./anbieter-steuerung").googleNewsMinutenpauseMs(v);
    ergebnis = {
      zurueckgestellt: true,
      grund: `anbietergrenze: ${v.grund}`,
      langeWarten: Number(v.wartenMs) > 5 * 60 * 1000
    };
    fehler = null;
  }

  const artikelAbseits = ergebnis?.artikelAbseits
    ? require("./artikel-verarbeitungszustand").lese(ergebnis.artikelAbseits, ergebnis.fortschrittPayload || auftrag.payload) : null;
  if (ergebnis?.artikelAbseits && !artikelAbseits) {
    b.nichtUebernommen += 1;
    return { bilanz: b, ausgang: "artikelstatus-nicht-bestaetigt" };
  }
  // Vor jeder Rueckgabe/Erledigung den tatsaechlichen Promptfortschritt unter
  // derselben Lease bestaetigen. Ein unbekannter Schreibausgang beendet nichts.
  if (ergebnis?.fortschrittPayload) {
    const geschrieben = typeof d.fortschritt === "function" ? await d.fortschritt({
      id: auftrag.id, owner: besitzer, vorher: auftrag.payload || {}, payload: ergebnis.fortschrittPayload,
      ...(typ === "source_fetch" ? { jobType: typ } : {})
    }) : null;
    if (!geschrieben || geschrieben.verfuegbar !== true || geschrieben.uebernommen !== true) {
      b.nichtUebernommen += 1;
      return { bilanz: b, ausgang: "fortschritt-nicht-uebernommen" };
    }
  }

  // Der Claim zählt den Versuch bereits. Nur die gespeicherte Vertagung nimmt ihn zurück.
  // Der Speicheradapter kann eine verlorene Antwort anhand des Auftragsstands klären.
  if (ergebnis && ergebnis.zurueckgestellt === true) {
    const kurz = String(ergebnis.grund || "unbekannt").split(":")[0];
    let vertagung;
    if (typeof d.zurueckstellen === "function") {
      // Nachschau textloser Artikel: sieben Tage statt der kurzen Inhaltsfortsetzung.
      // Ein belegter Text beendet die Wartezeit beim naechsten Lauf sofort.
      const textlosWarteMs = (ergebnis.grund === "titel-only: artikeltext-fehlt" || nachschauAbschluss(ergebnis.grund))
        && Number.isSafeInteger(ergebnis.wiederFaelligMs) ? ergebnis.wiederFaelligMs - d.now() : null;
      const kontingentWarteMs = typ === "document_understanding"
        && ["original-tagesgrenze", "verstehen-uebersprungen: budget-nicht-verfuegbar"].includes(ergebnis.grund)
        && Number.isSafeInteger(ergebnis.wiederFaelligMs) ? ergebnis.wiederFaelligMs - d.now() : null;
      // Ein offener Artikel-Abschluss darf den Feed nicht hinter seinen
      // Redaktionsschluss schieben (siehe `quellenAbschlussWarteMs`).
      const abschlussWarteMs = quellenAbschlussWarteMs(typ, ergebnis.grund,
        auftrag.payload?.faelligkeit?.frist, d.now());
      try {
        vertagung = await d.zurueckstellen({
          id: auftrag.id, owner: besitzer,
          delayMs: typ === "source_fetch" && Number.isSafeInteger(ergebnis.bundestagAbrufpauseMs)
            ? ergebnis.bundestagAbrufpauseMs
            : textlosWarteMs !== null && textlosWarteMs > 0 ? Math.min(textlosWarteMs, 7 * 24 * 60 * 60 * 1000)
            : kontingentWarteMs !== null && kontingentWarteMs <= 86400000 ? Math.max(1000, kontingentWarteMs)
            : abschlussWarteMs !== null ? abschlussWarteMs
            : googleNewsMinutenpauseMs ?? (ergebnis.langeWarten ? BUDGET_WARTE_MS : VORBEDINGUNG_WARTE_MS),
          grund: ergebnis.grund || null
        }, auftrag);
      } catch { /* Ein Timeout kann auch nach einem erfolgreichen UPDATE eintreten. */ }
    }
    if (vertagung?.verfuegbar !== true || vertagung.uebernommen !== true) {
      b.zurueckstellungNichtVerfuegbar += 1;
      return { bilanz: b, ausgang: "vertagung-unbestaetigt",
        ...(ergebnis.zeitbudgetErschoepft === true ? { zeitbudgetErschoepft: true } : {}) };
    }
    b.zurueckgestellt += 1;
    if (!ergebnis.langeWarten) b.kurzZurueckgestellt = (b.kurzZurueckgestellt || 0) + 1;
    b.zurueckstellGruende[kurz] = (b.zurueckstellGruende[kurz] || 0) + 1;
    const wiederFaellig = Date.parse(vertagung.neueFaelligkeit);
    return { bilanz: b, ausgang: "zurueckgestellt", grund: ergebnis.grund || null,
      ...(googleNewsMinutenpauseMs !== null ? { googleNewsWiederFaellig: Number.isFinite(wiederFaellig)
        ? wiederFaellig : d.now() + googleNewsMinutenpauseMs } : {}),
      ...(ergebnis.zeitbudgetErschoepft === true ? { zeitbudgetErschoepft: true } : {}) };
  }

  const ok = Boolean(ergebnis && ergebnis.ok && !artikelAbseits);
  if (artikelAbseits) fehler = "artikel-abseits: " + artikelAbseits.grund;
  const versuche = Number(auftrag.attempts) || 1;
  const maxVersuche = Number(auftrag.max_attempts) || 5;
  const endgueltig = !ok && (abschlussKlasse(fehler) !== "fehler" || istEndgueltig(fehler) || versuche >= maxVersuche);
  // Eine abgelehnte Datei erhält erst nach dem laufenden Quellenfenster eine
  // neue Abrufchance. Andere Pflichtquellen behalten ihre Originalreservierungen.
  const fehlerhaftesTerminoriginal = typ === "source_fetch"
    && /^bundestag-termine-(?:pdf-lesefehler-(?:bytes|beschaedigt)|ics-format)$/.test(fehler || "");
  const originalAbrufpause = typ === "source_fetch" && fehler === "wirtschaftsdienst-originalabruf-offen"
    && Number.isSafeInteger(fehlerRoh?.retryAfterMs) ? Math.min(fehlerRoh.retryAfterMs, 86400000) : 0;
  const abschluss = await d.finish({
    id: auftrag.id,
    owner: besitzer,
    ok,
    error: ok ? null : (fehler || "unbekannter-fehler"),
    // Ueber den Zielstatus entscheidet allein `helmut_finish_job`: die Funktion setzt
    // einen Auftrag nur dann auf `fehlgeschlagen`, wenn `attempts >= max_attempts`. Ein
    // als endgueltig EINGESTUFTER Fehler vor dieser Grenze kommt also wieder — nur ohne
    // Wartezeit. Das ist Absicht: ein Fehler, der sich nicht von selbst erledigt, soll
    // seine Versuche schnell aufbrauchen statt tagelang Kapazitaet zu binden.
    // Den Abrufabstand aus der robots.txt hält auch ein solcher Fehlversuch ein, sonst ruft ein anderer Prozess sofort wieder ab.
    retryDelayMs: ok ? 0 : Math.max((typ === "source_fetch" && require("./quellenrechte").abrufabstand(auftrag.payload?.quelle?.url)?.ms) || 0,
      ...(endgueltig ? [] : [backoffMs(versuche, auftrag.id), originalAbrufpause, fehlerhaftesTerminoriginal ? 15 * 60000 : 0]))
  });

  if (abschluss?.verfuegbar !== true || typeof abschluss.uebernommen !== "boolean") {
    b.nichtUebernommen += 1;
    return { bilanz: b, ausgang: "nicht-uebernommen" };
  }
  if (abschluss.uebernommen === false) {
    b.leaseVerloren += 1;                          // jemand anderes haelt ihn jetzt
    return { bilanz: b, ausgang: "lease-verloren" };
  }
  if (ok) {
    b.erledigt += 1; b.nachTyp[typ].erledigt += 1;
    return { bilanz: b, ausgang: "erledigt" };
  }
  if (abschluss.neuerStatus === "fehlgeschlagen") {
    // Bewusste Abschluesse (Relevanzfenster, Warteschlangen-Obergrenze, entfallener
    // Quellenbedarf) sind KEINE Fehler. Der Auftrag bleibt `fehlgeschlagen` (kein neuer
    // Status, keine Migration), wird aber als gewollt geschlossen gezaehlt. Sonst sperrt
    // ein aufgeraeumter Altbestand die Laufquittung und die Automatik.
    if (istGewolltGeschlossen(fehler)) {
      b.gewolltGeschlossen += 1;
      b.nachTyp[typ].gewolltGeschlossen = (b.nachTyp[typ].gewolltGeschlossen || 0) + 1;
      return { bilanz: b, ausgang: "gewollt-geschlossen", fehler };
    }
    // Belegt abgeschlossen, aber Qualitaetssignal (kein bestaetigtes Artikelziel):
    // kein Betriebsfehler, aber ehrlich getrennt gezaehlt — nicht als gewollt
    // verharmlosen und nicht als Fehler die Automatik anhalten lassen.
    // Nur-Titel (kein Text, kein Versorgungsweg): Radar-only, keine offene Arbeit
    // und kein Betriebsfehler. Ehrlich getrennt gezaehlt statt als Fehler versteckt.
    if (abschlussKlasse(fehler) === "titel") {
      b.nurTitelGeschlossen += 1;
      b.nachTyp[typ].nurTitelGeschlossen = (b.nachTyp[typ].nurTitelGeschlossen || 0) + 1;
      return { bilanz: b, ausgang: "titel-only-geschlossen", fehler };
    }
    if (abschlussKlasse(fehler) === "abseits") {
      b.abseitsGeschlossen += 1;
      b.nachTyp[typ].abseitsGeschlossen = (b.nachTyp[typ].abseitsGeschlossen || 0) + 1;
      return { bilanz: b, ausgang: "abseits-geschlossen", fehler };
    }
    b.endgueltigFehlgeschlagen += 1; b.nachTyp[typ].fehler += 1;
    return { bilanz: b, ausgang: "endgueltig-fehlgeschlagen", fehler };
  }
  b.wiederholt += 1; b.nachTyp[typ].fehler += 1;
  return { bilanz: b, ausgang: "wiederholt", fehler };
}

async function arbeite({
  deps = {},
  owner = null,
  budgetMs = 240000,
  leaseMs = 120000,
  stapel = 10,
  types = null,
  env = process.env,
  // OP-30/O1: der Tagesplan des Schedulers. Er liefert die Bereichsdeckel (`scopeMax`).
  // Fehlt er, ist das KEIN Fehler — dann gibt es schlicht keinen Bereichsdeckel, und genau
  // das wird in der Bilanz benannt statt stillschweigend als "unbegrenzt" gelebt.
  tagesplan = null,
  // ── LEERLAUFWARTEN (Kapazitaetssprint 2026-08-09) — DEFAULT 0 = UNVERAENDERT ─────────────
  // BELEGTER ANLASS (slotgenaue Simulation, 200 Mandate, Parallelitaet 8, zwei Morgenslots):
  // 198 von 200 Narrativen waren im Morgenfenster fertig, 2 nicht. Ursache war KEINE
  // Kapazitaetsgrenze — beide Slots hatten Budget uebrig. Ursache war der Wiederholungs-
  // Backoff: ein Auftrag, der GEGEN ENDE eines Slots scheitert, wird um 15–30 s
  // zurueckgestellt, der Worker findet in derselben Sekunde nichts Faelliges mehr und
  // beendet den Slot (`if (!auftraege.length) break`). Die Wiederholung war damit erst im
  // 16:00-Slot dran — die Morgenlage dieser zwei Mandate haette am Nachmittag gestanden.
  //
  // DIE ENG GEFASSTE ABHILFE: ein Worker, der SELBST Arbeit zurueckgestellt oder wiederholt
  // hat, wartet bei leerer Warteschlange kurz und schaut noch einmal nach — solange sein
  // Slotbudget das traegt. Wer NICHTS zurueckgestellt hat, beendet den Slot sofort wie
  // bisher; ein leerer Morgen kostet also keine zusaetzliche Ausfuehrungszeit.
  //
  // Default 0 ⇒ jeder bestehende Aufrufer verhaelt sich byte-gleich. Gesetzt wird der Wert
  // ausschliesslich von den beiden Morgenslots (`server.js narrativSlotGrenzen`).
  leerlaufWarteMs = 0, warteAufGoogleNews = false
} = {}) {
  if (!skalierbarerPfadAktiv(env)) {
    return { uebersprungen: true, grund: "flag-aus", verarbeitet: 0 };
  }
  const d = mitBudget(workerDeps(deps), env, tagesplan);
  // Die Umgebung des LAUFS wandert in die Handler-Deps: `handleTenantNarrative` prueft seine
  // Flaggrenze gegen genau die Umgebung, unter der dieser Worker gestartet wurde — nicht
  // gegen `process.env` (Tests und Simulation reichen eine eigene Umgebung ein).
  if (d.env === undefined) d.env = env;
  const start = d.now();
  const besitzer = owner || `worker-${crypto.randomUUID()}`;
  // VERTEILTE KLASSENGRENZEN (Auftrag §12): der Adapter wird EINMAL je Lauf gebaut und an
  // den Lease-Besitzer gebunden. Ohne HELMUT_KLASSEN_GRENZEN ist er null und
  // der Worker stoppt vor dem Claim. Eine Test-/Aufruferschicht hat Vorrang.
  if (d.klassen === undefined) d.klassen = klassenAdapter({ env, owner: besitzer, deps: d });
  if (!d.klassen) return { uebersprungen: true, verfuegbar: false,
    grund: "verteilte-klassengrenzen-erforderlich", verarbeitet: 0 };
  const verbleibend = () => Math.max(0, budgetMs - (d.now() - start));

  const bilanz = {
    uebersprungen: false, owner: besitzer,
    reserviert: 0, erledigt: 0, wiederholt: 0, endgueltigFehlgeschlagen: 0, gewolltGeschlossen: 0,
    abseitsGeschlossen: 0, nurTitelGeschlossen: 0,
    leaseVerloren: 0, nichtUebernommen: 0,
    zurueckgestellt: 0, kurzZurueckgestellt: 0, zurueckstellGruende: {}, zurueckstellungNichtVerfuegbar: 0,
    stapelrestZurueckgegeben: 0, stapelrestNichtZurueckgegeben: 0,
    leerlaufWarten: 0, claimAusgangUnbestaetigt: 0,
    nachTyp: {}, dauerMs: 0, verfuegbar: true, grund: null,
    // EHRLICH benannt (O1): laeuft die Budgetschicht mit einem echten Bereichsdeckel oder
    // ohne? Ohne Tagesplan gibt es keinen — das darf nicht wie ein durchgesetzter Deckel
    // aussehen.
    budgetSchicht: d.budget ? (d.budget.tagesplanVorhanden ? "mit-tagesplan" : "ohne-tagesplan") : "aus"
  };

  // RESERVE fuer den Abschluss: die letzte Runde darf nicht mitten im Abschlussschreiben
  // in das aeussere Zeitlimit laufen (dieselbe Lehre wie K8 der globalen Phase).
  const ABSCHLUSS_RESERVE_MS = 5000;
  const analyseReserveMs = require("./quellen-arbeitsfenster-aktiv").aktiv(env)
    ? require("./verstehen-restzeit").reserveVorModellstartMs(env) : 0;
  const analyseClaimDeadlineMs = start + budgetMs - ABSCHLUSS_RESERVE_MS - analyseReserveMs;
  const analysePasst = () => !analyseReserveMs || verbleibend() >= ABSCHLUSS_RESERVE_MS + analyseReserveMs;

  // Schlafen ist injizierbar, weil die Zeit im Test virtuell ist: ein echtes `setTimeout`
  // wuerde eine virtuelle Uhr nie weiterbewegen und das Leerlaufwarten waere nicht pruefbar.
  const schlafe = typeof d.schlafe === "function"
    ? d.schlafe
    : (ms) => new Promise((r) => setTimeout(r, ms));

  // Reservierte, aber im Zeitbudget nicht mehr bearbeitete Auftraege EHRLICH zurueckgeben.
  //
  // BELEGTER FEHLER (Abschlussreview 2026-08-08, an echter PostgreSQL nachgemessen):
  // `helmut_claim_jobs` erhoeht `attempts` fuer den GANZEN reservierten Stapel. Wer den
  // Rest des Stapels nur liegen liess, verbrauchte damit einen Versuch fuer Arbeit, die
  // NIE stattgefunden hat. Gemessen: fuenf Reservierungen ohne eine einzige Ausfuehrung
  // ergaben `attempts = 5`, und der naechste Claim setzte den Auftrag endgueltig auf
  // `fehlgeschlagen` mit `last_error = 'versuche-erschoepft'`. Bei Stapel 10 reicht dafuer
  // ein einziger langsamer Auftrag je Lauf.
  //
  // `helmut_defer_job` nimmt den Versuch zurueck (`attempts = greatest(0, attempts - 1)`)
  // und macht den Auftrag sofort wieder faellig. Steht die Zurueckstellung nicht zur
  // Verfuegung, bleibt das bisherige Verhalten (Lease laeuft aus) — nie schlechter als
  // vorher, aber ehrlich gezaehlt.
  const gibStapelrestZurueck = async (rest, leaseBesitzer) => {
    for (const a of rest) {
      // Ist auch die Reserve aufgebraucht, wird nichts mehr geschrieben: dann traegt die
      // ablaufende Lease den Auftrag zurueck (langsamer, aber nichts geht verloren).
      if (verbleibend() <= 0 || typeof d.zurueckstellen !== "function") {
        bilanz.stapelrestNichtZurueckgegeben += 1;
        continue;
      }
      const z = await d.zurueckstellen({
        id: a.id, owner: leaseBesitzer, delayMs: 1000, grund: "zeitbudget-des-laufs-erschoepft"
      }, a).catch(() => null);
      if (z?.verfuegbar === true && z.uebernommen === true) bilanz.stapelrestZurueckgegeben += 1;
      else bilanz.stapelrestNichtZurueckgegeben += 1;
    }
  };

  const googleNewsWiederFaellig = new Map();
  let googleNewsNachgesehen = false;
  arbeitslauf: while (verbleibend() > ABSCHLUSS_RESERVE_MS) {
    // Ein sicherer Slotrest reicht noch für andere Arbeit, aber nicht für einen
    // Analyseauftrag, dessen Modellstart von vornherein ausgeschlossen ist.
    const claimTypen = analysePasst() ? types : (types || Object.keys(HANDLER)).filter(typ => typ !== "document_understanding");
    if (claimTypen?.length === 0) break;
    // Eine verspätete Vertagung darf eine neue Lease desselben Workers nicht treffen.
    const leaseBesitzer = `${besitzer}-${crypto.randomUUID()}`;
    const claim = await d.claim({ owner: leaseBesitzer, limit: stapel, leaseMs, types: claimTypen,
      ...(d.pflichtanalyse === true ? { analyseClaimDeadlineMs } : {}) });
    const claimAusgangUnbestaetigt = Boolean(claim?.warnung);
    if (claimAusgangUnbestaetigt) {
      bilanz.claimAusgangUnbestaetigt += 1;
      bilanz.verfuegbar = false;
      bilanz.grund = "claim-ausgang-unbestaetigt";
    }
    if (!claim || claim.verfuegbar === false) {
      bilanz.verfuegbar = false;
      bilanz.grund ||= (claim && claim.grund) || "warteschlange-nicht-verfuegbar";
      break;
    }
    const auftraege = claim.auftraege || [];
    if (!auftraege.length) {
      if (claimAusgangUnbestaetigt) break;
      // Nichts faellig. Hat DIESER Worker eigene Arbeit kurz zurueckgestellt, ist "nichts faellig"
      // nicht dasselbe wie "nichts mehr zu tun" — die Wiederholung ist nur noch nicht dran.
      // Stundenlange Budget-/Cachepausen rechtfertigen keinen leeren Polling-Slot.
      const eigeneWiedervorlage = bilanz.wiederholt > 0 || bilanz.kurzZurueckgestellt > 0;
      // Eine bestätigte Minutenvertagung kann in derselben Abrufphase fällig werden.
      // Einmal nachsehen und nur im vorhandenen Zeitbudget. Der neue Claim und
      // die Anbieterreservierung gelten auch nach der Pause.
      const googlePause = !googleNewsNachgesehen && googleNewsWiederFaellig.size
        ? Math.max(50, Math.min(...googleNewsWiederFaellig.values()) - d.now()) : 0;
      const pause = googlePause || (eigeneWiedervorlage ? leerlaufWarteMs : 0);
      if (pause > 0 && verbleibend() > pause + ABSCHLUSS_RESERVE_MS) {
        if (googlePause) googleNewsNachgesehen = true;
        bilanz.leerlaufWarten += 1;
        await schlafe(pause);
        continue;
      }
      break;                                            // nichts faellig -> sauberes Ende
    }
    bilanz.reserviert += auftraege.length;
    for (const auftrag of auftraege) googleNewsWiederFaellig.delete(auftrag.id);

    for (let index = 0; index < auftraege.length; index += 1) {
      const auftrag = auftraege[index];
      if (verbleibend() <= ABSCHLUSS_RESERVE_MS) {
        // Zeit alle: NICHT abschliessen — aber auch nicht einfach liegen lassen. Der Rest
        // des Stapels wird zurueckgegeben, damit er den bereits gezogenen Versuch nicht
        // verbraucht (siehe gibStapelrestZurueck). Das ist der Unterschied zu
        // "still verlieren" UND zu "still verbrennen".
        await gibStapelrestZurueck(auftraege.slice(index), leaseBesitzer);
        break;
      }
      if (auftrag.job_type === "document_understanding" && !analysePasst()) {
        await gibStapelrestZurueck([auftrag], leaseBesitzer);
        continue;
      }
      // Ausfuehrung ueber den GETEILTEN Kern (siehe fuehreAuftragAus): identisch fuer
      // Cron, Warteschlange und den verwalteten Queue-Verbraucher.
      let lauf;
      try {
        lauf = await fuehreAuftragAus({
          auftrag, deps: d, besitzer: leaseBesitzer, leaseMs,
          restzeitMs: verbleibend() - ABSCHLUSS_RESERVE_MS,
          bilanz
        });
      } catch {
        // Ein unbekannter DB-Ausgang bleibt offen. Kein zweites Finish, und
        // andere bereits beanspruchte Auftraege werden trotzdem verarbeitet.
        bilanz.nichtUebernommen += 1;
        continue;
      }
      if (warteAufGoogleNews && Number.isFinite(lauf.googleNewsWiederFaellig))
        googleNewsWiederFaellig.set(auftrag.id, lauf.googleNewsWiederFaellig);
      if (lauf.zeitbudgetErschoepft === true) {
        await gibStapelrestZurueck(auftraege.slice(index + 1), leaseBesitzer);
        break arbeitslauf;
      }
    }
    if (claimAusgangUnbestaetigt) break;
  }

  bilanz.dauerMs = d.now() - start;
  bilanz.verarbeitet = bilanz.erledigt + bilanz.wiederholt + bilanz.endgueltigFehlgeschlagen
    + bilanz.gewolltGeschlossen + bilanz.abseitsGeschlossen + bilanz.nurTitelGeschlossen;
  return bilanz;
}

// DB-Zeile -> Handler-Sicht. Die SQL liefert snake_case, der Handler denkt in Fachbegriffen.
function normalisiereAuftrag(zeile = {}) {
  return {
    id: zeile.id,
    jobType: zeile.job_type,
    ...(zeile.payload?.profilnachlauf || (zeile.job_type === "source_fetch" && zeile.idempotency_key)
      ? { idempotencyKey: zeile.idempotency_key } : {}),
    payload: zeile.payload || {},
    tenantId: zeile.tenant_id || null,
    ...(Number.isInteger(zeile.priority) ? { priority: zeile.priority } : {}),
    attempts: Number(zeile.attempts) || 0,
    maxAttempts: Number(zeile.max_attempts) || 5,
    // Der Claim liefert `setof helmut_jobs` und behaelt `last_error` ueber Versuche hinweg.
    // Der Wiederholungslauf braucht ihn, um eine bereits belegte Diagnose NICHT zu
    // ueberschreiben (Befund 07.12.2026, siehe handleDocumentUnderstanding).
    lastError: zeile.last_error ?? null,
    freshnessWindow: zeile.freshness_window || null,
    firstDueAt: zeile.first_due_at || null,
    ...(Object.hasOwn(zeile, "last_seen_window") ? { lastSeenWindow: zeile.last_seen_window } : {}),
    ...(Object.hasOwn(zeile, "quellen_prioritaet_tag") ? { quellenPrioritaetTag: zeile.quellen_prioritaet_tag } : {}),
    // Faelligkeit UND Entstehung werden durchgereicht: die Vorbedingungspruefung braucht
    // eine zeitliche Obergrenze, und die darf nicht an einem Wert haengen, den das
    // Zurueckstellen selbst verschiebt (siehe VORBEDINGUNG_MAX_WARTE_MS).
    dueAt: zeile.due_at || null,
    createdAt: zeile.created_at || null
  };
}

// --- Wiedervorlage (OP-30, Befund O5) ---------------------------------------------------------
//
// Der Idempotenzschluessel des Verstehens traegt kein Fenster (das ist richtig: derselbe
// Artikel soll nicht in jedem Fenster erneut angemeldet werden). Die Kehrseite: ein
// ENDGUELTIG gescheiterter Verstehensauftrag blockiert dieselbe Dokumentmenge fuer immer,
// und `helmut_jobs_bereinigen` raeumt `fehlgeschlagen` bewusst nicht weg. Ohne Gegenzug
// waeren diese Dokumente dauerhaft verloren — nach einer einzigen voruebergehenden Stoerung.
//
// Deshalb: vor dem Arbeiten werden endgueltig gescheiterte Auftraege BEGRENZT oft wieder
// vorgelegt. Nicht unbegrenzt — nach `HELMUT_WIEDERVORLAGE_MAX` Anlaeufen bleibt der Auftrag
// gescheitert und wird als `dauerhaft blockiert` GEMELDET statt still im Kreis zu laufen.
const WIEDERVORLAGE_STUNDEN = Math.max(1, Number(process.env.HELMUT_WIEDERVORLAGE_STUNDEN) || 24);
const WIEDERVORLAGE_MAX = (() => {
  const roh = String(process.env.HELMUT_WIEDERVORLAGE_MAX ?? "").trim();
  const n = Number(roh);
  return roh !== "" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 2;
})();
// Artikel benötigen die nachweisgebundene Wiederaufnahme. Der historische
// pauschale Rücklauf bleibt dem Quellenabruf vorbehalten.
const WIEDERVORLAGE_TYPEN = ["source_fetch"];

async function wiedervorlage({ deps = {}, env = process.env, trockenlauf = false } = {}) {
  if (!skalierbarerPfadAktiv(env)) return { uebersprungen: true, grund: "flag-aus" };
  const fn = deps.wiedervorlage || ((o) => require("./storage").jobQueueWiedervorlage(o));
  const antwort = await fn({
    typen: WIEDERVORLAGE_TYPEN,
    aelterAlsStunden: WIEDERVORLAGE_STUNDEN,
    maxWiedervorlagen: WIEDERVORLAGE_MAX,
    trockenlauf
  }).catch((error) => ({ verfuegbar: false, grund: bereinigeFehler(error) }));
  return { uebersprungen: false, ...antwort, max: WIEDERVORLAGE_MAX, stunden: WIEDERVORLAGE_STUNDEN };
}

// ── BELEGGEBUNDENE WIEDERVORLAGE IM QUELLENARBEITSFENSTER (05.12.2026) ─────────────────────
//
// BEFUND: Im produktiven Hetzner-Quellenfenster war die Wiedervorlage ganz abgeschaltet
// (`quellen-warteschlangenlauf.js`: `wiedervorlage-braucht-quellenbeleg`). Dadurch wurden reparierbare `document_understanding`-
// Fehlschlaege nie automatisch wieder aufgenommen. Belegt am Lauf
// `cron-crawl-20261205071500-x1o63`: 16 von 17 Fehlschlaegen waren die reparierbaren Klassen
// `artikel-eingangsfehler:*` (11) und `quellenstand-metadatenabweichung` (5).
//
// WARUM GEFILTERT UND NICHT `wiedervorlage()`: Die universelle Variante zieht ALLE
// `document_understanding`- und `source_fetch`-Auftraege — also auch terminale
// Modellfehlschlaege (`artikel-pruefung-fehlgeschlagen`), die erneut Modellkosten
// ausloesen wuerden. Diese Variante nimmt ausschliesslich belegte, reparierbare Klassen:
//   - artikel-eingangsfehler*           (loest `loeseEingangsfehlerAuf` ohne Modell auf)
//   - quellenstand-metadatenabweichung*  (Lesepfad bindet die belegte neuere Fassung)
//
// NUR AKTUELL: Ohne Zeitgrenze zog die Auswahl in der Produktion 732 Auftraege, davon 716
// Altbestand bis 24.11. zurueck. Die Wiedervorlage gilt daher nur fuer Fehlschlaege des
// laufenden Berliner Kalendertags (`berlinerTagesbeginnMs`, SQL-gleich zur Migration).
const WIEDERVORLAGE_BELEGT_TYPEN = ["document_understanding"];
const WIEDERVORLAGE_BELEGT_MUSTER = ["artikel-eingangsfehler%", "quellenstand-metadatenabweichung%"];
// Der generische 24h-Vorlauf schuetzt vor Kollisionen mit laufenden Wiederholungen. Ein
// `fehlgeschlagen`-Auftrag ist aber terminal — es laeuft nichts mehr. Damit dieselbe
// Fehlerklasse am selben Tag wieder versorgt werden kann, gilt hier ein kurzer Vorlauf;
// die Gesamtzahl bleibt durch WIEDERVORLAGE_MAX (2) begrenzt.
const WIEDERVORLAGE_BELEGT_STUNDEN = (() => {
  const roh = String(process.env.HELMUT_WIEDERVORLAGE_BELEGT_STUNDEN ?? "").trim();
  const n = Number(roh);
  return roh !== "" && Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
})();

// Beginn des laufenden Berliner Kalendertags — SQL-gleich zu
//   date_trunc('day', now() at time zone 'Europe/Berlin') at time zone 'Europe/Berlin'
// Ohne diese Grenze zog die Auswahl 732 Auftraege (716 Altbestand bis 24.11. zurueck)
// statt der 16 heute gescheiterten. `Intl` bildet auch die Sommerzeit korrekt ab.
const BERLIN_TEILE = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Berlin", hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit"
});

function berlinerOffsetMs(ms) {
  const teile = {};
  for (const t of BERLIN_TEILE.formatToParts(new Date(ms))) {
    if (t.type !== "literal") teile[t.type] = t.value;
  }
  const lokal = Date.UTC(Number(teile.year), Number(teile.month) - 1, Number(teile.day),
    Number(teile.hour), Number(teile.minute), Number(teile.second));
  return lokal - Math.floor(ms / 1000) * 1000;
}

function berlinerTagesbeginnMs(jetztMs) {
  const ms = Number(jetztMs);
  if (!Number.isFinite(ms)) return berlinerTagesbeginnMs(Date.now());
  const teile = {};
  for (const t of BERLIN_TEILE.formatToParts(new Date(ms))) {
    if (t.type !== "literal") teile[t.type] = t.value;
  }
  const ziel = Date.UTC(Number(teile.year), Number(teile.month) - 1, Number(teile.day));
  // Offset zweimal bestimmen (Mitternacht und tatsaechlicher Beginn), damit ein
  // Sommerzeitwechsel am selben Tag den Beginn nicht verschiebt.
  const offsetMitternacht = berlinerOffsetMs(ziel);
  const beginn = ziel - offsetMitternacht;
  const offsetBeginn = berlinerOffsetMs(beginn);
  return offsetBeginn === offsetMitternacht ? beginn : ziel - offsetBeginn;
}

// Reine, SQL-gleiche Kandidatenpruefung — exportiert fuer die Offline-Abnahme der 16
// reparierbaren Fehlerfaelle. Die Datenbank-RPC bleibt die ausfuehrende Wahrheit; diese
// Funktion muss dieselbe Auswahl treffen (Musterabgleich wie bei helmut_abschluss_klasse).
function istWiedervorlageBelegtKandidat(job, {
  typen = WIEDERVORLAGE_BELEGT_TYPEN, muster = WIEDERVORLAGE_BELEGT_MUSTER,
  aelterAlsStunden = WIEDERVORLAGE_BELEGT_STUNDEN, maxWiedervorlagen = WIEDERVORLAGE_MAX,
  jetztMs = Date.now(), tagesbeginnMs = null
} = {}) {
  if (!job || job.status !== "fehlgeschlagen") return false;
  if (Array.isArray(typen) && typen.length && !typen.includes(job.job_type)) return false;
  if (job.dlq === true) return false;
  if ((Number(job.wiedervorlagen) || 0) >= Math.max(0, Number(maxWiedervorlagen) || 0)) return false;
  const ende = Date.parse(job.finished_at);
  if (!Number.isFinite(ende) || ende >= jetztMs - Math.max(0, Number(aelterAlsStunden) || 0) * 3600000) return false;
  // Nur aktueller Tag: Altbestand (auch nur wenige Stunden alt, aber vom Vortag) bleibt aussen.
  const beginn = tagesbeginnMs != null && Number.isFinite(Number(tagesbeginnMs))
    ? Number(tagesbeginnMs) : berlinerTagesbeginnMs(jetztMs);
  if (ende < beginn) return false;
  const text = String(job.last_error || "");
  if (!text) return false;
  return (muster || []).some((m) => {
    // ILIKE = case-insensitiv; `%`/`_` als Platzhalter wie im SQL.
    const re = new RegExp("^" + String(m).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/%/g, ".*").replace(/_/g, ".") + "$", "i");
    return re.test(text);
  });
}

async function wiedervorlageBelegt({ deps = {}, env = process.env, trockenlauf = false } = {}) {
  if (!skalierbarerPfadAktiv(env)) return { uebersprungen: true, grund: "flag-aus" };
  const fn = deps.wiedervorlageBelegt || ((o) => require("./storage").jobQueueWiedervorlageBelegt(o));
  const antwort = await fn({
    typen: WIEDERVORLAGE_BELEGT_TYPEN,
    muster: WIEDERVORLAGE_BELEGT_MUSTER,
    aelterAlsStunden: WIEDERVORLAGE_BELEGT_STUNDEN,
    maxWiedervorlagen: WIEDERVORLAGE_MAX,
    maxZeilen: 200,
    trockenlauf
  }).catch((error) => ({ verfuegbar: false, grund: bereinigeFehler(error) }));
  return { uebersprungen: false, belegt: true, ...antwort,
    max: WIEDERVORLAGE_MAX, stunden: WIEDERVORLAGE_BELEGT_STUNDEN, muster: WIEDERVORLAGE_BELEGT_MUSTER };
}

// --- Betriebsmessung --------------------------------------------------------------------------

// Schwellen: Warnung VOR 24 h, kritisch spaetestens BEI 24 h oder bei einem endgueltigen
// Fehler (Auftrag §11). Keine neue Oberflaeche — eine serverseitige Funktion mit
// strukturierter, testbarer Ausgabe.
const WARN_ALTER_S = 18 * 3600;
const KRITISCH_ALTER_S = 24 * 3600;

// ── WORAUF SICH DIE ALTERSGRENZE BEZIEHT (Korrektursprint 2026-08-12) ──────────────────────
//
// BELEGTER FEHLBEFUND (Production, 2026-08-11 20:04 UTC, Runbook §15.5): der erste Lauf des
// skalierbaren Pfades erzeugte 235 Auftraege, alle wenige Minuten alt, 0 endgueltige Fehler,
// keiner haengend — und `betriebsstatus` meldete `kritisch` mit „aeltester offener Auftrag
// 504 477 s = 5,84 Tage". Die verbindliche Abbruchgrenze §8.2 trat ein, K2/K3 wurden nie
// begonnen. An echter PostgreSQL 16.13 nachgestellt (scripts/jobqueue-alter-datenbank-test.js).
//
// URSACHE: gemessen wurde die FAELLIGKEIT, nicht die WARTEZEIT. `first_due_at` ist die
// fachliche Faelligkeit beim Einreihen und liegt bauartbedingt in der Vergangenheit, sobald
// ein Auftrag in ein bereits laufendes Aktualitaetsfenster faellt (`source-demand.js` streut
// ab Fensterbeginn: „ein bereits faelliger Auftrag bleibt sofort faellig"). Beim
// ARCHIVFENSTER der Personensuchen ist dieses Fenster 7 Tage breit — ein heute erzeugter
// Archivauftrag traegt damit ein bis zu 6,3 Tage altes Quelldatum. In Production waren es
// genau die fuenf `person-archiv`-Auftraege im Fenster `2026-08-06T00Z`; alle 230 uebrigen
// lagen unter 24 h. Die Grenze haette bei JEDEM ersten Lauf in einem laufenden 7-Tage-Fenster
// ausgeloest — sie war strukturell unbrauchbar, nicht nur ungluecklich kalibriert.
//
// ZWEI BEGRIFFE, ab hier ueberall gleich benannt (SQL, App, Runbook):
//   FAELLIGKEITSRUECKSTAND = now - first_due_at
//     „Seit wann WAERE diese Arbeit fachlich faellig gewesen." Bleibt gemeldet — er ist ein
//     echter Datenbefund (OP-15: Personenquellen, die seit Tagen nicht durchlaufen). Er ist
//     aber KEINE Betriebsgrenze, weil ein historisches Quelldatum ihn sofort gross macht.
//   WARTEZEIT              = max(now - max(created_at, first_due_at), 0)
//     „Wie lange wartet dieser Auftrag TATSAECHLICH, seit er bearbeitbar ist." Darauf
//     beziehen sich WARN_ALTER_S und KRITISCH_ALTER_S.
//
// Warum `created_at` und nicht `due_at`: `due_at` verschiebt `helmut_defer_job` bei JEDEM
// Zurueckstellen nach vorn — eine Messung dagegen waere durch Warten loeschbar (belegter
// Fehler 2026-08-08). `created_at` steht fest; ein wirklich alter Auftrag altert also weiter,
// auch nach beliebig vielen Zurueckstellungen und Wiederholungen. `first_due_at` deckelt nach
// oben: ein erst spaeter bearbeitbarer Auftrag wartet jetzt 0 s.
//
// RUECKFALL: liefert die Datenbank die drei Wartezeit-Spalten nicht (Migration 20260812 noch
// nicht angewendet), wird NICHT stillschweigend auf „gruen" gerechnet und auch nicht geraten.
// Dann gilt ausdruecklich der alte, zu strenge Faelligkeitsvertrag — Fehlalarm statt falschem
// Gruen — und `altersvertrag` sagt, welcher Vertrag gemessen hat (CLAUDE.md §4.4).
const ALTERSVERTRAG_WARTEZEIT = "wartezeit";
const ALTERSVERTRAG_ALT = "faelligkeit-alt";

// Ab wann wartet dieser Auftrag wirklich? Eine Funktion, damit App und Attrappe denselben
// Satz benutzen wie die SQL-Fassung in 20260812_jobqueue_altersmessung.sql.
function bearbeitbarAbMs(zeile = {}) {
  const entstanden = Date.parse(zeile.createdAt || zeile.created_at || "");
  const faellig = Date.parse(zeile.firstDueAt || zeile.first_due_at || "");
  const werte = [entstanden, faellig].filter((n) => Number.isFinite(n));
  return werte.length ? Math.max(...werte) : null;
}

function wartezeitS(zeile, jetztMs) {
  const ab = bearbeitbarAbMs(zeile);
  if (ab == null) return 0;              // ohne jede Zeitangabe wird nichts behauptet
  return Math.max(0, (jetztMs - ab) / 1000);
}

// ── WARTESCHLANGENWACHE V2 (Sprint 2026-08-17, Runbook §19.6 Punkt 1 + §26) ────────────────
//
// BELEGTE FEHLBEFUNDE, die dieser Vertrag behebt:
//   * Ausgeschalteter Motor + inerter Bestand meldete `kritisch` („alter-…-ueber-24h"), als
//     laege ein Produktionsfehler vor — dabei holt bei `HELMUT_SCALABLE_PIPELINE=off` niemand
//     die Auftraege ab; die 24-h-Marke ist dort bedeutungslos (Runbook §19.5). Ein
//     ausgeschalteter Pfad darf aber auch NICHT als „gruen" erscheinen: niemand arbeitet.
//     Er bekommt deshalb einen EIGENEN, ehrlichen Zustand: `inaktiv`.
//   * Nach einer Reaktivierung zaehlte die Wartezeit ab `created_at` — ein Auftrag, der
//     nachweislich NICHT ausfuehrbar war (Motor aus), waere allein wegen seines
//     Erstellungsdatums sofort `kritisch` gewesen (die dritte Falle aus §17.7(d)). Die
//     betriebliche Frist beginnt erst, wenn der Auftrag AUSFUEHRBAR wird: der Betreiber
//     erklaert den Aktivierungszeitpunkt in `HELMUT_SCALABLE_PIPELINE_SEIT` (ISO-8601,
//     Teil des Aktivierungsablaufs); die effektive Wartezeit ist dann
//     min(gemessene Wartezeit, jetzt − aktivSeit). OHNE die Variable gilt weiterhin die
//     rohe Wartezeit — Fehlalarm zulaessig, falsches Gruen nie (CLAUDE.md §4.4).
//
// NEUN ZUSTANDSKLASSEN (maschinenlesbar in `zustandsklasse`; `zustand` bleibt die
// Schweregrad-Ampel fuer bestehende Verbraucher — Werte: inaktiv|gruen|warnung|kritisch|
// unbekannt; `inaktiv` ist neu und ueber `statusvertrag: 2` versioniert):
const STATUSVERTRAG_VERSION = 2;
const ZUSTANDSKLASSEN = Object.freeze({
  INAKTIV: "inaktiv-inert",                                  // 1 Motor aus, Bestand bewusst inert
  KEINE_FAELLIGE_ARBEIT: "aktiv-keine-faellige-arbeit",      // 2 Motor an, nichts faellig
  GESUND: "aktiv-gesund",                                    // 3 Motor an, gesunder Abfluss
  VERZOEGERT: "aktiv-verzoegert",                            // 4 Motor an, verzoegerter Abfluss
  FESTGEFAHREN: "aktiv-festgefahren",                        // 5 Motor an, wirklich festgefahren
  LEASE_OHNE_FORTSCHRITT: "aktiv-lease-ohne-fortschritt",    // 6 Lease abgelaufen, Zeile haengt in `laeuft`
  UEBERFAELLIG_TROTZ_ABFLUSS: "aktiv-ueberfaellig-trotz-abfluss", // 7 Verbraucher arbeiten, Altarbeit > 24 h
  ABHAENGIGKEIT: "aktiv-abhaengigkeit-oder-anbietergrenze",  // 8 Schloss/Vorbedingung/Deckel, nicht der Verbraucher
  UNBEKANNT: "unbekannt"                                     // 9 unlesbar/widerspruechlich -> geschlossen blockieren
});
// Jede Klasse traegt die zugehoerige Betreiberaktion — die Meldung sagt, WAS zu tun ist,
// nicht nur, dass etwas ist.
const BETREIBERAKTION = Object.freeze({
  [ZUSTANDSKLASSEN.INAKTIV]: "keine — Bestand ist inert; vor einer Reaktivierung neutralisieren (Runbook §26) und HELMUT_SCALABLE_PIPELINE_SEIT setzen",
  [ZUSTANDSKLASSEN.KEINE_FAELLIGE_ARBEIT]: "keine",
  [ZUSTANDSKLASSEN.GESUND]: "keine",
  [ZUSTANDSKLASSEN.VERZOEGERT]: "beobachten, Ursache klaeren; Stufe halten (Runbook §8.2)",
  [ZUSTANDSKLASSEN.FESTGEFAHREN]: "sofort stoppen und zuruecknehmen (Runbook §7)",
  [ZUSTANDSKLASSEN.LEASE_OHNE_FORTSCHRITT]: "naechsten Slot abwarten (Lease-Wiederaufnahme); wiederholt: Verbraucher pruefen (Runbook §26)",
  [ZUSTANDSKLASSEN.UEBERFAELLIG_TROTZ_ABFLUSS]: "Abflussrate erhoehen oder zuruecknehmen (Runbook §19.4)",
  [ZUSTANDSKLASSEN.ABHAENGIGKEIT]: "Abhaengigkeit/Deckel pruefen (Verstehens-Schloss, Vorbedingungen, KI-Budget, Anbieter) — NICHT den Verbraucher neu starten",
  [ZUSTANDSKLASSEN.UNBEKANNT]: "geschlossen blockieren: keine Weiterlauf- oder Aktivierungsentscheidung auf dieser Messung; Messweg reparieren"
});

// Der erklaerte Aktivierungszeitpunkt. Nur der Betreiber setzt ihn (mit dem Flag zusammen);
// fehlt er, wird konservativ die rohe Wartezeit gemessen. Ein Zeitpunkt in der Zukunft ist
// ein WIDERSPRUCH (Flag an, aber „noch nicht aktiv"?) und blockiert geschlossen.
function motorAktivSeit(env = process.env, jetztMs = Date.now()) {
  const roh = String((env && env.HELMUT_SCALABLE_PIPELINE_SEIT) || "").trim();
  if (!roh) return { seitMs: null, befund: null, widerspruch: false };
  const ms = Date.parse(roh);
  if (!Number.isFinite(ms)) {
    return { seitMs: null, befund: `aktivseit-ungueltig:${roh.slice(0, 40)}`, widerspruch: false };
  }
  if (ms > jetztMs + 60000) {
    return { seitMs: ms, befund: "aktivseit-in-der-zukunft", widerspruch: true };
  }
  return { seitMs: ms, befund: null, widerspruch: false };
}

// Zurueckstellgruende buendeln. REIHENFOLGE TRAEGT: `zeitbudget-deckel` enthaelt „deckel",
// ist aber normales Slotende — Zeitgrenzen werden deshalb VOR den Anbieter-Mustern geprueft.
function klassifiziereZurueckstellgrund(text) {
  const t = String(text || "").toLowerCase();
  if (!t) return "sonstig";
  if (istExternBlockiert(t)) return "extern";
  if (istTitelOnly(t)) return "titel";
  if (/zeitbudget|zeitlimit|slotende/.test(t)) return "slotende";
  if (/budget|deckel|anbieter|quota|rate|429/.test(t)) return "anbietergrenze";
  if (/verstehen-uebersprungen|understanding-locked|vorbedingung-offen|klassengrenze|locked|sperre|schloss/.test(t)) return "abhaengigkeit";
  return "sonstig";
}

async function betriebsstatus({ deps = {}, seitMinuten = 1440, env = process.env } = {}) {
  const metrics = deps.metrics || ((m) => require("./storage").jobQueueMetrics(m));
  const blockierteFn = deps.blockierte || ((o) => require("./storage").jobQueueBlockiert(o));
  const gruendeFn = deps.zurueckgestellte
    || ((o) => require("./storage").jobQueueZurueckgestellteGruende(o));
  const jetztMs = typeof deps.now === "function" ? deps.now() : Date.now();
  const flagAn = skalierbarerPfadAktiv(env);
  const antwort = await metrics(seitMinuten);
  if (!antwort || antwort.verfuegbar === false) {
    return {
      verfuegbar: false,
      grund: (antwort && antwort.grund) || "unbekannt",
      // NICHT "gruen": eine nicht lesbare Warteschlange ist ein unbekannter Zustand,
      // kein gesunder (CLAUDE.md §4.4). Klasse 9: geschlossen blockieren.
      zustand: "unbekannt",
      statusvertrag: STATUSVERTRAG_VERSION,
      zustandsklasse: ZUSTANDSKLASSEN.UNBEKANNT,
      betreiberaktion: BETREIBERAKTION[ZUSTANDSKLASSEN.UNBEKANNT],
      flag: flagAn ? "on" : "off"
    };
  }
  const k = antwort.kennzahlen || {};
  const zahl = (v) => (v == null ? 0 : Number(v));
  const aeltester = zahl(k.aeltester_faelliger_s);
  const maxMandat = zahl(k.max_mandatsalter_s);
  const endgueltigGesamt = zahl(k.endgueltig_fehler);
  const endgueltig = k.endgueltig_fehler_aktuell != null ? zahl(k.endgueltig_fehler_aktuell) : endgueltigGesamt;
  const endgueltigAlt = k.endgueltig_fehler_altbestand != null ? zahl(k.endgueltig_fehler_altbestand) : null;
  const endgueltigExtern = k.endgueltig_fehler_extern != null ? zahl(k.endgueltig_fehler_extern) : 0;
  const endgueltigGesperrt = k.endgueltig_fehler_gesperrt != null ? zahl(k.endgueltig_fehler_gesperrt) : 0;
  const endgueltigAufgeholt = k.endgueltig_fehler_aufgeholt != null ? zahl(k.endgueltig_fehler_aufgeholt) : 0;

  // Liefert die Ablage die Wartezeitsicht? Alle drei Spalten muessen da sein — eine halbe
  // Messung waere schlimmer als die alte, weil niemand saehe, welcher Vertrag gilt.
  const wartezeitVertrag = k.aeltester_offener_s != null
    && k.max_mandatswartezeit_s != null
    && k.ueberfaellige_mandate_wartezeit != null;
  const altersvertrag = wartezeitVertrag ? ALTERSVERTRAG_WARTEZEIT : ALTERSVERTRAG_ALT;

  const wartezeit = zahl(k.aeltester_offener_s);
  const mandatsWartezeit = zahl(k.max_mandatswartezeit_s);
  const wartend = zahl(k.wartend);
  const laufend = zahl(k.laufend);
  const aktiveLeases = zahl(k.aktive_leases);
  const erledigtImZeitraum = zahl(k.erledigt_im_zeitraum);

  // ── KLASSE 9 ZUERST: widerspruechliche Messwerte blockieren GESCHLOSSEN ──────────────────
  // Ein Zaehler, der keiner ist, eine Lease-Zahl groesser als die Laufend-Zahl oder ein
  // erklaerter Aktivierungszeitpunkt in der Zukunft: darauf wird keine Betriebsentscheidung
  // gebaut — weder „gruen" noch „kritisch", sondern `unbekannt` (CLAUDE.md §4.4).
  const aktivSeit = flagAn ? motorAktivSeit(env, jetztMs) : { seitMs: null, befund: null, widerspruch: false };
  const widersprueche = [];
  for (const [name, wert] of [["wartend", wartend], ["laufend", laufend],
    ["aktive_leases", aktiveLeases], ["endgueltig_fehler", endgueltigGesamt],
    ...(k.endgueltig_fehler_aktuell != null ? [["endgueltig_fehler_aktuell", endgueltig]] : []),
    ...(endgueltigAlt != null ? [["endgueltig_fehler_altbestand", endgueltigAlt]] : []),
    ...(k.endgueltig_fehler_extern != null ? [["endgueltig_fehler_extern", endgueltigExtern]] : []),
    ...(k.endgueltig_fehler_gesperrt != null ? [["endgueltig_fehler_gesperrt", endgueltigGesperrt]] : []),
    ["erledigt_im_zeitraum", erledigtImZeitraum]]) {
    if (!Number.isFinite(wert) || wert < 0) widersprueche.push(`${name}:${String(k[name]).slice(0, 20)}`);
  }
  // Auch die Alterswerte muessen Zahlen sein — eine NaN-Wartezeit wuerde sonst alle
  // Schwellenvergleiche still zu `false` machen und saehe aus wie „gruen". Negativ ist nur
  // dort ein Widerspruch, wo die Formel Negatives ausschliesst (Faelligkeits-/Wartezeit-
  // Maxima ueber gefilterte bzw. geklemmte Mengen); `max_mandatsalter_s` DARF negativ sein
  // (ein rein zukuenftig faelliger Bestand — SQL wie Attrappe rechnen `now - first_due_at`).
  for (const feld of ["aeltester_faelliger_s", "aeltester_offener_s",
    "max_mandatswartezeit_s", "ueberfaellige_mandate_wartezeit"]) {
    if (k[feld] != null && (!Number.isFinite(Number(k[feld])) || Number(k[feld]) < 0)) {
      widersprueche.push(`${feld}:${String(k[feld]).slice(0, 20)}`);
    }
  }
  if (k.max_mandatsalter_s != null && !Number.isFinite(Number(k.max_mandatsalter_s))) {
    widersprueche.push(`max_mandatsalter_s:${String(k.max_mandatsalter_s).slice(0, 20)}`);
  }
  if (Number.isFinite(aktiveLeases) && Number.isFinite(laufend) && aktiveLeases > laufend) {
    widersprueche.push("aktive_leases-groesser-laufend");
  }
  if (aktivSeit.widerspruch) widersprueche.push(aktivSeit.befund);
  if (widersprueche.length) {
    return {
      verfuegbar: true,
      flag: flagAn ? "on" : "off",
      zustand: "unbekannt",
      statusvertrag: STATUSVERTRAG_VERSION,
      zustandsklasse: ZUSTANDSKLASSEN.UNBEKANNT,
      betreiberaktion: BETREIBERAKTION[ZUSTANDSKLASSEN.UNBEKANNT],
      befunde: widersprueche.map((w) => `widerspruch:${w}`),
      altersvertrag
    };
  }

  // DIE GRENZE MISST DIE WARTEZEIT (siehe Block oben). Ohne die Migration bleibt der alte,
  // zu strenge Faelligkeitsbezug — sichtbar benannt, nie stillschweigend.
  const rohesAlter = wartezeitVertrag
    ? Math.max(wartezeit, mandatsWartezeit)
    : Math.max(aeltester, maxMandat);
  // EFFEKTIVE WARTEZEIT: die betriebliche Frist beginnt, wenn die Arbeit AUSFUEHRBAR wird.
  // Ein waehrend der Abschaltung entstandener Auftrag zaehlt ab dem erklaerten
  // Aktivierungszeitpunkt, nicht ab seinem Erstellungsdatum (§17.7(d), Vertrag §26).
  let alter = aktivSeit.seitMs != null
    ? Math.min(rohesAlter, Math.max(0, (jetztMs - aktivSeit.seitMs) / 1000))
    : rohesAlter;
  const ueberfaellig = wartezeitVertrag
    ? zahl(k.ueberfaellige_mandate_wartezeit)
    : zahl(k.ueberfaellige_mandate);
  // Abgelaufene Leases: Zeilen, die in `laeuft` stehen, deren Halter sich aber nicht mehr
  // meldet. Am Slotende by design (Wiederaufnahme im naechsten Slot) — aber nie unsichtbar.
  const abgelaufeneLeases = Math.max(0, laufend - aktiveLeases);
  // Faellige Arbeit: gibt es ueberhaupt etwas, das JETZT bearbeitet werden koennte?
  let wartendWirksam = wartend;
  let externWartend = 0, titelWartend = 0, rohesAlterAktiv = null;
  let faelligeArbeit = wartend > 0 && aeltester > 0;

  const befunde = [];
  if (aktivSeit.befund && !aktivSeit.widerspruch) befunde.push(aktivSeit.befund);
  // Abschlussarten (F3, 02.12.2026): gewollt geschlossene und belegt abgeschlossene
  // Auftraege sind KEINE Betriebsfehler. Sie stehen als eigener Befund da, damit die
  // Trennung sichtbar bleibt und nicht als stilles Gruen wirkt. Fehlt die Migration,
  // ist der Wert null = nicht gemessen (keine falsche Null).
  const gewolltGeschlossen = k.gewollt_geschlossen != null ? zahl(k.gewollt_geschlossen) : null;
  const abseitsGeschlossen = k.abseits_geschlossen != null ? zahl(k.abseits_geschlossen) : null;
  // Nur-Titel-Kategorie (03.12.2026): kein Fehler und keine offene Arbeit. `null` heisst
  // Migration fehlt — dann wird nichts behauptet und nichts abgezogen.
  const nurTitel = k.nur_titel != null ? zahl(k.nur_titel) : null;
  if (gewolltGeschlossen != null && gewolltGeschlossen > 0) befunde.push(`gewollt-geschlossen:${gewolltGeschlossen}`);
  if (abseitsGeschlossen != null && abseitsGeschlossen > 0) befunde.push(`abseits-geschlossen:${abseitsGeschlossen}`);
  if (nurTitel != null && nurTitel > 0) befunde.push(`nur-titel:${nurTitel}`);
  if (aktivSeit.seitMs != null && (rohesAlterAktiv != null ? rohesAlterAktiv : rohesAlter) > alter + 1) {
    // Sichtbar machen, dass geklemmt wurde — die rohe Messung bleibt in den Kennzahlen.
    befunde.push(`wartezeit-ab-aktivierung:${Math.round(alter)}s-statt-${Math.round(rohesAlterAktiv != null ? rohesAlterAktiv : rohesAlter)}s`);
  }
  if (!wartezeitVertrag) {
    // Kein falsches Gruen und keine stille Umdeutung: der Betreiber muss sehen, dass hier
    // noch die Faelligkeit gemessen wurde und ein historisches Quelldatum durchschlagen kann.
    befunde.push("altersmessung-alt:migration-20260812-fehlt");
  } else if (maxMandat >= KRITISCH_ALTER_S) {
    // DER FACHLICHE RUECKSTAND BLEIBT SICHTBAR (CLAUDE.md §4.4), aendert aber den
    // Betriebszustand nicht: er sagt „diese Quelle laeuft seit Tagen nicht durch" (OP-15),
    // nicht „die Warteschlange kommt nicht hinterher".
    befunde.push(`faelligkeitsrueckstand:${Math.round(maxMandat)}s-nicht-wartezeit`);
  }

  // DAUERHAFT BLOCKIERTE ARBEIT (Befund O5). Sie steht in KEINER der Kennzahlen oben:
  // `endgueltig_fehler` zaehlt nur das gewaehlte Zeitfenster, und ein Auftrag, der seine
  // Wiedervorlagen aufgebraucht hat, faellt nach ein paar Tagen aus jeder Zeitreihe heraus.
  // Er ist dann unsichtbar — und die Warteschlange meldet „gruen", obwohl Dokumente
  // dauerhaft ungelesen bleiben. Genau das verbietet CLAUDE.md §4.4.
  const blockiert = await blockierteFn({ maxWiedervorlagen: WIEDERVORLAGE_MAX })
    .catch((error) => ({ verfuegbar: false, grund: bereinigeFehler(error) }));
  const dauerhaftBlockiert = blockiert && blockiert.verfuegbar
    ? Number(blockiert.aktuell != null ? blockiert.aktuell : blockiert.blockiert) || 0 : null;
  const dauerhaftBlockiertAlt = blockiert && blockiert.verfuegbar && blockiert.altbestand != null
    ? Number(blockiert.altbestand) || 0 : null;
  const dauerhaftBlockiertExtern = blockiert && blockiert.verfuegbar && blockiert.extern != null
    ? Number(blockiert.extern) || 0 : null;
  const dauerhaftBlockiertGesperrt = blockiert && blockiert.verfuegbar && blockiert.gesperrt != null
    ? Number(blockiert.gesperrt) || 0 : null;

  // ZURUECKSTELLGRUENDE der wartenden Auftraege — unterscheidet „Abhaengigkeit/Deckel" von
  // „Verbraucher festgefahren". Ein Lesefehler ist eine benannte Messluecke, nie ein leeres
  // Ergebnis; die Klassifikation faellt dann auf die strengeren Klassen 4/5/7 zurueck.
  const gruendeRoh = wartend > 0
    ? await gruendeFn({ limit: 1000 }).catch((error) => ({ verfuegbar: false, grund: bereinigeFehler(error) }))
    : { verfuegbar: true, anzahl: 0, texte: [] };
  const nachGrundklasse = { abhaengigkeit: 0, anbietergrenze: 0, slotende: 0, extern: 0, titel: 0, sonstig: 0 };
  if (gruendeRoh && gruendeRoh.verfuegbar) {
    for (const text of gruendeRoh.texte || []) nachGrundklasse[klassifiziereZurueckstellgrund(text)] += 1;
  }
  const blockierendeGruende = nachGrundklasse.abhaengigkeit + nachGrundklasse.anbietergrenze;
  const gruendeVerfuegbar = Boolean(gruendeRoh && gruendeRoh.verfuegbar);
  // `jobQueueZurueckgestellteGruende` liest hoechstens 1.000 Zeilen. Erreicht die Antwort
  // dieses Limit, ist sie eine UNGEORDNETE STICHPROBE — nicht die Verteilung des gesamten
  // Rueckstands. Der alte Code teilte bis zu 1.000 gelesene Gruende durch `wartend` und
  // traf daraus eine globale Ursachenentscheidung. Bei groesserem Rueckstand war der Wert
  // weder ein Stichprobenanteil noch ein Gesamtanteil. Nur eine nachweislich vollstaendige
  // Lesung darf deshalb die Zustandsklasse bestimmen; die Stichprobe bleibt separat sichtbar.
  const gruendeVollstaendig = gruendeVerfuegbar && (!gruendeRoh || gruendeRoh.vollstaendig !== false);
  // Wartende Rechte-/Themenfaelle und Nur-Titel-Zeilen sind sichtbar, aber keine
  // handlungsbeduerftige Warteschlangenarbeit. Die Altersgrenze misst daher nur die
  // aktiven Wartenden; ohne vollstaendige Zeilenliste bleibt die bisherige Messung.
  if (gruendeVollstaendig && Array.isArray(gruendeRoh?.eintraege)) {
    externWartend = nachGrundklasse.extern;
    titelWartend = nachGrundklasse.titel;
    wartendWirksam = 0;
    let aeltesterAktiv = 0;
    for (const e of gruendeRoh.eintraege) {
      const text = String(e?.text || "");
      if (istExternBlockiert(text) || istTitelOnly(text)) continue;
      wartendWirksam += 1;
      const basis = Math.max(Date.parse(e?.erstellt || "") || 0, Date.parse(e?.faellig || "") || 0);
      if (basis > 0) aeltesterAktiv = Math.max(aeltesterAktiv, (jetztMs - basis) / 1000);
    }
    rohesAlterAktiv = Math.max(0, aeltesterAktiv);
    alter = aktivSeit.seitMs != null
      ? Math.min(rohesAlterAktiv, Math.max(0, (jetztMs - aktivSeit.seitMs) / 1000))
      : rohesAlterAktiv;
    faelligeArbeit = wartendWirksam > 0 && (aeltester > 0 || alter > 0);
  }
  if (endgueltigAlt != null && endgueltigAlt > 0) befunde.push(`endgueltige-fehler-altbestand:${endgueltigAlt}`);
  if (endgueltigExtern > 0) befunde.push(`endgueltige-fehler-extern:${endgueltigExtern}`);
  if (endgueltigGesperrt > 0) befunde.push(`endgueltige-fehler-gesperrt:${endgueltigGesperrt}`);
  if (endgueltigAufgeholt > 0) befunde.push(`endgueltige-fehler-aufgeholt:${endgueltigAufgeholt}`);
  if (externWartend > 0) befunde.push(`extern-blockiert:${externWartend}`);
  if (dauerhaftBlockiertAlt != null && dauerhaftBlockiertAlt > 0)
    befunde.push(`dauerhaft-blockiert-altbestand:${dauerhaftBlockiertAlt}`);
  if (dauerhaftBlockiertExtern != null && dauerhaftBlockiertExtern > 0)
    befunde.push(`dauerhaft-blockiert-extern:${dauerhaftBlockiertExtern}`);
  if (dauerhaftBlockiertGesperrt != null && dauerhaftBlockiertGesperrt > 0)
    befunde.push(`dauerhaft-blockiert-gesperrt:${dauerhaftBlockiertGesperrt}`);
  const gruendeGelesen = gruendeVerfuegbar
    ? (Number.isFinite(Number(gruendeRoh.gelesen)) ? Number(gruendeRoh.gelesen) : (gruendeRoh.texte || []).length)
    : null;
  const anteilBlockierend = gruendeVollstaendig
    ? (wartendWirksam > 0 ? blockierendeGruende / wartendWirksam : 0)
    : null;
  // Auch innerhalb der Stichprobe ist der Nenner die Zahl ALLER gelesenen Zeilen.
  // `texte` enthaelt nur nicht-leere Werte; ein leerer technischer Fehlerwert darf den Anteil
  // blockierender Gruende nicht kuenstlich erhoehen.
  const anteilBlockierendStichprobe = gruendeVerfuegbar
    ? (gruendeGelesen > 0 ? blockierendeGruende / gruendeGelesen : 0)
    : null;
  const blockierendeGruendeDominieren = gruendeVollstaendig && anteilBlockierend >= 0.5;

  // ── KLASSENENTSCHEID (erste zutreffende Regel gewinnt) UND SCHWEREGRAD-AMPEL ─────────────
  // Der Schweregrad bleibt fuer Klassen 3–8 EXAKT der bisherige Vertrag (18 h Warnung,
  // 24 h kritisch, endgueltige Fehler kritisch, dauerhaft Blockierte kritisch) — ein echter
  // Rueckstau wird durch V2 NIE verharmlost. Neu ist ausschliesslich: `inaktiv` statt
  // fataler Fehlmeldung bei ausgeschaltetem Motor, die Aktivierungsklemme oben und die
  // Diagnoseklasse mit Betreiberaktion.
  let zustand;
  let zustandsklasse;
  if (!flagAn) {
    // KLASSE 1: bewusst inert. NICHT gruen (niemand arbeitet) und NICHT kritisch (die
    // 24-h-Marke ist ohne Verbraucher bedeutungslos, Runbook §19.5). Alles bleibt sichtbar.
    zustandsklasse = ZUSTANDSKLASSEN.INAKTIV;
    zustand = "inaktiv";
    const bestand = wartend + laufend;
    befunde.unshift(`inert-bestand:${bestand}`);
    if (laufend > 0) befunde.push(`inert-restarbeit:${laufend}`);
    if (endgueltig > 0) befunde.push(`endgueltige-fehler:${endgueltig}`);
    if (dauerhaftBlockiert != null && dauerhaftBlockiert > 0) befunde.push(`dauerhaft-blockiert:${dauerhaftBlockiert}`);
  } else {
    zustand = "gruen";
    if (endgueltig > 0) { zustand = "kritisch"; befunde.push(`endgueltige-fehler:${endgueltig}`); }
    if (alter >= KRITISCH_ALTER_S) { zustand = "kritisch"; befunde.push(`alter-${Math.round(alter)}s-ueber-24h`); }
    else if (alter >= WARN_ALTER_S) { if (zustand !== "kritisch") zustand = "warnung"; befunde.push(`alter-${Math.round(alter)}s-naehert-24h`); }
    if (ueberfaellig > 0) {
      if (zustand === "gruen") zustand = "warnung";
      befunde.push(`ueberfaellige-mandate:${ueberfaellig}`);
    }
    if (dauerhaftBlockiert != null && dauerhaftBlockiert > 0) {
      zustand = "kritisch";
      befunde.push(`dauerhaft-blockiert:${dauerhaftBlockiert}`);
    }
    if (abgelaufeneLeases > 0) {
      if (zustand === "gruen") zustand = "warnung";
      befunde.push(`leases-abgelaufen:${abgelaufeneLeases}`);
    }
    // Eine Messluecke ist keine gruene Zusage: ohne Blockierten-Sicht hoechstens `warnung`.
    if (dauerhaftBlockiert == null) {
      if (zustand === "gruen") zustand = "warnung";
      befunde.push(`blockierte-unbekannt:${(blockiert && blockiert.grund) || "unbekannt"}`);
    }
    if (!gruendeVerfuegbar && wartend > 0) {
      befunde.push(`zurueckstellgruende-unbekannt:${(gruendeRoh && gruendeRoh.grund) || "unbekannt"}`);
    } else if (!gruendeVollstaendig && wartend > 0) {
      befunde.push(`zurueckstellgruende-stichprobe:${gruendeGelesen}-von-${wartend}`);
    }

    if (dauerhaftBlockiert != null && dauerhaftBlockiert > 0) {
      zustandsklasse = ZUSTANDSKLASSEN.ABHAENGIGKEIT;                        // Klasse 8
    } else if (endgueltig > 0) {
      zustandsklasse = ZUSTANDSKLASSEN.FESTGEFAHREN;                         // Klasse 5
    } else if (alter >= KRITISCH_ALTER_S) {
      if (blockierendeGruendeDominieren) {
        zustandsklasse = ZUSTANDSKLASSEN.ABHAENGIGKEIT;                      // Klasse 8
      } else if (erledigtImZeitraum > 0) {
        zustandsklasse = ZUSTANDSKLASSEN.UEBERFAELLIG_TROTZ_ABFLUSS;         // Klasse 7
      } else {
        zustandsklasse = ZUSTANDSKLASSEN.FESTGEFAHREN;                       // Klasse 5
      }
    } else if (abgelaufeneLeases > 0) {
      zustandsklasse = ZUSTANDSKLASSEN.LEASE_OHNE_FORTSCHRITT;               // Klasse 6
    } else if (alter >= WARN_ALTER_S || ueberfaellig > 0) {
      zustandsklasse = blockierendeGruendeDominieren
        ? ZUSTANDSKLASSEN.ABHAENGIGKEIT                                      // Klasse 8
        : ZUSTANDSKLASSEN.VERZOEGERT;                                        // Klasse 4
    } else if (laufend === 0 && (wartendWirksam === 0 || !faelligeArbeit)) {
      zustandsklasse = ZUSTANDSKLASSEN.KEINE_FAELLIGE_ARBEIT;                // Klasse 2
    } else {
      zustandsklasse = ZUSTANDSKLASSEN.GESUND;                               // Klasse 3
    }
  }

  return {
    verfuegbar: true,
    flag: flagAn ? "on" : "off",
    zustand,
    // Der maschinenlesbare Vertrag V2: Diagnoseklasse + zugehoerige Betreiberaktion.
    statusvertrag: STATUSVERTRAG_VERSION,
    zustandsklasse,
    betreiberaktion: BETREIBERAKTION[zustandsklasse],
    befunde,
    // Welcher Altersbegriff hat hier gemessen? Steht IMMER dabei, damit eine Meldung nie
    // mehr behauptet, als die Ablage traegt (CLAUDE.md §4.10).
    altersvertrag,
    motor: {
      aktiv: flagAn,
      aktivSeit: aktivSeit.seitMs != null ? new Date(aktivSeit.seitMs).toISOString() : null
    },
    blockiert: blockiert && blockiert.verfuegbar
      ? { anzahl: Number(blockiert.blockiert) || 0,
        aktuell: blockiert.aktuell == null ? null : Number(blockiert.aktuell) || 0,
        altbestand: blockiert.altbestand == null ? null : Number(blockiert.altbestand) || 0,
        extern: blockiert.extern == null ? null : Number(blockiert.extern) || 0,
        gesperrt: blockiert.gesperrt == null ? null : Number(blockiert.gesperrt) || 0,
        nachTyp: blockiert.nachTyp || {}, aeltester: blockiert.aeltester || null,
        bewusstGeschlossen: blockiert.bewusstGeschlossen ?? null }
      : { anzahl: null, grund: (blockiert && blockiert.grund) || "unbekannt" },
    zurueckgestellt: gruendeVerfuegbar
      ? {
        verfuegbar: true,
        nachGrundklasse,
        // Gesamtanteil nur bei vollstaendiger Lesung; `null` ist eine Messgrenze, nicht 0.
        anteilBlockierend: anteilBlockierend == null ? null : Math.round(anteilBlockierend * 100) / 100,
        // Die Verteilung INNERHALB der Stichprobe ist weiterhin nuetzliche Diagnose, aber
        // der Feldname verhindert, dass sie als Anteil des ganzen Rueckstands gelesen wird.
        anteilBlockierendStichprobe: anteilBlockierendStichprobe == null
          ? null : Math.round(anteilBlockierendStichprobe * 100) / 100,
        messumfang: {
          gelesen: gruendeGelesen,
          limit: Number.isFinite(Number(gruendeRoh.limit)) ? Number(gruendeRoh.limit) : null,
          rueckstand: wartend,
          vollstaendig: gruendeVollstaendig
        }
      }
      : { verfuegbar: false, grund: (gruendeRoh && gruendeRoh.grund) || "unbekannt" },
    kennzahlen: {
      wartend: zahl(k.wartend),
      wartendAktuell: wartendWirksam,
      wartendExternBlockiert: externWartend,
      wartendNurTitel: titelWartend,
      laufend: zahl(k.laufend),
      aktiveLeases: zahl(k.aktive_leases),
      aeltesterFaelligerS: aeltester,
      erledigtImZeitraum: zahl(k.erledigt_im_zeitraum),
      fehlgeschlagenGesamt: zahl(k.fehlgeschlagen_gesamt),
      endgueltigFehler: endgueltigGesamt,
      endgueltigFehlerAktuell: endgueltig,
      endgueltigFehlerAltbestand: endgueltigAlt,
      endgueltigFehlerExtern: endgueltigExtern,
      endgueltigFehlerGesperrt: endgueltigGesperrt,
      // Quellenausfälle, deren Quelle später wieder vollständig gelesen wurde: Historie, keine offene Störung.
      endgueltigFehlerAufgeholt: endgueltigAufgeholt,
      // Abschlussarten (F3): bewusst beendet bzw. belegt abgeschlossen — kein Betriebsfehler.
      // null heisst: Migration fehlt, nicht 0.
      gewolltGeschlossen,
      abseitsGeschlossen,
      nurTitel,
      wiederholungen: zahl(k.wiederholungen),
      mittlereDauerS: zahl(k.mittlere_dauer_s),
      durchsatzProStunde: zahl(k.durchsatz_pro_stunde),
      // FAELLIGKEITSSICHT (unveraendert, weiter gemeldet, NICHT mehr die Grenze):
      ueberfaelligeMandate: zahl(k.ueberfaellige_mandate),
      maxMandatsalterS: maxMandat,
      // WARTEZEITSICHT (2026-08-12) — hierauf beziehen sich die Schwellen. `null` heisst
      // ausdruecklich „nicht gemessen" (Migration fehlt), nicht „0".
      aeltesterOffenerS: wartezeitVertrag ? wartezeit : null,
      maxMandatswartezeitS: wartezeitVertrag ? mandatsWartezeit : null,
      ueberfaelligeMandateWartezeit: wartezeitVertrag ? zahl(k.ueberfaellige_mandate_wartezeit) : null,
      // Der Wert, gegen den WARN_ALTER_S/KRITISCH_ALTER_S tatsaechlich geprueft wurden —
      // seit V2 die EFFEKTIVE Wartezeit (ab Ausfuehrbarkeit, s. `HELMUT_SCALABLE_PIPELINE_SEIT`).
      gemessenesAlterS: alter,
      // Die ungekappte Messung bleibt daneben stehen (kein Wert verschwindet).
      rohesAlterS: rohesAlter,
      // Zeilen in `laeuft`, deren Lease abgelaufen ist (Halter meldet sich nicht mehr).
      abgelaufeneLeases,
      nachTyp: k.nach_typ || {},
      nachStatus: k.nach_status || {},
      // Geschaetzte Kapazitaetsreserve: wie oft passt der Rueckstand in das, was im
      // Zeitraum tatsaechlich geschafft wurde? null = noch keine Messgrundlage.
      // Ausdruecklich eine SCHAETZUNG aus beobachtetem Durchsatz, keine Zusage.
      kapazitaetsreserveFaktor: zahl(k.erledigt_im_zeitraum) > 0 && zahl(k.wartend) > 0
        ? Math.round((zahl(k.erledigt_im_zeitraum) / zahl(k.wartend)) * 100) / 100
        : (zahl(k.wartend) === 0 ? null : 0)
    },
    schwellen: {
      warnungAlterS: WARN_ALTER_S,
      kritischAlterS: KRITISCH_ALTER_S,
      // Der Bezugspunkt gehoert zur Schwelle. Ohne ihn ist „24 h" zweideutig — genau die
      // Zweideutigkeit, die den Fehlbefund vom 2026-08-11 erzeugt hat.
      bezug: wartezeitVertrag ? "wartezeit-ab-bearbeitbarkeit" : "faelligkeit-first-due-at"
    }
  };
}

module.exports = {
  MORGENBERICHT_PRIORITAET,
  fuehreAuftragAus,
  leereAuftragsBilanz,
  skalierbarerPfadAktiv,
  waehleVerarbeitungspfad,
  // Relevanzfenster (Betreiberentscheidung 29.11.2026): reine Entscheidung, ohne Modelle.
  relevanzAbschluss,
  belegeAbgewieseneDipFassung,
  // Fuenfter Auftragstyp (E1, 2026-08-09):
  narrativFlagAktiv,
  narrativUeberWarteschlange,
  planeArbeit,
  setzePlanungFort,
  enthalteneFenster,
  mandatsKennungVon,
  // Befund R2 (Abschlussreview PR #236): Tagesplan ohne Planung, fuer den Narrativslot.
  tagesplanFuerLauf,
  arbeite,
  einzelArtikelAuftrag,
  betriebsstatus,
  workerDeps,
  normalisiereAuftrag,
  // OP-30/O1–O5 (Sprint Aktivierungsreife 2026-08-09):
  globalerTagesdeckel,
  wiedervorlage,
  wiedervorlageBelegt,
  istWiedervorlageBelegtKandidat,
  berlinerTagesbeginnMs,
  WIEDERVORLAGE_BELEGT_TYPEN,
  WIEDERVORLAGE_BELEGT_MUSTER,
  WIEDERVORLAGE_BELEGT_STUNDEN,
  BUDGET_MAX_WARTE_MS,
  artikelFristen,
  verstehensFristAusgang,
  WIEDERVORLAGE_STUNDEN,
  WIEDERVORLAGE_MAX,
  WIEDERVORLAGE_TYPEN,
  // exportiert fuer Vertragstests:
  bereinigeFehler,
  istEndgueltig,
  backoffMs,
  mitZeitgrenze,
  AUFTRAG_MAX_MS,
  // Kapazitaetssprint 2026-08-09: eigene, nur SENKENDE Zeitgrenze je Aufgabentyp.
  TYP_ZEITGRENZE_MS,
  typZeitgrenze,
  HANDLER,
  WARN_ALTER_S,
  KRITISCH_ALTER_S,
  // Altersmessung (Korrektursprint 2026-08-12): eine Formel fuer App, Attrappe und Tests.
  ALTERSVERTRAG_WARTEZEIT,
  ALTERSVERTRAG_ALT,
  bearbeitbarAbMs,
  wartezeitS,
  // NEU in diesem Sprint (V3-Anbindung + Budget), exportiert fuer Vertragstests:
  budgetFairnessAktiv,
  budgetAdapter,
  vorbedingungOffen,
  VORBEDINGUNGEN,
  VORBEDINGUNG_WARTE_MS,
  VORBEDINGUNG_MAX_WARTE_MS,
  BUDGET_WARTE_MS,
  quellenAbschlussWarteMs,
  UNDERSTANDING_BUENDEL,
  buendelHash,
  // Abschlussreview 2026-08-08: exportiert, damit die Kennungswahrheit
  // (`rd-<inhaltsfingerabdruck>` statt Blob-`raw-…`) direkt pruefbar ist.
  rohdokumentKennungen,
  // OP-30-Zielarchitektur (2026-08-13): Enqueue-Weiche + verteilte Klassengrenzen,
  // exportiert fuer Vertrags-, Datenbank- und Mutationstests.
  standardEnqueue,
  klassenGrenzenAktiv,
  klassenMax,
  klassenAdapter,
  KLASSEN_STANDARD,
  // Warteschlangenwache V2 (2026-08-17): neun Zustandsklassen, Betreiberaktionen,
  // erklaerter Aktivierungszeitpunkt und Grundklassifikation — exportiert fuer Vertragstests.
  STATUSVERTRAG_VERSION,
  ZUSTANDSKLASSEN,
  BETREIBERAKTION,
  motorAktivSeit,
  klassifiziereZurueckstellgrund
};
