"use strict";

// Helmut — LAUF-QUITTUNG des morgendlichen Briefings (Beleg des Frischevertrags).
// =============================================================================
// Der Frischevertrag (`briefing-frische.js`) beantwortet die Frage „gilt der
// gezeigte Stand als heutiges Briefing?" — beantworten kann er sie nur, wenn ein
// BELEG existiert, dass fuer diesen Mandanten an diesem Berliner Kalendertag ein
// Briefing erzeugt wurde. Dieses Modul ist dieser Beleg.
//
// ABLAGE: die bereits bestehende V3-Tabelle `briefings` (mandantengefiltert ueber
// storage.getRenderedBriefingV3/saveRenderedBriefingV3, id = bf-<mandat>-<slot>-<tag>).
// KEINE neue Tabelle, KEINE Migration, kein neuer Speicherweg.
//
// SCHREIBREGEL (CLAUDE.md §4.10 — gemeinsam genutzter Zustand):
//   * ERFOLG und FEHLER liegen in ZWEI VERSCHIEDENEN Zeilen. Damit gibt es kein
//     Lesen→Ändern→Schreiben und keinen Fall, in dem ein spaeterer fehlgeschlagener
//     Lauf einen bereits belegten Erfolg desselben Tages ueberschreibt.
//   * Der regulaere Morgenlauf publiziert die genaue Paketversion per CAS.
//     Die bisherige Quittung bleibt dabei vollstaendig erhalten.
//   * Wer einen Erfolg MELDET, liest ihn zurueck (`verifiziert`) oder meldet den
//     Persistenzfehler ausdruecklich (`fehler`). Kein stilles „gespeichert".

const crypto = require("crypto");
const { isDeepStrictEqual } = require("node:util");
const frische = require("./briefing-frische");
const { protokollGrund, protokollKennung } = require("./redact");

const SLOT_ERFOLG = "morgenlage";
const SLOT_FEHLER = "morgenlage-fehler";
const STATUS_ERFOLG = "erfolg";
const STATUS_FEHLER = "fehler";
const STATUS_INCOMPLETE = "incomplete";
const paketstatus = status => status === STATUS_ERFOLG || status === STATUS_INCOMPLETE;
const paketquelle = lauf => lauf.status === STATUS_INCOMPLETE ? STATUS_INCOMPLETE : STATUS_ERFOLG;
const QUITTUNGSFELDER = Object.freeze(["vertragVersion", "tenantId", "berlinTag", "status", "ausloeser",
  "erzeugtAm", "fensterStart", "vorherErfolgAt", "signatur", "kennzahlen", "quellen", "datenstand", "grund", "ausgabeBeleg", "teilAusgabeBeleg", "erstveroeffentlichtAm"]);

// Ausloeser eines Laufs — rein beschreibend, veraendert das Urteil NICHT.
const AUSLOESER_MORGENLAUF = "morgenlauf";   // planmaessiger Cron
const AUSLOESER_NACHLAUF = "nachlauf";       // spaeterer/verspaeteter Lauf (Watchdog)
const AUSLOESER_LESEPFAD = "lesepfad";       // beim Öffnen der App erzeugt

function laufId(tenantId, tagKey, slot = SLOT_ERFOLG) {
  if (!tenantId || !tagKey) return null;
  return `bf-${tenantId}-${slot}-${tagKey}`;
}

// Inhaltssignatur eines erzeugten Briefings: stabil, ohne Texte, ohne PII.
// Sie beantwortet genau eine Frage — „hat sich gegenueber dem bereits belegten
// Lauf dieses Tages etwas geaendert?" — und ist damit die Grundlage dafuer,
// Wiederholungslaeufe ohne doppelte Arbeit und ohne doppelten Push zu beenden.
function inhaltsSignatur(briefing = {}) {
  const state = (briefing && briefing.currentHelmutState) || {};
  const teile = [];
  teile.push(String(briefing.available === true));
  teile.push(String(state.status || ""));
  teile.push(String(state.primaryVorgangId || ""));
  teile.push(String((state.primaryItem && state.primaryItem.lastUpdated) || ""));
  const items = Array.isArray(state.items) ? state.items : [];
  for (const item of items) {
    if (!item) continue;
    teile.push(`${item.id || ""}@${item.lastUpdated || ""}`);
  }
  teile.sort();
  return crypto.createHash("sha256").update(teile.join("|")).digest("hex").slice(0, 32);
}

