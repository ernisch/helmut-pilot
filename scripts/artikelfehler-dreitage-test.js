"use strict";

// Drei Tage Abruf und Auswertung mit genau den Artikelfaellen, die vom 17. bis 24.12.2026 als
// `quellenstand-nicht-bestaetigt` scheiterten. Echte Speicherung, echter Archivleser, echte
// Abruf- und Verstehensauftraege, virtuelle Uhr. Alle Texte sind erfunden. Kein Netz, kein Modell.
const A = require("node:assert/strict"), http = require("node:http");
Object.assign(process.env, { SUPABASE_URL: "http://127.0.0.1:9", SUPABASE_SERVICE_ROLE_KEY: "nur-lokale-attrappe",
  HELMUT_V3_STORE: "1", HELMUT_STORAGE_BACKEND: "supabase", HELMUT_STORE_CACHE_MS: "0", HELMUT_SUPABASE_TIMEOUT_MS: "3000",
  HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_SCALABLE_PIPELINE: "on" });
const S = require("../lib/helmut/storage"), D = require("../lib/helmut/dedup"), R = require("../lib/helmut/roh-quellenstaende");
const P = require("../lib/helmut/scalable-pipeline"), Q = require("../lib/helmut/quellen-auszug");
const { erzeugeSpeicherWarteschlange } = require("./fixtures/jobqueue-speicher-treiber");

const START = Date.parse("2026-12-21T00:10:00Z"), TAKT = 3 * 3600000, LAEUFE = 24;
const env = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_VERSTEHEN_CAS: "on", HELMUT_ARTIKELKONTEXT: "on" };
const text = kern => `${kern} ` + Array.from({ length: 6 }, (_, n) =>
  `In Abschnitt ${n + 1} erläutert die Mitteilung ausführlich, welche Folgen der Entwurf für Beschäftigte und Betriebe hätte.`).join(" ");
const google = n => `https://news.google.com/rss/articles/Beispiel_${n}?oc=5`;
const quelle = (sourceId, sourceName, sourceType, mehr = {}) => ({ sourceId, sourceName, sourceType, retrievalPathId: "rp-" + sourceId, linkType: "direct", ...mehr });
const BT = quelle("bundestag", "Bundestag", "bundestag"), HIB = quelle("general-hib", "Deutscher Bundestag", "bundestag");
const AUSSCHUSS_AUSWAERTIGES = quelle("bt-fach-auswaertiges-rss", "Auswärtiger Ausschuss — amtlicher RSS", "committee");
const BREG = quelle("bundesregierung", "Bundesregierung", "ministry"), VORGANG = quelle("signal-vorgaenge", "Vorgangsliste", "media");
const FACH = quelle("bt-fach-wahlpruefung-immunitaet-geschaeftsordnung-rss", "Bundestag Ausschuss", "bundestag"), RKI = quelle("fach-rki-beispiel-rss", "Robert Koch-Institut", "official"), DGB = quelle("dgb", "DGB", "association");
const spiegel = quelle("news-spiegel", "DER SPIEGEL", "media"), thema = name => quelle("signal-pflegekrise", name, "media");

// [ab Lauf, Fund]. Jede Quelle liefert ihren Artikel ab dann bei jedem Abruf erneut.
const u = { hib: "https://www.bundestag.de/presse/hib/kurzmeldungen-1000010", spd: "https://www.spdfraktion.de/presse/pressemitteilungen/beispielgesetz",
  tsp: "https://www.tagesspiegel.de/politik/beispielreform-1000011.html", puls1: "https://vorgangsliste.example.org/vorgang/1000012",
  puls2: "https://vorgangsliste.example.org/vorgang/1000013", seite: "https://www.bundestag.de/ausschuesse/wahlpruefung/beispiel-1000014",
  kabinett: "https://www.bundesregierung.de/breg-de/aktuelles/beispielkabinett-1000015", breg: "https://www.bundesregierung.de/breg-de/aktuelles/beispielentwurf-1000016",
  rki: "https://www.rki.de/DE/Aktuelles/beispielbericht.html", spiegel: "https://www.spiegel.de/politik/beispielstreit-a-1000017.html",
  dgb: "https://www.dgb.de/presse/beispielbeschluss",
  hibSpaet: "https://www.bundestag.de/presse/hib/kurzmeldungen-1000018", vorhaben: "https://www.bundesregierung.de/breg-de/aktuelles/beispielvorhaben-1000019",
  hibDokumentart: "https://www.bundestag.de/presse/hib/kurzmeldungen-1000081",
  dgbSpaet: "https://www.dgb.de/presse/beispielaufruf" };
