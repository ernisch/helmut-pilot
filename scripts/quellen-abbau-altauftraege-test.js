"use strict";

// Abbauplan Schritt A: Aufträge und Dokumente bleiben gespeichert, wenn ihre Quelle aus dem Katalog entfernt wird. Ein Auftrag
// einer gesperrten Quelle endet dann gewollt, ein Auftrag einer erlaubten Quelle bleibt sichtbar. Ohne Netz, Modell, Production.
const A = require("node:assert/strict");
require("./fixtures/abbau-e-altbestand").imKatalog(); // Testdaten: Quellen, die Schritt E aus dem Katalog nahm.
const P = require("../lib/helmut/scalable-pipeline"), Auf = require("../lib/helmut/relevanz-aufraeumen");
const Katalog = require("../lib/helmut/sources"), Rechte = require("../lib/helmut/quellenrechte");
const Frist = require("../lib/helmut/quellen-medienfrist"), R = require("../lib/helmut/artikel-tagesrelevanz");
const { erzeugeSpeicherWarteschlange } = require("./fixtures/jobqueue-speicher-treiber");
const { altwege, altquelle } = require("./fixtures/google-altbestand");

const TAG = 86400000, ENTSTANDEN = Date.parse("2026-12-31T03:00:00Z"), JETZT = ENTSTANDEN + TAG + 1800000;
const ENV = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_JOB_DISPATCH_MODE: "off" };
const VOLL = [...Katalog.v1Sources];
const istGoogle = q => /^https:\/\/news\.google\.com\//.test(q.rssUrl || q.url || "");
const tests = [], test = (name, lauf) => tests.push([name, lauf]);

// Der Katalog ohne die genannten Quellen, so wie nach dem späteren Abbau.
async function ohneKatalog(weg, lauf) {
  Katalog.v1Sources.splice(0, Infinity, ...VOLL.filter(q => !weg(q)));
  try { return await lauf(); } finally { Katalog.v1Sources.splice(0, Infinity, ...VOLL); }
}
const quelle = (id, url) => ({ id, retrievalPathId: "rp-" + id, type: "media", category: "probe", crawlMethod: "rss",
  url, rssUrl: url, rssUrls: [url], active: true });
const ausKatalog = id => { const { rechtePause, rechtePauseSeit, ...q } = VOLL.find(s => s.id === id) || altquelle(id); return { ...q, retrievalPathId: "rp-" + id }; };
// Seit Schritt B stehen diese Wege wirklich nicht mehr im Katalog; die Liste ist eingefroren.
const GOOGLE_IDS = altwege.map(w => w.id).filter(id => Frist.GESPERRTE_MEDIENQUELLEN.has(id));
function leererPlan() {
  const tag = "2027-01-01";
  return { version: 1, tag, auftraege: [], tagesplan: null, cursor: 0, zustand: "fertig",
    manifestHash: require("../lib/helmut/briefing-speicher").hash([tag, [], null]) };
}
// Echter Auftragskern mit Speicherwarteschlange. `alter`: eingereiht gestern oder heute.
async function fuehreAus(q, { gestern = true, abruf = null } = {}) {
  let zeit = gestern ? ENTSTANDEN : JETZT - 600000;
  const queue = erzeugeSpeicherWarteschlange({ now: () => zeit }), aufrufe = [], abschluesse = [];
  const verboten = name => async () => { aufrufe.push(name); A.fail(name); };
  const { id } = await queue.enqueue({ jobType: "source_fetch", idempotencyKey: "source_fetch|geteilt|" + q.id, tenantId: null,
    dueAt: new Date(zeit).toISOString(), freshnessWindow: "2026-12-31T00Z", maxAttempts: 1, payload: { art: "geteilt", quelle: q } });
  zeit = JETZT;
  const deps = { env: ENV, now: () => zeit, handler: P.HANDLER, klassen: {}, leseHeutigenQuellenplan: async () => leererPlan(),
    hardeningConfig: () => ({ enabled: false }), crawlAllSources: abruf || verboten("Quellenabruf"),
    quellenbelegSpeicher: () => ({ lesen: async () => null, sichern: verboten("Quittung") }),
    persistRohdokumente: verboten("Dokument"), runUnderstandingShadow: verboten("Modellaufruf"), enqueue: verboten("Auftrag"),
    budget: new Proxy({}, { get: () => A.fail("Budgetzugriff") }), extendLease: queue.extendLease, zurueckstellen: queue.zurueckstellen,
    finish: async r => { abschluesse.push(r); return queue.finish(r); } };
  const claim = await queue.claim({ owner: "probe", limit: 1, leaseMs: 120000 });
  const r = await P.fuehreAuftragAus({ auftrag: claim.auftraege[0], deps, besitzer: "probe", restzeitMs: 60000 });
  return { ...r, zeile: queue._zeilen.get(id), aufrufe, abschluesse };
}
// Der Abruf endet an der echten Rechteschranke, wie im Crawler.
const schranke = async ([q]) => { Rechte.pruefeAbruf(q.rssUrl); throw Error("Schranke offen"); };

test("Altauftrag einer gesperrten Quelle ohne Katalogeintrag endet gewollt, nicht als Fehler", async () => {
  for (const id of ["news-spiegel", "committee-finanzen", "partei-spd-direkt-rss", "tagesschau-politik"]) {
    const q = ausKatalog(id);
    await ohneKatalog(s => s.id === id, async () => {
      for (const gestern of [true, false]) {
        const r = await fuehreAus(q, { gestern, abruf: schranke });
        A.equal(r.ausgang, "erledigt", `${id} ${gestern ? "gestern" : "heute"}: ${r.fehler}`);
        A.equal(r.zeile.status, "erledigt"); A.equal(r.bilanz.endgueltigFehlgeschlagen, 0);
        A.equal(r.abschluesse.length, 1); A.equal(r.abschluesse[0].error, null);
        A.deepEqual(r.aufrufe, [], "kein Abruf, kein Modell, keine Quittung");
      }
    });
  }
});

