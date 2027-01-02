"use strict";
// Presse-Hinweise aus GDELT: keine falsche Artikellücke, saubere Mandantentrennung, von der Presse nur Überschrift, Medium, Datum und Link.
// Synthetische Mandate und Adressen, kein Netz, keine Datenbank, keine KI.
const A = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const H = require("../lib/helmut/gdelt-hinweise");
const G = require("../lib/helmut/gdelt-suche");
const Radar = require("../lib/helmut/radar-veroeffentlichungen");
const Abschluss = require("../lib/helmut/quellen-abschluss");
const Queue = require("../lib/helmut/artikel-warteschlange");
const F = require("../lib/helmut/quellen-faelligkeit");
const D = require("../lib/helmut/source-demand");
const S = require("../lib/helmut/scheduler");
const { hash } = require("../lib/helmut/briefing-speicher");
const { toRawDocumentRow } = require("../lib/helmut/dedup");
const { standHash } = require("../lib/helmut/roh-quellenstaende");
const { einzelArtikelAuftrag, planeArbeit } = require("../lib/helmut/scalable-pipeline");

const NOW = new Date("2026-12-31T10:00:00Z"), iso = ms => new Date(ms).toISOString();
const STUNDE = 3600000;
const rohId = zeichen => "rd-" + zeichen.repeat(64);
const suche = { id: "mandat-a-news-ausschuss-themen", url: G.suchadresse("Mindestlohn"), rssUrl: G.suchadresse("Mindestlohn") };
const feed = { id: "anderer-feed", url: "https://feed.example.org/rss", rssUrl: "https://feed.example.org/rss" };
const ENV = { HELMUT_SOURCE_MODE: "on", HELMUT_ARTIKELKONTEXT: "on", HELMUT_SUCHWEGAUSZUEGE_HOSTS: "amt.example.org" };
const RECHTE = "artikel-abseits: herausgeber-nicht-freigegeben";

