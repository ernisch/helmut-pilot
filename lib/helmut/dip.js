"use strict";

// Anbindung an das offizielle Bundestags-DIP (Dokumentations- und Informationssystem
// fuer Parlamentsmaterialien). Liefert strukturierte Drucksachen (Gesetzentwuerfe,
// Antraege, Anfragen, Antworten) der aktuellen Wahlperiode, gefiltert nach dem
// Mandatsprofil (Ausschuss + Schwerpunktthemen).
//
// DSGVO: ausschliesslich oeffentliche, amtliche Parlamentsdokumente — keine
// Buerger-Personendaten. Kostenlos. Nur aktiv, wenn DIP_API_KEY gesetzt ist.

const DIP_BASE = "https://search.dip.bundestag.de/api/v1";
const { publikationsdatum } = require("./quellen-zeitvertrag");
const { parliamentTypeOf } = require("./config");
const Bezug = require("./dip-bezug");
const { protokollFehler } = require("./redact");
const Reden = require("./dip-reden");

function mandatZulaessig(profile) {
  return Boolean(profile && parliamentTypeOf(profile) === "Bundestag");
}

function dipApiKey() {
  return process.env.DIP_API_KEY || "";
}

function isDipEnabled(env = process.env) {
  return Boolean(env.DIP_API_KEY);
}

function currentWahlperiode() {
  return process.env.DIP_WAHLPERIODE || "21";
}

// Diagnoseangaben bleiben im Abrufpfad und werden nie Teil des Artikels.
const feldDiagnosen = new WeakMap();
const ausgelasseneEingaenge = new WeakMap();
const ausschussstaende = new WeakMap();
const DIAGNOSE_LIMIT = 12;
// Seiten zu je 100 Vorgangspositionen für 21 Tage. Reicht das nicht, gibt es keinen Ausschussstand.
const UEBERWEISUNG_SEITEN = 15;
function dokumentId(doc) {
  const id = doc?.id;
  return (typeof id === "string" || Number.isSafeInteger(id)) && /^\d{1,20}$/.test(String(id)) ? String(id) : null;
}

// --- Normalisierung einer DIP-Drucksache in ein Helmut-freundliches Format ---
function cleanDipTitle(raw) {
  // DIP-Antworttitel beginnen mit "auf die Kleine Anfrage\r\n- Drucksache X -\r\nEigentlicher Titel"
  // Wir extrahieren nur den eigentlichen Titel nach dem Drucksache-Verweis.
  const cleaned = raw.replace(/\r\n/g, " ").replace(/\r|\n/g, " ").trim();
  const match = cleaned.match(/(?:Drucksache\s+[\d/]+\s*-\s*)(.+)/i);
  if (match) return match[1].trim();
  // Fallback: "auf die Kleine Anfrage"-Prefix entfernen
  return cleaned.replace(/^auf die\s+\S+\s+Anfrage\s*/i, "").trim() || cleaned;
}

function normalizeDrucksache(doc) {
  if (!doc || !doc.titel) return null;
  const urheber = Array.isArray(doc.urheber)
    ? doc.urheber.map((u) => u && (u.titel || u.bezeichnung)).filter(Boolean)
    : [];
  const ressort = Array.isArray(doc.ressort)
    ? doc.ressort.map((r) => r && r.titel).filter(Boolean)
    : [];
  const normalized = {
    id: String(doc.id || ""),
    type: doc.drucksachetyp || doc.dokumentart || "Drucksache",
    title: cleanDipTitle(String(doc.titel || "")),
    date: publikationsdatum(doc.datum)?.original || null,
    url: (doc.fundstelle && doc.fundstelle.pdf_url) || (doc.id ? `https://dip.bundestag.de/drucksache/-/${doc.id}` : ""),
    urheber,
    ressort,
    wahlperiode: doc.wahlperiode || null,
    source: "dip"
  };
  const quellfelder = require("./dip-quellfelder").neu(doc, normalized,
    diagnose => feldDiagnosen.set(normalized, diagnose));
  if (quellfelder) normalized.dipQuellfelder = quellfelder;
  return normalized;
}

function normalisiereQueueEingang(doc, beiAblehnung, phase = "normalisierung") {
  const Q = require("./dip-quellfelder");
  let diagnose;
  try {
    const normalisiert = normalizeDrucksache(doc);
    if (normalisiert) return normalisiert;
    const objekt = doc !== null && typeof doc === "object" && !Array.isArray(doc);
    const typ = doc === null ? "null" : Array.isArray(doc) ? "array" : typeof doc;
    diagnose = objekt ? Q.diagnose(phase, "titel",
      doc.titel == null || doc.titel === "" ? "titel-fehlt" : "text-erwartet", { typ: typeof doc.titel })
      : Q.diagnose(phase, "dokument", "objekt-erwartet", { typ });
  } catch {
    diagnose = Q.diagnose(phase, "dokument", "abbildung-fehlgeschlagen");
  }
  beiAblehnung(doc, diagnose);
  return null;
}

