"use strict";

// Die getrennte Ablage ist die vorhandene terminale Jobzeile. Rohartikel,
// Fundstellen und Analysebelege bleiben erhalten. Nur wartende Artikel zählen
// als Arbeit. Der Idempotenzschlüssel bleibt bei jeder Zustandsänderung gleich.
const { isDeepStrictEqual } = require("node:util");
const E = require("./quellen-auszug");
const R = require("./artikel-tagesrelevanz");
const Typ = require("./quellen-inhaltstyp");
const Abschluss = require("./quellen-abschluss");
const { bindung } = require("./artikel-verarbeitungszustand");
const { standHash } = require("./roh-quellenstaende");
const { hash } = require("./quellen-lektuerebeleg");
const TYP = "document_understanding";
const PFAD = "/rest/v1/helmut_jobs";
const FELDER = "id,job_type,tenant_id,idempotency_key,status,payload,priority,attempts,max_attempts,last_error,finished_at,created_at,updated_at,lease_owner,lease_expires_at,due_at,quellen_prioritaet_tag,freshness_window,last_seen_window";
const STANDARD_NUTZDATEN = new Set(["dokumentIds", "quellenstaende", "artikelWartebeleg", "morgenplanTag"]);
const standardAuftrag = payload => Boolean(payload) && Object.keys(payload).every(k => STANDARD_NUTZDATEN.has(k));
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const FENSTER = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3])Z$/;
const TITEL = "titel-only: artikeltext-fehlt";
const ABGELAUFEN = "nicht-mehr-relevant: artikel-warteschlange";
const ARTIKELGRUENDE = ["herausgeber-nicht-freigegeben", "pdf-ohne-freigabe", "pdf-leser-inaktiv",
  "inhalt-video", "inhalt-audio", "inhalt-podcast", "inhalt-bild", "inhalt-bildergalerie", "inhalt-werbung",
  "inhalt-transkript", "dateiformat-nicht-unterstuetzt"];
const EINGANGSGRUENDE = [TITEL, Abschluss.PRESSE_HINWEIS, ...ARTIKELGRUENDE.map(g => Abschluss.nachschauAbschluss(Abschluss.grundFuerInhaltsbefund(g)))].filter(Boolean);
const LEGACY = [TITEL, ...ARTIKELGRUENDE.flatMap(g => ["artikelkontext-offen: " + g, Abschluss.grundFuerInhaltsbefund(g)])]
  .filter(Boolean).map(g => "zurueckgestellt: " + g);

function aktiv(env) {
  return env.HELMUT_SOURCE_MODE === "on" && E.inhaltsauftragAusEnv(env) !== null;
}

function relevanz(dokument, prioritaet, jetztMs, env) {
  const t = R.pruefe(dokument, { jetztMs, env, tage: R.fensterTageFuerDokument(dokument, prioritaet) });
  // Ein teilweise im Fenster liegender Publikationstag und ein zukünftiger
  // Zeitwert sind kein Beleg eines abgelaufenen Auftrags.
  const datum = Date.parse(dokument.published_at || dokument.publishedAt
    || (t.grund === "amtlich-ersterfassung-fenster" ? dokument.created_at || dokument.retrieved_at : ""));
  const tage = R.fensterTageFuerDokument(dokument, prioritaet);
  const punktgenau = ["publikationszeit-fenster", "amtlich-ersterfassung-fenster"].includes(t.grund);
  const sichereTage = R.istAmtlicheFeedQuelle(dokument) ? tage : Math.max(tage, R.TAGE_AMTLICH);
  return { ...t, abgelaufen: !t.geeignet && punktgenau && Number.isFinite(datum)
    && datum + sichereTage * 86400000 < jetztMs };
}

