"use strict";

// Befund 01.01.2027: Ein Ausschuss-Feed kannte eine Drucksache nur mit Überschrift, später lieferte DIP dasselbe PDF mit Text.
// Der DIP-Lauf wies die Fassung als `quellenstand-nicht-bestaetigt` ab, obwohl sie vollständig im Archiv lag. Echter Abruf-,
// Speicher- und Aufräumpfad gegen eine lokale PostgREST-Attrappe, die jsonb wie PostgreSQL ordnet. Alle Texte sind erfunden.
// Zweiter Befund vom selben Tag: DIP meldet eine Drucksache zuerst nur mit Überschrift und Urheber, der Text folgt Tage später. Er lag dann
// nur im Archiv. Erwähnung, Radar und Karten lesen aber die Dokumentzeile und sahen ihn nie.
const A = require("node:assert/strict"), http = require("node:http"), { randomUUID } = require("node:crypto");
Object.assign(process.env, { SUPABASE_URL: "http://127.0.0.1:9", SUPABASE_SERVICE_ROLE_KEY: "nur-lokale-attrappe",
  HELMUT_V3_STORE: "1", HELMUT_STORAGE_BACKEND: "supabase", HELMUT_STORE_CACHE_MS: "0", HELMUT_SUPABASE_TIMEOUT_MS: "3000",
  HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_SCALABLE_PIPELINE: "on" });
const S = require("../lib/helmut/storage"), D = require("../lib/helmut/dedup"), R = require("../lib/helmut/roh-quellenstaende");
const P = require("../lib/helmut/scalable-pipeline"), DIP = require("../lib/helmut/dip"), B = require("../lib/helmut/quellenstand-bindung");
const Queue = require("../lib/helmut/artikel-warteschlange"), { dipDocToRawItem } = require("../lib/helmut/scheduler");

const TAG = 86400000, JETZT = Date.now(), iso = ms => new Date(ms).toISOString(), tag = vor => iso(JETZT - vor * TAG).slice(0, 10);
const ENV = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_SOURCE_MODE: "on", HELMUT_ARTIKELKONTEXT: "on", HELMUT_SUCHWEGAUSZUEGE_HOSTS: "",
  DIP_API_KEY: "attrappe", HELMUT_ANBIETER_STEUERUNG: "on", HELMUT_TERMINNACHLADUNG: "off" };
const FEHLER = "artikel-eingangsfehler: quellenstand-nicht-bestaetigt";
const TEXT = "Der Bundestag fordert die Bundesregierung auf, die Förderung der Beispielregionen dauerhaft zu sichern und jährlich darüber zu berichten.";
const pdf = nr => `https://dserver.bundestag.de/btd/21/0${String(nr).slice(0, 2)}/210${nr}.pdf`;
const quelle = { id: "dip", retrievalPathId: "rp-dip", url: "https://search.dip.bundestag.de/api/v1", crawlMethod: "dip" };

function drucksache(nr, vorTagen = 2) {
  const d = DIP.normalizeDrucksache({ id: String(290000 + nr), titel: `Beispielregionen stärken ${nr}`, datum: tag(vorTagen), drucksachetyp: "Antrag",
    dokumentart: "Drucksache", wahlperiode: 21, urheber: [{ titel: "Fraktion Beispiel", bezeichnung: "Beispiel", einbringer: false, rolle: null }],
    fundstelle: { pdf_url: pdf(nr) }, vorgangsbezug: [{ id: String(340000 + nr), titel: "Beispielregionen stärken", vorgangstyp: "Antrag" }] });
  return { ...d, ueberweisung: "Ausschussüberweisung laut DIP: Ausschuss für Tourismus (federführend).", volltext: { auszug: TEXT, zeichen: TEXT.length, hash: "a".repeat(64) } };
}
const ohneText = (nr, vorTagen) => ({ ...drucksache(nr, vorTagen), ueberweisung: undefined, volltext: undefined });
const mitText = (nr, text, vorTagen) => ({ ...ohneText(nr, vorTagen), volltext: { auszug: text, zeichen: text.length, hash: "b".repeat(64) } });
const feedfund = (nr, mehr = {}) => ({ title: `Beispielregionen stärken ${nr} (PDF)`, url: pdf(nr), linkType: "direct", sourceId: "bt-fach-tourismus-rss",
  sourceName: "Ausschuss für Tourismus — amtlicher RSS", sourceType: "committee", retrievalPathId: "rp-bt-fach-tourismus-rss",
  publishedAt: null, retrievedAt: iso(JETZT - 5 * TAG), ...mehr });
