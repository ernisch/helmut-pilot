"use strict";

// Rein lesende Entscheidung. Keine Planung, Reservierung, Erstattung oder Quelle.
const TEXTE = Object.freeze({
  "automatik-aus": "Die automatische Quellenarbeit ist ausgeschaltet.",
  "automatik-erster-start": "Der erste automatische Quellenlauf steht heute noch aus.",
  "automatik-restarbeit": "Es ist noch Quellenarbeit offen. Die Automatik darf fortsetzen.",
  "automatik-profilnachlauf": "Für ein geändertes Mandat steht ein modellfreier Briefingnachlauf an.",
  "automatik-erledigt": "Die Automatik hat keine offenen Arbeitsaufträge mehr. Sie startet nicht erneut. Fehlerfreie Ergebnisse sind damit nicht bestätigt.",
  "automatik-wartet": "Die Automatik wartet: Offene Aufträge sind noch nicht fällig oder noch gesperrt.",
  "automatik-startfehler": "Die Automatik hat nach einem Lauf- oder Startfehler angehalten. Bitte den letzten Lauf prüfen.",
  "automatik-unbekannt": "Die Automatik hält an: Der letzte Lauf oder die Restarbeit ist nicht sicher prüfbar."
});
function entscheidung(grund) {
  return { erlaubt: ["automatik-erster-start", "automatik-restarbeit", "automatik-profilnachlauf"].includes(grund), grund, text: TEXTE[grund] };
}
const ganz = v => Number.isSafeInteger(v) && v >= 0;
const { MAX_FENSTER, betriebstag, quellenslot } = require("./quellen-tagesbetrieb");
const { ARCHIVLESEFEHLER, KATALOG_503, leseArchivUrspruenge, gleicherArchivursprung, archivfehlerBindung } = require("./quellen-planungsrest");
const REGULAERER_CRAWL = /^cron-crawl-\d{14}-[a-z0-9]+$/;
const SHA = /^[a-f0-9]{40}$/;
const SEKUNDEN_KONTO = "quellenarbeit|reservierte-sekunden";
function eineZeile(rows) {
  if (!Array.isArray(rows) || rows.length > 1 || rows.some(r => !r || typeof r.id !== "string" || !r.id)) throw Error("automatik-jobantwort");
  return rows.length === 1;
}

async function belegterVerbindungsabbruch(job, request, zeit) {
  if (job?.job_type !== "source_fetch" || job.tenant_id !== null || job.last_error !== "read ECONNRESET"
    || job.attempts !== 3 || job.attempts !== job.max_attempts) return false;
  const start = Date.parse(job.first_claimed_at), ende = Date.parse(job.finished_at);
  if (!Number.isFinite(start) || !(ende >= start && ende <= zeit)) return false;
  // Dieselbe Jobkennung quittiert alle drei Abrufe. Die Telemetrie unterscheidet
  // den Verbindungsabbruch vor der Rohablage vom unbekannten Schreibausgang.
  const query = new URLSearchParams({ run_id: `eq.${job.id}`, planned_process: "eq.source_fetch",
    select: "source_id,status,error_code,started_at,finished_at,found_documents,new_documents",
    order: "started_at.asc", limit: String(job.attempts + 1) });
  const belege = await request("/rest/v1/source_crawl_telemetry?" + query);
  if (!Array.isArray(belege) || belege.length !== job.attempts || !belege[0]?.source_id) return false;
  let vorigeZeit = start;
  for (const beleg of belege) {
    const ab = Date.parse(beleg?.started_at), bis = Date.parse(beleg?.finished_at);
    if (beleg?.source_id !== belege[0].source_id || beleg.status !== "error" || beleg.error_code !== "connection"
      || beleg.found_documents !== 0 || beleg.new_documents !== 0 || !(ab >= vorigeZeit && bis >= ab && bis <= ende)) return false;
    vorigeZeit = bis;
  }
  return true;
}

// Ein bestaetigter terminaler Einzeljobfehler darf andere Tagesarbeit nicht
// sperren. Nur eine vollstaendige Abschlussbilanz ist fortsetzbar; verlorene
// Leases und unklare Ausgaenge bleiben gesperrt.
const FORTSETZBARE_KLASSEN = ["auftraege-endgueltig-fehlgeschlagen", "lease-ohne-fortschritt"];
// Ein gescheiterter SPIEGELABGLEICH ist ein Kopierfehler, kein Arbeitsverlust:
// Die relationale Warteschlange bleibt die Wahrheit, die Spiegelkopie wird beim
// naechsten Lauf nachgezogen. Ohne diese Ausnahme sperrte ein einzelner
// Speicher-Hickser die Automatik fuer den GESAMTEN Resttag (belegt 30.11.2026,
// 10:15 UTC: `blob-spiegel-fehlgeschlagen`, danach Stillstand bei vollstaendiger
// Bilanz). Weiterhin gesperrt: unvollstaendige Zaehlung, verlorene Leases und
// eine nicht verfuegbare Warteschlange ohne Spiegelbezug.
const SPIEGEL_REASON = "blob-spiegel-fehlgeschlagen";