function begruendung(dokument, env, presse) {
  if (!E.brauchtInhalt(dokument)) return null;
  if (dokument.link_type !== "direct") return TITEL;
  // Auch ein http-Link endet hier. Ohne Grund wartete er auf einen Abruf, den es nie geben darf.
  if (presse && require("./gdelt-hinweise").nichtLesbar(dokument, env)) return Abschluss.PRESSE_HINWEIS;
  const typ = Typ.zielOhneTextleser(dokument.url, env);
  if (typ) return Abschluss.nachschauAbschluss(Abschluss.grundFuerInhaltsbefund(typ));
  const ziel = new URL(dokument.url);
  const { hosts } = E.inhaltsauftragAusEnv(env);
  // Den spezialisierten freigegebenen PDF-Weg und sichere Bestandsbelege
  // respektieren. Ein unbekanntes oder fehlerhaftes Ziel bleibt ein Befund
  // für den vorhandenen Verarbeiter.
  if (ziel.protocol !== "https:" || !hosts.length || /\.pdf$/i.test(ziel.pathname)) return null;
  return hosts.includes(ziel.hostname) ? null : "artikel-abseits: herausgeber-nicht-freigegeben";
}

async function urteil(dokument, prioritaet, env, jetztMs, leseBestand, presse = false) {
  const zeit = relevanz(dokument, prioritaet, jetztMs, env);
  if (zeit.abgelaufen) return { grund: ABGELAUFEN, relevant: false };
  const grund = begruendung(dokument, env, presse);
  if (grund === Abschluss.PRESSE_HINWEIS) return { grund, relevant: zeit.geeignet };
  if (!grund || dokument.link_type !== "direct") return { grund, relevant: zeit.geeignet,
    original: !E.brauchtInhalt(dokument) };
  const bestand = await leseBestand(dokument);
  if (bestand?.ok) return { grund: null, relevant: zeit.geeignet, original: true };
  // Fehler oder Widersprüche des Lesepfads sind kein Abwesenheitsbeleg.
  if (!bestand || bestand.reason !== "beleg-fehlt") {
    // Der native Leser meldet für ein strukturell gesperrtes Ziel seinen
    // bekannten Typ. Auch dadurch wird keine neue Nutzungsfreigabe erteilt.
    const befund = bestand?.reason === "quelle-nicht-gebunden"
      ? Typ.zielOhneTextleser(dokument.url, env) : bestand?.reason;
    if (!ARTIKELGRUENDE.includes(befund) || Abschluss.nachschauAbschluss(Abschluss.grundFuerInhaltsbefund(befund)) !== grund)
      return { grund: null, relevant: false };
  }
  return { grund, relevant: zeit.geeignet };
}

function endpoint(filter, felder = FELDER) {
  return PFAD + "?" + new URLSearchParams({ ...filter, select: felder });
}

function standard({ request, leseDokument, leseBestand } = {}, deadlineMs = Date.now() + 7000) {
  const storage = require("./storage");
  const rest = (url, opts = {}) => {
    const uebrig = deadlineMs - Date.now();
    if (uebrig <= 0) throw Error("artikelwarteschlange-zeitbudget");
    return (request || storage.supabaseRequest)(url, { ...opts, timeoutMs: Math.min(uebrig, opts.timeoutMs || 2000) });
  };
  return { request: rest,
    leseDokument: leseDokument || (b => storage.ladeRohdokumentStaende([b.id], { [b.id]: b.version }, {
      request: rest, ladeAktuell: (ids, opts) => storage.getRawDocumentsByIds(ids, { ...opts, request: rest })
    })),
    leseBestand: leseBestand || (async d => {
      const B = require("./artikelkontext-belegspeicher"), opts = { versuch: true };
      const deps = { speicher: storage.artikelkontextSpeicher({ request: rest }) };
      const alt = await B.leseArtikelkontextStand(d, opts, deps);
      if (alt.ok) return alt;
      const aktuell = await B.leseArtikelkontextStand(d, { ...opts, kontext: "einstieg" }, deps);
      return aktuell.ok || alt.reason === "beleg-fehlt" ? aktuell : alt;
    }) };
}

const typFilter = { job_type: `eq.${TYP}`, tenant_id: "is.null" };
const lesefehler = { verfuegbar: false, grund: "artikel-warteschlange-nicht-bestaetigt" };
const rueckgabe = (row, neu = false) => ({ verfuegbar: true, id: row.id, neu });

