"use strict";

const F = require("./briefing-frische");
const { isActiveMandate, slugifyTenantId } = require("./tenant-context");

const VERSION = 2;
// 45 Minuten redaktionelle Ruhe, Starttoleranz und ein Reservefenster.
const QUITTUNG_MAX_ALTER_MS = 75 * 60000;
// Fünf Minuten reguläre Slotdauer plus Reserve für die Abschlussquittung.
const LAUF_MAX_DAUER_MS = 7 * 60000;
const BEFUNDE = Object.freeze({
  queueUnbekannt: "warteschlange-unbestimmt",
  queueKritisch: "warteschlange-kritisch",
  lease: "lease-abgelaufen",
  terminal: "auftraege-terminal-offen",
  casUnbekannt: "analyse-status-unbestimmt",
  casOffen: "analyse-ausgang-ungeklaert",
  analyseHaengt: "analyse-haengt-aus-demselben-grund",
  laufUnbekannt: "quellenlauf-unbestimmt",
  laufFehler: "quellenlauf-fehlgeschlagen",
  laufAlt: "quellenlauf-veraltet",
  laufHaengt: "quellenlauf-ohne-abschluss",
  laufTeil: "quellenlauf-abschluss-offen",
  pipelineUnbekannt: "pipelinelauf-unbestimmt",
  pipelineFehler: "pipelinelauf-fehlgeschlagen",
  pipelineHaengt: "pipelinelauf-ohne-abschluss",
  pipelineTeil: "pipelinelauf-abschluss-offen",
  releaseWartet: "release-wartet-auf-klaerung",
  serverUnbekannt: "serverfehlerstatus-unbestimmt",
  serverFehler: "serverfehler-im-letzten-stundenfenster",
  mandatUnbekannt: "aktive-mandate-unbestimmt",
  ausgabeFehlt: "briefing-zur-frist-fehlt",
  ausgabeSpaet: "briefing-erst-nach-frist-belegt",
  ausgabeUnbekannt: "briefing-frist-unbestimmt",
  paketTeilweise: "briefing-paket-unvollstaendig",
  briefingUnbrauchbar: "briefing-fachlich-unbrauchbar",
  briefingOhneMeldung: "briefing-ohne-tagesmeldung",
  lageFehlt: "lage-zur-frist-fehlt",
  lageAlt: "lage-veraltet",
  lageUnbrauchbar: "lage-fachlich-unbrauchbar",
  radarFehlt: "radar-zur-frist-fehlt",
  radarAlt: "radar-veraltet",
  radarTeilweise: "radar-quellenversorgung-unvollstaendig",
  radarUnbrauchbar: "radar-fachlich-unbrauchbar",
  quellenOffen: "pflichtquellen-unvollstaendig",
  informationenOffen: "pflichtinformationen-unvollstaendig",
  artikelOffen: "pflichtartikel-ohne-auswertung",
  quellenUnbekannt: "pflichtquellen-unbestimmt"
});

function meldung(modus, morgen, befunde) {
  return { version: VERSION, modus, morgen, ok: !befunde.size, befunde: [...befunde].sort() };
}

const zaehler = v => (typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v)))
  && Number.isSafeInteger(Number(v)) && Number(v) >= 0;
const lesend = fn => Promise.resolve().then(fn).catch(() => null);