// Die Quittung selbst — bewusst klein: Kennzahlen und Zeitpunkte, KEINE
// Briefingtexte, keine Quellen-URLs, keine personenbezogenen Inhalte.
function quittung({
  tenantId,
  berlinTag,
  status,
  ausloeser = AUSLOESER_MORGENLAUF,
  erzeugtAm = new Date(),
  fensterStart = null,
  vorherErfolgAt = null,
  signatur = null,
  kennzahlen = null,
  quellen = null,
  datenstand = null,
  grund = null,
  ausgabeBeleg,
  erstveroeffentlichtAm
} = {}) {
  const at = erzeugtAm instanceof Date ? erzeugtAm : new Date(erzeugtAm || Date.now());
  return {
    vertragVersion: frische.VERTRAG_VERSION,
    tenantId: tenantId || null,
    berlinTag: berlinTag || frische.berlinTagKey(at),
    status: paketstatus(status) ? status : STATUS_FEHLER,
    ausloeser,
    erzeugtAm: Number.isNaN(at.getTime()) ? null : at.toISOString(),
    fensterStart: fensterStart || null,
    vorherErfolgAt: vorherErfolgAt || null,
    signatur: signatur || null,
    kennzahlen: kennzahlen && typeof kennzahlen === "object" ? kennzahlen : null,
    quellen: quellen && typeof quellen === "object" ? quellen : null,
    datenstand: datenstand || null,
    grund: grund || null,
    ...(ausgabeBeleg === undefined ? {} : { ausgabeBeleg }),
    ...(paketstatus(status) && Number.isFinite(Date.parse(erstveroeffentlichtAm))
      && frische.berlinTagKey(erstveroeffentlichtAm) === (berlinTag || frische.berlinTagKey(at))
      && Date.parse(erstveroeffentlichtAm) <= at.getTime() ? { erstveroeffentlichtAm } : {})
  };
}

// BELEGPRUEFUNG (Audit 2026-08-10, Befund F1). Der Lesepfad holt die Quittung ueber
// `getRenderedBriefingV3`, und das ist eine Abfrage auf `id=eq.bf-<mandat>-<slot>-<tag>`
// OHNE `user_id`-Filter (der Tenant-JWT-Modus ist dauerhaft stillgelegt, F-1). Die
// Mandats- und Tagesbindung haengt dort also allein an der Zeichenkette der Kennung.
// Das genuegt fuer einen Cache — NICHT fuer einen SICHERHEITSBELEG, der behauptet,
// dieses Mandat habe heute ein Briefing bekommen. Deshalb wird jede gelesene Zeile
// hier gegen den ANGEFRAGTEN Mandanten und den ANGEFRAGTEN Berliner Tag geprueft;
// eine Abweichung ist kein Beleg (ehrlich „kein Lauf" statt fremdes Gruen) und wird
// laut protokolliert, weil sie nur aus einer Kollision oder Datenverfaelschung
// entstehen kann. CLAUDE.md §4.1 (Mandantentrennung ist App-seitig).
function ausZeile(row, { tenantId = null, tagKey = null } = {}) {
  if (!row || typeof row !== "object") return null;
  const payload = row.payload && typeof row.payload === "object" ? row.payload : null;
  if (!payload) return null;
  const { teilAusgabeBeleg, ...felder } = payload;
  const lauf = {
    ...felder,
    ...(felder.status === STATUS_INCOMPLETE && teilAusgabeBeleg !== undefined ? { ausgabeBeleg: teilAusgabeBeleg } : {}),
    erzeugtAm: payload.erzeugtAm || row.generated_at || null,
    berlinTag: payload.berlinTag || frische.berlinTagKey(row.generated_at || null)
  };
  if (tenantId) {
    const zeileMandat = row.user_id || null;
    const belegMandat = payload.tenantId || null;
    if ((zeileMandat && zeileMandat !== tenantId) || (belegMandat && belegMandat !== tenantId)) {
      console.error(`[frischebeleg] VERWORFEN — fremder Mandant: angefragt=${protokollKennung(tenantId)} zeile=${protokollKennung(zeileMandat)} beleg=${protokollKennung(belegMandat)}`);
      return null;
    }
  }
  if (tagKey && lauf.berlinTag && lauf.berlinTag !== tagKey) {
    console.error(`[frischebeleg] VERWORFEN — fremder Berliner Tag: angefragt=${tagKey} beleg=${lauf.berlinTag} zeile=${protokollKennung(row.id)}`);
    return null;
  }
  // Ein Beleg OHNE bestimmbaren Berliner Tag kann den Vertrag nicht erfuellen.
  if (tagKey && !lauf.berlinTag) return null;
  return lauf;
}