const idVon = nr => D.toRawDocumentRow(feedfund(nr)).id;

// jsonb: kürzere Schlüssel zuerst, dann bytweise. Unabhängig vom Prüfling geschrieben.
const jsonb = v => Array.isArray(v) ? v.map(jsonb) : v && typeof v === "object"
  ? Object.fromEntries(Object.keys(v).sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).map(k => [k, jsonb(v[k])])) : v;
const zeitstempel = v => v == null ? v : iso(Date.parse(v)).replace("Z", "+00:00");
const alsZeile = z => ({ ...z, ...(z.raw ? { raw: jsonb(z.raw) } : {}), published_at: zeitstempel(z.published_at), retrieved_at: zeitstempel(z.retrieved_at) });
const db = { roh: new Map(), archiv: new Map(), jobs: [], patches: 0, verliere: null, vorCas: null };
const passt = (z, [k, f]) => f === "is.null" ? z[k] == null : f === "not.is.null" ? z[k] != null
  : f.startsWith("gte.") ? Date.parse(z[k]) >= Date.parse(f.slice(4))
    : f === "eq." + (z[k] && typeof z[k] === "object" ? JSON.stringify(z[k]) : z[k]);
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", d => { body += d; });
  req.on("end", () => {
    const url = new URL(req.url, "http://127.0.0.1"), q = url.searchParams, tabelle = url.pathname.replace("/rest/v1/", "");
    const filter = [...q].filter(([k]) => !["select", "order", "limit", "on_conflict"].includes(k));
    const antwort = (code, wert) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(wert)); };
    if (tabelle === "raw_documents" && req.method === "POST") {
      const neu = [JSON.parse(body)].flat().filter(z => !db.roh.has(z.id));
      for (const z of neu) db.roh.set(z.id, alsZeile(z));
      return antwort(201, neu.map(z => ({ id: z.id })));
    }
    if (tabelle === "raw_documents" && req.method === "GET") return antwort(200, (q.get("id").match(/rd-[a-f0-9]{64}/g) || [])
      .map(id => db.roh.get(id)).filter(Boolean).map(({ raw, ...z }) => ["*", "id,raw"].includes(q.get("select")) ? { ...z, raw }
        : { ...z, quellenabrufpfad: raw?.retrievalPathId ?? null, dip_quellfelder: raw?.helmutDipQuellfelder ?? null }));
    if (tabelle === "raw_documents" && req.method === "PATCH") {
      const alt = db.roh.get(q.get("id").slice(3)), ok = alt && filter.every(f => passt(alt, f));
      if (ok) { db.patches++; db.roh.set(alt.id, alsZeile({ ...alt, ...JSON.parse(body) })); }
      return antwort(200, ok ? [{ id: alt.id }] : []);
    }
    // Nachbildung von helmut_raw_document_cas. Die echte Funktion prüft scripts/fixtures/dip-textnachtrag-datenbank.js.
    if (tabelle === "rpc/helmut_raw_document_cas") {
      const { p_id, p_expected, p_next } = JSON.parse(body); db.vorCas?.(p_id);
      const alt = db.roh.get(p_id), gleich = (k, a, b) => /_at$/.test(k) ? Date.parse(a) === Date.parse(b) : JSON.stringify(jsonb(a ?? null)) === JSON.stringify(jsonb(b ?? null));
      const ok = Boolean(alt) && Object.keys(p_expected).every(k => gleich(k, alt[k], p_expected[k]));
      if (ok) { db.patches++; db.roh.set(p_id, alsZeile({ ...alt, ...p_next })); }
      return antwort(200, [{ id: p_id, uebernommen: ok }]);
    }
    if (tabelle === "helmut_store" && req.method === "GET") {
      const id = (q.get("id") || "").replace(/^eq\./, "");
      return antwort(200, db.archiv.has(id) ? [{ id, data: db.archiv.get(id) }] : []);
    }
    if (tabelle === "helmut_store" && req.method === "POST") {
      const z = JSON.parse(body);
      if (db.verliere?.(z)) return antwort(400, { message: "abgewiesen" });
      db.archiv.set(z.id, jsonb(z.data));
      return antwort(201, [{ id: z.id, data: db.archiv.get(z.id) }]);
    }
    if (tabelle === "helmut_jobs") {
      const treffer = db.jobs.filter(z => filter.every(f => passt(z, f)));
      if (req.method === "PATCH") for (const z of treffer) Object.assign(z, JSON.parse(body), { updated_at: iso(JETZT + ++db.patches) });
      return antwort(200, treffer);
    }
    return antwort(200, []);
  });
});
const leere = () => { db.roh.clear(); db.archiv.clear(); db.jobs = []; db.patches = 0; db.verliere = null; db.vorCas = null; };
const speichere = (...items) => S.persistiereRohdokumenteWarteschlange(items, { tagesauswahl: true });
const jobZeile = (job, mehr = {}) => ({ id: randomUUID(), job_type: job.jobType, tenant_id: null, idempotency_key: job.idempotencyKey, payload: job.payload,
  status: "wartend", last_error: null, attempts: 0, max_attempts: job.maxAttempts ?? 3, priority: job.priority ?? 80, finished_at: null, due_at: iso(JETZT),
  created_at: iso(JETZT), updated_at: iso(JETZT), lease_owner: null, lease_expires_at: null, quellen_prioritaet_tag: null,
  freshness_window: null, last_seen_window: null, ...mehr });