// MEHRERE ARTIKEL HAENGEN AUS DEMSELBEN GRUND (22.12.2026). Ein wartender Auftrag gilt erst nach
// 24 Stunden als ueberfaellig. Der Pruefsummenfehler vom 19.12. blieb deshalb unbemerkt, obwohl
// jeder Bundestagsvorgang abgewiesen wurde. Drei gleiche Faelle nach drei Stunden sind kein Zufall.
// Regulaeres Warten (Budget, Fortsetzung, fehlende Freigabe) und die fachliche Zuordnungsfrage
// eines einzelnen Artikels gehoeren nicht dazu. Ein neuer, unbekannter Grund zaehlt immer.
const HAENGT_NACH_MS = 3 * 3600000;
const HAENGT_AB = 3;
const HAENGT_LIMIT = 1000;
const REGULAER_WARTEND = /^(?:budget-nicht-verfuegbar|artikelkontext-|artikelabschnitt-fortsetzung|verstehen-fortsetzung|artikel-verarbeitung-offen: artikel-bestandszuordnung-konflikt)/;
async function haengendeAnalysen(storage, jetztMs) {
  const praefix = "zurueckgestellt: verstehen-uebersprungen: ";
  const rows = await storage.supabaseRequest("/rest/v1/helmut_jobs?" + new URLSearchParams({ select: "last_error",
    job_type: "eq.document_understanding", status: "eq.wartend",
    first_due_at: "lte." + new Date(jetztMs - HAENGT_NACH_MS).toISOString(),
    last_error: `like.${praefix}*`, limit: String(HAENGT_LIMIT) }), { timeoutMs: 6000 });
  if (!Array.isArray(rows) || rows.some(r => typeof r?.last_error !== "string")) return null;
  const jeGrund = new Map();
  for (const { last_error: text } of rows) {
    const grund = text.slice(praefix.length);
    if (!REGULAER_WARTEND.test(grund)) jeGrund.set(grund, (jeGrund.get(grund) || 0) + 1);
  }
  const haengt = [...jeGrund.values()].some(n => n >= HAENGT_AB);
  // Eine gekappte Lesung ohne Treffer beweist nicht, dass nichts haengt.
  return !haengt && rows.length >= HAENGT_LIMIT ? null : haengt;
}

function laufBefund(lauf, jetztMs, manuell) {
  if (manuell && lauf === null) return null;
  const unbekannt = manuell ? BEFUNDE.pipelineUnbekannt : BEFUNDE.laufUnbekannt;
  const start = Date.parse(lauf?.startedAt);
  if (!Number.isFinite(start) || start > jetztMs) return unbekannt;
  const alter = jetztMs - start;
  // Für den manuellen Rückweg wird nur ein Störungsbefund im aktuellen Beobachtungsfenster erwartet.
  if (alter > QUITTUNG_MAX_ALTER_MS) return manuell ? null : BEFUNDE.laufAlt;
  if (lauf.status === "running") {
    if (lauf.createdAt !== null) return unbekannt;
    return alter > LAUF_MAX_DAUER_MS ? (manuell ? BEFUNDE.pipelineHaengt : BEFUNDE.laufHaengt) : null;
  }
  const ende = Date.parse(lauf.createdAt);
  if (!Number.isFinite(ende) || ende < start || ende > jetztMs) return unbekannt;
  if (["failed", "error"].includes(lauf.status)) return manuell ? BEFUNDE.pipelineFehler : BEFUNDE.laufFehler;
  if (lauf.status === "success" && lauf.abschlussUnauffaellig === true) return null;
  if (lauf.status === "partial" && lauf.planungsrestFortsetzbar === true) return null;
  if (["success", "partial"].includes(lauf.status)) return manuell ? BEFUNDE.pipelineTeil : BEFUNDE.laufTeil;
  return unbekannt;
}

