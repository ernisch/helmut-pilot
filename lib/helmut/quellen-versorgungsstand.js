"use strict";

const { isDeepStrictEqual } = require("node:util");
const { betriebstag } = require("./quellen-tagesbetrieb");
const fertigeAbrufe = new Set(["terminstand", "faktenstand", "keine-funde", "rohfassungen"]);
const inFilter = werte => `in.(${werte.map(wert => '"' + wert.replace(/["\\]/g, "\\$&") + '"').join(",")})`;
// Das Manifest bindet die Tages- und Teilfenster einschließlich der frühen
// UTC-Vortagsfenster. Wochenarchive bestimmen den Tagesstand nicht.
function planFensterListe(plan, fenster, tag, env) {
  const S = require("./scalable-pipeline");
  if (fenster) return S.enthalteneFenster(fenster, env, { mitArchiv: false });
  const liste = [...new Set((plan?.auftraege || []).filter(j => j?.payload?.art !== "person-archiv")
    .map(j => j?.freshnessWindow)
    .filter(w => typeof w === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}Z$/.test(w)))].sort();
  return liste.length ? liste : S.enthalteneFenster(tag + "T00Z", env, { mitArchiv: false });
}

async function morgenabrufe(plan, mandat, schnitt, eingangBis, request, storeId, auswahl = null, jetztMs = Infinity) {
  const F = require("./quellen-faelligkeit");
  const { abrufwege } = require("./source-demand");
  const belege = F.speicher({ request, storeId });
  const faellige = plan.auftraege.filter(job => job.jobType === "source_fetch"
    && (job.tenantId == null || job.tenantId === mandat) && job.payload?.art !== "person-archiv"
    && (!auswahl || auswahl.has(job.idempotencyKey)));
  if (faellige.some(job => !Number.isFinite(Date.parse(job.dueAt)) || !job.payload?.quelle)) return "unbekannt";
  const schluessel = new Map(faellige.filter(job => Date.parse(job.dueAt) <= schnitt).map(job => [job.idempotencyKey, job]));
  if (!schluessel.size && !auswahl) return "unbekannt";
  const bestaetigteWege = new Map();
  const technischFertigeWege = new Set();
  const dipAusschuesse = new Map();
  const analysenJeWeg = new Map();
  const ausGdelt = new Set(), ausAndererQuelle = new Set();
  const erledigteQuellen = new Map();
  const gelieferteQuellen = new Map();
  const erledigtePflichtquellen = new Map();
  const geliefertePflichtquellen = new Map();
  const pflichtSchluessel = new Set();
  const pflichtAnalysen = new Map();
  for (const job of schluessel.values()) {
    const quelle = job.payload.quelle;
    if (typeof quelle.id !== "string" || !quelle.id) return "unbekannt";
    erledigteQuellen.set(quelle.id, true);
    gelieferteQuellen.set(quelle.id, true);
    if (F.fristen(job, job.dueAt, undefined, true).morgenbriefingFrist) {
      pflichtSchluessel.add(job.idempotencyKey);
      erledigtePflichtquellen.set(quelle.id, true);
      geliefertePflichtquellen.set(quelle.id, true);
    }
  }
  const markiereOffen = key => {
    const id = schluessel.get(key).payload.quelle.id;
    erledigteQuellen.set(id, false);
    gelieferteQuellen.set(id, false);
    if (pflichtSchluessel.has(key)) {
      erledigtePflichtquellen.set(id, false);
      geliefertePflichtquellen.set(id, false);
    }
  };
  const keys = [...schluessel.keys()];
  for (let start = 0; start < keys.length; start += 32) {
    const batch = keys.slice(start, start + 32);
    const rows = await request("/rest/v1/helmut_jobs?" + new URLSearchParams({
      job_type: "eq.source_fetch", idempotency_key: inFilter(batch),
      ...(auswahl ? { tenant_id: "is.null" } : {}),
      select: "id,idempotency_key,tenant_id,first_due_at,status,finished_at,payload"
    }));
    if (!Array.isArray(rows) || new Set(rows.map(row => row.idempotency_key)).size !== rows.length
      || rows.some(row => !batch.includes(row.idempotency_key))) return "unbekannt";
    const vorhanden = new Set(rows.map(row => row.idempotency_key));
    for (const key of batch) if (!vorhanden.has(key)) markiereOffen(key);
    const abgeschlossen = [];
    for (const row of rows) {
      const job = schluessel.get(row.idempotency_key);
      if ((row.tenant_id ?? null) !== (job.tenantId ?? null)
        || !isDeepStrictEqual(row.payload?.quelle, job.payload.quelle)
        || Date.parse(row.first_due_at) !== Date.parse(job.dueAt)) {
        if (!auswahl) return "unbekannt";
        markiereOffen(row.idempotency_key);
        continue;
      }
      if (row.status !== "erledigt") {
        markiereOffen(row.idempotency_key);
        continue;
      }
      if (!Number.isFinite(Date.parse(row.finished_at)) || (auswahl && !F.quellbindung({ id: row.id,
        tenantId: row.tenant_id ?? null, firstDueAt: row.first_due_at, payload: row.payload }))) {
        if (!auswahl) return "unbekannt";
        markiereOffen(row.idempotency_key);
        continue;
      }
      abgeschlossen.push(row);
    }

    if (abgeschlossen.length === 0) continue;
    const ids = abgeschlossen.map(row => belege.id(row.id));
    const quittungen = await request("/rest/v1/helmut_store?" + new URLSearchParams({
      id: inFilter(ids), select: "id,data"
    }));
    if (!Array.isArray(quittungen) || new Set(quittungen.map(row => row.id)).size !== quittungen.length
      || quittungen.some(row => !ids.includes(row.id))) return "unbekannt";
    const jeAuftrag = new Map(quittungen.map(row => [row.id, row.data]));
    for (const row of abgeschlossen) {
      const beleg = jeAuftrag.get(belege.id(row.id));
      if (!beleg) {
        markiereOffen(row.idempotency_key);
        continue;
      }
      const bestaetigt = typeof beleg.bestaetigtAm === "string" ? Date.parse(beleg.bestaetigtAm) : NaN;
      if (!Number.isFinite(bestaetigt) || !F.belegGueltig(beleg, { id: row.id, tenantId: row.tenant_id ?? null,
        firstDueAt: row.first_due_at, payload: row.payload }) || bestaetigt > Date.parse(row.finished_at)) {
        // Ein ungültiger Zusatzbeleg bleibt im Gesamtstand unbestätigt.
        // Quellen- und Mandatsbindung der Auftragszeile sind bereits geprüft.
        if (!auswahl && pflichtSchluessel.has(row.idempotency_key)) return "unbekannt";
        markiereOffen(row.idempotency_key);
        continue;
      }
      if (bestaetigt > eingangBis || beleg.ergebnis.quellenkonflikt) {
        markiereOffen(row.idempotency_key);
        continue;
      }
      // GELIEFERT ist nicht gleich VOLLSTAENDIG (Betreiberentscheidung 01.12.2026):
      // Eine Quelle mit einzelnen Artikel-Fehlern hat geliefert. Sie zaehlt fuer die
      // Tagesverfuegbarkeit, aber nicht als vollstaendig bestaetigt.
      const art = beleg.ergebnis.art;
      const hatInhalt = art !== "abruf-unbestaetigt"
        && (art === "keine-funde" || art === "terminstand" || art === "faktenstand"
          || (Array.isArray(beleg.ergebnis.rohIds) && beleg.ergebnis.rohIds.length > 0));
      if (auswahl || pflichtSchluessel.has(row.idempotency_key)) {
        const diagnosen = beleg.ergebnis.eingangsfehler || [];
        const normal = hatInhalt ? (beleg.ergebnis.analyse || []).map(({ rohId, jobId, stand }) =>
          ({ rohId, jobId, stand, grund: null })) : [];
        const jeWeg = new Set();
        for (const { rohId, jobId, stand, grund } of [...normal, ...diagnosen]) {
          const zuordnung = { rohId, stand, grund };
          const vorher = pflichtAnalysen.get(jobId);
          if ((!grund && !beleg.ergebnis.rohIds.includes(rohId)) || (vorher && !isDeepStrictEqual(vorher, zuordnung)))
            return "unbekannt";
          pflichtAnalysen.set(jobId, zuordnung);
          (require("./gdelt-suche").istGdeltQuelle(row.payload.quelle) ? ausGdelt : ausAndererQuelle).add(jobId);
          jeWeg.add(jobId);
        }
        analysenJeWeg.set(row.idempotency_key, jeWeg);
      }
      if (!hatInhalt) {
        markiereOffen(row.idempotency_key);
        continue;
      }
      // Der Quittungshash bindet die komplette Abrufdefinition. Nur der
      // erfolgreiche Abruf aller RSS-Wege bestätigt daher ein solches Bündel.
      const quelle = row.payload.quelle;
      const buendelOffen = auswahl && quelle.crawlMethod === "rss" && abrufwege(quelle).length > 1
        && beleg.ergebnis.rssBuendelBestaetigt !== true;
      const bestaetigtGeliefert = fertigeAbrufe.has(art) && !buendelOffen;
      if (!bestaetigtGeliefert) {
        const offeneId = schluessel.get(row.idempotency_key).payload.quelle.id;
        erledigteQuellen.set(offeneId, false);
        if (pflichtSchluessel.has(row.idempotency_key)) erledigtePflichtquellen.set(offeneId, false);
      }
      if (bestaetigtGeliefert) {
        bestaetigteWege.set(row.idempotency_key, art);
        if (quelle.id === "dip") dipAusschuesse.set(row.idempotency_key, beleg.ergebnis.dipAusschuesse || []);
        if (Date.parse(row.finished_at) <= jetztMs) technischFertigeWege.add(row.idempotency_key);
      }
    }
  }
  const abdeckung = quellen => ({ geplant: quellen.size,
    bestaetigt: [...quellen.values()].filter(Boolean).length });
  const mitGeliefert = (quellen, geliefert) => ({ ...abdeckung(quellen),
    geliefert: [...geliefert.values()].filter(Boolean).length });
  return { abrufabdeckung: mitGeliefert(erledigteQuellen, gelieferteQuellen),
    pflichtAbrufabdeckung: mitGeliefert(erledigtePflichtquellen, geliefertePflichtquellen),
    pflichtAnalysen, bestaetigteWege, analysenJeWeg, dipAusschuesse,
    nurGdelt: new Set([...ausGdelt].filter(id => !ausAndererQuelle.has(id))),
    alleWegeBestaetigt: keys.length > 0 && keys.every(key => technischFertigeWege.has(key)) };
}

