"use strict";

// Kompletter Kundenweg gegen echte PostgreSQL/PostgREST, den echten App-Server und ein lokales Postfach.
// Alle Personen und Texte sind erfunden. Start nur lokal unter der Netzsperre: scripts/kundenweg-lokal.sh
// Zwei Mandate laufen gleichzeitig. Jeder Inhalt trägt die Marke seines Mandats, damit ein Übertritt sofort auffällt.

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { readFileSync } = require("node:fs");
const http = require("node:http");
const Module = require("node:module");
const path = require("node:path");
const { setTimeout: warte } = require("node:timers/promises");

const geheim = () => randomBytes(18).toString("base64url");
const offen = [];
let schritt = "Start";

function pruefe(name, ok, beleg = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${schritt}: ${name}${ok || !beleg ? "" : ` [${beleg}]`}`);
  if (!ok) offen.push(`${schritt}: ${name}`);
  return ok;
}

// Lokaler Empfaenger nach dem Mailpit-Sendevertrag; speichert nur im Arbeitsspeicher.
async function startePostfach() {
  const post = [];
  const server = http.createServer(async (req, res) => {
    let text = "";
    for await (const teil of req) text += teil;
    post.push(JSON.parse(text));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ID: `lokal-${post.length}` }));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    post, url: `http://127.0.0.1:${server.address().port}`, stoppe: () => new Promise(r => server.close(r)),
    an: adresse => post.filter(m => m.To.some(e => e.Email === adresse)),
    token(adresse) {
      const text = this.an(adresse).at(-1)?.Text || "";
      return decodeURIComponent(/\/passwort-setzen[?#]token=([^\s"]+)/.exec(text)?.[1] || "");
    }
  };
}

function geraet(basis, name) {
  let cookie = "", csrf = "";
  const ip = `10.0.0.${1 + Math.floor(Math.random() * 250)}`;
  const g = {
    get cookie() { return cookie; }, set cookie(wert) { cookie = wert; csrf = ""; },
    async ruf(methode, pfad, body, { ohneCsrf = false, kopf = {} } = {}) {
      if (methode !== "GET" && !ohneCsrf && !pfad.startsWith("/api/auth/") && !csrf) {
        csrf = (await g.ruf("GET", "/api/security/csrf")).data?.token || "";
      }
      const r = await fetch(basis + pfad, { method: methode, redirect: "manual", headers: {
        "x-forwarded-for": ip, "user-agent": name, ...(cookie ? { cookie } : {}), ...(csrf ? { "x-csrf-token": csrf } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }), ...kopf
      }, body: body === undefined ? undefined : JSON.stringify(body) });
      const gesetzt = r.headers.get("set-cookie");
      if (gesetzt) { cookie = gesetzt.split(";")[0]; if (/=$/.test(cookie)) cookie = ""; }
      const text = await r.text();
      let data; try { data = JSON.parse(text); } catch { data = null; }
      return { status: r.status, data, text, gesetzt };
    },
    get: pfad => g.ruf("GET", pfad), post: (pfad, body = {}, o) => g.ruf("POST", pfad, body, o),
    patch: (pfad, body) => g.ruf("PATCH", pfad, body), del: (pfad, body) => g.ruf("DELETE", pfad, body),
    login: (email, password) => g.ruf("POST", "/api/auth/login", { email, password })
  };
  return g;
}

const MANDATE = [
  { marke: "A", id: "erika-muster", name: "Erika Muster", email: "erika@example.com", party: "SPD" },
  { marke: "B", id: "bernd-beispiel", name: "Bernd Beispiel", email: "bernd@example.com", party: "CDU" }
];
const marken = (text, marke) => (text.match(new RegExp(`GEHEIM-${marke}`, "g")) || []).length;