// Ein Prozess-/Datenbankausfall kann eine `process_runs`-Zeile als `running` ohne
// `finished_at` hinterlassen (belegt 06.12.2026: Warteschlange-Crawl ab 20:00 UTC
// durch DB-Neustart abgebrochen). Eine solche Waise ist KEIN unklarer Ausgang,
// sondern ein belegbar abgebrochener Lauf: sie wurde nie geschlossen und kann
// nach der ueblichen Grenze nicht mehr laufen. Grenze und Begruendung wie die
// bestehende Waisen-Erkennung fuer `process_runs` in `b055-einzelabschluss.js`
// und `briefing-pruefaufnahme-500.js` (10 Minuten). Ein frischer `running`-Lauf
// und jede andere unklare Quittung bleiben UNKNOWN.
const LAUF_WAISE_MS = 10 * 60 * 1000;

function laufVerwaist(r, zeit) {
  return r.status === "running" && r.finishedAt == null
    && Number.isFinite(Date.parse(r.startedAt))
    && zeit - Date.parse(r.startedAt) > LAUF_WAISE_MS;
}

function offeneLaufauftraege(r) {
  const felder = ["zielmenge", "processed", "deferred", "fehlgeschlagen", "wiederholt", "leaseVerloren"];
  if (!felder.every(k => ganz(r[k])) || r.leaseVerloren !== 0) return null;
  const offen = r.zielmenge - r.processed - r.deferred - r.fehlgeschlagen - r.wiederholt;
  return ganz(offen) ? offen : null;
}

function einzelFehlerFortsetzbar(r) {
  if (r.zielmenge === 0 || offeneLaufauftraege(r) !== 0) return false;
  if (r.status === "partial" && !r.reason
      && FORTSETZBARE_KLASSEN.includes(r.fehlerklasse)) return true;
  return (r.status === "partial" || r.status === "failed") && r.reason === SPIEGEL_REASON;
}

// Nach einem bestaetigten Hetzner-Abbruch durch Queue-Ausfall muss sich jede
// Luecke der Laufbilanz durch einen abgelaufenen Quellenauftrag erklaeren lassen.
// Der regulaere Claim uebernimmt die Arbeit. Der Verstehens-CAS prueft dabei das
// bereits gebuchte Ergebnis oder blockiert einen angefangenen Modellaufruf.
async function warteschlangenAusfallFortsetzbar(r, { env, request, zeit }) {
  if (r.process !== "warteschlange-crawl" || r.location !== "hetzner-de" || r.status !== "failed"
      || r.fehlerklasse !== "warteschlange-nicht-verfuegbar" || r.reason != null
      || !/^cron-crawl-\d{14}-[a-z0-9]+$/.test(r.runId)
      || !require("./verstehen-vertrag").casAktiv(env)) return false;
  const offen = offeneLaufauftraege(r);
  if (offen === null || offen > 100) return false;
  const ownerPrefix = r.runId + "-";
  const jobs = await request("/rest/v1/helmut_jobs?select=id,job_type,tenant_id,lease_owner,lease_expires_at,attempts,max_attempts"
    + "&status=eq.laeuft&lease_owner=like." + encodeURIComponent(ownerPrefix + "*") + "&limit=" + (offen + 1));
  if (!Array.isArray(jobs)) throw Error("automatik-leaseantwort");
  return jobs.length === offen && new Set(jobs.map(j => j?.id)).size === offen
    && jobs.every(j => typeof j?.id === "string" && j.id && j.tenant_id === null
      && ["source_fetch", "document_understanding"].includes(j.job_type)
      && j.lease_owner?.startsWith(ownerPrefix) && Date.parse(j.lease_expires_at) < zeit
      && ganz(j.attempts) && j.attempts > 0 && ganz(j.max_attempts) && j.attempts < j.max_attempts);
}