async function lies(key, io, felder = FELDER) {
  const rows = await io.request(endpoint({ ...typFilter, idempotency_key: "eq." + key, limit: 2 }, felder), { timeoutMs: 2000 });
  if (!Array.isArray(rows) || rows.length > 1 || (rows.length === 1 && !UUID.test(rows[0]?.id || "")))
    throw Error("artikelstatus-leseantwort");
  return rows[0] || null;
}

// Bei einem bestätigten frühen Plan gehört die Artikelbeobachtung auch nach
// UTC-Mitternacht noch zu dessen Abruffenster. Der Enqueue-RPC aktualisiert
// die Priorität in diesem Sonderfall nicht. Dieselbe Auftragszeile gezielt
// aktualisieren, solange keine jüngere Beobachtung vorliegt.
async function bestaetigePlanprioritaet(auftrag, ergebnis, { planfensterTag, morgenplanTag } = {}, deps) {
  if (!planfensterTag || ergebnis?.verfuegbar !== true || !UUID.test(ergebnis.id || "")) return ergebnis;
  const fenster = auftrag.freshnessWindow;
  if (auftrag.jobType !== TYP || auftrag.tenantId !== null || !bindung(auftrag.payload)
    || auftrag.payload?.artikelFehler || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3])Z$/.test(fenster)
    || fenster.slice(0, 10) !== planfensterTag || !Number.isInteger(auftrag.priority)
    || require("./briefing-frische").berlinTagVerschieben(morgenplanTag, -1) !== planfensterTag) return lesefehler;
  const io = standard(deps);
  const felder = FELDER;
  const wertFilter = wert => wert == null ? "is.null" : "eq." + wert;
  try {
    // Nach einer konkurrierenden Änderung oder unklaren Antwort entscheidet
    // der erneut gelesene Zustand. Keine Fälligkeit, Versuche oder Lease ändern.
    for (let versuch = 0; versuch < 2; versuch++) {
      const row = await lies(auftrag.idempotencyKey, io, felder);
      if (row?.id !== ergebnis.id || !gleicheBindung(row, auftrag) || row.payload?.artikelFehler) return lesefehler;
      // Ein Handler mit Lease erwartet seinen unveränderten Payload für die
      // Fortsetzung. Laufende und abgeschlossene Arbeit benötigt keinen Claim.
      if (row.status !== "wartend") return ergebnis;
      if (row.payload.morgenplanTag > morgenplanTag) return ergebnis;
      const beobachtung = row.last_seen_window ?? row.freshness_window;
      const beobachtungstag = beobachtung?.slice(0, 10);
      if (beobachtungstag > planfensterTag) return ergebnis;
      if (beobachtungstag !== planfensterTag) return lesefehler;
      const bisherigerTag = row.quellen_prioritaet_tag ?? row.freshness_window?.slice(0, 10);
      const priority = bisherigerTag === planfensterTag ? Math.min(row.priority, auftrag.priority) : auftrag.priority;
      if (row.payload.morgenplanTag === morgenplanTag
        && row.quellen_prioritaet_tag === planfensterTag && row.priority === priority) return ergebnis;
      try {
        const filter = { ...typFilter, id: "eq." + row.id, status: "eq." + row.status,
          updated_at: "eq." + row.updated_at, payload: "eq." + JSON.stringify(row.payload),
          freshness_window: wertFilter(row.freshness_window), last_seen_window: wertFilter(row.last_seen_window),
          quellen_prioritaet_tag: wertFilter(row.quellen_prioritaet_tag), priority: "eq." + row.priority };
        const rows = await io.request(endpoint(filter, "id,priority,quellen_prioritaet_tag,payload"), { method: "PATCH",
          headers: { Prefer: "return=representation" }, timeoutMs: 2000,
          body: JSON.stringify({ priority, quellen_prioritaet_tag: planfensterTag,
            payload: { ...row.payload, morgenplanTag } }) });
        if (rows?.length === 1 && rows[0].id === row.id && rows[0].priority === priority
          && rows[0].quellen_prioritaet_tag === planfensterTag && rows[0].payload?.morgenplanTag === morgenplanTag) return ergebnis;
      } catch { /* Readback im nächsten Versuch. */ }
    }
  } catch { /* Unbestätigte Priorisierung bleibt sichtbar. */ }
  return lesefehler;
}

