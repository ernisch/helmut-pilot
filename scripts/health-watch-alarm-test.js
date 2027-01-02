"use strict";

// Alarmzustellung der Health Watch: Altbestand und neue Störungen getrennt, keine Wiederholungen,
// nichts verschwiegen. Kein echtes Netz, keine Datenbank, kein Modell.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");
const M = require("../lib/helmut/betriebsmonitor");
const A = require("../lib/helmut/betriebsalarm");
const B = M.BEFUNDE;
const URL_ZIEL = "https://alarm.example.com/hook";
const env = { HELMUT_MONITORING_WEBHOOK_URL: URL_ZIEL };
const ALT = [B.casOffen, B.terminal, B.queueKritisch];

function welt({ modus = "betrieb", antwort = () => ({ ok: true, status: 200 }), umgebung = env } = {}) {
  const w = { stand: null, gesendet: [], neueFaelle: {}, abfragen: [] };
  w.lauf = async (zeit, befunde) => {
    const r = await A.verarbeite({ modus, befunde, stand: w.stand && JSON.parse(JSON.stringify(w.stand)),
      jetzt: new Date(zeit), env: umgebung, sleep: async () => {},
      zaehle: async (code, fenster) => {
        w.abfragen.push({ code, ...fenster });
        // Zeitpunkte neuer Zeilen, gezählt wie in der Datenbank im Fenster (seit, bis].
        const wert = w.neueFaelle[code] ?? [];
        if (wert instanceof Error) throw wert;
        return { gekappt: false, anzahl: wert.filter(z => Date.parse(z) > fenster.seitMs && Date.parse(z) <= fenster.bisMs).length };
      },
      bestandslesung: async () => ({ [B.terminal]: { altbestand: 2541, aktuell: 0, gesperrt: 0, extern: 0 }, [B.casOffen]: 330 }),
      fetch: async (ziel, opts) => {
        assert.equal(ziel, URL_ZIEL);
        const res = antwort();
        if (res.ok) w.gesendet.push(JSON.parse(opts.body));
        return res;
      } });
    w.stand = r.stand;
    return r;
  };
  return w;
}

test("Altbestand löst keinen Alarm aus, steht aber täglich vollständig im Tagesstand", async () => {
  const w = welt();
  for (const zeit of ["2026-12-22T01:12:00Z", "2026-12-22T01:42:00Z", "2026-12-22T07:42:00Z"])
    assert.equal((await w.lauf(zeit, ALT)).art, null);
  assert.equal((await w.lauf("2026-12-22T08:12:00Z", ALT)).art, "tagesstand");
  for (const zeit of ["2026-12-22T08:42:00Z", "2026-12-22T20:12:00Z", "2026-12-22T23:12:00Z"])
    assert.equal((await w.lauf(zeit, ALT)).art, null);
  assert.equal((await w.lauf("2026-12-23T08:12:00Z", ALT)).art, "tagesstand");
  assert.equal(w.gesendet.length, 2);
  const [nachricht] = w.gesendet;
  assert.equal(nachricht.ok, false, "Offene Altfehler sind kein Grün");
  assert.equal(nachricht.event_type, "status");
  assert.equal(nachricht.state, "bekannte-befunde");
  assert.deepEqual(nachricht.healthBlockers, []);
  assert.deepEqual(nachricht.healthWarnings, [...ALT].sort());
  assert.match(nachricht.text, /2541 historisch/);
  assert.match(nachricht.text, /330 insgesamt offen/);
});

test("Der echte Alarmtext trennt Endfehlerbestand und Zustellzeitraum auch am Berliner Tageswechsel", async t => {
  const storage = require("../lib/helmut/storage");
  let queue = { verfuegbar: true, kennzahlen: { endgueltig_fehler: 2577, endgueltig_fehler_altbestand: 2575,
    endgueltig_fehler_aktuell: 1, endgueltig_fehler_gesperrt: 1, endgueltig_fehler_extern: 0 } };
  t.mock.method(storage, "jobQueueMetrics", async () => queue);
  t.mock.method(storage, "verstehenKennzahlen", async () => null);
  let antwort = [];
  const alt = historischeFehler(2575);
  t.mock.method(storage, "supabaseRequest", async pfad => {
    const filter = new URL(pfad, "https://example.invalid").searchParams;
    if (!filter.get("finished_at")?.startsWith("lt.")) return antwort;
    const cursor = filter.get("id")?.slice(3) || "";
    return alt.filter(z => z.id > cursor).slice(0, 1000);
  });
  const gesendet = [];
  const lauf = (zeit, stand) => A.verarbeite({ modus: "betrieb", befunde: [B.terminal], stand,
    jetzt: new Date(zeit), env, sleep: async () => {},
    fetch: async (ziel, opts) => {
      assert.equal(ziel, URL_ZIEL);
      gesendet.push(JSON.parse(opts.body));
      return { ok: true, status: 200 };
    } });
  const vorher = await lauf("2026-12-26T22:42:00Z");
  assert.equal((await lauf("2026-12-27T08:12:00Z", vorher.stand)).art, "tagesstand");
  const status = gesendet.at(-1);
  assert.equal(status.state, "bekannte-befunde");
  assert.equal(status.severity, "hinweis");
  assert.deepEqual(status.healthBlockers, []);
  assert.deepEqual(status.healthWarnings, [B.terminal]);
  assert.match(status.text, /Schon bekannte Befunde:\n🟡 Aufgaben sind endgültig gescheitert/);
  assert.match(status.text, /2575 historisch, 1 noch zu prüfen, 1 gesperrt/);
  assert.match(status.text, /0 neu seit 26\.12\.26, 23:40 Uhr \(bis 27\.12\.26, 09:10 Uhr\)/);
  assert.doesNotMatch(status.text, /Schon bekannt und weiter offen|2577 insgesamt offen|Heute nichts Eiliges/);

  queue = { verfuegbar: false, grund: "terminale-klassen-unbestaetigt" };
  antwort = Array.from({ length: 1000 }, () => ({ last_error: "artikel-abseits: synthetisch" }));
  const unsicher = await lauf("2026-12-28T08:12:00Z", vorher.stand);
  assert.match(gesendet.at(-1).text, /neue Fälle nicht zählbar, Bestand nicht bestätigt/);
  assert.doesNotMatch(gesendet.at(-1).text, /0 neu|insgesamt offen/);

  assert.equal((await lauf("2026-12-29T08:12:00Z", unsicher.stand)).art, "tagesstand");
  const unbestaetigterTagesstand = gesendet.at(-1);
  assert.equal(unbestaetigterTagesstand.state, "bekannte-befunde");
  assert.equal(unbestaetigterTagesstand.severity, "hinweis");
  assert.deepEqual(unbestaetigterTagesstand.healthBlockers, []);
  assert.deepEqual(unbestaetigterTagesstand.healthWarnings, [B.terminal, A.ZAEHLUNG_OFFEN]);
  assert.match(unbestaetigterTagesstand.text, /Was tun\?\nDer Stand der endgültigen Fehler ist unbestätigt\. Bitte lass ihn prüfen\./);
  assert.doesNotMatch(unbestaetigterTagesstand.text, /Heute nichts Eiliges/);
});