// --- Lesen ------------------------------------------------------------------
function gepruefterErfolg(row, tenantId, tagKey, strict) {
  if (row && strict && (row.id !== laufId(tenantId, tagKey) || row.user_id !== tenantId || row.slot !== SLOT_ERFOLG
    || Date.parse(row.generated_at) !== Date.parse(row.payload?.erzeugtAm))) return { lauf: null, fehler: "beleg-passt-nicht" };
  const lauf = ausZeile(row, { tenantId, tagKey });
  return { lauf, fehler: (row && !lauf) ? "beleg-passt-nicht" : null };
}

function tageslaufAusZeilen({ erfolg, fehler }, tenantId, tagKey) {
  const geprueft = gepruefterErfolg(erfolg, tenantId, tagKey, true);
  if (geprueft.lauf) return { lauf: geprueft.lauf, quelle: paketquelle(geprueft.lauf), fehler: null };
  if (geprueft.fehler) return { lauf: null, quelle: null, fehler: geprueft.fehler };
  const lauf = ausZeile(fehler, { tenantId, tagKey });
  return { lauf, quelle: lauf ? "fehler" : null, fehler: fehler && !lauf ? "beleg-passt-nicht" : null };
}

// Fail-safe: jeder Speicherfehler ergibt `null` + `fehler` — NIE eine erfundene
// Quittung. Ohne Beleg gilt der Vertrag als nicht erfuellt (ehrlich „noch nicht
// aktuell"), nicht als erfuellt.
async function ladeErfolg(storage, tenantId, tagKey, { strict = false } = {}) {
  if (!storage || typeof storage.getRenderedBriefingV3 !== "function") return { lauf: null, fehler: "kein-speicher" };
  if (!tenantId || !tagKey) return { lauf: null, fehler: "kein-mandat-oder-tag" };
  try {
    const row = await storage.getRenderedBriefingV3(tenantId, SLOT_ERFOLG, tagKey, { strict });
    return gepruefterErfolg(row, tenantId, tagKey, strict);
  } catch (error) {
    return { lauf: null, fehler: (error && error.message) || "lesefehler" };
  }
}

async function ladeFehler(storage, tenantId, tagKey) {
  if (!storage || typeof storage.getRenderedBriefingV3 !== "function") return { lauf: null, fehler: "kein-speicher" };
  if (!tenantId || !tagKey) return { lauf: null, fehler: "kein-mandat-oder-tag" };
  try {
    const row = await storage.getRenderedBriefingV3(tenantId, SLOT_FEHLER, tagKey);
    const lauf = ausZeile(row, { tenantId, tagKey });
    return { lauf, fehler: (row && !lauf) ? "beleg-passt-nicht" : null };
  } catch (error) {
    return { lauf: null, fehler: (error && error.message) || "lesefehler" };
  }
}

// Der Lauf-Beleg des heutigen Tages, wie ihn der Vertrag braucht: ein Erfolg
// schlaegt einen Fehlversuch desselben Tages (das Briefing IST entstanden), ein
// Fehlversuch ohne Erfolg wird ehrlich als fehlgeschlagen gemeldet.
async function ladeTageslauf(storage, tenantId, tagKey, opts) {
  const erfolg = await ladeErfolg(storage, tenantId, tagKey, opts);
  if (erfolg.lauf) return { lauf: erfolg.lauf, quelle: paketquelle(erfolg.lauf), fehler: null };
  if (opts?.strict && erfolg.fehler) return { lauf: null, quelle: null, fehler: erfolg.fehler };
  const fehler = await ladeFehler(storage, tenantId, tagKey);
  if (fehler.lauf) return { lauf: fehler.lauf, quelle: "fehler", fehler: null };
  return { lauf: null, quelle: null, fehler: erfolg.fehler || fehler.fehler || null };
}