// ── Teil A: Zählung ───────────────────────────────────────────────────────────
// Ein fälliger Abruf je Quelle, jeder nennt dieselben Artikelaufträge. Gezählt wird mit dem echten Leser.
async function zaehle(quellen, zeile, dokument = {}) {
  const V = require("../lib/helmut/quellen-versorgungsstand");
  const jetzt = Date.parse("2026-11-21T06:20:00Z");
  const schnitt = require("../lib/helmut/quellen-tagesbetrieb").zeiten(jetzt).redaktionsschluss;
  const id = rohId("a"), stand = "b".repeat(64), auftrag = einzelArtikelAuftrag({ id, stand });
  const analyse = { id: randomUUID(), job_type: "document_understanding", tenant_id: null, finished_at: iso(schnitt - STUNDE),
    idempotency_key: auftrag.idempotencyKey, payload: auftrag.payload, ...zeile };
  const jobs = quellen.map((quelle, i) => ({ jobType: "source_fetch", idempotencyKey: "abruf-" + i, tenantId: null, priority: 35,
    dueAt: iso(schnitt), payload: { art: "geteilt", quelle } }));
  const rows = jobs.map(j => ({ id: randomUUID(), idempotency_key: j.idempotencyKey, tenant_id: null, first_due_at: j.dueAt,
    due_at: j.dueAt, status: "erledigt", finished_at: iso(schnitt + 1000), payload: j.payload }));
  const belege = rows.map(r => {
    const data = { version: 1, bindung: F.quellbindung({ id: r.id, tenantId: null, firstDueAt: r.first_due_at, payload: r.payload }),
      bestaetigtAm: iso(schnitt), ergebnis: { art: "rohfassungen", rohIds: [id], analyse: [{ rohId: id, stand, jobId: analyse.id }] } };
    return { id: "main-quellenfaelligkeit-" + r.id, data: { ...data, belegHash: hash(data) } };
  });
  const request = async endpoint => {
    const u = new URL(endpoint, "http://localhost");
    if (u.pathname.endsWith("/raw_documents")) {
      if (dokument === null) throw Error("synthetischer Lesefehler");
      return [{ id, link_type: "direct", url: "https://www.zeit.de/politik/beispiel", ...dokument }];
    }
    if (u.pathname.endsWith("/helmut_store")) return belege.filter(b => u.searchParams.get("id").includes(b.id));
    if (u.searchParams.get("job_type") === "eq.document_understanding") return [analyse];
    if (u.pathname.endsWith("/helmut_jobs")) return rows;
    return [];
  };
  return V.lese({ mandat: "mandat-a", jetztMs: jetzt, quellenBis: schnitt,
    env: { ...ENV, HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on" },
    deps: { request, planungsrest: { lesen: async () => ({ zustand: "offen", auftraege: jobs }), offene: async () => [] },
      offeneVorbedingungen: async () => ({ verfuegbar: true, offen: 0, fehlgeschlagen: 0 }) } });
}
// Der Betrieb kennt eine Hostliste. `amt.example.org` ist freigegeben, die Presse nicht.
const FREI = { url: "https://amt.example.org/meldung/beispiel" };
const ohneLuecke = s => { A.equal(s.zustand, "kein-bekannter-rueckstand"); A.equal(s.artikelLuecken, undefined); };
const mitLuecke = s => { A.equal(s.zustand, "offen"); A.equal(s.artikelLuecken, 1); };

test("Vorhandene und neue GDELT-Zeilen sind keine Artikellücke, dieselbe Zeile einer anderen Quelle bleibt eine", async () => {
  for (const last_error of [RECHTE, "artikel-abseits: pdf-ohne-freigabe", Abschluss.PRESSE_HINWEIS]) {
    ohneLuecke(await zaehle([suche], { status: "fehlgeschlagen", last_error }));
    mitLuecke(await zaehle([feed], { status: "fehlgeschlagen", last_error }));
    // Liefert neben GDELT auch ein Feed den Artikel, bleibt die Lücke sichtbar.
    mitLuecke(await zaehle([suche, feed], { status: "fehlgeschlagen", last_error }));
  }
  ohneLuecke(await zaehle([suche], { status: "wartend", last_error: "zurueckgestellt: artikelkontext-offen: herausgeber-nicht-freigegeben" }));
});

test("Echte Fehler bleiben auch bei einem GDELT-Fund eine Lücke", async () => {
  for (const last_error of ["artikel-pruefung-fehlgeschlagen: skipped-failed", "artikel-abseits: bezahlschranke",
    "artikel-abseits: pdf-leser-inaktiv", "modellausgang-unbekannt"])
    mitLuecke(await zaehle([suche], { status: "fehlgeschlagen", last_error }));
  A.equal((await zaehle([suche], { status: "laeuft", last_error: null })).zustand, "offen");
});

test("Auf einem freigegebenen Host bleibt jeder ungelesene Artikel eine Lücke, auch PDF und Transkript", async () => {
  for (const grund of ["herausgeber-nicht-freigegeben", "pdf-ohne-freigabe", "inhalt-transkript", "dateiformat-nicht-unterstuetzt"]) {
    const zeile = { status: "fehlgeschlagen", last_error: "artikel-abseits: " + grund };
    ohneLuecke(await zaehle([suche], zeile)); mitLuecke(await zaehle([suche], zeile, FREI));
    mitLuecke(await zaehle([suche], zeile, null)); // Ohne lesbare Adresse kein Beleg.
  }
  mitLuecke(await zaehle([suche], { status: "fehlgeschlagen", last_error: Abschluss.PRESSE_HINWEIS }, FREI));
  A.equal((await zaehle([suche], { status: "wartend", last_error: null, finished_at: null }, FREI)).zustand, "offen");
});

test("Der wartende http-Fund ohne Grund zählt nicht, ohne Beleg der Adresse bleibt er offen", async () => {
  const wartend = { status: "wartend", last_error: null, finished_at: null };
  ohneLuecke(await zaehle([suche], wartend, { url: "http://www.zeit.de/politik/beispiel" }));
  A.equal((await zaehle([suche], wartend, null)).zustand, "offen");
  A.equal((await zaehle([feed], wartend, { url: "http://www.zeit.de/politik/beispiel" })).zustand, "offen");
});

test("Der Grund gehört in JS und SQL zur Titel-Klasse und löst keinen Alarm aus", () => {
  A.equal(Abschluss.abschlussKlasse(Abschluss.PRESSE_HINWEIS), "titel");
  A.equal(Abschluss.zaehltAlsArtikelLuecke(Abschluss.PRESSE_HINWEIS), false);
  A.match(Abschluss.PRESSE_HINWEIS, /^(zurueckgestellt:\s*)?titel-only(:|$)/); // Muster aus 20261203120000_titel_only.sql
  A.equal(Abschluss.zaehltAlsArtikelLuecke(RECHTE), true);
});

// ── Teil A: Einreihen ─────────────────────────────────────────────────────────
function warteschlange(url, { sourceId = suche.id, zeile = null } = {}) {
  const doc = toRawDocumentRow({ sourceId, sourceName: "Beispiel", url, title: "Synthetische Überschrift", content: "",
    publishedAt: iso(NOW - STUNDE), retrievedAt: iso(NOW), linkType: "direct" });
  const job = einzelArtikelAuftrag({ id: doc.id, stand: standHash(doc), fenster: "2026-12-31T08Z", priority: 60 });
  const w = { row: null, uhr: 0, doc };
  const neu = body => { w.row = { attempts: 0, last_error: null, finished_at: null, lease_owner: null, lease_expires_at: null,
    quellen_prioritaet_tag: null, last_seen_window: null, status: "wartend", due_at: iso(NOW), id: randomUUID(),
    updated_at: String(++w.uhr), ...body }; return w.row; };
  const basis = { job_type: "document_understanding", tenant_id: null, idempotency_key: job.idempotencyKey, payload: job.payload,
    priority: 60, max_attempts: 3, freshness_window: "2026-12-31T08Z" };
  if (zeile) neu({ ...basis, ...zeile, payload: { ...job.payload, ...zeile.payload } });
  const request = async (endpoint, { method = "GET", body } = {}) => {
    if (method === "POST") return w.row ? [] : [neu(JSON.parse(body))];
    if (method === "PATCH") {
      const p = new URL(endpoint, "http://localhost").searchParams;
      // Bedingtes Schreiben (Regel 10): Der gelesene Stand muss noch gelten.
      A.equal(p.get("updated_at"), "eq." + w.row.updated_at); A.equal(p.get("status"), "eq." + w.row.status);
      A.equal(p.get("lease_owner"), "is.null");
      w.row = { ...w.row, ...JSON.parse(body), updated_at: String(++w.uhr) };
      return [w.row];
    }
    return w.row ? [w.row] : [];
  };
  const normal = async () => w.row ? { verfuegbar: true, id: w.row.id, neu: false } : { verfuegbar: true, id: neu(basis).id, neu: true };
  w.reihe = quelle => Queue.einreihen(job, normal, { env: ENV, jetztMs: NOW.getTime(), dokument: doc,
    presseHinweis: G.istGdeltQuelle(quelle), quelleId: quelle.id },
  { request, leseBestand: async () => ({ ok: false, reason: "beleg-fehlt" }) });
  return w;
}

test("Ein GDELT-Fund wird als Pressehinweis abgelegt, auch mit http-Link", async () => {
  for (const url of ["https://www.zeit.de/politik/beispiel", "http://www.zeit.de/politik/beispiel", "https://www.zeit.de/beispiel.pdf"]) {
    const w = warteschlange(url), r = await w.reihe(suche);
    A.equal(r.verfuegbar, true); A.equal(w.row.status, "fehlgeschlagen"); A.equal(w.row.last_error, Abschluss.PRESSE_HINWEIS);
    A.equal(w.row.attempts, 0); A.equal((await w.reihe(suche)).id, r.id);
  }
  const alt = warteschlange("http://www.zeit.de/politik/beispiel", { zeile: { status: "wartend" } });
  await alt.reihe(suche);
  A.equal(alt.row.last_error, Abschluss.PRESSE_HINWEIS, "Die hängende Altzeile schließt beim nächsten Fund");
});

test("Freigegebene Quellen und Aufträge anderer Quellen behalten ihren Weg", async () => {
  const frei = warteschlange("https://amt.example.org/meldung/beispiel");
  await frei.reihe(suche); A.equal(frei.row.status, "wartend"); A.equal(frei.row.last_error, null);
  const andere = warteschlange("https://www.zeit.de/politik/beispiel", { sourceId: feed.id });
  await andere.reihe(feed); A.equal(andere.row.last_error, RECHTE);
  await andere.reihe(suche); A.equal(andere.row.last_error, RECHTE);
  const fremd = warteschlange("http://www.zeit.de/politik/beispiel", { sourceId: feed.id, zeile: { status: "wartend" } });
  await fremd.reihe(suche); A.equal(fremd.row.status, "wartend");
});

test("Liefert später eine andere Quelle denselben Artikel, wird daraus wieder ein normaler Auftrag", async () => {
  const w = warteschlange("https://www.zeit.de/politik/beispiel");
  await w.reihe(suche); await w.reihe(feed); A.equal(w.row.last_error, RECHTE);
  const http = warteschlange("http://www.zeit.de/politik/beispiel");
  await http.reihe(suche); A.equal((await http.reihe(feed)).reaktiviert, true); A.equal(http.row.status, "wartend");
  // Der nächste GDELT-Fund macht den freigegebenen Auftrag nicht wieder zum Hinweis.
  await http.reihe(suche); A.equal(http.row.status, "wartend");
});

test("Der Abruf meldet der Warteschlange, ob die Quelle eine GDELT-Suche ist", () => {
  const code = require("node:fs").readFileSync(require.resolve("../lib/helmut/scalable-pipeline"), "utf8");
  A.match(code, /enqueueOptionen = \{ presseHinweis: require\("\.\/gdelt-suche"\)\.istGdeltQuelle\(auftrag\.payload\.quelle\),\s+quelleId: auftrag\.payload\.quelle\?\.id \}/);
});

// ── Teil B: Leser ─────────────────────────────────────────────────────────────
const bund = (id, name, ausschuss, partei) => ({ id, fullName: name, party: partei, faction: partei, profileActive: true,
  parliamentType: "Bundestag", committees: [ausschuss] });
const MANDAT_A = bund("mandat-a", "Alva Beispiel", "Ausschuss für Arbeit und Soziales", "SPD");
const MANDAT_B = bund("mandat-b", "Bo Beispiel", "Ausschuss für Arbeit und Soziales", "Bündnis 90/Die Grünen");
const MANDAT_C = { id: "mandat-c", fullName: "Cleo Beispiel", party: "CDU", faction: "CDU", profileActive: true, parliamentType: "Landtag",
  state: "Brandenburg", committees: ["Ausschuss für Verkehr"] };

// Aufträge plant der echte Tagesplan des 24-Stunden-Betriebs, kurz nach Mitternacht in Berlin. So hängt der Test an
// denselben Schlüsseln wie der Betrieb (…|2026-12-30T16Z|plan-2026-12-31).
const PLANZEIT = Date.parse("2026-12-30T23:15:00Z");
async function plane(jetztMs = PLANZEIT, profile = [MANDAT_A, MANDAT_B, MANDAT_C]) {
  const auftraege = [];
  const r = await planeArbeit({ jetztMs, ganztags: true, env: { HELMUT_SCALABLE_PIPELINE: "on" }, deps: { now: () => jetztMs,
    listFullProfiles: async () => profile, quellenFuerProfil: async p => [S.personNewsSource(p), ...S.mandateNewsSources(p)],
    enqueue: async job => { auftraege.push(job); return { verfuegbar: true, neu: true, id: randomUUID() }; } } });
  A.equal(r.ok, true);
  return auftraege.filter(a => a.jobType === "source_fetch" && G.istGdeltQuelle(a.payload.quelle));
}
async function welt() {
  const auftraege = await plane();
  const jobs = auftraege.map(a => ({ id: randomUUID(), job_type: a.jobType, status: "erledigt", tenant_id: a.tenantId,
    idempotency_key: a.idempotencyKey, first_due_at: iso(NOW - STUNDE), payload: a.payload }));
  const w = { jobs, belege: [], docs: [], abfragen: [], nr: 0 };
  w.job = (mandat, endung) => {
    const quelle = [S.personNewsSource(mandat), ...S.mandateNewsSources(mandat)].find(q => q.id === mandat.id + endung);
    return jobs.find(j => j.payload.quelle.rssUrls?.[0] === quelle.rssUrl || j.payload.quelle.rssUrl === quelle.rssUrl);
  };
  w.fund = (job, url, extra = {}) => {
    const id = "rd-" + String(++w.nr).padStart(64, "0"), beleg = w.belege.find(b => b.job === job);
    w.docs.push({ id, url, canonical_url: url, link_type: "direct", source_id: job.payload.quelle.id, title: "GEHEIME ÜBERSCHRIFT " + w.nr,
      published_at: iso(NOW - 2 * STUNDE), ko_document_links: [], ...extra });
    if (beleg) beleg.rohIds.push(id);
    else w.belege.push({ job, id: "main-quellenfaelligkeit-" + job.id, rohIds: [id], bestaetigtAm: iso(NOW - STUNDE / 2) });
    return id;
  };
  const liste = wert => JSON.parse("[" + wert.slice(4, -1) + "]");
  w.storage = { supabaseRequest: async endpoint => {
    const u = new URL(endpoint, "http://localhost"), p = u.searchParams;
    w.abfragen.push(u);
    if (u.pathname.endsWith("/helmut_jobs")) {
      if (p.get("tenant_id") === "is.null") {
        const keys = liste(p.get("idempotency_key"));
        return jobs.filter(j => j.tenant_id === null && keys.includes(j.idempotency_key))
          .map(j => ({ id: j.id, idempotency_key: j.idempotency_key, quelleId: j.payload.quelle.id }));
      }
      return jobs.filter(j => "eq." + j.tenant_id === p.get("tenant_id") && "eq." + j.payload.art === p.get("payload->>art"))
        .map(j => ({ id: j.id, tenant_id: j.tenant_id, quelle: j.payload.quelle }));
    }
    if (u.pathname.endsWith("/helmut_store")) return w.belege.filter(b => liste(p.get("id")).includes(b.id))
      .map(({ id, rohIds, bestaetigtAm }) => ({ id, rohIds, bestaetigtAm }));
    if (u.pathname.endsWith("/raw_documents")) return w.docs.filter(d => liste(p.get("id")).includes(d.id))
      .map(({ title, ...d }) => p.get("select").includes("title") ? { ...d, title } : d);
    A.fail("unerwarteter Zugriff " + u.pathname);
  } };
  w.lese = (mandat, opts = {}) => H.lese(mandat, { now: NOW, storage: w.storage, fristen: { abrufMs: 1000 }, env: {}, ...opts });
  return w;
}

test("Eine geteilte Suche: Beide Mandate sehen den Hinweis, ein drittes ohne diese Suche nicht", async () => {
  const w = await welt(), job = w.job(MANDAT_A, "-news-ausschuss-themen");
  A.equal(job, w.job(MANDAT_B, "-news-ausschuss-themen"), "Gleiche Suche, ein Abruf");
  A.equal(job.tenant_id, null); A.match(job.idempotency_key, /^source_fetch\|geteilt\|[a-f0-9]{32}\|2026-12-30T16Z\|plan-2026-12-31$/);
  w.fund(job, "https://www.zeit.de/politik/beispiel");
  for (const mandat of [MANDAT_A, MANDAT_B]) {
    const [h, ...rest] = await w.lese(mandat);
    A.equal(rest.length, 0); A.equal(h.bereich, "thema"); A.equal(h.sourceName, "DIE ZEIT");
    A.equal(h.suche, "Ausschuss für Arbeit und Soziales"); A.equal(h.gefundenAm, iso(NOW - 2 * STUNDE));
    // Der Abruf trägt die Kennung des zuerst geplanten Mandats. Sie darf nicht in die Ausgabe.
    A.doesNotMatch(JSON.stringify(h), /mandat-|Beispiel,|Alva|Bo /);
  }
  A.deepEqual(await w.lese(MANDAT_C), []);
});

test("Der Leser kennt jeden Schlüssel, den ein Tagesplan bilden kann, auch an Umstellungstagen", async () => {
  const suchen = S.mandateNewsSources(MANDAT_A);
  for (const tag of ["2026-12-31", "2026-10-25", "2027-03-28"]) for (let stunde = 0; stunde < 24; stunde += 1) {
    const planzeit = Date.parse(tag + "T00:20:00Z") + stunde * STUNDE, geplant = (await plane(planzeit, [MANDAT_A])).filter(a => !a.tenantId);
    A.equal(geplant.length, suchen.length);
    const bekannt = suchen.flatMap(q => D.geteilteTagesplanSchluessel(D.abrufwege(q), { jetztMs: planzeit + 30 * STUNDE, tage: 3, env: {} }));
    for (const a of geplant) A.ok(bekannt.includes(a.idempotencyKey), a.idempotencyKey);
    A.equal(new Set(bekannt).size, bekannt.length); A.ok(bekannt.length <= suchen.length * 15);
  }
});

test("Die Namenssuche sieht nur das eigene Mandat, jede Abfrage ist ausdrücklich begrenzt", async () => {
  const w = await welt();
  w.fund(w.job(MANDAT_A, "-news"), "https://www.zeit.de/politik/person");
  w.fund(w.job(MANDAT_A, "-news-fraktion-partei"), "https://taz.de/fraktion-beispiel");
  A.deepEqual((await w.lese(MANDAT_A)).map(h => [h.bereich, h.suche]), [["person", "Ihr Name"], ["fraktion", "Partei und Fraktion"]]);
  w.abfragen.length = 0;
  A.deepEqual(await w.lese(MANDAT_B), []);
  for (const u of w.abfragen.filter(u => u.pathname.endsWith("/helmut_jobs"))) {
    A.ok(["is.null", "eq.mandat-b"].includes(u.searchParams.get("tenant_id")));
    A.doesNotMatch(decodeURIComponent(u.search), /mandat-a|mandat-c|like/);
  }
  await A.rejects(w.lese({ ...MANDAT_B, id: "" }));
});

test("Nur Medien der Liste, keine gesperrten Anbieter, kein http, keine Startseite, nichts Ausgewertetes", async () => {
  const w = await welt(), job = w.job(MANDAT_A, "-news-bundespolitik");
  for (const url of ["https://unbekannte-seite.example/artikel", "https://www.tagesschau.de/inland/beispiel", "https://www.tagesspiegel.de/politik/beispiel",
    "https://www.rbb24.de/politik/beispiel", "https://www.rbb24.de:8443/politik/beispiel", "https://www.zeit.de:8443/politik/beispiel",
    "https://name:wort@www.zeit.de/politik/beispiel", "http://www.zeit.de/politik/beispiel", "https://www.zeit.de/", "https://zeit.de.example.org/artikel", "https://nichtzeit.de/artikel"]) w.fund(job, url);
  w.fund(job, "https://www.zeit.de/ausgewertet", { ko_document_links: [{ knowledge_object_id: "ko" }] });
  w.fund(job, "https://www.zeit.de/zu-alt", { published_at: iso(NOW - 100 * STUNDE) });
  w.fund(job, "https://www.zeit.de/zukunft", { published_at: iso(NOW.getTime() + STUNDE) });
  A.deepEqual(await w.lese(MANDAT_A), []);
  w.fund(job, "https://www.maz-online.de/politik/beispiel");
  A.deepEqual((await w.lese(MANDAT_A)).map(h => h.sourceName), ["Märkische Allgemeine"]);
});

test("Fremdes Datum ist keine Fundzeit: Dann zählt die Zeit des Abrufs", async () => {
  const w = await welt();
  w.fund(w.job(MANDAT_A, "-news-bundespolitik"), "https://www.zeit.de/politik/beispiel",
    { source_id: "anderer-feed", published_at: iso(NOW - 5 * STUNDE) });
  A.equal((await w.lese(MANDAT_A))[0].gefundenAm, iso(NOW - STUNDE / 2));
});

test("Von der Presse erscheinen nur Überschrift, Medium, Datum und Link, je Mandat getrennt", async () => {
  A.equal(H.PRESSE_UEBERSCHRIFT_ANZEIGEN, true);
  const w = await welt(), person = w.job(MANDAT_A, "-news");
  // Selbst wenn die Ablage mehr enthielte: Teaser, Bild, Autor und Text verlassen den Leser nie und werden nicht abgefragt.
  w.fund(person, "https://www.zeit.de/politik/beispiel", { title: "Erfundene Überschrift", summary: "GEHEIMER TEASER", image: "https://www.zeit.de/bild.jpg", author: "GEHEIM" });
  w.fund(person, "https://www.tagesschau.de/inland/beispiel", { title: "GEHEIM, weil gesperrter Anbieter" });
  const hinweise = await w.lese(MANDAT_A);
  A.equal(hinweise.length, 1); A.doesNotMatch(JSON.stringify(hinweise), /GEHEIM|bild\.jpg/);
  A.deepEqual(Object.keys(hinweise[0]).sort(), ["bereich", "documentId", "gefundenAm", "id", "segment", "sourceName", "sourceUrl", "suche", "ueberschrift"]);
  A.deepEqual([hinweise[0].ueberschrift, hinweise[0].sourceName, hinweise[0].sourceUrl, hinweise[0].gefundenAm],
    ["Erfundene Überschrift", "DIE ZEIT", "https://www.zeit.de/politik/beispiel", iso(NOW - 2 * STUNDE)]);
  const gelesen = w.abfragen.filter(u => u.pathname.endsWith("/raw_documents")).map(u => u.searchParams.get("select"));
  A.ok(gelesen.length && gelesen.every(s => !/summary|content|raw|image|author|\*/.test(s.replace("raw_documents", ""))));
  A.deepEqual(await w.lese(MANDAT_B), [], "Die Namenssuche von Mandat A bleibt bei Mandat A");
});

test("Die Überschrift kommt erst beim Ausliefern dazu und steht in keinem Modellweg", () => {
  const fs = require("node:fs"), path = require("node:path"), lib = path.join(__dirname, "../lib");
  const dateien = fs.readdirSync(lib, { recursive: true }).filter(f => f.endsWith(".js")).map(f => path.join(lib, f)).concat(path.join(__dirname, "../server.js"));
  const leser = dateien.filter(f => /presseHinweise|gdelt-hinweise"\)/.test(fs.readFileSync(f, "utf8"))).map(f => path.basename(f)).sort();
  A.deepEqual(leser, ["artikel-warteschlange.js", "quellen-versorgungsstand.js", "radar-veroeffentlichungen.js"]);
  // Warteschlange und Zählung fragen nur, ob der Artikel lesbar ist. Ein Hinweis schließt dann ohne Modell ab (Teil A).
  for (const name of leser.slice(0, 2)) A.deepEqual([...fs.readFileSync(path.join(lib, "helmut", name), "utf8")
    .matchAll(/gdelt-hinweise"\)\.(\w+)|(\{[^}]*\}) = require\("\.\/gdelt-hinweise"\)/g)].map(m => m[1] || m[2]).filter(v => !/nichtLesbar/.test(v)), []);
  // Der Radar ergänzt die Hinweise an der fertigen Antwort, nach allen Modellschritten.
  const server = fs.readFileSync(path.join(__dirname, "../server.js"), "utf8");
  A.equal(server.match(/radarVeroeffentlichungen\.ergaenze\(/g).length, 1); A.match(server, /prepareBriefingResponse\(radarVeroeffentlichungen\.ergaenze\(/);
});

test("Ausgeschaltet wird die Überschrift nicht einmal gelesen, lange werden gekürzt", async () => {
  const w = await welt(); w.fund(w.job(MANDAT_A, "-news-bundespolitik"), "https://www.zeit.de/politik/beispiel");
  const aus = await w.lese(MANDAT_A, { ueberschrift: false });
  A.equal(aus.length, 1); A.doesNotMatch(JSON.stringify(aus), /GEHEIME/); A.equal("ueberschrift" in aus[0], false);
  A.ok(w.abfragen.every(u => !/title/.test(u.search)));
  const an = await w.lese(MANDAT_A);
  A.equal(an[0].ueberschrift, "GEHEIME ÜBERSCHRIFT 1");
  // Auch eine früher ungekürzt gespeicherte Überschrift erscheint nur als kurzer Auszug. Die Ablage bleibt, wie sie ist.
  const lang = "Erfundene lange Überschrift ".repeat(9).trim();
  w.docs[0].title = lang;
  const [gekuerzt] = await w.lese(MANDAT_A);
  A.ok(gekuerzt.ueberschrift.length <= 160 && gekuerzt.ueberschrift.endsWith("…") && lang.startsWith(gekuerzt.ueberschrift.slice(0, -1)));
  A.equal(gekuerzt.documentId, an[0].documentId); A.equal(w.docs[0].title, lang);
});

test("Kein Abruf, leerer Beleg und leeres Profil sind ehrlich leer, ein Lesefehler meldet die Lücke", async () => {
  const w = await welt(); A.deepEqual(await w.lese(MANDAT_A), []);
  w.abfragen.length = 0; A.deepEqual(await w.lese({ id: "leer" }), []); A.equal(w.abfragen.length, 0);
  let luecken = 0;
  await Radar.lese(MANDAT_A, { now: NOW, meldeLeseluecke: () => { luecken++; }, storage: { supabaseRequest: async url => {
    if (url.includes("/helmut_jobs")) throw Error("synthetischer Ausfall"); return []; } } });
  A.equal(luecken, 1);
});

// ── Anzeige ───────────────────────────────────────────────────────────────────
const hinweis = (nr, bereich, extra = {}) => ({ id: "radar-presse-" + nr, documentId: "rd-" + nr, segment: "presse", bereich, suche: "Bundespolitik",
  sourceName: "DIE ZEIT", sourceUrl: `https://www.zeit.de/politik/beispiel-${nr}`, gefundenAm: iso(NOW - nr * 60000), ...extra });
const leer = { profileId: "mandat-a", available: true, status: "stale", mentions: [], dynamics: [], articles: [],
  environment: { party: [], constituency: [], committees: [] }, summary: { line1: "", line2: "" }, lastUpdated: null, generatedAt: iso(NOW),
  quality: { sourcesLoaded: true } };

test("Höchstens drei je Bereich, ohne Doppelung und ohne Wirkung auf den übrigen Radar", () => {
  const vorher = { currentRadarState: { ...leer, articles: [{ id: "x", sourceUrl: "https://www.zeit.de/politik/beispiel-1" }] } };
  const { presseHinweise, ...rest } = Radar.ergaenze(vorher, [1, 2, 3, 4, 5].map(n => hinweis(n, "thema")).concat(hinweis(6, "region")), NOW).currentRadarState;
  A.deepEqual(presseHinweise.map(h => h.documentId), ["rd-2", "rd-6", "rd-3", "rd-4"]);
  A.deepEqual(rest, vorher.currentRadarState);
  A.equal(Radar.ergaenze(vorher, [], NOW), vorher);
});

test("Die App zeigt Medium, Suche, Fundzeit, Link und Kennzeichnung, die Überschrift nur vom Server", () => {
  const zeige = (hinweise, stand = leer) => require("./lib/briefing-ansichten")(
    { currentRadarState: { ...stand, presseHinweise: hinweise } }, iso(NOW)).html.radar;
  const html = zeige([hinweis(1, "thema")]);
  A.match(html, /DIE ZEIT: Treffer zu „Bundespolitik“/); A.match(html, />Gefunden: 31\. Dez\. 2026, 10:59 Uhr</);
  A.equal(html.match(/nicht ausgewertet/gi).length, 1);
  A.match(html, /href="https:\/\/www\.zeit\.de\/politik\/beispiel-1"/);
  A.match(html, /HELMUT hat diese Artikel nicht gelesen und nicht ausgewertet/);
  A.ok(html.includes(`href="${G.NENNUNG.url}"`) && html.includes(G.NENNUNG.name));
  A.match(html, /keine neuen ausgewerteten Hinweise/); A.doesNotMatch(html, /Neueste Quelle/);
  const mitTitel = zeige([hinweis(1, "thema", { ueberschrift: "Wörtlicher <b>Titel</b>" })]);
  A.match(mitTitel, /Wörtlicher &lt;b&gt;Titel&lt;\/b&gt;/); A.match(mitTitel, /DIE ZEIT · Passt zu Ihrer Suche: Bundespolitik · Gefunden: 31/);
  // Ältere gespeicherte Hinweise tragen keine Suche.
  for (const extra of [{ suche: undefined }, { suche: undefined, ueberschrift: "Titel" }, { suche: null, sourceName: undefined }]) {
    const ohneSuche = zeige([hinweis(1, "thema", extra)]);
    A.doesNotMatch(ohneSuche, /undefined|null|„“|Passt zu Ihrer Suche/); A.match(ohneSuche, /Gefunden: 31/);
  }
  A.match(zeige([hinweis(1, "thema", { suche: undefined })]), /<h3[^>]*>Artikel bei DIE ZEIT</);
  const ohne = zeige([]);
  A.doesNotMatch(ohne, /Presse-Hinweise|gdeltproject/); A.match(ohne, /gibt es keine neuen Hinweise/);
  // Vier Hinweise: drei in der Vorschau, der Rest über den vorhandenen Knopf.
  const viele = zeige([1, 2, 3, 4].map(n => hinweis(n, "thema")));
  A.equal(viele.match(/Treffer zu/g).length, 3); A.match(viele, /Alle Hinweise anzeigen \(4\)/);
  // Ausgewertete Hinweise verdrängen die Presse-Hinweise nicht aus der Vorschau.
  const sitzungen = [1, 2, 3].map(n => ({ id: "s" + n, title: "Sitzung " + n, sourceName: "Deutscher Bundestag", sourceUrl: `https://www.bundestag.de/resource/blob/${n}/to.pdf` }));
  const beides = zeige([hinweis(1, "thema")], { ...leer, environment: { party: [], constituency: [], committees: sitzungen } });
  A.match(beides, /Sitzung 3/); A.match(beides, /DIE ZEIT: Treffer zu/); A.doesNotMatch(beides, /Alle Hinweise anzeigen/);
  A.doesNotMatch(zeige([hinweis(1, "thema")], { ...leer, status: "error" }), /Presse-Hinweise/);
});

// ── Teil C: Medienliste ───────────────────────────────────────────────────────
test("Die Medienliste ist sauber und gibt keine Abrufrechte", () => {
  const { recht } = require("../lib/helmut/quellenrechte");
  for (const [host, name] of Object.entries(H.MEDIEN)) {
    A.match(host, /^[a-z0-9-]+\.[a-z]{2,}$/); A.ok(name.trim());
    A.notEqual(recht(`https://www.${host}/politik/beispiel`).nutzung, "frei", host);
  }
  A.equal(H.medium("https://www1.wdr.de/nachrichten/beispiel.html"), "WDR");
  A.equal(H.medium("https://www.zeit.de:443/politik/beispiel"), "DIE ZEIT");
  for (const url of ["https://www.tagesschau.de/a/b", "https://www.rbb24.de:8443/a/b", "https://zeit.de:8443/a", "https://a:b@zeit.de/a", "https://www.deutschlandfunk.de/a", "kaputt", null]) A.equal(H.medium(url), null);
  // Regionalmedien des Quellenkatalogs stehen auf der Liste, außer den ausdrücklich gesperrten.
  const { ausdruecklichGesperrt } = require("../lib/helmut/quellenrechte");
  const seeds = require("node:fs").readFileSync(require.resolve("../lib/helmut/quellenarchitektur/seeds/landesmodule-deutschland"), "utf8");
  const katalog = [...seeds.matchAll(/"classes":\["(?:regionale_leitmedien|oer_landesberichterstattung)"\],"name":"[^"]+","url":"(https:[^"]+)"/g)].map(m => m[1]);
  A.ok(katalog.length > 30);
  // Die Hamburger Morgenpost fehlt bewusst (Entscheidung zur Abnahme von #1913).
  for (const url of katalog) if (!ausdruecklichGesperrt(url) && !url.includes("mopo.de")) A.ok(H.medium(new URL("/politik/beispiel", url).href), url);
});