function historischeFehler(anzahl) {
  return Array.from({ length: anzahl }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    attempts: 2, max_attempts: 2, last_error: "quellenauftrag-fehlgeschlagen"
  }));
}

test("Eine Wiedervorlage zwischen Gesamt- und Detailabruf macht jüngere Abschlüsse nicht historisch", async t => {
  const storage = require("../lib/helmut/storage");
  const { HISTORISCHER_STAND_BIS } = require("../lib/helmut/befundklassen");
  for (const [name, wert] of Object.entries({
    SUPABASE_URL: "https://example.invalid", SUPABASE_SERVICE_ROLE_KEY: "synthetisch"
  })) {
    const vorher = process.env[name];
    process.env[name] = wert;
    t.after(() => {
      if (vorher === undefined) delete process.env[name];
      else process.env[name] = vorher;
    });
  }
  t.mock.method(storage, "verstehenKennzahlen", async () => null);
  const alt = historischeFehler(2577);
  alt[10].last_error = "artikel-abseits: synthetisch";
  alt[1500].attempts = 1;
  const juenger = historischeFehler(2);
  let wiedervorlage = false, gesamtGelesen = false;
  const seiten = [];
  t.mock.method(globalThis, "fetch", async (ziel, opts) => {
    const url = new URL(ziel);
    assert.equal(url.origin, "https://example.invalid");
    if (url.pathname === "/rest/v1/rpc/helmut_job_metrics") {
      assert.equal(opts.method, "POST");
      gesamtGelesen = true;
      const gesamt = 2575 + (wiedervorlage ? 1 : 2);
      wiedervorlage = true;
      return Response.json([{ endgueltig_fehler: gesamt }]);
    }
    assert.equal(url.pathname, "/rest/v1/helmut_jobs");
    assert.equal(opts.method || "GET", "GET");
    assert.equal(url.searchParams.get("status"), "eq.fehlgeschlagen");
    switch (url.searchParams.get("finished_at")) {
      case "gte." + HISTORISCHER_STAND_BIS:
        assert(wiedervorlage, "Die Wiedervorlage liegt zwischen Gesamt- und Detailabruf");
        return Response.json(juenger.slice(1));
      case "lt." + HISTORISCHER_STAND_BIS: {
        assert.equal(url.searchParams.get("order"), "id.asc");
        assert.equal(url.searchParams.get("limit"), "1000");
        const cursor = url.searchParams.get("id")?.slice(3) || "";
        const seite = alt.filter(z => z.id > cursor).slice(0, 1000);
        seiten.push(seite.length);
        return Response.json(seite);
      }
      default:
        return Response.json([]);
    }
  });
  let meldung;
  const result = await A.verarbeite({ modus: "betrieb", befunde: [B.terminal],
    jetzt: new Date("2026-12-27T08:12:00Z"), env, sleep: async () => {},
    fetch: async (ziel, opts) => {
      assert.equal(ziel, URL_ZIEL);
      meldung = JSON.parse(opts.body);
      return { ok: true, status: 200 };
    } });
  assert(gesamtGelesen && wiedervorlage);
  assert.equal(result.art, "tagesstand");
  assert.match(meldung.text, /2575 historisch, 1 noch zu prüfen/);
  assert.doesNotMatch(meldung.text, /2576 historisch/);
  assert.deepEqual(seiten, [1000, 1000, 577, 0]);

  const ausgeschieden = historischeFehler(3001).slice(alt.length);
  for (const zeile of ausgeschieden) zeile.last_error = "titel-only: synthetisch";
  alt.push(...ausgeschieden);
  seiten.length = 0;
  assert.equal((await A.verarbeite({ modus: "betrieb", befunde: [B.terminal], stand: result.stand,
    jetzt: new Date("2026-12-28T08:12:00Z"), sende: async report => {
      meldung = report;
      return { sent: true };
    } })).art, "tagesstand");
  assert.deepEqual(seiten, [1000, 1000, 1000, 1]);
  assert.match(meldung.text, /historischer Bestand nicht bestätigt, 1 noch zu prüfen, 0 gesperrt, 0 extern blockiert/);
  assert.doesNotMatch(meldung.text, /\d+ historisch|Heute nichts Eiliges/);
});