// GEBUENDELT fuer mehrere Mandate: EIN Speicherzugriff fuer alle, danach exakt
// dieselbe Pruefung je Zeile wie im Einzelpfad (`ausZeile` verwirft fremde Mandanten
// und fremde Berliner Tage). Der Gesundheitsbericht braucht das, damit die
// Briefingauswertung bei 25 oder 100 Mandaten nicht 2xN Abfragen ausloest.
// Rueckgabe: Map mandat -> { lauf, quelle, fehler } mit derselben Bedeutung wie
// ladeTageslauf. Ein Speicherfehler ergibt fuer JEDES Mandat einen `fehler` — nie
// eine erfundene Quittung und nie ein stilles „kein Beleg".
async function ladeTageslaeufe(storage, tenantIds = [], tagKey = null) {
  const ids = [...new Set((Array.isArray(tenantIds) ? tenantIds : []).filter(Boolean).map(String))];
  const ergebnis = new Map();
  const alle = (fehler) => {
    for (const t of ids) ergebnis.set(t, { lauf: null, quelle: null, fehler });
    return ergebnis;
  };
  if (!storage || typeof storage.listRenderedBriefingsV3ForTenants !== "function") return alle("kein-speicher");
  if (!ids.length || !tagKey) return alle("kein-mandat-oder-tag");
  let zeilen;
  try {
    zeilen = await storage.listRenderedBriefingsV3ForTenants(ids, [SLOT_ERFOLG, SLOT_FEHLER], tagKey);
  } catch (error) {
    return alle((error && error.message) || "lesefehler");
  }
  const jeMandat = new Map(ids.map((t) => [t, { erfolg: null, fehler: null, gesehen: false }]));
  for (const row of Array.isArray(zeilen) ? zeilen : []) {
    const tenantId = row && row.user_id ? String(row.user_id) : null;
    const eintrag = tenantId ? jeMandat.get(tenantId) : null;
    if (!eintrag) continue; // fremde Zeile — verworfen, nie zugeordnet
    eintrag.gesehen = true;
    const lauf = ausZeile(row, { tenantId, tagKey });
    if (!lauf) continue;
    const slot = String(row.slot || "");
    if (slot === SLOT_ERFOLG) eintrag.erfolg = lauf;
    else if (slot === SLOT_FEHLER) eintrag.fehler = lauf;
    else if (lauf.status === STATUS_ERFOLG) eintrag.erfolg = lauf;
    else eintrag.fehler = lauf;
  }
  for (const t of ids) {
    const e = jeMandat.get(t);
    if (e.erfolg) ergebnis.set(t, { lauf: e.erfolg, quelle: paketquelle(e.erfolg), fehler: null });
    else if (e.fehler) ergebnis.set(t, { lauf: e.fehler, quelle: "fehler", fehler: null });
    else ergebnis.set(t, { lauf: null, quelle: null, fehler: e.gesehen ? "beleg-passt-nicht" : null });
  }
  return ergebnis;
}

// Letzter erfolgreicher Lauf VOR dem heutigen Tag — Anfang des Briefingfensters
// („neu seit dem letzten erfolgreichen Morgenbriefing"). Es werden hoechstens
// `maxTage` Tage rueckwaerts geprueft; danach greift der Vorabend-Standard.
async function ladeLetztenErfolg(storage, tenantId, tagKey, { maxTage = 7, inklusiveHeute = true } = {}) {
  if (!tagKey) return { erzeugtAm: null, tag: null, geprueft: 0 };
  let geprueft = 0;
  for (let i = inklusiveHeute ? 0 : 1; i <= maxTage; i += 1) {
    const tag = frische.berlinTagVerschieben(tagKey, -i);
    if (!tag) break;
    geprueft += 1;
    const { lauf } = await ladeErfolg(storage, tenantId, tag);
    if (lauf && lauf.status === STATUS_ERFOLG && lauf.erzeugtAm) {
      return { erzeugtAm: lauf.erzeugtAm, tag, geprueft };
    }
  }
  return { erzeugtAm: null, tag: null, geprueft };
}