async function aendere(row, neu, io) {
  // Status + Vorwert + Leaselosigkeit sind das atomare Schreibprädikat. Der
  // Datenbanktrigger aktualisiert updated_at, frühere Versuche bleiben erhalten.
  if (row.lease_owner !== null || row.lease_expires_at !== null) return false;
  const wertFilter = wert => wert == null ? "is.null" : "eq." + wert;
  const filter = { ...typFilter, id: "eq." + row.id, status: "eq." + row.status,
    updated_at: "eq." + row.updated_at, attempts: "eq." + row.attempts,
    finished_at: row.finished_at == null ? "is.null" : "eq." + row.finished_at,
    last_error: row.last_error == null ? "is.null" : "eq." + row.last_error,
    payload: "eq." + JSON.stringify(row.payload),
    due_at: wertFilter(row.due_at), priority: wertFilter(row.priority),
    quellen_prioritaet_tag: wertFilter(row.quellen_prioritaet_tag),
    lease_owner: "is.null", lease_expires_at: "is.null" };
  const ziel = feld => Object.hasOwn(neu, feld) ? neu[feld] : row[feld];
  const zeitGleich = (wert, soll) => wert == null || soll == null ? wert == null && soll == null
    : Date.parse(wert) === Date.parse(soll);
  const passend = value => value?.id === row.id && value.status === ziel("status")
    && (value.last_error ?? null) === (ziel("last_error") ?? null)
    && zeitGleich(value.finished_at, ziel("finished_at"))
    && zeitGleich(value.due_at, ziel("due_at"))
    && (value.priority == null ? null : Number(value.priority))
      === (ziel("priority") == null ? null : Number(ziel("priority")))
    && (value.quellen_prioritaet_tag ?? null) === (ziel("quellen_prioritaet_tag") ?? null)
    && isDeepStrictEqual(value.payload, neu.payload ?? row.payload);
  try {
    const rows = await io.request(endpoint(filter), { method: "PATCH", body: JSON.stringify(neu),
      headers: { Prefer: "return=representation" }, timeoutMs: 2000 });
    return Array.isArray(rows) && rows.length === 1 && passend(rows[0]);
  } catch {
    return passend(await lies(row.idempotency_key, io));
  }
}

function regelstand(env) {
  const pdf = require("./dip-volltext");
  return hash({ hosts: E.inhaltsauftragAusEnv(env).hosts.slice().sort(),
    pdf: pdf.aktiv(env), pdfFreigaben: pdf.freigabemuster() });
}

function geparkt(grund, zeit, payload, vorher, env) {
  const alt = payload.artikelWartebeleg;
  return { status: "fehlgeschlagen", last_error: grund, finished_at: zeit,
    payload: { ...payload, artikelWartebeleg: { version: 1, grund, vorher, geprueftAm: zeit,
      regelstand: regelstand(env), ...(alt ? { zuerstGeparktAm: alt.zuerstGeparktAm || alt.geprueftAm } : {}) } } };
}

function gleicheBindung(row, auftrag) {
  return row?.job_type === TYP && row.tenant_id === null && row.idempotency_key === auftrag.idempotencyKey
    && isDeepStrictEqual(bindung(row.payload), bindung(auftrag.payload));
}

// Die Quellenprioritaet gilt fuer den beobachteten Tag. Aktivierung und
// Entparkung duerfen deshalb keinen heutigen Tag auf ein altes Fenster
// schreiben: der Pflichtanalyse-Handler vergleicht quellen_prioritaet_tag
// mit dem effektiven Beobachtungsfenster (last_seen_window ?? freshness_window).
function beobachtungstag(row) {
  const fenster = row?.last_seen_window ?? row?.freshness_window;
  return typeof fenster === "string" && FENSTER.test(fenster) ? fenster.slice(0, 10) : null;
}