test("Gegenprobe: Altauftrag einer erlaubten Quelle ohne Katalogeintrag wird nicht still geschlossen", async () => {
  const erlaubt = [ausKatalog("fach-irights-rss"), quelle("probe-nur-titel", "https://www.dji.de/feed.xml")];
  for (const q of erlaubt) {
    A.equal(Rechte.quelleGesperrt(q), null, q.id);
    await ohneKatalog(s => s.id === q.id, async () => {
      // Gestern eingereiht und heute nicht mehr geplant: Der Fehler bleibt sichtbar.
      const alt = await fuehreAus(q);
      A.equal(alt.ausgang, "endgueltig-fehlgeschlagen", q.id); A.match(alt.fehler, /^quellenbedarf-entfallen:/);
      // Heute eingereiht: Der Abruf findet statt, und sein Fehler bleibt ein Fehler.
      let abrufe = 0;
      const neu = await fuehreAus(q, { gestern: false, abruf: async () => { abrufe++; throw Error("probe-netzfehler"); } });
      A.equal(abrufe, 1, q.id); A.equal(neu.ausgang, "endgueltig-fehlgeschlagen"); A.match(neu.fehler, /probe-netzfehler/);
    });
  }
});

test("Ungültige Aufträge bleiben Fehler und verschwinden nicht hinter der Rechtesperre", async () => {
  const handler = payload => P.HANDLER.source_fetch({ id: "probe", tenantId: null, payload }, { env: ENV, now: () => JETZT }, {});
  await A.rejects(handler({ art: "geteilt" }), /payload-ungueltig/);
  await A.rejects(handler({ art: "geteilt", quelle: quelle("bt-termine-unbekannt", "https://www.bundestag.de/termine") }), /bundestag-termine-quelle/);
});

// ── Fristen ───────────────────────────────────────────────────────────────────
// Ein Verstehensauftrag wartet seit `tage` Tagen. Antwort: Hat das Aufräumen ihn geschlossen?
async function raeumtAuf(sourceId, tage, priority = 80) {
  const job = { id: "j", priority, first_due_at: new Date(JETZT - tage * TAG).toISOString(), payload: { dokumentIds: ["rd-a"] } };
  const r = await Auf.lauf({ jetztMs: JETZT, request: async (pfad, opts = {}) => opts.method === "PATCH" ? [{ id: "j" }]
    : pfad.includes("select=count") ? [{ count: 1 }] : pfad.includes("/raw_documents") ? [{ id: "rd-a", source_id: sourceId }] : [job] });
  return r.geschlossen === 1;
}
const wartefrist = (id, prioritaet = 80) => P.artikelFristen([{ source_id: id }], prioritaet).fensterMs / TAG;

test("Entfernte Google-News-Wege behalten 3 Tage, beim Aufräumen und beim Warten", async () => {
  const ids = GOOGLE_IDS;
  A.equal(ids.length, 155); A.equal(Frist.GESPERRTE_MEDIENQUELLEN.size, 189);
  A(!VOLL.some(istGoogle), "kein Google-News-Weg im Katalog");
  A(!VOLL.some(q => ids.includes(q.id)), "keine Altkennung im Katalog");
  for (const id of ids) { A.equal(wartefrist(id), 3, id); A.equal(await raeumtAuf(id, 4), true, id); A.equal(await raeumtAuf(id, 2), false, id); }
  // Die Auftragsklasse geht weiter vor: amtliche Priorität bleibt bei 14 Tagen.
  A.equal(wartefrist(ids[0], 40), 14); A.equal(await raeumtAuf(ids[0], 4, 40), false);
});

test("Jede gesperrte Katalogquelle behält nach dem Entfernen höchstens ihre heutige Frist", async () => {
  const gesperrt = VOLL.filter(q => Rechte.quelleGesperrt(q)), vorher = gesperrt.map(q => wartefrist(q.id));
  await ohneKatalog(q => gesperrt.includes(q), async () => {
    gesperrt.forEach((q, i) => A(wartefrist(q.id) <= vorher[i], `${q.id} fehlt in quellen-medienfrist.js`));
  });
});

test("Gegenprobe: Erlaubte und unbekannte Quellen behalten ihre Frist", async () => {
  for (const q of VOLL.filter(q => !Rechte.quelleGesperrt(q))) {
    A.equal(Frist.GESPERRTE_MEDIENQUELLEN.has(q.id), false, q.id);
    A.equal(wartefrist(q.id), R.fensterTageFuerDokument({ source_id: q.id }, 80), q.id);
  }
  for (const id of ["probe-unbekannt", "", null, undefined]) { A.equal(wartefrist(id), 14); A.equal(await raeumtAuf(id, 4), false); }
  A.equal(wartefrist("dip"), 14);
});

(async () => {
  let fehler = 0;
  for (const [name, lauf] of tests) {
    try { await lauf(); console.log("ok - " + name); } catch (error) { fehler++; console.error("NICHT OK - " + name + "\n", error); }
  }
  console.log(`${tests.length - fehler}/${tests.length} Altaufträge entfernter Quellen`);
  if (fehler) process.exitCode = 1;
})();
