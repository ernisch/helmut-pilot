"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const test = require("node:test");
const { BEFUNDE: B, VERSION, lese } = require("../lib/helmut/betriebsmonitor");
const { run, supabaseNurLesen } = require("./health-watch-check");

const winter = new Date("2026-12-12T06:36:00Z");
const sommer = new Date("2026-07-12T05:36:00Z");
const profile = { id: "synthetisch-a", profileActive: true };
const versorgt = { version: 1, zustand: "kein-bekannter-rueckstand",
  pflichtAbrufabdeckung: { geplant: 4, bestaetigt: 4 } };
const queue = { verfuegbar: true, zustand: "gruen", motor: { aktiv: true },
  kennzahlen: { abgelaufeneLeases: 0, endgueltigFehler: 0 }, blockiert: { anzahl: 0 } };

function laufstand(now, { crawl = {}, pipeline = null } = {}) {
  const frisch = {
    status: "success",
    abschlussUnauffaellig: true,
    startedAt: new Date(now.getTime() - 6 * 60000).toISOString(),
    createdAt: new Date(now.getTime() - 5 * 60000).toISOString()
  };
  const quellenlauf = crawl === null ? null : { ...frisch, ...crawl };
  const pipelinelauf = pipeline === null ? null : { ...frisch, ...pipeline };
  return { ok: true, latestRun: pipelinelauf || quellenlauf, laeufe: {
    "warteschlange-crawl": quellenlauf, "warteschlange-pipeline": pipelinelauf
  } };
}

function stand(tag, erzeugtAm, quittung = erzeugtAm, vollstaendig = true) {
  const url = "https://quelle.example.invalid/original";
  return { briefing: { available: true, paketStatus: { tag, quittungGebunden: true, vollstaendig, fehler: [] },
    gespeicherterNachweis: { erzeugtAm }, privateNotiz: "BLEIBT-INTERN",
    currentHelmutState: { status: "empty", items: [], generatedAt: erzeugtAm, emptyState: { kind: "quiet" },
      versorgung: { version: 1, zustand: "kein-bekannter-rueckstand" } },
    lageBriefing: { available: true, generatedAt: erzeugtAm,
      paragraphs: [{ text: "Belegter Sachstand", sources: [{ url }] }],
      vorgaenge: [{ displaySummary: "Belegter Sachstand", sources: [{ url }] }] },
    currentRadarState: { status: "empty", generatedAt: erzeugtAm, emptyState: { kind: "quiet" },
      quality: { sourcesLoaded: true } } },
  frischeKontext: { lauf: { erzeugtAm: quittung } } };
}

function deps(extras = {}, storage = {}) {
  return {
    now: winter,
    leseQueue: async () => queue,
    leseLauf: async () => laufstand(extras.now || winter),
    lesePaket: async () => stand("2026-12-12", "2026-12-12T06:28:00Z"),
    leseQuellen: async () => versorgt,
    storage: {
      listFullProfiles: async () => [profile],
      verstehenKennzahlen: async () => ({ verfuegbar: true, zustaende: [] }),
      readAuthStore: async () => ({ systemErrors: [] }),
      supabaseRequest: async () => [],
      ...storage
    },
    ...extras
  };
}

test("Ein alter Marker ist ein eigener Befund, ein unlesbarer Stand keine Entwarnung", async () => {
  const befunde = async leseAltenMarker => (await lese(deps({ leseAltenMarker }))).befunde;
  assert.deepEqual(await befunde(async () => null), []);
  assert.deepEqual(await befunde(async () => "2026-12-12T05:00:00Z"), ["release-wartet-auf-klaerung"]);
  assert.deepEqual(await befunde(async () => { throw Error("synthetisch"); }), ["quellenlauf-unbestimmt"]);
});

test("Technikprüfung und zu früher Morgentakt lesen keine Profile oder Pakete", async () => {
  let profileGelesen = 0;
  let paketeGelesen = 0;
  const d = deps({ lesePaket: () => { paketeGelesen++; } }, {
    listFullProfiles: () => { profileGelesen++; }
  });
  assert.equal((await lese(d)).morgen, "nicht-geprueft");
  const fruehZeit = new Date("2026-12-12T06:29:59Z");
  const frueh = await lese({ ...d, morgen: true, now: fruehZeit, leseLauf: () => laufstand(fruehZeit) });
  assert.deepEqual(frueh, { version: VERSION, modus: "morgen", morgen: "vor-frist", ok: true, befunde: [] });
  assert.equal(profileGelesen, 0);
  assert.equal(paketeGelesen, 0);
});

test("Berliner Frist und Redaktionsschluss stimmen im Winter und Sommer", async () => {
  for (const [now, tag, ende, schnitt] of [
    [winter, "2026-12-12", "06:30", "05:45"],
    [sommer, "2026-07-12", "05:30", "04:45"]
  ]) {
    const gelesen = [];
    const d = deps({ now, morgen: true,
      lesePaket: ({ userId, profile: p, buendelTageszeilen }) => {
        assert.equal(userId, p.id);
        assert.equal(buendelTageszeilen, true);
        gelesen.push(userId);
        return stand(tag, tag + "T" + ende + ":00Z");
      },
      leseQuellen: ({ quellenBis, nachlieferungen }) => {
        assert.equal(new Date(quellenBis).toISOString(), tag + "T" + schnitt + ":00.000Z");
        assert.equal(nachlieferungen, true);
        return versorgt;
      }
    }, { listFullProfiles: async () => [profile, { id: "synthetisch-inaktiv", profileActive: false }] });
    assert.deepEqual(await lese(d), { version: VERSION, modus: "morgen", morgen: "geprueft", ok: true, befunde: [] });
    assert.deepEqual(gelesen, [profile.id]);
  }
});

test("Bestätigte Ruhelage ohne neue Karten gilt auch im Kundenmonitor als brauchbar", async () => {
  const paket = stand("2026-12-12", "2026-12-12T06:28:00Z");
  paket.briefing.available = false;
  const d = deps({ morgen: true, lesePaket: () => paket });
  assert.deepEqual((await lese(d)).befunde, []);

  paket.briefing.currentHelmutState.versorgung.informationsluecken = ["Offener Pflichtbereich"];
  assert.deepEqual(new Set((await lese(d)).befunde), new Set([B.informationenOffen, B.briefingUnbrauchbar]));
});

test("Fehlendes Briefing verdeckt keine Quellenlücke eines anderen aktiven Mandats", async () => {
  const d = deps({ morgen: true,
    lesePaket: ({ userId }) => userId === profile.id
      ? { briefing: { reason: "tagespaket-fehlt" } }
      : stand("2026-12-12", "2026-12-12T06:31:00Z", "2026-12-12T06:32:00Z", false),
    leseQuellen: ({ mandat }) => mandat === profile.id ? { ...versorgt, zustand: "offen",
      pflichtAbrufabdeckung: { geplant: 4, bestaetigt: 3 } } : versorgt
  }, { listFullProfiles: async () => [profile, { id: "synthetisch-b" }] });
  const result = await lese(d);
  assert.equal(result.ok, false);
  assert.deepEqual(new Set(result.befunde), new Set([B.ausgabeFehlt, B.ausgabeSpaet, B.lageFehlt, B.radarFehlt, B.paketTeilweise, B.quellenOffen]));
  assert.doesNotMatch(JSON.stringify(result), /synthetisch|BLEIBT-INTERN/);
});

test("Fehlende Quittung, unlesbare Quellen und leerer Bestandsnenner bleiben unbestimmt", async () => {
  const paket = stand("2026-12-12", "2026-12-12T06:28:00Z");
  paket.briefing.paketStatus.quittungGebunden = false;
  const r = await lese(deps({ morgen: true, lesePaket: () => paket,
    leseQuellen: () => { throw Error("vertrauliches Detail"); } }));
  assert.deepEqual(new Set(r.befunde), new Set([B.ausgabeUnbekannt, B.quellenUnbekannt]));
  const leer = await lese(deps({ morgen: true }, { listFullProfiles: () => [] }));
  assert.deepEqual(leer.befunde, [B.mandatUnbekannt]);
  assert.equal(leer.ok, false);
});

test("Grüne Quittungen verdecken keine fachlich unbrauchbaren oder veralteten Ansichten", async () => {
  const paket = stand("2026-12-12", "2026-12-12T06:28:00Z");
  const b = paket.briefing;
  b.currentHelmutState = { status: "fresh", generatedAt: "2026-12-12T06:28:00Z" };
  b.lageBriefing.generatedAt = "2026-12-11T06:20:00Z";
  b.lageBriefing.vorgaenge = [];
  b.currentRadarState = { generatedAt: "2026-12-12T06:28:00Z", status: "stale",
    anzeige: { status: "fresh", lastUpdated: "2026-12-12T06:05:00Z",
      articles: [{ sourceUrl: "https://quelle.example.invalid/original" }] } };
  const r = await lese(deps({ morgen: true, lesePaket: () => paket }));
  assert.deepEqual(new Set(r.befunde), new Set([
    "briefing-fachlich-unbrauchbar", "lage-veraltet", "lage-fachlich-unbrauchbar", "radar-veraltet"
  ]));
  assert.doesNotMatch(JSON.stringify(r), /Belegter Sachstand|BLEIBT-INTERN|quelle.example/);
});