function neueFreigabe(beleg, dokument, env) {
  if (beleg.regelstand === regelstand(env) || dokument.link_type !== "direct") return false;
  const ziel = new URL(dokument.url);
  if (ziel.protocol !== "https:" || Typ.zielOhneTextleser(dokument.url, env)) return false;
  if (["artikel-abseits: herausgeber-nicht-freigegeben", Abschluss.PRESSE_HINWEIS].includes(beleg.grund))
    return E.inhaltsauftragAusEnv(env).hosts.includes(ziel.hostname);
  if (["artikel-abseits: pdf-ohne-freigabe", "artikel-abseits: pdf-leser-inaktiv"].includes(beleg.grund)) {
    const pdf = require("./dip-volltext");
    return pdf.istErlaubt(dokument.url) && pdf.aktiv(env);
  }
  return false;
}

async function aktiviere(row, bewertung, dokument, prioritaet, env, zeit, io, direkteQuelle = false) {
  const beleg = row?.payload?.artikelWartebeleg;
  if (!bewertung.relevant || bewertung.grund || row?.status !== "fehlgeschlagen" || !standardAuftrag(row.payload)
    || beleg?.version !== 1
    || beleg.grund !== row.last_error || !EINGANGSGRUENDE.includes(beleg.grund) || row.attempts >= row.max_attempts
    || (!bewertung.original && !(direkteQuelle && beleg.grund === Abschluss.PRESSE_HINWEIS)
      && !neueFreigabe(beleg, dokument, env))) return null;
  const payload = { ...row.payload, artikelWartebeleg: { ...beleg, aktiviertAm: zeit } };
  return aendere(row, { status: "wartend", last_error: null, finished_at: null,
    due_at: zeit, priority: prioritaet,
    quellen_prioritaet_tag: beobachtungstag(row) || zeit.slice(0, 10), payload }, io);
}

async function dokumentFuer(payload, io, { bekannt, altbestand = false } = {}) {
  const b = bindung(payload);
  if (!b) return null;
  let docs;
  try {
    docs = bekannt ? [bekannt] : await io.leseDokument(b);
  } catch (error) {
    // Nur die unveränderliche Altversion beurteilen. Die aktuelle Fassung
    // und die fachlich belegte Dublettenauflösung bleiben unabhängig.
    const archiv = altbestand && require("./storage").leseRohdokumentKonfliktBeleg(error);
    if (!archiv || archiv.id !== b.id || archiv.stand !== b.version
      || archiv.aussDublette || archiv.amtlicheNeufassungNachSuchfund) throw error;
    docs = [archiv.dokument];
  }
  if (!Array.isArray(docs) || docs.length !== 1 || docs[0]?.id !== b.id || standHash(docs[0]) !== b.version)
    throw Error("artikelversion-nicht-bestaetigt");
  return docs[0];
}