// --- Relevanzfilter nach Mandatsprofil (Stichwortabgleich) ---
function profileTerms(profile = {}) {
  const raw = [
    profile.committee,
    ...(profile.committees || []),
    ...(profile.deputyCommittees || []),
    ...(profile.stellvertretende_ausschuesse || []),
    ...(profile.focusTopics || []),
    ...(profile.reportingTopics || [])
  ];
  const terms = [];
  raw.forEach((value) => {
    const term = String(value || "").toLowerCase().trim();
    if (term.length >= 3 && !terms.includes(term)) terms.push(term);
  });
  return terms;
}

function filterForProfile(items, profile, limit = 12) {
  const terms = profileTerms(profile);
  if (!terms.length) return [];
  const seen = new Set();
  const matched = [];
  for (const item of items) {
    if (!item || seen.has(item.id)) continue;
    const haystack = `${item.title} ${(item.urheber || []).join(" ")} ${(item.ressort || []).join(" ")}`.toLowerCase();
    if (!terms.some((term) => haystack.includes(term))) continue;
    seen.add(item.id);
    matched.push(item);
  }
  // Neueste zuerst
  matched.sort((a, b) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime());
  return matched.slice(0, limit);
}

// --- Abruf (mit kurzem In-Memory-Cache, schont die API/Rate-Limits) ---
let cache = { at: 0, items: [] };
const CACHE_TTL_MS = Number(process.env.DIP_CACHE_MS || 30 * 60 * 1000);