// Nennt ein Auftrag nur `modellausgang-unbekannt`, belegt erst der Sperreintrag des Vorgangs die
// Ursache. Einzelfall ist der Artikel nur, wenn JEDER offene Sperreintrag seiner Vorgaenge eine
// verworfene Antwort nennt. Fehlender Beleg, Lesefehler oder viele Faelle: kein Einzelfall.
const MAX_SPERRBELEGE = 32;
async function belegtVerworfen(kandidaten, request) {
  const rohIds = [...new Set(kandidaten.values())];
  if (!rohIds.length || rohIds.length > MAX_SPERRBELEGE) return [];
  try {
    const links = await request("/rest/v1/ko_document_links?" + new URLSearchParams({
      raw_document_id: inFilter(rohIds), select: "raw_document_id,knowledge_objects(vorgang_id)", limit: "500" }));
    const vorgaenge = [...new Set((links || []).map(l => l.knowledge_objects?.vorgang_id).filter(Boolean))];
    if (!vorgaenge.length || links.length >= 500 || vorgaenge.length > 100) return [];
    const sperren = await request("/rest/v1/helmut_verstehen_reservierungen?" + new URLSearchParams({
      vorgang_id: inFilter(vorgaenge), zustand: "eq.unbekannt", select: "vorgang_id,letzter_grund", limit: "101" }));
    const grund = new Map((sperren || []).map(s => [s.vorgang_id, s.letzter_grund]));
    const { VERWORFENE_ANTWORT } = require("./quellen-abschluss");
    return [...kandidaten].filter(([, rohId]) => {
      const gruende = links.filter(l => l.raw_document_id === rohId && grund.has(l.knowledge_objects?.vorgang_id))
        .map(l => grund.get(l.knowledge_objects.vorgang_id));
      return gruende.length > 0 && gruende.every(g => VERWORFENE_ANTWORT.includes(g));
    }).map(([jobId]) => jobId);
  } catch { return []; }
}