// Gespeichertes Tagespaket samt Vorgängen und Quellen über die echten Schreibwege. Die vorhandene Vorlage wird je
// Mandat mit eigener Marke, eigenen Kennungen und dem heutigen Tag geladen.
async function legeTagespaketAn({ db, mandat }) {
  const B = require("../lib/helmut/briefing-speicher");
  const now = new Date(), m = mandat.marke, k = m.toLowerCase();
  const datei = path.join(__dirname, "fixtures/profilhash-integration.js");
  const zeit = new Date(now - 60000).toISOString();
  const code = readFileSync(datei, "utf8")
    .replaceAll('day + "T05:00:00Z"', JSON.stringify(zeit)).replaceAll('new Date(day + "T12:00:00Z")', `new Date(${now.getTime()})`)
    .replaceAll("2026-09-13", require("../lib/helmut/briefing-frische").berlinTagKey(now))
    .replaceAll("ko-synth-", `ko-vg-${k}-`).replaceAll("-synth-", `-${k}-`).replaceAll("Beratung eines", `GEHEIM-${m} Beratung eines`)
    .replaceAll("https://example.invalid/dokument/${i + 1}", `https://dserver.bundestag.de/btd/21/00${m === "A" ? 1 : 2}/210000\${i + 1}.pdf`);
  const modul = new Module(datei, module);
  modul.filename = datei;
  modul.paths = Module._nodeModulePaths(path.dirname(datei));
  modul._compile(code, datei);
  const F = modul.exports, profil = await db.storage.getProfile(mandat.id);
  F.docs.forEach((d, i) => db.psql(`insert into raw_documents(id,title,url,source_id,source_type,published_at)
      values('${d.id}','${d.title}','${d.url}','bt-test','official','${d.published_at}');
    insert into knowledge_objects(id,vorgang_id,understanding_status,source_document_count,headline)
      values('ko-vg-${k}-${i + 1}','vg-${k}-${i + 1}','complete',1,'${d.title}');
    insert into ko_document_links(knowledge_object_id,raw_document_id) values('ko-vg-${k}-${i + 1}','${d.id}')`));
  const text = F.fixture(profil).text, briefing = structuredClone(F.briefing);
  briefing.items = briefing.items.map((item, i) => ({ ...item, title: F.docs[i].title,
    sources: [{ title: F.docs[i].title, url: F.docs[i].url, publishedAt: F.docs[i].published_at }] }));
  briefing.currentRadarState = { status: "fresh", profileId: mandat.id, generatedAt: now.toISOString(), quality: { sourcesLoaded: true },
    anzeige: { status: "fresh", lastUpdated: now.toISOString(), summary: { line1: `GEHEIM-${m} Radar` }, mentions: [], articles: [],
      environment: { party: [], constituency: [], committees: [] }, dynamics: [{ vorgangId: `vg-${k}-1`,
        title: F.docs[0].title, sourceUrl: F.docs[0].url, lastUpdatedAt: F.docs[0].published_at }] } };
  briefing.tagespaketGrundlage = [1, 2].map(i => ({ id: `ko-vg-${k}-${i}`, vorgang_id: `vg-${k}-${i}` }));
  briefing.publicationEligibilityPolicy = require("../lib/helmut/publication-eligibility").publicInfo();
  assert((await db.storage.insertRenderedBriefingV3({ ...text, generated_at: now.toISOString() })).saved);
  assert((await B.materialisiere({ profile: profil, userId: mandat.id, now, briefing,
    lageAnsicht: B.lageAusgabe(text.payload), storage: db.storage })).gespeichert);
}

// Jeder Ort der Datenbank, an dem eine Zeichenfolge noch vorkommt.
function fundorte(db, muster) {
  const abfrage = db.psql(`select string_agg(format('select %L t, count(*) n from public.%I x where x::text ~* %L', relname, relname, '${muster}'), ' union all ')
    from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'`);
  const tabellen = db.psql(`select t||':'||n from (${abfrage}) q where n > 0 and t <> 'helmut_store'`);
  const felder = db.psql(`select id||'.'||k from helmut_store, jsonb_each(data) e(k,v) where v::text ~* '${muster}'`);
  return `${tabellen}\n${felder}`.split("\n").filter(Boolean).sort();
}

const LESEWEGE = ["/api/app/start", "/api/profile/current", "/api/briefing/latest", "/api/lage/briefing", "/api/radar/archive",
  "/api/radar/archive?aktuell=1", "/api/tasks", "/api/notes", "/api/daily-inputs", "/api/privacy/export", "/api/learning/status",
  "/api/pipeline/debug", "/api/storage/status", "/api/ops/status", "/api/release/check", "/api/auth/session", "/api/auth/setup-status"];
const ADMINWEGE = ["users", "overview", "customers", "assignments", "audit", "feedback", "ergebnisse", "data-status", "profile/erika-muster",
  "stats/daily", "stats/costs", "stats/costs-per-user", "stats/run-costs", "stats/process-runs", "stats/crawl", "sources-status",
  "recovery-status", "quellenlauf", "tenant-mode", "gate/geparkt"];

