"use strict";

// Der normale App-Leser liest das bestaetigte Tagesergebnis. Er kennt weder
// Ranking, Quellenabruf noch Modelle. Historische Belege bleiben unveraendert.
const B = require("./briefing-speicher");
const A = require("./briefing-ausgabebeleg");
const F = require("./briefing-frische");
const L = require("./briefing-lauf");
const P = require("./publication-eligibility");
const E = require("./lage-quellenbeleg");
const Rechte = require("./quellenrechte-anzeige");

function sicherheitsHash(env = process.env) {
  const domains = key => [...new Set(String(env[key] || "").split(",")
    .map(v => v.trim().toLowerCase()).filter(Boolean))].sort();
  return B.hash({ blocklist: domains("HELMUT_SOURCE_BLOCKLIST"), allowlist: domains("HELMUT_SOURCE_ALLOWLIST") });
}
function vorgangIds(value, out = new Set()) {
  if (!value || typeof value !== "object") return out;
  for (const [key, v] of Object.entries(value)) {
    if (["tagespaketGrundlage", "vorherigerStand", "dipBeratungsstaende", "parlamentsBelege",
      "parlamentsOriginalbelege", "parlamentsKontext"].includes(key)) continue;
    if (["vorgangId", "vorgang_id", "primaryVorgangId"].includes(key) && typeof v === "string") out.add(v);
    else if (["relatedVorgangIds", "vorgangIds", "vorgang_ids"].includes(key) && Array.isArray(v)) {
      for (const id of v) if (typeof id === "string") out.add(id);
    }
    else if (v && typeof v === "object") vorgangIds(v, out);
  }
  return out;
}

// Einmalige Altbestandsbruecke (04.12.2026): Die vor #1507 gespeicherte
// Lage-Karte des Rentenvorgangs enthielt den Spanien-Wahlartikel als neueste
// Quelle. Der Producer baut neue Karten seit #1507 aus dem belegten Quellenkern;
// diese Bruecke korrigiert ausschliesslich die bereits gespeicherte Altkarte,
// solange sie noch ausgeliefert wird. Keine allgemeine Quellenfilterung und
// keine Annahme ueber andere Vorgaenge.
const LEGACY_QUELLENMIX = Object.freeze({
  "vg-koalitionsstreit-20261126-fa47a6": Object.freeze([
    "zdfheute.de/politik/ausland/spanien-wahl-faq-100.html"
  ])
});
function quelleKennung(url) {
  try {
    const u = new URL(url);
    return u.host.replace(/^www\./, "") + u.pathname.replace(/\/$/, "");
  } catch (_) { return ""; }
}
function korrigiereAltQuellenmix(lage) {
  if (!lage || !Array.isArray(lage.vorgaenge)) return lage;
  for (const card of lage.vorgaenge) {
    const entfernen = LEGACY_QUELLENMIX[card.id || card.vorgangId];
    if (!entfernen) continue;
    const original = Array.isArray(card.sources) ? card.sources : [];
    const behalten = original.filter(source => !entfernen.includes(quelleKennung(source?.url)));
    if (!behalten.length || behalten.length === original.length) continue;
    const weg = new Set(original.filter(source => !behalten.includes(source))
      .map(source => String(source?.title || "")).filter(Boolean));
    card.sources = behalten;
    card.sourceCount = behalten.length;
    if (weg.has(String(card.displayTitle || "")) || weg.has(String(card.title || ""))) {
      const neueste = [...behalten].sort((a, b) =>
        String(b?.publishedAt || "").localeCompare(String(a?.publishedAt || "")))[0];
      if (neueste?.title) { card.displayTitle = neueste.title; card.title = neueste.title; }
    }
    if (Array.isArray(card.chronologie))
      card.chronologie = card.chronologie.filter(eintrag => !weg.has(String(eintrag?.text || "")));
  }
  return lage;
}