const enqueue = async job => {
  const alt = db.jobs.find(z => z.idempotency_key === job.idempotencyKey);
  if (!alt) db.jobs.push(jobZeile(job));
  return { verfuegbar: true, id: (alt || db.jobs.at(-1)).id, neu: !alt };
};
const profil = { id: "testmandat", parliamentType: "Bundestag", committee: "Ausschuss für Tourismus", focusTopics: ["Beispielregionen"], name: "Synthetisch",
  fullName: "Synthetisch", party: "SPD", state: "Niedersachsen", profileActive: true };
const katalog = { packages: [], packagePaths: [], retrievalPaths: [{ id: "rp-dip", legacy_source_id: "dip", publisher_id: "publisher-dip.bundestag.de",
  method: "api", parser: "dip-json", url: quelle.url, status: "healthy", activation_mode: "always_on" }] };
const dipLauf = docs => P.HANDLER.source_fetch({ id: randomUUID(), tenantId: null, freshnessWindow: tag(1) + "T00Z", firstDueAt: iso(JETZT),
  payload: { art: "dip-geteilt", quelle } }, { env: ENV, now: Date.now, request: S.supabaseRequest, enqueue,
  klassen: { belege: async () => ({ erlaubt: true, slot: "s" }), gebeFrei: async () => {} }, listFullProfiles: async () => [profil],
  leseDipKatalog: async () => katalog, dipQueueDocuments: async () => docs, dipDocToRawItem,
  persistRohdokumente: S.persistiereRohdokumenteWarteschlange, ladeRohdokumentStaende: S.ladeRohdokumentStaende
}, { auftragsDeadlineMs: Date.now() + 120000 });

// Der Zustand, den der alte Code hinterließ: Archivzeile unter dem Stand der Lieferung, kanonisch bleibt der Feedfund.
function alterStand(row) {
  const { id, url, canonical_url, title, summary, published_at, source_name, raw } = row;
  return require("node:crypto").createHash("sha256").update(JSON.stringify([id, url, canonical_url, title, summary,
    iso(Date.parse(published_at)), source_name, { helmutDipQuellfelder: raw.helmutDipQuellfelder }])).digest("hex");
}
function alterFehler(nr, vorTagen, { aendere = d => d } = {}) {
  const row = D.toRawDocumentRow({ ...dipDocToRawItem(drucksache(nr, vorTagen)), retrievalPathId: "rp-dip" }), stand = alterStand(row);
  db.archiv.set(`main-rohstand-${row.id.slice(3)}-${stand}`, jsonb({ version: 1, quellenHash: stand, dokument: aendere(row) }));
  const job = P.einzelArtikelAuftrag({ id: row.id, stand, maxAttempts: 1, payload: { artikelFehler: "quellenstand-nicht-bestaetigt" } });
  job.idempotencyKey += "|eingangsfehler";
  db.jobs.push(jobZeile(job, { status: "fehlgeschlagen", last_error: FEHLER, attempts: 1, finished_at: iso(JETZT - 3600000) }));
  return { row, stand, job: db.jobs.at(-1) };
}
const raeumeAuf = () => Queue.schliesseBelegteEingangsfehler({ env: ENV, jetztMs: JETZT }, { request: S.supabaseRequest });