const FAELLE = {
  "hib: vertauschte Anführungszeichen": { gelesen: 1, funde: [
    [0, { ...BT, url: u.hib, title: 'Fragen zu "Beispielrente" und "Beispielpflege"', content: text("Die Fraktion fragt nach der Beispielrente."), publishedAt: "2026-12-20T14:00:00Z" }],
    [1, { ...HIB, url: u.hib, title: "Fragen zu „Beispielrente„ und “Beispielpflege„ - Deutscher Bundestag", originalUrl: google(1), publishedAt: "2026-12-20T14:12:00Z" }]] },
  "Fraktion: neue Überschrift ohne Text": { gelesen: 0, funde: [
    [0, { ...quelle("fraction-spd", "SPD-Bundestagsfraktion", "party"), url: u.spd, title: "Beispielgesetz kommt - SPD-Bundestagsfraktion", publishedAt: "2026-12-20T09:00:00Z" }],
    [3, { ...quelle("fraction-spd", "SPD-Bundestagsfraktion", "party"), url: u.spd, title: "Beispielgesetz beschlossen - SPD-Bundestagsfraktion", publishedAt: "2026-12-20T09:00:00Z" }]] },
  "Zeitung: zwei Schreibweisen des Namens": { gelesen: 0, funde: [
    [0, { ...quelle("news-tagesspiegel", "Der Tagesspiegel", "media"), url: u.tsp, title: "Streit um Beispielreform - Der Tagesspiegel", publishedAt: "2026-12-20T17:00:00Z" }],
    [1, { ...thema("Tagesspiegel"), url: u.tsp, title: "Streit um Beispielreform - Tagesspiegel", publishedAt: "2026-12-20T17:00:00Z" }]] },
  "Verlagslink ohne Adresse": { gelesen: 0, funde: [
    [0, { ...quelle("news-taz", "taz", "media", { linkType: "publisher" }), url: null, title: "Beispielrente im Kabinett - taz.de", publishedAt: "2026-12-20T18:00:00Z" }],
    [2, { ...thema("taz.de"), linkType: "publisher", url: null, title: "Beispielrente im Kabinett - taz.de", publishedAt: "2026-12-20T18:00:00Z" }]] },
  "Vorgangsliste: Titel leicht ergänzt": { gelesen: 0, funde: [
    [0, { ...VORGANG, url: u.puls1, title: "Bericht über die Beispielgesellschaft", publishedAt: "2026-12-20T07:00:00Z" }],
    [4, { ...VORGANG, url: u.puls1, title: "Bericht über die Beispielgesellschaft (BG) GmbH", publishedAt: "2026-12-20T07:00:00Z" }]] },
  "Vorgangsliste: Nummer für neues Thema": { gelesen: 0, funde: [
    [0, { ...VORGANG, url: u.puls2, title: "Antrag zur Beispielpflege", publishedAt: "2026-12-20T07:00:00Z" }],
    [5, { ...VORGANG, url: u.puls2, title: "Verordnung über Beispielfischerei", publishedAt: "2026-12-20T07:00:00Z" }]] },
  "Ausschussseite: Ergebnis statt Ankündigung": { gelesen: 2, letzter: "Der Ausschuss hat die Einsprüche abgelehnt.", funde: [
    [0, { ...FACH, url: u.seite, title: "Ausschuss berät über Einsprüche", content: text("Der Ausschuss berät am Montag über Einsprüche."), publishedAt: null }, 8],
    [8, { ...FACH, url: u.seite, title: "Einsprüche abgelehnt", content: text("Der Ausschuss hat die Einsprüche abgelehnt."), publishedAt: null }]] },
  "Regierung: Suchfund nach dem Original": { gelesen: 1, funde: [
    [0, { ...BREG, url: u.kabinett, title: "Kabinett beschließt Beispielhilfe", content: text("Das Kabinett hat die Beispielhilfe beschlossen."), publishedAt: "2026-12-19T10:00:00Z" }],
    [2, { ...quelle("general-bundeskabinett", "bundesregierung.de", "ministry"), url: u.kabinett, title: "Beispielhilfe für Betriebe - Bundesregierung", originalUrl: google(2), publishedAt: "2026-12-20T10:00:00Z" }]] },
  "Regierung: Original nach dem Suchfund": { gelesen: 1, letzter: "Der Entwurf regelt die Beispielrente neu.", funde: [
    [0, { ...quelle("process-gesetzentwurf-arbeit-soziales", "bundesregierung.de", "ministry"), url: u.breg, title: "Neuer Entwurf zur Beispielrente - Bundesregierung", originalUrl: google(3), publishedAt: "2026-12-20T08:00:00Z" }],
    [3, { ...BREG, url: u.breg, title: "Neuer Entwurf zur Beispielrente", content: text("Der Entwurf regelt die Beispielrente neu."), publishedAt: "2026-12-20T08:00:00Z" }]] },
  "Behörde: eigener Bericht mit neuem Titel": { gelesen: 2, letzter: "Der Bericht nennt neue Zahlen.", funde: [
    [0, { ...RKI, url: u.rki, title: "Beispielbericht 50/2026", content: text("Der Bericht nennt erste Zahlen."), publishedAt: "2026-12-20T09:00:00Z" }, 6],
    [6, { ...RKI, url: u.rki, title: "Beispielbericht 51/2026", content: text("Der Bericht nennt neue Zahlen."), publishedAt: "2026-12-20T09:00:00Z" }]] },
  "Magazin: neue Überschrift, neue Uhrzeit": { gelesen: 0, funde: [
    [0, { ...spiegel, url: u.spiegel, title: "Streit in der Beispielkoalition - DER SPIEGEL", publishedAt: "2026-12-20T19:00:00Z" }],
    [1, { ...thema("DER SPIEGEL"), url: u.spiegel, title: "Beispielkoalition einigt sich - DER SPIEGEL", publishedAt: "2026-12-20T19:32:00Z" }]] },
  "Verband: Suchfund ohne den schon gelesenen Text": { gelesen: 1, funde: [
    [0, { ...DGB, url: u.dgb, title: "Bundesrat billigt Beispielbeschluss", content: text("Der Bundesrat hat den Beispielbeschluss gebilligt."), publishedAt: "2026-12-20T20:00:00Z" }],
    [2, { ...thema("DGB"), url: u.dgb, title: "Bundesrat billigt Beispielbeschluss - DGB", publishedAt: "2026-12-20T20:00:00Z" }]] },
  "Regierung: Original mit derselben Uhrzeit wie der Suchfund": { gelesen: 1, letzter: "Das Vorhaben stärkt die Beispielpflege.", funde: [
    [0, { ...quelle("general-bundesregierung-vorhaben", "bundesregierung.de", "ministry"), url: u.vorhaben, title: "Beispielpflege wird gestärkt - Bundesregierung", originalUrl: google(4), publishedAt: "2026-12-20T13:13:18Z" }],
    [2, { ...BREG, url: u.vorhaben, title: "Mehr Geld für die Beispielpflege", content: text("Das Vorhaben stärkt die Beispielpflege."), publishedAt: "2026-12-20T13:13:18Z" }]] },
  "hib: amtlicher Text nach dem Suchfund": { gelesen: 1, letzter: "Die Fraktion fordert die Beispielprämie.", funde: [
    [0, { ...HIB, url: u.hibSpaet, title: "Fraktion fordert „Beispielprämie“ - Deutscher Bundestag", originalUrl: google(5), publishedAt: "2026-12-20T15:12:00Z" }],
    [2, { ...BT, url: u.hibSpaet, title: 'Fraktion fordert "Beispielprämie"', content: text("Die Fraktion fordert die Beispielprämie."), publishedAt: "2026-12-20T15:00:00Z" }]] },
  "hib: Ausschuss-RSS korrigiert nur die Dokumentart im Auszug": { gelesen: 1, funde: [
    [0, { ...BT, url: u.hibDokumentart, title: "Synthetische Meldung zu Visa im Härtefallverfahren",
      content: "Auswärtiges/AntwortAufGroßeAnfrage Die fiktive Regierung hält die Beispielregelung für angemessen.",
      publishedAt: "2026-12-20T14:00:00Z" }, 1],
    [1, { ...AUSSCHUSS_AUSWAERTIGES, url: u.hibDokumentart, title: "Synthetische Meldung zu Visa im Härtefallverfahren",
      content: "Auswärtiges/Antwort Die fiktive Regierung hält die Beispielregelung für angemessen.",
      publishedAt: null }, 2]] },
  "Verband: eigener Text nach dem Suchfund": { gelesen: 1, letzter: "Der Verband ruft zur Beispielaktion auf.", funde: [
    [0, { ...thema("DGB"), url: u.dgbSpaet, title: "Aufruf zur Beispielaktion - DGB", originalUrl: google(6), publishedAt: "2026-12-20T16:20:00Z" }],
    [2, { ...DGB, url: u.dgbSpaet, title: "Verband ruft auf", content: text("Der Verband ruft zur Beispielaktion auf."), publishedAt: "2026-12-20T16:00:00Z" }]] }
};

