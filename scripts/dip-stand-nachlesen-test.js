"use strict";
// Beratungsstände nachlesen: simuliertes DIP, Ablage und Zähler im Speicher, virtuelle Uhr. Kein Netz.
const A = require("node:assert/strict");
const N = require("../lib/helmut/dip-stand-nachlesen"), B = require("../lib/helmut/dip-beratungsstand");
const position = require("./fixtures/dip-vorgangsfakten-amtlich.json").documents[0];
const STUNDE = 3600000, TAG = 24 * STUNDE, BEGINN = Date.parse("2027-01-04T23:00:00.000Z"); // 00:00 Uhr Berlin
const env = { DIP_API_KEY: "offline-dip", HELMUT_ANBIETER_STEUERUNG: "on" };
const json = (v, status = 200, typ = "application/json") => new Response(JSON.stringify(v), { status, headers: { "content-type": typ } });
const kopie = v => structuredClone(v);

function welt({ anzahl = 90, typ = i => i % 5 < 3 ? "Antrag" : "Gesetzgebung", stand = () => "Überwiesen" } = {}) {
  const w = { zeit: BEGINN, zeilen: new Map(), abrufe: [], konten: new Map(), sperre: null, antwort: null, dauer: 300, termine: [],
    weg: { id: "rp-dip", legacy_source_id: "dip", publisher_id: "publisher-dip.bundestag.de", method: "api", parser: "dip-json",
      url: "https://search.dip.bundestag.de/api/v1", status: "healthy", activation_mode: "always_on" } };
  const now = () => w.zeit;
  w.vorgaenge = Array.from({ length: anzahl }, (_, i) => ({ id: String(500001 + i), typ: typ(i), stand: stand(i),
    url: `https://dserver.bundestag.de/btd/21/0${String(10 + Math.floor(i / 100))}/210${String(1000 + i)}.pdf`, tag: BEGINN - (i % 60) * TAG }));
  const neueste = id => [...w.zeilen.values()].filter(z => z.id.startsWith(`offline-dipstand-${id}-`))
    .sort((a, b) => b.data.gelesenAm.localeCompare(a.data.gelesenAm))[0];
  w.stand = id => neueste(id)?.data;
  w.request = async (pfad, o = {}) => {
    if (w.speicherfehler?.(pfad)) throw Error("Speicher weg");
    const u = new URL(pfad, "http://localhost"), f = u.searchParams;
    if (u.pathname.endsWith("/retrieval_paths")) return [w.weg];
    if (u.pathname.endsWith("/raw_documents")) {
      A.equal(f.get("source_id"), "eq.dip");
      return w.vorgaenge.filter(v => v.tag >= Date.parse(f.get("published_at").slice(4))).sort((a, b) => b.tag - a.tag)
        .map(v => ({ url: v.url, published_at: new Date(v.tag).toISOString(), bezug: [{ id: v.id, titel: "T", vorgangstyp: v.typ }] }));
    }
    if (u.pathname.endsWith("/helmut_anbieter_fenster")) return [...w.konten].filter(([k, n]) => n > 0 && k.split("|").length === 3
      && Date.parse(k.split("|")[2]) >= Date.parse(f.get("fenster_start").slice(4))).map(([k]) => ({ schluessel: k.split("|").slice(0, 2).join("|") }));
    if (u.pathname.endsWith("/rpc/helmut_dip_juengste_staende")) {
      const ids = f.get("p_vorgang_ids").slice(1, -1).split(",");
      A(ids.length <= 12);
      return ids.map(neueste).filter(Boolean).map(z => ({ vorgang_id: z.data.vorgang.id, gelesenAm: z.data.gelesenAm, stand: z.data.vorgang.beratungsstand }));
    }
    A(u.pathname.endsWith("/helmut_store"));
    if (o.method === "POST") { const z = JSON.parse(o.body); w.zeilen.set(z.id, z); return [z]; }
    const z = w.zeilen.get(f.get("id").slice(3));
    return z ? [kopie(z)] : [];
  };
  w.fetch = async url => {
    const u = new URL(url), id = u.searchParams.get("f.vorgang") || u.pathname.split("/").at(-1);
    w.abrufe.push({ id, zeit: w.zeit });
    w.zeit += w.dauer;
    const besonders = w.antwort?.(id);
    if (besonders) return besonders();
    const v = w.vorgaenge.find(x => x.id === id);
    return u.pathname.endsWith("/vorgangsposition") ? json({ numFound: 1, cursor: "", documents: [{ ...position, vorgang_id: id }] })
      : json({ id, typ: "Vorgang", titel: "Testvorgang", vorgangstyp: v.typ, wahlperiode: 21, beratungsstand: v.stand,
        datum: position.datum, aktualisiert: "2026-09-20T09:00:00+02:00" });
  };
  // Dieselben Regeln wie helmut_anbieter_reserviere und helmut_anbieter_melde.
  const deps = {
    reserviere: async ({ schluessel, menge, grenzeTag }) => {
      if (w.sperre?.schluessel === schluessel && w.sperre.bis > w.zeit) return { erlaubt: false, grund: "schutzschalter-offen", fruehesteMs: w.sperre.bis - w.zeit };
      const konto = schluessel + "|" + new Date(w.zeit).toISOString().slice(0, 10), neu = (w.konten.get(konto) || 0) + menge;
      if (grenzeTag > 0 && neu > grenzeTag) return { erlaubt: false, grund: "tagesgrenze", fruehesteMs: 1000 };
      w.konten.set(konto, neu);
      return { erlaubt: true };
    },
    melde: async ({ schluessel, ok, schwelle, offenMs }) => {
      A.equal(schwelle, 1);
      w.sperre = ok ? null : { schluessel, bis: w.zeit + offenMs };
      return { zustand: ok ? "zu" : "offen" };
    }
  };
  w.lauf = (mehr = {}) => N.nachlesen({ deadlineMs: w.zeit + 290000, now, env, request: w.request, fetch: w.fetch, anbieterDeps: deps,
    speicher: B.speicher({ request: w.request, storeId: "offline", now }), leseTermine: async () => w.termine, ...mehr });
  // Alle Quellenfenster eines Berliner Tages; zwischen 06:45 und 07:30 gibt es keines.
  w.tag = async t => {
    for (let slot = 0; slot < 96; slot++) if (slot < 27 || slot >= 30) { w.zeit = BEGINN + t * TAG + slot * 15 * 60000; await w.lauf(); }
    w.zeit = BEGINN + (t + 1) * TAG;
  };
  w.alter = () => w.vorgaenge.map(v => w.stand(v.id) ? (w.zeit - Date.parse(w.stand(v.id).gelesenAm)) / TAG : Infinity);
  return w;
}
const tests = [], test = (name, fn) => tests.push([name, fn]);