async function technischeBefunde({ storage, leseQueue, leseLauf, leseQuellenleerlauf, leseAltenMarker, jetztMs }) {
  const [queue, cas, lauf, auth, haengt, marker] = await Promise.all([
    lesend(leseQueue), lesend(() => storage.verstehenKennzahlen()), lesend(leseLauf),
    lesend(() => storage.readAuthStore({ strict: true, fields: ["systemErrors"] })),
    lesend(() => haengendeAnalysen(storage, jetztMs)),
    lesend(async () => ({ seit: await leseAltenMarker(jetztMs) }))
  ]);
  const out = new Set();
  const kz = queue?.kennzahlen;
  if (queue?.verfuegbar !== true || queue.motor?.aktiv !== true
      || !["gruen", "warnung", "kritisch"].includes(queue.zustand)
      || ![kz?.abgelaufeneLeases, kz?.endgueltigFehler, queue.blockiert?.anzahl].every(zaehler)
      || (kz?.endgueltigFehlerAktuell != null && !zaehler(kz.endgueltigFehlerAktuell))
      || (queue?.blockiert?.aktuell != null && !zaehler(queue.blockiert.aktuell)))
    out.add(BEFUNDE.queueUnbekannt);
  if (queue?.verfuegbar === true && queue.zustand === "kritisch") out.add(BEFUNDE.queueKritisch);
  if (kz?.abgelaufeneLeases > 0) out.add(BEFUNDE.lease);
  const endgueltigAktuell = kz?.endgueltigFehlerAktuell != null ? kz.endgueltigFehlerAktuell : kz?.endgueltigFehler;
  const blockiertAktuell = queue?.blockiert?.aktuell != null ? queue.blockiert.aktuell : queue?.blockiert?.anzahl;
  if (endgueltigAktuell > 0 || blockiertAktuell > 0) out.add(BEFUNDE.terminal);
  const ausgaenge = cas?.ausgaenge;
  if (cas?.verfuegbar !== true || !Array.isArray(cas.zustaende)
      || !cas.zustaende.every(z => typeof z?.zustand === "string" && zaehler(z.anzahl))
      || (ausgaenge != null && (!ausgaenge || !zaehler(ausgaenge.aktuell) || !zaehler(ausgaenge.gesamt))))
    out.add(BEFUNDE.casUnbekannt);
  else if (ausgaenge != null) {
    if (ausgaenge.aktuell > 0) out.add(BEFUNDE.casOffen);
  } else if (cas.zustaende.some(z => z.zustand === "unbekannt" && z.anzahl > 0)) out.add(BEFUNDE.casOffen);
  if (haengt === null) out.add(BEFUNDE.casUnbekannt);
  else if (haengt) out.add(BEFUNDE.analyseHaengt);
  if (lauf?.ok !== true) out.add(BEFUNDE.laufUnbekannt);
  else {
    const quellenlauf = lauf.laeufe?.["warteschlange-crawl"];
    const quelle = laufBefund(quellenlauf, jetztMs, false);
    const pipeline = laufBefund(lauf.laeufe?.["warteschlange-pipeline"], jetztMs, true);
    const alteErfolgsquittung = quelle === BEFUNDE.laufAlt && queue?.verfuegbar === true && queue.motor?.aktiv === true
      && quellenlauf?.status === "success"
      && quellenlauf.abschlussUnauffaellig === true && Date.parse(quellenlauf.createdAt) >= Date.parse(quellenlauf.startedAt)
      && Date.parse(quellenlauf.createdAt) <= jetztMs;
    if (quelle && !(alteErfolgsquittung && (await lesend(() => leseQuellenleerlauf(jetztMs))) === true)) out.add(quelle);
    if (pipeline) out.add(pipeline);
  }
  // Ohne lesbaren Stand gilt ein gemeldeter Marker nicht als geklärt.
  if (!marker) out.add(BEFUNDE.laufUnbekannt);
  else if (marker.seit) out.add(BEFUNDE.releaseWartet);
  const fehler = auth?.systemErrors;
  if (!Array.isArray(fehler)) out.add(BEFUNDE.serverUnbekannt);
  else if (fehler.some(e => ["server", "api", "bootstrap"].includes(e?.scope)
      && Date.parse(e.createdAt) <= jetztMs && Date.parse(e.createdAt) > jetztMs - 3600000))
    out.add(BEFUNDE.serverFehler);
  return out;
}