async function kundenweg({ db, post, basis, adminPasswort }) {
  const [A, B] = MANDATE;
  const neu = name => geraet(basis, name);
  const admin = neu("verwaltung");
  let r = await admin.login("verwaltung@example.com", adminPasswort);
  pruefe("Verwaltung meldet sich an", r.status === 200);

  schritt = "Einladung und erste Anmeldung";
  for (const m of MANDATE) {
    m.passwort = geheim();
    m.g = neu(`${m.marke}-1`);
    r = await admin.post("/api/admin/users", { email: m.email, name: m.name, role: "abgeordneter", party: m.party, faction: m.party,
      committee: "Petitionsausschuss", state: "Berlin" });
    m.konto = r.data;
    pruefe(`${m.marke}: Einladung erreicht das lokale Postfach`, r.status === 200 && r.data.politicianId === m.id
      && r.data.mail?.sent === true && Boolean(post.token(m.email)), r.text.slice(0, 200));
  }
  const link = post.token(A.email);
  r = await neu("x").login(A.email, A.passwort);
  pruefe("Ohne gesetztes Passwort keine Anmeldung", r.status === 401);
  r = await neu("x").get(`/api/auth/password-token?token=${link}`);
  pruefe("Link ist gültig", r.data?.valid === true);
  r = await A.g.post("/api/auth/set-password", { token: link, password: "kurz" });
  pruefe("Schwaches Passwort wird abgewiesen", r.status === 400);
  for (const m of MANDATE) {
    r = await m.g.post("/api/auth/set-password", { token: post.token(m.email), password: m.passwort });
    pruefe(`${m.marke}: Passwort gesetzt und angemeldet`, r.status === 200 && Boolean(m.g.cookie)
      && /HttpOnly/i.test(r.gesetzt) && /SameSite/i.test(r.gesetzt));
  }
  r = await neu("x").post("/api/auth/set-password", { token: link, password: geheim() });
  pruefe("Link gilt nur einmal", r.status === 410);

  schritt = "Profil und eigene Inhalte";
  for (const m of MANDATE) {
    r = await m.g.patch("/api/profile/current", { focusTopics: [`GEHEIM-${m.marke} Thema`] });
    pruefe(`${m.marke}: Profil gespeichert`, r.status === 200 && r.data.id === m.id);
    await m.g.post("/api/tasks", { id: "aufgabe-gleich", title: `GEHEIM-${m.marke} Aufgabe`, politicianId: A.id });
    await m.g.post("/api/notes", { id: "notiz-gleich", text: `GEHEIM-${m.marke} Notiz`, user_id: A.id });
    await m.g.post("/api/feedback", { type: "falsch", topic: `GEHEIM-${m.marke} Rückmeldung`, comment: `GEHEIM-${m.marke}` });
    await legeTagespaketAn({ db, mandat: m });
  }
  r = await B.g.patch(`/api/profile/current?politicianId=${A.id}`, { id: A.id, focusTopics: ["GEHEIM-B Thema"] });
  pruefe("Schreiben mit fremder Kennung bleibt im eigenen Mandat", r.data?.id === B.id);
  await B.g.patch(`/api/tasks/aufgabe-gleich?politicianId=${A.id}`, { status: "done" });
  r = await A.g.get("/api/tasks");
  pruefe("Gleiche Aufgabenkennung: A bleibt unverändert", r.data?.length === 1 && r.data[0].status === "open" && marken(r.text, "A") > 0 && !marken(r.text, "B"));

  schritt = "Lage, Radar und Briefing";
  for (const m of MANDATE) for (const weg of ["/api/app/start", "/api/briefing/latest", "/api/lage/briefing", "/api/radar/archive?aktuell=1"]) {
    r = await m.g.get(weg);
    pruefe(`${m.marke}: ${weg} zeigt den eigenen Stand`, r.status === 200 && marken(r.text, m.marke) > 0, `${r.status} ${r.text.slice(0, 200)}`);
  }

  schritt = "Zwei Mandate getrennt";
  for (const m of MANDATE) {
    const f = MANDATE.find(x => x !== m), fremd = new RegExp(`GEHEIM-${f.marke}|${f.id}|${f.name}`, "i");
    for (const weg of LESEWEGE) for (const zusatz of ["", `politicianId=${f.id}`, `profileId=${f.id}`, `politicianId=${m.id}&politicianId=${f.id}`,
      `politicianId=${f.id.toUpperCase()}`, `preview=1&politicianId=${f.id}`]) {
      r = await m.g.get(weg + (zusatz ? (weg.includes("?") ? "&" : "?") + zusatz : ""));
      if (fremd.test(r.text)) pruefe(`${m.marke}: ${weg} ${zusatz}`, false, "fremder Inhalt");
    }
    pruefe(`${m.marke}: ${LESEWEGE.length} Lesewege mit je fünf fremden Kennungen ohne fremden Inhalt`, !offen.some(o => o.startsWith(`${schritt}: ${m.marke}:`)));
  }

  schritt = "Büro und Zuweisung";
  r = await admin.post("/api/admin/users", { email: "buero@example.com", name: "Rita Referat", role: "referent" });
  const buero = neu("buero"), bueroKonto = r.data;
  await buero.post("/api/auth/set-password", { token: post.token("buero@example.com"), password: geheim() });
  r = await buero.get(`/api/app/start?politicianId=${A.id}`);
  pruefe("Ohne Zuweisung kein Zugriff", r.status === 403);
  await admin.post("/api/admin/assignments", { userId: bueroKonto.id, politicianId: A.id });
  r = await buero.get("/api/tasks");
  pruefe("Mit Zuweisung sieht das Büro A", r.status === 200 && marken(r.text, "A") > 0);
  r = await buero.get(`/api/tasks?politicianId=${B.id}`);
  pruefe("Das Büro sieht B nicht", !marken(r.text, "B"));
  await buero.post("/api/feedback", { type: "falsch", topic: "GEHEIM-A Büro", comment: "GEHEIM-A Büro" });
  r = await buero.post("/api/daily-inputs", { title: "GEHEIM-A Termin" });
  const termin = r.data?.id;
  pruefe("Auskunft und Löschung bleiben dem Mandat vorbehalten", (await buero.get("/api/privacy/export")).status === 403
    && (await buero.post("/api/privacy/delete", { confirm: "DELETE" })).status === 403);
  for (const [wer, g] of [["Kunde", B.g], ["Büro", buero], ["ohne Anmeldung", neu("niemand")]]) {
    const durch = [];
    for (const weg of ADMINWEGE) if (![401, 403, 404].includes((await g.get(`/api/admin/${weg}`)).status)) durch.push(weg);
    pruefe(`Verwaltungswege gesperrt für ${wer}`, !durch.length, durch.join());
  }
  await admin.del("/api/admin/assignments", { userId: bueroKonto.id, politicianId: A.id });
  const durch = [];
  for (const weg of LESEWEGE.slice(0, 10)) if ((await buero.get(`${weg}${weg.includes("?") ? "&" : "?"}politicianId=${A.id}`)).status !== 403) durch.push(weg);
  pruefe("Entzogene Zuweisung wirkt sofort auf allen Wegen", !durch.length, durch.join());
  pruefe("Entzogenes Büro löscht keinen Termin", (await buero.del(`/api/daily-inputs/${termin}`)).status === 403);

  schritt = "Zweites Gerät und Abmeldung";
  const zweit = neu("A-2");
  r = await zweit.login(A.email, A.passwort);
  pruefe("Zweites Gerät angemeldet", r.status === 200 && marken((await zweit.get("/api/tasks")).text, "A") > 0);
  const altesCookie = A.g.cookie;
  await A.g.post("/api/auth/logout");
  A.g.cookie = altesCookie;
  pruefe("Altes Cookie ist nach der Abmeldung wertlos", (await A.g.get("/api/tasks")).status === 401);
  pruefe("Zweites Gerät bleibt angemeldet", (await zweit.get("/api/tasks")).status === 200);

  schritt = "Passwort vergessen";
  const vorher = post.an(A.email).length;
  const bekannt = await neu("x").post("/api/auth/request-reset", { email: ` ${A.email.toUpperCase()}` });
  const unbekannt = await neu("x").post("/api/auth/request-reset", { email: "niemand@example.com" });
  for (let i = 0; i < 50 && post.an(A.email).length === vorher; i += 1) await warte(100);
  pruefe("Antwort verrät nicht, ob das Konto besteht", bekannt.status === unbekannt.status && bekannt.text === unbekannt.text);
  pruefe("Mail nur an das bestehende Konto", post.an(A.email).length === vorher + 1 && !post.an("niemand@example.com").length);
  const altesPasswort = A.passwort, neuerLink = post.token(A.email);
  A.passwort = geheim();
  r = await A.g.post("/api/auth/set-password", { token: neuerLink, password: A.passwort });
  pruefe("Neues Passwort gesetzt", r.status === 200);
  pruefe("Andere Geräte sind abgemeldet", (await zweit.get("/api/tasks")).status === 401);
  pruefe("Nur das neue Passwort gilt", (await neu("x").login(A.email, altesPasswort)).status === 401
    && (await neu("x").login(A.email, A.passwort)).status === 200);

  schritt = "Zugang entziehen";
  for (const status of ["gekuendigt", "deaktiviert"]) {
    await admin.patch(`/api/admin/users/${B.konto.id}`, { status });
    pruefe(`${status}: Sitzung und Anmeldung gesperrt`, (await B.g.get("/api/tasks")).status === 401
      && (await neu("x").login(B.email, B.passwort)).status === 401);
    const mails = post.an(B.email).length;
    await neu("x").post("/api/auth/request-reset", { email: B.email });
    await warte(300);
    pruefe(`${status}: kein neuer Passwortlink`, post.an(B.email).length === mails);
    await admin.patch(`/api/admin/users/${B.konto.id}`, { status: "aktiv" });
    pruefe(`${status}: alte Sitzung bleibt nach der Freigabe beendet`, (await B.g.get("/api/tasks")).status === 401);
    pruefe(`${status}: neue Anmeldung nach der Freigabe`, (await B.g.login(B.email, B.passwort)).status === 200);
  }

  schritt = "Auskunft";
  r = await A.g.get(`/api/privacy/export?politicianId=${B.id}`);
  pruefe("Auskunft mit fremder Angabe wird abgelehnt", r.status === 400 && !marken(r.text, "A") && !marken(r.text, "B"));
  r = await A.g.get("/api/privacy/export");
  const unlesbar = Object.entries(r.data?.v3Tabellen?.tabellen || {}).filter(([, zeilen]) => !Array.isArray(zeilen)).map(([name]) => name);
  pruefe("Alle Tabellen gelesen, Auskunft vollständig", r.data?.vollstaendig === true && !unlesbar.length, unlesbar.join());
  pruefe("Eigene Rückmeldungen enthalten, Name des Büros nicht", r.data?.feedback?.length === 2 && !/Rita Referat|buero@example/.test(JSON.stringify(r.data.feedback)));
  pruefe("Keine fremden Daten und keine Geheimnisse", !marken(r.text, "B") && !/passwordHash|passwordSalt|tokenHash/.test(r.text));

  // Die Löschsperre kommt in Production erst noch dazu. Alle Stellungen von Migration und Schalter, auch die späte Anwendung.
  schritt = "Löschung vor und nach der Migration";
  const migration = name => db.psql(readFileSync(path.join(__dirname, "../supabase/migrations", name), "utf8"));
  const ladeSchema = () => { db.psql("notify pgrst, 'reload schema'"); return warte(1500); };
  const c = neu("C"), spurC = "clara-clausen|clara@example|Clara Clausen";
  await admin.post("/api/admin/users", { email: "clara@example.com", name: "Clara Clausen", role: "abgeordneter", party: "SPD", state: "Berlin" });
  await c.post("/api/auth/set-password", { token: post.token("clara@example.com"), password: geheim() });
  await c.post("/api/notes", { text: "Notiz Clara Clausen" });
  db.psql(`insert into helmut_jobs(job_type,tenant_id,payload,idempotency_key,freshness_window)
      values('mandate_projection','clara-clausen','{"mandatsId":"clara-clausen"}','kundenweg-c','2027-01-01');
    insert into raw_documents(id,title,url,source_id,source_type) values('rd-c','Clara Clausen','https://example.com/c','clara-clausen-news','person');
    insert into office_outputs(id,user_id,channel,content) values('oo-c','clara-clausen','presse','Entwurf Clara Clausen')`);
  migration("rollback_20261212144000_mandatsjobs_loeschvollzug.sql");
  await ladeSchema();
  const cVorher = fundorte(db, spurC);
  process.env.HELMUT_MANDATSLOESCHUNG_V1 = "true";
  r = await c.post("/api/privacy/delete", { confirm: "DELETE" });
  pruefe("Schalter ohne Migration: nichts gelöscht, Antwort sagt es", r.status === 200 && r.data?.ok === false
    && r.data.loeschstatus === "mandatsloeschung-nicht-freigegeben" && cVorher.every(o => fundorte(db, spurC).includes(o)), r.text.slice(0, 200));
  process.env.HELMUT_MANDATSLOESCHUNG_V1 = "";
  r = await c.post("/api/privacy/delete", { confirm: "DELETE" });
  const cReste = fundorte(db, spurC);
  pruefe("Ohne beides: Konto und Inhalte weg, Reste im Quellenmotor werden nicht als Erfolg gemeldet", r.data?.ok === false
    && r.data.loeschstatus === "reste-im-quellenmotor" && cReste.join() === "helmut_jobs:1,raw_documents:1", `${r.text.slice(0, 200)} ${cReste}`);
  r = await admin.post("/api/admin/users", { email: "clara2@example.com", name: "Clara Clausen", role: "abgeordneter" });
  pruefe("Neues Konto gleichen Namens übernimmt die Reste nicht", r.status === 200 && r.data.politicianId === "clara-clausen-2", r.text.slice(0, 200));
  await admin.del(`/api/admin/users/${r.data.id}`);
  r = await admin.post("/api/admin/users", { email: "clara2@example.com", name: "Clara Clausen", role: "abgeordneter", politicianId: "clara-clausen" });
  pruefe("Auch ausdrücklich genannt werden Reste nicht übernommen", r.status === 409 && /Löschung zuerst/.test(r.data?.error), r.text.slice(0, 200));
  migration("20261212144000_mandatsjobs_loeschvollzug.sql");
  await ladeSchema();
  process.env.HELMUT_MANDATSLOESCHUNG_V1 = "true";
  r = await admin.post("/api/privacy/delete?politicianId=clara-clausen", { confirm: "DELETE" });
  pruefe("Nach Migration und Schalter: Wiederholung entfernt auch die Reste", r.data?.ok === true && r.data.loeschstatus === "vollzogen"
    && !fundorte(db, spurC).length, `${r.text.slice(0, 200)} ${fundorte(db, spurC)}`);
  r = await admin.post("/api/admin/users", { email: "clara3@example.com", name: "Clara Clausen", role: "abgeordneter", politicianId: "clara-clausen" });
  pruefe("Kennung eines gelöschten Mandats: klare Absage statt Störung", r.status === 409 && /gelöschten Mandat/.test(r.data?.error), r.text.slice(0, 200));

  // Die Probelöschung der Freischaltung: ein erfundenes Mandat, das nie aktiv wird.
  schritt = "Inaktives Probemandat";
  const probe = "pruef-loeschprobe-20270102", kosten = require("../lib/helmut/betriebskosten-budget"), { isActiveMandate } = require("../lib/helmut/tenant-context");
  const vertrag = { profileId: A.id, contractHash: "probe" };
  const zulassung = ids => ({ HELMUT_BETRIEBSZULASSUNG_JSON: JSON.stringify({ version: 1, budgetContractHash: vertrag.contractHash, profileIds: ids }) });
  const kiFrei = async ids => { try { return kosten.pruefeProfile(vertrag, await db.storage.listFullProfiles(), zulassung(ids)).profileIds.join(); } catch (e) { return e.message; } };
  const bestand = await db.storage.listFullProfiles(), V = require("../lib/helmut/profile-validation");
  const zugelassen = bestand.filter(p => isActiveMandate(p) && !V.isDisabled(p) && V.validateProfile(p).usable).map(p => p.id).sort();
  pruefe("Vorher sind die KI-Aufrufe der zugelassenen Kunden frei", zugelassen.length > 0 && await kiFrei(zugelassen) === zugelassen.join(), await kiFrei(zugelassen));
  r = await admin.post(`/api/admin/profile/${probe}`, { fullName: "Petra Probe", party: "SPD", faction: "SPD", state: "Berlin", committee: "Petitionsausschuss", profileActive: false });
  const angelegt = (await db.storage.listFullProfiles()).find(p => p.id === probe);
  pruefe("Das Mandat entsteht inaktiv", r.status === 200 && r.data.profile?.profileActive === false && angelegt && !isActiveMandate(angelegt)
    && db.psql(`select count(*) from profiles where id='${probe}'`) === "1", r.text.slice(0, 300));
  pruefe("Kein Konto, keine Einladung", !/pruef-loeschprobe/.test((await admin.get("/api/admin/users")).text));
  pruefe("Die KI-Aufrufe der anderen Kunden bleiben frei", await kiFrei(zugelassen) === zugelassen.join(), await kiFrei(zugelassen));
  await admin.post(`/api/admin/profile/${probe}`, { profileActive: true });
  pruefe("Gegenprobe: Aktiv geschaltet würde es alle KI-Aufrufe sperren", /aktive-profile-abweichend/.test(await kiFrei(zugelassen)), await kiFrei(zugelassen));
  await admin.post(`/api/admin/profile/${probe}`, { profileActive: false });
  pruefe("Die Löschkarte der Verwaltung zeigt das inaktive Mandat", (await admin.get("/api/admin/overview")).data?.mandates?.some(m => m.id === probe));
  r = await admin.post(`/api/privacy/delete?politicianId=${probe}`, { confirm: "DELETE" });
  pruefe("Löschen ohne Reste, KI-Aufrufe weiter frei", r.data?.ok === true && r.data.loeschstatus === "vollzogen" && !fundorte(db, `${probe}|Petra Probe`).length
    && await kiFrei(zugelassen) === zugelassen.join(), `${r.text.slice(0, 200)} ${fundorte(db, `${probe}|Petra Probe`)}`);

  // Die App gibt auf, die Datenbank arbeitet weiter. Gemeldet wird trotzdem nur, was gespeichert ist.
  schritt = "Löschung mit unklarem Ausgang";
  const echt = globalThis.fetch;
  const gesperrt = id => db.psql(`select helmut_loeschschutz.gesperrt('${id}')`) === "t";
  const halte = (sqlText, sekunden) => {
    const kind = spawn("psql", ["-Xq", "-h", "127.0.0.1", "-p", process.env.HELMUT_TEST_PG_PORT, "-U", process.env.HELMUT_TEST_PG_USER,
      "-d", db.psql("select current_database()"), "-c", `begin; ${sqlText}; select pg_sleep(${sekunden}); commit`],
    { env: { PATH: process.env.PATH, PGPASSWORD: process.env.PGPASSWORD || "" }, stdio: "ignore" });
    return once(kind, "exit");
  };
  for (const [nr, name, funktion, halten] of [
    [1, "Verbindung reißt beim Sperren ab", "sperren", id => `select 1 from helmut_jobs where tenant_id='${id}' for update`],
    [2, "Verbindung reißt beim Vollzug ab", "vollzug", () => "select 1 from helmut_store where id='main' for update"]]) {
    const id = `pruef-unklar-${nr}`;
    await admin.post(`/api/admin/profile/${id}`, { fullName: `Paula Unklar ${nr}`, party: "SPD", state: "Berlin", profileActive: false });
    db.psql(`insert into helmut_jobs(job_type,tenant_id,payload,idempotency_key,freshness_window) values('mandate_projection','${id}','{"mandatsId":"${id}"}','unklar-${nr}','2027-01-01')`);
    let ende = null, abgebrochen = 0;
    globalThis.fetch = async (url, o) => {
      if (abgebrochen || !String(url).endsWith(`/rpc/helmut_mandatsloeschung_${funktion}`)) return echt(url, o);
      abgebrochen = 1; ende = halte(halten(id), 4); await warte(500);
      // Die Anfrage ist unterwegs und wartet in der Datenbank, dann endet die Verbindung.
      return echt(url, { ...o, signal: AbortSignal.timeout(1000) }).catch(() => { throw new TypeError("fetch failed"); });
    };
    try { r = await admin.post(`/api/privacy/delete?politicianId=${id}`, { confirm: "DELETE" }); } finally { globalThis.fetch = echt; }
    await ende;
    pruefe(`${name}: Die Datenbank wirkt trotzdem, gemeldet wird der gespeicherte Stand`, abgebrochen === 1 && r.status === 200 && gesperrt(id)
      && r.data?.ok === true && r.data.loeschstatus === "vollzogen" && !fundorte(db, `${id}|Paula Unklar ${nr}`).length, `${r.status} ${r.text.slice(0, 200)}`);
  }

  schritt = "Mandat löschen";
  const cookie = A.g.cookie;
  process.env.HELMUT_MANDATSLOESCHUNG_V1 = "";
  r = await A.g.post("/api/privacy/delete", { confirm: "DELETE" });
  pruefe("Ohne Freigabe der Löschung bleibt alles erhalten und die Antwort sagt es", r.data?.ok === false
    && r.data.loeschstatus === "mandatsloeschung-nicht-freigegeben" && marken((await A.g.get("/api/tasks")).text, "A") > 0);
  process.env.HELMUT_MANDATSLOESCHUNG_V1 = "true";
  const bVorher = fundorte(db, `GEHEIM-B|${B.id}`);
  r = await B.g.post(`/api/privacy/delete?politicianId=${A.id}`, { confirm: "nein", politicianId: A.id });
  pruefe("Ohne Bestätigung keine Löschung", r.status === 400);
  r = await A.g.post(`/api/privacy/delete?politicianId=${B.id}`, { confirm: "DELETE", politicianId: B.id });
  pruefe("Löschung mit fremder Angabe löscht nichts, auch nicht das eigene Mandat", r.status === 400
    && marken((await A.g.get("/api/tasks")).text, "A") > 0 && marken((await B.g.get("/api/tasks")).text, "B") > 0, r.text.slice(0, 200));
  // Ein Schreibvorgang des Mandats bleibt offen, bis die Löschung aufgegeben hat.
  const schreibt = spawn("psql", ["-Xq", "-h", "127.0.0.1", "-p", process.env.HELMUT_TEST_PG_PORT, "-U", process.env.HELMUT_TEST_PG_USER,
    "-d", db.psql("select current_database()"), "-c", `begin; update profiles set name=name where id='${A.id}'; select pg_sleep(6); commit`],
  { env: { PATH: process.env.PATH, PGPASSWORD: process.env.PGPASSWORD || "" }, stdio: "ignore" });
  const geschrieben = once(schreibt, "exit");
  await warte(1000);
  r = await A.g.post("/api/privacy/delete", { confirm: "DELETE" });
  pruefe("Wird gerade gespeichert, sagt die Antwort, dass nichts gelöscht ist", r.status === 409 && /nichts gelöscht/.test(r.data?.error), r.text.slice(0, 200));
  await geschrieben;
  await warte(1000);
  r = await A.g.patch("/api/profile/current", { focusTopics: ["GEHEIM-A Thema"] });
  pruefe("Das gilt auch danach: Das Mandat kann weiter speichern", r.status === 200 && marken(r.text, "A") > 0, r.text.slice(0, 200));
  r = await A.g.post(`/api/privacy/delete?politicianId=${A.id}`, { confirm: "DELETE", politicianId: B.id });
  pruefe("Löschung vollzogen, nur für das eigene Mandat", r.data?.ok === true && r.data.politicianId === A.id, r.text.slice(0, 300));
  // Die geteilten Vorgänge der Vorlage sind Nachrichten, keine Mandatsdaten, und bleiben nach Vertrag erhalten.
  const reste = fundorte(db, `GEHEIM-A|${A.id}|${A.name}|${A.email}`).filter(o => !/^(raw_documents|knowledge_objects):/.test(o));
  pruefe("Keine Reste von A in der Datenbank", !reste.length, reste.join());
  A.g.cookie = cookie;
  pruefe("Sitzung und Zugang von A sind beendet", (await A.g.get("/api/app/start")).status === 401
    && (await neu("x").login(A.email, A.passwort)).status === 401);
  pruefe("Daten von B vollständig erhalten", bVorher.every(o => fundorte(db, `GEHEIM-B|${B.id}`).includes(o)));
  r = await B.g.get("/api/app/start");
  pruefe("B arbeitet weiter", r.status === 200 && marken(r.text, "B") > 0);

  schritt = "Schalter HELMUT_OP03_HOSTED=1";
  process.env.HELMUT_OP03_HOSTED = "1";
  r = await admin.post("/api/admin/users", { email: "neu@example.com", name: "Nora Neu", role: "abgeordneter" });
  pruefe("Neues Kundenkonto entsteht gesperrt und ohne Einladung", r.status === 200 && r.data.active === false
    && !r.data.inviteUrl && !post.an("neu@example.com").length, r.text.slice(0, 200));
  r = await neu("x").login(B.email, B.passwort);
  pruefe("Bestehendes Konto meldet sich weiter an", r.status === 200);
  process.env.HELMUT_OP03_HOSTED = "";
}

