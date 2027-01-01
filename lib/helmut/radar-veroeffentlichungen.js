"use strict";

const Radar = require("./radarState");
const Schutz = require("./publication-eligibility");
const { trustForSource } = require("./sourceSafety");
const { v1Sources } = require("./sources");
const { slug } = require("./matching");
const { quellenAusgabebelege } = require("./parlamentsbelege-produkt");
const { berlinTagKey } = require("./briefing-frische");
const { canonicalizeUrl, briefingArticleIdentity } = require("./dedup");
const { publikationsdatum } = require("./quellen-zeitvertrag");
const { parliamentTypeOf } = require("./config");
const { resolveProfilePackages } = require("./quellenarchitektur/profile-packages");
const { FACHPAKETE } = require("./quellenarchitektur/seeds/fach-parteiquellen");
const { classifyMethod } = require("./quellenarchitektur/model");
const { EIGENERWAEHNUNGSBELEG } = require("./briefing-bereichsvertrag");

const ANZEIGE_LIMIT = 3;
const LESE_LIMIT = 24;
const FENSTER_MS = 7 * 864e5;
// Die Aufrufer geben allen Lesungen zusammen zwei Sekunden. Die Fachoriginale enden vorher,
// damit eine langsame Sperrpruefung nicht auch die fertigen Partei- und Wahlkreismeldungen kostet.
const START_FRISTEN = { abrufMs: 1800, fachMs: 1700 };
const GESCHEITERT = new Set(["failed", "failed-final"]);
// Ort je Kennung der früheren regionalen Google-News-Suchen. Die Suchen sind entfernt (Abbauplan Schritt B); ihre
// gespeicherten Meldungen tragen die Kennung weiter. Entfällt mit Schritt H.
const ORT_NACH_ALTER_REGIONALSUCHE = new Map(Object.entries({
  niedersachsen: "Niedersachsen", salzgitter: "Salzgitter", wolfenbuttel: "Wolfenbüttel", braunschweig: "Braunschweig",
  goslar: "Goslar", peine: "Peine", helmstedt: "Helmstedt", hannover: "Hannover", hildesheim: "Hildesheim",
  wolfsburg: "Wolfsburg", harz: "Harz", "baden-wurttemberg": "Baden-Württemberg", bayern: "Bayern", berlin: "Berlin",
  brandenburg: "Brandenburg", bremen: "Bremen", hamburg: "Hamburg", hessen: "Hessen",
  "mecklenburg-vorpommern": "Mecklenburg-Vorpommern", "nordrhein-westfalen": "Nordrhein-Westfalen",
  "rheinland-pfalz": "Rheinland-Pfalz", saarland: "Saarland", sachsen: "Sachsen", "sachsen-anhalt": "Sachsen-Anhalt",
  "schleswig-holstein": "Schleswig-Holstein", thuringen: "Thüringen"
}).map(([teil, ort]) => [`region-${teil}-arbeit-soziales`, ort]));
// Die Anbieterzeit bestimmt weiterhin die Reihenfolge der gelesenen Karten.
// Bei Kalenderterminen gelangt sie nicht in das öffentliche Quellenfeld.
const kalenderSortierung = new WeakMap();

async function freigegebeneKarten(kandidaten, storage, policy) {
  if (!policy.hash) return kandidaten.map(k => k.karte);
  const belegt = kandidaten.filter(k => Array.isArray(k.links) && k.links.every(l =>
    l?.knowledge_objects?.id === l?.knowledge_object_id
    && typeof l?.knowledge_objects?.vorgang_id === "string" && l.knowledge_objects.vorgang_id));
  const kos = new Map(belegt.flatMap(k => k.links.map(l => [l.knowledge_object_id, l.knowledge_objects])));
  // Die Karte zeigt nur Überschrift, Datum und Link des Beitrags. Dessen Recht ist geprüft, der Text des Vorgangs erscheint nicht.
  const erlaubt = kos.size ? await Schutz.filterZurueckgestellte(storage, [...kos.values()], policy) : [];
  const ids = new Set(erlaubt.map(k => k.id));
  return belegt.filter(k => k.links.every(l => ids.has(l.knowledge_object_id))).map(k => k.karte);
}