function ausgabeBefunde(paket, { tag, frist, jetztMs }) {
  const b = paket?.briefing, lage = b?.lageBriefing, radar = b?.currentRadarState;
  const heute = zeit => Date.parse(zeit) <= jetztMs && F.berlinTagKey(zeit) === tag;
  const out = [];
  if (b?.reason === "tagespaket-fehlt") out.push(BEFUNDE.ausgabeFehlt);
  else {
    const quittung = paket?.frischeKontext?.lauf?.erzeugtAm;
    const fassung = b?.gespeicherterNachweis?.erzeugtAm;
    if (!b?.paketStatus?.quittungGebunden || b.paketStatus.tag !== tag || ![quittung, fassung].every(heute))
      out.push(BEFUNDE.ausgabeUnbekannt);
    else if (Math.max(Date.parse(quittung), Date.parse(fassung)) > frist) {
      const lauf = paket.frischeKontext.lauf;
      const erste = lauf.erstveroeffentlichtAm;
      if (heute(erste) && Date.parse(erste) <= Date.parse(quittung)) {
        if (Date.parse(erste) > frist) out.push(BEFUNDE.ausgabeSpaet);
      } else if (lauf.ausloeser === require("./briefing-lauf").AUSLOESER_NACHLAUF) out.push(BEFUNDE.ausgabeUnbekannt);
      else out.push(BEFUNDE.ausgabeSpaet);
    }
  }
  if (b?.paketStatus?.tag === tag) {
    if (b.paketStatus.vollstaendig === false) out.push(BEFUNDE.paketTeilweise);
    const stand = b.currentHelmutState;
    if (stand?.versorgung?.informationsluecken?.length) out.push(BEFUNDE.informationenOffen);
    else if (stand?.versorgung?.artikelLuecken > 0) out.push(BEFUNDE.artikelOffen);
    const ruhe = require("./briefing-speicher").istBelegteRuhelage(stand);
    const teilstand = b.vorlaeufigerBriefingstand;
    const teil = teilstand?.version === 1 && teilstand.tag === tag
      && ["vorlaeufig", "informativ"].includes(teilstand.zustand);
    const information = require("./briefing-speicher").istInformationsbriefing(b);
    const tagesauftrag = require("./briefing-bereichsvertrag").istTagesauftrag(stand?.tagesAnlass);
    // Ein Termin von heute darf auf einer älteren Drucksache beruhen. Ihr Datum bleibt gekennzeichnet, ist aber keine Störung,
    // solange der Frischevertrag Lauf, Quittung und Quellen von heute bestätigt.
    const veraltet = stand?.staleState && !(tagesauftrag && stand.frischeVertrag?.aktuell === true);
    if ((!ruhe && b.available !== true) || !heute(stand?.generatedAt) || stand?.errorState || veraltet
      || (!ruhe && !teil && !information && !tagesauftrag)) out.push(BEFUNDE.briefingUnbrauchbar);
    // Nur die Lage trägt die Ausgabe. Sie darf erscheinen, das leere Briefing darunter bleibt eine Störung.
    else if (teil && !tagesauftrag && stand.emptyState?.kind === "gap"
      // Das Zeitfenster hat der Bau mit dem Merkmal schon bestätigt. Den Fensterstart speichert er bei „gap“ nicht.
      && !(b.items || []).some(i => i?.aktuellerInformationsbeleg === true && typeof i.summary === "string" && i.summary.trim()
        && require("./lage-quellenbeleg").artikelUrl(i.primarySource?.url)))
      out.push(BEFUNDE.briefingOhneMeldung);
  }
  if (!lage) out.push(BEFUNDE.lageFehlt);
  else {
    if (lage.vomVortag || !heute(lage.generatedAt)) out.push(BEFUNDE.lageAlt);
    const { artikelUrl } = require("./lage-quellenbeleg");
    const belegt = (eintrag, text) => typeof eintrag?.[text] === "string" && eintrag[text].trim()
      && Array.isArray(eintrag.sources) && eintrag.sources.some(q => artikelUrl(q?.url));
    if (lage.available !== true || lage.demo || lage.pendingNarrative
      || !Array.isArray(lage.paragraphs) || !lage.paragraphs.some(p => belegt(p, "text"))
      || !Array.isArray(lage.vorgaenge) || !lage.vorgaenge.some(v => belegt(v, "displaySummary")))
      out.push(BEFUNDE.lageUnbrauchbar);
  }
  if (!radar || b?.reason === "tagespaket-fehlt") out.push(BEFUNDE.radarFehlt);
  else {
    const view = radar.anzeige || radar;
    const leer = radar.emptyState?.kind || view.emptyState?.kind;
    const qualitaet = radar.quality || view.quality;
    const grund = qualitaet?.reason;
    const verarbeitung = radar.verarbeitung;
    const heuteVerarbeitet = heute(radar.generatedAt) && verarbeitung?.version === 1 && verarbeitung.tag === tag;
    const ruhigerRadar = heuteVerarbeitet && verarbeitung.zustand === "geprueft" && view.status === "empty";
    const leerstandBelegt = qualitaet?.sourcesLoaded === true || qualitaet?.namenssucheOhneTreffer === true || ruhigerRadar;
    const letzterBelegAlt = leer === "stale" || radar.status === "stale" || view.status === "stale";
    const frischeWiderspruch = view.status === "fresh" && (!heute(view.lastUpdated) || letzterBelegAlt);
    if (!heute(radar.generatedAt) || frischeWiderspruch || (letzterBelegAlt
      && !(heuteVerarbeitet && ["geprueft", "teilweise"].includes(verarbeitung.zustand))))
      out.push(BEFUNDE.radarAlt);
    if (heuteVerarbeitet && verarbeitung.zustand === "teilweise") out.push(BEFUNDE.radarTeilweise);
    const listen = [view.mentions, view.articles, view.dynamics, view.environment?.party,
      view.environment?.constituency, view.environment?.committees];
    const karten = listen.flatMap(liste => Array.isArray(liste) ? liste : []);
    const { artikelUrl } = require("./lage-quellenbeleg");
    if (radar.available === false || radar.status === "error" || radar.quality?.status === "error"
      || !["fresh", "stale", "empty"].includes(view.status) || leer === "gap"
      || (grund && grund !== "keine-treffer" && !ruhigerRadar)
      || (view.status === "fresh" && !karten.length)
      || (view.status === "empty" && !karten.length && !leerstandBelegt)
      || karten.some(karte => !artikelUrl(karte?.sourceUrl)))
      out.push(BEFUNDE.radarUnbrauchbar);
  }
  return out;
}

