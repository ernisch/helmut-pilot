"use strict";

const assert = require("node:assert/strict");
const rechteOeffnen = require("./fixtures/quellenrechte-offen"), rechteSchliessen = rechteOeffnen(); // Der Ablauf wird geprüft, nicht die Rechte einzelner Anbieter.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { beschaffeArtikelkontext: beschaffe, erzeugeBelegspeicher } = require("../lib/helmut/artikelkontext-beschaffung");
const A = require("../lib/helmut/artikelkontext");
const U = require("../lib/helmut/understanding");
const doc = { id: "rd-synthetisch", title: "Bahnkonferenz: Neue Strecken nach Neustadt",
  summary: "Die Bahnkonferenz sollte neue Verbindungen ermoeglichen.",
  url: "https://example.org/politik/bahnkonferenz", canonical_url: "https://example.org/politik/bahnkonferenz",
  published_at: "2026-09-14T12:00:00Z", source_name: "Beispielmedium" };
const text = "Die Bahnkonferenz endete mit einer Erklaerung. Neue Strecken nach Neustadt sollen gemeinsam geplant werden.";
// Synthetische Text-PDF (wie dip-volltext-test), kein echter Inhalt, kein Netz.
function textPdf(inhalt) {
  const saetze = [];
  for (let i = 0; i < inhalt.length; i += 70) saetze.push(inhalt.slice(i, i + 70));
  const stream = `BT /F1 12 Tf 50 780 Td ${saetze.map((s, i) => `${i ? "0 -18 Td " : ""}(${s.replace(/[()\\]/g, " ")}) Tj`).join(" ")} ET`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let out = "%PDF-1.4\n"; const offsets = [0];
  objects.forEach((o, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += "xref\n0 6\n0000000000 65535 f \n";
  out += offsets.slice(1).map(o => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
function antwort(d = doc, absatz = text) {
  const data = { "@type": "NewsArticle", headline: d.title, mainEntityOfPage: d.url, articleBody: d.summary + " " + absatz };
  return { finalUrl: d.url, body: `<html><head><link rel="canonical" href="${d.url}"><meta property="og:title" content="${d.title}">`
    + `<script type="application/ld+json">${JSON.stringify(data)}</script></head><body><article><p>${d.summary}</p><p>${absatz}</p></article></body></html>` };
}
function umgebung(options = {}) {
  const rows = new Map(), calls = [], network = [];
  let gets = 0;
  const request = async (endpoint, init = {}) => {
    const method = init.method || "GET", q = new URL(endpoint, "https://local.invalid").searchParams;
    calls.push({ method, endpoint, init });
    if (method === "GET") {
      gets++;
      if (options.lesefehler?.(gets)) throw new Error("Lesefehler");
      if (options.leseantwort) return options.leseantwort;
      const id = q.get("id").slice(3), data = rows.get(id);
      return data ? [{ id, data: structuredClone(data) }] : [];
    }
    if (method === "DELETE") {
      const id = q.get("id").slice(3), expected = JSON.parse(q.get("data").slice(3));
      const same = JSON.stringify(rows.get(id)) === JSON.stringify(expected);
      if (same && !options.rueckgabeVerloren) rows.delete(id);
      if (options.rueckgabeAntwortVerloren || options.rueckgabeVerloren) throw Error("Antwort verloren");
      return same ? [{ id }] : [];
    }
    const value = JSON.parse(init.body);
    assert(!endpoint.includes("on_conflict")); assert(!init.headers.Prefer.includes("merge"));
    if (method === "POST") {
      assert.equal(endpoint, "/rest/v1/helmut_store?select=id");
      if (rows.has(value.id)) throw new Error("23505 duplicate");
      if (!options.insertVerloren) rows.set(value.id, structuredClone(value.data));
      if (options.insertAntwortVerloren || options.insertVerloren) throw new Error("Antwort verloren");
      return [{ id: value.id }];
    }
    assert.equal(method, "PATCH");
    const id = q.get("id").slice(3), data = rows.get(id);
    assert.equal(q.get("data->>zustand"), "eq.reserviert");
    assert.equal(q.get("data->>versuchId"), "eq." + value.data.versuchId);
    assert(!endpoint.includes("or="));
    if (!options.abschlussVerloren && data?.zustand === "reserviert" && "eq." + data.versuchId === q.get("data->>versuchId")) {
      rows.set(id, structuredClone(options.abweichenderAbschluss ? { ...value.data, fremd: true } : value.data));
    }
    if (options.abschlussAntwortVerloren || options.abschlussVerloren) throw new Error("Antwort verloren");
    return [{ id }];
  };
  const speicher = erzeugeBelegspeicher({ request, storeId: "isoliert" });
  const deps = { speicher, env: { HELMUT_ANBIETER_STEUERUNG: "on" }, now: () => new Date("2026-09-17T16:00:00.000Z"),
    fetchUrl: async (...args) => { network.push(args); return options.fetch ? options.fetch(...args) : antwort(); } };
  return { rows, calls, network, deps, speicher };
}
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const run = (u, d = doc) => beschaffe(d, { versuch: true }, u.deps);

test("Belegte Medienziele und nicht freigegebene Dateiformate sparen Originalabruf und Reservierung", async () => {
  for (const [url, reason] of [
    ["https://www.welt.de/podcasts/sendung/video6b11ef875dd56e60f2c8c485/folge.html", "inhalt-video"],
    ["https://www.n-tv.de/mediathek/videos/politik/ausschuss-id123456.html", "inhalt-video"],
    ["https://www.bundestag.de/mediathek?videoid=123", "inhalt-video"],
    ["https://www.bundestag.de/mediathek?videoid=123#player", "quelle-nicht-gebunden"],
    ["https://www.swp-berlin.org/publications/products/WebMonitore/probe.pdf", "pdf-ohne-freigabe"],
    ["https://example.org/material/anhoerung.mp3?download=1", "inhalt-audio"],
    ["https://example.org/material/anhoerung.vtt", "inhalt-transkript"],
    ["https://example.org/material/anhang.zip", "dateiformat-nicht-unterstuetzt"]
  ]) {
    const u = umgebung();
    const d = { ...doc, url, canonical_url: url, summary: null };
    const r = await beschaffe(d, { versuch: true, kontext: "einstieg" }, {
      ...u.deps, erlaubeNeuenAbruf: () => { assert.fail("Ungeeignetes Ziel erreicht Abrufreservierung"); }
    });
    assert.deepEqual(r, { ok: false, reason });
    assert.equal(u.network.length, 0);
    assert(u.calls.every(c => c.method === "GET"));
  }
  const article = { ...doc, url: doc.url + "?videoid=123", canonical_url: doc.url + "?videoid=123" };
  const u = umgebung({ fetch: () => antwort(article) });
  assert.equal((await run(u, article)).ok, true);
  assert.equal(u.network.length, 1);
  assert.equal(require("../lib/helmut/quellen-inhaltstyp")
    .zielOhneTextleser("https://www.bundestag.de/mediathek/parlamentsfernsehen/untertitel"), null);
});

test("HTTP 402 bleibt als Bezahlschranke belegt und löst keinen zweiten Abruf aus", async () => {
  const u = umgebung({ fetch: () => { throw Object.assign(new Error("HTTP 402"), { statusCode: 402 }); } });
  for (let i = 0; i < 2; i++) assert.deepEqual(await run(u), { ok: false, reason: "bezahlschranke" });
  assert.equal(u.network.length, 1);
  assert.equal(u.rows.size, 1);
  assert.equal([...u.rows.values()][0].zustand, "luecke");
});

test("Ohne ausdruecklichen Versuch keinerlei Ablage oder Netz", async () => {
  const u = umgebung();
  assert.deepEqual(await beschaffe(doc, {}, u.deps), { ok: false, reason: "versuch-nicht-angefordert" });
  assert.deepEqual(await beschaffe(doc, Object.create({ versuch: true }), u.deps), { ok: false, reason: "versuch-nicht-angefordert" });
  assert.deepEqual(await beschaffe(doc, null, u.deps), { ok: false, reason: "versuch-nicht-angefordert" });
  assert.equal(u.calls.length, 0); assert.equal(u.network.length, 0);
});
test("Erster Abruf wird vor Netz bestaetigt und der ganze Beleg zurueckgelesen", async () => {
  const u = umgebung();
  u.deps.fetchUrl = async (url, depth, deps) => {
    assert.deepEqual(u.calls.map(c => c.method), ["GET", "POST", "GET"]);
    assert.equal([...u.rows.values()][0].zustand, "reserviert");
    assert.equal(url, doc.url); assert.equal(depth, 0); assert.equal(deps.artikelkontext, true); assert.equal(deps.allowedHost, "example.org");
    return { ...antwort(), gelesenAm: "1999-01-01T00:00:00Z" };
  };
  const before = structuredClone(doc), result = await run(u);
  assert.equal(result.ok, true); assert.equal(result.beleg.text, text);
  assert.equal(result.beleg.gelesenAm, "2026-09-17T16:00:00.000Z");
  assert.deepEqual(result.beleg, [...u.rows.values()][0].beleg);
  assert.deepEqual(u.calls.map(c => c.method), ["GET", "POST", "GET", "PATCH", "GET"]);
  assert.deepEqual(doc, before); assert(!JSON.stringify([...u.rows]).includes("<html>"));
});
test("Wiederaufnahme nutzt denselben Beleg und dieselbe Eingabe ohne neuen Abruf oder Schreibvorgang", async () => {
  const u = umgebung(), first = await run(u), calls = u.calls.length;
  u.deps.now = () => new Date("2027-01-01T00:00:00.000Z");
  u.deps.env = {}; // Bestaetigte Ablage darf auch ohne neuen Anbieteraufruf gelesen werden.
  const again = await run(u);
  assert.deepEqual(again, first); assert.equal(u.network.length, 1);
  assert.deepEqual(u.calls.slice(calls).map(c => c.method), ["GET"]);
  const c = { documents: [doc] }, plain = U.buildUnderstandingPrompt(c);
  const prompt = U.buildUnderstandingPrompt(c, { artikelkontextVersuch: again.beleg });
  assert.equal(prompt, U.buildUnderstandingPrompt(c, { artikelkontextVersuch: first.beleg }));
  const sources = p => p.split("\n").filter(l => l.startsWith('{"quelle_id":')).map(JSON.parse);
  const [{ artikelkontext, ...source }] = sources(prompt);
  assert.deepEqual([source], sources(plain)); assert.equal(artikelkontext.text, text);
  assert.equal(U.buildUnderstandingPrompt({ documents: [{ ...doc, artikelkontext: first.beleg }] }), plain);
});
test("Zwei gleichzeitige Aufrufer erzeugen hoechstens einen Abruf", async () => {
  const u = umgebung();
  const results = await Promise.all([run(u), run(u)]);
  assert.equal(u.network.length, 1); assert(results.some(r => r.ok));
  assert(results.every(r => r.ok || r.reason === "abruf-ausgang-offen"));
  assert.equal(u.rows.size, 1);
});
test("Verlorene Schreibantwort ist nur mit passendem persistierten Stand erfolgreich", async () => {
  for (const option of ["insertAntwortVerloren", "abschlussAntwortVerloren"]) {
    const u = umgebung({ [option]: true }); assert.equal((await run(u)).ok, true); assert.equal(u.network.length, 1);
  }
  const u = umgebung({ insertVerloren: true });
  assert.equal((await run(u)).reason, "reservierung-nicht-bestaetigt"); assert.equal(u.network.length, 0);
  for (const option of ["abschlussVerloren", "abweichenderAbschluss"]) {
    const x = umgebung({ [option]: true });
    assert.equal((await run(x)).reason, "abschluss-nicht-bestaetigt");
    assert.equal((await run(x)).ok, false); assert.equal(x.network.length, 1);
  }
});
test("Lesefehler vor oder nach Reservierung verhindern den Abruf", async () => {
  for (const n of [1, 2]) {
    const u = umgebung({ lesefehler: count => count === n }); assert.equal((await run(u)).ok, false); assert.equal(u.network.length, 0);
    if (n === 2) { assert.equal((await run(u)).reason, "abruf-ausgang-offen"); assert.equal(u.network.length, 0); }
  }
  const u = umgebung({ lesefehler: count => count === 3 });
  assert.equal((await run(u)).reason, "abschluss-nicht-bestaetigt");
  assert.equal((await run(u)).ok, true); assert.equal(u.network.length, 1);
});
test("Abbruch und fehlender Artikeltext bleiben dauerhafte benannte Luecken", async () => {
  for (const fetch of [async () => { throw new Error("artikelkontext-antwort-abgebrochen"); },
    async () => ({ body: "<html></html>", finalUrl: doc.url }),
    async () => { const e = new Error("Grenze"); e.anbieterVertagung = {}; throw e; }]) {
    const u = umgebung({ fetch }), first = await run(u);
    assert.equal(first.ok, false); assert.equal([...u.rows.values()][0].zustand, "luecke");
    assert.deepEqual(await run(u), first); assert.equal(u.network.length, 1);
  }
});
test("Nur nachweislich vor HTTP verweigerte Anbieterreservierung bleibt spaeter fortsetzbar", async () => {
  for (const rueckgabeAntwortVerloren of [false, true]) {
    let block = true, httpStarts = 0;
    const u = umgebung({ rueckgabeAntwortVerloren, fetch: async () => {
      if (block) throw Object.assign(new Error("Anbieterpause"), { anbieterVertagung: { vorAbruf: true } });
      httpStarts++; return antwort();
    } });
    assert.equal((await run(u)).reason, "anbietergrenze"); assert.equal(u.rows.size, 0); assert.equal(httpStarts, 0);
    block = false; assert.equal((await run(u)).ok, true); assert.equal(httpStarts, 1);
    assert.equal((await run(u)).ok, true); assert.equal(httpStarts, 1);
  }
  const verloren = umgebung({ rueckgabeVerloren: true, fetch: async () => {
    throw Object.assign(new Error("Pause"), { anbieterVertagung: { vorAbruf: true } });
  } });
  assert.equal((await run(verloren)).reason, "rueckgabe-nicht-bestaetigt");
  assert.equal((await run(verloren)).reason, "abruf-ausgang-offen"); assert.equal(verloren.network.length, 1);
});
test("Anbieterfehler nach HTTP-Start gibt die Reservierung niemals zurueck", async () => {
  const u = umgebung({ fetch: async () => {
    throw Object.assign(new Error("Lease verloren nach Start"), { anbieterVertagung: { grund: "klassen-lease-verloren" } });
  } });
  assert.equal((await run(u)).reason, "anbietergrenze"); assert.equal((await run(u)).reason, "anbietergrenze");
  assert.equal(u.network.length, 1); assert(!u.calls.some(c => c.method === "DELETE"));
});
test("Unpassende Quelle und fehlende Anbietersteuerung werden vor Schreiben abgewiesen", async () => {
  for (const d of [{ ...doc, canonical_url: "https://example.org/fremd" }, { ...doc, url: "https://127.0.0.1/a" },
    { ...doc, url: "http://example.org/a" }, { ...doc, id: "" }]) {
    const u = umgebung(); assert.equal((await run(u, d)).reason, "quelle-nicht-gebunden"); assert.equal(u.calls.length, 0);
  }
  const u = umgebung(); u.deps.env = {};
  assert.equal((await run(u)).reason, "anbietersteuerung-nicht-aktiv"); assert.equal(u.network.length, 0);
  assert.deepEqual(u.calls.map(c => c.method), ["GET"]);
  assert.equal((await beschaffe(doc, { versuch: true }, { speicher: {} })).reason, "belegspeicher-nicht-verfuegbar");
});
test("Geaenderte Quelle hat eigene Bindung und Mutation waehrend Reservierung verschiebt den laufenden Abruf nicht", async () => {
  const u = umgebung(), d = structuredClone(doc);
  const original = u.speicher.reservieren;
  u.speicher.reservieren = async (...args) => { d.url = "https://other.example.org/anders"; d.summary = "Verschoben"; return original(...args); };
  assert.equal((await run(u, d)).ok, true); assert.equal(u.network[0][0], doc.url);
  u.speicher.reservieren = original;
  const changed = { ...doc, summary: doc.summary + " Neuer Stand." };
  u.deps.fetchUrl = async () => antwort(changed);
  const next = await run(u, changed); assert.equal(next.ok, true); assert.equal(u.rows.size, 2);
  assert.notEqual(next.beleg.quellenHash, [...u.rows.values()][0].beleg.quellenHash);
});
test("Manipulierte Ablage, falscher Quelltext Hash und ungueltige Leseantwort sind kein Gruen", async () => {
  for (const change of [d => ({ ...d, beleg: { ...d.beleg, text: "Verfaelscht" } }), d => ({ ...d, version: 7 }),
    d => ({ ...d, abgeschlossenAm: "2000-01-01T00:00:00.000Z" }), d => ({ ...d, schluessel: "a".repeat(64) })]) {
    const u = umgebung(); await run(u); const [id, data] = [...u.rows][0]; u.rows.set(id, change(data));
    assert.equal((await run(u)).reason, "belegstand-ungueltig"); assert.equal(u.network.length, 1);
  }
  for (const leseantwort of [{}, [{ id: "fremd", data: {} }], [{}, {}]]) {
    const u = umgebung({ leseantwort }); assert.equal((await run(u)).reason, "belegstand-nicht-lesbar"); assert.equal(u.network.length, 0);
  }
});
test("CAS Abschluss kann fremde Reservierung und fertigen Beleg nicht ueberschreiben", async () => {
  const u = umgebung(); await run(u); const [id, data] = [...u.rows][0], before = structuredClone(data);
  await u.speicher.abschliessen(data.schluessel, data.versuchId, { ...data, zustand: "luecke", reason: "fremd" });
  assert.deepEqual(u.rows.get(id), before);
  u.rows.set(id, { version: 1, schluessel: data.schluessel, versuchId: "00000000-0000-0000-0000-000000000000", zustand: "reserviert" });
  await u.speicher.abschliessen(data.schluessel, data.versuchId, data);
  assert.equal(u.rows.get(id).zustand, "reserviert");
  assert.throws(() => erzeugeBelegspeicher({ request: async () => [], storeId: "main-p-tenant" }), /konfiguration/);
  await assert.rejects(u.speicher.lesen("x&user_id=evil"), /schluessel/);
});
test("Artikelkontext-Beschaffung bleibt vom Fachkern und Server getrennt", () => {
  const root = path.join(__dirname, "..");
  for (const file of ["server.js", "lib/helmut/understanding.js"]) {
    assert(!fs.readFileSync(path.join(root, file), "utf8").includes("beschaffeArtikelkontext"));
  }
});

test("Globales Originaltageskontingent gilt vor HTTP und belastet Cachewiederverwendung nicht", async () => {
  for (const erlaubt of [true, false]) {
    const u = umgebung(); let reserviert = 0;
    Object.assign(u.deps.env, { HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_QUELLEN_FENSTER_TAG: "8",
      HELMUT_QUELLEN_SEKUNDEN_TAG: "2400", HELMUT_ORIGINALABRUFE_TAG: "16" });
    u.deps.originalReservierung = { reserviere: async o => {
      reserviert++; assert.equal(o.schluessel, "quellenarbeit|originalabrufe");
      assert.equal(o.menge, 1); assert.equal(o.grenzeTag, 16); return { verfuegbar: true, erlaubt };
    } };
    const r = await run(u); assert.equal(reserviert, 1);
    if (erlaubt) { assert.equal(r.ok, true, r.reason); await run(u); assert.equal(u.network.length, 1); assert.equal(reserviert, 1); }
    else { assert.equal(r.reason, "original-tagesgrenze"); assert.equal(u.network.length, 0); assert.equal(u.rows.size, 0); }
  }
});

test("Bestaetigte Tagesgrenze liefert nach sauberer Rueckgabe den naechsten Abrufzeitpunkt", async () => {
  for (const rueckgabeVerloren of [false, true]) {
    const u = umgebung({ rueckgabeVerloren });
    Object.assign(u.deps.env, { HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_QUELLEN_FENSTER_TAG: "8",
      HELMUT_QUELLEN_SEKUNDEN_TAG: "2400", HELMUT_ORIGINALABRUFE_TAG: "16" });
    const wiederFaelligMs = Date.parse("2026-09-18T00:00:00.000Z");
    u.deps.originalReservierung = { reserviere: async () => ({ verfuegbar: true, erlaubt: false,
      grund: "tagesgrenze", fruehesteMs: wiederFaelligMs - u.deps.now().getTime() }) };
    const r = await run(u);
    assert.deepEqual(r, rueckgabeVerloren ? { ok: false, reason: "rueckgabe-nicht-bestaetigt" }
      : { ok: false, reason: "original-tagesgrenze", wiederFaelligMs });
    assert.equal(u.network.length, 0);
    assert.equal(u.rows.size, Number(rueckgabeVerloren));
  }
});

test("Amtliche Drucksachen-PDF wird ueber den PDF-Weg als Beleg gewonnen", async () => {
  const url = "https://dserver.bundestag.de/btd/21/073/2107376.pdf";
  const pdfDoc = { id: "rd-drucksache", title: "Kleine Anfrage zur Beschaeftigungspolitik",
    summary: "", url, canonical_url: url, published_at: "2026-12-02T00:00:00Z",
    source_name: "Innenausschuss", source_type: "committee", link_type: "direct" };
  const inhalt = "Deutscher Bundestag Drucksache 21/7376. Kleine Anfrage der Abgeordneten zur "
    + "Beschaeftigungspolitik. Die Bundesregierung antwortet, dass die Foerderprogramme im "
    + "kommenden Haushaltsjahr fortgefuehrt und die Mittel fuer die aktive Arbeitsmarktpolitik "
    + "stabil gehalten werden. Eine Kuerzung ist derzeit nicht vorgesehen.";
  const u = umgebung({ fetch: async () => ({ status: 200, finalUrl: url, bytes: textPdf(inhalt) }) });
  u.deps.env.HELMUT_DIP_VOLLTEXT = "on";
  const r = await run(u, pdfDoc);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.beleg.gewinnung.verfahren, "bundestag-drucksache-pdf-v1");
  assert.equal(r.beleg.gewinnung.positionsbasis, "pdf-text");
  assert(r.beleg.text.includes("Kleine Anfrage"));
  assert.equal(u.network.length, 1);
});

test("Gebundenes DIP-PDF behält den Langtitel und mehr als 100 belegte Titelwörter", async () => {
  const DIP = require("../lib/helmut/dip"), S = require("../lib/helmut/scheduler"), D = require("../lib/helmut/dedup");
  const url = "https://dserver.bundestag.de/btd/21/073/2107376.pdf";
  const woerter = Array.from({ length: 140 }, (_, i) => "feld" + String(i).padStart(3, "0")).join(" ");
  const titel = (woerter + " Synthetische Unterrichtung ").padEnd(1800, "T");
  const dip = D.toRawDocumentRow(S.dipDocToRawItem(DIP.normalizeDrucksache({
    id: 990012, titel, datum: "2026-12-02", fundstelle: { pdf_url: url }
  }), { primary: true }));
  const inhalt = woerter + ". Die synthetische Begründung beschreibt bereits vorliegende Beratungsunterlagen.";
  const u = umgebung({ fetch: async () => ({ status: 200, finalUrl: url, bytes: textPdf(inhalt) }) });
  u.deps.env.HELMUT_DIP_VOLLTEXT = "on";
  const r = await run(u, dip);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.beleg.artikelTitel, titel);
  assert(r.beleg.gewinnung.titelTreffer > 100);
  assert.throws(() => A.pruefeArtikelkontext([dip], { ...r.beleg, gewinnung: {
    ...r.beleg.gewinnung, titelTreffer: r.beleg.gewinnung.titelTreffer + 1
  } }), /gewinnung-ungueltig/u);
  const ohneBindung = { ...dip, raw: {} };
  const fremd = await run(u, ohneBindung);
  assert.equal(fremd.ok, false);
  assert.equal(fremd.reason, "quelle-nicht-gebunden");
  assert.equal(u.network.length, 1);
});

test("Plenarprotokoll und Bundesrat-Drucksache werden ebenfalls ueber den PDF-Weg gewonnen", async () => {
  // 03.12.2026: /btp/ (Protokoll) und /brd/ (Bundesrat-Drucksache) sind amtliche PDFs
  // desselben Hosts und durchlaufen denselben begrenzten PDF-Weg wie /btd/.
  for (const url of ["https://dserver.bundestag.de/btp/21/21001.pdf",
    "https://dserver.bundestag.de/brd/2026/0399-26.pdf"]) {
    const pdfDoc = { id: "rd-" + url.split("/")[3], title: "Amtlicher Vorgang",
      summary: "", url, canonical_url: url, published_at: "2026-12-02T00:00:00Z",
      source_name: "DIP Bundestag", source_type: "bundestag", link_type: "direct" };
    const inhalt = "Deutscher Bundestag. Amtlicher Vorgang mit belegtem Auszug. "
      + "Die Bundesregierung nimmt Stellung und erlaeutert die vorgesehenen Massnahmen. "
      + "Die Ausschuesse beraten die Vorlage und empfehlen dem Plenum eine Beschlussfassung. "
      + "Die weitere Behandlung ist fuer die naechste Sitzungswoche vorgesehen.";
    const u = umgebung({ fetch: async () => ({ status: 200, finalUrl: url, bytes: textPdf(inhalt) }) });
    u.deps.env.HELMUT_DIP_VOLLTEXT = "on";
    const r = await run(u, pdfDoc);
    assert.equal(r.ok, true, `${url}: ${r.reason}`);
    assert.equal(r.beleg.gewinnung.verfahren, "bundestag-drucksache-pdf-v1");
    assert(r.beleg.text.includes("Amtlicher Vorgang"));
    assert.equal(u.network.length, 1);
  }
});
test("Sitzungsunterlage unter www.bundestag.de/resource/blob/ wird als Beleg gewonnen und validiert (08.12.2026)", async () => {
  // Regression: der Abruf erlaubt die Blob-PDFs seit 03.12.2026, die Belegpruefung kannte nur
  // dserver.bundestag.de und wies sie als `gewinnung-ungueltig` ab (6 Pflichtauftraege, 08.12.).
  const url = "https://www.bundestag.de/resource/blob/1243272/37-Sitzung-09-12-2026-TO.pdf";
  const pdfDoc = { id: "rd-blob-to", title: "37. Sitzung 09.12.2026 Tagesordnung",
    summary: "", url, canonical_url: url, published_at: "2026-12-03T00:00:00Z",
    source_name: "Ausschuss fuer Wohnen", source_type: "committee", link_type: "direct" };
  const inhalt = "Ausschuss fuer Wohnen, Stadtentwicklung, Bauwesen und Kommunen. Die 37. Sitzung findet "
    + "am Mittwoch, dem 9. Dezember 2026 statt. Tagesordnung: Anhoerung zum Bauturbo und zur Wohnungsgemeinnuetzigkeit. "
    + "Beratung der Vorlagen der Bundesregierung zum Bauplanungsrecht.";
  const u = umgebung({ fetch: async () => ({ status: 200, finalUrl: url, bytes: textPdf(inhalt) }) });
  u.deps.env.HELMUT_DIP_VOLLTEXT = "on";
  // Ohne Textfreigabe endet der Auftrag vor Reservierung und Abruf. Ein späterer Lauf mit Freigabe ist dadurch nicht verbaut.
  rechteSchliessen();
  try {
    const gesperrt = await run(u, pdfDoc);
    assert.deepEqual([gesperrt.ok, gesperrt.reason], [false, "herausgeber-nicht-freigegeben"]);
    assert.equal(u.network.length, 0); assert.equal(u.rows.size, 0);
  } finally { rechteOeffnen(); }
  const r = await run(u, pdfDoc);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.beleg.gewinnung.verfahren, "bundestag-drucksache-pdf-v1");
  assert.equal(r.beleg.artikelUrl, url);
});

test("Beiträge mit Lizenz nur je Beitrag liest dieser allgemeine Weg nie, auch nicht als Suchtreffer", async () => {
  // Hier prüft niemand den Lizenzvermerk. Diese Anbieter liefern Text nur über ihren eigenen Quellenweg.
  rechteSchliessen();
  try {
    for (const url of ["https://www.diw.de/de/diw_01.c.9000001.de/publikationen/wochenberichte/2026_52_1/bahnkonferenz.html",
      "https://iab-forum.de/bahnkonferenz-neue-strecken/", "https://www.statistik-berlin-brandenburg.de/presse/2026/160-bahnkonferenz",
      "https://germany.representation.ec.europa.eu/nachrichten-und-veranstaltungen/pressemitteilungen/bahnkonferenz-2026-12-23_de",
      "https://germany.representation.ec.europa.eu./nachrichten-und-veranstaltungen/pressemitteilungen/bahnkonferenz-2026-12-23_de",
      "https://WWW.Statistik-Berlin-Brandenburg.de./presse/2026/160-bahnkonferenz"]) {
      const treffer = { ...doc, url, canonical_url: url, source_id: "gdelt-suche", link_type: "direct" };
      const u = umgebung({ fetch: async () => antwort(treffer) });
      const r = await run(u, treffer);
      // Die Fassung mit Punkt oder Großschreibung scheitert schon an der Bindung an das Dokument, einen Abruf gibt es auch dort nicht.
      assert.deepEqual([r.ok, r.reason], [false, /\.\//.test(url) ? "quelle-nicht-gebunden" : "herausgeber-nicht-freigegeben"], url);
      assert.equal(u.network.length, 0); assert.equal(u.rows.size, 0);
      // Auch der Netzabruf selbst lehnt den allgemeinen Leser ab.
      assert.throws(() => require("../lib/helmut/quellenrechte").pruefeAbruf(url, { artikelseite: true, ohneVermerkpruefung: true }), /quellenrechte-gesperrt/);
    }
  } finally { rechteOeffnen(); }
});

test("Listen-PDF ohne ganze Saetze liefert einen woertlichen Anfang statt dip-volltext-auszug-zu-kurz (08.12.2026)", async () => {
  const url = "https://www.bundestag.de/resource/blob/1243574/37-Sitzung-09-12-2026-TO-1-E.pdf";
  const pdfDoc = { id: "rd-blob-liste", title: "37. Sitzung 09.12.2026 Ergaenzungsmitteilung",
    summary: "", url, canonical_url: url, published_at: "2026-12-07T00:00:00Z",
    source_name: "Ausschuss fuer Wohnen", source_type: "committee", link_type: "direct" };
  const inhalt = "1. Ergaenzungsmitteilung Berlin den 7 Dezember 2026 Tagesordnung der 37 Sitzung "
    + "Punkt 1 Gesetzentwurf Bauturbo Drucksache 21 1234 Punkt 2 Antrag Wohngemeinnuetzigkeit Drucksache 21 1301 "
    + "Punkt 3 Unterrichtung Staedtebaufoerderung Punkt 4 Verschiedenes";
  const u = umgebung({ fetch: async () => ({ status: 200, finalUrl: url, bytes: textPdf(inhalt) }) });
  u.deps.env.HELMUT_DIP_VOLLTEXT = "on";
  const r = await run(u, pdfDoc);
  assert.equal(r.ok, true, r.reason);
  assert(r.beleg.text.length >= 200 && r.beleg.text.length <= 3000);
  // Der Test-PDF-Erzeuger bricht Zeilen mitten im Wort; verglichen wird daher ohne Leerraum.
  assert(inhalt.replace(/\s+/g, "").startsWith(r.beleg.text.replace(/\s+/g, "")), "woertlicher Anfang");
});

// Ein vor dem PDF-Weg gespeicherter Negativbeleg (version 1, reason inhaltstyp)
// gilt als Altfall. Der Schluessel wird hier unabhaengig nachgebildet.
const belegSchluessel = (art, d) => crypto.createHash("sha256")
  .update(JSON.stringify([art, d.id, A.quellenstandHash(d)])).digest("hex");
const altBeleg = (key, reason = "inhaltstyp") => ({ version: 1, schluessel: key,
  versuchId: "11111111-1111-4111-8111-111111111111",
  reserviertAm: "2026-12-01T09:00:00.000Z", abgeschlossenAm: "2026-12-01T09:00:04.000Z",
  zustand: "luecke", reason });
const pdfAltDoc = (id, url) => ({ id, title: "Kleine Anfrage zur Beschaeftigungspolitik",
  summary: "", url, canonical_url: url, published_at: "2026-12-01T00:00:00Z",
  source_name: "Ausschuss fuer Arbeit und Soziales", source_type: "committee", link_type: "direct" });
const pdfAltInhalt = "Deutscher Bundestag Drucksache 21/7401. Kleine Anfrage der Abgeordneten zur "
  + "Beschaeftigungspolitik. Die Bundesregierung antwortet, dass die Foerderprogramme im "
  + "kommenden Haushaltsjahr fortgefuehrt und die Mittel fuer die aktive Arbeitsmarktpolitik "
  + "stabil gehalten werden. Eine Kuerzung ist derzeit nicht vorgesehen.";

test("Alter inhaltstyp-Beleg eines amtlichen PDFs wird im Einstieg genau einmal ueber den PDF-Folgeschluessel gewonnen", async () => {
  const url = "https://dserver.bundestag.de/btd/21/074/2107401.pdf";
  const pdfDoc = pdfAltDoc("rd-altfall-pdf", url);
  const u = umgebung({ fetch: async () => ({ status: 200, finalUrl: url, bytes: textPdf(pdfAltInhalt) }) });
  u.deps.env.HELMUT_DIP_VOLLTEXT = "on";
  const altKey = belegSchluessel("artikelkontext-einstieg-v2", pdfDoc);
  u.rows.set("isoliert-artikelkontext-" + altKey, altBeleg(altKey));
  const r = await beschaffe(pdfDoc, { versuch: true, kontext: "einstieg" }, u.deps);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.beleg.gewinnung.verfahren, "bundestag-drucksache-pdf-v1");
  assert.equal(u.network.length, 1);
  // Der alte Negativbeleg bleibt unveraendert erhalten.
  assert.deepEqual(u.rows.get("isoliert-artikelkontext-" + altKey), altBeleg(altKey));
  const folge = [...u.rows.entries()].filter(([id]) => id !== "isoliert-artikelkontext-" + altKey);
  assert.equal(folge.length, 1); assert.equal(folge[0][1].zustand, "belegt");
  // Reines Wiederlesen (auch der Nachholpfad) findet den PDF-Beleg ohne Abruf.
  const bestand = await beschaffe(pdfDoc, { versuch: true, nurBestand: true, kontext: "einstieg" }, u.deps);
  assert.equal(bestand.ok, true, bestand.reason);
  assert.equal(bestand.beleg.textHash, r.beleg.textHash);
  const again = await beschaffe(pdfDoc, { versuch: true, kontext: "einstieg" }, u.deps);
  assert.equal(again.ok, true); assert.equal(u.network.length, 1);
});

test("Ausserhalb des Einstiegs oeffnet ein alter inhaltstyp-Beleg keinen PDF-Abruf", async () => {
  const url = "https://dserver.bundestag.de/btd/21/074/2107402.pdf";
  const pdfDoc = pdfAltDoc("rd-altfall-pdf-ohne-einstieg", url);
  const u = umgebung();
  u.deps.env.HELMUT_DIP_VOLLTEXT = "on";
  const altKey = belegSchluessel("artikelkontext-abruf-v1", pdfDoc);
  u.rows.set("isoliert-artikelkontext-" + altKey, altBeleg(altKey));
  const r = await beschaffe(pdfDoc, { versuch: true }, u.deps);
  assert.equal(r.ok, false); assert.equal(r.reason, "inhaltstyp");
  assert.equal(u.network.length, 0); assert.equal(u.rows.size, 1);
});

test("HTML-Artikel mit altem inhaltstyp-Beleg loest keinen PDF-Folgeschluessel aus", async () => {
  const u = umgebung();
  const altKey = belegSchluessel("artikelkontext-einstieg-v2", doc);
  u.rows.set("isoliert-artikelkontext-" + altKey, altBeleg(altKey));
  const r = await beschaffe(doc, { versuch: true, kontext: "einstieg" }, u.deps);
  assert.equal(r.ok, false); assert.equal(r.reason, "inhaltstyp");
  assert.equal(u.network.length, 0); assert.equal(u.rows.size, 1);
});

test("Ein bereits gescheiterter PDF-Folgeschluessel wird nicht erneut abgerufen", async () => {
  const url = "https://dserver.bundestag.de/btd/21/074/2107403.pdf";
  const pdfDoc = pdfAltDoc("rd-altfall-pdf-folge-luecke", url);
  const u = umgebung();
  u.deps.env.HELMUT_DIP_VOLLTEXT = "on";
  const altKey = belegSchluessel("artikelkontext-einstieg-v2", pdfDoc);
  u.rows.set("isoliert-artikelkontext-" + altKey, altBeleg(altKey));
  const folgeKey = belegSchluessel("artikelkontext-pdf-v1", pdfDoc);
  u.rows.set("isoliert-artikelkontext-" + folgeKey, altBeleg(folgeKey, "dip-volltext-zeitbudget"));
  const r = await beschaffe(pdfDoc, { versuch: true, kontext: "einstieg" }, u.deps);
  assert.equal(r.ok, false); assert.equal(r.reason, "dip-volltext-zeitbudget");
  assert.equal(u.network.length, 0); assert.equal(u.rows.size, 2);
});

test("Unbelegter PDF-Negativstand oeffnet keine neue Abrufreservierung", async () => {
  const url = "https://www.bundestag.de/resource/blob/1243999/37-Sitzung-Standschutz.pdf";
  const pdfDoc = pdfAltDoc("rd-pdf-standsicherung", url);
  const altKey = belegSchluessel("artikelkontext-einstieg-v2", pdfDoc);
  const folgeKey = belegSchluessel("artikelkontext-pdf-v1", pdfDoc);
  for (const phase of ["basis", "folge"]) {
    const u = umgebung({ fetch: async () => ({ status: 200, finalUrl: url, bytes: textPdf(pdfAltInhalt) }) });
    u.deps.env.HELMUT_DIP_VOLLTEXT = "on";
    const basis = altBeleg(altKey);
    if (phase === "basis") basis.abgeschlossenAm = null;
    u.rows.set("isoliert-artikelkontext-" + altKey, basis);
    if (phase === "folge") {
      const folge = altBeleg(folgeKey, "gewinnung-ungueltig");
      folge.abgeschlossenAm = null;
      u.rows.set("isoliert-artikelkontext-" + folgeKey, folge);
    }
    const zeilen = u.rows.size;
    const r = await beschaffe(pdfDoc, { versuch: true, kontext: "einstieg" }, u.deps);
    assert.equal(r.ok, false, phase);
    assert.equal(r.reason, "belegstand-ungueltig", phase);
    assert.equal(u.network.length, 0, phase);
    assert.equal(u.rows.size, zeilen, phase);
  }
});

for (const grund of ["gewinnung-ungueltig", "dip-volltext-auszug-zu-kurz"]) {
  test(`PDF-Altfehler im Einstieg (${grund}) öffnet genau die bestehende Revision 2`, async () => {
    const url = "https://www.bundestag.de/resource/blob/1243999/Einstiegsbeleg-" + grund + ".pdf";
    const pdfDoc = pdfAltDoc("rd-einstiegsbeleg-" + grund, url);
    const u = umgebung({ fetch: async () => ({ status: 200, finalUrl: url, bytes: textPdf(pdfAltInhalt) }) });
    u.deps.env.HELMUT_DIP_VOLLTEXT = "on";
    const altKey = belegSchluessel("artikelkontext-einstieg-v2", pdfDoc);
    const rev2Key = belegSchluessel("artikelkontext-pdf-v2", pdfDoc);
    const alt = altBeleg(altKey, grund);
    u.rows.set("isoliert-artikelkontext-" + altKey, alt);
    const opts = { versuch: true, kontext: "einstieg" };
    assert.equal((await beschaffe(pdfDoc, opts, u.deps)).ok, true);
    assert.equal((await beschaffe(pdfDoc, { ...opts, nurBestand: true }, u.deps)).ok, true);
    assert.equal(u.network.length, 1);
    assert.deepEqual(u.rows.get("isoliert-artikelkontext-" + altKey), alt);
    assert.equal(u.rows.get("isoliert-artikelkontext-" + rev2Key).zustand, "belegt");
    u.rows.set("isoliert-artikelkontext-" + rev2Key, altBeleg(rev2Key, grund));
    assert.equal((await beschaffe(pdfDoc, opts, u.deps)).reason, grund);
    assert.equal(u.network.length, 1);
    assert.equal(u.rows.size, 2);
  });
  test(`Alter PDF-Negativbeleg (${grund}) wird genau einmal ueber Revision 2 neu gewonnen (08.12.2026)`, async () => {
    const url = "https://www.bundestag.de/resource/blob/1243999/37-Sitzung-Rev2-" + grund + ".pdf";
    const pdfDoc = pdfAltDoc("rd-rev2-" + grund, url);
    const u = umgebung({ fetch: async () => ({ status: 200, finalUrl: url, bytes: textPdf(pdfAltInhalt) }) });
    u.deps.env.HELMUT_DIP_VOLLTEXT = "on";
    const altKey = belegSchluessel("artikelkontext-einstieg-v2", pdfDoc);
    u.rows.set("isoliert-artikelkontext-" + altKey, altBeleg(altKey));
    const folgeKey = belegSchluessel("artikelkontext-pdf-v1", pdfDoc);
    const altFolge = altBeleg(folgeKey, grund);
    u.rows.set("isoliert-artikelkontext-" + folgeKey, altFolge);
    const r = await beschaffe(pdfDoc, { versuch: true, kontext: "einstieg" }, u.deps);
    assert.equal(r.ok, true, r.reason);
    assert.equal(u.network.length, 1);
    assert.deepEqual(u.rows.get("isoliert-artikelkontext-" + folgeKey), altFolge);
    assert.equal(u.rows.size, 3);
    const again = await beschaffe(pdfDoc, { versuch: true, kontext: "einstieg" }, u.deps);
    assert.equal(again.ok, true); assert.equal(u.network.length, 1);
  });
}

test("PDF-Altfehler im Einstieg uebergeht keinen offenen oder fertigen PDF-Folgebeleg", async () => {
  const url = "https://www.bundestag.de/resource/blob/1243999/Einstieg-mit-Folge.pdf";
  const pdfDoc = pdfAltDoc("rd-einstieg-mit-folge", url);
  const opts = { versuch: true, kontext: "einstieg" };
  const altKey = belegSchluessel("artikelkontext-einstieg-v2", pdfDoc);
  const folgeKey = belegSchluessel("artikelkontext-pdf-v1", pdfDoc);
  const alt = altBeleg(altKey, "gewinnung-ungueltig");
  const offen = umgebung({ fetch: async () => ({ status: 200, finalUrl: url, bytes: textPdf(pdfAltInhalt) }) });
  offen.deps.env.HELMUT_DIP_VOLLTEXT = "on";
  offen.rows.set("isoliert-artikelkontext-" + altKey, alt);
  const { abgeschlossenAm, reason, ...reservierung } = altBeleg(folgeKey);
  offen.rows.set("isoliert-artikelkontext-" + folgeKey, { ...reservierung, zustand: "reserviert" });
  assert.equal((await beschaffe(pdfDoc, opts, offen.deps)).reason, "abruf-ausgang-offen");
  assert.equal(offen.network.length, 0);

  const fertig = umgebung({ fetch: async () => ({ status: 200, finalUrl: url, bytes: textPdf(pdfAltInhalt) }) });
  fertig.deps.env.HELMUT_DIP_VOLLTEXT = "on";
  assert.equal((await beschaffe(pdfDoc, opts, fertig.deps)).ok, true);
  fertig.rows.set("isoliert-artikelkontext-" + altKey, alt);
  assert.equal((await beschaffe(pdfDoc, opts, fertig.deps)).ok, true);
  assert.equal(fertig.network.length, 1);
  assert.equal(fertig.rows.size, 2);
});

test("Deaktivierter PDF-Parser verbraucht die eindeutige Reparaturrevision nicht", async () => {
  const url = "https://www.bundestag.de/resource/blob/1243999/Einstieg-PDF-Flag.pdf";
  const pdfDoc = pdfAltDoc("rd-einstieg-pdf-flag", url);
  const u = umgebung({ fetch: async () => ({ status: 200, finalUrl: url, bytes: textPdf(pdfAltInhalt) }) });
  const altKey = belegSchluessel("artikelkontext-einstieg-v2", pdfDoc);
  u.rows.set("isoliert-artikelkontext-" + altKey, altBeleg(altKey, "gewinnung-ungueltig"));
  const opts = { versuch: true, kontext: "einstieg" };
  u.deps.env.HELMUT_DIP_VOLLTEXT = "off";
  assert.equal((await beschaffe(pdfDoc, opts, u.deps)).reason, "gewinnung-ungueltig");
  assert.equal(u.network.length, 0);
  assert.equal(u.rows.size, 1);
  u.deps.env.HELMUT_DIP_VOLLTEXT = "on";
  assert.equal((await beschaffe(pdfDoc, opts, u.deps)).ok, true);
  assert.equal(u.network.length, 1);
});

test("Revision 2 ist endgueltig: ein erneut gescheiterter Abruf oeffnet keinen dritten Schluessel", async () => {
  const url = "https://www.bundestag.de/resource/blob/1244000/37-Sitzung-Rev2-final.pdf";
  const pdfDoc = pdfAltDoc("rd-rev2-final", url);
  const u = umgebung({ fetch: async () => ({ status: 200, finalUrl: url, bytes: textPdf("zu kurz") }) });
  u.deps.env.HELMUT_DIP_VOLLTEXT = "on";
  const altKey = belegSchluessel("artikelkontext-einstieg-v2", pdfDoc);
  u.rows.set("isoliert-artikelkontext-" + altKey, altBeleg(altKey));
  const folgeKey = belegSchluessel("artikelkontext-pdf-v1", pdfDoc);
  u.rows.set("isoliert-artikelkontext-" + folgeKey, altBeleg(folgeKey, "gewinnung-ungueltig"));
  const r = await beschaffe(pdfDoc, { versuch: true, kontext: "einstieg" }, u.deps);
  assert.equal(r.ok, false);
  const netz = u.network.length, zeilen = u.rows.size;
  const r2 = await beschaffe(pdfDoc, { versuch: true, kontext: "einstieg" }, u.deps);
  assert.equal(r2.ok, false); assert.equal(u.network.length, netz); assert.equal(u.rows.size, zeilen);
});

test("Andere PDF-Gruende (z. B. Zeitbudget) bekommen keine Revision 2", async () => {
  const url = "https://dserver.bundestag.de/btd/21/074/2107404.pdf";
  const pdfDoc = pdfAltDoc("rd-rev2-andere", url);
  const u = umgebung();
  u.deps.env.HELMUT_DIP_VOLLTEXT = "on";
  const altKey = belegSchluessel("artikelkontext-einstieg-v2", pdfDoc);
  u.rows.set("isoliert-artikelkontext-" + altKey, altBeleg(altKey));
  const folgeKey = belegSchluessel("artikelkontext-pdf-v1", pdfDoc);
  u.rows.set("isoliert-artikelkontext-" + folgeKey, altBeleg(folgeKey, "dip-volltext-zeitbudget"));
  const r = await beschaffe(pdfDoc, { versuch: true, kontext: "einstieg" }, u.deps);
  assert.equal(r.ok, false); assert.equal(r.reason, "dip-volltext-zeitbudget");
  assert.equal(u.network.length, 0); assert.equal(u.rows.size, 2);
});

(async () => { for (const [name, fn] of tests) { await fn(); console.log("PASS " + name); }
  console.log(`PASS ${tests.length} Gruppen zur bestaetigten Artikelkontextbeschaffung`);
})().catch(e => { console.error(e); process.exitCode = 1; });