// `presseHinweis`: true = Fund der GDELT-Suche, false = andere Quelle, sonst unbekannt. `quelleId`: die liefernde Quelle.
async function einreihen(auftrag, normalEinreihen, { env = process.env, jetztMs = Date.now(), dokument, presseHinweis, quelleId } = {}, deps) {
  if (auftrag.jobType !== TYP || auftrag.tenantId !== null || auftrag.payload?.artikelFehler
    || !standardAuftrag(auftrag.payload) || !bindung(auftrag.payload) || !aktiv(env)) return normalEinreihen(auftrag);
  const b = bindung(auftrag.payload);
  if (require("./scalable-pipeline").einzelArtikelAuftrag({ id: b.id, stand: b.version }).idempotencyKey !== auftrag.idempotencyKey)
    return normalEinreihen(auftrag);
  const io = standard(deps);
  let d, bewertung;
  try {
    d = await dokumentFuer(auftrag.payload, io, { bekannt: dokument });
    bewertung = await urteil(d, auftrag.priority, env, jetztMs, io.leseBestand, presseHinweis === true);
  } catch { return normalEinreihen(auftrag); }
  try {
    const { grund, relevant } = bewertung;
    const zeit = new Date(jetztMs).toISOString();
    const key = auftrag.idempotencyKey;
    if (grund) {
      const rows = await io.request(PFAD + "?on_conflict=idempotency_key&select=" + FELDER,
        { method: "POST", timeoutMs: 2000, headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
          body: JSON.stringify({ job_type: TYP, idempotency_key: key, tenant_id: null,
            freshness_window: auftrag.freshnessWindow || zeit.slice(0, 10) + "T00Z", priority: auftrag.priority,
            ...(auftrag.dueAt ? { due_at: auftrag.dueAt, first_due_at: auftrag.dueAt } : {}),
            max_attempts: auftrag.maxAttempts, ...geparkt(grund, zeit, auftrag.payload, null, env) }) });
      if (!Array.isArray(rows) || rows.length > 1) return lesefehler;
      if (rows.length === 1) return UUID.test(rows[0]?.id || "") && gleicheBindung(rows[0], auftrag)
        && rows[0].status === "fehlgeschlagen" && rows[0].last_error === grund ? rueckgabe(rows[0], true) : lesefehler;
      const vorhanden = await lies(key, io);
      if (!gleicheBindung(vorhanden, auftrag)) return lesefehler;
      if (vorhanden.status === "wartend" && standardAuftrag(vorhanden.payload)
        && ((!vorhanden.last_error && vorhanden.attempts === 0) || LEGACY.includes(vorhanden.last_error))) {
        // Der Auftrag einer anderen Quelle und ein bereits freigegebener Artikel werden nicht zum bloßen Hinweis.
        if (grund === Abschluss.PRESSE_HINWEIS
          && (!quelleId || d.source_id !== quelleId || vorhanden.payload.artikelWartebeleg?.aktiviertAm)) return rueckgabe(vorhanden);
        if (!await aendere(vorhanden, geparkt(grund, zeit, vorhanden.payload, vorhanden.last_error, env), io))
          return lesefehler;
      } else if (presseHinweis === false && vorhanden.status === "fehlgeschlagen" && standardAuftrag(vorhanden.payload)
        && vorhanden.last_error === Abschluss.PRESSE_HINWEIS) {
        // Liefert später eine andere Quelle denselben Artikel, gilt deren Befund und nicht mehr der Pressehinweis.
        if (!await aendere(vorhanden, geparkt(grund, zeit, vorhanden.payload, vorhanden.last_error, env), io))
          return lesefehler;
      }
      return rueckgabe(vorhanden);
    }
    const normal = await normalEinreihen(auftrag);
    if (!relevant || normal?.verfuegbar !== true || normal.neu || !normal.id) return normal;
    const row = await lies(key, io);
    if (!gleicheBindung(row, auftrag)) return lesefehler;
    const geweckt = await aktiviere(row, bewertung, d, auftrag.priority, env, zeit, io, presseHinweis === false);
    if (geweckt === false) return lesefehler;
    return geweckt ? { ...normal, reaktiviert: true } : normal;
  } catch { return lesefehler; }
}