test("90 offene Vorgänge: Rückstand in zwei Tagen gelesen, danach bleibt jeder Stand unter vier Tagen", async () => {
  const w = welt();
  const verlauf = [];
  for (let t = 0; t < 7; t++) { await w.tag(t); verlauf.push(w.alter()); }
  A(verlauf[1].every(Number.isFinite), "Nach zwei Tagen hat jeder Vorgang einen Stand");
  for (const alter of verlauf.slice(1)) A(Math.max(...alter) < 4, String(Math.max(...alter)));
  const jeTag = Object.values(Object.groupBy(w.abrufe, a => new Date(a.zeit).toISOString().slice(0, 10))).map(x => x.length);
  A(Math.max(...jeTag) <= 180, String(jeTag));
  // Nach dem Aufholen nur noch Erneuerungen, und die nur vor dem Redaktionsschluss.
  A(w.abrufe.filter(a => a.zeit > BEGINN + 2 * TAG).every(a => (a.zeit - BEGINN) % TAG < 6.75 * STUNDE));
});

test("Abgeschlossene Vorgänge und Anfragen kosten nichts; „Verabschiedet“ wird bis zur Verkündung gelesen", async () => {
  const staende = ["Abgelehnt", "Verkündet", "Verabschiedet", "Überwiesen"];
  const w = welt({ anzahl: 5, typ: i => i === 4 ? "Kleine Anfrage" : "Gesetzgebung", stand: i => staende[i] || "Noch nicht beantwortet" });
  for (let t = 0; t < 7; t++) await w.tag(t);
  const gelesen = w.vorgaenge.map(v => w.abrufe.filter(a => a.id === v.id).length / 3);
  A.deepEqual(gelesen.slice(0, 2), [1, 1]);
  A(gelesen[2] >= 2 && gelesen[3] >= 2, String(gelesen));
  A.equal(gelesen[4], 0);
});

test("Reihenfolge: Tagesordnung bis in einer Woche, dann nie gelesen, dann am längsten nicht gelesen", async () => {
  const w = welt({ anzahl: 6 }), [alt, aelter, nie, bald, spaet, frisch] = w.vorgaenge;
  const nr = v => require("../lib/helmut/dip-terminnachladung").nummerAusUrl(v.url);
  const in_ = tage => new Date(BEGINN + STUNDE + tage * TAG).toISOString().slice(0, 10);
  w.termine = [{ stand: { documents: [{ meetings: [{ day: in_(3) }], references: [nr(bald)] }, { meetings: [{ day: in_(20) }], references: [nr(spaet)] },
    { meetings: [{ day: in_(-3) }], references: [nr(alt)] }] } }, { stand: null }];
  const zeiten = new Map([[alt, 4], [aelter, 6], [bald, 1], [spaet, 5], [frisch, 1]].map(([v, t]) =>
    [v.id, { gelesenAm: new Date(BEGINN - t * TAG).toISOString(), stand: "Überwiesen" }]));
  await w.lauf({ speicher: { leseAbrufzeiten: async () => zeiten, speichern: async s => s } });
  A.deepEqual([...new Set(w.abrufe.map(a => a.id))], [bald, nie, aelter, spaet, alt].map(v => v.id));
});