// Speichererfolg bleibt ein technischer Beleg. Nur ein exakt daran gebundener
// ausgegebener Arbeitsstand, eine vollstaendige Informationsausgabe oder eine
// ehrliche Ruhelage schliesst das Fenster.
function fensterUnbekannt() {
  return Object.assign(Error("briefing-fenstergrundlage-unbekannt"), { code: "BRIEFING_FENSTER_UNBEKANNT" });
}
function pruefeFensterBindung(lauf, row, { profile, tag, jetzt = new Date() }) {
  const need = ok => { if (!ok) throw fensterUnbekannt(); };
  const B = require("./briefing-speicher"), tenantId = profile?.id, beleg = lauf?.ausgabeBeleg;
  const at = Date.parse(lauf?.erzeugtAm), now = new Date(jetzt).getTime();
  need(tenantId && lauf?.tenantId === tenantId && lauf.berlinTag === tag && paketstatus(lauf.status)
    && lauf.vertragVersion === frische.VERTRAG_VERSION && Number.isFinite(at) && at <= now
    && frische.berlinTagKey(new Date(at)) === tag);
  need(row?.id === `bf-${tenantId}-mandatsbriefing-${tag}` && row.user_id === tenantId && row.slot === "mandatsbriefing"
    && Number.isFinite(Date.parse(row.generated_at)) && Date.parse(row.generated_at) <= now
    && frische.berlinTagKey(new Date(row.generated_at)) === tag);
  need([1, 2].includes(beleg?.version) && beleg.mandat === tenantId && beleg.tag === tag && beleg.paketId === row.id
    && beleg.profilHash === B.profilHash(profile) && /^[a-f0-9]{64}$/.test(beleg.briefingHash || ""));
  need(row.briefing?.currentHelmutState?.profileId === tenantId
    && (row.briefing.currentHelmutState.tenantId == null || row.briefing.currentHelmutState.tenantId === tenantId));
  if (beleg.version === 2) need(/^[a-f0-9]{64}$/.test(beleg.paketHash || "") && Date.parse(beleg.paketErzeugtAm) <= at);
  return { beleg, at };
}
function fensterFassungPasst(row, beleg, at) {
  const zeit = Date.parse(row.generated_at);
  return zeit <= at && (beleg.version === 1
    || (zeit === Date.parse(beleg.paketErzeugtAm) && row.inhaltHash === beleg.paketHash
      && Date.parse(row.erzeugtAm) === zeit && row.profilHash === beleg.profilHash))
    && row.briefing && require("./briefing-speicher").hash(row.briefing) === beleg.briefingHash;
}
function qualifiziereFensterCheckpoint(lauf, row, kontext) {
  const { beleg, at } = pruefeFensterBindung(lauf, row, kontext);
  const need = ok => { if (!ok) throw fensterUnbekannt(); };
  need(fensterFassungPasst(row, beleg, at));
  const tenantId = kontext.profile.id;
  const b = row.briefing, h = b.currentHelmutState;
  need(typeof b.available === "boolean" && Array.isArray(b.items) && h && h.profileId === tenantId
    && (h.tenantId == null || h.tenantId === tenantId) && Array.isArray(h.items));
  const offen = () => ({ version: 1, zustand: "offen", briefingHash: beleg.briefingHash });
  if (lauf.status === STATUS_INCOMPLETE || h.status === "error" || h.errorState) return offen();
  if (h.status === "empty") {
    need(!h.primaryItem && !h.primaryVorgangId && h.items.length === 0);
    const art = h.emptyState?.kind === "quiet" ? "ruhelage"
      : b.available && require("./briefing-speicher").istInformationsbriefing(b) ? "informationsstand" : null;
    return art && h.versorgung?.version === 1
      && h.versorgung.zustand === "kein-bekannter-rueckstand"
      && !require("./morgen-abdeckung").luecken(h.versorgung).length
      ? { version: 1, zustand: "abschluss", art, briefingHash: beleg.briefingHash } : offen();
  }
  if (!b.available) return offen();
  const p = h.primaryItem, anlass = h.tagesAnlass;
  need(["fresh", "stale"].includes(h.status) && !h.emptyState && p && typeof p.id === "string"
    && p.id && h.primaryVorgangId === p.id && ["valid", "partial", "stale"].includes(h.qualityStatus)
    && Array.isArray(p.sourceIds) && p.sourceIds.length > 0 && p.sourceIds.every(id => typeof id === "string" && id)
    && require("./lage-quellenbeleg").artikelUrl(p.sourceUrl));
  // Auch ein damals ausgegebener, als aelter gekennzeichneter Vorbereitungsstand
  // ist ein Abschluss. Sein Datum wird nicht zur heutigen Neuigkeit umgedeutet.
  need(anlass && ["neue-quelle", "heutige-frist", "kommende-frist", "angekuendigter-schritt", "bevorstehender-schritt"].includes(anlass.art)
    && Array.isArray(anlass.documentIds) && anlass.documentIds.length > 0
    && anlass.documentIds.every(id => p.sourceIds.includes(id)));
  const vorbereitung = !["neue-quelle", "heutige-frist"].includes(anlass.art);
  if (vorbereitung) need(typeof anlass.recommendation === "string" && anlass.recommendation.trim()
    && anlass.beleg && anlass.documentIds.includes(anlass.beleg.documentId)
    && require("./lage-quellenbeleg").artikelUrl(anlass.beleg.url)
    && typeof anlass.beleg.text === "string" && anlass.beleg.text.trim().length >= 12
    && Number.isFinite(Date.parse(anlass.beleg.publishedAt)) && Date.parse(anlass.beleg.publishedAt) <= at);
  return { version: 1, zustand: "abschluss", art: vorbereitung ? "vorbereitungsstand" : "tagesstand",
    briefingHash: beleg.briefingHash };
}