test("Ein aktueller verarbeiteter Radar unterscheidet Ruhelage, Teilversorgung und alten Stand", async () => {
  for (const [zustand, alterBau, erwartet] of [
    ["geprueft", false, []],
    ["teilweise", false, [B.paketTeilweise, B.radarTeilweise, B.quellenOffen]],
    ["geprueft", true, [B.radarAlt]]
  ]) {
    const heute = "2026-12-12T06:28:00Z", derselbeTag = "2026-12-12";
    const teil = zustand === "teilweise";
    const paket = stand(derselbeTag, heute, undefined, !teil);
    const { briefing } = paket;
    if (teil) {
      briefing.currentHelmutState.versorgung.zustand = "offen";
      briefing.vorlaeufigerBriefingstand = { version: 1, tag: derselbeTag, zustand: "vorlaeufig" };
    }
    const gestern = "2026-12-11T08:00:00Z";
    briefing.currentRadarState = { generatedAt: alterBau ? gestern : heute, status: "stale",
      verarbeitung: { version: 1, tag: derselbeTag, zustand },
      anzeige: { status: "stale", lastUpdated: gestern,
        articles: [{ publishedAt: gestern, sourceUrl: "https://quelle.example.invalid/original" }] } };
    const r = await lese(deps({ morgen: true, lesePaket: () => paket,
      leseQuellen: ({ profil }) => {
        assert.equal(profil.id, profile.id);
        return { version: 1, zustand: teil ? "offen" : "kein-bekannter-rueckstand",
          informationsluecken: teil ? ["Belegter Fehlweg"] : [] };
      } }));
    assert.deepEqual(new Set(r.befunde), new Set(erwartet));
  }
});

test("Ein belegter rechtzeitiger Morgen wird durch späteren Nachzug nicht verspätet", async () => {
  const lauf = require("../lib/helmut/briefing-lauf");
  const vorher = "2026-12-12T06:25:00Z";
  const spaeter = "2026-12-12T06:35:00Z";
  const paket = stand("2026-12-12", spaeter);
  paket.frischeKontext.lauf.ausloeser = lauf.AUSLOESER_NACHLAUF;
  const lesen = () => lese(deps({ morgen: true, lesePaket: () => paket }));
  paket.frischeKontext.lauf.erstveroeffentlichtAm = vorher;
  assert.deepEqual((await lesen()).befunde, []);
  delete paket.frischeKontext.lauf.erstveroeffentlichtAm;
  assert.deepEqual((await lesen()).befunde, [B.ausgabeUnbekannt]);
  paket.frischeKontext.lauf.erstveroeffentlichtAm = spaeter;
  assert.deepEqual((await lesen()).befunde, [B.ausgabeSpaet]);
});

test("Alle Landesmandate und der Bundestag werden profilbezogen im Kundenstand geprüft", async () => {
  const laender = ["Baden-Württemberg", "Bayern", "Berlin", "Brandenburg", "Bremen", "Hamburg", "Hessen",
    "Mecklenburg-Vorpommern", "Niedersachsen", "Nordrhein-Westfalen", "Rheinland-Pfalz", "Saarland",
    "Sachsen", "Sachsen-Anhalt", "Schleswig-Holstein", "Thüringen"];
  const mandate = [profile, ...laender.map((bundesland, i) => ({ id: "land-" + i, profileActive: true, bundesland }))];
  const gelesen = new Map(), versorgungsbelege = new Map();
  const r = await lese(deps({ morgen: true,
    lesePaket: ({ userId, profile }) => {
      gelesen.set(userId, profile);
      return stand("2026-12-12", "2026-12-12T06:28:00Z");
    },
    leseQuellen: ({ mandat, profil }) => {
      versorgungsbelege.set(mandat, profil);
      return { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] };
    }
  }, { listFullProfiles: () => mandate }));
  assert.deepEqual(gelesen, new Map(mandate.map(p => [p.id, p])));
  assert.deepEqual(versorgungsbelege, gelesen);
  assert.equal(r.ok, true);
});

test("Drei Artikel mit demselben Hindernis fallen nach drei Stunden auf, reguläres Warten nicht", async () => {
  const P = "zurueckgestellt: verstehen-uebersprungen: ", offen = P + "artikel-verarbeitung-offen";
  const pruefe = async fehler => {
    let pfad;
    const r = await lese(deps({}, { supabaseRequest: async p => { pfad = new URL(p, "https://local.invalid");
      if (fehler instanceof Error) throw fehler;
      return Array.isArray(fehler) ? fehler.map(last_error => ({ last_error })) : fehler; } }));
    return { befunde: r.befunde, q: pfad.searchParams };
  };
  const dip = await pruefe(Array(3).fill(offen + ": ko-quellenfassung-standhash-abweichend"));
  assert.deepEqual(dip.befunde, [B.analyseHaengt]);
  assert.equal(dip.q.get("status"), "eq.wartend");
  assert.equal(dip.q.get("first_due_at"), "lte." + new Date(winter.getTime() - 3 * 3600000).toISOString());
  assert.deepEqual((await pruefe(Array(3).fill(offen))).befunde, [B.analyseHaengt], "auch ohne genauen Grund");
  assert.deepEqual((await pruefe(Array(3).fill(P + "voellig-neuer-grund"))).befunde, [B.analyseHaengt]);
  for (const [name, fehler] of Object.entries({ "zwei Fälle": Array(2).fill(offen),
    "verschiedene Gründe": [offen + ": a", offen + ": b", offen + ": c"],
    Budget: Array(9).fill(P + "budget-nicht-verfuegbar"), Fortsetzung: Array(9).fill(P + "verstehen-fortsetzung"),
    Zuordnung: Array(9).fill(offen + ": artikel-bestandszuordnung-konflikt (jahreskonflikt)") }))
    assert.deepEqual((await pruefe(fehler)).befunde, [], name);
  assert.deepEqual((await pruefe(Error("synthetischer Leseausfall"))).befunde, [B.casUnbekannt]);
  assert.deepEqual((await pruefe({})).befunde, [B.casUnbekannt]);
  assert.deepEqual((await pruefe(Array(1000).fill(P + "budget-nicht-verfuegbar"))).befunde, [B.casUnbekannt], "gekappt");
});

test("Eine ausgefallene Pflichtquelle warnt, ein Bereich ohne Erlaubnis nicht", async () => {
  const morgen = (versorgung, vollstaendig) => { const s = stand("2026-12-12", "2026-12-12T06:28:00Z");
    Object.assign(s.briefing.currentHelmutState.versorgung, versorgung); s.briefing.paketStatus.vollstaendig = vollstaendig; return s; };
  const befunde = async (...a) => (await lese({ ...deps({ lesePaket: async () => morgen(...a) }), morgen: true })).befunde;
  const ausfall = await befunde({ zustand: "offen", informationsluecken: ["Plenartagesordnungen (Bund Basis)"] }, false);
  assert.ok(ausfall.includes(B.paketTeilweise) && ausfall.includes(B.informationenOffen));
  const erlaubt = await befunde({ zustand: "kein-bekannter-rueckstand", informationsluecken: [] }, true);
  assert.ok(!erlaubt.includes(B.paketTeilweise) && !erlaubt.includes(B.informationenOffen));
});

test("Einzelne nicht ausgewertete Artikel bleiben im Morgenbefund benannt", async () => {
  const mit = versorgung => { const s = stand("2026-12-12", "2026-12-12T06:28:00Z");
    Object.assign(s.briefing.currentHelmutState.versorgung, versorgung); return s; };
  const befunde = async v => (await lese({ ...deps({ lesePaket: async () => mit(v) }), morgen: true })).befunde;
  assert.ok((await befunde({ informationsluecken: [], artikelLuecken: 2 })).includes(B.artikelOffen));
  const bereich = await befunde({ informationsluecken: ["Parlamentsmeldungen"], artikelLuecken: 2 });
  assert.ok(bereich.includes(B.informationenOffen) && !bereich.includes(B.artikelOffen));
  assert.ok(!(await befunde({ informationsluecken: [], artikelLuecken: 0 })).includes(B.artikelOffen));
});

function ersetzeQueueTransport(t, antwort) {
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
  t.mock.method(globalThis, "fetch", async (ziel, optionen) => {
    const url = new URL(ziel);
    assert.equal(url.origin, "https://example.invalid");
    return Response.json(await antwort(url, optionen?.method || "GET"));
  });
}

// Bildet den REST-Weg nach: Filter, Sortierung, Cursor, Seitengroesse und die Kappe von 1000 Zeilen.
function terminalerBestand(t, zeilen, { altbestand = 0, stoerung = null } = {}) {
  const { abschlussKlasse } = require("../lib/helmut/quellen-abschluss");
  const abrufe = [];
  ersetzeQueueTransport(t, (url, methode) => {
    if (url.pathname === "/rest/v1/rpc/helmut_job_metrics") {
      assert.equal(methode, "POST");
      return [{ endgueltig_fehler: altbestand + zeilen.filter(z => z.attempts >= z.max_attempts
        && abschlussKlasse(typeof z.last_error === "string" ? z.last_error : "") === "fehler").length }];
    }
    assert.equal(url.pathname, "/rest/v1/helmut_jobs");
    assert.equal(methode, "GET");
    const q = url.searchParams;
    assert.equal(q.get("status"), "eq.fehlgeschlagen");
    assert.equal(q.get("finished_at"), "gte." + require("../lib/helmut/befundklassen").HISTORISCHER_STAND_BIS);
    if (q.has("id")) assert.equal(q.get("order"), "id.asc");
    const minVersuche = q.has("attempts") ? Number(/^gte\.(\d+)$/.exec(q.get("attempts"))[1]) : 0;
    const cursor = q.get("id")?.replace(/^gt\./, "") || "";
    const seite = zeilen.filter(z => z.attempts >= minVersuche && z.id > cursor)
      .slice(0, Math.min(1000, Number(q.get("limit"))));
    abrufe.push(seite.length);
    return stoerung ? stoerung(seite, abrufe.length) : seite;
  });
  return abrufe;
}
const FEHLERTEXTE = ["quellenauftrag-fehlgeschlagen", "artikelkontext-offen: herausgeber-nicht-freigegeben",
  "modellausgang-unbekannt: synthetisch", "titel-only: artikeltext-fehlt",
  "artikel-abseits: herausgeber-nicht-freigegeben", null];
const terminalZeile = (i, rest = {}) => ({ id: "00000000-0000-4000-8000-" + i.toString(16).padStart(12, "0"),
  attempts: 3, max_attempts: 3, last_error: FEHLERTEXTE[i % FEHLERTEXTE.length], ...rest });