function grundlage(briefing, kos) {
  const ids = vorgangIds(briefing);
  return (kos || []).filter(k => k && ids.has(k.vorgang_id))
    .map(k => ({ id: k.id, vorgang_id: k.vorgang_id })).sort((a,b) => a.id.localeCompare(b.id));
}
function quellenStand(payload, sicherheit = sicherheitsHash()) {
  const abhaengigkeiten = new Map();
  for (const dep of [...(payload.briefing?.tagespaketGrundlage || []),
    ...(payload.lageAnsicht?.tagespaketGrundlage || [])]) {
    if (abhaengigkeiten.has(dep.id) && abhaengigkeiten.get(dep.id).vorgang_id !== dep.vorgang_id)
      throw new Error("tagespaket-publikationsbindung-abweichend");
    abhaengigkeiten.set(dep.id, dep);
  }
  return { version: 1, briefingHash: B.hash(payload.briefing),
    lageQuellenHash: payload.lage?.quellenHash || null,
    lageAnsichtHash: B.hash(payload.lageAnsicht ?? null),
    vorgaenge: [...vorgangIds({ briefing: payload.briefing, lage: payload.lage, ansicht: payload.lageAnsicht })].sort(),
    abhaengigkeiten: [...abhaengigkeiten.values()].sort((a,b) => a.id.localeCompare(b.id)),
    sicherheitsHash: sicherheit, publicationPolicy: payload.briefing?.publicationEligibilityPolicy || null };
}
function leer(profile, reason, now) {
  const briefing = require("./briefingContract").toBriefingContractV3({ profile, decisions: [],
    kosById: {}, sourcesByVorgang: {}, reason: reason === "tagespaket-fehlt" ? reason : "store-error", now });
  return { ...briefing, reason, generatedAt: null,
    paketStatus: { zustand: "fehlt", grund: reason, tag: F.berlinTagKey(now), vollstaendig: false },
    lageBriefing: { available: false, demo: false, reason, paragraphs: [], vorgaenge: [],
      generatedAt: null, latestUpdatedAt: null } };
}
// Ein zurueckgezogener Stand (Sperre, geaenderter Quellenschutz) darf auch aus einer offenen Ansicht verschwinden. Nur ein
// nicht lesbarer Quellenbestand belegt keinen Rueckzug; die App behaelt dann, was sie bereits geprueft anzeigt.
function quellenstandOffen(profile, now, error) {
  const briefing = leer(profile, "tagespaket-quellenstand-nicht-bestaetigt", now);
  if (!/source-read-unavailable/.test(String(error?.message))) briefing.paketStatus.zurueckgezogen = true;
  return { briefing, frischeKontext: null };
}
function datenstand(payload) {
  let latest = null;
  function walk(value) {
    if (!value || typeof value !== "object") return;
    for (const [key, v] of Object.entries(value)) {
      if (key === "vorherigerStand") continue;
      if (["publishedAt", "published_at", "veroeffentlichtAm"].includes(key)
        && typeof v === "string" && Number.isFinite(Date.parse(v)) && (!latest || Date.parse(v) > Date.parse(latest))) latest = v;
      else if (v && typeof v === "object") walk(v);
    }
  }
  walk({ briefing: payload.briefing, quellen: payload.lage?.quellen, ansicht: payload.lageAnsicht });
  return latest;
}
async function pruefeSperren(payload, storage, policy = P.current()) {
  P.assertRecorded(payload.briefing?.publicationEligibilityPolicy, policy);
  if (payload.quellenStand ? payload.quellenStand.sicherheitsHash !== sicherheitsHash()
    : !P.sourceSafetyStandard({ hash: null })) throw new Error("tagespaket-quellenschutz-geaendert");
  if (!policy.hash) return;
  const stand = payload.quellenStand, deps = stand?.abhaengigkeiten;
  // Eine aktive Publikationssperre bleibt auch nach neuen Quellenverknuepfungen
  // verbindlich. Nur die gebundenen IDs nachlesen, niemals den Korpus auswerten.
  if (!Array.isArray(deps) || deps.length > 500 || stand.vorgaenge.some(v => !deps.some(d => d.vorgang_id === v)))
    throw new Error("tagespaket-publikationsbindung-fehlt");
  const docs = await storage.getPublicationSourceIdentities(deps);
  P.assertSame(policy);
  for (const d of deps) {
    if (!Array.isArray(docs[d.id]) || P.zurueckgestellt(d, docs[d.id], policy))
      throw new Error("tagespaket-publikation-zurueckgehalten");
  }
}
// Liefert die bereits quittierte Fassung aus der begrenzten CAS-Kette des Tages.
function quittierteFassung(row, lauf, { day, profile, now, historisch = false }) {
  let gefunden = A.quittiert(lauf, row) ? row : false;
  const exakt = lauf.ausgabeBeleg?.version === 2;
  if (exakt && gefunden) return gefunden;
  const gesehen = new Set([row]);
  let kandidat = row.payload?.vorherigerStand, spaeter = Date.parse(row.generated_at);
  // Auch mehrere regulaere Teilaktualisierungen duerfen keinen unbegrenzten
  // History-Leser erzeugen. Nur die vorhandene CAS-Kette dieses Tages lesen.
  for (let tiefe = 0; kandidat && tiefe < B.MAX_VORGAENGER; tiefe++) {
    if (gesehen.has(kandidat)) return false;
    gesehen.add(kandidat);
    try {
      B.pruefeZeile(kandidat, { userId: row.user_id, day, profile, id: row.id, historisch });
      const zeit = Date.parse(kandidat.generated_at);
      if (!Number.isFinite(zeit) || zeit >= spaeter || zeit > new Date(now).getTime()
        || F.berlinTagKey(kandidat.generated_at) !== day
        || Date.parse(kandidat.payload.erzeugtAm) !== zeit) return false;
      P.assertRecorded(kandidat.payload.briefing?.publicationEligibilityPolicy);
      if (kandidat.payload.quellenStand ? kandidat.payload.quellenStand.sicherheitsHash !== sicherheitsHash()
        : !P.sourceSafetyStandard({ hash: null })) return false;
      if (A.quittiert(lauf, kandidat)) {
        if (exakt) return kandidat;
        // Historische Belege mit reinem Briefinghash sind nur bei genau einer
        // passenden Fassung bis zur damaligen Quittungszeit eindeutig.
        if (gefunden) return false;
        gefunden = kandidat;
      }
      spaeter = zeit; kandidat = kandidat.payload.vorherigerStand;
    } catch { return false; }
  }
  return kandidat ? false : gefunden;
}
// Betreiberentscheidung 23.12.2026: Briefing, Lage und Quellen werden getrennt ausgewiesen.
// Eine Quellenluecke macht das Briefing nicht unvollstaendig, bleibt aber unter "quellen" sichtbar.
// Der Gesamtzustand des Pakets (zustand/vollstaendig) bleibt fuer Nachzug und Ueberwachung unveraendert.
function paketKategorien({ fehler, briefingBestaetigt, lageBestaetigt, versorgung }) {
  const stand = ok => ok ? "vollstaendig" : "teilweise";
  const quelle = f => f === "quellenversorgung-unvollstaendig";
  return {
    briefing: stand(briefingBestaetigt && !fehler.some(f => !quelle(f) && !f.startsWith("lage-"))),
    lage: stand(lageBestaetigt && !fehler.some(f => f.startsWith("lage-"))),
    quellen: stand(versorgung?.zustand === "kein-bekannter-rueckstand" && !fehler.some(quelle))
  };
}

function vorlaeufigerBriefingstand(briefing, lage, { day, row, bound, textGueltig, vollstaendig, now }) {
  const state = briefing.currentHelmutState;
  const informativ = B.istInformationsbriefing(briefing);
  const vorlaeufig = !vollstaendig && (
    (state?.versorgung?.zustand === "offen" && (state.emptyState?.kind === "gap" || informativ))
    || (bound === true && state?.versorgung?.zustand === "kein-bekannter-rueckstand"
      && state.emptyState?.kind === "gap"));
  // Ohne gebundene Erfolgsquittung bleibt der Teilstand zulaessig, wenn der
  // gespeicherte Lagetext und die Quellen bindung geprueft sind: die Quittungs-
  // lage wird dann ehrlich als `quittungGebunden:false` mitgefuehrt.
  if (!textGueltig || (!vorlaeufig && !(vollstaendig && informativ && bound))
    || briefing.available !== true || state?.status !== "empty"
    || state.profileId !== row.user_id || (state.tenantId != null && state.tenantId !== row.user_id)
    || state.errorState || state.staleState
    || state.primaryItem || state.primaryVorgangId || state.tagesAnlass
    || !Array.isArray(state.items) || state.items.length || state.versorgung?.version !== 1
    || lage?.available !== true || lage.fromCache !== true || lage.pendingNarrative || lage.demo || lage.teilstand
    || !Array.isArray(lage.paragraphs) || !lage.paragraphs.length) return null;
  const absaetze = [];
  for (const [index, p] of lage.paragraphs.entries()) {
    if (informativ && !p.relevanz?.satz) continue;
    if (typeof p.text !== "string" || !p.text.trim() || !Array.isArray(p.vorgangIds) || p.vorgangIds.length !== 1
      || !Array.isArray(p.sources) || !p.sources.length || p.sources.some(q => !q?.quelleId || !E.artikelUrl(q.url)
        || !Number.isFinite(Date.parse(q.publishedAt)) || Date.parse(q.publishedAt) > new Date(now).getTime())) return null;
    absaetze.push({ index, vorgangIds: [...p.vorgangIds], quellenIds: p.sources.map(q => q.quelleId) });
  }
  if (!absaetze.length) return null;
  return { version: 1, zustand: vorlaeufig ? "vorlaeufig" : "informativ", tag: day, paketErzeugtAm: row.generated_at,
    quellenversorgung: state.versorgung.zustand, tagesprioritaet: informativ ? "kein-handlungsbedarf" : "offen",
    quittungGebunden: Boolean(bound), absaetze };
}
async function ergaenzeGebundeneLageQuellenhinweise(lage, original, abhaengigkeiten, storage) {
  const R = require("./quellen-destatis-rss-stand");
  const belege = (original.quellen || []).flatMap(v => v.quellenbelege.map(q => [q.quelle_id, q]));
  const nachQuelle = new Map(belege);
  const gebundeneQuellen = (lage.paragraphs || []).flatMap(p => p.sources.map(quelle => ({
    vorgangId: p.vorgangIds[0], quelle, beleg: nachQuelle.get(quelle.quelleId)
  }))).filter(({ beleg }) => beleg?.quelle === R.NAME);
  if (!gebundeneQuellen.length) return;
  const nachlesen = new Set(gebundeneQuellen.filter(({ quelle, beleg }) =>
    !R.lagehinweisGueltig(beleg, quelle.sourceNotice)).map(q => q.vorgangId));
  const gebundene = (abhaengigkeiten || []).filter(dep => nachlesen.has(dep.vorgang_id));
  let docs = {};
  if (R.policyActive() && gebundene.length && typeof storage.getPruefSourcesByVorgaenge === "function") {
    try { docs = await storage.getPruefSourcesByVorgaenge(gebundene, null, { ohneAufbereitung: true }); }
    catch { /* Ohne den exakten Nutzungsbeleg bleibt der betroffene Abschnitt gesperrt. */ }
  }
  const ohneFreigabe = new Set();
  for (const { vorgangId, quelle, beleg } of gebundeneQuellen) {
    const sourceNotice = R.lagehinweisGueltig(beleg, quelle.sourceNotice) ? quelle.sourceNotice
      : R.hinweisFuerLagebeleg(beleg, docs[vorgangId]);
    if (!sourceNotice) { ohneFreigabe.add(quelle.quelleId); continue; }
    quelle.sourceNotice = sourceNotice;
    for (const karte of lage.vorgaenge || []) {
      if ((karte.vorgangId || karte.id) !== vorgangId) continue;
      for (const q of karte.sources || []) {
        if (E.artikelUrl(q.url) === beleg.url && q.title === beleg.titel)
          q.sourceNotice = { ...sourceNotice, articleUrl: q.url };
      }
    }
  }
  if (!ohneFreigabe.size) return;
  lage.paragraphs = lage.paragraphs.filter(p => p.sources.every(q => !ohneFreigabe.has(q.quelleId)));
  lage.vorgaenge = (lage.vorgaenge || []).filter(k => !gebundeneQuellen.some(({ vorgangId, quelle }) =>
    vorgangId === (k.vorgangId || k.id) && ohneFreigabe.has(quelle.quelleId)));
}