const tests = [], test = (name, fn) => tests.push([name, fn]);

test("DIP liefert eine Drucksache, die der Ausschuss-Feed schon kannte: kein Fehler, DIP-Text geht in die Auswertung", async () => {
  leere(); await speichere(feedfund(9894));
  const id = idVon(9894), lauf = await dipLauf([drucksache(9894), drucksache(9895)]);
  A.equal(db.jobs.filter(j => j.payload.artikelFehler).length, 0, "kein Eingangsfehler");
  A.equal(lauf.abrufErgebnis.art, "rohfassungen"); A.equal(lauf.abrufErgebnis.eingangsfehler, undefined);
  A.equal(lauf.abrufErgebnis.analyse.length, 2); A.ok(lauf.abrufErgebnis.rohIds.includes(id));
  const row = db.roh.get(id);
  A.deepEqual([row.source_id, row.document_type, row.raw.retrievalPathId, row.link_type], ["dip", "Antrag", "rp-dip", null]);
  A.ok(row.summary.includes(TEXT)); A.ok(require("../lib/helmut/dip-quellfelder").lese(row), "Beleg und Spalten passen zusammen");
  const { stand } = lauf.abrufErgebnis.analyse.find(a => a.rohId === id);
  A.equal((await S.ladeRohdokumentStaende([id], { [id]: stand }))[0].source_id, "dip");
  // Der nächste Tageslauf meldet denselben Stand und legt nichts Neues an.
  const jobs = db.jobs.length, patches = db.patches;
  A.equal((await dipLauf([drucksache(9894)])).abrufErgebnis.analyse[0].stand, stand); A.deepEqual([db.jobs.length, db.patches], [jobs, patches]);
});

test("Ein alter Auftrag zum textlosen Feedfund endet, statt als Fehler stehen zu bleiben", async () => {
  leere(); const alt = (await speichere(feedfund(9894))).quellenstaende[idVon(9894)];
  await dipLauf([drucksache(9894)]);
  await A.rejects(P.HANDLER.document_understanding(P.einzelArtikelAuftrag({ id: idVon(9894), stand: alt }), { env: { ...ENV, HELMUT_VERSTEHEN_CAS: "on" },
    now: Date.now, ladeRohdokumente: async () => [], ladeRohdokumentStaende: S.ladeRohdokumentStaende }, {}), /^Error: nicht-mehr-relevant/);
});

test("Außerhalb des Zeitfensters wird die Drucksache abgelegt, ohne Fehler und ohne Auftrag", async () => {
  leere(); await speichere(feedfund(9894));
  const lauf = await dipLauf([drucksache(9894, 17)]);
  A.equal(lauf.abrufErgebnis.art, "rohfassungen"); A.deepEqual([lauf.abrufErgebnis.analyse, db.jobs], [[], []]);
});

test("Gegenprobe: Nimmt das Archiv die Fassung wirklich nicht an, bleibt es ein Eingangsfehler", async () => {
  for (const vorher of [[], [feedfund(9894)]]) {
    leere(); if (vorher.length) await speichere(...vorher);
    db.verliere = z => z.data.dokument.source_id === "dip" && z.data.dokument.url === pdf(9894);
    const lauf = await dipLauf([drucksache(9894), drucksache(9895)]);
    A.equal(lauf.abrufErgebnis.art, "teilweise"); A.equal(lauf.abrufErgebnis.eingangsfehler.length, 1);
    const fehler = db.jobs.filter(j => j.payload.artikelFehler);
    A.deepEqual(fehler.map(j => j.payload.dokumentIds), [[idVon(9894)]]);
    Object.assign(fehler[0], { status: "fehlgeschlagen", last_error: FEHLER, finished_at: iso(JETZT) });
    A.equal((await raeumeAuf()).belegt, 0); A.equal(fehler[0].status, "fehlgeschlagen");
  }
});