// Eine Kettenstufe ist nur dann ein Beleg, wenn Form, Profilbindung und der
// gespeicherte Briefinghash exakt zum quittierten Stand passen. Zeitpunkt
// zurueck, damit der Aufrufer die Monotonie pruefen kann.
function pruefeKettenstufe(row, beleg, kontext, B) {
  const zeit = Date.parse(row?.generated_at);
  if (Date.parse(row?.erzeugtAm) !== zeit || row.paketVersion !== B.VERSION
    || row.mandat !== kontext.profile.id || row.tag !== kontext.tag || row.profilHash !== beleg.profilHash
    || !B.profilBindungsstand({ payload: row }).stellvertretungenImProfilhash
    || !/^[a-f0-9]{64}$/.test(row.gespeicherterBriefingHash || "")
    || !row.briefing || B.hash(row.briefing) !== row.gespeicherterBriefingHash) throw fensterUnbekannt();
  return zeit;
}

async function quittierteFenstergrundlage(storage, lauf, basis, kontext) {
  const B = require("./briefing-speicher"), { beleg, at } = pruefeFensterBindung(lauf, basis, kontext);
  if (fensterFassungPasst(basis, beleg, at))
    return qualifiziereFensterCheckpoint(lauf, basis, kontext);
  let spaeter = Date.parse(basis.generated_at);
  if ((beleg.version === 2 ? spaeter <= Date.parse(beleg.paketErzeugtAm) : spaeter <= at)
    || typeof storage.getBriefingFensterVorgaenger !== "function") throw fensterUnbekannt();
  const anker = beleg.version === 2 ? Date.parse(beleg.paketErzeugtAm) : at;
  // Ein Tag kann durch Nachzugstaende viele Versionen tragen; die gebundene
  // Fassung liegt dann tief in der Kette. Deshalb zuerst eine schmale
  // Abtastung ohne Briefing-Bodies und erst fuer die gebundene Stufe selbst
  // eine vollstaendige, strikt gebundene Lesung. Fehlt die Abtastung
  // (eingeschraenkter Speicher), gilt die bisherige Einzelstufenform.
  if (typeof storage.getBriefingFensterKette === "function") {
    // Die Abtastung liest die Zeile genau einmal. Sie wird fuer die gebundene Stufe
    // WIEDERVERWENDET (`kette.zeile`) — sonst wuerde dieselbe grosse Zeile ein
    // zweites Mal uebertragen und im Prozess als weitere Objektkopie gehalten.
    const kette = await storage.getBriefingFensterKette(kontext.profile.id, kontext.tag, { tiefe: B.MAX_VORGAENGER });
    const bereitsGelesen = kette && kette.zeile ? { zeile: kette.zeile } : {};
    let vorher = spaeter;
    for (const stufe of kette) {
      const zeit = Date.parse(stufe?.generatedAt);
      if (!Number.isFinite(zeit) || Date.parse(stufe?.erzeugtAm) !== zeit || zeit >= vorher) throw fensterUnbekannt();
      vorher = zeit;
      // v2 bindet exakt den Paketstand (paketErzeugtAm). v1 hat keinen Paketanker;
      // dort ist die gebundene Fassung der neueste Stand bis zur Quittungszeit.
      // Die Monotonie (streng absteigend) ist bereits geprueft.
      if (beleg.version === 2 ? zeit !== anker : zeit > anker) continue;
      const row = await storage.getBriefingFensterVorgaenger(kontext.profile.id, kontext.tag, stufe.tiefe, bereitsGelesen);
      pruefeFensterBindung(lauf, row, kontext);
      if (pruefeKettenstufe(row, beleg, kontext, B) !== zeit) throw fensterUnbekannt();
      if (!fensterFassungPasst(row, beleg, at)) throw fensterUnbekannt();
      return qualifiziereFensterCheckpoint(lauf, row, kontext);
    }
    throw fensterUnbekannt();
  }
  // Nur bei geaenderter Ausgabe einzelne schmale Vorwerte lesen. Keine gesamte
  // History, Lage oder privaten Pruefungen; fehlende/unklare Vorwerte bleiben UNKNOWN.
  for (let tiefe = 1; tiefe <= Math.min(8, B.MAX_VORGAENGER); tiefe++) {
    const row = await storage.getBriefingFensterVorgaenger(kontext.profile.id, kontext.tag, tiefe);
    pruefeFensterBindung(lauf, row, kontext);
    const zeit = pruefeKettenstufe(row, beleg, kontext, B);
    if (zeit >= spaeter) throw fensterUnbekannt();
    if (fensterFassungPasst(row, beleg, at)) return qualifiziereFensterCheckpoint(lauf, row, kontext);
    spaeter = zeit;
  }
  throw fensterUnbekannt();
}