function radarVerarbeitung(radar, versorgung, { day, gebunden, erzeugtAm, userId }) {
  const erzeugt = Date.parse(radar?.generatedAt);
  const qualitaet = radar?.quality, grund = qualitaet?.reason;
  const leer = radar?.status === "empty" && ["keine-vorgaenge", "keine-treffer"].includes(grund);
  if (!gebunden || radar?.profileId !== userId || !(erzeugt <= Date.parse(erzeugtAm))
    || F.berlinTagKey(radar.generatedAt) !== day || versorgung?.version !== 1
    || radar.available === false || radar.status === "error" || radar.anzeige?.status === "error"
    || qualitaet?.status === "error" || (grund && !leer)
    || (!leer && qualitaet?.sourcesLoaded !== true && qualitaet?.namenssucheOhneTreffer !== true)) return null;
  const zustand = require("./quellen-versorgungsstand").ausgabestand(versorgung);
  return { version: 1, tag: day, zustand };
}
function paketQuellen(briefing) {
  const nachVorgang = new Map();
  for (const item of Array.isArray(briefing.items) ? briefing.items : []) {
    const id = item?.vorgangId || item?.vorgang_id;
    if (!id || (item.vorgangId && item.vorgang_id && item.vorgangId !== item.vorgang_id)) continue;
    nachVorgang.set(id, [...(nachVorgang.get(id) || []), ...(Array.isArray(item.sources) ? item.sources : []),
      ...(item.primarySource ? [item.primarySource] : [])]);
  }
  return nachVorgang;
}

async function liesEigenstaendigeRadarbelege(payload, sourceMap, { storage, policy }) {
  const anzeige = payload.briefing.currentRadarState?.anzeige, dynamics = anzeige?.dynamics;
  const abhaengigkeiten = new Map((payload.quellenStand?.abhaengigkeiten || []).map(k => [k.vorgang_id, k.id]));
  const schnitt = Date.parse(payload.briefing.redaktionsschluss), gespeichert = Date.parse(payload.erzeugtAm);
  if (!Array.isArray(dynamics) || !Number.isFinite(schnitt) || !Number.isFinite(gespeichert)
    || schnitt > gespeichert) return;
  const auswahl = new Map();
  // Radar hat bis zu acht eigenständige Dynamiken. Ihre Originale können
  // außerhalb der Briefingliste liegen, gehören aber zur gebundenen Fassung.
  // Veröffentlichungen der eigenen Partei nutzen nur die danach freien Plätze.
  const eigene = (Array.isArray(anzeige.environment?.party) ? anzeige.environment.party : [])
    .filter(i => i?.beobachtungsBeleg?.art === "eigene-partei");
  const istRede = i => i?.beobachtungsBeleg?.art === "parlamentsrede", sichtbar = dynamics.slice(0, 8);
  for (const signal of [...sichtbar.filter(i => !istRede(i)), ...eigene, ...sichtbar.filter(istRede)]) {
    if (auswahl.size === 8) break;
    const id = signal?.vorgangId;
    const koId = abhaengigkeiten.get(id);
    if (!koId || koId !== "ko-" + id || sourceMap.has(id) || auswahl.has(id)
      || !["parlamentarischer-schritt", "officialAttention", "eigene-partei", "parlamentsrede"].includes(signal.beobachtungsBeleg?.art)) continue;
    const belegIds = signal.beobachtungsBeleg.documentIds;
    const verwandteIds = signal.relatedDocumentIds;
    const belege = new Set([signal.documentId, ...(Array.isArray(belegIds) ? belegIds : []),
      ...(Array.isArray(verwandteIds) ? verwandteIds : [])].filter(Boolean));
    const [dokumentId] = belege;
    if (belege.size === 1 && typeof dokumentId === "string" && /^rd-[a-f0-9]{64}$/.test(dokumentId))
      auswahl.set(id, { koId, dokumentId });
  }
  if (!auswahl.size) return;
  let quellen;
  try { quellen = await storage.getGebundeneRadarQuellen([...auswahl.values()]); }
  catch { return; }
  const { vorSchnitt } = require("./quellen-tagesbetrieb");
  for (const [id, { koId, dokumentId }] of auswahl) {
    const doc = quellen?.[koId];
    if (doc?.id !== dokumentId || !vorSchnitt(doc, schnitt, gespeichert)) continue;
    if (Rechte.beitragsrecht(doc) === "nein") continue;
    if (P.zurueckgestellt(null, [doc], policy)) throw Error("tagespaket-publikation-zurueckgehalten");
    sourceMap.set(id, [doc]);
  }
}