async function lese(profile, { now, storage, meldeLeseluecke, fristen = START_FRISTEN }) {
  const { parties, constituencies } = Radar.radarProfileTerms(profile);
  // Dieselbe Klassifizierung wie der Quellenmotor: Direktfeeds tragen nicht
  // zwingend ein crawlMethod-Feld und ihr Feed steht teils nur in `url`.
  const parteiquellen = new Map(v1Sources
    .filter(q => ["party", "faction"].includes(q.type) && classifyMethod(q) === "rss")
    .map(q => [q.id, Radar.radarParteiQuellenursprung({ url: q.rssUrl || q.url }, parties)])
    .filter(([, ursprung]) => ursprung));
  const regionalquellen = new Map([...ORT_NACH_ALTER_REGIONALSUCHE]
    .filter(([, ort]) => constituencies.has(slug(ort))));
  const teilfehler = () => { meldeLeseluecke?.(); return []; };
  const listen = await Promise.all([
    leseQuellen(parteiquellen, { now, storage, parties, fristen }).catch(teilfehler),
    leseQuellen(regionalquellen, { now, storage, fristen }).catch(teilfehler),
    mitFrist(leseUnausgewerteteFachoriginale(profile, { now, storage, fristen }), fristen.fachMs).catch(teilfehler),
    // Zuletzt gestartet, damit die Hinweise den drei Meldungslisten keinen Datenbankplatz wegnehmen.
    mitFrist(require("./gdelt-hinweise").lese(profile, { now, storage, fristen }), fristen.fachMs).catch(teilfehler)
  ]);
  return listen.flat();
}

async function leseQuellen(quellen, { now, storage, parties, fristen }) {
  if (!quellen.size) return [];
  const regional = !parties;
  const policy = Schutz.current();
  const ende = now.getTime(), start = new Date(ende - FENSTER_MS);
  // Eine Analyse ändert nichts am Original. Bei aktiven Sperren zusätzlich
  // die vollständige Publikationsbindung verknüpfter Vorgänge prüfen.
  const verknuepfungen = policy.hash
    ? ",ko_document_links(knowledge_object_id,knowledge_objects(id,vorgang_id,best_source_url))" : "";
  const query = new URLSearchParams({
    select: "id,title,url,canonical_url,source_id,link_type,published_at,document_findings!inner(source_id,original_url,retrieval_path_id,link_type)"
      + (regional ? ",aufgeloester_fund:raw->>originalUrl" : "") + verknuepfungen,
    [regional ? "document_findings.source_id" : "source_id"]: `in.(${[...quellen.keys()].join(",")})`,
    link_type: "eq.direct",
    "document_findings.link_type": "eq.direct",
    published_at: `gte.${start.toISOString()}`,
    order: "published_at.desc,id.asc",
    limit: String(LESE_LIMIT)
  });
  query.append("published_at", `lte.${now.toISOString()}`);
  const docs = await storage.supabaseRequest("/rest/v1/raw_documents?" + query, { timeoutMs: fristen.abrufMs });
  Schutz.assertSame(policy);
  if (!Array.isArray(docs) || docs.length > LESE_LIMIT) throw new Error("radar-veroeffentlichungen-leseantwort");

  const kandidaten = docs.flatMap(doc => {
    const url = Radar.oeffnendeArtikelUrl(doc?.url);
    const title = typeof doc?.title === "string" ? doc.title.trim() : "";
    const zeit = Date.parse(doc?.published_at), identity = Schutz.identity(url);
    if (!identity || typeof doc.id !== "string" || !doc.id || !title || doc.link_type !== "direct"
      || !(zeit >= start.getTime() && zeit <= ende) || trustForSource({ url }) === "blockiert"
      || Schutz.held(null, [doc], policy) || !Array.isArray(doc.document_findings)) return [];
    const bezug = regional ? regionalBezug(doc, quellen, url, identity) : parteiBezug(doc, quellen, parties, url, identity);
    if (!bezug) return [];
    const karte = {
      id: "radar-veroeffentlichung-" + doc.id, documentId: doc.id, title, sourceUrl: url,
      publishedAt: new Date(zeit).toISOString(), linkType: doc.link_type, ...bezug
    };
    return [{ links: doc.ko_document_links, karte: bindeKalenderkarte(karte) }];
  });
  return freigegebeneKarten(kandidaten, storage, policy);
}

function mitFrist(lesung, ms) {
  let uhr;
  const frist = new Promise((_, ab) => { uhr = setTimeout(() => ab(new Error("radar-fachoriginale-zeitgrenze")), ms); });
  return Promise.race([lesung, frist]).finally(() => clearTimeout(uhr));
}