test("Ein Fund mit eigenem Text, eine andere Adresse oder eine ältere Lesung wird nicht abgelöst", () => {
  const neu = alsZeile(D.toRawDocumentRow({ ...dipDocToRawItem(drucksache(9894)), retrievalPathId: "rp-dip" })), alt = alsZeile(D.toRawDocumentRow(feedfund(9894)));
  const loest = (n, a) => B.loestGespeicherteFassungAb({ ...neu, ...n }, { ...alt, ...a });
  A.equal(loest({}, {}), true); A.equal(loest({}, { source_id: "ausschuss-arbeit-soziales", published_at: iso(JETZT - 6 * TAG) }), true);
  for (const [name, n, a] of [["eigener Text", {}, { summary: TEXT }], ["andere Adresse", {}, { url: pdf(9895) }], ["später gefunden", {}, { retrieved_at: iso(JETZT + TAG) }],
    ["fremde Quelle", { source_id: "probe" }, {}], ["falscher Weg", { raw: {} }, {}], ["Personensuche", {}, { source_type: "person" }], ["ohne Datum", { published_at: null }, {}]])
    A.equal(loest(n, a), false, name);
});

test("Der Stand hängt nicht an der Reihenfolge der Felder, wohl aber am Inhalt", () => {
  const row = D.toRawDocumentRow({ ...dipDocToRawItem(drucksache(9894)), retrievalPathId: "rp-dip" }), gelesen = alsZeile(row);
  A.notEqual(JSON.stringify(row.raw.helmutDipQuellfelder), JSON.stringify(gelesen.raw.helmutDipQuellfelder));
  A.equal(R.standHash(row), R.standHash(gelesen)); A.notEqual(R.standHash(row), alterStand(row));
  A.equal(R.standHash(gelesen), alterStand(gelesen), "bereits gespeicherte Stände bleiben gültig");
  gelesen.raw.helmutDipQuellfelder.urheber[0].titel = "Andere Fraktion"; A.notEqual(R.standHash(row), R.standHash(gelesen));
});

test("Die bereits gescheiterten Aufträge schließt der Worker, wenn das Archiv die Fassung belegt und nichts zu lesen bleibt", async () => {
  leere(); const { job } = alterFehler(9894, 17);
  A.deepEqual(await raeumeAuf(), { geprueft: 1, belegt: 1, offen: 0, konflikte: 0 });
  A.deepEqual([job.status, job.last_error, job.payload.eingangsfehlerAufloesung.vorher], ["erledigt", null, FEHLER]);
  A.equal(job.payload.eingangsfehlerAufloesung.grund, "dip-fassung-bestaetigt-ausserhalb-zeitfenster");
  // Noch im Zeitfenster: offen, bis die bestätigte Fassung ausgewertet ist.
  leere(); const jung = alterFehler(9894, 2);
  A.equal((await raeumeAuf()).offen, 1); A.equal(jung.job.status, "fehlgeschlagen");
  db.jobs.push(jobZeile(P.einzelArtikelAuftrag({ id: jung.row.id, stand: R.standHash(jung.row) }), { status: "erledigt", finished_at: iso(JETZT - 1000) }));
  A.equal((await raeumeAuf()).belegt, 1); A.equal(jung.job.status, "erledigt");
});

test("Auch die Wiedervorlage löst den Fehler ohne Modell auf", async () => {
  leere(); const { row, stand } = alterFehler(9894, 17);
  const r = await P.HANDLER.document_understanding({ payload: { dokumentIds: [row.id], quellenstaende: { [row.id]: stand }, artikelFehler: "quellenstand-nicht-bestaetigt" } },
    { env: ENV, now: Date.now, request: S.supabaseRequest, ladeRohdokumentStaende: S.ladeRohdokumentStaende, leseAbgewieseneDipFassung: S.leseAbgewieseneDipFassung });
  A.deepEqual([r.ok, r.verstanden, r.grund], [true, 0, "dip-fassung-bestaetigt-ausserhalb-zeitfenster"]);
});