const db = { roh: new Map(), archiv: new Map() };
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", d => { body += d; });
  req.on("end", () => {
    const url = new URL(req.url, "http://127.0.0.1"), q = url.searchParams, tabelle = url.pathname.replace("/rest/v1/", "");
    const antwort = (code, wert) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(wert == null ? "" : JSON.stringify(wert)); };
    if (tabelle === "raw_documents" && req.method === "POST") {
      const neu = [JSON.parse(body)].flat().filter(z => !db.roh.has(z.id));
      for (const z of neu) db.roh.set(z.id, z);
      return antwort(201, neu.map(z => ({ id: z.id })));
    }
    if (tabelle === "raw_documents" && req.method === "GET")
      return antwort(200, (q.get("id").match(/rd-[a-f0-9]{64}/g) || []).map(id => db.roh.get(id)).filter(Boolean));
    if (tabelle === "raw_documents" && req.method === "PATCH") {
      const id = q.get("id").slice(3), alt = db.roh.get(id);
      const passt = alt && [...q].every(([k, v]) => k === "select" || (v === "is.null" ? alt[k] == null : v === "not.is.null" ? alt[k] != null
        : v === "eq." + (k === "raw" ? JSON.stringify(alt[k]) : alt[k])));
      if (passt) db.roh.set(id, { ...alt, ...JSON.parse(body) });
      return antwort(200, passt ? [{ id }] : []);
    }
    if (tabelle === "helmut_store" && req.method === "GET") {
      const id = q.get("id").replace(/^eq\./, "");
      return antwort(200, db.archiv.has(id) ? [{ id, data: db.archiv.get(id) }] : []);
    }
    if (tabelle === "helmut_store" && req.method === "POST") {
      const z = JSON.parse(body);
      if (db.archiv.has(z.id)) return antwort(409, { message: "duplicate" });
      db.archiv.set(z.id, z.data);
      return antwort(201, null);
    }
    return antwort(200, []);
  });
});