// Amtliche Themenfeeds des Bundestags fuer die Fachbereiche des Mandats.
function fachquellen(profile) {
  if (parliamentTypeOf(profile) !== "Bundestag") return new Map();
  const bedarf = new Set(resolveProfilePackages(profile).all);
  // Die alte Ausschusssuche steht nicht mehr im Katalog. Ihre gespeicherten amtlichen
  // Originale bleiben im Fenster sichtbar; entfällt mit Schritt H des Abbauplans.
  return new Map(FACHPAKETE.filter(p => p.ausschussKey && bedarf.has(p.key))
    .flatMap(p => [...(p.ausschussKey === "arbeit-soziales" ? ["ausschuss-arbeit-soziales"] : []),
      ...p.sourceIds.filter(id => /^bt-fach-/.test(id))].map(id => [id, p.name])));
}

// DAS ORIGINAL BLEIBT SICHTBAR, AUCH WENN DIE KI SCHEITERT (22.12.2026).
// Briefing und Lage entstehen nur aus ausgewerteten Vorgaengen. Ein amtlicher Artikel, dessen
// Auswertung endgueltig verworfen wurde, war fuer das Buero damit unsichtbar. Hier erscheint er
// mit Originaltitel und Link und dem Hinweis, dass die Auswertung fehlt. Es wird nichts
// zusammengefasst, eingeordnet oder datiert, was das Original nicht selbst belegt.
async function leseUnausgewerteteFachoriginale(profile, { now, storage, fristen }) {
  const quellen = fachquellen(profile);
  if (!quellen.size) return [];
  const policy = Schutz.current(), ende = now.getTime(), start = ende - FENSTER_MS;
  const query = new URLSearchParams({
    select: "id,title,url,link_type,published_at,created_at,document_findings!inner(source_id),"
      + "gescheitert:ko_document_links!inner(knowledge_objects!inner(understanding_status)),"
      + "ko_document_links(knowledge_object_id,knowledge_objects(id,vorgang_id,best_source_url,understanding_status))",
    "document_findings.source_id": `in.(${[...quellen.keys()].join(",")})`,
    "gescheitert.knowledge_objects.understanding_status": `in.(${[...GESCHEITERT].join(",")})`,
    link_type: "eq.direct",
    created_at: `gte.${new Date(start).toISOString()}`,
    order: "created_at.desc,id.asc",
    limit: String(LESE_LIMIT)
  });
  const docs = await storage.supabaseRequest("/rest/v1/raw_documents?" + query, { timeoutMs: fristen.abrufMs });
  Schutz.assertSame(policy);
  if (!Array.isArray(docs) || docs.length > LESE_LIMIT) throw new Error("radar-fachoriginale-leseantwort");
  const kandidaten = docs.flatMap(doc => {
    const url = Radar.oeffnendeArtikelUrl(doc?.url), links = doc?.ko_document_links;
    const title = typeof doc?.title === "string" ? doc.title.replace(/ - (?:DIP - Dokumentation.*|Deutscher Bundestag)$/, "").trim() : "";
    const gefunden = Date.parse(doc?.created_at), zeit = doc?.published_at == null ? null : Date.parse(doc.published_at);
    const bereich = doc?.document_findings?.map(f => quellen.get(f?.source_id)).find(Boolean);
    if (!url || typeof doc.id !== "string" || !doc.id || !bereich || doc.link_type !== "direct"
      // Kein Listenbruchstueck, kein Vorabvermerk und kein Video als Artikel ausgeben.
      // Tagesordnungen (resource/blob) haben mit `ausschussOriginale` einen eigenen Weg.
      || !/^[\p{Lu}\p{N}„"]/u.test(title) || /^Vorabfassung\b/.test(title)
      || !/^https:\/\/(?:www|dserver|dip)\.bundestag\.de\/(?!mediathek|resource\/)/.test(url)
      || !(gefunden >= start && gefunden <= ende) || (zeit !== null && !(zeit >= start && zeit <= ende))
      || trustForSource({ url }) === "blockiert" || Schutz.held(null, [doc], policy)
      // Ist der Artikel in irgendeinem Vorgang ausgewertet, steht er bereits dort.
      || !Array.isArray(links) || !links.length || links.some(l => !GESCHEITERT.has(l?.knowledge_objects?.understanding_status))) return [];
    const karte = { id: "radar-fachoriginal-" + doc.id, documentId: doc.id, segment: "committees", title, sourceUrl: url,
      sourceName: "Deutscher Bundestag", publishedAt: zeit === null ? null : new Date(zeit).toISOString(), linkType: doc.link_type,
      sourceCategoryType: "committee", sourceCategory: Radar.sourceCategoryLabel("committee"), relationType: "committee",
      relationLabel: "Original aus Ihrem Fachbereich",
      evidence: `Amtliche Veröffentlichung zum Bereich „${bereich}“. Eine Auswertung liegt nicht vor.`,
      beobachtungsBeleg: { art: "ausschuss-veroeffentlichung", documentIds: [doc.id] } };
    // Der Fundzeitpunkt ordnet nur die Reihenfolge; als Datum wird er nicht ausgegeben.
    kalenderSortierung.set(karte, zeit ?? gefunden);
    return [{ links, karte }];
  });
  return freigegebeneKarten(kandidaten, storage, policy);
}

function parteiBezug(doc, quellen, parties, url, identity) {
  const registriert = quellen.get(doc.source_id), ursprung = Radar.radarParteiQuellenursprung({ url }, parties);
  if (!registriert || ursprung?.publisherId !== registriert.publisherId
    || !doc.document_findings.some(f => f?.source_id === doc.source_id && f.link_type === "direct"
      && Schutz.identity(f.original_url) === identity)) return null;
  const fraktion = ursprung.relationType === "faction";
  return { sourceName: ursprung.publisherName, sourceCategoryType: ursprung.relationType,
    sourceCategory: Radar.sourceCategoryLabel(ursprung.relationType), relationType: ursprung.relationType,
    relationLabel: fraktion ? "Veröffentlichung der Fraktion" : "Veröffentlichung Ihrer Partei",
    evidence: fraktion ? "Die Fraktion hat diese Meldung auf ihrer Website veröffentlicht."
      : "Ihre Partei hat diese Meldung auf ihrer Website veröffentlicht.",
    beobachtungsBeleg: { art: "eigene-veroeffentlichung", documentIds: [doc.id] },
    ursprungsBeleg: { ...ursprung, documentId: doc.id, url } };
}

function regionalBezug(doc, quellen, url, identity) {
  const aufgeloest = Schutz.identity(doc.aufgeloester_fund);
  const fund = doc.document_findings.find(f => {
    const ort = quellen.get(f?.source_id), fundUrl = Schutz.identity(f?.original_url);
    return ort && f.link_type === "direct" && fundUrl && Radar.docStuetztWahlkreis({ title: doc.title }, ort)
      && (fundUrl === identity || (fundUrl.startsWith("https://news.google.com/rss/articles/")
        && fundUrl === aufgeloest && f.retrieval_path_id === "rp-" + f.source_id));
  });
  if (!fund) return null;
  const ort = quellen.get(fund.source_id);
  return { segment: "constituency", sourceName: new URL(url).hostname.replace(/^www\./, ""),
    sourceCategoryType: "local", sourceCategory: Radar.sourceCategoryLabel("local"), relationType: "constituency",
    relationLabel: "Meldung aus dem Wahlkreis", evidence: `Der Originaltitel nennt ${ort}.`,
    beobachtungsBeleg: { art: "wahlkreis-veroeffentlichung", documentIds: [doc.id] } };
}

function ausschussOriginale(kontext, profile, now) {
  if (!Array.isArray(kontext?.belege) || !kontext.belege.length) return [];
  const belege = new Set(quellenAusgabebelege(kontext, profile, now.getTime()).map(b => b.sourceId));
  if (!belege.size) return [];
  let policy;
  try { policy = Schutz.current(); } catch { return []; }
  // Hier zählt der künftige Sitzungsbeginn, nicht das Alter der Tagesordnung: Sie erscheint oft Wochen vorher. Dass der
  // amtliche Stand höchstens 24 Stunden alt ist, prüft `quellenAusgabebelege`.
  const tag = berlinTagKey(now);
  return kontext.belege.filter(b => b.art === "ausschuss" && belege.has(b.sourceId)).flatMap(b => {
    const originale = b.originale.filter(d => {
      const url = Radar.oeffnendeArtikelUrl(d.url);
      return url && d.veroeffentlicht && d.veroeffentlicht <= tag
        && trustForSource({ url }) !== "blockiert" && !Schutz.held(null, [{ url, source_id: b.sourceId }], policy);
    }).sort((a, b) => b.veroeffentlicht.localeCompare(a.veroeffentlicht)
      || (b.fassungsdatum || "").localeCompare(a.fassungsdatum || ""));
    return (b.sitzungen || []).filter(s => s.stand === "geplant" && !s.konflikte?.length
      && Date.parse(s.beginn) > now.getTime()).flatMap(sitzung => {
      const d = originale.find(o => o.sitzungen?.some(s => sitzung.kennung === `${s.nummer}|${s.tag}` && sitzung.beginn === s.beginn));
      if (!d) return [];
      const beginnBerlin = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" })
        .format(new Date(sitzung.beginn));
      const titel = `Geplante Ausschusssitzung · ${b.name}`;
      return [{ id: `radar-ausschuss-${b.sourceId}-${sitzung.kennung}`, segment: "committees", title: titel,
        sourceUrl: Radar.oeffnendeArtikelUrl(d.url), sourceName: "Deutscher Bundestag", publishedAt: d.veroeffentlicht, linkType: "direct",
        sourceCategoryType: "committee", sourceCategory: Radar.sourceCategoryLabel("committee"), relationType: "committee",
        relationLabel: b.rolle === "Stellvertretung" ? "Stellvertretung im Ausschuss" : "Tagesordnung Ihres Ausschusses",
        evidence: `Die verlinkte Tagesordnung nennt den ${beginnBerlin} Uhr als geplanten Sitzungsbeginn.`,
        beobachtungsBeleg: { art: "geplanter-ausschusstermin", standHash: b.standHash,
          originalHash: d.hash, beginn: sitzung.beginn } }];
    });
  });
}

function salzgitterKalenderEintrag(kanonisch) {
  if (!kanonisch.startsWith("https://salzgitter.de/veranstaltungskalender/extern/")) return null;
  const url = new URL(kanonisch);
  if (!/^\/veranstaltungskalender\/extern\/[a-z0-9-]+$/.test(url.pathname)) return null;
  const tage = url.searchParams.getAll("sp:startDateKey");
  const tag = tage.length === 1 && /^\d{4}-\d{2}-\d{2}$/.test(tage[0]) && publikationsdatum(tage[0])
    ? tage[0] : null;
  // Die URL wählt einen Termin. Der Anbieterzeitstempel belegt bei diesem
  // Kalendertyp keine Publikation. Der Original-Link bleibt an der Karte.
  if (tag) url.searchParams.delete("sp:startDateKey");
  return { tag, basisUrl: tag ? url.href : null };
}

function bindeKalenderkarte(item) {
  const kalender = salzgitterKalenderEintrag(canonicalizeUrl(item?.sourceUrl));
  if (!kalender) return item;
  const eigenerwaehnung = item.beobachtungsBeleg?.art === "eigenerwaehnung";
  if (item.publishedAt == null && item.lastUpdatedAt == null
    && Object.hasOwn(item, "terminTag") && item.terminTag === kalender.tag
    && (!eigenerwaehnung || item.evidence === EIGENERWAEHNUNGSBELEG)
    && item.beobachtungsBeleg?.art !== "weitere-berichte") return item;
  const { lastUpdatedAt, ...alt } = item;
  const regionaleMeldung = alt.beobachtungsBeleg?.art === "wahlkreis-veroeffentlichung";
  const datierteAktualisierung = alt.beobachtungsBeleg?.art === "weitere-berichte";
  const karte = { ...alt, publishedAt: null, terminTag: kalender.tag,
    ...(eigenerwaehnung ? { evidence: EIGENERWAEHNUNGSBELEG } : {}),
    ...(regionaleMeldung ? { relationLabel: "Termin aus dem Wahlkreis",
      beobachtungsBeleg: { ...alt.beobachtungsBeleg, art: "wahlkreis-termin" } } : {}),
    ...(datierteAktualisierung ? { signalLabel: "Kalenderhinweis", evidence: "Der Originalkalender enthält diesen Eintrag.",
      beobachtungsBeleg: { art: "kalendertermin", documentIds: [alt.documentId].filter(Boolean) } } : {}) };
  kalenderSortierung.set(karte, Radar.timestampMs(alt.publishedAt || lastUpdatedAt));
  return karte;
}

function bindeKalenderstand(stand, now) {
  let geaendert = false;
  const bindeListe = liste => Array.isArray(liste) ? liste.map(item => {
    const karte = bindeKalenderkarte(item);
    geaendert ||= karte !== item;
    return karte;
  }) : liste;
  const umfeld = stand.environment && Object.fromEntries(
    Object.entries(stand.environment).map(([key, liste]) => [key, bindeListe(liste)]));
  const sicht = { ...stand, mentions: bindeListe(stand.mentions), dynamics: bindeListe(stand.dynamics),
    articles: bindeListe(stand.articles), environment: umfeld };
  if (!geaendert) return stand;
  const environment = { party: [], constituency: [], committees: [], ...umfeld };
  const summary = Radar.buildSummary(sicht.mentions || [], environment, sicht.dynamics || [], now, { nurAnzeige: true });
  return { ...sicht, summary };
}

function artikelSchluessel(item) {
  const kanonisch = canonicalizeUrl(item.sourceUrl);
  return [item.documentId && "id:" + item.documentId,
    kanonisch, salzgitterKalenderEintrag(kanonisch)?.basisUrl, briefingArticleIdentity(item.sourceUrl)].filter(Boolean);
}

function neuesteZuerst(a, b) {
  const zeit = karte => kalenderSortierung.get(karte) ?? Radar.timestampMs(karte.publishedAt);
  return zeit(b) - zeit(a);
}

// Eine Sitzung zählt nach ihrem Beginn: in den letzten sieben Tagen davor steht sie vorn, weiter entfernt hinter allen
// Veröffentlichungen. Ihre Tagesordnung ist oft Wochen alt und fiele sonst kurz vor dem Termin heraus.
const SITZUNG_VORRANG_MS = 7 * 86400000;
const istSitzungskarte = karte => karte.beobachtungsBeleg?.art === "geplanter-ausschusstermin";
function nachVorrang(now) {
  const beginn = karte => istSitzungskarte(karte) ? Date.parse(karte.beobachtungsBeleg.beginn) : NaN;
  const rang = ms => Number.isNaN(ms) ? 1 : ms - now.getTime() <= SITZUNG_VORRANG_MS ? 0 : 2;
  return (a, b) => {
    const x = beginn(a), y = beginn(b);
    return rang(x) - rang(y) || (rang(x) === 1 ? neuesteZuerst(a, b) : x - y);
  };
}

function ergaenze(briefing, meldungen, now, profile = null) {
  if (!briefing.currentRadarState) return briefing;
  const presse = (meldungen || []).filter(m => m.segment === "presse");
  const ergebnis = ergaenzeMeldungen(briefing, (meldungen || []).filter(m => m.segment !== "presse"), now, profile);
  const presseHinweise = waehlePresse(ergebnis.currentRadarState, presse);
  // Eigenes Feld statt Radarkarte: Ein ungelesener Artikel zählt nie als Meldung, Erwähnung oder neueste Quelle.
  return presseHinweise.length
    ? { ...ergebnis, currentRadarState: { ...ergebnis.currentRadarState, presseHinweise } } : ergebnis;
}

// Höchstens drei je Bereich. Was der Radar bereits als gelesene Meldung zeigt, erscheint nicht noch einmal.
function waehlePresse(stand, hinweise) {
  const sicht = stand.anzeige || stand;
  const gesehen = new Set([sicht.mentions, sicht.dynamics, sicht.articles, ...Object.values(sicht.environment || {})]
    .flat().filter(Boolean).flatMap(artikelSchluessel));
  const jeBereich = new Map();
  for (const hinweis of hinweise) {
    const schluessel = artikelSchluessel(hinweis), liste = jeBereich.get(hinweis.bereich) || [];
    if (liste.length === ANZEIGE_LIMIT || schluessel.some(key => gesehen.has(key))) continue;
    schluessel.forEach(key => gesehen.add(key));
    jeBereich.set(hinweis.bereich, [...liste, hinweis]);
  }
  // Reihum aus den Bereichen, damit die eingeklappte Ansicht nicht nur einen davon zeigt.
  return Array.from({ length: ANZEIGE_LIMIT }, (_, i) => [...jeBereich.values()].map(liste => liste[i])).flat().filter(Boolean);
}

function ergaenzeMeldungen(briefing, meldungen, now, profile) {
  const original = briefing.currentRadarState;
  const roh = bindeKalenderstand(original, now);
  const alteAnsicht = original.anzeige || original;
  const ansicht = original.anzeige ? bindeKalenderstand(alteAnsicht, now) : roh;
  const segmente = ["party", "constituency", "committees"];
  const environment = Object.fromEntries(segmente.map(k => [k,
    Array.isArray(ansicht.environment?.[k]) ? ansicht.environment[k] : []]));
  const andere = [ansicht.mentions, ansicht.dynamics, ansicht.articles, ...Object.values(environment)].flat().filter(Boolean);
  const gesehen = new Set(andere.flatMap(artikelSchluessel));
  const kandidaten = [...(meldungen || []), ...(profile
    ? ausschussOriginale(briefing.lageBriefing?.parlamentsKontext, profile, now) : [])].sort(nachVorrang(now));
  const neu = [];
  for (const segment of segmente) {
    const karten = [];
    // Ein Platz bleibt für das neueste Fachoriginal frei, auch wenn mehrere Sitzungen bevorstehen.
    const fachoriginal = kandidaten.some(m => (m.segment || "party") === segment && !istSitzungskarte(m)
      && !artikelSchluessel(m).some(key => gesehen.has(key)));
    for (const meldung of kandidaten) {
      if ((meldung.segment || "party") !== segment) continue;
      const schluessel = artikelSchluessel(meldung);
      if (schluessel.some(key => gesehen.has(key))) continue;
      if (fachoriginal && istSitzungskarte(meldung) && karten.length === ANZEIGE_LIMIT - 1 && karten.every(istSitzungskarte)) continue;
      schluessel.forEach(key => gesehen.add(key));
      karten.push(meldung);
      if (karten.length === ANZEIGE_LIMIT) break;
    }
    if (!karten.length) continue;
    const sichtbar = [...environment[segment], ...karten].sort(nachVorrang(now)).slice(0, Radar.ENV_SEGMENT_CAP);
    for (const karte of karten) {
      if (sichtbar.includes(karte)) neu.push(karte);
      else artikelSchluessel(karte).forEach(key => gesehen.delete(key));
    }
    environment[segment] = sichtbar;
  }
  if (!neu.length && roh === original && ansicht === alteAnsicht) return briefing;
  const planungen = neu.filter(k => k.beobachtungsBeleg?.art === "geplanter-ausschusstermin").length;
  const termine = neu.filter(k => k.beobachtungsBeleg?.art === "wahlkreis-termin").length;
  const count = neu.length - planungen - termine;
  const veroeffentlichungen = count === 1 ? "Eine Originalveröffentlichung aus Ihrem Umfeld ist abrufbar."
    : count > 1 ? `${count} Originalveröffentlichungen aus Ihrem Umfeld sind abrufbar.` : "";
  const agenda = planungen === 1 ? "Eine anstehende Ausschusssitzung ist durch eine Tagesordnung belegt."
    : planungen > 1 ? `${planungen} anstehende Ausschusssitzungen sind durch Tagesordnungen belegt.` : "";
  const kalender = termine === 1 ? "Ein Termin im Wahlkreis ist im Originalkalender abrufbar."
    : termine > 1 ? `${termine} Termine im Wahlkreis sind im Originalkalender abrufbar.` : "";
  const hinweis = [veroeffentlichungen, agenda, kalender].filter(Boolean).join(" ");
  const line1 = andere.length ? ansicht.summary?.line1 || hinweis : hinweis;
  const line2 = andere.length ? [ansicht.summary?.line2, line1 === hinweis ? "" : hinweis].filter(Boolean).join(" ") : "";
  const lastUpdated = [...andere, ...neu].map(item => item.publishedAt || item.lastUpdatedAt)
    .filter(t => Number.isFinite(Date.parse(t)) && Date.parse(t) <= now.getTime())
    .sort((a,b) => Date.parse(b) - Date.parse(a))[0] || null;
  const status = roh.status === "error" ? "error"
    : lastUpdated && berlinTagKey(lastUpdated) === berlinTagKey(now) ? "fresh" : "stale";
  const neueBelege = neu.length ? { available: true, emptyState: undefined } : {};
  const summary = neu.length ? { line1, line2, text: [line1, line2].filter(Boolean).join(" ") } : ansicht.summary;
  return { ...briefing, currentRadarState: { ...roh, ...neueBelege, lastUpdated, status,
    anzeige: { ...ansicht, ...neueBelege, lastUpdated, status, environment, summary } } };
}

module.exports = { lese, ergaenze, artikelSchluessel };