test("Gegenprobe: Veränderter, fehlender oder fremder Archivinhalt belegt nichts, der Fehler bleibt offen", async () => {
  for (const aendere of [d => ({ ...d, summary: d.summary + " Zusatz" }), d => ({ ...d, source_id: "bundestag" }), d => ({ ...d, id: idVon(9895) })]) {
    leere(); const { job } = alterFehler(9894, 17, { aendere });
    A.deepEqual(await raeumeAuf(), { geprueft: 1, belegt: 0, offen: 1, konflikte: 0 }); A.equal(job.last_error, FEHLER);
  }
  leere(); const { job } = alterFehler(9894, 17); db.archiv.clear();
  A.equal((await raeumeAuf()).offen, 1); A.equal(job.status, "fehlgeschlagen");
});

// ── Der Text folgt erst nach der Überschrift, beide Male über DIP ──
const Bezug = require("../lib/helmut/dip-bezug"), { istTextbelegteRohquelle } = require("../lib/helmut/briefing-textbeleg");
const PERSON_TEXT = "Kleine Anfrage der Abgeordneten Mara Beispiel und der Fraktion Beispiel. Die Förderung der Beispielregionen läuft zum Jahresende aus. Wie viele Vorhaben sind davon betroffen?";
const archivVon = id => [...db.archiv.keys()].filter(k => k.startsWith("main-rohstand-" + id.slice(3)));
const fehlerJobs = () => db.jobs.filter(j => j.payload.artikelFehler);

test("Der nachgelieferte DIP-Text steht in der Dokumentzeile und belegt Erwähnung und Karte, nur für das genannte Mandat", async () => {
  leere(); const id = idVon(9896);
  await dipLauf([ohneText(9896)]);
  const vorher = db.roh.get(id);
  A.equal(vorher.summary, "Fraktion Beispiel"); A.equal(istTextbelegteRohquelle(vorher), false);
  const lauf = await dipLauf([mitText(9896, PERSON_TEXT)]);
  const nachher = db.roh.get(id);
  A.ok(nachher.summary.includes(PERSON_TEXT), "Text in der Dokumentzeile"); A.equal(istTextbelegteRohquelle(nachher), true);
  A.equal(Bezug.auszugPasst(vorher.summary, { fullName: "Mara Beispiel" }), false);
  A.equal(Bezug.auszugPasst(nachher.summary, { fullName: "Mara Beispiel" }), true);
  A.equal(Bezug.auszugPasst(nachher.summary, { fullName: "Jon Muster" }), false);
  // Radar „Über dich“ mit dem echten Ausgabevertrag: Ein Vorgang nennt die Person, der verlinkte Beitrag muss es belegen.
  const ueberDich = (zeile, fullName) => require("../lib/helmut/briefing-bereichsvertrag").radarAnzeige(
    { mentions: [{ id: "m", vorgangId: "vg-probe" }] }, { "vg-probe": [zeile] }, new Date(), [], { ...profil, name: fullName, fullName }).mentions.map(m => m.documentId);
  A.deepEqual(ueberDich(vorher, "Mara Beispiel"), []);
  A.deepEqual(ueberDich(nachher, "Mara Beispiel"), [id]); A.deepEqual(ueberDich(nachher, "Jon Muster"), []);
  // Nur der Text ändert sich. Kein zweites Dokument, beide Fassungen im Archiv.
  const rest = ({ summary, ...z }) => z;
  A.deepEqual(rest(nachher), rest(vorher));
  A.equal(db.roh.size, 1); A.equal(archivVon(id).length, 2); A.equal(db.patches, 1);
  A.deepEqual(fehlerJobs(), []); A.equal(lauf.abrufErgebnis.analyse.length, 1);
  A.equal(lauf.abrufErgebnis.analyse[0].stand, R.standHash(nachher), "der Auftrag liest die angezeigte Fassung");
});