test("429 und Ausfall: ein Abruf, dann eine Stunde Ruhe für alle; danach geht es weiter", async () => {
  for (const antwort of [() => json({}, 429), () => json({}, 503), () => json("x", 200, "text/html"), () => { throw Error("weg"); },
    () => new Response(new ReadableStream({ start: c => c.error(Error("abgerissen")) }), { headers: { "content-type": "application/json" } })]) {
    const w = welt({ anzahl: 20 });
    w.antwort = () => antwort;
    const erster = await w.lauf();
    A.equal(erster.gelesen, 0);
    A.match(erster.grund, /^dip-(?:http-\d+|transport)$/);
    for (let i = 1; i < 4; i++) { w.zeit = BEGINN + i * 15 * 60000; A.equal((await w.lauf()).grund, "anbietergrenze-schutzschalter-offen"); }
    A.equal(w.abrufe.length, 1);
    w.antwort = null; w.zeit = BEGINN + 2 * STUNDE;
    A.equal((await w.lauf()).gelesen, N.JE_FENSTER);
  }
});

test("Ein dauerhaft unlesbarer Vorgang hält die übrigen nicht auf und wird alle drei Tage versucht", async () => {
  const w = welt({ anzahl: 30 }), kaputt = w.vorgaenge.slice(0, 2).map(v => v.id);
  w.antwort = id => id === kaputt[0] ? () => json({}, 404) : id === kaputt[1] ? () => json({ id, typ: "Fremd" }) : null;
  for (let t = 0; t < 7; t++) await w.tag(t);
  A.equal(w.alter().filter(Number.isFinite).length, 28);
  for (const id of kaputt) {
    const tage = [...new Set(w.abrufe.filter(a => a.id === id).map(a => Math.floor(a.zeit / TAG)))];
    A(tage.length >= 2 && tage.every((t, i) => !i || t - tage[i - 1] >= 3), String(tage));
  }
});

test("Tagesgrenze und zwei gleichzeitige Worker: nie mehr als 180 Abrufe, kein Vorgang doppelt", async () => {
  const w = welt({ anzahl: 300 });
  w.zeit = BEGINN + 2 * STUNDE; // ein UTC-Tag
  for (let i = 0; i < 20; i++) { w.zeit = BEGINN + 2 * STUNDE + i * 15 * 60000; await Promise.all([w.lauf(), w.lauf()]); }
  A.equal(w.abrufe.length, 180);
  const jeVorgang = Object.values(Object.groupBy(w.abrufe, a => a.id)).map(x => x.length);
  A.deepEqual([jeVorgang.length, new Set(jeVorgang)], [60, new Set([3])]);
  A.equal((await w.lauf()).grund, "anbietergrenze-tagesgrenze");
});

test("Kein Abruf ohne Restzeit, ohne freigegebene Quelle oder bei Lesefehler; langsames DIP endet nach einer Minute", async () => {
  const w = welt({ anzahl: 20 });
  A.equal((await w.lauf({ deadlineMs: w.zeit + 20000 })).grund, "restzeit");
  A.equal((await w.lauf({ env: { DIP_API_KEY: "x" } })).grund, "dip-nicht-aktiv");
  w.weg.status = "disabled";
  A.equal((await w.lauf()).grund, "dip-quelle-nicht-aktiv");
  w.weg.status = "healthy";
  w.speicherfehler = pfad => pfad.includes("/rpc/");
  await A.rejects(w.lauf());
  A.equal(w.abrufe.length, 0);
  w.speicherfehler = null; w.dauer = 5000;
  const langsam = await w.lauf();
  A.equal(langsam.grund, "restzeit");
  A(w.zeit - BEGINN <= 60000);
});

test("Ein alter offener Stand gilt als unbekannt, ein Endstand bleibt", () => {
  const vor = tage => new Date(BEGINN - tage * TAG).toISOString();
  for (const [stand, tage, alt] of [["Überwiesen", 13, false], ["Überwiesen", 15, true], ["Noch nicht beantwortet", 15, true], [null, 15, true],
    ["Beantwortet", 90, false], ["Abgelehnt", 90, false], ["Verkündet", 90, false]])
    A.equal(B.veraltet(stand, vor(tage), BEGINN), alt, `${stand}, ${tage} Tage`);
  const url = "https://dserver.bundestag.de/btd/21/010/2101000.pdf";
  const zeige = (stand, tage) => B.anzeigeAusProjektion({ source_id: "dip", url, dip_hash: "a".repeat(64), dip_beratungsstaende: [{ vorgangId: "7", titel: "T",
    stand: { titel: "T", stand, schritte: [], gelesenAm: new Date(Date.now() - tage * TAG).toISOString() } }] }, url)[0];
  A.equal(zeige("Überwiesen", 2).stand, "Überwiesen");
  A.equal(zeige("Überwiesen", 40).stand, "unbekannt");
  A(zeige("Überwiesen", 40).gelesenAm, "Das Lesedatum bleibt sichtbar");
  A.equal(zeige("Abgelehnt", 40).stand, "Abgelehnt");
});

(async () => {
  A.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv");
  for (const [name, fn] of tests) { await fn(); console.log("PASS " + name); }
  console.log(`dip-stand-nachlesen: ${tests.length} bestanden`);
})().catch(fehler => { console.error(fehler); process.exit(1); });