// Welche Aufträge sind nur ein Pressehinweis? Drei Dinge müssen stimmen: Der Artikel kam ausschließlich über die
// GDELT-Suche, der Auftrag ruht aus einem Rechtegrund (oder als alte Zeile ganz ohne Grund), und die Adresse des
// Dokuments gehört einem nicht freigegebenen Herausgeber. Ohne diesen Beleg bleibt der Artikel offen.
async function pressehinweise(rows, { pflichtAnalysen, nurGdelt, env, request }) {
  const { istPresseHinweisGrund, istRechteAbschluss } = require("./quellen-abschluss");
  const kandidaten = rows.filter(row => nurGdelt.has(row.id) && !pflichtAnalysen.get(row.id).grund
    && (["wartend", "fehlgeschlagen"].includes(row.status) && (istPresseHinweisGrund(row.last_error) || istRechteAbschluss(row))
      || (row.status === "wartend" && row.last_error == null)));
  const hinweise = new Set();
  if (!kandidaten.length) return hinweise;
  try {
    const docs = await request("/rest/v1/raw_documents?" + new URLSearchParams({
      id: inFilter([...new Set(kandidaten.map(row => pflichtAnalysen.get(row.id).rohId))]), select: "id,url,link_type" }));
    const { nichtLesbar } = require("./gdelt-hinweise");
    const ids = new Set(docs.filter(doc => nichtLesbar(doc, env)).map(doc => doc.id));
    for (const row of kandidaten) if (ids.has(pflichtAnalysen.get(row.id).rohId)) hinweise.add(row.id);
  } catch { /* Unbelegt bleibt offen. */ }
  return hinweise;
}