test("Nachgelieferter Text macht ein Dokument nicht ein zweites Mal neu, eine neue Ausschussüberweisung schon", async () => {
  const DIP = require("../lib/helmut/dip-quellfelder"), id = idVon(9896), neu = von => DIP.neuErfasst(db.roh.get(id), von, Date.now(), profil);
  const UEBERWEISUNG = `Ausschussüberweisung laut DIP am ${tag(1)}: Ausschuss für Tourismus (federführend).`;
  // Die Überschrift kam vor zwei Tagen an und stand im Briefing von gestern als neu. Heute folgt der Text.
  const ueberschriftVorZweiTagen = async () => {
    leere(); await dipLauf([ohneText(9896, 4)]);
    db.roh.set(id, alsZeile({ ...db.roh.get(id), retrieved_at: iso(JETZT - 2 * TAG) }));
    A.ok(neu(JETZT - 3 * TAG), "Gegenprobe: im ersten Briefing neu"); A.equal(neu(JETZT - TAG), null);
  };
  await ueberschriftVorZweiTagen();
  const lauf = await dipLauf([mitText(9896, PERSON_TEXT, 4)]), zeile = db.roh.get(id);
  A.ok(zeile.summary.includes(PERSON_TEXT)); A.equal(neu(JETZT - TAG), null, "nicht noch einmal neu");
  A.equal(Date.parse(zeile.retrieved_at), JETZT - 2 * TAG); A.equal(lauf.abrufErgebnis.analyse[0].stand, R.standHash(zeile)); A.deepEqual(fehlerJobs(), []);
  await dipLauf([mitText(9896, PERSON_TEXT, 4)]); A.deepEqual(db.roh.get(id), zeile, "auch spätere Läufe ändern die Abrufzeit nicht");
  // Kommt mit dem Text eine bisher unbekannte Überweisung an, ist das eine echte Neuigkeit.
  await ueberschriftVorZweiTagen();
  await dipLauf([{ ...mitText(9896, PERSON_TEXT, 4), ueberweisung: UEBERWEISUNG }]);
  A.ok(db.roh.get(id).summary.includes(PERSON_TEXT)); A.equal(neu(JETZT - TAG)?.ueberwiesen?.datum, tag(1));
});

test("Der Nachtrag löst genau den einen Auftrag zur Textfassung aus, danach keinen weiteren", async () => {
  leere(); const id = idVon(9896);
  await dipLauf([ohneText(9896)]); await dipLauf([mitText(9896, PERSON_TEXT)]);
  A.equal(db.jobs.length, 2, "Überschrift und Textfassung, wie vor der Änderung");
  const zeile = db.roh.get(id);
  A.ok(zeile.summary.includes(PERSON_TEXT));
  // Spätere Läufe, auch einer ohne Text, lesen nichts neu ein und nehmen den Text nicht weg.
  for (const doc of [mitText(9896, PERSON_TEXT), ohneText(9896)]) {
    const lauf = await dipLauf([doc]);
    A.deepEqual(db.roh.get(id), zeile); A.deepEqual([db.jobs.length, db.patches, archivVon(id).length], [2, 1, 2]);
    A.equal(lauf.abrufErgebnis.analyse[0].stand, R.standHash(zeile));
  }
  A.deepEqual(fehlerJobs(), []);
});

test("Der bestehende Fehlstand heilt beim nächsten Abruf ohne neuen Auftrag", async () => {
  leere(); const id = idVon(9896);
  await dipLauf([ohneText(9896)]);
  // So hinterließ es der alte Code: Textfassung im Archiv und ausgewertet, Dokumentzeile noch ohne Text.
  const alt = db.roh.get(id), text = D.toRawDocumentRow({ ...dipDocToRawItem(mitText(9896, PERSON_TEXT)), retrievalPathId: "rp-dip" });
  const fassung = { ...alt, summary: text.summary }, stand = R.standHash(fassung);
  db.archiv.set(`main-rohstand-${id.slice(3)}-${stand}`, jsonb({ version: 1, quellenHash: stand, dokument: fassung }));
  await enqueue(P.einzelArtikelAuftrag({ id, stand }));
  db.jobs.at(-1).status = "erledigt"; const jobs = db.jobs.length;
  const lauf = await dipLauf([mitText(9896, PERSON_TEXT)]);
  A.ok(db.roh.get(id).summary.includes(PERSON_TEXT)); A.equal(db.jobs.length, jobs, "kein weiterer Auftrag");
  A.equal(lauf.abrufErgebnis.analyse[0].stand, stand); A.equal(archivVon(id).length, 2);
});

