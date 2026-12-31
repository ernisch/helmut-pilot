"use strict";

const A = require("node:assert/strict");
const fs = require("node:fs");
const { starteQuellenDatenbank } = require("./quellen-pruefstand-datenbank");
const Queue = require("../lib/helmut/artikel-warteschlange");
const P = require("../lib/helmut/scalable-pipeline");
const { einzelArtikelAuftrag } = P;
const D = require("../lib/helmut/dedup"), R = require("../lib/helmut/roh-quellenstaende");
const E = require("../lib/helmut/quellen-auszug");

(async () => {
  const pfadUhr = process.env.HELMUT_QUELLEN_DB_UHR;
  A(pfadUhr);
  const alteUhr = fs.readFileSync(pfadUhr);
  const db = await starteQuellenDatenbank();
  try {
    const env = { HELMUT_SOURCE_MODE: "on", HELMUT_ARTIKELKONTEXT: "on", HELMUT_SUCHWEGAUSZUEGE_HOSTS: "amt.example.org" };
    const dokumente = new Map(), bestand = new Set(), nachweis = [];
    const tagMs = 86400000, anfang = Date.parse("2026-12-17T06:00:00Z");
    const normal = db.storage.jobQueueEnqueue;
    const io = { request: db.storage.supabaseRequest, leseDokument: ({id}) => [dokumente.get(id)],
      leseBestand: async d => bestand.has(d.id) ? { ok: true } : { ok: false, reason: "beleg-fehlt" } };
    const tag = ms => new Date(ms).toISOString();
    const uhr = ms => {
      fs.writeFileSync(pfadUhr + ".tmp", tag(ms).slice(0, 19).replace("T", " ") + "\n", { mode: 0o644 });
      fs.renameSync(pfadUhr + ".tmp", pfadUhr);
    };
    function artikel(name, jetzt, { host = "amt.example.org", pfad = "html", linkType = "direct", text = "",
      priority = 80, publishedAt = tag(jetzt - 3600000) } = {}) {
      const d = D.toRawDocumentRow({ sourceId: "queue-probe", sourceName: "Isolierte Fachquelle",
        url: `https://${host}/meldungen/${name}.${pfad}`, title: `Sachverhalt ${name}`, content: text,
        publishedAt, retrievedAt: tag(jetzt), linkType });
      A(d?.id);
      dokumente.set(d.id, d);
      // Die DB-Uhr folgt dem simulierten Tag. Die reale Runner-Uhr würde
      // ungebundene Aufträge nach 06:00 UTC erst für später einreihen.
      const job = einzelArtikelAuftrag({ id: d.id, stand: R.standHash(d), fenster: tag(jetzt).slice(0, 10) + "T06Z", priority });
      return { job: { ...job, dueAt: tag(jetzt) }, d };
    }
    function einreihen(probe, jetzt, konfig = env) {
      return Queue.einreihen(probe.job, normal, { env: konfig, jetztMs: jetzt }, io);
    }
    const nurWartende = () => Number(db.psql("select count(*) from public.helmut_jobs where status in ('wartend','laeuft')"));
    const zustand = async id => (await io.request("/rest/v1/helmut_jobs?select=status,last_error,payload,attempts,id,due_at,finished_at,priority,quellen_prioritaet_tag&id=eq." + id))[0];
    const text = "Die parlamentarische Arbeitsgruppe veröffentlichte einen ausführlichen Bericht zur Finanzierung der beruflichen Ausbildung und zu den Ergebnissen des vergangenen Jahres.";
    let geparkt = 0, verarbeitet = 0;
    for (let i = 0; i < 5; i++) {
      const jetzt = anfang + i * tagMs;
      uhr(jetzt);
      const nichtVerarbeitbar = [artikel(`ohne-freigabe-${i}`, jetzt, { host: "redaktion.example.org" }),
        artikel(`video-${i}`, jetzt, { pfad: "mp4" }), artikel(`pdf-${i}`, jetzt, { pfad: "pdf" }),
        artikel(`nur-fundstelle-${i}`, jetzt, { linkType: "indirect" })];
      for (const p of nichtVerarbeitbar) {
        const a = await einreihen(p, jetzt); A(a.verfuegbar); A(a.neu);
        const z = await zustand(a.id);
        A.equal(z.status, "fehlgeschlagen"); A.equal(z.attempts, 0); A(z.payload.artikelWartebeleg);
        A.equal((await einreihen(p, jetzt)).id, a.id);
        geparkt++;
      }
      A.equal(nurWartende(), 0);
      const freigegeben = [artikel(`tagesarbeit-${i}`, jetzt, { text }), artikel(`morgenpflicht-${i}`, jetzt, { text, priority: 40 })];
      for (const p of freigegeben) A((await einreihen(p, jetzt)).verfuegbar);
      A.equal(nurWartende(), 2);
      const auftraege = await db.storage.jobQueueClaim({ owner: "artikel-ssd-abnahme", limit: 3, types: ["document_understanding"] });
      A.equal(auftraege.auftraege.length, 2);
      A.equal(auftraege.auftraege[0].priority, 40);
      for (const job of auftraege.auftraege) {
        const d = dokumente.get(job.payload.dokumentIds[0]);
        A(E.hatOriginalinhalt(d));
        const fertig = await db.storage.jobQueueFinish({ id: job.id, owner: "artikel-ssd-abnahme", ok: true });
        A(fertig.uebernommen); verarbeitet++;
      }
      A.equal(nurWartende(), 0);
      const aeltesterAktiverSekunden = Number(db.psql(`select coalesce(extract(epoch from now()-min(created_at)),0)
        from public.helmut_jobs where status in ('wartend','laeuft')`));
      nachweis.push({ tag: tag(jetzt).slice(0, 10), eingang: 6, nutzbarerEingang: 2, verarbeitet: 2,
        pausiert: 4, aktiverRest: 0, aeltesterAktiverSekunden });
    }
    const jetzt = anfang + 4 * tagMs;
    const stoerung = await einreihen(artikel("kurzer-speicherausfall", jetzt, { text }), jetzt);
    const budget = await einreihen(artikel("budget-naechster-tag", jetzt, { text }), jetzt);
    const zuerst = await db.storage.jobQueueClaim({ owner: "artikel-ssd-wiederholung", limit: 3, types: ["document_understanding"] });
    A.equal(zuerst.auftraege.length, 2);
    const puffer = zuerst.auftraege.find(j => j.id === budget.id);
    A((await db.storage.jobQueueDefer({ id: puffer.id, owner: "artikel-ssd-wiederholung", delayMs: tagMs,
      grund: "verstehen-uebersprungen: budget-nicht-verfuegbar" }, puffer)).uebernommen);
    A((await db.storage.jobQueueFinish({ id: stoerung.id, owner: "artikel-ssd-wiederholung", ok: false,
      error: "bestandslesefehler", retryDelayMs: 1800000 })).uebernommen);
    A.equal((await Queue.beruhigeAltbestand({ env, jetztMs: jetzt }, io)).geschlossen, 0);
    A.equal((await zustand(budget.id)).attempts, 0);
    const vorFaelligkeit = await db.storage.jobQueueClaim({ owner: "artikel-ssd-wiederholung", limit: 3, types: ["document_understanding"] });
    A.equal(vorFaelligkeit.auftraege.length, 0);
    uhr(jetzt + 1800000);
    const danach = await db.storage.jobQueueClaim({ owner: "artikel-ssd-wiederholung", limit: 3, types: ["document_understanding"] });
    A.deepEqual(danach.auftraege.map(j => j.id), [stoerung.id]);
    A((await db.storage.jobQueueFinish({ id: stoerung.id, owner: "artikel-ssd-wiederholung", ok: true })).uebernommen);
    const p = artikel("neue-rechte", jetzt, { host: "redaktion.example.org" });
    const gehemmt = await einreihen(p, jetzt);
    A.equal((await zustand(gehemmt.id)).status, "fehlgeschlagen");
    A.equal((await einreihen(p, jetzt, { ...env, HELMUT_SUCHWEGAUSZUEGE_HOSTS: "" })).reaktiviert, undefined);
    A.equal((await zustand(gehemmt.id)).status, "fehlgeschlagen");
    const freigegeben = { ...env, HELMUT_SUCHWEGAUSZUEGE_HOSTS: "amt.example.org,redaktion.example.org" };
    const abgleich = await Queue.beruhigeAltbestand({ env: freigegeben, jetztMs: jetzt }, io);
    A(abgleich.reaktiviert >= 1);
    A.equal((await zustand(gehemmt.id)).status, "wartend");
    A.equal((await einreihen(p, jetzt, freigegeben)).id, gehemmt.id);
    const c = artikel("original-nachgeliefert", jetzt, { host: "partner.example.org" });
    const vorher = await einreihen(c, jetzt);
    A.equal((await zustand(vorher.id)).status, "fehlgeschlagen");
    bestand.add(c.d.id);
    A.equal((await einreihen(c, jetzt)).reaktiviert, true);
    A.equal((await zustand(vorher.id)).status, "wartend");
    const spezial = artikel("fachlicher-wiederaufnahmeauftrag", jetzt, { host: "partner.example.org" });
    const spezialJob = await normal({ ...spezial.job, payload: { ...spezial.job.payload, wiederaufnahme: { version: 1 } } });
    A.equal((await einreihen(spezial, jetzt)).id, spezialJob.id);
    A.equal((await zustand(spezialJob.id)).status, "wartend");
    A.deepEqual((await zustand(spezialJob.id)).payload.wiederaufnahme, { version: 1 });
    const alt = artikel("alter-rueckstand", jetzt, { host: "partner.example.org" });
    const legacy = await normal(alt.job);
    await io.request("/rest/v1/helmut_jobs?id=eq." + legacy.id, { method: "PATCH",
      body: JSON.stringify({ last_error: "zurueckgestellt: artikelkontext-offen: herausgeber-nicht-freigegeben" }) });
    const saldo = await Queue.beruhigeAltbestand({ env, jetztMs: jetzt }, io);
    A.equal(saldo.geschlossen, 1);
    A.equal(saldo.entparkt, 0);
    const geschlossen = await zustand(legacy.id);
    A.equal(geschlossen.status, "fehlgeschlagen");
    A.equal(geschlossen.payload.artikelWartebeleg.vorher, "zurueckgestellt: artikelkontext-offen: herausgeber-nicht-freigegeben");
    // Ein wartender Altbestand, dessen Block inzwischen entfallen ist (Originaltext
    // nutzbar oder Host freigegeben), wird sofort wieder faellig statt bis zur
    // entfernten Nachschau zu schlafen und jeden Morgen als Luecke zu erscheinen.
    const entblockt = artikel("entblockter-altbestand", jetzt, { host: "partner.example.org", text });
    const entblocktJob = await normal(entblockt.job);
    const entblocktSperre = "zurueckgestellt: artikelkontext-offen: herausgeber-nicht-freigegeben";
    await io.request("/rest/v1/helmut_jobs?id=eq." + entblocktJob.id, { method: "PATCH",
      body: JSON.stringify({ last_error: entblocktSperre, due_at: tag(jetzt + 7 * tagMs) }) });
    const entparkt = await Queue.beruhigeAltbestand({ env, jetztMs: jetzt }, io);
    A.equal(entparkt.entparkt, 1);
    const entparktZeile = await zustand(entblocktJob.id);
    A.equal(entparktZeile.status, "wartend");
    A.equal(entparktZeile.last_error, null);
    A.equal(Date.parse(entparktZeile.due_at), jetzt);
    A.equal(entparktZeile.finished_at, null);
    A.equal(entparktZeile.priority, 80);
    A.equal(entparktZeile.quellen_prioritaet_tag, tag(jetzt).slice(0, 10));
    const video = artikel("gebundenes-format", jetzt, { pfad: "mp4#start" });
    const fremd = artikel("ungesicherte-html-bindung", jetzt, { host: "partner.example.org" });
    const keinBestandsbeleg = { ...io, leseBestand: async () => ({ ok: false, reason: "quelle-nicht-gebunden" }) };
    const vorVideo = await normal(video.job);
    await io.request("/rest/v1/helmut_jobs?id=eq." + vorVideo.id, { method: "PATCH",
      body: JSON.stringify({ last_error: "zurueckgestellt: titel-only: inhalt-video" }) });
    A.equal((await Queue.beruhigeAltbestand({ env, jetztMs: jetzt }, keinBestandsbeleg)).geschlossen, 1);
    A.equal((await zustand(vorVideo.id)).last_error, "titel-only: inhalt-video");
    const unklar = await Queue.einreihen(fremd.job, normal, { env, jetztMs: jetzt }, keinBestandsbeleg);
    A.equal((await zustand(unklar.id)).status, "wartend");

    const archivAlt = artikel("archivierter-verlagsstand", jetzt, { host: "partner.example.org" });
    const jetztKanonisch = { ...archivAlt.d, title: "Eigenständige neuere Fassung", summary: text };
    const archiv = R.erzeuge({ request: io.request, storeId: "main" });
    await archiv.sichern(archivAlt.d);
    await io.request("/rest/v1/raw_documents", { method: "POST", body: JSON.stringify(jetztKanonisch) });
    const vorherigeVersion = await normal(archivAlt.job);
    const neueVersion = await normal(einzelArtikelAuftrag({ id: jetztKanonisch.id, stand: R.standHash(jetztKanonisch),
      fenster: tag(jetzt).slice(0, 10) + "T06Z" }));
    A(neueVersion.verfuegbar && neueVersion.id);
    const sperrgrund = "zurueckgestellt: artikelkontext-offen: herausgeber-nicht-freigegeben";
    await io.request("/rest/v1/helmut_jobs?id=eq." + vorherigeVersion.id, { method: "PATCH",
      body: JSON.stringify({ last_error: sperrgrund }) });
    const archivPflege = await Queue.beruhigeAltbestand({ env, jetztMs: jetzt },
      { request: io.request, leseBestand: io.leseBestand });
    A.equal(archivPflege.geschlossen, 1);
    A.equal((await zustand(vorherigeVersion.id)).payload.artikelWartebeleg.vorher, sperrgrund);
    A.equal((await zustand(neueVersion.id)).status, "wartend");
    A(await archiv.lesen(archivAlt.d.id, R.standHash(archivAlt.d)));

    const entblocktDue = jetzt + 7 * tagMs;
    const fehlend = artikel("fehlendes-rohdokument", jetzt, { host: "partner.example.org", text });
    const fehlendJob = await normal(fehlend.job);
    dokumente.delete(fehlend.d.id);
    await io.request("/rest/v1/helmut_jobs?id=eq." + fehlendJob.id, { method: "PATCH",
      body: JSON.stringify({ last_error: entblocktSperre, due_at: tag(entblocktDue) }) });
    const fehlendLauf = await Queue.beruhigeAltbestand({ env, jetztMs: jetzt }, io);
    A.equal(fehlendLauf.entparkt, 0);
    const fehlendZeile = await zustand(fehlendJob.id);
    A.equal(fehlendZeile.status, "wartend");
    A.equal(fehlendZeile.last_error, entblocktSperre);
    A.equal(Date.parse(fehlendZeile.due_at), entblocktDue);

    const altRelevanz = artikel("abgelaufene-relevanz", jetzt, { host: "partner.example.org", text,
      publishedAt: "2026-11-05" });
    const altRelevanzJob = await normal(altRelevanz.job);
    await io.request("/rest/v1/helmut_jobs?id=eq." + altRelevanzJob.id, { method: "PATCH",
      body: JSON.stringify({ last_error: entblocktSperre, due_at: tag(entblocktDue) }) });
    const altRelevanzLauf = await Queue.beruhigeAltbestand({ env, jetztMs: jetzt }, io);
    A.equal(altRelevanzLauf.entparkt, 0);
    const altRelevanzZeile = await zustand(altRelevanzJob.id);
    A.equal(altRelevanzZeile.status, "wartend");
    A.equal(altRelevanzZeile.last_error, entblocktSperre);
    A.equal(Date.parse(altRelevanzZeile.due_at), entblocktDue);

    const weiterBlockiert = artikel("weiter-blockiert", jetzt, { host: "partner.example.org" });
    const weiterBlockiertJob = await normal(weiterBlockiert.job);
    await io.request("/rest/v1/helmut_jobs?id=eq." + weiterBlockiertJob.id, { method: "PATCH",
      body: JSON.stringify({ last_error: entblocktSperre, due_at: tag(entblocktDue) }) });
    const weiterBlockiertLauf = await Queue.beruhigeAltbestand({ env, jetztMs: jetzt },
      { ...io, leseBestand: async () => ({ ok: false, reason: "quelle-nicht-gebunden" }) });
    A.equal(weiterBlockiertLauf.entparkt, 0);
    const weiterBlockiertZeile = await zustand(weiterBlockiertJob.id);
    A.equal(weiterBlockiertZeile.status, "wartend");
    A.equal(weiterBlockiertZeile.last_error, entblocktSperre);
    A.equal(Date.parse(weiterBlockiertZeile.due_at), entblocktDue);

    // Aufträge ohne Textrecht: echte Filter, echtes bedingtes Schreiben, echte Abschlussklasse der Datenbank.
    const rechteFall = async (name, host, felder, fundUrl) => {
      const p = artikel(name, jetzt, { host });
      await io.request("/rest/v1/raw_documents", { method: "POST", body: JSON.stringify(p.d) });
      await io.request("/rest/v1/document_findings", { method: "POST", body: JSON.stringify({ raw_document_id: p.d.id,
        source_id: "queue-probe", original_url: fundUrl || p.d.url, link_type: "direct", found_at: tag(jetzt) }) });
      const job = await normal(p.job);
      await io.request("/rest/v1/helmut_jobs?id=eq." + job.id, { method: "PATCH", body: JSON.stringify(felder) });
      return { ...p, id: job.id };
    };
    const ohneSicht = "zurueckgestellt: artikelkontext-offen: quellensichtbarkeit-fehlt";
    const endfehler = { status: "fehlgeschlagen", attempts: 3, last_error: "modellantwort-verworfen [quellenbeleg-parteien]",
      finished_at: "2026-12-30T10:00:00Z" };
    const wartendGesperrt = await rechteFall("rechte-wartend", "www.tagesschau.de", { last_error: ohneSicht });
    const fehlerGesperrt = await rechteFall("rechte-fehler", "www.dielinkebt.de", endfehler);
    const nurTitel = await rechteFall("rechte-titel", "www.bundesregierung.de", { last_error: ohneSicht });
    const fehlerFrei = await rechteFall("rechte-frei", "dserver.bundestag.de", endfehler);
    const gemischt = await rechteFall("rechte-gemischt", "www.tagesschau.de", { last_error: ohneSicht }, "https://dserver.bundestag.de/btd/21/100/2110043.pdf");
    const rechteLauf = await Queue.schliesseOhneTextrecht({ env, jetztMs: jetzt }, io);
    A.equal(rechteLauf.gesperrt, 2); A.equal(rechteLauf.nurTitel, 1); A.equal(rechteLauf.konflikte, 0);
    for (const [fall, grund] of [[wartendGesperrt, "nicht-mehr-relevant: quelle-gesperrt"],
      [fehlerGesperrt, "nicht-mehr-relevant: quelle-gesperrt"], [nurTitel, "titel-only: artikeltext-fehlt"]]) {
      const z = await zustand(fall.id);
      A.equal(z.status, "fehlgeschlagen"); A.equal(z.last_error, grund);
    }
    A.equal((await zustand(wartendGesperrt.id)).payload.artikelWartebeleg.vorher, ohneSicht);
    A.equal(Date.parse((await zustand(fehlerGesperrt.id)).finished_at), Date.parse(endfehler.finished_at));
    A.equal((await zustand(fehlerFrei.id)).last_error, endfehler.last_error);
    A.equal((await zustand(gemischt.id)).status, "wartend");
    A.equal(db.psql("select public.helmut_abschluss_klasse('nicht-mehr-relevant: quelle-gesperrt')").trim(), "gewollt");
    const zweiterRechteLauf = await Queue.schliesseOhneTextrecht({ env, jetztMs: jetzt }, io);
    A.equal(zweiterRechteLauf.gesperrt + zweiterRechteLauf.nurTitel, 0);
    // Solange die Sperre gilt, öffnet ein neuer Fund desselben Artikels nichts.
    A.equal((await einreihen(wartendGesperrt, jetzt)).id, wartendGesperrt.id);
    A.equal((await zustand(wartendGesperrt.id)).status, "fehlgeschlagen");
    await io.request("/rest/v1/helmut_jobs?id=eq." + gemischt.id, { method: "PATCH",
      body: JSON.stringify({ status: "erledigt", last_error: null, finished_at: tag(jetzt) }) });

    // 04:30 Berlin (03:30 UTC) mit 00:15-Plan: Der Planfenster-Claim muss die
    // gebundene Morgenanalyse (UTC-Vortagsfenster) vor dem konkurrierenden
    // UTC-Tagesauftrag und dem alten Rest ziehen (echtes PostgreSQL/PostgREST).
    const claimJetzt = Date.parse("2026-11-13T03:30:00Z");
    const vorTagMs = Date.parse("2026-11-12T00:15:00Z");
    const profil = { id: "mandat-tageswechsel", name: "Synthetische Testperson", party: "SPD",
      parliamentType: "Bundestag", state: "Niedersachsen", focusTopics: ["Arbeit", "Soziales"], profileActive: true };
    const planEnv = { HELMUT_SCALABLE_PIPELINE: "on", HELMUT_QUELLEN_ARBEITSFENSTER: "on", DIP_API_KEY: "nur-offline" };
    const journal = require("../lib/helmut/quellen-planungsrest").erzeugePlanungsrest({ request: io.request, storeId: "main" });
    const persoenlich = { id: "person-tageswechsel", name: "Synthetische Personensuche", type: "person",
      active: true, rssUrl: "https://news.google.com/rss/search?q=synthetisch" };
    const plane = async (jetztMs, ganztags) => {
      uhr(jetztMs);
      const eingereiht = [];
      const ergebnis = await P.planeArbeit({ jetztMs, ganztags, env: planEnv, deps: {
        planungsrest: journal, listFullProfiles: async () => [profil], quellenFuerProfil: async () => [persoenlich],
        enqueue: async job => {
          const r = await normal(job);
          eingereiht.push({ job, ...r });
          return r;
        }
      } });
      A.equal(ergebnis.ok, true);
      A.equal(eingereiht.length, 4);
      A(eingereiht.every(e => e.neu));
      return eingereiht;
    };
    const istProjektion = e => e.job.jobType === "mandate_projection";
    const istBriefing = e => e.job.jobType === "briefing_materialization";
    const vorTag = await plane(vorTagMs, false);
    const alteProjektion = vorTag.find(istProjektion);
    const alteQuellen = vorTag.filter(e => e.job.jobType === "source_fetch");
    A.deepEqual(alteQuellen.map(e => e.job.payload.art).sort(), ["dip-geteilt", "person-aktuell"]);
    for (const { id } of [...alteQuellen, vorTag.find(istBriefing)])
      db.psql(`update public.helmut_jobs set status='erledigt', finished_at=now() where id='${id}'`);
    const neuTag = await plane(Date.parse("2026-11-12T23:15:00Z"), true);
    for (const { id, job } of neuTag) {
      const zeile = await zustand(id);
      A.equal(zeile.status, "wartend");
      A.equal(Date.parse(zeile.due_at), Date.parse(job.dueAt));
    }
    for (const alt of alteQuellen) {
      const neu = neuTag.find(e => e.job.payload.art === alt.job.payload.art);
      A.equal(neu.job.freshnessWindow, alt.job.freshnessWindow);
      A.notEqual(neu.job.idempotencyKey, alt.job.idempotencyKey);
      A.notEqual(Date.parse(neu.job.dueAt), Date.parse(alt.job.dueAt));
      A.equal((await zustand(alt.id)).status, "erledigt");
    }

    const briefing = neuTag.find(istBriefing).job;
    const neueProjektion = neuTag.find(istProjektion);
    const vorbedingung = () => P.vorbedingungOffen(briefing,
      { offeneVorbedingungen: db.storage.jobQueueOffeneVorbedingungen, now: () => Date.parse(briefing.dueAt), env: planEnv },
      ["mandate_projection"]);
    A.equal((await vorbedingung()).offen, 1);
    uhr(Date.parse(briefing.dueAt));
    db.psql(`update public.helmut_jobs set status='erledigt', finished_at=now() where id='${neueProjektion.id}'`);
    A.equal((await zustand(alteProjektion.id)).status, "wartend");
    A.equal(await vorbedingung(), null);

    const wiederfundAlt = Date.parse("2026-11-11T08:00:00Z");
    uhr(wiederfundAlt);
    const wiederfund = artikel("claim-planfenster-wiederfund", wiederfundAlt, { text });
    const wartend = await normal(wiederfund.job);
    A.equal((await zustand(wartend.id)).quellen_prioritaet_tag, "2026-11-11");
    const alteBeobachtung = Date.parse("2026-11-12T08:00:00Z");
    uhr(alteBeobachtung);
    const gleicherTag = artikel("ungepruefter-utc-vortag", alteBeobachtung, { text, priority: 35 });
    const ohneHeutigenBeleg = await normal(gleicherTag.job);
    A.equal((await zustand(ohneHeutigenBeleg.id)).quellen_prioritaet_tag, "2026-11-12");
    uhr(claimJetzt);
    const wiederBeobachtet = { ...wiederfund.job, freshnessWindow: "2026-11-12T16Z", priority: 39 };
    const konfligiert = await normal(wiederBeobachtet);
    A.equal(konfligiert.id, wartend.id);
    A.equal(konfligiert.neu, false);
    A.equal((await zustand(wartend.id)).priority, 80);
    const bindung = { planfensterTag: "2026-11-12", morgenplanTag: "2026-11-13" };
    A.deepEqual(await Queue.bestaetigePlanprioritaet(wiederBeobachtet, konfligiert, bindung, io), konfligiert);
    const hochgestuft = await zustand(wartend.id);
    A.equal(hochgestuft.quellen_prioritaet_tag, "2026-11-12");
    A.equal(hochgestuft.payload.morgenplanTag, "2026-11-13");
    A.equal(hochgestuft.priority, 39);
    A.equal(hochgestuft.attempts, 0);
    A.equal(Date.parse(hochgestuft.due_at), wiederfundAlt);
    const planDoc = artikel("claim-planfenster", claimJetzt, { text, priority: 40 });
    const utcDoc = artikel("claim-utc-tag", claimJetzt, { text, priority: 35 });
    const altDoc = artikel("claim-alt-rest", claimJetzt, { text, priority: 35 });
    const neuerPlanJob = { ...planDoc.job, freshnessWindow: "2026-11-12T16Z", dueAt: "2026-11-13T00:00:00.000Z" };
    const planJob = await normal(neuerPlanJob);
    A.deepEqual(await Queue.bestaetigePlanprioritaet(neuerPlanJob, planJob, bindung, io), planJob);
    const utcJob = await normal({ jobType: "document_understanding",
      idempotencyKey: "claimplan-" + utcDoc.d.id, freshnessWindow: "2026-11-13T16Z",
      tenantId: null, priority: 35, maxAttempts: 5, dueAt: "2026-11-13T00:30:00.000Z",
      payload: { dokumentIds: [utcDoc.d.id] } });
    const altJob = await normal({ jobType: "document_understanding",
      idempotencyKey: "claimplan-" + altDoc.d.id, freshnessWindow: "2026-11-11T16Z",
      tenantId: null, priority: 35, maxAttempts: 5, dueAt: "2026-11-12T00:00:00.000Z",
      payload: { dokumentIds: [altDoc.d.id] } });
    A(planJob.verfuegbar && planJob.id && utcJob.id && altJob.id);
    const planClaim = await db.storage.jobQueueClaimPlanfenster({ owner: "claimplan-0430", limit: 2,
      leaseMs: 300000, types: ["document_understanding"], fensterTag: "2026-11-12",
      morgenplanTag: "2026-11-13" });
    A.equal(planClaim.verfuegbar, true);
    A.deepEqual(planClaim.auftraege.map(j => j.id), [wartend.id, planJob.id]);
    A.equal((await zustand(planJob.id)).status, "laeuft");
    A.equal((await zustand(planJob.id)).attempts, 1);
    A.equal((await zustand(utcJob.id)).status, "wartend");
    A.equal((await zustand(altJob.id)).status, "wartend");
    A.equal((await zustand(ohneHeutigenBeleg.id)).status, "wartend");
    A.equal((await zustand(ohneHeutigenBeleg.id)).attempts, 0);
    A((await db.storage.jobQueueFinish({ id: planJob.id, owner: "claimplan-0430", ok: true })).uebernommen);
    A((await db.storage.jobQueueFinish({ id: wartend.id, owner: "claimplan-0430", ok: true })).uebernommen);

    console.log(JSON.stringify({ betriebstage: nachweis, geparkt, verarbeitet, altbestand: saldo.geschlossen,
      videobelegErhalten: true, archivierteAltversionGeparkt: true,
      reaktivierungMitFreigabe: true, reaktivierungMitOriginal: true, ausfallGezieltWiederholt: true,
      budgetVertagungErhalten: true, spezialauftragErhalten: true, planfensterClaim: true, modellaufrufe: 0,
      datenbank: db.konfiguration.postgresVersion, postgrest: db.konfiguration.postgrestVersion }));
  } finally {
    try { await db.stoppe(); } finally {
      fs.writeFileSync(pfadUhr + ".tmp", alteUhr, { mode: 0o644 });
      fs.renameSync(pfadUhr + ".tmp", pfadUhr);
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