function bindeBriefingFristen(stand, sourceMap, now) {
  if (!stand?.primaryItem) return stand;
  const V = require("./briefing-bereichsvertrag");
  function istNochOffen(item, anlass) {
    if (!["heutige-frist", "kommende-frist"].includes(anlass?.art) || !anlass.beleg || anlass.beleg.terminOriginal) return true;
    const b = anlass.beleg;
    const weitere = (sourceMap.get(item.id) || []).filter(d => !d?.publishedAtConflict && typeof d?.summary === "string" && d.summary.trim())
      .map(d => ({ ...d, published_at: d.published_at || d.publishedAt }));
    if (!weitere.length) return true;
    // Ältere Pakete konnten einen Datumssatz wählen, obwohl ein anderes
    // bereits gebundenes Original desselben Vorgangs eine Schlusszeit trägt.
    const gewaehlte = { id: b.documentId, url: b.url, summary: b.text, published_at: b.publishedAt };
    const frist = V.fristDaten({ deadline: anlass.termin }, [gewaehlte, ...weitere], now);
    return frist && (frist.ms === null || frist.ms > new Date(now).getTime());
  }
  return { ...stand, tagesAnlass: istNochOffen(stand.primaryItem, stand.tagesAnlass) ? stand.tagesAnlass : null,
    items: (stand.items || []).map(item => istNochOffen(item, item.tagesAnlass) ? item : { ...item, tagesAnlass: null }) };
}

async function pruefeArbeitsauftraege(stand, { profile, now, storage, leseParlamentsStaende }) {
  const terminIds = new Set([
    stand?.tagesAnlass?.beleg?.terminOriginal && stand.primaryItem?.id,
    ...(stand?.items || []).map(i => i.tagesAnlass?.beleg?.terminOriginal && i.id)
  ].filter(id => typeof id === "string" && /^[\p{L}\p{N}_-]{1,200}$/u.test(id)));
  let terminQuellen = {};
  try {
    if (terminIds.size) terminQuellen = await storage.getPruefSourcesByVorgaenge([...terminIds]
      .map(id => ({ id: `ko-${id}`, vorgang_id: id })), leseParlamentsStaende);
  } catch { /* Ohne bestaetigten Terminstand entfaellt die Prioritaet. */ }
  return require("./briefingContract").pruefeGespeichertenHelmutStand(stand, profile, now, terminQuellen);
}