test("Ein offener Auftrag zur Überschrift endet nach dem Nachtrag ohne Auswertung", async () => {
  leere(); await dipLauf([ohneText(9896)]);
  const stand = db.jobs[0].payload.quellenstaende[idVon(9896)];
  await dipLauf([mitText(9896, PERSON_TEXT)]);
  await A.rejects(P.HANDLER.document_understanding(P.einzelArtikelAuftrag({ id: idVon(9896), stand }), { env: { ...ENV, HELMUT_VERSTEHEN_CAS: "on" },
    now: Date.now, ladeRohdokumente: async () => [], ladeRohdokumentStaende: S.ladeRohdokumentStaende }, {}), /^Error: nicht-mehr-relevant/);
});

test("Gegenprobe: Ändert sich die Zeile zwischen Lesen und Schreiben, wird nichts überschrieben und der Fehler gemeldet", async () => {
  for (const aendere of [z => ({ ...z, summary: null }), z => ({ ...z, summary: "Anderer Text, den ein zweiter Lauf geschrieben hat." }), z => ({ ...z, title: "Neue Überschrift" })]) {
    leere(); const id = idVon(9896); await dipLauf([ohneText(9896)]);
    let fremd; db.vorCas = k => { fremd = aendere(db.roh.get(k)); db.roh.set(k, fremd); };
    const lauf = await dipLauf([mitText(9896, PERSON_TEXT)]);
    A.ok(fremd, "bedingter Schreibversuch"); A.deepEqual(db.roh.get(id), fremd); A.equal(db.patches, 0); A.equal(lauf.abrufErgebnis.art, "teilweise");
    A.deepEqual(fehlerJobs().map(j => j.payload.dokumentIds), [[id]]);
  }
});

test("Nur derselbe DIP-Beleg mit Textrecht trägt Text nach, vorhandener Text bleibt", () => {
  const zeile = doc => alsZeile(D.toRawDocumentRow({ ...dipDocToRawItem(doc), retrievalPathId: "rp-dip" }));
  const alt = { ...zeile(ohneText(9896)), retrieved_at: iso(JETZT - TAG) }, neu = { ...zeile(mitText(9896, PERSON_TEXT)), retrieved_at: iso(JETZT) };
  const traegt = (n, a) => B.dipTextNachTitel({ ...neu, ...n }, { ...alt, ...a });
  A.equal(traegt({}, {}), true);
  const fremdeUrl = "https://www.beispielzeitung.de/btd/21/098/2109896.pdf";
  for (const [name, n, a] of [["vorhandener Text", {}, { summary: "Fraktion Beispiel — " + TEXT }], ["ältere Lesung", { retrieved_at: iso(JETZT - 2 * TAG) }, {}],
    ["kein Text", { summary: alt.summary }, {}], ["nur eine Überweisung", { summary: "Fraktion Beispiel — Ausschussüberweisung laut DIP am 2026-12-30: Ausschuss für Tourismus (federführend)." }, {}],
    ["Überweisung ginge verloren", {}, { summary: "Fraktion Beispiel — Ausschussüberweisung laut DIP am 2026-12-30: Ausschuss für Tourismus (federführend)." }],
    ["anderes Dokument", zeile(mitText(9897, PERSON_TEXT)), {}], ["andere Überschrift", { title: "Andere Überschrift" }, {}], ["ohne Beleg", { raw: { retrievalPathId: "rp-dip" } }, {}],
    ["fremder Weg", { raw: { ...neu.raw, retrievalPathId: "rp-probe" } }, {}], ["andere Quelle", { source_id: "probe" }, { source_id: "probe" }],
    ["Adresse ohne Textrecht", { url: fremdeUrl, canonical_url: fremdeUrl }, { url: fremdeUrl, canonical_url: fremdeUrl }]])
    A.equal(traegt(n, a), false, name);
});

(async () => {
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  process.env.SUPABASE_URL = `http://127.0.0.1:${server.address().port}`;
  let rot = 0;
  for (const [name, fn] of tests) try { await fn(); console.log("PASS " + name); } catch (error) { rot++; console.log("FAIL " + name + "\n" + (error.stack || error)); }
  await new Promise(r => server.close(r));
  console.log(`${tests.length - rot} von ${tests.length} Tests bestanden`);
  process.exit(rot ? 1 : 0);
})();