// Die Berechnung vor dem 31.12.2026, ohne ihre Zeilengrenze.
function alteBerechnung(zeilen, endgueltig) {
  const { abschlussKlasse } = require("../lib/helmut/quellen-abschluss");
  const { istExternBlockiert, istGesperrteAnalyse } = require("../lib/helmut/befundklassen");
  const r = { aktuell: 0, altbestand: 0, extern: 0, gesperrt: 0 };
  for (const z of zeilen) {
    if (abschlussKlasse(z.last_error) !== "fehler" || !(z.attempts >= z.max_attempts)) continue;
    r[istExternBlockiert(z.last_error) ? "extern" : istGesperrteAnalyse(z.last_error) ? "gesperrt" : "aktuell"]++;
  }
  r.altbestand = Math.max(0, endgueltig - r.aktuell - r.extern - r.gesperrt);
  return r;
}
const klassen = k => ({ aktuell: k.endgueltig_fehler_aktuell, altbestand: k.endgueltig_fehler_altbestand,
  extern: k.endgueltig_fehler_extern, gesperrt: k.endgueltig_fehler_gesperrt });

test("Endgültige Fehler werden bei jeder Menge vollständig und gleich gezählt", async t => {
  const { jobQueueMetrics } = require("../lib/helmut/storage");
  for (const [anzahl, seiten] of [[1, [1]], [12, [12]], [499, [499]], [500, [500, 0]], [999, [500, 499]],
    [1000, [500, 500, 0]], [1001, [500, 500, 1]], [2500, [500, 500, 500, 500, 500, 0]]]) {
    await t.test(String(anzahl), async t => {
      // Jede siebte Zeile hat noch Versuche übrig und zählt nicht.
      const zeilen = Array.from({ length: anzahl }, (_, i) => terminalZeile(i, i % 7 === 6 ? { attempts: 1 } : {}));
      const abrufe = terminalerBestand(t, zeilen, { altbestand: 7 });
      const r = await jobQueueMetrics();
      assert.equal(r.verfuegbar, true);
      assert.deepEqual(abrufe, seiten);
      assert.deepEqual(klassen(r.kennzahlen), alteBerechnung(zeilen, r.kennzahlen.endgueltig_fehler));
      assert.equal(r.kennzahlen.endgueltig_fehler_altbestand, 7);
    });
  }
  await t.test("gewollte Abschlüsse mit 0 Versuchen ändern nichts", async t => {
    const zeilen = Array.from({ length: 900 }, (_, i) => terminalZeile(i, i % 6 > 2 && i % 6 < 5 ? { attempts: 0 } : {}));
    terminalerBestand(t, zeilen);
    const { kennzahlen } = await jobQueueMetrics();
    assert.deepEqual(klassen(kennzahlen), alteBerechnung(zeilen, kennzahlen.endgueltig_fehler));
    assert.equal(kennzahlen.endgueltig_fehler_altbestand, 0);
  });
});

test("Unvollständige Lesung endgültiger Fehler wird nie zu Altbestand", async t => {
  const { betriebsstatus } = require("../lib/helmut/scalable-pipeline");
  const offen = "terminale-klassen-unbestaetigt";
  const zeilen = Array.from({ length: 1200 }, (_, i) => terminalZeile(i));
  const aufSeite2 = aendere => (seite, nr) => nr === 2 ? aendere(seite) : seite;
  for (const [name, grund, stoerung] of [
    ["Lesefehler auf Seite 2", offen + ": seite 2: synthetischer Lesefehler",
      aufSeite2(() => { throw Error("synthetischer Lesefehler"); })],
    ["keine Liste", offen, aufSeite2(() => ({}))],
    ["Fehlertext mit falschem Typ", offen, aufSeite2(s => [{ ...s[0], last_error: { text: "x" } }, ...s.slice(1)])],
    ["Versuche fehlen", offen, aufSeite2(s => [{ ...s[0], attempts: undefined }, ...s.slice(1)])],
    ["dieselbe Seite noch einmal", offen, aufSeite2(() => zeilen.slice(0, 500))],
    ["mehr Zeilen als angefordert", offen, () => zeilen.slice(0, 501)]
  ]) await t.test(name, async t => {
    terminalerBestand(t, zeilen, { stoerung });
    const stand = await betriebsstatus({ env: { HELMUT_SCALABLE_PIPELINE: "on" },
      deps: { blockierte: async () => ({ verfuegbar: true, blockiert: 0 }), now: () => winter.getTime() } });
    assert.equal(stand.grund, grund);
    assert.equal(stand.zustand, "unbekannt");
    assert.equal(stand.kennzahlen, undefined);
    const sicht = await lese(deps({ leseQueue: async () => stand }));
    assert.deepEqual(sicht.befunde, [B.queueUnbekannt]);
  });
  const { jobQueueMetrics } = require("../lib/helmut/storage");
  await t.test("Gesamtzeit ist begrenzt", async t => {
    let uhr = winter.getTime();
    t.mock.method(Date, "now", () => uhr);
    const abrufe = terminalerBestand(t, zeilen, { stoerung: seite => { uhr += 3000; return seite; } });
    assert.deepEqual(await jobQueueMetrics(), { verfuegbar: false, grund: offen + ": zeitgrenze vor seite 3" });
    assert.equal(abrufe.length, 2);
  });
  for (const [anzahl, erwartet] of [[19999, undefined], [20000, "terminale-klassen-obergrenze-erreicht"]])
    await t.test("Obergrenze bei " + anzahl, async t => {
      const abrufe = terminalerBestand(t, Array.from({ length: anzahl }, (_, i) => terminalZeile(i)));
      assert.equal((await jobQueueMetrics()).grund, erwartet);
      assert.equal(abrufe.length, 40);
    });
});

test("1.500 gewollte Abschlüsse halten den Quellen-Vorflug nicht an", async t => {
  const { readiness } = require("../lib/helmut/worker-betrieb");
  const pruefe = async () => readiness({ env: { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_KLASSEN_GRENZEN: "on" },
    deps: { tageskernBereit: async () => ({ verfuegbar: true }), blockierte: async () => ({ verfuegbar: true, blockiert: 0 }),
      zurueckgestellte: async () => ({ verfuegbar: true, anzahl: 0, gelesen: 0, vollstaendig: true, texte: [], eintraege: [] }) } });
  const gewollt = [3, 4];
  for (const attempts of [0, 3]) await t.test(attempts + " Versuche", async t => {
    const zeilen = Array.from({ length: 1500 }, (_, i) => terminalZeile(i, { attempts, last_error: FEHLERTEXTE[gewollt[i % 2]] }));
    // Altbestand erzwingt die Lesung; seit dem Stichtag gibt es keinen echten Fehler.
    const abrufe = terminalerBestand(t, zeilen, { altbestand: 2575 });
    const r = await pruefe();
    assert.equal(r.bereit, true, r.gruende.join());
    assert.equal(r.warteschlange.kennzahlen.endgueltigFehlerAktuell, 0);
    assert.equal(r.warteschlange.kennzahlen.endgueltigFehlerAltbestand, 2575);
    assert.deepEqual(abrufe, attempts ? [500, 500, 500, 0] : [0]);
  });
  await t.test("ein echter Fehler dazwischen bleibt sichtbar", async t => {
    terminalerBestand(t, Array.from({ length: 1500 }, (_, i) => terminalZeile(i, i === 1400
      ? { last_error: FEHLERTEXTE[0] } : { attempts: 0, last_error: FEHLERTEXTE[3] })), { altbestand: 2575 });
    const r = await pruefe();
    assert.equal(r.bereit, true);
    assert.equal(r.warteschlange.zustand, "kritisch");
    assert.equal(r.warteschlange.kennzahlen.endgueltigFehlerAktuell, 1);
  });
  await t.test("eine unvollständige Lesung hält weiter an", async t => {
    terminalerBestand(t, Array.from({ length: 1500 }, (_, i) => terminalZeile(i)),
      { stoerung: (seite, nr) => nr === 2 ? null : seite });
    const r = await pruefe();
    assert.equal(r.bereit, false);
    assert.deepEqual(r.gruende, ["warteschlange:terminale-klassen-unbestaetigt"]);
  });
});

test("DLQ-Lesegrenze beendet nur vollständig bestätigte ID-Mengen ohne Folgeabfrage", async t => {
  const { jobQueueBlockiert } = require("../lib/helmut/storage");
  const zeilen = Array.from({ length: 40 }, (_, index) => ({
    id: "00000000-0000-4000-8000-" + index.toString(16).padStart(12, "0"),
    job_type: "source_fetch", last_error: "quellenauftrag-fehlgeschlagen", finished_at: "2026-12-26T08:00:00Z"
  }));
  let antwort, cursor, folgelesung, fallback;
  ersetzeQueueTransport(t, (url, methode) => {
    if (url.pathname === "/rest/v1/rpc/helmut_jobs_blockiert") {
      assert.equal(methode, "POST");
      fallback++;
      return [{ blockiert: 40 }];
    }
    assert.equal(methode, "GET");
    if (url.pathname === "/rest/v1/helmut_quellen_dlq")
      return url.searchParams.has("job_id") ? [] : zeilen.map(row => ({ job_id: row.id }));
    assert.equal(url.pathname, "/rest/v1/helmut_jobs");
    assert.equal(url.searchParams.get("status"), "eq.fehlgeschlagen");
    assert.equal(url.searchParams.get("order"), "id.asc");
    if (url.searchParams.has("wiedervorlagen")) return [];
    assert.equal(url.searchParams.get("and"), "(id.in.(" + zeilen.map(row => row.id).join(",") + "))");
    const id = url.searchParams.get("id");
    cursor.push(id);
    return id ? folgelesung : antwort;
  });
  const ohneLetzte = zeilen.slice(0, -1);
  const fortsetzen = "gt." + ohneLetzte.at(-1).id;
  for (const [name, seite, folge, anzahl, erwartetCursor, erwartetFallback] of [
    ["vollständig", zeilen, [], 40, [null], 0],
    ["eine ID fehlt", ohneLetzte, [], 39, [null, fortsetzen], 0],
    ["letzte ID auf Folgeseite", ohneLetzte, zeilen.slice(-1), 40, [null, fortsetzen], 0],
    ["doppelte ID am Seitenende", [...zeilen, zeilen.at(-1)], [], null, [null], 1],
    ["fremde UUID", [...ohneLetzte, { ...zeilen.at(-1), id: "ffffffff-ffff-4fff-8fff-ffffffffffff" }], [], null, [null], 1],
    ["ungültige ID", [...ohneLetzte, { ...zeilen.at(-1), id: null }], [], null, [null], 1]
  ]) {
    antwort = seite; folgelesung = folge; cursor = []; fallback = 0;
    const ergebnis = await jobQueueBlockiert();
    assert.equal(ergebnis.verfuegbar, true, name);
    assert.equal(ergebnis.aktuell, anzahl, name);
    assert.equal(ergebnis.blockiert, anzahl ?? 40, name);
    assert.deepEqual(cursor, erwartetCursor, name);
    assert.equal(fallback, erwartetFallback, name);
  }
});