function quellenBefund(stand) {
  const zustand = require("./quellen-versorgungsstand").ausgabestand(stand);
  if (zustand === "teilweise") return BEFUNDE.quellenOffen;
  return zustand === "geprueft" ? null : BEFUNDE.quellenUnbekannt;
}

async function lese({ morgen = false, now = new Date(), storage = require("./storage"),
  leseQueue = () => require("./scalable-pipeline").betriebsstatus(),
  leseLauf = () => require("./pipeline-status").leseWarteschlangenLaeufe({ nurHetznerCrawl: true }),
  leseQuellenleerlauf = jetztMs => require("./quellen-leerlauf").bestaetigt({ jetztMs, request: storage.supabaseRequest }),
  // Der Worker meldet seine Marker über die Statuszeile, die eigenen sieht die Überwachung selbst.
  leseAltenMarker = async jetztMs => require("./release-wartung").alterMarkerSeit(jetztMs)
    || require("./quellen-leerlauf").alterMarkerSeit({ request: storage.supabaseRequest }),
  lesePaket = args => require("../../server").leseKundenstartPruefung(args),
  leseQuellen = args => require("./quellen-versorgungsstand").lese(args) } = {}) {
  const start = Date.now();
  const jetztMs = now.getTime();
  const befunde = await technischeBefunde({ storage, leseQueue, leseLauf, leseQuellenleerlauf, leseAltenMarker, jetztMs });
  if (!morgen) return meldung("betrieb", "nicht-geprueft", befunde);
  const tag = F.berlinTagKey(now);
  const zeiten = require("./quellen-tagesbetrieb").zeiten(jetztMs);
  const frist = zeiten?.frist;
  if (!Number.isFinite(frist)) {
    befunde.add(BEFUNDE.ausgabeUnbekannt);
    return meldung("morgen", "geprueft", befunde);
  }
  if (jetztMs < frist) return meldung("morgen", "vor-frist", befunde);

  const liste = await lesend(() => storage.listFullProfiles());
  const profile = Array.isArray(liste) ? liste.filter(isActiveMandate) : [];
  if (!profile.length || profile.some(p => !p.id || slugifyTenantId(p.id) !== p.id)
      || new Set(profile.map(p => p.id)).size !== profile.length) {
    befunde.add(BEFUNDE.mandatUnbekannt);
    return meldung("morgen", "geprueft", befunde);
  }
  const quellenBis = zeiten.redaktionsschluss;
  for (let i = 0; i < profile.length; i += 4) {
    if (Date.now() - start >= 18000) {
      befunde.add(BEFUNDE.ausgabeUnbekannt);
      befunde.add(BEFUNDE.quellenUnbekannt);
      break;
    }
    await Promise.all(profile.slice(i, i + 4).map(async p => {
      const [paket, quellen] = await Promise.all([
        lesend(() => lesePaket({ userId: p.id, profile: p, storage, now, buendelTageszeilen: true })),
        Number.isFinite(quellenBis)
          ? lesend(() => leseQuellen({ mandat: p.id, profil: p, jetztMs, quellenBis, nachlieferungen: true })) : null
      ]);
      for (const befund of ausgabeBefunde(paket, { tag, frist, jetztMs })) befunde.add(befund);
      const befund = quellenBefund(quellen);
      if (befund) befunde.add(befund);
    }));
  }
  return meldung("morgen", "geprueft", befunde);
}

module.exports = { VERSION, BEFUNDE, lese };