async function lesePflichtAnalysen({ pflichtAnalysen, nurGdelt }, jetztMs, request, env) {
  const ids = [...pflichtAnalysen.keys()];
  const { einzelArtikelAuftrag } = require("./scalable-pipeline");
  const { zaehltAlsArtikelLuecke, istEinzelnGesperrt, PRESSE_HINWEIS, istRechteAbschluss } = require("./quellen-abschluss");
  // Ein geparkter Pressehinweis ohne den Beleg aus `pressehinweise` ist weiterhin eine Lücke, etwa wenn auch eine
  // andere Quelle denselben Artikel liefert oder der Herausgeber inzwischen freigegeben ist.
  // Auch ein wegen fehlender Rechte geschlossener Artikel wurde nicht gelesen.
  const istLuecke = row => zaehltAlsArtikelLuecke(row.last_error) || row.last_error === PRESSE_HINWEIS || istRechteAbschluss(row);
  let offen = 0;
  let ausstehend = 0;
  const fehlgeschlagen = new Set();
  const ungedeckt = new Set();
  const abgeschlossen = new Set();
  const gesperrt = new Set();
  const ohneUrsache = new Map();
  for (let start = 0; start < ids.length; start += 32) {
    const batch = ids.slice(start, start + 32);
    const rows = await request("/rest/v1/helmut_jobs?" + new URLSearchParams({
      job_type: "eq.document_understanding", tenant_id: "is.null", id: inFilter(batch),
      select: "id,job_type,tenant_id,idempotency_key,status,finished_at,last_error,payload"
    }));
    if (!Array.isArray(rows) || rows.length !== batch.length || new Set(rows.map(row => row.id)).size !== batch.length
      || rows.some(row => !batch.includes(row.id))) return null;
    const hinweise = await pressehinweise(rows, { pflichtAnalysen, nurGdelt, env, request });
    for (const row of rows) {
      const hinweis = hinweise.has(row.id);
      if (!hinweis && (row.status === "wartend" || row.status === "laeuft")) ausstehend++;
      const { rohId, stand, grund } = pflichtAnalysen.get(row.id);
      const erwartet = einzelArtikelAuftrag({ id: rohId, stand });
      const diagnosePasst = grund ? row.payload?.artikelFehler === grund : !Object.hasOwn(row.payload || {}, "artikelFehler");
      const schluessel = erwartet.idempotencyKey + (grund ? "|eingangsfehler" : "");
      if (row.job_type !== "document_understanding" || row.tenant_id !== null
        || row.idempotency_key !== schluessel || !diagnosePasst
        || !isDeepStrictEqual(row.payload?.dokumentIds, erwartet.payload.dokumentIds)
        || !isDeepStrictEqual(row.payload?.quellenstaende, erwartet.payload.quellenstaende)) return null;
      // Bestätigte Rechte- und Textlücken zählen auch bei fachlichem Abschluss.
      // Ein geparkter Nur-Titel-Auftrag wartet auf die geplante Nachschau.
      if (row.status === "laeuft") { offen++; ungedeckt.add(row.id); }
      else if (row.status === "wartend") {
        if (!hinweis && (grund || istLuecke(row))) { offen++; ungedeckt.add(row.id); }
      } else if (row.status === "fehlgeschlagen") {
        if (!(Date.parse(row.finished_at) <= jetztMs)) return null;
        if (!hinweis && (grund || istLuecke(row))) {
          fehlgeschlagen.add(row.id); ungedeckt.add(row.id);
          if (!grund && istEinzelnGesperrt(row.last_error)) gesperrt.add(row.id);
          else if (!grund && String(row.last_error || "").includes("modellausgang-unbekannt")) ohneUrsache.set(row.id, rohId);
        }
      } else {
        const { quellenRestDokumentIds = [], quellenAbschnitte = {} } = row.payload;
        if (row.status !== "erledigt" || !(Date.parse(row.finished_at) <= jetztMs)
          || Object.hasOwn(row.payload, "artikelVerarbeitungszustand")
          || !isDeepStrictEqual(quellenRestDokumentIds, []) || !isDeepStrictEqual(quellenAbschnitte, {})) return null;
        // Für einen Ersatzbeleg muss der Worker die vollständige Lektüre
        // ausdrücklich quittiert haben. Alte Abschlüsse ohne Fortschrittsfeld
        // bleiben für die Grundabdeckung lesbar.
        if (!grund && Object.hasOwn(row.payload, "quellenRestDokumentIds")) abgeschlossen.add(row.id);
      }
    }
  }
  for (const id of await belegtVerworfen(ohneUrsache, request)) gesperrt.add(id);
  return { offen, ausstehend, fehlgeschlagen, ungedeckt, abgeschlossen, gesperrt };
}