test("Dauerhaft blockierte Fehler bleiben gemeldet, bewusst abgeschlossene Aufträge werden getrennt", async () => {
  const { jobQueueBlockiert } = require("../lib/helmut/storage");
  const env = { ...process.env }, fetchOriginal = globalThis.fetch;
  let konservativ = false;
  process.env.SUPABASE_URL = "https://example.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetisch";
  const zeilen = [
    { job_type: "source_fetch", last_error: "quellenauftrag-fehlgeschlagen", finished_at: "2026-12-10T00:00:00Z" },
    { job_type: "document_understanding", last_error: "modellausgang-unbekannt", finished_at: "2026-12-12T00:00:00Z" },
    { job_type: "document_understanding", last_error: "artikel-abseits: quelle", finished_at: "2026-12-08T00:00:00Z" },
    { job_type: "document_understanding", last_error: "nicht-mehr-relevant: artikel-warteschlange" },
    { job_type: "document_understanding", last_error: "titel-only: artikeltext-fehlt" }
  ].map((row, i) => ({ id: "00000000-0000-4000-8000-00000000000" + i, ...row }));
  globalThis.fetch = async (target, options) => {
    const url = new URL(target);
    assert.equal(url.origin, "https://example.invalid");
    if (url.pathname === "/rest/v1/helmut_jobs") {
      assert.equal(options?.method || "GET", "GET");
      assert.equal(url.searchParams.get("status"), "eq.fehlgeschlagen");
      if (url.searchParams.has("and")) {
        assert.match(url.searchParams.get("and"), /id\.in\.\(00000000-0000-4000-8000-000000000000\)/);
        return Response.json(url.searchParams.has("id") ? [] : zeilen.slice(0, 1));
      }
      assert.equal(url.searchParams.get("wiedervorlagen"), "gte.2");
      if (konservativ) return new Response("[]", { status: 400 });
      return Response.json(url.searchParams.has("id") ? [] : zeilen.slice(1));
    }
    if (url.pathname === "/rest/v1/helmut_quellen_dlq")
      return Response.json(url.searchParams.has("job_id") ? [] : [{ job_id: zeilen[0].id }, { job_id: zeilen[1].id }]);
    assert.equal(url.pathname, "/rest/v1/rpc/helmut_jobs_blockiert");
    assert.equal(options?.method, "POST");
    return Response.json([{ blockiert: 5, nach_typ: { document_understanding: 4, source_fetch: 1 } }]);
  };
  try {
    const geprueft = await jobQueueBlockiert();
    assert.equal(geprueft.blockiert, 2);
    assert.equal(geprueft.altbestand, 2);
    assert.equal(geprueft.aktuell, 0);
    assert.equal(geprueft.extern, 0);
    assert.equal(geprueft.gesperrt, 0);
    assert.deepEqual({ ...geprueft.nachTyp }, { source_fetch: 1, document_understanding: 1 });
    assert.equal(geprueft.aeltester, "2026-12-10T00:00:00Z");
    assert.equal(geprueft.bewusstGeschlossen, 3);
    konservativ = true;
    const fallback = await jobQueueBlockiert();
    assert.equal(fallback.blockiert, 5);
    assert.equal(fallback.bewusstGeschlossen, null);
  } finally {
    globalThis.fetch = fetchOriginal;
    for (const name of ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) {
      if (env[name] === undefined) delete process.env[name];
      else process.env[name] = env[name];
    }
  }
});

test("Blockierte Auftraege trennen Altbestand, externe Rechtefaelle und gesperrte Analysen", async () => {
  const { jobQueueBlockiert } = require("../lib/helmut/storage");
  const env = { ...process.env }, fetchOriginal = globalThis.fetch;
  process.env.SUPABASE_URL = "https://example.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetisch";
  const zeilen = [
    { id: "00000000-0000-4000-8000-000000000000", job_type: "source_fetch",
      last_error: "quellenauftrag-fehlgeschlagen", finished_at: "2026-12-10T00:00:00Z" },
    { id: "00000000-0000-4000-8000-000000000001", job_type: "document_understanding",
      last_error: "quellenauftrag-fehlgeschlagen", finished_at: "2026-12-25T01:00:00Z" },
    { id: "00000000-0000-4000-8000-000000000002", job_type: "document_understanding",
      last_error: "artikelkontext-offen: herausgeber-nicht-freigegeben", finished_at: "2026-12-25T01:00:00Z" },
    { id: "00000000-0000-4000-8000-000000000003", job_type: "document_understanding",
      last_error: "modellausgang-unbekannt: artikel bleibt durch CAS gesperrt", finished_at: "2026-12-25T01:00:00Z" }
  ];
  globalThis.fetch = async (target) => {
    const url = new URL(target);
    assert.equal(url.origin, "https://example.invalid");
    if (url.pathname === "/rest/v1/helmut_jobs")
      return Response.json(url.searchParams.has("id") ? [] : zeilen);
    if (url.pathname === "/rest/v1/helmut_quellen_dlq") return Response.json([]);
    throw Error("unerwarteter Pfad: " + url.pathname);
  };
  try {
    const r = await jobQueueBlockiert();
    assert.equal(r.blockiert, 4);
    assert.equal(r.altbestand, 1);
    assert.equal(r.aktuell, 1);
    assert.equal(r.extern, 1);
    assert.equal(r.gesperrt, 1);
  } finally {
    globalThis.fetch = fetchOriginal;
    for (const name of ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) {
      if (env[name] === undefined) delete process.env[name];
      else process.env[name] = env[name];
    }
  }
});

// 28.01.2027 im lokalen Wochenlauf: HTTP 503 am Donnerstag, ab Freitag liefert die Quelle wieder.
test("Ein Quellenausfall endet als Störung, sobald dieselbe Quelle wieder vollständig gelesen ist", async t => {
  const S = require("../lib/helmut/storage"), F = require("../lib/helmut/quellen-faelligkeit"), P = require("../lib/helmut/scalable-pipeline");
  const nr = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
  const quelle = { id: "statistik-feed", crawlMethod: "rss", url: "https://quelle.example.invalid/feed.xml", rssUrl: "https://quelle.example.invalid/feed.xml" };
  const job = (n, tag, status, mehr = {}) => ({ id: nr(n), tenant_id: null, job_type: "source_fetch", status, attempts: 3, max_attempts: 3,
    last_error: status === "fehlgeschlagen" ? "HTTP 503" : null, first_due_at: tag + "T04:30:00.000Z", finished_at: tag + "T05:00:00.000Z",
    payload: { art: "geteilt", quelle }, ...mehr });
  let jobs, belege, belegfehler;
  const beleg = async (j, ergebnis = { art: "keine-funde", rohIds: [], analyse: [] }) => F.speicher({ storeId: "main",
    request: async (_, { body }) => { const { id, data } = JSON.parse(body); belege.push({ id, data }); return [{ id, data }]; } })
    .sichern({ id: j.id, tenantId: j.tenant_id, firstDueAt: j.first_due_at, payload: j.payload }, ergebnis, Date.parse(j.finished_at) - 1000);
  ersetzeQueueTransport(t, (url, methode) => {
    const q = url.searchParams, offen = jobs.filter(j => j.status === "fehlgeschlagen");
    if (url.pathname.endsWith("/rpc/helmut_job_metrics")) return [{ endgueltig_fehler: offen.length }];
    assert.equal(methode, "GET");
    if (url.pathname === "/rest/v1/helmut_quellen_dlq") return [];
    const ids = /^in\.\((.*)\)$/.exec(q.get("id") || "")?.[1].split(",");
    if (url.pathname === "/rest/v1/helmut_store") return belegfehler ? null : belege.filter(b => ids.includes(b.id));
    assert.equal(url.pathname, "/rest/v1/helmut_jobs");
    if (ids) return jobs.filter(j => ids.includes(j.id));
    if (q.get("status") === "eq.erledigt") {
      assert.equal(q.get("payload->quelle->>id"), 'in.("statistik-feed")');
      return jobs.filter(j => j.status === "erledigt" && j.finished_at > q.get("finished_at").slice(3)).sort((a, b) => b.finished_at.localeCompare(a.finished_at));
    }
    return q.get("id") ? [] : offen;
  });
  const DO = "2027-01-28", FR = "2027-01-29", SA = "2027-01-30", ausfall = () => job(1, DO, "fehlgeschlagen");
  const pruefe = async (liste, belegt = liste.filter(j => j.status === "erledigt"), ergebnis) => {
    jobs = liste; belege = []; belegfehler = false;
    for (const j of belegt) await beleg(j, ergebnis);
    const { kennzahlen: k } = await S.jobQueueMetrics(), b = await S.jobQueueBlockiert();
    assert.deepEqual([b.aktuell, b.aufgeholt, b.blockiert], [k.endgueltig_fehler_aktuell, k.endgueltig_fehler_aufgeholt, k.endgueltig_fehler]);
    return [k.endgueltig_fehler_aktuell, k.endgueltig_fehler_aufgeholt];
  };
  assert.deepEqual(await pruefe([ausfall()]), [1, 0], "Der Ausfall selbst meldet sich");
  assert.deepEqual(await pruefe([ausfall(), job(2, FR, "erledigt")]), [0, 1], "Am Folgetag vollständig gelesen");
  const status = await P.betriebsstatus({ env: { HELMUT_SCALABLE_PIPELINE: "on" }, deps: { metrics: S.jobQueueMetrics, blockierte: S.jobQueueBlockiert,
    zurueckgestellte: async () => ({ verfuegbar: true, texte: [] }) } });
  assert.deepEqual((await lese(deps({ leseQueue: async () => status }))).befunde, [], "Health Watch ist wieder ruhig");
  assert.ok(status.befunde.includes("endgueltige-fehler-aufgeholt:1"), "Der Ausfall bleibt als Geschichte sichtbar");

  const andere = { ...quelle, id: "statistik-feed", url: "https://quelle.example.invalid/anderer.xml", rssUrl: "https://quelle.example.invalid/anderer.xml" };
  for (const [name, liste, belegt, ergebnis] of [
    ["erneuter Ausfall nach der Erholung", [ausfall(), job(2, FR, "erledigt"), job(3, SA, "fehlgeschlagen")]],
    ["andere Adresse unter derselben Kennung", [ausfall(), job(2, FR, "erledigt", { payload: { art: "geteilt", quelle: andere } })]],
    ["anderes Mandat", [ausfall(), job(2, FR, "erledigt", { tenant_id: "synthetisch-a" })]],
    ["Erfolg vor dem Ausfall", [ausfall(), job(2, "2027-01-27", "erledigt")]],
    ["Abruf ohne Beleg", [ausfall(), job(2, FR, "erledigt")], []],
    ["nur teilweise gelesen", [ausfall(), job(2, FR, "erledigt")], undefined, { art: "teilweise", rohIds: [], analyse: [] }],
    ["Archivauftrag", [job(1, DO, "fehlgeschlagen", { payload: { art: "person-archiv", quelle } }), job(2, FR, "erledigt")]],
    ["gescheiterte Auswertung", [job(1, DO, "fehlgeschlagen", { job_type: "document_understanding" }), job(2, FR, "erledigt")]]
  ]) {
    const erwartet = name.startsWith("erneuter") ? [1, 1] : [1, 0];
    assert.deepEqual(await pruefe(liste, belegt, ergebnis), erwartet, name);
  }
  await pruefe([ausfall(), job(2, FR, "erledigt")]);
  belegfehler = true;
  assert.equal((await S.jobQueueMetrics()).kennzahlen.endgueltig_fehler_aktuell, 1, "Ein Lesefehler macht keinen Ausfall erledigt");
});