function belegterPlanfehler(r, grund) {
  return r?.process === "warteschlange-crawl" && r.location === "hetzner-de"
    && !r.runIdAbgeleitet && REGULAERER_CRAWL.test(r.runId) && r.status === "failed"
    && r.fehlerklasse === "planung-fehlgeschlagen" && r.reason === grund
    && r.fehlgeschlagen === 0 && offeneLaufauftraege(r) === 0;
}

// Bei Berliner Tagesbeginn vor UTC-Mitternacht darf am UTC-Wechsel kein
// bereits gebuchter Folgeslot ohne Startquittung aus dem Nachweis verschwinden.
// Der Slot wird vor den übrigen Buchungen reserviert und bleibt auch beim Abbruch.
async function ersterSlotImVorigenUtcKonto({ request, tagesbeginn, utcBeginn, ersterSlot }) {
  const keys = [];
  for (let ms = tagesbeginn; ms < utcBeginn; ms += 15 * 60000) {
    const takt = quellenslot(ms);
    if (takt) keys.push("quellenarbeit|slot|" + takt.slot);
  }
  const erster = "quellenarbeit|slot|" + ersterSlot;
  if (!keys.includes(erster)) return false;
  const utcTag = new Date(tagesbeginn).toISOString().slice(0, 10);
  const filter = new URLSearchParams({ schluessel: "in.(" + keys.join(",") + ")", fensterart: "eq.tag",
    fenster_start: "eq." + utcTag + "T00:00:00Z", select: "schluessel,verbraucht", limit: String(keys.length + 1) });
  const rows = await request("/rest/v1/helmut_anbieter_fenster?" + filter);
  return Array.isArray(rows) && rows.length === 1 && rows[0]?.schluessel === erster && rows[0].verbraucht === 1;
}

// Eine Störung mitten in der Reservierung hinterlässt einen gebuchten Slot ohne Arbeit (belegt 02.01.2027, 12:30 UTC:
// Die Datenbank startete neu, der Slot war gebucht, die Fensterbuchung kam nicht mehr an). Gebucht wird immer in der
// Reihenfolge Slot, Fenster, Sekunden. Erst nach allen drei Bestätigungen beginnt Arbeit. Hat jedes mit Sekunden gebuchte
// Fenster seine Laufquittung, und gehört jede Quittung zu einem eigenen Slot, dann hat für die übrigen Slots nie ein Lauf
// begonnen. Sie gelten als verloren und bleiben verbraucht. Alles andere hält weiter an: Sekunden ohne Quittung, Quittung
// ohne Slot, offene Betreiberslots und ein Slot, dessen Viertelstunde noch läuft.
function nurVerloreneSlots({ slots, fenster, heute, sekunden, von, zeit }) {
  if (!(heute.length <= fenster && fenster <= slots.length)
      || sekunden !== heute.length * require("./quellen-arbeitsfenster").FENSTER_SEKUNDEN) return false;
  const offen = new Set(slots.map(k => k.schluessel.slice("quellenarbeit|slot|".length)));
  for (const lauf of heute) {
    const admin = /^admin-quellen-(\d{4}-\d{2}-\d{2})-(.+)$/.exec(lauf.runId);
    const eigener = [admin && `admin|${admin[1]}|${admin[2]}`, quellenslot(Date.parse(lauf.startedAt))?.slot];
    if (!eigener.some(slot => slot && offen.delete(slot))) return false;
  }
  return offen.size > 0 && [...offen].every(slot => /^\d{2}:\d{2}$/.test(slot)
    && von + (Number(slot.slice(0, 2)) * 60 + Number(slot.slice(3)) + 15) * 60000 <= zeit);
}

function reparaturzielGueltig(ziel) {
  return ziel && Object.keys(ziel).sort().join(",") === "cursor,fehlerCommit,fixCommit,manifestHash,runId"
    && REGULAERER_CRAWL.test(ziel.runId) && SHA.test(ziel.fehlerCommit) && SHA.test(ziel.fixCommit)
    && ziel.fehlerCommit !== ziel.fixCommit && /^[a-f0-9]{64}$/.test(ziel.manifestHash) && ganz(ziel.cursor);
}