async function fensterFuerMorgen(storage, profile, tag, { jetzt = new Date(), redaktionsschluss = false } = {}) {
  const lese = async day => {
    // Strikte Lesung: ein Transportfehler darf nicht wie fehlende Historie wirken.
    const row = await storage.getRenderedBriefingV3(profile.id, SLOT_ERFOLG, day, { strict: true });
    if (!row) return { lauf: null, fehler: null, checkpoint: null };
    if (row.id !== laufId(profile.id, day) || row.user_id !== profile.id || row.slot !== SLOT_ERFOLG) throw fensterUnbekannt();
    const lauf = ausZeile(row, { tenantId: profile.id, tagKey: day });
    const basis = await storage.getBriefingFenstergrundlage(profile.id, day);
    return { lauf, fehler: null, checkpoint: await quittierteFenstergrundlage(storage, lauf, basis, { profile, tag: day, jetzt }) };
  };
  // Ohne Abschluss der Vortage beginnt die Tagesausgabe am Redaktionsschluss des
  // Vortags. Der Vorabend-Standard (16 Uhr) liesse alles zwischen 06:45 und 16 Uhr
  // aus: gestern noch nicht veroeffentlicht, heute schon nicht mehr neu.
  const ohneAbschluss = () => {
    const heute = frische.berlinTagKey(jetzt);
    if (!redaktionsschluss || !heute) return frische.frischeFenster({ jetzt });
    const schnitt = frische.berlinZeitpunkt(frische.berlinTagVerschieben(heute, -1), 6, 45);
    const fenster = frische.frischeFenster({ jetzt, letzterErfolgAt: schnitt });
    // Ein kürzer eingestellter Rückblick kann den Schnitt verwerfen.
    return fenster.quelle === "letzter-lauf"
      ? { ...fenster, quelle: "redaktionsschluss-vortag", letzterErfolgAt: null } : fenster;
  };
  try {
    if (!profile?.id || frische.berlinTagKey(jetzt) !== tag
      || typeof storage?.getBriefingFenstergrundlage !== "function") throw fensterUnbekannt();
    const heutiger = await lese(tag);
    if (heutiger.checkpoint?.zustand === "abschluss") {
      const start = Date.parse(heutiger.lauf.fensterStart);
      if (!Number.isFinite(start) || start > Date.parse(heutiger.lauf.erzeugtAm)
        || start > new Date(jetzt).getTime()) throw fensterUnbekannt();
      return { heutiger, fenster: { ...frische.frischeFenster({ jetzt, letzterErfolgAt: heutiger.lauf.fensterStart }), quelle: "lauf-quittung" } };
    }
    // Bisheriger Zweitageshorizont, keine pauschale Rueckstands-/Archivfreigabe.
    for (let i = 1; i <= 2; i++) {
      const vortag = frische.berlinTagVerschieben(tag, -i);
      const previous = await lese(vortag);
      if (previous.checkpoint?.zustand === "abschluss") {
        const abschluss = Date.parse(previous.lauf.erzeugtAm);
        const schnitt = redaktionsschluss ? frische.berlinZeitpunkt(vortag, 6, 45).getTime() : abschluss;
        return { heutiger, fenster: frische.frischeFenster({ jetzt, letzterErfolgAt: Math.min(abschluss, schnitt) }) };
      }
    }
    return { heutiger, fenster: ohneAbschluss() };
  } catch (error) {
    // Ein unbeweisbares Fenster ist ein Relevanzfilter, KEINE Auslieferungssperre:
    // Lage, Radar und Briefing des Tages duerfen daran nicht scheitern. Es gilt
    // dasselbe Fenster wie ohne Abschluss, und der Befund bleibt sichtbar (UNKNOWN
    // statt stiller Gruen-Faerbung).
    const grund = (error && (error.code || error.message)) || "unbekannt";
    const fenster = ohneAbschluss();
    console.error(`[cron/morning-briefing] FENSTER UNBEKANNT tag=${tag || "-"} grund=${protokollGrund(grund)} fallback=${fenster.quelle}`);
    return { heutiger: { lauf: null, fehler: grund, checkpoint: null },
      fenster: { ...fenster, fensterUnbekannt: true, fensterGrund: grund } };
  }
}