async function leseMorgenprojektion(plan, mandat, fensterListe, jetztMs, request) {
  const jobs = new Map(plan.auftraege.flatMap((job, i) => (plan.zustand === "fertig" || i < plan.cursor)
    && job.jobType === "mandate_projection" && job.tenantId === mandat && job.payload?.mandatsId === mandat
    && fensterListe.includes(job.freshnessWindow) && Date.parse(job.dueAt) <= jetztMs
    ? [[job.idempotencyKey, job]] : []));
  if (!jobs.size) return "unbekannt";
  const rows = await request("/rest/v1/helmut_jobs?" + new URLSearchParams({
    job_type: "eq.mandate_projection", tenant_id: `eq.${mandat}`, idempotency_key: inFilter([...jobs.keys()]),
    select: "idempotency_key,tenant_id,first_due_at,freshness_window,status,finished_at,payload"
  }));
  if (!Array.isArray(rows) || new Set(rows.map(row => row?.idempotency_key)).size !== rows.length) return "unbekannt";
  for (const row of rows) {
    const job = jobs.get(row?.idempotency_key);
    if (!job || row.tenant_id !== mandat || row.payload?.mandatsId !== mandat
      || row.freshness_window !== job.freshnessWindow || Date.parse(row.first_due_at) !== Date.parse(job.dueAt)
      || !["wartend", "laeuft", "fehlgeschlagen", "erledigt"].includes(row.status)) return "unbekannt";
    const ende = Date.parse(row.finished_at);
    if (row.status === "erledigt" && !(ende >= Date.parse(job.dueAt) && ende <= jetztMs)) return "unbekannt";
  }
  return rows.length === jobs.size && rows.every(row => row.status === "erledigt") ? "abgeschlossen" : "offen";
}