async function pruefeArchivkorrektur({ ziel, laufId }, { env, request, journal, heute, tag, zeit, slots, fenster, ganztags, sekunden }) {
  const takt = quellenslot(zeit), lauf = heute[0];
  if (!ganztags || env.HELMUT_EXEC_LOCATION !== "hetzner-de" || env.VERCEL_REGION || !takt
      || require("./worker-betrieb").quellenmodusAus(env) || !require("./verstehen-vertrag").casAktiv(env)
      || !reparaturzielGueltig(ziel) || env.HELMUT_COMMIT_SHA !== ziel.fixCommit
      || !belegterPlanfehler(lauf, "planung-archivursprung-abweichend")
      || lauf.runId !== ziel.runId || lauf.commit !== ziel.fehlerCommit
      || lauf.planreparaturHash !== archivfehlerBindung({ tag, manifestHash: ziel.manifestHash, cursor: ziel.cursor })
      || typeof laufId !== "string" || !laufId.startsWith("admin-quellen-" + tag + "-")
      || heute.some(r => r.runId === laufId || !["success", "partial", "failed", "timeout"].includes(r.status)
        || !Number.isFinite(Date.parse(r.finishedAt)) || Date.parse(r.finishedAt) < Date.parse(r.startedAt) || Date.parse(r.finishedAt) > zeit)
      || sekunden !== fenster * require("./quellen-arbeitsfenster").FENSTER_SEKUNDEN
      || fenster >= MAX_FENSTER || slots.some(r => r.schluessel === "quellenarbeit|slot|" + takt.slot)) return false;

  const plan = await journal.lesen(tag);
  const auftrag = plan?.auftraege?.[plan.cursor];
  if (plan?.zustand !== "offen" || plan.tag !== tag || plan.cursor !== ziel.cursor || plan.manifestHash !== ziel.manifestHash
      || auftrag?.jobType !== "source_fetch" || auftrag.payload?.art !== "person-archiv") return false;
  const [urspruenge, belegt] = await Promise.all([
    leseArchivUrspruenge(plan, journal),
    request("/rest/v1/helmut_jobs?select=id&status=eq.laeuft&limit=1")
  ]);
  const ursprung = urspruenge.get(auftrag.idempotencyKey);
  return Boolean(Array.isArray(belegt) && belegt.length === 0 && ursprung && gleicherArchivursprung(ursprung, auftrag));
}