test("Jeder neue kritische Fall meldet sich sofort, auch nach einem Alarm am selben Tag, und nur einmal", async () => {
  const w = welt();
  const faelle = w.neueFaelle[B.terminal] = [];
  await w.lauf("2026-12-22T08:12:00Z", ALT);
  faelle.push("2026-12-22T09:00:00Z", "2026-12-22T09:01:00Z", "2026-12-22T09:02:00Z");
  assert.deepEqual((await w.lauf("2026-12-22T09:12:00Z", ALT)).neu, [B.terminal]);
  const alarm = w.gesendet.at(-1);
  assert.equal(alarm.event_type, "alarm");
  assert.equal(alarm.state, "neue-stoerung"); assert.equal(alarm.severity, "kritisch");
  assert.deepEqual(alarm.healthBlockers, [B.terminal]);
  assert.deepEqual(alarm.healthWarnings, [B.casOffen, B.queueKritisch].sort(), "Bekanntes bleibt genannt");
  assert.match(alarm.text, /🔴 Aufgaben sind endgültig gescheitert \(3 neu seit 22\.12\.26, 09:10 Uhr \(bis 22\.12\.26, 10:10 Uhr\), 2541 historisch/);

  // Dieselben Fälle: keine Wiederholung.
  for (const zeit of ["2026-12-22T09:42:00Z", "2026-12-22T10:12:00Z"]) assert.equal((await w.lauf(zeit, ALT)).art, null);
  assert.equal(w.gesendet.length, 2);

  // Ein weiterer Fall am selben Tag: sofort, mit eigener Ereigniskennung für den Empfänger.
  faelle.push("2026-12-22T10:30:00Z");
  assert.deepEqual((await w.lauf("2026-12-22T10:42:00Z", ALT)).neu, [B.terminal]);
  assert.match(w.gesendet.at(-1).text, /gescheitert \(1 neu/);
  assert.notEqual(w.gesendet.at(-1).event_id, alarm.event_id);

  // Eine andere Störung meldet sich ebenfalls sofort und einzeln.
  assert.deepEqual((await w.lauf("2026-12-22T11:12:00Z", [...ALT, B.laufAlt])).neu, [B.laufAlt]);
  // Ein Fall kurz vor dem Lauf fällt nicht zwischen zwei Fenster.
  faelle.push("2026-12-22T11:41:00Z");
  assert.equal((await w.lauf("2026-12-22T11:42:00Z", [...ALT, B.laufAlt])).art, null);
  assert.deepEqual((await w.lauf("2026-12-22T12:12:00Z", [...ALT, B.laufAlt])).neu, [B.terminal]);
  const gemeldet = w.gesendet.flatMap(n => /endgültig gescheitert \((\d+) neu/.exec(n.text)?.[1] ?? []).map(Number);
  assert.equal(gemeldet.reduce((a, b) => a + b, 0), faelle.length, "jeder Fall genau einmal gemeldet");
});

test("Alte Startquittung vom 27.12. belegt keine Aussage über tatsächlich gelesene Quellen", async () => {
  // Vorfall 23:42 Berlin: letzter belegter Abschluss 22:00:19, nächste Startchance 23:45.
  // Nur die Zeiten sind dem Vorfall entnommen. Startsekunde und Zeilen sind synthetisch.
  const jetzt = "2026-12-27T22:42:00Z";
  const beobachte = async (start, ende) => M.lese({
    now: new Date(jetzt),
    storage: {
      verstehenKennzahlen: async () => ({ verfuegbar: true, zustaende: [] }),
      readAuthStore: async () => ({ systemErrors: [] }),
      supabaseRequest: async () => []
    },
    leseQueue: async () => ({
      verfuegbar: true, motor: { aktiv: true }, zustand: "kritisch",
      kennzahlen: { abgelaufeneLeases: 0, endgueltigFehler: 1, endgueltigFehlerAktuell: 1 },
      blockiert: { anzahl: 0, aktuell: 0 }
    }),
    leseLauf: async () => ({ ok: true, laeufe: {
      "warteschlange-crawl": {
        startedAt: start, createdAt: ende,
        status: "success", abschlussUnauffaellig: true
      },
      "warteschlange-pipeline": null
    } })
  });
  const alt = await beobachte("2026-12-27T21:00:00Z", "2026-12-27T21:00:19Z");
  assert.deepEqual(alt.befunde, [B.terminal, B.laufAlt, B.queueKritisch].sort());
  const w = welt();
  assert.equal((await w.lauf(jetzt, alt.befunde)).art, "alarm");
  assert.equal(w.gesendet[0].severity, "kritisch");
  assert.equal(w.gesendet[0].ok, false);
  assert.deepEqual(w.gesendet[0].healthBlockers, [B.laufAlt]);
  assert.match(w.gesendet[0].text, /Seit über 75 Minuten ist kein neuer Start des regulären Quellenlaufs belegt/);
  const frisch = await beobachte("2026-12-27T22:30:00Z", "2026-12-27T22:32:00Z");
  assert.deepEqual(frisch.befunde, [B.terminal, B.queueKritisch].sort());
});

test("Eine anhaltende Störung meldet sich einmal, eine wieder aufgetretene kritische sofort erneut", async () => {
  const w = welt();
  assert.equal((await w.lauf("2026-12-22T10:12:00Z", [B.laufAlt])).art, "alarm");
  assert.equal((await w.lauf("2026-12-22T10:42:00Z", [B.laufAlt])).art, "tagesstand");
  assert.equal((await w.lauf("2026-12-22T11:12:00Z", [])).art, "entwarnung");
  assert.equal((await w.lauf("2026-12-22T11:42:00Z", [B.laufAlt])).art, "alarm", "behoben und wieder aufgetreten");
  assert.equal((await w.lauf("2026-12-22T12:12:00Z", [B.laufAlt])).art, null);
  assert.equal((await w.lauf("2026-12-23T01:12:00Z", [B.laufAlt])).art, null, "durchgehend offen bleibt bekannt");
  // Ein unlesbarer Zwischenstand ist keine Behebung.
  assert.deepEqual((await w.lauf("2026-12-23T01:42:00Z", [B.laufUnbekannt])).neu, [B.laufUnbekannt]);
  assert.equal((await w.lauf("2026-12-23T02:12:00Z", [B.laufAlt])).art, null);
  assert.deepEqual((await w.lauf("2026-12-23T02:42:00Z", [A.NICHT_AUSWERTBAR])).neu, [A.NICHT_AUSWERTBAR]);
  assert.equal((await w.lauf("2026-12-23T03:12:00Z", [B.laufAlt])).art, null);
});

test("Steht der Quellenabruf oder wartet ein Release, kommt genau ein Alarm und nach der Behebung genau eine Entwarnung", async () => {
  for (const code of [B.laufAlt, B.releaseWartet]) {
    let ok = true;
    const w = welt({ antwort: () => ({ ok, status: ok ? 200 : 503 }) });
    assert.equal((await w.lauf("2026-12-22T01:12:00Z", [code])).art, "alarm");
    assert.match(w.gesendet[0].text, code === B.laufAlt ? /kein neuer Start/ : /Neue Versionen von HELMUT werden nicht eingespielt/);
    for (const zeit of ["2026-12-22T01:42:00Z", "2026-12-22T02:12:00Z"]) assert.equal((await w.lauf(zeit, [code])).art, null, "kein Alarmfeuer");
    assert.equal((await w.lauf("2026-12-22T02:42:00Z", [B.laufUnbekannt])).stand.bekannt[code], "2026-12-22", "Unlesbar ist keine Behebung");
    ok = false;
    assert.equal((await w.lauf("2026-12-22T03:12:00Z", [])).zugestellt, false);
    ok = true;
    const r = await w.lauf("2026-12-22T03:42:00Z", []);
    assert.equal(r.art, "entwarnung"); assert.equal(r.zugestellt, true);
    const { text, ok: gut, event_type: typ } = w.gesendet.at(-1);
    assert.match(text, /^🟢 HELMUT Technik: Wieder in Ordnung/); assert.match(text, /Was tun\?\nNichts\./);
    assert.equal(gut, true); assert.notEqual(typ, "alarm");
    assert.equal((await w.lauf("2026-12-22T04:12:00Z", [])).art, null, "nur einmal");
  }
});

test("Flattert ein wartender Release, folgt auf einen zugestellten Alarm genau eine Entwarnung", async () => {
  const w = welt(), arten = [];
  for (let i = 0; i < 10; i++) arten.push((await w.lauf(`2026-12-22T0${1 + Math.floor(i / 2)}:${i % 2 ? 42 : 12}:00Z`, i % 2 ? [] : [B.releaseWartet])).art);
  assert.deepEqual(arten.filter(Boolean), ["alarm", "entwarnung"]);
  assert.equal((await w.lauf("2026-12-22T23:12:00Z", [B.releaseWartet])).art, "alarm", "am nächsten Tag wieder ein Alarm");
});

test("Eine Entwarnung verdeckt keine offene oder neue Störung", async () => {
  const w = welt();
  await w.lauf("2026-12-22T01:12:00Z", [B.laufAlt, B.queueUnbekannt]);
  await w.lauf("2026-12-22T01:42:00Z", [B.queueUnbekannt]);
  assert.match(w.gesendet.at(-1).text, /^🟡/); assert.match(w.gesendet.at(-1).text, /Wieder in Ordnung:[^]*weiter offen:/);
  await w.lauf("2026-12-22T02:12:00Z", [B.laufAlt, B.queueUnbekannt]);
  await w.lauf("2026-12-22T02:42:00Z", [B.laufFehler, B.queueUnbekannt]);
  assert.match(w.gesendet.at(-1).text, /^🔴/); assert.equal(w.gesendet.at(-1).severity, "kritisch");
  assert.ok(!/Was tun\?\nNichts/.test(w.gesendet.at(-1).text));
});

test("Eine flatternde Warnung ohne kritischen Rang meldet sich höchstens einmal je Tag", async () => {
  const w = welt();
  assert.equal((await w.lauf("2026-12-22T01:12:00Z", [B.lease])).art, "alarm");
  assert.equal(w.gesendet[0].severity, "warnung");
  await w.lauf("2026-12-22T01:42:00Z", []);
  assert.equal((await w.lauf("2026-12-22T02:12:00Z", [B.lease])).art, null);
  await w.lauf("2026-12-22T02:42:00Z", []);
  assert.equal((await w.lauf("2026-12-23T01:12:00Z", [B.lease])).art, "alarm");
});

test("Ohne bestätigte Zustellung bleibt die Störung neu, auch über mehr als einen Tag", async () => {
  let ok = false;
  const w = welt({ antwort: () => ({ ok, status: ok ? 200 : 503 }) });
  w.neueFaelle[B.casOffen] = ["2026-12-22T09:00:00Z"];
  for (const zeit of ["2026-12-22T09:12:00Z", "2026-12-22T09:42:00Z", "2026-12-24T09:42:00Z"]) {
    const r = await w.lauf(zeit, ALT);
    assert.equal(r.zugestellt, false); assert.equal(r.grund, "alarm-nicht-zugestellt");
    assert.equal(w.stand.seit[B.casOffen], "2026-12-21T09:12:00.000Z"); assert.deepEqual(w.stand.gemeldet.codes, []);
  }
  ok = true;
  assert.equal((await w.lauf("2026-12-24T10:12:00Z", ALT)).zugestellt, true);
  assert.deepEqual(w.gesendet[0].healthBlockers, [B.casOffen]);

  const ohneZiel = welt({ umgebung: {} });
  assert.equal((await ohneZiel.lauf("2026-12-22T09:12:00Z", ALT)).grund, "alarmziel-nicht-eingerichtet");
  assert.equal(ohneZiel.stand.statusTag, null);
});

test("Eine kritische Störung während eines Zustellausfalls wird genau einmal nachgemeldet, ohne Aussage zum heutigen Stand", async () => {
  // Jeder kritische Befund, gefolgt von: behoben, jeder unlesbaren Stelle, ausgefallener Prüfung.
  const unlesbar = [B.queueUnbekannt, B.casUnbekannt, B.laufUnbekannt, B.pipelineUnbekannt, B.serverUnbekannt, B.mandatUnbekannt, B.ausgabeUnbekannt];
  for (const code of A.KRITISCH) for (const danach of [[], ...unlesbar.map(c => [c]), [A.NICHT_AUSWERTBAR]]) {
    if (danach.includes(code)) continue;
    let ok = false;
    const w = welt({ modus: A.TAGESAUSFALL.has(code) ? "morgen" : "betrieb", antwort: () => ({ ok, status: ok ? 200 : 503 }) });
    if (A.MIT_ALTBESTAND.has(code)) w.neueFaelle[code] = ["2026-12-22T01:20:00Z"];
    assert.equal((await w.lauf("2026-12-22T01:42:00Z", [code, B.lease])).grund, "alarm-nicht-zugestellt");
    await w.lauf("2026-12-22T02:12:00Z", danach);
    ok = true;
    await w.lauf("2026-12-22T02:42:00Z", danach);
    const n = w.gesendet[0], name = code + " → " + danach;
    assert.equal(n.ok, false, name); assert.equal(n.event_type, "alarm", name);
    assert(n.text.includes(`Früher aufgetreten, konnte noch nicht gemeldet werden:\n🔴 ${A.KLARTEXT[code]} (zuerst 22.12.26, 02:42 Uhr`), name + n.text);
    assert(n.text.startsWith("🔴") && n.text.includes(code), name);
    assert.doesNotMatch(n.text, /[Nn]icht mehr offen|behoben|Kein Problem|🟢/);
    if (!danach.length) assert.equal(n.state, "nachmeldung");
    await w.lauf("2026-12-22T03:12:00Z", danach); await w.lauf("2026-12-22T03:42:00Z", []);
    assert.equal(w.gesendet.length, 1, name + " nur einmal");
  }
});

test("Verpasste Fälle gehen auch bei Altbestand, am Folgetag und bei gekürztem Text nicht verloren", async () => {
  let ok = true;
  const antwort = () => ({ ok, status: ok ? 200 : 503 });
  // Der neue Fall ist beim nächsten Lauf erledigt, der Altbestand hält den Befund offen.
  const alt = welt({ antwort });
  await alt.lauf("2026-12-22T08:12:00Z", ALT);
  ok = false; alt.neueFaelle[B.terminal] = ["2026-12-22T08:30:00Z"]; await alt.lauf("2026-12-22T08:42:00Z", ALT);
  ok = true; alt.neueFaelle[B.terminal] = [];
  assert.equal((await alt.lauf("2026-12-22T09:12:00Z", ALT)).art, "nachmeldung");
  assert.match(alt.gesendet[1].text, /noch nicht gemeldet werden:\n🔴 Aufgaben sind endgültig gescheitert \(zuerst 22\.12\.26, 09:42 Uhr\)\.\n/);
  assert.equal(alt.gesendet[1].text.split("zuerst").length, 2, "Altbestand ist älter und trägt keinen Zeitpunkt");
  assert.match(alt.gesendet[1].text, /Schon bekannte Befunde:\n[^]*🟡 Aufgaben sind endgültig gescheitert \([^\n]*2541 historisch/, "der Altbestand bleibt genannt");
  // Besteht oder wiederholt sich die Störung, nennt die neue Meldung den ersten Zeitpunkt.
  const morgen = welt({ modus: "morgen", antwort });
  ok = false; await morgen.lauf("2026-12-22T06:36:00Z", [B.ausgabeFehlt]); await morgen.lauf("2026-12-22T07:36:00Z", [B.ausgabeFehlt]);
  ok = true; assert.equal((await morgen.lauf("2026-12-23T06:36:00Z", [B.ausgabeFehlt])).art, "alarm");
  assert.match(morgen.gesendet[0].text, /Was ist los\?\n🔴 Das Briefing von heute fehlt \(zuerst 22\.12\.26, 07:36 Uhr\)\.\n/);
  assert.equal((await morgen.lauf("2026-12-23T07:36:00Z", [])).art, null, "zugestellt ist nicht verpasst");
  // Telegram erhält nur den Text. Was dort fehlt, folgt mit dem nächsten Lauf.
  const lang = welt();
  for (const code of A.MIT_ALTBESTAND) lang.neueFaelle[code] = ["2026-12-22T06:30:00Z"];
  let genannt = "";
  for (const zeit of ["2026-12-22T06:42:00Z", "2026-12-22T07:12:00Z", "2026-12-22T07:42:00Z"]) await lang.lauf(zeit, Object.values(B));
  for (const n of lang.gesendet) genannt += n.text;
  for (const code of A.KRITISCH) if (Object.values(B).includes(code)) assert(genannt.includes(code), code);
  assert.deepEqual(lang.stand.verpasst, {});
});

test("Nicht lesbare Neuzählung ist ein eigener Befund, übergangene Fälle werden nachgeholt", async () => {
  const w = welt();
  await w.lauf("2026-12-22T08:12:00Z", ALT);
  w.neueFaelle[B.casOffen] = Error("NUR-INTERN");
  assert.deepEqual((await w.lauf("2026-12-22T09:12:00Z", ALT)).neu, [A.ZAEHLUNG_OFFEN]);
  assert.match(w.gesendet[1].text, /unklar, ob sie fertig wurden \(neue Fälle nicht zählbar/);
  assert.doesNotMatch(JSON.stringify(w.gesendet), /NUR-INTERN/);
  assert.equal((await w.lauf("2026-12-22T09:42:00Z", ALT)).art, null, "keine identische Wiederholung");
  w.neueFaelle[B.casOffen] = ["2026-12-22T09:00:00Z"];
  assert.deepEqual((await w.lauf("2026-12-22T10:12:00Z", ALT)).neu, [B.casOffen], "Fall aus der Lücke");
});

test("Morgenlauf meldet Ausfälle je Tag, stehende Lücken einmal und Technik nicht doppelt", async () => {
  const w = welt({ modus: "morgen" });
  const befunde = [B.ausgabeFehlt, B.quellenOffen, B.terminal];
  assert.deepEqual((await w.lauf("2026-12-22T06:36:00Z", befunde)).neu, [B.ausgabeFehlt, B.quellenOffen].sort());
  assert.equal((await w.lauf("2026-12-22T07:36:00Z", befunde)).art, null);
  assert.deepEqual((await w.lauf("2026-12-23T06:36:00Z", befunde)).neu, [B.ausgabeFehlt]);
  assert.deepEqual(w.gesendet[1].healthWarnings, [B.quellenOffen]);
  assert.equal(w.abfragen.length, 0);
  // Jeder Monitorbefund ist genau einem der beiden Läufe zugeordnet.
  const morgenteil = Object.values(B).filter(c => !A.TECHNISCH.has(c));
  assert.equal(A.TECHNISCH.has(undefined) || A.TAGESAUSFALL.has(undefined) || A.MIT_ALTBESTAND.has(undefined), false);
  assert([...A.TAGESAUSFALL].every(c => morgenteil.includes(c)));
  assert([...A.MIT_ALTBESTAND].every(c => A.TECHNISCH.has(c)));
  assert([...A.KRITISCH].every(c => c === A.NICHT_AUSWERTBAR || Object.values(B).includes(c)));
});

test("Jeder Befund hat eine verständliche Meldung, hängende Artikel melden sofort und nur einmal", async () => {
  for (const code of [...Object.values(B), A.NICHT_AUSWERTBAR, A.ZAEHLUNG_OFFEN])
    assert(A.KLARTEXT[code]?.length > 10, code);
  const w = welt();
  assert.deepEqual((await w.lauf("2026-12-22T09:12:00Z", [B.analyseHaengt])).neu, [B.analyseHaengt]);
  assert.match(w.gesendet[0].text, /🔴 Mehrere Artikel hängen aus demselben Grund fest\.\n[^]*analyse-haengt-aus-demselben-grund$/);
  assert.equal((await w.lauf("2026-12-22T09:42:00Z", [B.analyseHaengt])).neu.length, 0);
  // Ein unlesbarer Stand ist keine Behebung, eine echte Behebung mit Rückfall schon.
  await w.lauf("2026-12-22T10:12:00Z", [B.casUnbekannt]);
  assert.equal((await w.lauf("2026-12-22T10:42:00Z", [B.analyseHaengt])).neu.length, 0);
  await w.lauf("2026-12-22T11:12:00Z", []);
  assert.deepEqual((await w.lauf("2026-12-22T11:42:00Z", [B.analyseHaengt])).neu, [B.analyseHaengt]);
  // Der Morgenlauf meldet Technik nicht ein zweites Mal.
  const morgen = welt({ modus: "morgen" });
  assert.equal((await morgen.lauf("2026-12-22T06:36:00Z", [B.analyseHaengt])).art, null);
});

test("Ein anhaltender Morgenausfall meldet sich jeden Tag, bekannte Lücken stehen im eigenen Tagesstand", async () => {
  for (const code of [B.briefingOhneMeldung, A.NICHT_AUSWERTBAR]) {
    const w = welt({ modus: "morgen" });
    for (const tag of ["22", "23", "24", "25"]) {
      assert.deepEqual((await w.lauf(`2026-12-${tag}T06:36:00Z`, [code, B.paketTeilweise])).neu.includes(code), true, tag + code);
      assert.equal((await w.lauf(`2026-12-${tag}T07:36:00Z`, [code, B.paketTeilweise])).art, null);
    }
    assert.equal(w.gesendet.length, 4);
    assert(w.gesendet.every(n => n.event_type === "alarm" && n.severity === "kritisch"));
  }
  const w = welt({ modus: "morgen" });
  await w.lauf("2026-12-22T06:36:00Z", [B.quellenOffen]);
  for (const zeit of ["2026-12-23T06:36:00Z", "2026-12-23T07:36:00Z"]) await w.lauf(zeit, [B.quellenOffen]);
  assert.deepEqual(w.gesendet.map(n => [n.event_type, n.ok]), [["alarm", false], ["status", false]]);
  // Ohne Befund bleibt der Morgenlauf still, das Lebenszeichen kommt aus der Technik und verweist auf ihn.
  assert.equal((await w.lauf("2026-12-24T06:36:00Z", [])).art, null);
  const technik = welt();
  await technik.lauf("2026-12-24T08:12:00Z", []);
  assert.match(technik.gesendet[0].text, /^🟢 HELMUT Technik: Alles läuft\n\nKein Problem gefunden\. Stand: 24\.12\.26, 09:12 Uhr\.\nDas Briefing wird getrennt geprüft\./);
});

test("Jede Meldung sagt mit Farbe und einfachen Worten, was los ist und was zu tun ist", async () => {
  const w = welt();
  w.neueFaelle[B.terminal] = ["2026-12-22T09:00:00Z"];
  await w.lauf("2026-12-22T09:12:00Z", [B.lease, B.terminal]);
  assert.equal(w.gesendet[0].text, ["🔴 HELMUT Technik: 2 neue Probleme", "",
    "Was ist los?", "🔴 Aufgaben sind endgültig gescheitert (1 neu seit 21.12.26, 10:12 Uhr (bis 22.12.26, 10:10 Uhr), 2541 historisch, 0 noch zu prüfen, 0 gesperrt, 0 extern blockiert).", "Das heißt: Einzelne Nachrichten können fehlen.", "",
    "🟡 Eine Aufgabe wurde nicht sauber beendet.", "Das heißt: Einzelne Nachrichten können fehlen.", "",
    "Was tun?", "Mach einen Screenshot und schick ihn heute noch deiner KI. Schreib dazu: „Bitte prüfen und beheben.“", "",
    "Für deine KI (HELMUT, 22.12.26, 10:12 Uhr):", "auftraege-terminal-offen, lease-abgelaufen"].join("\n"));
  // Nur ein Hinweis ist gelb. Ein bekanntes, aber ungelöstes ernstes Problem heißt nie „nichts Eiliges“.
  const hinweis = welt();
  await hinweis.lauf("2026-12-22T09:12:00Z", [B.lease]);
  assert.match(hinweis.gesendet[0].text, /^🟡 HELMUT Technik: Neuer Hinweis\n[^]*Das ist nicht eilig/);
  const offen = welt();
  for (const zeit of ["2026-12-22T09:12:00Z", "2026-12-23T08:12:00Z"]) await offen.lauf(zeit, [B.laufAlt]);
  assert.match(offen.gesendet[1].text, /^🟡 HELMUT Technik: Nichts Neues kaputt\n[^]*noch nicht gelöst/);
  assert.doesNotMatch(offen.gesendet[1].text, /nichts Eiliges/);
  const alt = welt();
  await alt.lauf("2026-12-22T08:12:00Z", ALT);
  assert.match(alt.gesendet[0].text, /^🟡 HELMUT Technik: Nichts Neues kaputt\n[^]*Heute nichts Eiliges/);
  // Auch die längste Nachricht bleibt unter der Grenze des Webhooks.
  const lang = welt();
  await lang.lauf("2026-12-22T08:12:00Z", Object.values(B));
  assert(lang.gesendet[0].text.length <= 1950);
});

test("Eine sehr lange Nachricht nennt die Kürzung, die Codelisten bleiben vollständig", async () => {
  const technik = welt();
  await technik.lauf("2026-12-22T06:42:00Z", Object.values(B));
  assert.match(technik.gesendet[0].text, /Es gibt noch \d+ weitere Punkte\. Sie passen nicht in diese Nachricht\.\n\nWas tun\?\n/);
  assert.equal(technik.gesendet[0].healthBlockers.length + technik.gesendet[0].healthWarnings.length, Object.values(B).length);
});

test("Eine unbrauchbare Zieladresse steht nicht im Merkstand", async () => {
  const w = welt({ umgebung: { HELMUT_MONITORING_WEBHOOK_URL: "https://alarm.example.com/hook" },
    antwort: () => { throw Error("Failed to parse URL from https://geheim.example.com/token"); } });
  await w.lauf("2026-12-22T08:12:00Z", [B.laufFehler]);
  assert.doesNotMatch(JSON.stringify(w.stand), /geheim|token|https/);
});

test("Grüner Betrieb sendet genau ein Lebenszeichen je Tag", async () => {
  const w = welt();
  for (const zeit of ["2026-12-22T07:42:00Z", "2026-12-22T08:12:00Z", "2026-12-22T08:42:00Z"]) await w.lauf(zeit, []);
  assert.equal(w.gesendet.length, 1);
  assert.equal(w.gesendet[0].event_type, "heartbeat"); assert.equal(w.gesendet[0].ok, true);
});

// Vorfall 30.12.2026: Fünf Aufträge warteten seit 29.12. 01:15 Uhr Berlin auf die Freigabe des Herausgebers
// (`zurueckgestellt: artikelkontext-offen: herausgeber-nicht-freigegeben`). Als sie 24 Stunden alt wurden, zählte
// die Alarmzählung sie als neu überfällig, obwohl der Betriebsstatus sie beim Alter bewusst auslässt.
test("Wartende Freigabe-Fälle sind keine neue kritische Warteschlange", async () => {
  const zaehle = async rows => (await A.zaehleNeue(B.queueKritisch, { seitMs: Date.parse("2026-12-30T00:10:00Z"),
    bisMs: Date.parse("2026-12-30T00:40:00Z"), storage: { supabaseRequest: async () => rows } })).anzahl;
  const wartet = last_error => ({ last_error });
  const freigabe = Array.from({ length: 5 }, () => wartet("zurueckgestellt: artikelkontext-offen: herausgeber-nicht-freigegeben"));
  assert.equal(await zaehle(freigabe), 0, "fehlende Freigabe ist kein neuer Rückstau");
  assert.equal(await zaehle([wartet("zurueckgestellt: artikel-abseits: pdf-ohne-freigabe"),
    wartet("zurueckgestellt: titel-only: inhalt-video")]), 0, "Rechte- und Nur-Titel-Fälle zählen nicht");
  // Echte Rückstände bleiben neu: unbekannter Grund, fehlende Quellenbindung und ein Auftrag ohne Grund.
  assert.equal(await zaehle([...freigabe, wartet("zurueckgestellt: artikelkontext-offen: quelle-nicht-gebunden"),
    wartet("zurueckgestellt: budget-nicht-verfuegbar"), wartet(null)]), 3, "echter Rückstau wird nicht ausgeblendet");
  // Ähnlich klingende Gründe sind keine Freigabe-Fälle.
  assert.equal(await zaehle([wartet("zurueckgestellt: artikelkontext-offen: herausgeber-nicht-freigegeben und mehr"),
    wartet("herausgeber-nicht-freigegeben")]), 2, "nur die exakt belegten Rechtegründe sind ausgenommen");
});

test("Zählung nutzt die bestehenden Abschlussregeln und liest nur begrenzt", async () => {
  const pfade = [];
  const zaehle = async (code, rows) => (await A.zaehleNeue(code, { seitMs: Date.parse("2026-12-21T08:00:00Z"),
    bisMs: Date.parse("2026-12-22T08:00:00Z"), storage: { supabaseRequest: async (pfad, opts) => {
      assert.equal(opts.method, undefined); assert.match(pfad, /limit=1000/);
      pfade.push(new URL(pfad, "https://db.example.invalid")); return rows;
    } } })).anzahl;
  const job = (last_error, mehr = {}) => ({ last_error, attempts: 3, max_attempts: 3, wiedervorlagen: 0, ...mehr });
  assert.equal(await zaehle(B.terminal, [job("artikel-eingangsfehler: x"), job("artikel-abseits: x"),
    job("titel-only: x"), job("nicht-mehr-relevant: x"), job("artikel-eingangsfehler: x", { attempts: 1 }),
    job("artikel-eingangsfehler: x", { attempts: 1, wiedervorlagen: 2 })]), 2);
  const voll = Array.from({ length: 1000 }, (_, i) => job(i < 80 ? "artikel-eingangsfehler: x" : "artikel-abseits: x"));
  assert.deepEqual(await A.zaehleNeue(B.terminal, { seitMs: 0, bisMs: 1, storage: { supabaseRequest: async () => voll } }),
    { anzahl: 80, gekappt: true }, "gekappte Lesung bleibt als Mindestzahl erkennbar");
  await assert.rejects(A.zaehleNeue(B.terminal, { seitMs: 0, bisMs: 1,
    storage: { supabaseRequest: async () => voll.map(() => job("artikel-abseits: x")) } }), /gekappt/);
  assert.deepEqual(pfade[0].searchParams.getAll("finished_at"),
    ["gt.2026-12-21T08:00:00.000Z", "lte.2026-12-22T08:00:00.000Z"]);
  assert.equal(await zaehle(B.queueKritisch, [job(null), job("titel-only: x")]), 1);
  assert.equal(await zaehle(B.casOffen, [{}, {}]), 2);
  assert.equal(await zaehle(B.casOffen, [
    { updated_at: "2026-12-25T07:00:00Z", letzter_grund: "modellfehler:Azure HTTP 500" },
    { updated_at: "2026-12-25T07:00:00Z", letzter_grund: "validierung-fehlgeschlagen" },
    { updated_at: "2026-12-25T07:00:00Z", letzter_grund: "modellfehler:OpenAI request timeout" }
  ]), 1);
  await assert.rejects(zaehle(B.casOffen, null));
});

test("Echter Dienstprozess meldet einmal, bleibt lesend und übersteht einen beschädigten Merkstand", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "helmut-alarm-"));
  try {
    const protokoll = path.join(dir, "protokoll.jsonl"), attrappe = path.join(dir, "attrappe.js");
    fs.writeFileSync(attrappe, `globalThis.fetch = async (ziel, opts = {}) => {
      require("fs").appendFileSync(${JSON.stringify(protokoll)}, JSON.stringify({ ziel: String(ziel), method: opts.method || "GET",
        body: String(ziel).startsWith(${JSON.stringify(URL_ZIEL)}) ? JSON.parse(opts.body) : undefined }) + "\\n");
      return String(ziel).startsWith(${JSON.stringify(URL_ZIEL)}) ? new Response("ok")
        : new Response(JSON.stringify({ message: "GEHEIMER-ROHFEHLER" }), { status: 400 });
    };`);
    const starte = () => spawnSync(process.execPath, ["--require", attrappe,
      path.join(__dirname, "health-watch-check.js"), "betrieb"], { encoding: "utf8", timeout: 40000, env: {
      PATH: process.env.PATH, STATE_DIRECTORY: dir, HELMUT_STORAGE_BACKEND: "supabase",
      SUPABASE_URL: "https://db.example.invalid", SUPABASE_SERVICE_ROLE_KEY: "synthetisch", ...env } });
    const nachrichten = () => fs.readFileSync(protokoll, "utf8").trim().split("\n").map(JSON.parse).filter(e => e.body);
    const erster = starte();
    assert.equal(erster.status, 1);
    assert.match(erster.stdout, /alarm zugestellt/); assert.match(erster.stderr, /neu: /);
    assert.equal(nachrichten().length, 1);
    assert.equal(nachrichten()[0].body.event_type, "alarm");
    starte();
    assert.equal(nachrichten().filter(e => e.body.event_type === "alarm").length, 1, "zweiter Lauf wiederholt den Alarm nicht");
    fs.writeFileSync(path.join(dir, "alarm-betrieb.json"), "{kaputt");
    const dritter = starte();
    assert.match(dritter.stderr, /alarmstand-ungueltig/);
    assert.equal(nachrichten().filter(e => e.body.event_type === "alarm").length, 2, "ohne Merkstand lieber erneut als still");
    const alles = [erster, dritter].map(r => r.stdout + r.stderr).join("") + JSON.stringify(nachrichten());
    assert.doesNotMatch(alles, /GEHEIMER-ROHFEHLER|synthetisch/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("Empfängerprüfung nennt Zustand und Art, aber weder Adresse noch andere Werte", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "helmut-alarmziel-"));
  try {
    const datei = path.join(dir, "app.env"), skript = path.join(__dirname, "ops", "alarmziel-pruefen.js");
    const starte = inhalt => {
      if (inhalt !== null) fs.writeFileSync(datei, inhalt);
      // Wie auf dem Server: Skript über die Standardeingabe.
      const r = spawnSync(process.execPath, ["-", datei], { input: fs.readFileSync(skript), encoding: "utf8", timeout: 20000 });
      assert.equal(r.status, 0, r.stderr);
      assert.doesNotMatch(r.stdout + r.stderr, /GEHEIM|slack\.com|example/);
      return JSON.parse(r.stdout).empfaenger;
    };
    assert.equal(starte(null).gelesen, false);
    assert.deepEqual(starte("SUPABASE_SERVICE_ROLE_KEY=GEHEIM-1\n"), { gesetzt: false, eintraege: 0 });
    assert.deepEqual(starte('HELMUT_MONITORING_WEBHOOK_URL="https://hooks.slack.com/services/GEHEIM-2"\n'),
      { gesetzt: true, eintraege: 1, gueltig: true, empfaengerart: "Slack" });
    assert.deepEqual(starte("HELMUT_MONITORING_WEBHOOK_URL=http://example.com/GEHEIM-3\n"),
      { gesetzt: true, eintraege: 1, gueltig: false, empfaengerart: "sonstiger" });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Erfundener Schlüssel, zur Laufzeit gebaut.
const TG = `${"1".repeat(9)}:${"GEHEIM_x-".repeat(4)}`, TG_URL = `https://api.telegram.org/bot${TG}/sendMessage?chat_id=4242`;

test("Telegram erhält nur Empfänger und Text, andere Empfänger den vollen Umschlag", async () => {
  const { deliverMonitoringWebhook } = require("../lib/helmut/monitoring-webhook");
  const sende = async (ziel, antwort) => {
    const rufe = []; let stand = null;
    const r = await deliverMonitoringWebhook({ ok: false, state: "neue-stoerung", severity: "kritisch", healthBlockers: ["x"],
      text: "HELMUT Technik: neue Störung" }, { env: { HELMUT_MONITORING_WEBHOOK_URL: ziel }, sleep: async () => {}, saveState: async s => { stand = s; },
      fetch: async (url, opts) => { rufe.push({ url: String(url), redirect: opts.redirect, body: JSON.parse(opts.body) }); return antwort(url); } });
    return { r, rufe, stand };
  };
  const tg = await sende(TG_URL, () => ({ ok: true, status: 200 }));
  assert.equal(tg.r.sent, true); assert.equal(tg.rufe.length, 1);
  assert.equal(tg.rufe[0].url, TG_URL.split("?")[0]); assert.equal(tg.rufe[0].redirect, "error");
  assert.deepEqual(tg.rufe[0].body, { chat_id: "4242", text: "HELMUT Technik: neue Störung", link_preview_options: { is_disabled: true } });
  const sonst = await sende("https://alarm.example.com/hook", () => ({ ok: true, status: 200 }));
  assert.equal(sonst.rufe[0].url, "https://alarm.example.com/hook"); assert.equal(sonst.rufe[0].body.event_type, "alarm"); assert.equal(sonst.rufe[0].redirect, undefined);
  // Weder die ganze Adresse noch der Schlüssel allein erreicht den gespeicherten Zustellstatus.
  const kaputt = await sende(TG_URL, url => { throw Error(`fetch failed ${url} ${TG}`); });
  assert.equal(kaputt.r.sent, false); assert.equal(kaputt.rufe.length, 3);
  assert.doesNotMatch(JSON.stringify([kaputt.r, kaputt.stand]), /GEHEIM/);
  // Leerzeichen am Rand der hinterlegten Adresse heben den Schutz nicht auf.
  const { redactSensitive } = require("../lib/helmut/redact");
  assert.equal(redactSensitive("fehler https://alarm.example.com/pfad", { HELMUT_MONITORING_WEBHOOK_URL: " https://alarm.example.com/pfad " }), "fehler [secret-redacted]");
});

test("Telegram wird ohne Anzeige des Schlüssels eingetragen; ohne Zustimmung ändert sich nichts", async () => {
  const { richteEin } = require("./ops/telegram-einrichten");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "helmut-telegram-")), datei = path.join(dir, "app.env");
  const start = (id, first_name, type = "private", text = "/start") => ({ message: { chat: { id, first_name, type }, text } });
  const lauf = async (inhalt, { updates = [start(4242, "Beispiel")], antworten = ["j", "j"], key = TG, waehrend } = {}) => {
    fs.writeFileSync(datei, inhalt, { mode: 0o640 }); fs.chmodSync(datei, 0o640);
    const gezeigt = [], methoden = [], offen = [...antworten];
    let fehler = null;
    try {
      await richteEin({ datei, sage: t => gezeigt.push(t),
        frage: async (t, verdeckt) => { gezeigt.push(t); if (verdeckt) return key + "\n"; waehrend?.(); return offen.shift() ?? "n"; },
        fetch: async url => { methoden.push(url.split("/").at(-1));
          return { json: async () => url.endsWith("getMe") ? { ok: true, result: { username: "beispiel_bot" } } : { ok: true, result: updates } }; } });
    } catch (error) { fehler = error.message; }
    assert.doesNotMatch(gezeigt.join() + fehler, /GEHEIM/); assert.ok(!methoden.includes("sendMessage"));
    return { fehler, inhalt: fs.readFileSync(datei, "utf8"), gezeigt: gezeigt.join("\n") };
  };
  try {
    const neu = await lauf("A=1\nB=2");
    assert.equal(neu.fehler, null); assert.equal(neu.inhalt, `A=1\nB=2\nHELMUT_MONITORING_WEBHOOK_URL=${TG_URL}\n`);
    assert.equal(fs.statSync(datei).mode & 0o777, 0o640); assert.equal(fs.readFileSync(datei + ".vor-telegram", "utf8"), "A=1\nB=2");
    assert.equal(fs.statSync(datei + ".vor-telegram").mode & 0o777, 0o600);
    assert.deepEqual(require("./ops/alarmziel-pruefen").pruefe(neu.inhalt), { gesetzt: true, eintraege: 1, gueltig: true, empfaengerart: "Telegram" });
    assert.equal(require("./ops/alarmziel-pruefen").pruefe(`HELMUT_MONITORING_WEBHOOK_URL=${TG_URL.split("?")[0]}`).gueltig, false);
    // Ein zweiter Lauf, etwa nach dem Tausch des Schlüssels, behält die erste Sicherung.
    await lauf(neu.inhalt); assert.equal(fs.readFileSync(datei + ".vor-telegram", "utf8"), "A=1\nB=2");
    const chown = fs.chownSync, besitzer = []; fs.chownSync = (...a) => { besitzer.push(a.slice(1)); };
    try { await lauf("A=1\n"); } finally { fs.chownSync = chown; }
    const st = fs.statSync(datei); assert.deepEqual(besitzer, [[st.uid, st.gid]]);
    const alt = "A=1\nHELMUT_MONITORING_WEBHOOK_URL=https://alt.example.com/x\nB=2\n";
    assert.equal((await lauf(alt)).inhalt, `A=1\nHELMUT_MONITORING_WEBHOOK_URL=${TG_URL}\nB=2\n`);
    for (const fall of [{ antworten: ["j", "n"] }, { antworten: ["n"] }, { updates: [] }, { key: "falsch" },
      { updates: [start(-5, "Gruppe", "group"), start(7, "Fremd", "private", "hallo")] }]) {
      const r = await lauf(alt, fall); assert.ok(r.fehler); assert.equal(r.inhalt, alt);
    }
    // Zwei Personen haben den Bot gestartet: Gewählt wird nur, wer bestätigt ist.
    const zwei = await lauf("A=1\n", { updates: [start(7, "Fremd"), start(4242, "Beispiel")], antworten: ["n", "j"] });
    assert.match(zwei.inhalt, /chat_id=4242\n$/); assert.match(zwei.gezeigt, /„Fremd \(Kennung 7\)“/);
    const parallel = await lauf("A=1\n", { waehrend: () => fs.writeFileSync(datei, "A=9\n") });
    assert.match(parallel.fehler, /geändert/); assert.equal(parallel.inhalt, "A=9\n");
    const ziel = path.join(dir, "ziel.env"); fs.writeFileSync(ziel, "A=1\n"); fs.rmSync(datei); fs.symlinkSync(ziel, datei);
    assert.match((await lauf("A=1\n")).fehler, /Verweis/); assert.equal(fs.readFileSync(ziel, "utf8"), "A=1\n");
    assert.deepEqual(fs.readdirSync(dir).filter(n => n.includes(".neu-")), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("Das Terminal zeigt den Schlüssel nie, auch nicht bei zweitem Einfügen zwischen oder während der Fragen", async () => {
  const { terminal } = require("./ops/telegram-einrichten"), { PassThrough } = require("node:stream");
  const input = new PassThrough(), output = new PassThrough(), roh = [];
  input.isTTY = true; input.setRawMode = an => { roh.push(an); };
  let sichtbar = "", abgebrochen = 0; output.on("data", t => { sichtbar += t; });
  const t = terminal({ input, output, abbruch: () => { abgebrochen += 1; } });
  const pause = () => new Promise(r => setTimeout(r, 20));
  const erste = t.frage("Schlüssel: ", true); input.write(TG + "\r"); assert.equal(await erste, TG);
  input.write(TG + "\r"); input.write(TG); await pause();
  const zweite = t.frage("Senden? ", false); input.write("j\r"); assert.equal(await zweite, "j");
  const dritte = t.frage("Ersetzen? ", false); input.write(TG + "\r"); assert.equal(await dritte, TG);
  await pause();
  assert.equal(sichtbar, "Schlüssel: \nSenden? ja\nErsetzen? nein\n"); assert.deepEqual(roh, [true], "keine Lücke, in der das Terminal selbst anzeigt");
  t.schliesse(); assert.equal(abgebrochen, 0);
  const eingabe = new PassThrough();
  terminal({ input: eingabe, output, abbruch: () => { abgebrochen += 1; } }); eingabe.write("\x03"); await pause();
  assert.equal(abgebrochen, 1, "Strg+C bricht ab");
});

test("Hetzner-Dienst trägt Merkstand und ausreichende Laufzeit, ohne zusätzliche Einheit", () => {
  const dir = path.join(__dirname, "..", "infra", "hetzner");
  const dienst = fs.readFileSync(path.join(dir, "helmut-health-watch@.service"), "utf8");
  assert.match(dienst, /^StateDirectory=helmut-health-watch$/m);
  assert.match(dienst, /^StateDirectoryMode=0700$/m);
  assert.match(dienst, /^TimeoutStartSec=120$/m);
  assert.doesNotMatch(dienst.match(/^UnsetEnvironment=.*$/m)[0], /HELMUT_MONITORING_WEBHOOK_URL/);
});