function bindeRadarAnzeige(briefing, now, profile, sourceMap) {
  const raw = briefing.currentRadarState, before = raw?.anzeige || raw;
  if (!raw || (!raw.anzeige && !raw.environment && !raw.dynamics && !raw.mentions && !raw.articles)) return;
  const V = require("./briefing-bereichsvertrag");
  const istMehrbericht = item => item?.beobachtungsBeleg?.art === "weitere-berichte"
    || (!item?.beobachtungsBeleg && ["rising", "broadening", "officialAttention"].includes(item?.signalType));
  const roheListe = [raw.mentions, raw.dynamics, raw.articles, raw.environment?.party,
    raw.environment?.constituency, raw.environment?.committees];
  const hasRawParty = Boolean(raw.environment?.party?.length)
    || [raw.mentions, raw.dynamics, raw.articles, raw.environment?.constituency, raw.environment?.committees]
      .some(list => Array.isArray(list) && list.some(i => i && V.radarHatParteibezug(i)));
  const hasRawMehrbericht = roheListe.some(list => Array.isArray(list) && list.some(istMehrbericht));
  if (!raw.anzeige && !hasRawParty && !hasRawMehrbericht) return;
  function pruefeMehrbericht(item) {
    if (!istMehrbericht(item)) return item;
    const docs = (sourceMap.get(item.vorgangId) || []).filter(Boolean).map(d => ({
      ...d, id: d.id || d.documentId, published_at: d.published_at || d.publishedAt
    }));
    const signal = V.beobachtung(docs, now, item);
    if (!signal) return null;
    return { ...item, evidence: signal.text,
      beobachtungsBeleg: { ...signal, documentIds: item.beobachtungsBeleg?.documentIds || signal.documentIds },
      ...(item.signalType ? { signalType: "rising", signalLabel: "Belegte Aktualisierung", sourceCount: signal.sourceCount } : {}) };
  }
  const view = structuredClone(before), bind = (list, party = false) => (Array.isArray(list) ? list : [])
    .map(i => V.radarArtikelbindung(i, sourceMap.get(i?.vorgangId), now))
    .map(i => V.radarParteiZuordnung(i, profile, party)).map(pruefeMehrbericht).filter(Boolean);
  view.dynamics = bind(before.dynamics);
  view.environment = Object.fromEntries(["party", "constituency", "committees"]
    .map(key => [key, bind(before.environment?.[key], key === "party")]));
  const bindParty = list => (Array.isArray(list) ? list : []).map(i => i && (V.radarHatParteibezug(i) || istMehrbericht(i))
    ? V.radarParteiZuordnung(V.radarArtikelbindung(i, sourceMap.get(i?.vorgangId), now), profile) : i)
    .map(pruefeMehrbericht).filter(Boolean);
  for (const key of ["mentions", "articles"]) view[key] = bindParty(view[key]);
  const hidden = view.dynamics.length !== (before.dynamics?.length || 0)
    || Object.keys(view.environment).some(key => view.environment[key].length !== (before.environment?.[key]?.length || 0))
    || ["mentions", "articles"].some(key => view[key].length !== (before[key]?.length || 0));
  if (hidden) {
    const mentions = view.mentions || [], all = [...mentions, ...view.dynamics, ...Object.values(view.environment).flat(), ...(view.articles || [])];
    view.summary = require("./radarState").buildSummary(mentions, view.environment, view.dynamics, now, { nurAnzeige: true });
    const times = all.flatMap(i => [i?.publishedAt, i?.lastUpdatedAt]).filter(t => Number.isFinite(Date.parse(t)) && Date.parse(t) <= new Date(now).getTime());
    view.lastUpdated = times.sort((a,b) => Date.parse(b) - Date.parse(a))[0] || null;
    view.status = !all.length ? "empty" : F.berlinTagKey(view.lastUpdated) === F.berlinTagKey(now) ? "fresh" : "stale";
  }
  // Nur die sichtbare Kopie korrigieren. Rohzuordnungen, Paket-/Quellenhash,
  // Lage, Prioritaeten, Journal und Quittung behalten ihren gespeicherten Stand.
  // Auch alte Clients duerfen keine ungeprueften Parteirelationen aus dem
  // Roh-DTO lesen. Ausschliesslich die geladene Kopie wird eingeschraenkt.
  let legacy = raw;
  if (hasRawParty || hasRawMehrbericht) {
    legacy = { ...raw, environment: { ...raw.environment,
      party: bind(raw.environment?.party, true),
      constituency: bindParty(raw.environment?.constituency),
      committees: bindParty(raw.environment?.committees) } };
    for (const key of ["mentions", "dynamics", "articles"]) if (Array.isArray(raw[key])) legacy[key] = bindParty(raw[key]);
    legacy.summary = require("./radarState").buildSummary(legacy.mentions || [], legacy.environment, legacy.dynamics || [], now, { nurAnzeige: true });
  }
  briefing.currentRadarState = { ...legacy, anzeige: view };
}
// Die bestaetigten Texte bleiben unveraendert. Nur die geladene Ausgabekopie
// erhaelt einen aktuellen, beidseitig belegten Bezug zum eigenen Mandat.
function bindeLageMandatsbezug(lage, original, profile, textGueltig, now) {
  if (!lage) return;
  const fach = require("./lage-profilbezug"), Reden = require("./reden-plaetze");
  const quellen = textGueltig ? (original?.quellen || []) : [];
  const bewertung = (title, text) => fach.bewerte({ headline: title || "", was_ist_passiert: text || "" }, profile);
  const gemeinsame = (belege, sachbelege) => fach.ausBelegen(belege.filter(b =>
    sachbelege.some(s => s.art === b.art && s.wert === b.wert)), profile);
  const quellePasst = (source, q) => source && E.artikelUrl(q.url) && E.artikelUrl(source.url) === E.artikelUrl(q.url)
    && (!source.quelleId || source.quelleId === q.quelle_id);
  const normal = value => typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  lage.paragraphs = (lage.paragraphs || []).map((absatz, index) => {
    const { relevanz: _alt, ...out } = absatz, raw = original?.paragraphs?.[index];
    if (!textGueltig || !raw || raw.text !== absatz.text || raw.vorgang_ids?.length !== 1
      || raw.quellen_ids?.length !== 1 || absatz.vorgangIds?.length !== 1
      || absatz.vorgangIds[0] !== raw.vorgang_ids[0]) return out;
    const docs = quellen.filter(v => v.vorgang_id === raw.vorgang_ids[0])
      .flatMap(v => v.quellenbelege).filter(q => q.quelle_id === raw.quellen_ids[0]);
    if (docs.length !== 1 || absatz.sources?.length !== 1 || !quellePasst(absatz.sources[0], docs[0])) return out;
    const q = docs[0], quelle = bewertung(q.titel, q.auszug);
    const bezug = gemeinsame(quelle.belege, bewertung("", absatz.text).belege);
    if (Reden.istEigeneQuelle(q, profile)) return { ...out, relevanz: Reden.EIGENER_BEZUG };
    if (!bezug.passt) return out;
    return { ...out, relevanz: bezug.erklaerung };
  });
  lage.vorgaenge = (lage.vorgaenge || []).map((karte, index) => {
    const { relevanz: _alt, ...out } = karte;
    const id = karte.vorgangId || karte.vorgang_id;
    const title = karte.displayTitle || karte.title, text = karte.displaySummary || karte.summary?.wasIstPassiert;
    const sachbelege = bewertung(title, text).belege;
    const docs = quellen.filter(v => v.vorgang_id === id).flatMap(v => v.quellenbelege)
      .filter(q => (karte.sources || []).some(source => quellePasst(source, q)));
    const belegte = docs.flatMap(q => bewertung(q.titel, q.auszug).belege);
    const bezug = gemeinsame(belegte, sachbelege);
    const textGebunden = docs.some(q => (normal(title) && normal(title) === normal(q.titel))
      || (normal(text) && (normal(text) === normal(q.auszug) || (original.paragraphs || []).some(p =>
        p.vorgang_ids?.length === 1 && p.vorgang_ids[0] === id && p.quellen_ids?.length === 1
        && p.quellen_ids[0] === q.quelle_id && normal(p.text) === normal(text)))));
    // Ein alter persoenlicher Cachegrund ist kein aktueller Beleg. Den
    // identischen Duplikatsatz auch im allgemeinen Einordnungsfeld entfernen.
    // Der gespeicherte Grund kann um den Überweisungssatz ergänzt sein.
    if (karte.relevanz && out.whyRelevant && [karte.relevanz.satz, require("./dip-bezug").ohneUeberweisungssatz(karte.relevanz.satz)]
      .includes(out.whyRelevant)) delete out.whyRelevant;
    // Der Überweisungssatz hängt an der Quelle der Karte, nicht am Lagetext: An einem ruhigen
    // Tag ohne Lagetext bleibt er der einzige belegte Grund.
    const mitGrund = erklaerung => {
      const relevanz = fach.mitUeberweisung(erklaerung, karte.sources, profile, now);
      return relevanz ? { ...out, relevanz } : out;
    };
    // Die eigene Rede braucht keinen Fachbezug. Sie bleibt hinter allen fachlich begründeten Karten.
    if (karte.sources?.length && karte.sources.every(s => Reden.istEigeneQuelle(s, profile)))
      return { karte: { ...out, relevanz: Reden.EIGENER_BEZUG }, gewicht: -1, index };
    // Ein fehlender neuer Fachanker ist kein Widerruf alter erfolgreicher
    // Texte. Ohne konkrete Quellen-/Textbindung bleibt die Altkarte erhalten.
    if (!bezug.passt) return textGebunden ? null : { karte: mitGrund(null), gewicht: 0, index };
    return { karte: mitGrund(bezug.erklaerung), gewicht: bezug.gewicht, index };
  }).filter(Boolean).sort((a, b) => b.gewicht - a.gewicht || a.index - b.index).map(r => r.karte);
}
// Vortagsrueckfall (Lage seit 08.12.2026, Briefing seit 24.12.2026): Fehlt das Tagespaket
// des laufenden Berliner Tags (Tageswechsel bis zum Morgenlauf), bleibt die zuletzt vollstaendig
// geprueften Lage des Vortags (max. 2 Tage) sichtbar und wird als solche gekennzeichnet
// (`lageBriefing.vomVortag`). Das letzte Briefing liegt getrennt unter `vortagBriefing` mit seiner Erstellzeit, damit die
// App es als „Stand: gestern“ zeigen kann (Betreiberentscheidung 24.12.2026). Der Frischevertrag bleibt gewahrt: Status,
// Tagesprioritaet und Quittung des heutigen Tages bleiben leer. Jede andere Stoerung bleibt ein Leerzustand.
const VORTAG_MAX = 2;
function vortagKey(day, zurueck) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - zurueck)).toISOString().slice(0, 10);
}
async function lese(args) {
  const heute = await leseTag(args);
  if (heute.briefing.reason !== "tagespaket-fehlt") return heute;
  const { userId, profile, storage = require("./storage"), now = new Date() } = args;
  const day = F.berlinTagKey(now);
  for (let zurueck = 1; zurueck <= VORTAG_MAX; zurueck++) {
    let alt;
    try { alt = await leseTag({ ...args, userId, profile, storage, now, tag: vortagKey(day, zurueck), zeiten: null }); }
    catch { continue; }
    const lage = alt.briefing.lageBriefing;
    if (!lage?.available || !lage.vorgaenge?.length || !alt.briefing.paketStatus?.erzeugtAm && !alt.briefing.gespeicherterNachweis?.erzeugtAm) continue;
    const vomVortag = { tag: alt.briefing.paketStatus.tag, erzeugtAm: alt.briefing.gespeicherterNachweis.erzeugtAm };
    // Nur Pakete mit gebundenem Sachbeleg; aeltere Fassungen tragen keinen geprueften Kartentext.
    const items = alt.briefing.sachbelegVersion === 1 && Array.isArray(alt.briefing.items) ? alt.briefing.items : [];
    return { briefing: { ...heute.briefing, lageBriefing: { ...lage, vomVortag },
      ...(items.length ? { vortagBriefing: { ...vomVortag, items } } : {}) },
      frischeKontext: null };
  }
  return heute;
}
// `zeiten` (optional, nur Phasennamen und Millisekunden) sammelt Server-Timing-Eintraege "p-<phase>".
async function leseTag({ userId, profile, storage = require("./storage"), now = new Date(), tag = null,
  zeiten = null, leseParlamentsStaende, buendelTageszeilen = false }) {
  let marke = Date.now();
  const messe = name => { if (Array.isArray(zeiten)) { const t = Date.now(); zeiten.push(`p-${name};dur=${t - marke}`); marke = t; } };
  storage.assertTenant(userId, "tagespaketAusliefern");
  if (!profile || profile.id !== userId) throw new Error("tagespaket-profil-abweichend");
  const day = tag || F.berlinTagKey(now);
  let receipt, zeile;
  if (buendelTageszeilen && typeof storage.getTagespaketZeilen === "function") {
    try {
      const stapel = await storage.getTagespaketZeilen(userId, day);
      receipt = L.tageslaufAusZeilen(stapel, userId, day);
      zeile = stapel.paket;
      messe("tageszeilen");
    } catch { return { briefing: leer(profile, "tagespaket-nicht-bestaetigt", now), frischeKontext: null }; }
  } else {
    // Fuer Speicheradapter ohne gemeinsamen Snapshot gilt weiter Zeiger vor Paket.
    receipt = await L.ladeTageslauf(storage, userId, day, { strict: true });
    messe("quittung");
  }
  const lauf = receipt.lauf;
  const mitBindung = L.paketstatus(receipt.quelle) && Boolean(lauf?.ausgabeBeleg);
  let row;
  // Schlanker Lesevorgang ohne Vorgaengerkette (5,7 von 6,4 MB). Die Kette wird unten nur nachgelesen, wenn die
  // Quittung nicht exakt an diese Zeile gebunden ist.
  try { row = await B.lese({ userId, profile, day, ohneKette: true, storage, zeile }); }
  catch { return { briefing: leer(profile, "tagespaket-nicht-bestaetigt", now), frischeKontext: null }; }
  messe("zeile");
  if (receipt.fehler || (!row && lauf)
    || (mitBindung && (!L.paketstatus(lauf.status) || lauf.vertragVersion !== F.VERTRAG_VERSION
    || lauf.tenantId !== userId || lauf.berlinTag !== day || F.berlinTagKey(lauf.erzeugtAm) !== day
    || !(Date.parse(lauf.erzeugtAm) <= new Date(now).getTime()))))
    return { briefing: leer(profile, "tagespaket-quittung-nicht-bestaetigt", now), frischeKontext: null };
  if (!row) return { briefing: leer(profile, "tagespaket-fehlt", now), frischeKontext: null };
  let juengsteFassung = row;
  let bound = mitBindung;
  if (mitBindung) {
    if (row.ohneKette && !(lauf.ausgabeBeleg?.version === 2 && A.quittiert(lauf, row))) {
      try { row = await B.lese({ userId, profile, day, storage }); }
      catch { return { briefing: leer(profile, "tagespaket-nicht-bestaetigt", now), frischeKontext: null }; }
      if (!row) return { briefing: leer(profile, "tagespaket-quittung-nicht-bestaetigt", now), frischeKontext: null };
      juengsteFassung = row;
    }
    row = quittierteFassung(row, lauf, { day, profile, now });
    // Nach einem Profilwechsel bleibt die alte Quittung erhalten. Ein exakt
    // nachgewiesener Vorgänger darf nur die Herkunft des neuen Teilstands belegen.
    if (juengsteFassung.payload.profilwechsel && row?.payload?.profilwechsel !== juengsteFassung.payload.profilwechsel) {
      const alt = quittierteFassung(juengsteFassung, lauf, { day, now, historisch: true });
      if (alt && alt.payload.profilwechsel !== juengsteFassung.payload.profilwechsel) {
        row = juengsteFassung;
        bound = false;
      }
    }
    if (!row) return { briefing: leer(profile, "tagespaket-quittung-nicht-bestaetigt", now), frischeKontext: null };
  }
  let policy, quellenschutz, gesperrt;
  try {
    policy = P.current();
    quellenschutz = sicherheitsHash();
    if (!Number.isFinite(Date.parse(row.generated_at)) || !Number.isFinite(Date.parse(row.payload.erzeugtAm))
      || F.berlinTagKey(row.generated_at) !== day || F.berlinTagKey(row.payload.erzeugtAm) !== day
      || Date.parse(row.generated_at) > new Date(now).getTime()) throw new Error("tagespaket-zeit-abweichend");
    // Ein vor der Sperre gespeichertes Paket verliert beim Lesen seine Karten aus gesperrten Quellen.
    [, gesperrt] = await Promise.all([pruefeSperren(row.payload, storage, policy), Rechte.gesperrteVorgaenge(row.payload, storage)]);
    messe("pruefung");
  } catch (error) { return quellenstandOffen(profile, now, error); }
  const p = row.payload, check = B.pruefeInhalt(p.briefing, p.lage, p.lageAnsicht);
  const teilstandMarkiert = Boolean(p.lage && Object.hasOwn(p.lage, "provenienz"))
    || Boolean(p.lage?.qualitaet?.teilstand || p.lageAnsicht?.teilstand);
  const datumsteilstandMarkiert = E.zurueckhaltung(p.lage?.qualitaet).length > 0
    || E.zurueckhaltung(p.lageAnsicht?.qualitaet).length > 0;
  const textGueltig = !teilstandMarkiert && E.gespeicherterTextGueltig(p.lage, { datumsteilstand: true });
  const kontext = { userId, tag: day, profile, now };
  const teilstand = require("./lage-teilstand").gueltig(p.lage, kontext);
  const vollstaendig = check.strukturellVollstaendig && textGueltig && !teilstand
    && bound && lauf.status === L.STATUS_ERFOLG;
  let lage = korrigiereAltQuellenmix(structuredClone(p.lageAnsicht || B.lageAusgabe(p.lage, kontext)));
  if (lage && !teilstand) delete lage.teilstand;
  // Unbestaetigte Narrativtexte werden nicht durch die Speicherung verifiziert.
  // Die vorher bereits geprueften Vorgangskarten bleiben bei Teilausfaellen da.
  if (lage && !textGueltig && !teilstand) {
    lage.paragraphs = []; lage.pendingNarrative = true;
    if (teilstandMarkiert || datumsteilstandMarkiert) {
      // Diese Karten koennen denselben abgeleiteten Text enthalten. Ohne den
      // Teilbeleg ist auch der sichtbare Detailtext nicht bestaetigt; das gilt
      // ebenso bei entferntem Rohbeleg mit verbliebenem Teilstandhinweis.
      lage.vorgaenge = []; lage.available = false; delete lage.qualitaet;
    }
  } else if (lage) {
    const geprueft = B.lageAusgabe(p.lage, kontext);
    const belegteAnsicht = B.lageAnsichtGebunden(p.lage, p.lageAnsicht, kontext) ? p.lageAnsicht.paragraphs : [];
    lage.paragraphs = geprueft.paragraphs.map((absatz, index) => ({ ...absatz,
      sources: absatz.sources.map(quelle => {
        const original = belegteAnsicht[index]?.sources.find(s => s.quelleId === quelle.quelleId && s.url === quelle.url);
        return original?.sourceNotice ? { ...quelle, sourceNotice: original.sourceNotice } : quelle;
      }) }));
    // Die Ansicht kann aus dem cacheOnly-Pfad stammen und dann
    // fromCache=false/pendingNarrative=true sowie qualitaet=null tragen, obwohl
    // der gespeicherte Lage-Text bereits gueltig ist. Genau diese Ruecklesung
    // belegt das Narrativ; Herkunft, Pending, Qualitaet und Wortzahl folgen
    // darum dem geprueften Text, die vorhandenen Vorgangskarten bleiben.
    lage.available = geprueft.available;
    lage.fromCache = geprueft.fromCache;
    lage.pendingNarrative = geprueft.pendingNarrative;
    lage.qualitaet = geprueft.qualitaet;
    lage.wordCount = geprueft.wordCount;
    if (teilstand) {
      lage.teilstand = require("./lage-teilstand").publicInfo(p.lage);
      lage.qualitaet = { version: require("./lage-textqualitaet").VERSION, teilstand: true,
        freigegeben: 1, zurueckgehalten: 1, vollstaendigeFaktenpruefung: false };
    }
  }
  bindeLageMandatsbezug(lage, p.lage, profile, textGueltig || teilstand, now);
  const lesbareLage = lage?.paragraphs?.length || 0;
  if (textGueltig)
    await ergaenzeGebundeneLageQuellenhinweise(lage, p.lage, p.quellenStand?.abhaengigkeiten, storage);
  const alleAbschnitteLesbar = (lage?.paragraphs?.length || 0) === lesbareLage;
  const stand = datenstand(p);
  lage = Rechte.bereinigeLage(lage, gesperrt);
  const ausgabe = Rechte.bereinigeBriefing(structuredClone(p.briefing), gesperrt, now);
  const sourceMap = paketQuellen(ausgabe);
  const gebundenerStand = bindeBriefingFristen(ausgabe.currentHelmutState, sourceMap, now);
  messe("aufbau");
  const fachstand = await pruefeArbeitsauftraege(gebundenerStand, { profile, now, storage, leseParlamentsStaende }); messe("arbeitsauftraege");
  ausgabe.currentHelmutState = fachstand.stand;
  if (juengsteFassung.payload.inhaltHash !== p.inhaltHash && ausgabe.items?.some(item => item.buero)) {
    // Eine spätere Fassung darf den quittierten Sachstand nicht umschreiben,
    // kann aber dessen Bürogrundlage überholen. Kein neuer Speicherlesezugriff.
    const buero = require("./buero-auswahl");
    const juengsteBindungen = new Set(buero.ansicht(juengsteFassung.payload.briefing, now).map(item => item.bueroQuellenbindung));
    const bestaetigt = new Set(buero.ansicht(ausgabe, now).filter(item => juengsteBindungen.has(item.bueroQuellenbindung))
      .map(item => item.vorgangId));
    ausgabe.items = ausgabe.items.map(item => item.buero && !bestaetigt.has(item.vorgangId) ? { ...item, buero: null } : item);
  }
  const paketFehler = [...(textGueltig || teilstand ? check.fehler : [...check.fehler, "lage-quellenbindung-fehlt"]),
        ...(fachstand.abgewiesen ? ["briefing-handlungsbeleg-fehlt"] : []),
        ...(!alleAbschnitteLesbar ? ["lage-quellenhinweis-fehlt"] : [])];
  const briefing = { ...ausgabe, lageBriefing: lage,
    vorlaeufigerBriefingstand: vorlaeufigerBriefingstand(ausgabe, lage,
      { day, row, bound, textGueltig: textGueltig && alleAbschnitteLesbar, vollstaendig, now }),
    paketStatus: { zustand: vollstaendig && alleAbschnitteLesbar && !fachstand.abgewiesen ? "gespeichert" : "teilweise",
      tag: day, vollstaendig: vollstaendig && alleAbschnitteLesbar && !fachstand.abgewiesen,
      fehler: paketFehler,
      kategorien: paketKategorien({ fehler: paketFehler, lageBestaetigt: textGueltig && !teilstand && alleAbschnitteLesbar,
        briefingBestaetigt: Boolean(bound) && lauf.status === L.STATUS_ERFOLG && !fachstand.abgewiesen,
        versorgung: p.briefing.currentHelmutState?.versorgung }),
      quittungGebunden: Boolean(bound), quellenStand: p.quellenStand || quellenStand(p),
      fachlicheVollabnahme: false },
    gespeicherterNachweis: { id: row.id, erzeugtAm: row.generated_at, inhaltHash: p.inhaltHash,
      profilHash: p.profilHash, profilbindung: B.profilBindungsstand(row), auswahl: "aktuell", pruefung: p.pruefung } };
  try {
    if (bound) await liesEigenstaendigeRadarbelege(p, sourceMap, { storage, policy });
    P.assertSame(policy);
    if (sicherheitsHash() !== quellenschutz) throw Error("tagespaket-quellenschutz-geaendert");
  } catch (error) { return quellenstandOffen(profile, now, error); }
  bindeRadarAnzeige(briefing, now, profile, sourceMap);
  if (briefing.currentRadarState) {
    const { verarbeitung: _verarbeitung, ...radar } = briefing.currentRadarState;
    const verarbeitung = radarVerarbeitung(radar, p.briefing.currentHelmutState?.versorgung,
      { day, gebunden: bound, erzeugtAm: p.erzeugtAm, userId });
    const ruhigerRadar = verarbeitung?.zustand === "geprueft" && radar.status === "empty";
    briefing.currentRadarState = { ...radar, ...(verarbeitung ? { verarbeitung } : {}),
      ...(ruhigerRadar ? { emptyState: { kind: "quiet" } } : {}) };
  }
  messe("radaranzeige");
  const aktuellerLauf = bound && !briefing.paketStatus.vollstaendig
    ? { ...lauf, status: L.STATUS_INCOMPLETE } : bound ? lauf : null;
  return { briefing, frischeKontext: { jetzt: now, berlinTag: day, lauf: aktuellerLauf,
    datenstand: stand, fenster: F.frischeFenster({ jetzt: now, letzterErfolgAt: receipt.lauf?.fensterStart }),
    speicherFehler: receipt.fehler || (!bound ? "tagespaket-quittung-fehlt" : null) } };
}
async function radarNachlieferung(alt, neu, { profile, now, storage }) {
  const altRadar = alt.briefing?.currentRadarState, radar = neu.briefing?.currentRadarState;
  const tag = F.berlinTagKey(now), zeit = new Date(now).getTime();
  if (!altRadar || (altRadar.profileId != null && altRadar.profileId !== profile.id)
    || radar?.profileId !== profile.id || radar.available === false || radar.status === "error"
    || F.berlinTagKey(radar.generatedAt) !== tag || Date.parse(radar.generatedAt) > zeit
    || radar.anzeige?.status !== "fresh") return null;
  const altAnsicht = altRadar.anzeige || altRadar;
  const alteDynamiken = altAnsicht.dynamics || [];
  const Radar = require("./radarState");
  const originaleZeit = signal => Radar.timestampMs(signal.lastUpdatedAt || signal.publishedAt);
  const neuesteZuerst = (a, b) => originaleZeit(b) - originaleZeit(a);
  const { artikelSchluessel } = require("./radar-veroeffentlichungen");
  const schluessel = signal => [...artikelSchluessel(signal),
    ...(Array.isArray(signal?.relatedDocumentIds) ? signal.relatedDocumentIds : []).map(id => "id:" + id)];
  const bekannt = new Set([altAnsicht.mentions, altAnsicht.dynamics, altAnsicht.articles,
    altAnsicht.environment?.party, altAnsicht.environment?.constituency, altAnsicht.environment?.committees]
    .flat().filter(Boolean).flatMap(schluessel));
  const inLageBeschrieben = new Set((alt.lageAnsicht?.vorgaenge || [])
    .flatMap(vorgang => vorgang.beschriebeneVerfahrenssignale || []));
  const vorgaenge = new Map(alteDynamiken.map(signal => [signal.vorgangId, signal]));
  const istNeu = signal => {
    const datum = signal?.lastUpdatedAt || signal?.publishedAt, beleg = signal?.beobachtungsBeleg;
    if (!signal?.vorgangId || schluessel(signal).some(key => bekannt.has(key))
      || F.berlinTagKey(datum) !== tag || Date.parse(datum) > zeit) return false;
    const vorher = vorgaenge.get(signal.vorgangId);
    if (beleg?.art === "parlamentarischer-schritt"
      && inLageBeschrieben.has(`${signal.vorgangId}|${beleg.schritt}`)) return false;
    return !vorher || (beleg?.schritt && beleg.schritt !== vorher.beobachtungsBeleg?.schritt
      && Date.parse(datum) > Date.parse(vorher.lastUpdatedAt || vorher.publishedAt));
  };
  if (!radar.anzeige.dynamics?.some(istNeu)) return null;
  const policy = P.current();
  const quellenschutz = sicherheitsHash();
  const sourceMap = paketQuellen(neu.briefing);
  await liesEigenstaendigeRadarbelege(neu, sourceMap, { storage, policy });
  P.assertSame(policy);
  if (sicherheitsHash() !== quellenschutz) throw Error("tagespaket-quellenschutz-geaendert");
  const sicht = { currentRadarState: structuredClone(radar) };
  bindeRadarAnzeige(sicht, now, profile, sourceMap);
  const neuBelegt = [];
  for (const signal of sicht.currentRadarState.anzeige.dynamics.sort(neuesteZuerst)) {
    if (!istNeu(signal)) continue;
    schluessel(signal).forEach(key => bekannt.add(key));
    if (neuBelegt.some(neu => neu.vorgangId === signal.vorgangId)) continue;
    neuBelegt.push(signal);
  }
  if (!neuBelegt.length) return null;

  // Nur die zusätzlich geprüften Signale übernehmen. Der Kandidat kann in
  // anderen Abschnitten ebenso vorläufig sein wie das aktuelle Briefing.
  const { emptyState: _altLeer, anzeige: _altAnzeige, ...bestand } = altRadar;
  const { emptyState: _sichtLeer, ...ansicht } = altAnsicht;
  const aktualisiert = new Set(neuBelegt.map(signal => signal.vorgangId));
  const weiterGueltig = alteDynamiken.filter(signal => !aktualisiert.has(signal.vorgangId));
  // Bei einer vollen Anzeige dürfen neuere Originalbelege ältere ersetzen.
  // Gleich datierte bekannte Karten gehen vor einer Nachlieferung.
  const behalten = new Set([...weiterGueltig, ...neuBelegt].sort(neuesteZuerst).slice(0, Radar.DYNAMICS_CAP));
  if (!neuBelegt.some(signal => behalten.has(signal))) return null;
  const dynamiken = [...neuBelegt, ...weiterGueltig].filter(signal => behalten.has(signal));
  const environment = Object.fromEntries(["party", "constituency", "committees"]
    .map(key => [key, ansicht.environment?.[key] || []]));
  const anzeige = Radar.bewerteAnzeige({ ...ansicht, environment,
    mentions: ansicht.mentions || [], articles: ansicht.articles || [], dynamics: dynamiken }, now);
  const { lastUpdated, status, summary } = anzeige;
  return { ...bestand, generatedAt: radar.generatedAt, profileId: profile.id, available: true, anzeige,
    lastUpdated, status, summary, dynamics: dynamiken,
    quality: { ...bestand.quality, status, lastUpdated, reason: null, sourcesLoaded: true,
      dynamicsDetected: dynamiken.length } };
}