test("Historische und verworfene Faelle bleiben sichtbar, aber ohne aktiven Befund; neue Fehler melden weiter", async () => {
  const { klassifiziereUnbekanntenGrund, vorHistorischemStand, fasseUnbekannteAusgaengeZusammen
  } = require("../lib/helmut/befundklassen");
  assert.equal(klassifiziereUnbekanntenGrund("validierung-fehlgeschlagen"), "verworfen");
  assert.equal(klassifiziereUnbekanntenGrund("modellfehler:OpenAI request timeout"), "modellfehler");
  assert.equal(klassifiziereUnbekanntenGrund("modellfehler:Azure HTTP 500"), "anbieterfehler");
  assert.equal(klassifiziereUnbekanntenGrund("modellfehler:Azure HTTP 429"), "anbieterfehler");
  assert.equal(klassifiziereUnbekanntenGrund("modellfehler:Azure HTTP 400"), "modellfehler");
  assert.equal(klassifiziereUnbekanntenGrund("speicherfehler:x"), "speicherfehler");
  assert.equal(klassifiziereUnbekanntenGrund("absturz-nach-modellstart"), "absturz");
  assert.equal(vorHistorischemStand("2026-12-24T20:30:00Z"), true);
  assert.equal(vorHistorischemStand("2026-12-24T21:40:00Z"), false);
  assert.equal(vorHistorischemStand("2026-12-25T00:00:00Z"), false);
  const zusammengefasst = fasseUnbekannteAusgaengeZusammen([
    { letzter_grund: "modellfehler:Azure HTTP 500", updated_at: "2026-12-25T16:30:45Z" },
    { letzter_grund: "modellfehler:betriebskosten-abschluss-unbestaetigt", updated_at: "2026-12-25T16:30:45.113386Z" },
    { letzter_grund: "modellfehler:OpenAI request timeout", updated_at: "2026-12-25T17:05:00Z" },
    { letzter_grund: "modellfehler:betriebskosten-abschluss-unbestaetigt", updated_at: "2026-12-25T17:05:00Z" },
    { letzter_grund: "modellfehler:Azure HTTP 400", updated_at: "2026-12-25T17:05:00Z" }
  ]);
  assert.equal(zusammengefasst.aktuell, 3);
  assert.equal(zusammengefasst.altbestand, 1);
  assert.equal(zusammengefasst.anbieterfehler, 1);
  assert.equal(zusammengefasst.modellfehler, 4);

  const altQueue = { ...queue,
    kennzahlen: { abgelaufeneLeases: 0, endgueltigFehler: 2575,
      endgueltigFehlerAktuell: 0, endgueltigFehlerAltbestand: 2575 },
    blockiert: { anzahl: 665, aktuell: 0 } };
  const altCas = { verfuegbar: true,
    zustaende: [{ zustand: "unbekannt", anzahl: 339 }],
    ausgaenge: { gesamt: 339, aktuell: 0, altbestand: 43, verworfen: 296,
      modellfehler: 28, speicherfehler: 6, absturz: 9, sonstig: 0 } };
  const alt = await lese(deps({ leseQueue: async () => altQueue }, {
    verstehenKennzahlen: async () => altCas }));
  assert.deepEqual(alt.befunde, []);

  const neu = await lese(deps({
    leseQueue: async () => ({ ...altQueue,
      kennzahlen: { ...altQueue.kennzahlen, endgueltigFehler: 2576, endgueltigFehlerAktuell: 1 },
      blockiert: { anzahl: 665, aktuell: 0 } })
  }, {
    verstehenKennzahlen: async () => ({ ...altCas,
      zustaende: [{ zustand: "unbekannt", anzahl: 340 }],
      ausgaenge: { ...altCas.ausgaenge, gesamt: 340, aktuell: 1, modellfehler: 29 } })
  }));
  assert.deepEqual(new Set(neu.befunde), new Set([B.terminal, B.casOffen]));

  const blockNeu = await lese(deps({
    leseQueue: async () => ({ ...altQueue, blockiert: { anzahl: 666, aktuell: 1 } })
  }, { verstehenKennzahlen: async () => altCas }));
  assert.ok(blockNeu.befunde.includes(B.terminal));

  const kaputt = await lese(deps({}, {
    verstehenKennzahlen: async () => ({ verfuegbar: true, zustaende: [],
      ausgaenge: { gesamt: 1, aktuell: "nicht-eine-zahl" } })
  }));
  assert.ok(kaputt.befunde.includes(B.casUnbekannt));
});

test("Eine nutzbare Teilfassung bleibt sichtbar. Ein Radar-Ausfall ist keine Ruhelage", async () => {
  const paket = stand("2026-12-12", "2026-12-12T06:28:00Z", undefined, false);
  paket.briefing.currentHelmutState.emptyState.kind = "gap";
  paket.briefing.currentHelmutState.versorgung.informationsluecken = ["NUR-IM-PRIVATEN-PAKET"];
  paket.briefing.vorlaeufigerBriefingstand = { version: 1, tag: "2026-12-12", zustand: "vorlaeufig" };
  paket.briefing.currentRadarState.emptyState.kind = "gap";
  const r = await lese(deps({ morgen: true, lesePaket: () => paket,
    leseQuellen: () => ({ ...versorgt, zustand: "offen", pflichtAbrufabdeckung: { geplant: 4, bestaetigt: 3 } }) }));
  assert.deepEqual(new Set(r.befunde), new Set([
    "briefing-paket-unvollstaendig", "pflichtquellen-unvollstaendig", "pflichtinformationen-unvollstaendig", "radar-fachlich-unbrauchbar",
    "briefing-ohne-tagesmeldung"
  ]));
  assert.doesNotMatch(JSON.stringify(r), /NUR-IM-PRIVATEN-PAKET/);
});

// #1803: Eine vollständige Tagesausgabe darf ohne persönlichen Arbeitsauftrag erscheinen.
function informationsstand() {
  const tag = "2026-12-12", zeit = "2026-12-12T06:28:00Z";
  const paket = stand(tag, zeit), { briefing } = paket;
  Object.assign(briefing.currentHelmutState, { emptyState: { kind: "information" },
    informationsfensterStart: require("../lib/helmut/briefing-frische").frischeFenster({ jetzt: zeit }).start });
  briefing.items = [{ aktuellerInformationsbeleg: true, decision: "Beobachten", recommendedAction: "",
    summary: "Belegter Sachstand", whyItMatters: "Der Entwurf berührt Ihre Ausschussarbeit.",
    primarySource: { url: "https://quelle.example.invalid/original", publishedAt: "2026-12-12T05:00:00Z" } }];
  return paket;
}