async function beruhigeAltbestand({ env = process.env, jetztMs = Date.now(), deadlineMs = Date.now() + 7000, cursor = null } = {}, deps) {
  if (!aktiv(env)) return { geprueft: 0, geschlossen: 0, uebersprungen: true };
  const io = standard(deps, deadlineMs);
  const result = { geprueft: 0, geschlossen: 0, entparkt: 0, offen: 0, cursor: { wartend: null, freigaben: cursor?.freigaben || null } };
  const nach = (punkt, spalte) => punkt && UUID.test(punkt.id || "") && Number.isFinite(Date.parse(punkt.zeit))
    ? { or: `(${spalte}.gt.${punkt.zeit},and(${spalte}.eq.${punkt.zeit},id.gt.${punkt.id}))` } : {};
  const ab = nach(cursor?.wartend, "created_at");
  const rows = await io.request(endpoint({ ...typFilter, status: "eq.wartend", lease_owner: "is.null",
    lease_expires_at: "is.null", last_error: `in.(${[...new Set(LEGACY)].map(g => '"' + g + '"').join(",")})`,
    ...ab, order: "created_at.asc,id.asc", limit: 40 }), { timeoutMs: 2000 });
  if (!Array.isArray(rows) || rows.length > 40) throw Error("artikel-altbestand-leseantwort");
  // Kleine Gruppen halten Platz für die reguläre Ausführung. Ein einzelner
  // unbestätigter Artikel blockiert andere, unabhängige Zeilen nicht.
  for (let i = 0; i < rows.length && Date.now() < deadlineMs; i += 5) {
    const gruppe = rows.slice(i, i + 5);
    const letzte = gruppe.at(-1);
    result.cursor.wartend = { zeit: letzte.created_at, id: letzte.id };
    await Promise.all(gruppe.map(async row => {
      if (!UUID.test(row?.id || "") || !LEGACY.includes(row.last_error) || !standardAuftrag(row.payload)) return;
      result.geprueft++;
      try {
        const d = await dokumentFuer(row.payload, io, { altbestand: true });
        if (!d) { result.offen++; return; }
        const { grund, relevant } = await urteil(d, row.priority, env, jetztMs, io.leseBestand);
        if (grund && await aendere(row, geparkt(grund, new Date(jetztMs).toISOString(), row.payload, row.last_error, env), io)) {
          result.geschlossen++;
        } else if (!grund && relevant) {
          // Der fruehere Grund ist entfallen (Artikeltext inzwischen nutzbar oder
          // Host freigegeben). Der wartende Auftrag darf nicht bis zu seiner
          // entfernten Nachschau-Faelligkeit liegen bleiben und in jeder
          // Morgenquittung als offene Pflichtanalyse erscheinen.
          const zeit = new Date(jetztMs).toISOString();
          const entparkt = await aendere(row, { status: "wartend", last_error: null, finished_at: null,
            due_at: zeit, priority: row.priority,
            quellen_prioritaet_tag: beobachtungstag(row) || zeit.slice(0, 10), payload: row.payload }, io);
          if (entparkt) result.entparkt++;
          else result.offen++;
        } else result.offen++;
      } catch { result.offen++; }
    }));
  }
  if (Date.now() >= deadlineMs) return result;
  const regel = regelstand(env);
  const zeit = new Date(jetztMs).toISOString();
  const nachFreigabe = await io.request(endpoint({ ...typFilter, status: "eq.fehlgeschlagen",
    lease_owner: "is.null", lease_expires_at: "is.null",
    last_error: 'in.("artikel-abseits: herausgeber-nicht-freigegeben","artikel-abseits: pdf-leser-inaktiv","artikel-abseits: pdf-ohne-freigabe","' + Abschluss.PRESSE_HINWEIS + '")',
    "payload->artikelWartebeleg->>regelstand": "neq." + regel,
    finished_at: "gte." + new Date(jetztMs - R.TAGE_AMTLICH * 86400000).toISOString(),
    ...nach(cursor?.freigaben, "finished_at"), order: "finished_at.asc,id.asc", limit: 12 }), { timeoutMs: 2000 });
  if (!Array.isArray(nachFreigabe) || nachFreigabe.length > 12) throw Error("artikel-freigaben-leseantwort");
  result.reaktiviert = 0;
  result.cursor.freigaben = null;
  for (const row of nachFreigabe) {
    if (Date.now() >= deadlineMs) break;
    result.cursor.freigaben = { zeit: row.finished_at, id: row.id };
    try {
      const b = row.payload?.artikelWartebeleg;
      if (!UUID.test(row.id || "") || !standardAuftrag(row.payload) || b?.version !== 1 || b.grund !== row.last_error) continue;
      const d = await dokumentFuer(row.payload, io);
      if (!d) continue;
      const bewertung = await urteil(d, row.priority, env, jetztMs, io.leseBestand);
      const aktiviert = await aktiviere(row, bewertung, d, row.priority, env, zeit, io);
      if (aktiviert) result.reaktiviert++;
      else if (aktiviert === null && (bewertung.grund || !bewertung.relevant)) {
        const payload = { ...row.payload, artikelWartebeleg: { ...b, regelstand: regel } };
        await aendere(row, { status: row.status, last_error: row.last_error, finished_at: row.finished_at, payload }, io);
      }
    } catch { result.offen++; }
  }
  return result;
}

module.exports = { einreihen, bestaetigePlanprioritaet, beruhigeAltbestand, urteil };
