"use strict";

const { berlinTagKey, berlinZeitpunkt, berlinTagStart, berlinTagVerschieben } = require("./briefing-frische");

const MINUTE = 60000;
const SLOT_MINUTEN = 15;
const MAX_FENSTER = 24 * 60 / SLOT_MINUTEN;
const MODUS = "24h";

// Gemeinsamer Berliner Betriebstag für Quellenplan, Automatik und Versorgung.
// Der Tagesplan/Journal-Schlüssel folgt dem Berliner Kalendertag; die
// Reservierungszeilen der DB bleiben an deren UTC-Tagesfenster gebunden.
function betriebstag(jetztMs, ganztags = true) {
  const zeit = new Date(jetztMs);
  if (!Number.isFinite(zeit.getTime())) return null;
  const tag = ganztags ? berlinTagKey(jetztMs) : zeit.toISOString().slice(0, 10);
  const start = tag ? (ganztags ? berlinTagStart(jetztMs) : new Date(tag + "T00:00:00Z")) : null;
  if (!tag || !start) return null;
  const gestern = berlinTagVerschieben(tag, -1);
  const morgen = berlinTagVerschieben(tag, 1);
  const ende = morgen ? (ganztags ? berlinZeitpunkt(morgen, 0, 0) : new Date(morgen + "T00:00:00Z")) : null;
  return { tag, gestern, morgen, startMs: start.getTime(), endeMs: ende ? ende.getTime() : null };
}

// UTC-Fensterschlüsseltag eines Tagesplans. Neue Pläne tragen ihn im
// tagesplan.tag; Legacy-Manifeste ohne dieses Feld leiten ihn aus den
// gebundenen Auftragsfenstern ab. Ein historischer Plan (Tag vor dem heutigen
// Berliner Tag) behält seinen alten UTC-Tag. Ist derselbe Tag ohne jede
// Fensterinfo mehrdeutig, wird ausdrücklich nichts geraten (null).
function planfensterTag(plan, jetztMs) {
  const gueltig = tag => typeof tag === "string" && /^\d{4}-\d{2}-\d{2}$/.test(tag);
  if (gueltig(plan?.tagesplan?.tag)) return plan.tagesplan.tag;
  const fenster = [...new Set((plan?.auftraege || []).map(job => job?.freshnessWindow)
    .filter(w => typeof w === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}Z$/.test(w))
    .map(w => w.slice(0, 10)))].sort();
  if (fenster.length === 1) return fenster[0];
  if (fenster.length > 1) return null;
  const heute = betriebstag(jetztMs)?.tag;
  if (gueltig(plan?.tag) && heute && plan.tag !== heute) return plan.tag;
  return null;
}

function zeiten(jetztMs) {
  const tag = berlinTagKey(jetztMs);
  if (!tag) return null;
  const uhr = (h, m) => berlinZeitpunkt(tag, h, m).getTime();
  const redaktionsschluss = uhr(6, 45);
  return { pflichtstart: uhr(4, 30), redaktionsschluss,
    letzterQuellenslot: redaktionsschluss - SLOT_MINUTEN * MINUTE,
    paketStart: uhr(7, 10), frist: uhr(7, 30) };
}

function ausgabeFaellig(art, jetztMs) {
  const tag = zeiten(jetztMs);
  if (!tag) return false;
  const start = art === "lage" ? tag.redaktionsschluss : tag.paketStart;
  return [start, start + 10 * MINUTE].some(termin => jetztMs >= termin && jetztMs < termin + 5 * MINUTE);
}

function quellenslot(jetztMs) {
  const tag = zeiten(jetztMs);
  if (!tag || (jetztMs >= tag.redaktionsschluss && jetztMs < tag.frist)) return null;
  const minute = Math.floor(jetztMs / MINUTE) % SLOT_MINUTEN;
  if (minute >= 5) return null;
  const slotMs = SLOT_MINUTEN * MINUTE;
  const beginn = new Date(Math.floor(jetztMs / slotMs) * slotMs);
  return { slot: beginn.toISOString().slice(11, 16),
    pflicht: jetztMs >= tag.pflichtstart && jetztMs < tag.redaktionsschluss,
    nurPflichtanalyse: jetztMs < tag.redaktionsschluss };
}

function vorSchnitt(dokument, schnitt, eingangBis = schnitt) {
  const aufgenommen = Date.parse(dokument?.retrieved_at || dokument?.created_at || "");
  const publiziert = Date.parse(dokument?.published_at || "");
  if (!(aufgenommen <= eingangBis) || publiziert > schnitt) return false;
  if (aufgenommen <= schnitt) return true;
  if (!require("./quellen-zeitvertrag").publikationsdatum(dokument.published_at)) return false;
  // PostgREST normalisiert reine Kalenderdaten als Mitternacht UTC. Bei
  // späterem Eingang belegt ein heutiger Tag allein keine Uhrzeit vor 06:45.
  return publiziert % 86400000 !== 0 || berlinTagKey(publiziert) < berlinTagKey(schnitt);
}

function quellenstandBis(quellen, schnitt, eingangBis = schnitt) {
  if (!Number.isFinite(schnitt)) return quellen;
  const gelesen = beleg => Date.parse(beleg?.gelesenAm || "") <= schnitt;
  const begrenze = doc => ({ ...doc,
    ...(Array.isArray(doc.parlamentsOriginalbelege)
      ? { parlamentsOriginalbelege: doc.parlamentsOriginalbelege.filter(gelesen) } : {}),
    ...(Array.isArray(doc.dipBeratungsstaende)
      ? { dipBeratungsstaende: doc.dipBeratungsstaende.map(b => gelesen(b) ? b : null) } : {}) });
  return Object.fromEntries(Object.entries(quellen).map(([vorgang, docs]) => [vorgang,
    docs.filter(doc => vorSchnitt(doc, schnitt, eingangBis)).map(begrenze)]));
}

module.exports = { MODUS, MAX_FENSTER, betriebstag, planfensterTag, zeiten, ausgabeFaellig, quellenslot, vorSchnitt, quellenstandBis };