async function dreiTage({ funde }) {
  db.roh.clear(); db.archiv.clear();
  let jetzt = START;
  const w = erzeugeSpeicherWarteschlange({ now: () => jetzt }), gelesen = [], abrufFehler = [];
  const deps = { env, now: () => jetzt, handler: P.HANDLER, hardeningConfig: () => ({ enabled: false }),
    persistRohdokumente: items => S.persistiereRohdokumenteWarteschlange(items, { tagesauswahl: true }),
    ladeRohdokumente: S.getRawDocumentsByIds, ladeRohdokumentStaende: (ids, staende) => S.ladeRohdokumentStaende(ids, staende),
    // Auftragssuche der Quittung: dieselben Filter wie PostgREST, gegen die lokale Warteschlange.
    request: async endpoint => {
      const url = new URL(endpoint, "https://local.invalid"); A.equal(url.pathname, "/rest/v1/helmut_jobs");
      const f = url.searchParams, passt = (wert, regel) => !regel || (regel.startsWith("in.(") ? regel.slice(4, -1).split(",").includes(wert) : regel === "eq." + wert);
      // Die lokale Warteschlange zaehlt job-00000001; der Leser verlangt wie in Produktion eine UUID.
      return structuredClone(w.alle().filter(j => passt(j.idempotency_key, f.get("idempotency_key")) && passt(j.status, f.get("status")))).map(j => ({ ...j, id: j.id.replace("job-", "00000000-0000-4000-8000-0000") }));
    },
    listFullProfiles: async () => [],
    vorbereiteGespeicherteInhalte: async ({ dokumente }) => ({ dokumente, artikelkontextVersorgung: async () => null,
      befund: dokumente.map(d => Q.hatOriginalinhalt(d) ? { id: d.id, status: "vorhanden" }
        : { id: d.id, status: "luecke", reason: "herausgeber-nicht-freigegeben" }) }),
    eagerUnderstanding: async docs => { gelesen.push(docs[0].summary);
      return { processed: 1, results: [{ status: "saved", vorgangId: "vg-beispiel", promptDokumentIds: [docs[0].id] }] }; },
    klassen: { belege: async () => ({ erlaubt: true, slot: "t" }), gebeFrei: async () => {} },
    enqueue: w.enqueue, finish: w.finish, extendLease: w.extendLease, zurueckstellen: w.zurueckstellen,
    fortschritt: async ({ id, payload }) => { w.alle().find(j => j.id === id).payload = structuredClone(payload); return { verfuegbar: true, uebernommen: true }; } };
  for (let lauf = 0; lauf < LAEUFE; lauf++) {
    jetzt = START + lauf * TAKT;
    for (const [ab, fund, bis = Infinity] of funde) {
      if (lauf < ab || lauf >= bis) continue;
      const items = [{ ...fund, retrievedAt: new Date(jetzt).toISOString() }];
      try {
        await P.HANDLER.source_fetch({ id: `abruf-${lauf}`, freshnessWindow: "2026-12-21T00Z", payload: { art: "geteilt", quelle: { id: "fixture-" + fund.sourceId } } }, // Der Katalog sperrt einige dieser Quellen; geprüft wird die Verarbeitung.
          { ...deps, crawlAllSources: async () => ({ rawItems: structuredClone(items), results: [{ ok: true, items: structuredClone(items) }] }) },
          { auftragsDeadlineMs: jetzt + 120000 });
      } catch (error) { abrufFehler.push(error.message); }
      jetzt += 60000;
    }
    for (let i = 0; i < 20; i++) {
      const { auftraege: [auftrag] } = await w.claim({ owner: "w", limit: 1, types: ["document_understanding"] });
      if (!auftrag) break;
      await P.fuehreAuftragAus({ auftrag, besitzer: "w", deps });
    }
  }
  return { gelesen, abrufFehler, auftraege: w.alle() };
}
// Offen bleiben darf nur, was wirklich fehlt: der Text. Beendet werden darf, was ueberholt ist.
const EHRLICH = /^(?:zurueckgestellt: )?(?:titel-only|herausgeber-nicht-freigegeben|artikelkontext-offen: herausgeber-nicht-freigegeben|nicht-mehr-relevant)/;

