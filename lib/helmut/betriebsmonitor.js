"use strict";

const F = require("./briefing-frische");
const { isActiveMandate, slugifyTenantId } = require("./tenant-context");

const VERSION = 1;
const BEFUNDE = Object.freeze({
  queueUnbekannt: "warteschlange-unbestimmt",
  queueKritisch: "warteschlange-kritisch",
  lease: "lease-abgelaufen",
  terminal: "auftraege-terminal-offen",
  casUnbekannt: "analyse-status-unbestimmt",
  casOffen: "analyse-ausgang-ungeklaert",
  laufUnbekannt: "quellenlauf-unbestimmt",
  laufFehler: "quellenlauf-fehlgeschlagen",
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
  const status = lauf?.latestRun?.status;
  if (lauf?.ok !== true || !["success", "partial", "failed", "error", "blocked", "skipped", "running"].includes(status))
    out.add(BEFUNDE.laufUnbekannt);
  else if (["failed", "error"].includes(status)) out.add(BEFUNDE.laufFehler);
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
  leseLauf = () => require("./pipeline-status").leseWarteschlangenStatus(),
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