async function fetchRecentDrucksachen({ sinceDays = 21, maxPages = 4 } = {}) {
  if (!isDipEnabled()) return [];
  if (typeof fetch !== "function") return [];
  const start = new Date(Date.now() - sinceDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const all = [];
  let cursor = null;
  let lastCursor = null;
  try {
    for (let page = 0; page < maxPages; page += 1) {
      const params = new URLSearchParams({
        apikey: dipApiKey(),
        "f.wahlperiode": currentWahlperiode(),
        "f.datum.start": start,
        format: "json"
      });
      if (cursor) params.set("cursor", cursor);
      const response = await fetch(`${DIP_BASE}/drucksache?${params.toString()}`);
      if (!response.ok) {
        console.error("DIP fetch failed", response.status);
        break;
      }
      const data = await response.json();
      const docs = (data.documents || []).map(normalizeDrucksache).filter(Boolean);
      all.push(...docs);
      cursor = data.cursor;
      // DIP gibt denselben Cursor zurueck, wenn keine weiteren Seiten folgen.
      if (!cursor || cursor === lastCursor || docs.length === 0) break;
      lastCursor = cursor;
    }
  } catch (error) {
    // SICHERHEIT: nur die Fehlermeldung loggen, nicht das volle Error-/Request-Objekt
    // (das je nach fetch-Implementierung die aufgerufene URL inkl. apikey-Query-Param
    // enthalten kann) — konsistent mit dem HTTP-Status-Zweig direkt darueber.
    console.error("DIP fetch error", protokollFehler(error));
  }
  return all;
}

async function getAllRecent() {
  if (cache.items.length && Date.now() - cache.at < CACHE_TTL_MS) return cache.items;
  const items = await fetchRecentDrucksachen({});
  if (items.length) cache = { at: Date.now(), items };
  return cache.items;
}

// Hauptfunktion fuer den Server: relevante Vorgaenge fuer ein Mandat.
async function getRelevantParliamentaryItems(profile) {
  if (!isDipEnabled() || !mandatZulaessig(profile)) return { enabled: false, items: [] };
  const all = await getAllRecent();
  return { enabled: true, total: all.length, items: filterForProfile(all, profile) };
}

// Der API-Weg bleibt vom RSS-Crawl getrennt, benutzt aber denselben Sourcejob.
// Nur die vorhandene feste Katalogfreigabe darf ihn oeffnen.
function quellenwegAktiv(katalog) {
  const rows = katalog?.retrievalPaths?.filter(p => p?.id === "rp-dip") || [];
  const p = rows[0];
  return rows.length === 1 && p.legacy_source_id === "dip" && p.publisher_id === "publisher-dip.bundestag.de"
    && p.method === "api" && p.parser === "dip-json" && p.url === DIP_BASE
    && p.status === "healthy" && p.activation_mode === "always_on";
}

// Amtliche Felder nur bei freigegebenem Weg UND eigenem Fund, sonst null.
function gebundeneFelder(doc, katalog, fundstellen) {
  if (!quellenwegAktiv(katalog)) return null;
  const b = require("./dip-quellfelder").lese(doc);
  if (!b || !fundstellen.some(f => f.raw_document_id === doc.id && f.source_id === "dip"
    && f.retrieval_path_id === "rp-dip" && f.original_url === b.bindung.url)) return null;
  return b;
}

function dokumentSichtbar(doc, profile, katalog, fundstellen) {
  const b = gebundeneFelder(doc, katalog, fundstellen);
  return dokumentPasstZumMandat(b, profile)
    || Boolean(b && mandatZulaessig(profile) && Bezug.auszugPasst(doc.summary, profile));
}

// Profile, deren Themen sich pruefen lassen. Leer heisst "nicht entscheidbar":
// ohne Bundestagsmandat oder ohne hinterlegte Themen folgt nie "kein Thema".
function themenpruefbareProfile(profile) {
  const mandate = (profile || []).filter(mandatZulaessig);
  return mandate.every(p => profileTerms(p).length) ? mandate : [];
}

// Im Originaltext zaehlt ein Thema am WORTANFANG: "Mindestlohns", "Renten" und
// "Arbeitsverbote" treffen, "Mitarbeiter" fuer "arbeit" nicht. Im Zweifel eher ein
// Vorgang zu viel in der Auswertung als ein uebersehener.
function textPasstZumMandat(text, profile) {
  return mandatZulaessig(profile) && (Bezug.auszugPasst(text, profile) || themaImText(text, profile));
}
function themaImText(text, profile) {
  // PDF-Zeilentrennung ("Sprachkur - sen") vor dem Vergleich zusammenziehen.
  const woerter = t => " " + (String(t || "").normalize("NFC").toLowerCase()
    .replace(/(\p{Ll}) ?- (?!und |oder |bzw)(?=\p{Ll})/gu, "$1").match(/[\p{L}\p{N}]+/gu) || []).join(" ");
  const inhalt = woerter(text);
  return profileTerms(profile).some(term => woerter(term).trim() && inhalt.includes(woerter(term)));
}

function dokumentPasstZumMandat(b, profile) {
  if (!b || !mandatZulaessig(profile)) return false;
  // Rede: eigene Person oder ein Profilthema in Schlagwort und Vorgangstitel laut DIP.
  if (b.rede) return require("./reden-plaetze").gehoert({ redner: b.rede.redner, mitgliedId: require("./dip-quellfelder").redeMitglied(b.rede) }, profile)
    || themaImText(Reden.themenfeld({ schlagworte: b.rede.schlagworte, vorgaenge: b.vorgangsbezug }), profile);
  // Nur validierte oeffentliche Originalfelder, niemals Jobtenant oder Freitext.
  return filterForProfile([{ id: b.dokumentId, title: b.bindung.titel, date: b.datum,
    urheber: (b.urheber || []).map(u => u.titel || u.bezeichnung).filter(Boolean),
    ressort: (b.ressort || []).map(r => r.titel).filter(Boolean) }], profile).length === 1;
}

// Begrenzte Wiederanbindung fuer den regulären Queuepfad. Der alte App-Leser
// bleibt unveraendert; nur vollstaendig bestaetigte Queueantworten sind cachebar.
async function getQueueDocuments(profile, { deadlineMs, now = Date.now, env = process.env,
  fetch: request = globalThis.fetch, klassen = null, slot = null, anbieterDeps = {}, personen = null } = {}) {
  const zeitFehler = () => Object.assign(new Error("dip-zeitbudget"), { code: "DIP_TIME_BUDGET" });
  if (!isDipEnabled(env)) throw new Error("dip-zugang-fehlt");
  if (typeof request !== "function") throw new Error("dip-transport-fehlt");
  const abrufBeginn = now();
  if (!Number.isFinite(deadlineMs) || deadlineMs <= abrufBeginn) throw zeitFehler();
  const wahlperiode = env.DIP_WAHLPERIODE || "21";
  const start = new Date(abrufBeginn - 21 * 86400000).toISOString().slice(0, 10);
  const cached = cache.queue === true && cache.start === start && cache.wahlperiode === wahlperiode
    && cache.items.length && abrufBeginn - cache.at >= 0 && abrufBeginn - cache.at < CACHE_TTL_MS;
  const A = require("./anbieter-steuerung"), all = cached ? cache.items : [];
  const abgewiesen = [];
  let weitereAbweisungen = 0;
  function sammleAbweisung(seite, position) {
    return (doc, diagnose) => {
      if (abgewiesen.length >= DIAGNOSE_LIMIT) weitereAbweisungen++;
      else abgewiesen.push({ dipDokumentId: dokumentId(doc), diagnose, seite, position });
    };
  }
  if (!A.steuerungAktiv(env)) throw Object.assign(new Error("dip-anbietersteuerung-nicht-aktiv"), {
    code: "DIP_ANBIETERSTEUERUNG_INAKTIV"
  });
  const wache = A.starteLeaseWache({ klassen, klasse: "quellenabruf", slot, deps: anbieterDeps });
  const leaseFehler = () => Object.assign(new Error("dip-lease-verloren"), {
    anbieterVertagung: { grund: "klassen-lease-verloren", wartenMs: 5000 } });
  // Ein bewachter Abruf einer DIP-Liste: Anbietergrenze, Lease, Frist, Antwortgröße.
  async function leseSeite(pfad, params, bis = deadlineMs) {
    if (wache.verloren()) throw leaseFehler();
    if (bis <= now()) throw zeitFehler();
    const bereich = { ...A.anbieterAusUrl(DIP_BASE), klasse: "quellenabruf", env, deps: anbieterDeps };
    const admission = await A.reserviere(bereich);
    if (!admission.erlaubt) throw Object.assign(new Error("dip-anbietergrenze"), {
      anbieterVertagung: { vorAbruf: true, grund: admission.grund, wartenMs: admission.wartenMs } });
    if (bis <= now()) throw zeitFehler();
    if (wache.verloren()) throw leaseFehler();
    const controller = new AbortController();
    const timeoutMs = Math.min(12000, Number(env.CRAWLER_TIMEOUT_MS) || 7000), restMs = bis - now();
    const limit = Math.min(timeoutMs, restMs);
    if (!(limit > 0)) throw zeitFehler();
    const timer = setTimeout(() => controller.abort(restMs <= timeoutMs ? zeitFehler() : undefined), limit);
    let reader, response;
    try {
      // Bereits im vorhandenen DIP-Faktenleser verwendete Headerauthentifizierung.
      // Kein API-Key in URL, Fehlertext, Queuepayload oder Anbieterjournal.
      response = await request(DIP_BASE + pfad + "?" + params, {
        headers: { Authorization: "ApiKey " + env.DIP_API_KEY, Accept: "application/json" },
        redirect: "error", signal: AbortSignal.any([controller.signal, wache.signal])
      });
      if (!response.ok) throw new Error("dip-http-" + Number(response.status));
      if (!/application\/json/i.test(response.headers.get("content-type") || "")) throw new Error("dip-antworttyp");
      reader = response.body.getReader();
      const chunks = []; let size = 0;
      const max = Math.min(10 * 1024 * 1024, Number(env.HELMUT_CRAWL_MAX_RESPONSE_BYTES) || 10 * 1024 * 1024);
      if (!(max > 0)) throw new Error("dip-antwortgrenze");
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        size += value.byteLength;
        if (size > max) throw new Error("dip-antwortgrenze");
        chunks.push(Buffer.from(value));
      }
      const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
      if (!data || !Array.isArray(data.documents) || (data.cursor != null && typeof data.cursor !== "string"))
        throw new Error("dip-antwortvertrag");
      await A.melde({ ...bereich, ok: true });
      return data;
    } catch (error) {
      if (wache.verloren()) throw leaseFehler();
      if (bis <= now() || controller.signal.reason?.code === "DIP_TIME_BUDGET") throw zeitFehler();
      const anbieterFehler = controller.signal.aborted || A.istAnbieterFehler(error) || A.istAnbieterFehler(error?.cause);
      const reason = controller.signal.aborted ? "dip-abruf-timeout"
        : /^dip-[a-z0-9-]+$/.test(error?.message || "") ? error.message : "dip-abruf-fehlgeschlagen";
      await A.melde({ ...bereich, ok: !anbieterFehler, grund: reason }).catch(() => ({}));
      throw new Error(reason);
    } finally {
      controller.abort(); clearTimeout(timer);
      if (reader) await reader.cancel().catch(() => {});
      else if (response?.body) await response.body.cancel().catch(() => {});
    }
  }
  // Reine Zusätze: Ein Fehler wird gemeldet und lässt den regulären Abruf bestehen.
  const zusatzBis = deadlineMs - 5000;
  async function zusatz(name, arbeit) {
    try { return await arbeit(); }
    catch (fehler) {
      if (wache.verloren()) throw leaseFehler();
      console.warn(`[dip-${name}] unvollständig:`, /^dip-[a-z0-9-]+$/.test(fehler?.message || "") ? fehler.message : "dip-zusatz-fehlgeschlagen");
      return null;
    }
  }
  // Folgeseiten bis zum gleichbleibenden Cursor. Gelesenes bleibt bei einem späteren Fehler nutzbar.
  const vollstaendigGelesen = new Set();
  async function leseListe(name, pfad, filter, maxSeiten) {
    const dokumente = [];
    let cursor = null, offen = true, gesamt = null;
    await zusatz(name, async () => {
      for (let seite = 0; seite < maxSeiten && offen; seite++) {
        const params = new URLSearchParams([...filter, ["format", "json"], ...(cursor ? [["cursor", cursor]] : [])]);
        const data = await leseSeite(pfad, params, zusatzBis);
        dokumente.push(...data.documents);
        offen = Boolean(data.documents.length && data.cursor && data.cursor !== cursor
          && !(Number.isSafeInteger(data.numFound) && dokumente.length >= data.numFound));
        cursor = data.cursor;
        // Ohne Gesamtzahl auf jeder Seite ist nichts belegt.
        gesamt = Number.isSafeInteger(data.numFound) && data.numFound >= 0 && !Number.isNaN(gesamt)
          ? Math.max(gesamt ?? 0, data.numFound) : NaN;
      }
      if (offen) throw new Error("dip-seitengrenze");
      // Leere Folgeseite, stehender Cursor oder widersprüchliche Gesamtzahl: nicht belegt. Doppelte zählen einmal.
      if (!(new Set(dokumente.map(d => d?.id).filter(id => id != null).map(String)).size === gesamt))
        throw new Error("dip-liste-unvollstaendig");
      vollstaendigGelesen.add(name);
    });
    return dokumente;
  }
  // Drucksachen, die an einen Ausschuss eines Mandats überwiesen wurden oder an denen
  // die Person beteiligt ist. Beides steht in keinem Titel und fiel bisher heraus.
  const ziele = [].concat(profile).filter(mandatZulaessig);
  const zeitraum = [["f.wahlperiode", wahlperiode], ["f.datum.start", start], ["f.zuordnung", "BT"]];
  let personenAktivitaeten = [], personJeZiel = [], ueberwiesen = null;
  async function ergaenzeBezuege(auswahl) {
    const nummer = require("./dip-terminnachladung").nummerAusUrl;
    const positionen = ziele.some(Bezug.hatAusschuss)
      ? await leseListe("ueberweisung", "/vorgangsposition", zeitraum, UEBERWEISUNG_SEITEN) : [];
    const aktuell = Bezug.auswertbar(positionen, abrufBeginn);
    ueberwiesen = Bezug.ueberweisungen(aktuell);
    if (aktuell.length < positionen.length) console.warn("[dip-ueberweisung] außerhalb des Auswertungsfensters:", positionen.length - aktuell.length);
    // Der Kopf nennt weiter alle Überweisungen, sonst entstünde allein durch Zeitablauf eine neue Fassung.
    const kopfJeNummer = Bezug.ueberweisungen(positionen).jeNummer;
    const { jeNummer, ohneNummer } = ueberwiesen;
    const unklar = ueberwiesen.nichtZuordenbar;
    if (unklar.length) console.warn(`[dip-ueberweisung] nicht zuordenbar (${unklar.length}), kein Ausschussstand:`, unklar.slice(0, 10).join("; "));
    if (ohneNummer) console.warn("[dip-ueberweisung] ohne zuordenbare Drucksache:", ohneNummer);
    const namen = ziele.map(p => personen?.get(String(p.id)) || "");
    const gesucht = [...new Set(namen.filter(Boolean))];
    let ids = new Map(), jePerson = new Map();
    if (gesucht.length) await zusatz("person", async () => {
      ids = Bezug.personenIds(gesucht, await leseSeite("/person", new URLSearchParams([
        ["f.wahlperiode", wahlperiode], ...gesucht.map(n => ["f.person", Bezug.suchbegriff(n)]), ["format", "json"]]), zusatzBis), wahlperiode);
      if (ids.size < gesucht.length) console.warn("[dip-person] nicht eindeutig zugeordnet:", gesucht.length - ids.size);
      if (!ids.size) return;
      personenAktivitaeten = await leseListe("aktivitaet", "/aktivitaet",
        [...zeitraum, ...[...ids.values()].map(id => ["f.person_id", id])], 3);
      jePerson = Bezug.aktivitaetsNummern(personenAktivitaeten, ids.values());
    });
    personJeZiel = namen.map(n => ids.get(n) || null);
    const ueberwieseneJeZiel = ziele.map(p => Bezug.nummernFuerProfil(jeNummer, p));
    const personJe = namen.map(n => [...(jePerson.get(ids.get(n)) || [])]);
    const verfuegbar = new Map([...all, ...auswahl].map(d => [nummer(d.url), d]));
    const offen = (listen, hoechstens) => [...new Set(listen.flatMap(l => l.slice(0, hoechstens)))].filter(n => !verfuegbar.has(n));
    // Eine überwiesene Vorlage ist oft Wochen älter als ihre Überweisung. Hier zählt der
    // Überweisungstag, deshalb gilt für sie kein Datumsfenster der Drucksache.
    const ueberwiesenOffen = offen(ueberwieseneJeZiel, Bezug.UEBERWEISUNGEN_JE_PROFIL);
    const abrufe = [];
    for (let i = 0; i < ueberwiesenOffen.length; i += 50) abrufe.push([zeitraum.filter(([k]) => k !== "f.datum.start"), ueberwiesenOffen.slice(i, i + 50)]);
    // Beim Personenbezug bleibt das Fenster: Älteres wird nicht mehr ausgewertet.
    const personOffen = offen(personJe, 50).filter(n => !ueberwiesenOffen.includes(n)).slice(0, 50);
    if (personOffen.length) abrufe.push([zeitraum, personOffen]);
    for (const [filter, nummern] of abrufe) {
      const docs = await leseListe("bezug", "/drucksache", [...filter, ...nummern.map(n => ["f.dokumentnummer", n])], 1);
      docs.forEach((doc, position) => {
        const d = normalisiereQueueEingang(doc, sammleAbweisung("bezug", position), "bezug");
        if (d && nummern.includes(nummer(d.url))) verfuegbar.set(nummer(d.url), d);
      });
    }
    const gewaehlt = new Map(auswahl.map(d => [d.id, d]));
    for (const [listen, hoechstens] of [[ueberwieseneJeZiel, Bezug.UEBERWEISUNGEN_JE_PROFIL], [personJe, Bezug.JE_PROFIL]])
      for (const liste of listen) liste.map(n => verfuegbar.get(n)).filter(d => d && !gewaehlt.has(d.id)).slice(0, hoechstens)
        .forEach(d => gewaehlt.set(d.id, d));
    return [...gewaehlt.values()].map(d => {
      const text = Bezug.ueberweisungstext(kopfJeNummer.get(nummer(d.url)));
      return text ? erweitert(d, { ueberweisung: text }) : d;
    });
  }
  // Die Basisliste liegt im Cache und bleibt unverändert.
  function erweitert(doc, felder) {
    const kopie = { ...doc, ...felder };
    if (feldDiagnosen.has(doc)) feldDiagnosen.set(kopie, feldDiagnosen.get(doc));
    return kopie;
  }
  // Amtlicher Text direkt aus der API. Das PDF erscheint oft erst Tage nach der
  // Erfassung und bleibt der Rückfall für Dokumente, die hier ohne Text bleiben.
  async function ergaenzeText(auswahl) {
    const V = require("./dip-volltext");
    if (!V.aktiv(env) || !auswahl.length) return auswahl;
    const texte = new Map(), stapel = [];
    for (let i = 0; i < auswahl.length; i += 10) stapel.push(auswahl.slice(i, i + 10));
    await zusatz("text", async () => {
      while (stapel.length) {
        const teil = stapel.shift();
        let data;
        try {
          data = await leseSeite("/drucksache-text", new URLSearchParams([...teil.map(d => ["f.id", d.id]), ["format", "json"]]), zusatzBis);
        } catch (fehler) {
          // Ein sehr großes Dokument darf die übrigen nicht mitreißen.
          if (fehler?.message !== "dip-antwortgrenze") throw fehler;
          if (teil.length > 1) stapel.push(teil.slice(0, teil.length >> 1), teil.slice(teil.length >> 1));
          continue;
        }
        for (const doc of data.documents) {
          const ziel = teil.find(d => d.id === String(doc?.id) && d.url === doc.fundstelle?.pdf_url);
          const auszug = ziel && V.auszugAus(doc.text);
          if (auszug?.ok) texte.set(ziel.id, auszug);
        }
      }
    });
    if (texte.size < auswahl.length)
      console.warn("[dip-text]", JSON.stringify({ dokumente: auswahl.length, mitText: texte.size }));
    return auswahl.map(d => texte.has(d.id) ? erweitert(d, { volltext: texte.get(d.id) }) : d);
  }
  // Reden der Person und Reden zu den Profilthemen als eigene Dokumente. Der Text stammt
  // nur aus der DIP-Textliste. Ohne eindeutige Textstelle entsteht kein Dokument.
  async function leseReden() {
    const V = require("./dip-volltext");
    if (!Reden.aktiv(env) || !V.aktiv(env) || !ziele.length) return [];
    let themen = [];
    if (ziele.some(p => profileTerms(p).length)) {
      const nummern = (await leseListe("protokoll", "/plenarprotokoll", zeitraum, 1))
        .filter(p => p?.herausgeber === "BT" && /^\d{1,2}\/[1-9]\d{0,3}$/.test(p.dokumentnummer || "") && /^\d{4}-\d{2}-\d{2}$/.test(p.datum || ""))
        .sort((a, b) => b.datum.localeCompare(a.datum) || Number(b.dokumentnummer.split("/")[1]) - Number(a.dokumentnummer.split("/")[1]))
        .map(p => p.dokumentnummer).slice(0, Reden.THEMEN_PROTOKOLLE);
      if (nummern.length) themen = await leseListe("reden", "/aktivitaet",
        [...zeitraum, ["f.dokumentart", Reden.ART], ...nummern.map(n => ["f.dokumentnummer", n])], 12);
    }
    const alle = [...new Map([...personenAktivitaeten, ...themen].filter(a => a?.dokumentart === Reden.ART)
      .map(a => [String(a.id), a])).values()];
    const reden = alle.map(Reden.ausAktivitaet).filter(Boolean).sort(Reden.neuesteZuerst);
    // Je Profil zuerst die eigenen Reden, dann die zu den Themen, reihum statt Profil für Profil.
    const listen = ziele.flatMap((p, i) => [reden.filter(r => r.personId === personJeZiel[i]).slice(0, Reden.JE_PROFIL)])
      .concat(ziele.map((p, i) => reden.filter(r => r.personId !== personJeZiel[i] && themaImText(Reden.themenfeld(r), p)).slice(0, Reden.JE_PROFIL)));
    const gewaehlt = new Map(listen.flat().map(r => [r.id, r]));
    if (!gewaehlt.size) return [];
    // Von wem eine Rede ist, belegt die Personenkennung. Welches Bundestagsmitglied so heißt, sagt /person für alle
    // gewählten Redner, unabhängig davon, wer Helmut nutzt. Ohne diese Antwort warten die Reden auf den nächsten Abruf,
    // weil ein gespeicherter Beleg nicht nachgebessert wird.
    const jeProtokoll = new Map();
    for (const r of gewaehlt.values()) jeProtokoll.set(r.protokollId, [...(jeProtokoll.get(r.protokollId) || []), r]);
    const gruppen = [...jeProtokoll].slice(0, Reden.MAX_PROTOKOLLE), lesbar = gruppen.flatMap(([, gruppe]) => gruppe);
    const redner = [...new Set(lesbar.map(r => r.redner))];
    for (let i = 0; i < redner.length; i += Reden.NAMEN_JE_ABRUF) {
      const block = redner.slice(i, i + Reden.NAMEN_JE_ABRUF);
      vollstaendigGelesen.delete("redner");
      const gefunden = await leseListe("redner", "/person", [["f.wahlperiode", wahlperiode],
        ...[...new Set(block.map(Bezug.suchbegriff))].map(name => ["f.person", name])], 5);
      if (!vollstaendigGelesen.has("redner")) return [];
      // `leseListe` zählt Doppelte einmal. Hier müssen sie ebenso zusammenfallen, sonst gälte eine Person als zwei.
      const personenListe = [...new Map(gefunden.map(p => [String(p?.id), p])).values()];
      const mitglieder = Bezug.personenIds(block, { numFound: personenListe.length, documents: personenListe }, wahlperiode);
      for (const r of lesbar) if (block.includes(r.redner)) r.mitgliedId = mitglieder.get(r.redner) || null;
    }
    const dokumente = [];
    await zusatz("redetext", async () => {
      for (const [protokollId, gruppe] of gruppen) {
        const data = await leseSeite("/plenarprotokoll-text", new URLSearchParams([["f.id", protokollId], ["format", "json"]]), zusatzBis);
        const p = data.documents.find(d => String(d?.id) === protokollId && d.dokumentnummer === gruppe[0].protokoll);
        const meldungen = p ? Reden.wortmeldungen(p.text) : [];
        for (const r of gruppe) {
          const text = Reden.schneide(r, meldungen, alle);
          const d = text && Reden.dokument(r, V.auszugAus(text));
          if (d) dokumente.push(d);
        }
      }
    });
    if (dokumente.length < gewaehlt.size)
      console.warn("[dip-redetext]", JSON.stringify({ reden: gewaehlt.size, mitText: dokumente.length }));
    return dokumente;
  }
  try {
  if (!cached) {
  let cursor = null;
  for (let page = 0; page < 4; page++) {
    const params = new URLSearchParams({ "f.wahlperiode": wahlperiode, "f.datum.start": start, format: "json" });
    if (cursor) params.set("cursor", cursor);
    const data = await leseSeite("/drucksache", params);
    const docs = data.documents.map((doc, position) => normalisiereQueueEingang(doc,
      sammleAbweisung(page, position))).filter(Boolean);
    all.push(...docs);
    if (!data.cursor || data.cursor === cursor) break;
    cursor = data.cursor;
  }
  }
  const basisVollstaendig = !abgewiesen.length && !weitereAbweisungen;
  if (wache.verloren()) throw leaseFehler();
  if (deadlineMs <= now()) throw zeitFehler();
  // Die amtliche Antwort ist mandatsneutral. Die Auswahl bleibt die
  // Vereinigungsmenge der bestehenden, einzeln begrenzten Profilfilter.
  let selected = Array.isArray(profile)
    ? [...new Map(profile.flatMap(p => filterForProfile(all, p)).map(d => [d.id, d])).values()]
    : filterForProfile(all, profile);
  // Derselbe regulaere Sourcejob und dieselben Anbieter-/Lease-/Zeitgrenzen.
  // Nur strukturierte oeffentliche Angaben; kein neuer Artikel- oder Modelllauf.
  await require("./dip-beratungsstand").aktualisiere(selected,{ env,now,deadlineMs,
    pruefeAuftrag:()=>{ if(wache.verloren()) throw leaseFehler(); if(deadlineMs<=now()) throw zeitFehler(); },
    fetch:async (url,options) => {
      if (wache.verloren() || deadlineMs<=now()) throw zeitFehler();
      const bereich={ ...A.anbieterAusUrl(DIP_BASE),klasse:"quellenabruf",env,deps:anbieterDeps };
      const admission=await A.reserviere(bereich);
      if (!admission.erlaubt || wache.verloren() || deadlineMs<=now()) throw zeitFehler();
      try {
        const response=await request(url,{ ...options,signal:AbortSignal.any([options.signal,wache.signal]) });
        await A.melde({ ...bereich,ok:response.ok,grund:response.ok ? undefined : "dip-stand-http" });
        return response;
      } catch { await A.melde({ ...bereich,ok:false,grund:"dip-stand-transport" }).catch(()=>({})); throw new Error("dip-stand-transport"); }
    } });
  if (wache.verloren()) throw leaseFehler();
  if (deadlineMs<=now()) throw zeitFehler();

  // TERMINBEZUG (Befund 30.11.2026): Die amtlichen Tagesordnungen verweisen auf
  // Drucksachen ausserhalb des 21-Tage-Fensters. Maximal MAX davon gezielt nachladen,
  // damit ein belegter Tagesanlass entstehen kann. Reiner Zusatz: jeder Fehler bleibt
  // geloggt und bricht den regulaeren Abruf NICHT. Abschaltbar per
  // HELMUT_TERMINNACHLADUNG=off.
  // Der Cache enthaelt nur die Basisliste. Bei Wiederaufnahme entscheidet der
  // bestaetigte Bestand erneut, welche Termin-Drucksachen noch fehlen.
  // Ohne Nutzungsrechte an den Tagesordnungen gibt es keinen neuen Terminstand und damit nichts nachzuladen.
  const terminquellenErlaubt = () => require("./quellen-bundestag-termine").QUELLEN
    .some(q => require("./quellenrechte").quelleGesperrt(q) === null);
  if (String(env.HELMUT_TERMINNACHLADUNG || "on").trim().toLowerCase() !== "off" && terminquellenErlaubt()) {
    try {
      const N = require("./dip-terminnachladung");
      const S = require("./storage");
      const staende = await require("./parlamentsbelege-produkt").leseStaende({
        request: S.supabaseRequest, now });
      const Q = require("./dip-quellfelder");
      const geladen = N.vorhandeneNummern(selected.filter(d => d?.dipQuellfelder?.vorgangsbezug?.length).map(d => d.url));
      const nummern = N.nachladeReihenfolge(staende, { jetzt: new Date(now()), vorhanden: geladen, wahlperiode });
      const fehlend = [];
      for (let i = 0; i < nummern.length && fehlend.length < N.MAX && deadlineMs > now() && !wache.verloren(); i += 20) {
        const teil = nummern.slice(i, i + 20);
        const query = new URLSearchParams({ source_id: "eq.dip", limit: "20",
          select: "url,canonical_url,title,published_at,source_id,document_type,dip_quellfelder:raw->helmutDipQuellfelder",
          url: `in.(${teil.map(N.drucksachenUrl).join(",")})` });
        const bestand = await S.supabaseRequest(`/rest/v1/raw_documents?${query}`);
        if (!Array.isArray(bestand)) throw new Error("dip-terminbestand-nicht-pruefbar");
        const bestaetigt = N.vorhandeneNummern(bestand.filter(d => Q.lese(d)?.vorgangsbezug?.length).map(d => d.url));
        fehlend.push(...teil.filter(nr => !bestaetigt.has(nr)).slice(0, N.MAX - fehlend.length));
      }
      const bekannt = new Set(selected.map(d => d && d.id));
      for (const nummer of fehlend) {
        if (wache.verloren() || deadlineMs <= now()) break;
        const bereich = { ...A.anbieterAusUrl(DIP_BASE), klasse: "quellenabruf", env, deps: anbieterDeps };
        const admission = await A.reserviere(bereich);
        if (!admission.erlaubt) break;
        const params = new URLSearchParams({ "f.wahlperiode": wahlperiode,
          "f.dokumentnummer": nummer, format: "json" });
        const controller = new AbortController();
        const restMs = deadlineMs - now();
        if (!(restMs > 0)) break;
        const timer = setTimeout(() => controller.abort(), Math.min(12000, restMs));
        try {
          const response = await request(DIP_BASE + "/drucksache?" + params, {
            headers: { Authorization: "ApiKey " + env.DIP_API_KEY, Accept: "application/json" },
            redirect: "error", signal: AbortSignal.any([controller.signal, wache.signal])
          });
          if (!response.ok) throw new Error("dip-http-" + Number(response.status));
          const beiAblehnung = sammleAbweisung("terminnachladung", nummer);
          const doc = N.pruefeAntwort(await response.json(), nummer, beiAblehnung);
          if (!doc) throw new Error("dip-nachladung-vertrag");
          const normal = normalisiereQueueEingang(doc, beiAblehnung, "terminnachladung");
          if (normal && !bekannt.has(normal.id)) { bekannt.add(normal.id); selected.push(normal); }
          await A.melde({ ...bereich, ok: true }).catch(() => ({}));
        } catch { await A.melde({ ...bereich, ok: false, grund: "dip-nachladung-fehlgeschlagen" }).catch(() => ({})); }
        finally { controller.abort(); clearTimeout(timer); }
      }
    } catch (fehler) {
      console.error("[dip] Termin-Nachladung uebersprungen:", protokollFehler(fehler));
    }
  }

  if (wache.verloren()) throw leaseFehler();
  if (deadlineMs<=now()) throw zeitFehler();
  selected = await ergaenzeBezuege(selected);
  selected = await ergaenzeText(selected);
  selected = [...selected, ...await leseReden()];
  if (wache.verloren()) throw leaseFehler();
  if (deadlineMs <= now()) throw zeitFehler();
  if (weitereAbweisungen) abgewiesen.push({ diagnose: require("./dip-quellfelder").diagnose(
    "normalisierung", "antwort.documents", "diagnosegrenze", { weitere: weitereAbweisungen, grenze: DIAGNOSE_LIMIT }) });
  if (!cached && basisVollstaendig) cache = { at: now(), items: all, queue: true, start, wahlperiode };
  ausgelasseneEingaenge.set(selected, abgewiesen);
  const ausschussstand = Bezug.ausschussstand(ziele, ueberwiesen, vollstaendigGelesen.has("ueberweisung"),
    new Set(selected.filter(d => d.ueberweisung).map(d => require("./dip-terminnachladung").nummerAusUrl(d.url))));
  for (const { ausschuss, geliefert, ueberwiesen: alle } of ausschussstand)
    if (geliefert < alle) console.warn(`[dip-ueberweisung] ${ausschuss}: ${geliefert} von ${alle} überwiesenen Drucksachen geliefert`);
  ausschussstaende.set(selected, ausschussstand);
  return selected;
  } finally { wache.beenden(); }
}

module.exports = {
  isDipEnabled,
  normalizeDrucksache,
  quellfelderDiagnose: doc => feldDiagnosen.get(doc),
  queueAusschussstand: docs => ausschussstaende.get(docs) || [],
  ausgelasseneQueueEingaenge: docs => ausgelasseneEingaenge.get(docs) || [],
  filterForProfile,
  fetchRecentDrucksachen,
  getRelevantParliamentaryItems,
  mandatZulaessig, quellenwegAktiv, dokumentSichtbar, dokumentPasstZumMandat,
  gebundeneFelder, themenpruefbareProfile, textPasstZumMandat, getQueueDocuments
};