test("Vollständige Informationsausgabe ohne Arbeitsauftrag ist kein Briefingausfall", async () => {
  const pruefe = async paket => (await lese(deps({ morgen: true, lesePaket: () => paket }))).befunde;
  assert.deepEqual(await pruefe(informationsstand()), []);

  // Kompakte Antwort: Informationskarten jenseits der Kappung, Auslieferung hat sie bereits bestätigt.
  const gekappt = informationsstand();
  delete gekappt.briefing.items[0].aktuellerInformationsbeleg;
  gekappt.briefing.vorlaeufigerBriefingstand = { version: 1, tag: "2026-12-12", zustand: "informativ" };
  assert.deepEqual(await pruefe(gekappt), []);

  for (const [name, stoere] of [
    ["ohne Belegkarte", b => { b.items = []; }],
    ["ohne Originalquelle", b => { b.items[0].primarySource = null; }],
    ["alte Meldung", b => { b.items[0].primarySource.publishedAt = "2026-12-01T05:00:00Z"; }],
    ["ohne Mandatsbezug", b => { b.items[0].whyItMatters = ""; }],
    ["Fehlerstand", b => { b.currentHelmutState.errorState = { kind: "error" }; }],
    ["nicht verfügbar", b => { b.available = false; }],
    ["Bestätigung vom Vortag", b => { b.items = [];
      b.vorlaeufigerBriefingstand = { version: 1, tag: "2026-12-11", zustand: "informativ" }; }]
  ]) {
    const paket = informationsstand();
    stoere(paket.briefing);
    assert.deepEqual(await pruefe(paket), [B.briefingUnbrauchbar], name);
  }
});

// 30. und 31.01.2027 im lokalen Wochenlauf: alle Quellen gelesen, seit Donnerstag nichts Neues erschienen.
test("Ruhiges Wochenende mit vollständigem Paket ist kein Ausfall, ein Morgen ohne belegte Quellen schon", async () => {
  const { __prepareBriefingResponse: ausgabe } = require("../server"), { RUHE_MAX_STUNDEN } = require("../lib/helmut/briefing-frische");
  const pruefe = async (bauePaket, { stoere = () => {}, alterStunden = 42 } = {}) => {
    const { briefing } = bauePaket(), erzeugtAm = briefing.gespeicherterNachweis.erzeugtAm;
    briefing.currentHelmutState.versorgung.informationsluecken = [];
    const frischeKontext = { jetzt: winter, berlinTag: "2026-12-12", speicherFehler: null, fenster: null,
      datenstand: new Date(winter.getTime() - alterStunden * 3600000).toISOString(),
      lauf: { vertragVersion: 1, berlinTag: "2026-12-12", status: "erfolg", ausloeser: "morgenlauf", erzeugtAm } };
    stoere(briefing, frischeKontext);
    const antwort = ausgabe(briefing, { frischeKontext });
    return { befunde: (await lese(deps({ morgen: true, lesePaket: () => ({ briefing: antwort, frischeKontext }) }))).befunde,
      aktuell: antwort.freshness.vertrag.aktuell, zustand: antwort.currentHelmutState.status };
  };
  const ruhig = () => stand("2026-12-12", "2026-12-12T06:28:00Z");
  for (const [name, paket] of [["Ruhelage", ruhig], ["neue Informationen ohne Handlungsbedarf", informationsstand]])
    assert.deepEqual(await pruefe(paket), { befunde: [], aktuell: true, zustand: "empty" }, name);

  for (const [name, stoere, weitere = []] of [
    ["offene Pflichtquelle", b => { b.currentHelmutState.versorgung.informationsluecken = ["Parlamentsmeldungen"]; }, [B.informationenOffen]],
    ["Artikel ohne Auswertung", b => { b.currentHelmutState.versorgung.artikelLuecken = 2; }, [B.artikelOffen]],
    ["unbekannte Versorgung", b => { b.currentHelmutState.versorgung.zustand = "unbekannt"; }],
    ["Paket unvollständig", b => { b.paketStatus.vollstaendig = false; }, [B.paketTeilweise]],
    ["Morgenlauf gescheitert", (b, k) => { k.lauf.status = "fehler"; }],
    ["Quittung von gestern", (b, k) => { k.lauf.berlinTag = "2026-12-11"; }]
  ]) {
    const r = await pruefe(ruhig, { stoere });
    assert.equal(r.aktuell, false, name);
    assert.deepEqual(r.befunde, [...weitere, B.briefingUnbrauchbar].sort(), name);
  }
  // Eine Sitzung heute zu einer Drucksache von vorgestern: Das Datum bleibt als älter gekennzeichnet, das Briefing ist brauchbar.
  const termin = () => {
    const paket = ruhig(), anlass = { art: "bevorstehender-schritt", termin: "2026-12-12", documentIds: ["rd-1"], text: "TOP 1 heute", recommendation: "Drucksache prüfen",
      beleg: { documentId: "rd-1", url: "https://quelle.example.invalid/drucksache.pdf" }, profilbezug: { satz: "Ihr Hauptausschuss berät heute.", belege: [{ art: "haupt" }] } };
    Object.assign(paket.briefing.currentHelmutState, { status: "stale", staleState: true, emptyState: null, tagesAnlass: anlass, primaryItem: { id: "vg-1", title: "Drucksache", meldungAt: "2026-12-10T00:00:00Z" } });
    return paket;
  };
  assert.deepEqual(await pruefe(termin), { befunde: [], aktuell: true, zustand: "stale" }, "Termin heute mit älterer Drucksache");
  for (const [name, stoere] of [
    ["ohne Terminbeleg", b => { b.currentHelmutState.tagesAnlass = null; }],
    ["Morgenlauf gescheitert", (b, k) => { k.lauf.status = "fehler"; }],
    ["Quittung von gestern", (b, k) => { k.lauf.berlinTag = "2026-12-11"; }],
    ["Quellenversorgung unbekannt", b => { b.currentHelmutState.versorgung.zustand = "unbekannt"; }],
    ["Briefing mit Fehlerzustand", b => { b.currentHelmutState.errorState = true; }]
  ]) assert.deepEqual((await pruefe(termin, { stoere })).befunde, [B.briefingUnbrauchbar], `Termin heute, ${name}`);
  // Liefern alle Quellen tagelang nichts, ist eher das Lesen kaputt als die Lage ruhig.
  assert.deepEqual((await pruefe(ruhig, { alterStunden: RUHE_MAX_STUNDEN + 1 })).befunde, [B.briefingUnbrauchbar]);
});

test("Leeres Briefing mit gültiger Lage ist eine Störung, eine belegte Meldung daneben nicht", async () => {
  const mit = karten => {
    const paket = informationsstand(), b = paket.briefing;
    b.currentHelmutState.emptyState.kind = "gap";
    delete b.currentHelmutState.informationsfensterStart; // so baut es der Code
    b.vorlaeufigerBriefingstand = { version: 1, tag: "2026-12-12", zustand: "vorlaeufig" };
    b.items = karten(b.items);
    return paket;
  };
  const pruefe = async paket => (await lese(deps({ morgen: true, lesePaket: () => paket }))).befunde;
  // Gespeicherte Einträge ohne Beleg für heute zählen nicht als Meldung.
  assert.deepEqual(await pruefe(mit(() => [])), [B.briefingOhneMeldung]);
  assert.deepEqual(await pruefe(mit(k => Array(62).fill({ ...k[0], aktuellerInformationsbeleg: undefined }))), [B.briefingOhneMeldung]);
  assert.deepEqual(await pruefe(mit(k => k)), []);
  for (const luecke of [{ summary: " " }, { primarySource: null }])
    assert.deepEqual(await pruefe(mit(k => [{ ...k[0], ...luecke }])), [B.briefingOhneMeldung]);
});

test("Radar mit altem sichtbarem Stand oder ungeprüfter Leere fällt auf", async () => {
  for (const [ansicht, erwartet] of [
    [{ status: "stale", lastUpdated: "2026-12-11T06:20:00Z",
      articles: [{ sourceUrl: "https://quelle.example.invalid/original" }] }, B.radarAlt],
    [{ status: "fresh", lastUpdated: "2026-12-12T06:20:00Z" }, B.radarUnbrauchbar],
    [{ status: "empty", emptyState: { kind: "quiet" } }, B.radarUnbrauchbar]
  ]) {
    const paket = stand("2026-12-12", "2026-12-12T06:28:00Z");
    paket.briefing.currentRadarState = { generatedAt: "2026-12-12T06:28:00Z",
      status: ansicht.status, anzeige: ansicht };
    const r = await lese(deps({ morgen: true, lesePaket: () => paket }));
    assert.deepEqual(r.befunde, [erwartet]);
  }
});

test("Unbestimmte Queue und bestätigte kritische Fehler bleiben gleichzeitig sichtbar", async () => {
  const r = await lese(deps({
    leseQueue: () => ({ ...queue, zustand: "kritisch", blockiert: { anzahl: null },
      kennzahlen: { abgelaufeneLeases: 1, endgueltigFehler: 1 } }),
    leseLauf: () => laufstand(winter, { crawl: { status: "failed" } })
  }, {
    verstehenKennzahlen: () => ({ verfuegbar: true, zustaende: [{ zustand: "unbekannt", anzahl: 1 }] }),
    readAuthStore: () => ({ systemErrors: [{ scope: "server", createdAt: "2026-12-12T06:05:00Z",
      message: "POLITISCHER PRIVATTEXT", path: "https://intern.invalid", userId: "PRIVAT" }] })
  }));
  assert.deepEqual(new Set(r.befunde), new Set([
    B.queueUnbekannt, B.queueKritisch, B.lease, B.terminal, B.casOffen, B.laufFehler, B.serverFehler
  ]));
  assert.doesNotMatch(JSON.stringify(r), /PRIVAT|intern.invalid/);
});