async function leseMorgenabdeckung({ plan, mandat, profil, schnitt, eingangBis, jetztMs, fensterListe, journal, request, storeId, deps, env }) {
  const A = require("./morgen-abdeckung");
  const signal = (zustand, informationsluecken = [], artikelLuecken = 0, beendet = false) => ({
    version: 1, zustand, informationsluecken,
    ...(zustand === "offen" && beendet ? { verarbeitungBeendet: true } : {}),
    ...(zustand === "offen" && artikelLuecken > 0 ? { artikelLuecken } : {})
  });
  try {
    if (profil?.id !== mandat || !Array.isArray(plan.auftraege)) return signal("unbekannt");
    const katalog = await (deps.leseQuellenkatalog || require("./storage").listSourceArchitectureRows)();
    const bereiche = A.planFuerMandat(profil, katalog);
    if (!bereiche) return signal("unbekannt");
    const seit = Date.parse(require("./briefing-frische").frischeFenster({ jetzt: new Date(schnitt), env }).start);
    // Der Morgenbereich beginnt am Vorabend und kann den Vortagesplan berühren.
    // Bereits am Vorabend quittierte Wege bleiben innerhalb dieses Fensters verwendbar.
    const vorabendTag = betriebstag(seit)?.tag;
    let vorabendLesbar = true;
    const vorabend = vorabendTag ? await journal.lesen(vorabendTag).catch(() => { vorabendLesbar = false; return null; }) : null;
    const jobs = [...(vorabend?.auftraege || []), ...plan.auftraege];
    const bedarf = A.faelligeWege(bereiche, jobs, schnitt, seit);
    const abrufe = await morgenabrufe({ auftraege: jobs }, mandat, schnitt, eingangBis, request, storeId,
      new Set(bedarf.flatMap(bereich => bereich.wege)), jetztMs);
    if (abrufe === "unbekannt") return signal("unbekannt", bedarf.map(bereich => bereich.name));
    const analyse = await lesePflichtAnalysen(abrufe, jetztMs, request, env);
    const artikelluecken = new Set();
    const luecken = [];
    // Wege, die laut Rechteliste nur Überschriften liefern dürfen. Ihre Artikel kann Helmut nie lesen.
    const titelwege = new Set(jobs.filter(job => job.payload?.quelle && require("./quellenrechte").nurTitel(job.payload.quelle))
      .map(job => job.idempotencyKey));
    for (const { name, wege, dipAusschuss } of bedarf) {
      // DIP trägt einen Fachbereich nur, wenn jede überwiesene Drucksache seines Ausschusses vorliegt.
      const jeWeg = wege.filter(key => !dipAusschuss || abrufe.dipAusschuesse.get(key)?.some(a =>
        a.ausschuss === dipAusschuss && a.geliefert === a.ueberwiesen) !== false).map(key => {
        const abruf = abrufe.bestaetigteWege.get(key);
        const artikel = [...(abrufe.analysenJeWeg.get(key) || [])];
        return { abruf, nurTitel: titelwege.has(key), offen: artikel.filter(id => !analyse || analyse.ungedeckt.has(id)),
          gesperrt: artikel.filter(id => analyse?.gesperrt.has(id)),
          fertig: artikel.filter(id => analyse?.abgeschlossen.has(id)).length,
          mitInhalt: abruf === "terminstand" || abruf === "faktenstand" || artikel.some(id => analyse?.abgeschlossen.has(id)) };
      });
      const mitOffenenArtikeln = jeWeg.some(weg => weg.offen.length > 0);
      // Dieselbe Klasse und Belegrolle sind bereits im Mandatsplan gebunden.
      // Ein Leerbeleg kann vorhandene, fehlgeschlagene Inhalte nicht ersetzen.
      // Ausnahme: Hängen nur reine Überschriften, trägt der abgerufene Weg mit Textrecht. Fällt er aus, bleibt die Lücke.
      const textOffen = jeWeg.some(weg => weg.offen.length > 0 && !weg.nurTitel);
      const versorgt = jeWeg.some(weg => weg.abruf && !weg.offen.length
        && (!mitOffenenArtikeln || weg.mitInhalt || (!weg.nurTitel && !textOffen)));
      if (versorgt) continue;
      // Ein einzelner gesperrter Artikel macht nicht den ganzen Bereich zur Luecke. Das gilt nur,
      // wenn auf demselben Weg NICHTS haengt und mindestens doppelt so viele Artikel vollstaendig
      // ausgewertet sind. Sonst waere eine Stoerung aller neuen Artikel (DIP, 19.12.2026) hinter
      // alten Erfolgen versteckt. Die gescheiterten Artikel ALLER Wege des Bereichs bleiben als
      // Artikelluecken benannt, der Gesamtstand bleibt offen.
      const tragend = jeWeg.some(weg => weg.abruf && weg.gesperrt.length > 0
        && weg.offen.length === weg.gesperrt.length && weg.fertig >= 2 * weg.gesperrt.length);
      if (!tragend) luecken.push(name);
      for (const { offen } of jeWeg) {
        for (const id of offen) if (analyse?.fehlgeschlagen.has(id)) artikelluecken.add(id);
      }
    }
    const projektion = await leseMorgenprojektion(plan, mandat, fensterListe, jetztMs, request).catch(() => "unbekannt");
    if (projektion !== "abgeschlossen") luecken.push("Mandatsbezogene Auswertung");
    const zustand = !vorabendLesbar || !analyse || projektion === "unbekannt" ? "unbekannt" : luecken.length || artikelluecken.size ? "offen" : "kein-bekannter-rueckstand";
    // Fachliche Lücken bleiben offen. Ein technischer Abschluss ist nur bei
    // vollständig quittierten ausgewählten Wegen und terminalen Jobs belegt.
    const beendet = vorabendLesbar && plan.zustand === "fertig" && (!vorabend || vorabend.zustand === "fertig")
      && abrufe.alleWegeBestaetigt && analyse?.ausstehend === 0 && projektion === "abgeschlossen";
    return signal(zustand, luecken, artikelluecken.size, beendet);
  } catch { return signal("unbekannt"); }
}