async function main() {
  const post = await startePostfach();
  const db = await require("./quellen-pruefstand-datenbank").starteQuellenDatenbank();
  try {
    const adminPasswort = geheim();
    Object.assign(process.env, { HELMUT_AUTH_MODE: "accounts", HELMUT_AUTH_PATCH_V1: "on", HELMUT_MAIL_TRANSPORT: "mailpit",
      HELMUT_MAILPIT_URL: post.url, HELMUT_MAIL_FROM: "HELMUT <zugang@example.com>", HELMUT_ADMIN_EMAIL: "verwaltung@example.com",
      HELMUT_ADMIN_PASSWORD: adminPasswort, HELMUT_ADMIN_NAME: "Verwaltung" });
    const server = http.createServer(require("../api/index")).listen(0, "127.0.0.1");
    await once(server, "listening");
    const basis = `http://127.0.0.1:${server.address().port}`;
    process.env.HELMUT_PUBLIC_URL = basis;
    try { await kundenweg({ db, post, basis, adminPasswort }); } finally { server.closeAllConnections(); server.close(); }
  } finally {
    await db.stoppe();
    await post.stoppe();
  }
  console.log(offen.length ? `\nOFFEN (${offen.length}):\n- ${offen.join("\n- ")}` : "\nKundenweg vollständig bestanden");
  process.exitCode = offen.length ? 1 : 0;
}

main().catch(fehler => { console.error(fehler); process.exitCode = 1; });
