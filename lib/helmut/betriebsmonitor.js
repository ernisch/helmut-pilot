"use strict";

const F = require("./briefing-frische");
const { isActiveMandate, slugifyTenantId } = require("./tenant-context");

const VERSION = 1;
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
  laufUnbekannt: "quellenlauf-unbestimmt",
  laufFehler: "quellenlauf-fehlgeschlagen",
  laufAlt: "quellenlauf-veraltet",
  laufHaengt: "quellenlauf-ohne-abschluss",
  laufTeil: "quellenlauf-abschluss-offen",
  pipelineUnbekannt: "pipelinelauf-unbestimmt",
  pipelineFehler: "pipelinelauf-fehlgeschlagen",
  pipelineHaengt: "pipelinelauf-ohne-abschluss",
  pipelineTeil: "pipelinelauf-abschluss-offen",
  serverUnbekannt: "serverfehlerstatus-unbestimmt",
  serverFehler: "serverfehler-im-letzten-stundenfenster",
  mandatUnbekannt: "aktive-mandate-unbestimmt",
  ausgabeFehlt: "briefing-zur-frist-fehlt",
  ausgabeSpaet: "briefing-erst-nach-frist-belegt",
  ausgabeUnbekannt: "briefing-frist-unbestimmt",
  paketTeilweise: "briefing-paket-unvollstaendig",
  quellenOffen: "pflichtquellen-unvollstaendig",
  quellenUnbekannt: "pflichtquellen-unbestimmt"
});

function meldung(modus, morgen, befunde) {
  return { version: VERSION, modus, morgen, ok: !befunde.size, befunde: [...befunde].sort() };
}

const zaehler = v => (typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v)))
  && Number.isSafeInteger(Number(v)) && Number(v) >= 0;
const lesend = fn => Promise.resolve().then(fn).catch(() => null);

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

async function technischeBefunde({ storage, leseQueue, leseLauf, jetztMs }) {
  const [queue, cas, lauf, auth] = await Promise.all([
    lesend(leseQueue), lesend(() => storage.verstehenKennzahlen()), lesend(leseLauf),
    lesend(() => storage.readAuthStore({ strict: true, fields: ["systemErrors"] }))
  ]);
  const out = new Set();
  const kz = queue?.kennzahlen;
  if (queue?.verfuegbar !== true || queue.motor?.aktiv !== true
      || !["gruen", "warnung", "kritisch"].includes(queue.zustand)
      || ![kz?.abgelaufeneLeases, kz?.endgueltigFehler, queue.blockiert?.anzahl].every(zaehler))
    out.add(BEFUNDE.queueUnbekannt);
  if (queue?.verfuegbar === true && queue.zustand === "kritisch") out.add(BEFUNDE.queueKritisch);
  if (kz?.abgelaufeneLeases > 0) out.add(BEFUNDE.lease);
  if (kz?.endgueltigFehler > 0 || queue?.blockiert?.anzahl > 0) out.add(BEFUNDE.terminal);
  if (cas?.verfuegbar !== true || !Array.isArray(cas.zustaende)
      || !cas.zustaende.every(z => typeof z?.zustand === "string" && zaehler(z.anzahl)))
    out.add(BEFUNDE.casUnbekannt);
  else if (cas.zustaende.some(z => z.zustand === "unbekannt" && z.anzahl > 0)) out.add(BEFUNDE.casOffen);
  if (lauf?.ok !== true) out.add(BEFUNDE.laufUnbekannt);
  else {
    const quelle = laufBefund(lauf.laeufe?.["warteschlange-crawl"], jetztMs, false);
    const pipeline = laufBefund(lauf.laeufe?.["warteschlange-pipeline"], jetztMs, true);
    if (quelle) out.add(quelle);
    if (pipeline) out.add(pipeline);
  }
  const fehler = auth?.systemErrors;
  if (!Array.isArray(fehler)) out.add(BEFUNDE.serverUnbekannt);
  else if (fehler.some(e => ["server", "api", "bootstrap"].includes(e?.scope)
      && Date.parse(e.createdAt) <= jetztMs && Date.parse(e.createdAt) > jetztMs - 3600000))
    out.add(BEFUNDE.serverFehler);
  return out;
}

function ausgabeBefunde(paket, { tag, frist, jetztMs }) {
  const b = paket?.briefing;
  if (b?.reason === "tagespaket-fehlt") return [BEFUNDE.ausgabeFehlt];
  const quittung = Date.parse(paket?.frischeKontext?.lauf?.erzeugtAm);
  const fassung = Date.parse(b?.gespeicherterNachweis?.erzeugtAm);
  const out = [];
  if (!b?.paketStatus?.quittungGebunden || b.paketStatus.tag !== tag || b.available !== true
      || ![quittung, fassung].every(v => v <= jetztMs && F.berlinTagKey(v) === tag)) out.push(BEFUNDE.ausgabeUnbekannt);
  else if (Math.max(quittung, fassung) > frist) out.push(BEFUNDE.ausgabeSpaet);
  if (b?.paketStatus?.tag === tag && b.paketStatus.vollstaendig === false) out.push(BEFUNDE.paketTeilweise);
  return out;
}

function quellenBefund(stand) {
  if (stand?.version !== 1) return BEFUNDE.quellenUnbekannt;
  const pflicht = stand.pflichtAbrufabdeckung;
  if (stand.zustand === "offen"
      || (zaehler(pflicht?.bestaetigt) && zaehler(pflicht?.geplant) && +pflicht.bestaetigt < +pflicht.geplant))
    return BEFUNDE.quellenOffen;
  if (stand.zustand !== "kein-bekannter-rueckstand" || !zaehler(pflicht?.geplant) || +pflicht.geplant <= 0
      || !zaehler(pflicht?.bestaetigt) || +pflicht.bestaetigt !== +pflicht.geplant)
    return BEFUNDE.quellenUnbekannt;
  return null;
}

async function lese({ morgen = false, now = new Date(), storage = require("./storage"),
  leseQueue = () => require("./scalable-pipeline").betriebsstatus(),
  leseLauf = () => require("./pipeline-status").leseWarteschlangenLaeufe({ nurHetznerCrawl: true }),
  lesePaket = args => require("./tagespaket-auslieferung").leseTag(args),
  leseQuellen = args => require("./quellen-versorgungsstand").lese(args) } = {}) {
  const start = Date.now();
  const jetztMs = now.getTime();
  const befunde = await technischeBefunde({ storage, leseQueue, leseLauf, jetztMs });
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
          ? lesend(() => leseQuellen({ mandat: p.id, jetztMs, quellenBis, nachlieferungen: true })) : null
      ]);
      for (const befund of ausgabeBefunde(paket, { tag, frist, jetztMs })) befunde.add(befund);
      const befund = quellenBefund(quellen);
      if (befund) befunde.add(befund);
    }));
  }
  return meldung("morgen", "geprueft", befunde);
}

module.exports = { VERSION, BEFUNDE, lese };