(async () => {
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  process.env.SUPABASE_URL = `http://127.0.0.1:${server.address().port}`;
  let rot = 0;
  for (const [name, fall] of Object.entries(FAELLE)) try {
    const w = await dreiTage(fall);
    const fehler = w.auftraege.filter(j => j.payload.artikelFehler || (j.status !== "erledigt" && !EHRLICH.test(j.last_error || "")));
    A.deepEqual([w.abrufFehler, fehler.map(j => `${j.status}: ${j.last_error}`)], [[], []]);
    A.equal(w.gelesen.length, fall.gelesen, `Auswertungen: ${w.gelesen.map(t => String(t).slice(0, 50)).join(" | ")}`);
    A.equal(w.gelesen.every(Boolean), true, "nie ohne Text auswerten");
    if (fall.letzter) A.ok(w.gelesen.at(-1).startsWith(fall.letzter), w.gelesen.at(-1).slice(0, 80));
    console.log("PASS " + name);
  } catch (error) { rot++; console.log(`FAIL ${name}\n     ${String(error.message).replace(/\s+/g, " ").slice(0, 400)}`); }
  await new Promise(r => server.close(r));
  const anzahl = Object.keys(FAELLE).length;
  console.log(`${anzahl - rot} von ${anzahl} Fällen über drei Tage ohne Artikelfehler`);
  process.exit(rot ? 1 : 0);
})();