async function pruefe({ env = process.env, now = Date.now, deps = {}, ganztags = false, reparatur = null } = {}) {
  if (!require("./quellen-arbeitsfenster-aktiv").aktiv(env)) return entscheidung("automatik-aus");
  try {
    const zeit = now();
    const tagInfo = betriebstag(zeit, ganztags);
    if (!tagInfo) throw Error("automatik-tag-unbestimmt");
    // Journal/Plan und Arbeitsfortschritt folgen dem Berliner Tag. Das
    // Tageskontingent in helmut_anbieter_fenster wird vom vorhandenen DB-RPC
    // mit date_trunc('day', now()) (UTC) gebucht und bleibt deshalb an dessen
    // UTC-Tag gebunden; nur so stimmen Laufzahl und Reservierungsstand überein.
    const tag = tagInfo.tag;
    const quotaTag = new Date(zeit).toISOString().slice(0, 10);
    const von = Date.parse(quotaTag + "T00:00:00Z");
    const storage = require("./storage"), request = deps.request || storage.supabaseRequest;
    const journal = deps.journal || require("./quellen-planungsrest").erzeugePlanungsrest({
      request, storeId: env.HELMUT_SUPABASE_STORE_ID || "main"
    });
    const leseLaeufe = deps.leseLaeufe || storage.listProcessRunsRelational;
    const kontenFilter = ["schluessel.eq.quellenarbeit|fenster", "schluessel.like.quellenarbeit|slot|*"];
    if (reparatur) kontenFilter.push("schluessel.eq." + SEKUNDEN_KONTO);
    const kontenLimit = MAX_FENSTER + kontenFilter.length - 1;
    const [crawl, pipeline, konten] = await Promise.all([
      leseLaeufe({ process: "warteschlange-crawl", limit: MAX_FENSTER + 1 }),
      leseLaeufe({ process: "warteschlange-pipeline", limit: MAX_FENSTER + 1 }),
      request("/rest/v1/helmut_anbieter_fenster?or=" + encodeURIComponent("(" + kontenFilter.join(",") + ")")
        + `&fensterart=eq.tag&fenster_start=eq.${encodeURIComponent(quotaTag + "T00:00:00Z")}&select=schluessel,verbraucht&limit=${kontenLimit + 1}`)
    ]);
    if (!Array.isArray(crawl) || !Array.isArray(pipeline) || !Array.isArray(konten) || konten.length > kontenLimit
        || konten.some(k => !ganz(k?.verbraucht) || typeof k.schluessel !== "string"
          || (k.schluessel !== SEKUNDEN_KONTO && k.verbraucht > MAX_FENSTER))
        || new Set(konten.map(k => k.schluessel)).size !== konten.length) throw Error("automatik-leseantwort");
    const fenster = konten.find(k => k.schluessel === "quellenarbeit|fenster")?.verbraucht || 0;
    const slots = konten.filter(k => k.schluessel.startsWith("quellenarbeit|slot|"));
    if (slots.some(k => k.verbraucht !== 1)) return entscheidung("automatik-unbekannt");
    const laeufe = [...crawl, ...pipeline];
    if (laeufe.some(r => !r || typeof r.runId !== "string" || !r.runId
        || !["warteschlange-crawl", "warteschlange-pipeline"].includes(r.process)
        || !Number.isFinite(Date.parse(r.startedAt)))) throw Error("automatik-quittung");
    // Fehlende Startquittung nach erfolgter Reservierung darf nicht wie ein neuer
    // erster Start aussehen. Ebenso wenig eine Teilreservierung oder ein Crash.
    const heute = laeufe.filter(r => Date.parse(r.startedAt) >= von && Date.parse(r.startedAt) <= zeit);
    if (new Set(heute.map(r => r.runId)).size !== heute.length) return entscheidung("automatik-unbekannt");
    if (slots.length !== fenster || heute.length !== fenster) {
      if (reparatur) return entscheidung("automatik-unbekannt");
      const konto = await request("/rest/v1/helmut_anbieter_fenster?schluessel=eq." + encodeURIComponent(SEKUNDEN_KONTO)
        + `&fensterart=eq.tag&fenster_start=eq.${encodeURIComponent(quotaTag + "T00:00:00Z")}&select=schluessel,verbraucht&limit=2`);
      if (!Array.isArray(konto) || konto.length > 1 || konto.some(k => k?.schluessel !== SEKUNDEN_KONTO || !ganz(k.verbraucht))
          || !nurVerloreneSlots({ slots, fenster, heute, sekunden: konto[0]?.verbraucht || 0, von, zeit }))
        return entscheidung("automatik-unbekannt");
    }
    // Für die Tagesfehler-/Planprüfung zählt der Berliner Arbeitstag. So blockiert
    // ein Fehler des Vortags nicht den neuen Berliner Tag und der erste Lauf nach
    // Mitternacht wird nicht am noch offenen Vortags-UTC-Fenster gemessen.
    const tagesLaeufe = laeufe.filter(r => Date.parse(r.startedAt) >= tagInfo.startMs && Date.parse(r.startedAt) <= zeit);
    if (new Set(tagesLaeufe.map(r => r.runId)).size !== tagesLaeufe.length) return entscheidung("automatik-unbekannt");
    tagesLaeufe.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
    const [letzter, vorletzter] = tagesLaeufe;
    // Eine Betreiberfreigabe gilt nur für die exakt noch letzte fehlgeschlagene
    // Quittung. Nach einer neuen Quittung oder Teilbuchung ist sie unverwendbar.
    if (reparatur) {
      const sekunden = konten.find(k => k.schluessel === SEKUNDEN_KONTO)?.verbraucht;
      return entscheidung(await pruefeArchivkorrektur(reparatur, { env, request, journal, heute: tagesLaeufe, tag, zeit, slots, fenster, ganztags, sekunden })
        ? "automatik-restarbeit" : "automatik-startfehler");
    }
    if (letzter && !laufVerwaist(letzter, zeit)) {
      if (!["success", "partial", "failed", "timeout"].includes(letzter.status)
          || !Number.isFinite(Date.parse(letzter.finishedAt))
          || Date.parse(letzter.finishedAt) < Date.parse(letzter.startedAt)
          || Date.parse(letzter.finishedAt) > zeit) return entscheidung("automatik-unbekannt");
      if (letzter.reason === KATALOG_503) {
        const ersterStart = Date.parse(letzter.startedAt);
        const ersterSlot = quellenslot(ersterStart);
        const folgeSlot = quellenslot(zeit);
        // Nur der erste reguläre Fehlstart des Berliner Tages ist berechtigt.
        // Der Folgeversuch verbraucht sein normales Slot-/Tageskontingent.
        if (!ganztags || env.HELMUT_EXEC_LOCATION !== "hetzner-de"
            || !require("./quellen-ausfuehrung").quellenAusfuehrungAusgelagert(env)
            || require("./quellenarchitektur/source-mode").sourceMode(env) !== "on"
            || tagesLaeufe.length !== 1 || !ersterSlot || !folgeSlot || ersterSlot.slot === folgeSlot.slot
            || !belegterPlanfehler(letzter, KATALOG_503) || letzter.zielmenge !== 0
            || letzter.geplant !== 0 || letzter.neuGeplant !== 0) return entscheidung("automatik-startfehler");
        if (ersterStart < von) {
          if (!await ersterSlotImVorigenUtcKonto({ request, tagesbeginn: tagInfo.startMs,
            utcBeginn: von, ersterSlot: ersterSlot.slot })) return entscheidung("automatik-unbekannt");
        } else if (!slots.some(r => r.schluessel === "quellenarbeit|slot|" + ersterSlot.slot)) {
          return entscheidung("automatik-startfehler");
        }
        if (await journal.lesen(tag)) return entscheidung("automatik-unbekannt");
        return entscheidung("automatik-restarbeit");
      }
      // Ein normales Planungszeitlimit ist fortsetzbare Restarbeit. Ein echter
      // Fehler oder unbekannter Abschluss wird nicht automatisch wiederholt.
      const zeitrest = letzter.status === "partial" && letzter.reason === "planung-zeitbudget-fortsetzbar"
        && letzter.fehlerklasse === "planung-zeitbudget";
      // Ein bestätigter Lesefehler erhält einen regulären Folgeversuch.
      // Bei erneutem Fehler derselben Klasse bleibt der Tagesstopp aktiv.
      const transient = ganztags && belegterPlanfehler(letzter, ARCHIVLESEFEHLER)
        && !belegterPlanfehler(vorletzter, ARCHIVLESEFEHLER);
      if ((letzter.status !== "success" || letzter.fehlerklasse || letzter.reason)
          && !zeitrest && !transient && !einzelFehlerFortsetzbar(letzter)
          && !await warteschlangenAusfallFortsetzbar(letzter, { env, request, zeit }))
        return entscheidung("automatik-startfehler");
    }
    const plan = await journal.lesen(tag);
    if (!plan) return entscheidung(letzter ? "automatik-unbekannt" : "automatik-erster-start");
    if (!Array.isArray(plan.auftraege) || !ganz(plan.cursor) || plan.cursor > plan.auftraege.length
        || plan.zustand !== (plan.cursor < plan.auftraege.length ? "offen" : "fertig")) throw Error("automatik-planstand");
    if (plan.zustand === "offen") return entscheidung("automatik-restarbeit");
    const gestern = tagInfo.gestern;
    const reste = await journal.offene({ bisTag: gestern, limit: 1 });
    if (!Array.isArray(reste?.plaene) || typeof reste.weitereVorhanden !== "boolean") throw Error("automatik-altplanstand");
    if (reste.plaene.length || reste.weitereVorhanden) return entscheidung("automatik-restarbeit");
    const zeitIso = new Date(zeit).toISOString();
    const morgen = tagInfo.morgen;
    // last_seen_window ist der monotone Tagesbezug wiedergefundener Versionen.
    // Ein heute beendeter historischer Fehler bleibt historisch, sofern er nicht
    // erneut beobachtet wurde. Schmale, begrenzte Jobleser statt Payloads.
    // Fensterschlüssel sind UTC-basiert (YYYY-MM-DDTHHZ). Ein früh am Berliner Tag
    // erzeugter Plan trägt für sein frisches Abrufffenster noch das UTC-Datum des
    // Vortags; diese exakt im Plan gebundenen Fenster müssen weiter als aktuell
    // zählen, ohne fremde Altfenster desselben UTC-Tags zu öffnen.
    const planFenster = [...new Set((plan.auftraege || []).filter(j => j?.payload?.art !== "person-archiv")
      .map(j => j?.freshnessWindow)
      .filter(w => typeof w === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}Z$/.test(w)))].sort();
    const ausserhalb = ganztags ? planFenster.filter(w => w.slice(0, 10) < tag || w.slice(0, 10) >= morgen) : [];
    const planFensterFilter = ausserhalb.length
      ? `,last_seen_window.in.(${ausserhalb.join(",")}),and(last_seen_window.is.null,freshness_window.in.(${ausserhalb.join(",")}))`
      : "";
    const aktuell = `or(and(last_seen_window.gte.${tag},last_seen_window.lt.${morgen}),and(last_seen_window.is.null,freshness_window.gte.${tag},freshness_window.lt.${morgen})${planFensterFilter})`;
    const worker = require("./worker-betrieb");
    const typen = worker.quellenmodusAus(env) ? worker.ALLE_TYPEN.filter(t => !worker.TYPEN_MIT_ABRUF.includes(t)) : worker.ALLE_TYPEN;
    const quellenTypen = typen.filter(t => t === "source_fetch" || t === "document_understanding");
    const arbeitsmenge = `or(${aktuell},job_type.in.(${quellenTypen.join(",")}))`;
    // Bewusst geschlossene Auftraege (Relevanzfenster, Warteschlangen-Obergrenze) sind
    // keine Fehler. Sie bleiben als `fehlgeschlagen` MIT sprechendem `last_error`
    // gespeichert — werden hier aber nicht als Sperre gelesen. Strukturelle Fehler,
    // unklare Lauf-/Quellenausgaenge und NULL-Texte blockieren.
    //
    // ARTIKELBEZOGENE, BEGRENZBARE FEHLSCHLAEGE DURCH DEN RESTTAG NICHT SPERREN
    // (Betriebsstabilisierung 05.12.2026). Belegt am Lauf `cron-crawl-20261205071500-x1o63`:
    // 17 `document_understanding`-Fehlschlaege (11 Eingangsfehler, 5 Metadatenabweichung,
    // 1 skipped-failed) sperrten als EINZELARTIKEL-Fehler den gesamten restlichen Tag, obwohl
    // die Laufbilanz vollstaendig und die Fehlerklasse bereits fortsetzbar war. Genau das
    // erzwang manuelle Reparatur. Diese Klassen sind per-Artikel, durch die vorhandene
    // Wiedervorlage/`erneut`-Mechanik behandelbar und durch `quellen-versorgungsstand`
    // ehrlich als Luecke sichtbar — sie duerfen die weiteren Slots nicht anhalten.
    //
    // Sie werden hier aus dem Tages-Stopp genommen. Die zwei belegten, modellfreien Klassen
    // (`artikel-eingangsfehler:*`, `quellenstand-metadatenabweichung`) werden seit 05.12.2026
    // im produktiven Hetzner-Quellenfenster durch die `wiedervorlage_belegt` gefiltert und
    // begrenzt wieder aufgenommen (keine Modellkosten, kein pauschaler Reset). Andere Klassen
    // — insbesondere `artikel-pruefung-fehlgeschlagen` (Modellkosten) — werden NICHT automatisch
    // wiederholt. Unbekannte/strukturelle Fehler (`payload-ungueltig`, DB-/Lease-/Quellenbefunde)
    // und NULL-Texte blockieren weiter fail-closed.
    //
    // DIE ZENTRALE ABSCHLUSSKLASSIFIKATION (`quellen-abschluss.js`) BLEIBT UNVERAENDERT.
    // Sie stuft diese Texte weiterhin als `fehler` ein; nur das TAGES-STOPP-Gate der
    // Automatik behandelt artikelbezogene Fehlschlaege anders als einen Betriebsausfall.
    const ARTIKELBEZOGENE_FEHLKLASSEN = [
      // Ein Eingangsfehler entstand beim Einreihen, als der kanonische Stand noch fehlte;
      // `loeseEingangsfehlerAuf`/`handleDocumentUnderstanding` loesen ihn ohne Modellaufruf.
      "artikel-eingangsfehler*",
      // Belegte neuere Fassung derselben Quelle/Adresse wird im Lesepfad gebunden.
      "quellenstand-metadatenabweichung*",
      // Terminaler Modellfehlschlag EINES Artikels — isoliert, nicht automatisch wiederholt.
      "artikel-pruefung-fehlgeschlagen*",
      // Alter, durch #1836 behobener Hostwechsel-Fall (24.12.2026, 18:16 Uhr): bleibt
      // als Altlast sichtbar, darf aber die weiteren Quellenfenster nicht anhalten.
      "quellenkontext-hostwechsel*"
    ];
    // Die Bedingung MUSS verschachtelt sein: `last_error IS NULL OR (NOT ILIKE A AND
    // NOT ILIKE B AND NOT ILIKE C)`. Eine flache ODER-Liste von `not.ilike` waere fast
    // immer wahr (ein Treffer auf A erfuellt bereits `not.ilike B`) und damit wirkungslos.
    const keinNurTitel = ["titel-only", "titel-only:*", "zurueckgestellt: titel-only", "zurueckgestellt: titel-only:*"]
      .map(muster => "last_error.not.ilike." + muster).join(",");
    // Die CAS-Sperre bleibt am Einzelartikel und in der Versorgungsabdeckung
    // sichtbar. Sie sperrt nicht die Arbeit an anderen Quellen und Aufträgen.
    const keinArtikelAbschluss = `or(job_type.neq.document_understanding,and(${keinNurTitel},last_error.not.ilike.modellausgang-unbekannt:*))`;
    const keinGewollterAbschluss = "or=" + encodeURIComponent("(last_error.is.null,and("
      // Exakt der eine kanonische Text, den `relevanz-aufraeumen` schreibt. Ein breiteres
      // Muster wuerde auch echte `nicht-aufgenommen: <andere Ursache>`-Fehler ausblenden.
      // `artikel-abseits` ist laut zentraler Abschlussklassifikation
      // (quellen-abschluss.js, Klasse `abseits`) ein belegter Abschluss mit
      // Qualitaetssignal und "blockiert den Betrieb nicht". Die Automatik kannte die
      // Klasse nicht und hielt nach jedem solchen Abschluss an (belegt 03.12.2026:
      // 17 solcher Auftraege blockierten die Slots 18:15, 19:00 und 20:00 UTC).
      + ["nicht-mehr-relevant*", "nicht-aufgenommen: warteschlangen-obergrenze", "artikel-abseits*",
        ...ARTIKELBEZOGENE_FEHLKLASSEN].map(p => "last_error.not.ilike." + p).join(",")
      + "," + keinArtikelAbschluss + "))");
    // Die geplante Nachschau bleibt claimbar. Nur eine künftige Nachschau
    // zaehlt in der Betriebsentscheidung nicht als offene Arbeit.
    const offeneArbeit = `(status.eq.laeuft,due_at.lte.${zeitIso},job_type.neq.document_understanding,last_error.is.null,and(${keinNurTitel}))`;
    const [offen, faellig, gescheitert] = await Promise.all([
      request("/rest/v1/helmut_jobs?select=id&status=in.(wartend,laeuft)&limit=1&and=" + encodeURIComponent(`(${arbeitsmenge})`)
        + "&or=" + encodeURIComponent(offeneArbeit)),
      request("/rest/v1/helmut_jobs?select=id,attempts,max_attempts,job_type,tenant_id,idempotency_key&limit=101&job_type=in.(" + typen.join(",") + ")&and=" + encodeURIComponent(
        `(${arbeitsmenge},or(and(status.eq.wartend,due_at.lte.${zeitIso}),and(status.eq.laeuft,lease_expires_at.lt.${zeitIso},due_at.lte.${zeitIso})))`)),
      request("/rest/v1/helmut_jobs?select=id,job_type,tenant_id,last_error,attempts,max_attempts,first_claimed_at,finished_at&status=eq.fehlgeschlagen&limit=20&and=" + encodeURIComponent(
        `(${aktuell},or(job_type.not.in.(mandate_projection,briefing_materialization),idempotency_key.not.like.*|profil|*))`)
        + "&" + keinGewollterAbschluss)
    ]);
    const hatOffene = eineZeile(offen);
    if (!Array.isArray(gescheitert) || gescheitert.length > 20
        || gescheitert.some(r => typeof r?.id !== "string" || !r.id)) throw Error("automatik-fehlerantwort");
    if (!Array.isArray(faellig) || faellig.length > 101 || faellig.some(r => !r?.id || !ganz(r.attempts)
        || !Number.isSafeInteger(r.max_attempts) || r.max_attempts <= 0)) throw Error("automatik-claimantwort");
    const bereit = faellig.filter(r => r.attempts < r.max_attempts);
    const hatFaellige = bereit.length > 0;
    if (!hatFaellige && faellig.length === 101) throw Error("automatik-claimmenge-unbekannt");
    if (hatFaellige && !hatOffene) throw Error("automatik-widerspruch");
    if (ganztags && zeit >= require("./quellen-tagesbetrieb").zeiten(zeit)?.frist) {
      const { findeFehlendeNachlaeufe, istNachlaufjob } = require("./quellen-profilnachlauf");
      if (bereit.every(istNachlaufjob)) {
        if (gescheitert.length === 20) return entscheidung("automatik-startfehler");
        for (const job of gescheitert) {
          if (!await belegterVerbindungsabbruch(job, request, zeit)) return entscheidung("automatik-startfehler");
        }
        const fehlende = await findeFehlendeNachlaeufe(plan, { deps, now, deadlineMs: now() + 8000 });
        const mandate = [...new Set([...bereit.map(r => r.tenant_id), ...fehlende])];
        if (mandate.length) return { ...entscheidung("automatik-profilnachlauf"), mandate, auftraege: bereit };
      }
    }
    return entscheidung(hatFaellige ? "automatik-restarbeit" : gescheitert.length ? "automatik-startfehler"
      : hatOffene ? "automatik-wartet" : "automatik-erledigt");
  } catch (_) { return entscheidung("automatik-unbekannt"); }
}

module.exports = { pruefe, entscheidung, reparaturzielGueltig };