// --- Schreiben --------------------------------------------------------------
// Atomarer Schreibvorgang, danach Rueckgabe des tatsaechlich persistierten Standes.
// `verifiziert` ist NUR true, wenn der zurueckgelesene Beleg denselben Tag,
// denselben Status und dieselbe Signatur traegt.
async function schreibeQuittung(storage, q, optionen = {}) {
  const slot = paketstatus(q?.status) ? SLOT_ERFOLG : SLOT_FEHLER;
  const id = laufId(q && q.tenantId, q && q.berlinTag, slot);
  if (!id) return { gespeichert: false, verifiziert: false, fehler: "kein-mandat-oder-tag" };
  if (!storage || typeof storage.saveRenderedBriefingV3 !== "function") {
    return { gespeichert: false, verifiziert: false, fehler: "kein-speicher" };
  }
  let ergebnis;
  try {
    ergebnis = await storage.saveRenderedBriefingV3({
      id,
      user_id: q.tenantId,
      slot,
      generated_at: q.erzeugtAm || new Date().toISOString(),
      payload: q
    }, optionen);
  } catch (error) {
    return { gespeichert: false, verifiziert: false, fehler: (error && error.message) || "schreibfehler" };
  }
  if (!ergebnis || ergebnis.saved !== true) {
    return { gespeichert: false, verifiziert: false, fehler: (ergebnis && (ergebnis.reason || ergebnis.error)) || "nicht-gespeichert" };
  }
  // Gegenlesen: eine Erfolgsmeldung ohne persistierten Stand waere genau das
  // „falsche Gruen", das der Vertrag verhindern soll.
  const zurueck = slot === SLOT_ERFOLG
    ? await ladeErfolg(storage, q.tenantId, q.berlinTag, { strict: q.ausgabeBeleg?.version === 2 })
    : await ladeFehler(storage, q.tenantId, q.berlinTag);
  const gelesen = zurueck.lauf;
  const verifiziert = Boolean(
    gelesen && gelesen.berlinTag === q.berlinTag && gelesen.status === q.status
    // Ein älterer Fehlerbeleg des Tages quittiert keinen neuen Abschluss.
    && (slot !== SLOT_FEHLER || (gelesen.erzeugtAm === q.erzeugtAm && gelesen.grund === q.grund))
    && (!q.signatur || gelesen.signatur === q.signatur)
    && (q.ausgabeBeleg === undefined || isDeepStrictEqual(gelesen.ausgabeBeleg, q.ausgabeBeleg))
    && (q.erstveroeffentlichtAm === undefined || gelesen.erstveroeffentlichtAm === q.erstveroeffentlichtAm)
  );
  if (verifiziert && q.status === STATUS_INCOMPLETE)
    console.error(`[morgenpaket] unvollstaendig tag=${q.berlinTag} ausloeser=${q.ausloeser}`);
  return {
    gespeichert: true,
    verifiziert,
    id,
    fehler: verifiziert ? null : (zurueck.fehler || "nicht-verifizierbar"),
    persistiert: gelesen || null
  };
}

// --- Wiederholungserkennung (Punkt 9) ---------------------------------------
// Ein zweiter Lauf am selben Tag mit unveraendertem Inhalt ist eine Wiederholung:
// kein zweites Briefing, kein zweiter Push, KEIN weiterer Schreibvorgang und —
// da der Frischevertrag bereits erfuellt ist — auch kein Anlass fuer weitere
// Modellaufrufe im Nachgang (das Narrativ liegt fuer diesen Tag im Cache).
function istWiederholung(vorher, signatur, ausgabeBeleg, status = STATUS_ERFOLG) {
  if (!vorher || !paketstatus(status) || vorher.status !== status) return false;
  if (!signatur || !vorher.signatur) return false;
  return vorher.signatur === signatur && (ausgabeBeleg === undefined
    || (ausgabeBeleg !== null && isDeepStrictEqual(vorher.ausgabeBeleg, ausgabeBeleg)));
}

module.exports = {
  QUITTUNGSFELDER,
  tageslaufAusZeilen,
  SLOT_ERFOLG,
  SLOT_FEHLER,
  STATUS_ERFOLG,
  STATUS_FEHLER,
  STATUS_INCOMPLETE,
  paketstatus,
  AUSLOESER_MORGENLAUF,
  AUSLOESER_NACHLAUF,
  AUSLOESER_LESEPFAD,
  laufId,
  inhaltsSignatur,
  quittung,
  ausZeile,
  ladeErfolg,
  ladeFehler,
  ladeTageslauf,
  ladeTageslaeufe,
  ladeLetztenErfolg,
  qualifiziereFensterCheckpoint,
  fensterFuerMorgen,
  schreibeQuittung,
  istWiederholung
};