function aktualisiereTagesansichten(briefing, aktuell, lage, { now, profile, radarQuellen }) {
  const ausgabe = { ...briefing };
  if (aktuell?.currentRadarState && !["store-error", "v3-store-disabled"].includes(aktuell.reason)) {
    ausgabe.currentRadarState = structuredClone(aktuell.currentRadarState);
    // Der frische Producer hat die Originale bereits geladen. Die öffentliche
    // Briefingliste kann Artikel aus Radar auslassen oder ihre Auszüge kürzen.
    const quellen = radarQuellen ? new Map(Object.entries(radarQuellen)) : paketQuellen(aktuell);
    bindeRadarAnzeige(ausgabe, now, profile, quellen);
  }
  if (lage?.available && lage.vorgaenge?.length) {
    const { tagespaketGrundlage, ...ansicht } = lage;
    korrigiereAltQuellenmix(ansicht);
    ausgabe.lageBriefing = briefing.paketStatus?.quittungGebunden && briefing.lageBriefing
      ? { ...briefing.lageBriefing, vorgaenge: ansicht.vorgaenge } : ansicht;
  }
  return ausgabe;
}

module.exports = { paketKategorien, sicherheitsHash, vorgangIds, grundlage, quellenStand, datenstand, lese, leseTag, pruefeArbeitsauftraege,
  bindeLageMandatsbezug,
  aktualisiereTagesansichten, radarNachlieferung, korrigiereAltQuellenmix,
  pruefeSperren, quittierteFassung };