// Rein lesende Betriebsbeobachtung. Der profilgebundene Morgenpfad bewertet die Abdeckung.
// Nach aussen nur Zustaende und belegte Mengen fälliger Quellen des Mandats.
async function lese({ mandat, jetztMs = Date.now(), fenster = null, quellenBis = null, nachlieferungen = false, profil = null, env = process.env, deps = {} } = {}) {
  if (!require("./quellen-arbeitsfenster").aktiv(env)) return null;
  let abdeckung;
  let pflichtAnalyseStand;
  const result = zustand => ({ version: 1, zustand, ...abdeckung,
    ...(profil && quellenBis !== null ? { informationsluecken: [] } : {}),
    ...(zustand === "offen" && pflichtAnalyseStand?.fehlgeschlagen.size > 0
      ? { artikelLuecken: pflichtAnalyseStand.fehlgeschlagen.size } : {}) });
  if (typeof mandat !== "string" || !mandat.trim() || !Number.isFinite(jetztMs)) return result("unbekannt");
  try {
    const S = require("./scalable-pipeline");
    const tageskern = S.skalierbarerPfadAktiv(env);
    const morgen = tageskern && quellenBis !== null;
    const kennung = mandat.trim();
    const request = deps.request || require("./storage").supabaseRequest;
    const storeId = env.HELMUT_SUPABASE_STORE_ID || "main";
    const journal = deps.planungsrest || require("./quellen-planungsrest").erzeugePlanungsrest({ request, storeId });
    const tagInfo = betriebstag(jetztMs);
    if (!tagInfo) return result("unbekannt");
    const tag = tagInfo.tag;
    const plan = await journal.lesen(tag);
    if (!plan) return result("unbekannt");
    if (morgen) {
      const schnitt = require("./quellen-tagesbetrieb").zeiten(jetztMs)?.redaktionsschluss;
      if (quellenBis !== schnitt || jetztMs < schnitt) return result("unbekannt");
      if (profil) return leseMorgenabdeckung({ plan, mandat: kennung, profil, schnitt,
        eingangBis: nachlieferungen === true ? jetztMs : schnitt, jetztMs,
        fensterListe: planFensterListe(plan, fenster, tag, env), journal, request, storeId, deps, env });
      // Das Manifest bindet die ursprüngliche Fälligkeit. Ein Retry darf einen
      // fälligen Abruf nicht aus dem Morgenfenster verschieben.
      const abrufe = await morgenabrufe(plan, kennung, schnitt, nachlieferungen === true ? jetztMs : schnitt, request, storeId);
      if (abrufe === "unbekannt") return result("unbekannt");
      const { abrufabdeckung, pflichtAbrufabdeckung } = abrufe;
      abdeckung = { abrufabdeckung, pflichtAbrufabdeckung };
      if (!pflichtAbrufabdeckung.geplant) return result("unbekannt");
      // Im Morgenfenster zählen die aus fälligen Pflichtquellen belegten
      // Artikelversionen. Eine heutige Wiederbeobachtung allein macht Alt-
      // und Tagesarbeit nicht zur Vorbedingung des Morgenpakets.
      pflichtAnalyseStand = await lesePflichtAnalysen(abrufe, jetztMs, request, env);
      if (!pflichtAnalyseStand) return result("unbekannt");
      // Ein offener Abruf darf bereits belegte Artikelfehler nicht verdecken.
      if (pflichtAbrufabdeckung.bestaetigt < pflichtAbrufabdeckung.geplant) return result("offen");
    } else {
      if (plan.zustand !== "fertig") return result("offen");
      const gestern = tagInfo.gestern;
      const reste = await journal.offene({ bisTag: gestern, limit: 1 });
      if (!reste || !Array.isArray(reste.plaene) || typeof reste.weitereVorhanden !== "boolean") return result("unbekannt");
      if (reste.plaene.length || reste.weitereVorhanden) return result("offen");
    }
    const fensterListe = planFensterListe(plan, fenster, tag, env);
    if (!fensterListe.length) return result("unbekannt");
    const stand = await (deps.offeneVorbedingungen || require("./storage").jobQueueOffeneVorbedingungen)({
      fenster: fensterListe, typen: morgen ? ["mandate_projection"]
        : S.VORBEDINGUNGEN.briefing_materialization, mandat: kennung
    });
    if (stand?.verfuegbar !== true || !Number.isSafeInteger(stand.offen) || stand.offen < 0
      || !Number.isSafeInteger(stand.fehlgeschlagen) || stand.fehlgeschlagen < 0) return result("unbekannt");
    if (stand.offen > 0 || pflichtAnalyseStand?.offen > 0) return result("offen");
    // Ein abgeschlossener technischer Lauf kann fachliche Luecken behalten.
    // "offen" bleibt verbindlich fuer Paket-/Ruhepruefungen; nur die Erklaerung
    // unterscheidet wartende Arbeit von abgeschlossenen Einzelproblemen.
    if (stand.fehlgeschlagen > 0 || pflichtAnalyseStand?.fehlgeschlagen.size > 0) return { ...result("offen"),
      ...(tageskern ? { verarbeitungBeendet: true } : {}) };
    if (morgen) return result("kein-bekannter-rueckstand");
    // Ein fertiger heutiger Plan kann ältere Abrufe und Artikelaufträge enthalten.
    const rest = await (deps.offeneVorbedingungen || require("./storage").jobQueueOffeneVorbedingungen)({
      fenster: null, typen: tageskern ? ["source_fetch", "document_understanding"] : ["document_understanding"], mandat: kennung
    });
    if (rest?.verfuegbar !== true || !Number.isSafeInteger(rest.offen) || rest.offen < 0) return result("unbekannt");
    // Historische terminale Fehler werden hier nicht als dauernde Tagesluecke
    // umgedeutet. Heutige Terminalfehler sind bereits oben enthalten.
    if (rest.offen > 0) return result("offen");
    if (tageskern) {
      const laeufe = await (deps.leseAbdeckung || require("./storage").listProcessRunsRelational)({
        process: "quellen-abdeckung", limit: 3
      });
      const belegt = Array.isArray(laeufe) && laeufe.find(r => betriebstag(r?.startedAt)?.tag === tag);
      if (!belegt || belegt.status === "blocked" || !Number.isSafeInteger(belegt.ergebnisse?.fehlendePlanpositionen)
        || !Number.isSafeInteger(belegt.ergebnisse?.offeneAbrufbelege)) return result("unbekannt");
      if (belegt.ergebnisse.fehlendePlanpositionen || belegt.ergebnisse.offeneAbrufbelege) return result("offen");
    }
    return result("kein-bekannter-rueckstand");
  } catch { return result("unbekannt"); }
}
// Gemeinsame Lesewertung für Kundenansicht und Betriebsabnahme. Eine
// Vollbestätigung setzt einen positiven Planbeleg ohne widersprüchliche Zähler voraus.
function ausgabestand(stand) {
  if (stand?.version !== 1) return "unbestimmt";
  const pflicht = stand.pflichtAbrufabdeckung;
  const zaehler = v => (typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v)))
    && Number.isSafeInteger(Number(v)) && Number(v) >= 0;
  const pflichtGeprueft = zaehler(pflicht?.geplant) && +pflicht.geplant > 0
    && zaehler(pflicht?.bestaetigt) && +pflicht.bestaetigt <= +pflicht.geplant;
  if (stand.zustand === "offen" || (pflichtGeprueft && +pflicht.bestaetigt < +pflicht.geplant))
    return "teilweise";
  if (stand.zustand !== "kein-bekannter-rueckstand") return "unbestimmt";
  const bereiche = stand.informationsluecken;
  if (bereiche?.length || (zaehler(stand.artikelLuecken) && +stand.artikelLuecken > 0)) return "teilweise";
  if (pflicht != null && !pflichtGeprueft) return "unbestimmt";
  return Array.isArray(bereiche) || pflichtGeprueft ? "geprueft" : "unbestimmt";
}

module.exports = { lese, ausgabestand };