test("Alter, Stillstand und manueller Rückweg der Laufquittungen bleiben getrennt", async () => {
  const alterLauf = { startedAt: "2026-12-12T05:20:00Z", createdAt: "2026-12-12T05:24:00Z" };
  for (const [laeufe, erwartet] of [
    [{ crawl: alterLauf, pipeline: {} }, ["quellenlauf-veraltet"]],
    [{ crawl: null, pipeline: {} }, ["quellenlauf-unbestimmt"]],
    [{ crawl: { status: "running", startedAt: "2026-12-12T06:28:59Z", createdAt: null } },
      ["quellenlauf-ohne-abschluss"]],
    [{ crawl: { status: "running", startedAt: "2026-12-12T06:34:00Z", createdAt: null } }, []],
    [{ crawl: { createdAt: null } }, ["quellenlauf-unbestimmt"]],
    [{ crawl: { createdAt: "2026-12-12T06:36:01Z" } }, ["quellenlauf-unbestimmt"]],
    [{ crawl: { status: "skipped" } }, ["quellenlauf-unbestimmt"]],
    [{ crawl: { status: "partial", planungsrestFortsetzbar: true }, pipeline: { status: "failed", ...alterLauf } }, []],
    [{ crawl: { status: "partial" } }, ["quellenlauf-abschluss-offen"]],
    [{ crawl: { abschlussUnauffaellig: false } }, ["quellenlauf-abschluss-offen"]],
    [{ pipeline: { status: "partial" } }, ["pipelinelauf-abschluss-offen"]],
    [{ pipeline: { status: "running", startedAt: "2026-12-12T06:28:59Z", createdAt: null } },
      ["pipelinelauf-ohne-abschluss"]],
    [{ pipeline: { status: "failed" } }, ["pipelinelauf-fehlgeschlagen"]]
  ]) {
    const r = await lese(deps({ leseLauf: () => laufstand(winter, laeufe) }));
    assert.deepEqual(r.befunde, erwartet);
    assert.equal(r.ok, erwartet.length === 0);
  }
});

test("Der private Watch vertraut dem aktiven Worker auch nach einem reinen App-Release", async t => {
  const commit = "a".repeat(40), instanz = "1".repeat(12), appCommit = "b".repeat(40);
  const proofPath = "/run/helmut-quellenworker-aktiv.json";
  const proofFd = -17;
  const utc = hhmmss => Date.parse("2026-12-27T" + hhmmss + "Z");
  const belegt = { version: 1, commit, instanz, gestartetMs: utc("20:55:00"), beobachtetMs: utc("22:40:01") };
  let proof = belegt, uid = 0, dateimodus = 0o644;
  let status = { commit, instanz }, nachBedarf;
  const pruefzeit = utc("22:42:00");
  let lesezeit = pruefzeit;
  t.mock.method(Date, "now", () => lesezeit);
  const oldExecutor = process.env.HELMUT_CRAWL_EXECUTOR;
  process.env.HELMUT_CRAWL_EXECUTOR = "hetzner";
  t.after(() => {
    if (oldExecutor === undefined) delete process.env.HELMUT_CRAWL_EXECUTOR;
    else process.env.HELMUT_CRAWL_EXECUTOR = oldExecutor;
  });
  const { openSync, fstatSync, closeSync, readFileSync } = fs;
  t.mock.method(fs, "openSync", (file, flags, ...args) => {
    if (file !== proofPath) return openSync(file, flags, ...args);
    assert.ok(flags & fs.constants.O_NOFOLLOW);
    if (!proof) throw Error("synthetisch fehlender Workerbeleg");
    return proofFd;
  });
  t.mock.method(fs, "fstatSync", (fd, ...args) => fd === proofFd
    ? { uid, mode: dateimodus, nlink: 1, size: 145, isFile: () => true } : fstatSync(fd, ...args));
  t.mock.method(fs, "closeSync", fd => { if (fd !== proofFd) closeSync(fd); });
  t.mock.method(fs, "readFileSync", (file, ...args) => {
    if (file === proofFd) return JSON.stringify(proof);
    if (typeof file === "string" && file.endsWith("/release.env")) return "HELMUT_COMMIT_SHA=" + appCommit + "\n";
    return readFileSync(file, ...args);
  });
  t.mock.method(require("../lib/helmut/quellen-automatik"), "pruefe", async ({ env, ganztags }) => {
    assert.equal(ganztags, true);
    assert.equal(env.HELMUT_SOURCE_MODE, "");
    nachBedarf?.();
    return { erlaubt: false, grund: "automatik-erledigt" };
  });
  const ziel = "https://monitor.example.invalid";
  const pfade = [];
  const supabaseRequest = supabaseNurLesen(ziel, async (url, opts) => {
    assert.equal(opts.method, "GET");
    pfade.push(url.pathname);
    if (url.pathname === "/rest/v1/helmut_jobs") {
      if (url.searchParams.get("select") === "id" && url.searchParams.get("limit") === "1") {
        assert.match(url.searchParams.get("or"), /due_at\.lte\.2026-12-27T22:30:06\.000Z/, "Maßgeblich ist der Zeitpunkt der Workerprüfung");
      }
      return [];
    }
    assert.equal(url.pathname, "/rest/v1/helmut_store");
    const id = (process.env.HELMUT_SUPABASE_STORE_ID || "main") + "-quellen-leerlauf-hetzner";
    assert.equal(url.searchParams.get("id"), "eq." + id);
    assert.equal(url.searchParams.get("limit"), "2");
    return [{ id, updated_at: "2026-12-27T22:30:07Z", data: {
      version: 2, ort: "hetzner-de", ...status, slot: "2026-12-27T22:30:00.000Z",
      beobachtetAm: "2026-12-27T22:30:06.000Z", entscheidung: "automatik-erledigt"
    } }];
  });
  const now = new Date(pruefzeit);
  const pruefe = () => lese(deps({ now, leseLauf: () => laufstand(now, { crawl: {
    startedAt: "2026-12-27T21:00:00Z", createdAt: "2026-12-27T21:00:19Z"
  } }) }, { supabaseRequest: (url, opts = {}) => supabaseRequest(ziel + url, { method: "GET", ...opts }) }));
  assert.deepEqual((await pruefe()).befunde, [], "App- und aktiver Worker-Commit dürfen unabhängig wechseln");
  assert.ok(pfade.includes("/rest/v1/helmut_store"));
  for (const [label, neuerBeleg] of [
    ["Worker-Wechsel", { ...belegt, commit: "c".repeat(40) }],
    ["Vorläufer im selben Release", { ...belegt, instanz: "2".repeat(12) }],
    ["Neustart desselben Containers", { ...belegt, gestartetMs: utc("22:35:00") }],
    ["Alter Istbeleg", { ...belegt, beobachtetMs: utc("22:25:00") }],
    ["Fehlender Istbeleg", null],
    ["Unbekanntes Format", { ...belegt, version: 9 }]
  ]) {
    proof = neuerBeleg;
    assert.deepEqual((await pruefe()).befunde, ["quellenlauf-veraltet"], label);
  }
  proof = belegt;
  uid = 123;
  assert.deepEqual((await pruefe()).befunde, ["quellenlauf-veraltet"], "Fremder Eigentümer");
  uid = 0;
  dateimodus = 0o664;
  assert.deepEqual((await pruefe()).befunde, ["quellenlauf-veraltet"], "Schreibbarer Beleg");
  dateimodus = 0o644;
  proof = { ...belegt, commit: "c".repeat(40), instanz: "3".repeat(12), gestartetMs: utc("22:29:00") };
  status = { commit: proof.commit, instanz: proof.instanz };
  assert.deepEqual((await pruefe()).befunde, [], "Erster passender Nachweis nach Worker-Wechsel");
  const vorBedarf = proof;
  for (const [label, danach, differenz, erwartet] of [
    ["Erneuerter Istbeleg zwischen Lesungen", { ...vorBedarf, beobachtetMs: pruefzeit + 100 }, 200, []],
    ["Zukunft bei der zweiten Lesung", { ...vorBedarf, beobachtetMs: pruefzeit + 201 }, 200, ["quellenlauf-veraltet"]],
    ["Inzwischen zu alter Beleg", vorBedarf, 15 * 60000, ["quellenlauf-veraltet"]],
    ["Releasewechsel zwischen Lesungen", { ...vorBedarf, commit }, 200, ["quellenlauf-veraltet"]],
    ["Andere Container-ID zwischen Lesungen", { ...vorBedarf, instanz }, 200, ["quellenlauf-veraltet"]],
    ["Neustart bei gleicher Docker-ID", { ...vorBedarf, gestartetMs: utc("22:41:59"),
      beobachtetMs: pruefzeit + 100 }, 200, ["quellenlauf-veraltet"]],
    ["Entwertung während der Bedarfsprüfung", null, 200, ["quellenlauf-veraltet"]]
  ]) {
    proof = vorBedarf;
    lesezeit = pruefzeit;
    nachBedarf = () => { proof = danach; lesezeit = pruefzeit + differenz; };
    assert.deepEqual((await pruefe()).befunde, erwartet, label);
  }
});

test("Die reguläre Mitternachtsquittung vom 28.12. braucht keinen Leerlaufnachweis", async () => {
  // 00:00:04–00:01:14 Berlin auf eae46f32. Zeiten und Zähler aus dem
  // Betriebsbeleg, die Laufkennung ist synthetisch.
  const row = {
    run_id: "cron-crawl-20261227230004-probe", process: "warteschlange-crawl", status: "success",
    started_at: "2026-12-27T23:00:04Z", finished_at: "2026-12-27T23:01:14Z",
    processed_count: 2, deferred_count: 0, failed_count: 0, reason: null, error_class: null
  };
  let leerlesungen = 0;
  const r = await lese(deps({
    now: new Date("2026-12-27T23:04:00Z"),
    leseLauf: () => require("../lib/helmut/pipeline-status").leseWarteschlangenLaeufe({
      nurHetznerCrawl: true, request: async (pfad, opts) => {
        assert.equal(opts.method, "GET");
        return pfad.includes("process=eq.warteschlange-crawl") ? [row] : [];
      }
    }),
    leseQuellenleerlauf: () => { leerlesungen++; return false; }
  }));
  assert.deepEqual(r.befunde, []);
  assert.equal(leerlesungen, 0);
});

test("Berliner Nachtslot 00:15 verhindert falsches quellenlauf-veraltet um 00:42 Berlin", async () => {
  // 00:42 Berlin am 26.12.2026 = 23:42 UTC am 25.12.2026. Der erste Berliner
  // Quellenlauf startete 00:15 Berlin (23:15 UTC) und liegt erst 27 Minuten zurück.
  const nacht = new Date("2026-12-25T23:42:00Z");
  const r = await lese(deps({ now: nacht, leseLauf: () => laufstand(nacht, {
    crawl: { startedAt: "2026-12-25T23:15:00Z", createdAt: "2026-12-25T23:20:00Z" }
  }) }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.befunde, []);
  assert.ok(!r.befunde.includes(B.laufAlt));
});

const app = () => new Response('<main id="app"></main><script src="client.js?v=1"></script>',
  { headers: { "content-type": "text/html; charset=utf-8" } });
const json = (data, status = 200) => Response.json(data, { status });
const bereit = () => json({ ok: true, ready: true, storage: true });
const baseUrl = "https://monitor.example.invalid";

test("Unabhängiger Prüfer liest ausschließlich feste GET-Ziele und authentifiziert nur den Monitor", async () => {
  const calls = [];
  const result = await run({ baseUrl, cronSecret: "lokaler-testschluessel", morgen: true, fetch: async (target, options) => {
    assert.equal(new URL(target).origin, baseUrl);
    const path = new URL(target).pathname;
    calls.push(path);
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(options.signal.aborted, false);
    if (path === "/api/cron/betriebsmonitor") {
      assert.equal(new URL(target).search, "?morgen=1");
      assert.equal(options.headers.Authorization, "Bearer lokaler-testschluessel");
      return json({ version: VERSION, modus: "morgen", morgen: "geprueft", ok: true, befunde: [] });
    }
    assert.equal(options.headers.Authorization, undefined);
    return path === "/" ? app() : bereit();
  } });
  assert.deepEqual(result, { ok: true, befunde: [] });
  assert.deepEqual(calls.sort(), ["/", "/api/cron/betriebsmonitor", "/api/release/public"]);
});

test("Ausfall, veralteter App-Stand und private Antwortinhalte ergeben nur feste Fehlermeldungen", async () => {
  const result = await run({ baseUrl, cronSecret: "lokaler-testschluessel", fetch: async target => {
    if (target.endsWith("/")) throw Error("DNS und geheimes Detail");
    if (target.endsWith("/api/release/public")) return json({ ok: true, ready: false, storage: true });
    return json({ version: VERSION, modus: "betrieb", morgen: "nicht-geprueft",
      ok: false, befunde: ["POLITISCHER PRIVATTEXT"] });
  } });
  assert.deepEqual(result.befunde, ["app-nicht-bereit", "app-shell-nicht-erreichbar", "monitor-antwort-unbestimmt"]);
  assert.equal(result.ok, false);

  const defekt = await run({ baseUrl, cronSecret: "lokaler-testschluessel", fetch: async target => {
    if (target.endsWith("/")) return new Response(null, { status: 302, headers: { location: "https://anders.invalid" } });
    if (target.endsWith("/api/release/public")) return new Response("Login", { status: 200 });
    return json({ version: VERSION, modus: "betrieb", morgen: "nicht-geprueft",
      ok: false, befunde: [B.lease] });
  } });
  assert.deepEqual(defekt.befunde, ["app-bereitschaft-unbestimmt", "app-shell-fehlt", B.lease].sort());
  assert.deepEqual(await run({ baseUrl: "https://nutzer:token@example.invalid/", fetch: () => assert.fail() }),
    { ok: false, befunde: ["monitor-herkunft-ungueltig"] });
});

test("Grüne Fremdantwort und fehlende Monitorantwort sind keine Betriebsfreigabe", async () => {
  for (const [monitorAntwort, befund] of [
    [() => json({ dryRun: true, ok: true, state: "Gesund" }), "monitor-antwort-unbestimmt"],
    [() => { throw Error("interner Verbindungsfehler"); }, "monitor-nicht-erreichbar"]
  ]) {
    const r = await run({ baseUrl, cronSecret: "lokaler-testschluessel", fetch: async target => {
      if (target.endsWith("/api/cron/betriebsmonitor")) return monitorAntwort();
      return target.endsWith("/") ? app() : bereit();
    } });
    assert.deepEqual(r, { ok: false, befunde: [befund] });
  }
});

test("Echter HTTP-Handler schützt Monitor vor fehlendem Bearer, POST und Query-Fallback", async () => {
  const konto = require("../lib/helmut/accounts");
  const monitor = require("../lib/helmut/betriebsmonitor");
  const handler = require("../server");
  const alt = { lese: monitor.lese, fehler: konto.recordSystemError, secret: process.env.CRON_SECRET };
  let reads = 0, writes = 0;
  process.env.CRON_SECRET = "nur-loopback-test";
  konto.recordSystemError = async () => { writes++; };
  monitor.lese = async ({ morgen }) => {
    reads++;
    if (morgen) throw Error("GEHEIMES-FEHLERDETAIL");
    return { version: VERSION, modus: "betrieb", morgen: "nicht-geprueft", ok: true, befunde: [] };
  };
  const server = http.createServer(handler);
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const target = "http://127.0.0.1:" + server.address().port + "/api/cron/betriebsmonitor";
    const headers = { Authorization: "Bearer nur-loopback-test" };
    assert.equal((await fetch(target + "?secret=nur-loopback-test")).status, 403);
    assert.equal((await fetch(target, { headers: { Authorization: "Bearer falsch" } })).status, 403);
    assert.equal((await fetch(target, { method: "POST", headers })).status, 405);
    assert.equal((await fetch(target + "?morgen=1&morgen=1", { headers })).status, 400);
    assert.equal(reads, 0);
    const ok = await fetch(target, { headers });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get("cache-control"), "no-store");
    assert.equal((await ok.json()).ok, true);
    const fehler = await fetch(target + "?morgen=1", { headers });
    assert.equal(fehler.status, 503);
    assert.deepEqual(await fehler.json(), { ok: false, grund: "monitor-nicht-lesbar" });
    assert.equal(reads, 2);
    assert.equal(writes, 0);
  } finally {
    monitor.lese = alt.lese;
    konto.recordSystemError = alt.fehler;
    if (alt.secret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = alt.secret;
    await new Promise(resolve => server.close(resolve));
  }
});

test("Geplanter externer Lauf kennt nur den öffentlichen Pfad. Der manuelle Job bleibt offline", () => {
  const workflow = fs.readFileSync(require.resolve("../.github/workflows/health-watch.yml"), "utf8");
  assert.match(workflow, /^\s*schedule\s*:\s*$/m);
  const [manuell, geplant] = workflow.split(/^  betriebsbeobachtung:/m);
  assert.match(manuell, /github\.event_name == 'workflow_dispatch'/);
  assert.match(manuell, /scripts\/lokal\.js -- node --test scripts\/health-watch-test\.js/);
  assert.doesNotMatch(manuell, /secrets\.|https?:\/\//);
  assert.match(geplant, /github\.event_name == 'schedule' && github\.ref == 'refs\/heads\/main' && vars\.HELMUT_HEALTH_WATCH_ACTIVE == '1'/);
  assert.match(geplant, /^ +BASE_URL: \$\{\{ vars\.HELMUT_PROD_URL \}\}$/m);
  const hostGuard = 'if [ "${BASE_URL:-}" != "https://app.mithelmut.de" ]; then';
  assert.match(geplant, /if \[ "\$\{BASE_URL:-\}" != "https:\/\/app\.mithelmut\.de" \]; then[^\S\n]*\n[^\n]*\n\s*exit 1\s*\n\s*fi/);
  assert.ok(geplant.indexOf(hostGuard) < geplant.indexOf("node scripts/health-watch-check.js"));
  assert.match(geplant, /health-watch-check\.js oeffentlich/);
  assert.doesNotMatch(geplant, /secrets\.|CRON_SECRET/);
});

test("Ohne konfigurierten Health-Watch-Host findet kein HTTP-Aufruf statt", async () => {
  for (const baseUrl of [undefined, ""]) {
    let aufrufe = 0;
    const result = await run({ baseUrl, cronSecret: "synthetisch", fetch: async () => { aufrufe++; } });
    assert.deepEqual(result, { ok: false, befunde: ["monitor-herkunft-ungueltig"] });
    assert.equal(aufrufe, 0);
  }
});

test("Öffentliche Probe ruft keinen privaten Pfad auf", async () => {
  const pfade = [];
  const r = await run({ baseUrl, nurOeffentlich: true, cronSecret: "lokaler-testschluessel",
    fetch: async (target, options) => {
      assert.equal(options.headers.Authorization, undefined);
      const pfad = new URL(target).pathname;
      pfade.push(pfad);
      return pfad === "/" ? app() : bereit();
    } });
  assert.equal(r.ok, true);
  assert.deepEqual(pfade.sort(), ["/", "/api/release/public"]);
});

test("Private Probe blockiert Provider, Schreibzugriffe und Weiterleitungen", async () => {
  const db = "https://speicher.example.invalid";
  let abrufe = 0;
  const lesen = supabaseNurLesen(db, async (_target, options) => {
    assert.equal(options.redirect, "error");
    abrufe++;
  });
  await lesen(db + "/rest/v1/briefings?select=id");
  await lesen(db + "/rest/v1/rpc/helmut_job_metrics", { method: "POST" });
  for (const [ziel, opts] of [
    [db + "/rest/v1/briefings", { method: "PATCH" }],
    [db + "/rest/v1/rpc/helmut_claim_jobs", { method: "POST" }],
    [db + "/rest/v1/rpc/helmut_claim_jobs", {}],
    [db + "/auth/v1/admin/users", {}],
    ["https://modell.example.invalid/rest/v1/briefings", {}]
  ]) await assert.rejects(lesen(ziel, opts), /monitor-speicherzugriff-gesperrt/);
  assert.equal(abrufe, 2);
});
