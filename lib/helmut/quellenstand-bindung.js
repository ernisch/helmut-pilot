"use strict";

// Reine Artikel-/Publikationsbindung fuer Speicher und Leser. Keine Abhaengigkeit
// vom schreibenden Inhaltsanschluss, Scheduler, Crawler oder Quellenparser.
// Belegte Namen und Titelsuffixe derselben Verlagsautoritaet. Keine allgemeine
// Suffixkuerzung: beide Seiten muessen dieselbe direkte Artikeladresse tragen.
const VERLAGSMETADATEN = new Map([
  ["www.wiwo.de", [["WirtschaftsWoche", " - WirtschaftsWoche"], ["WiWo", " - WiWo"]]],
  ["www.golem.de", [["Golem.de", " - Golem.de"], ["Golem", " - Golem"]]],
  ["www.deutschlandfunk.de", [["Deutschlandfunk Politik", ""], ["Deutschlandfunk", " - Deutschlandfunk"]]],
  ["www.rnd.de", [["RND", " - RND.de"], ["RND.de", " - RND.de"]]],
  ["osthessen-news.de", [["OSTHESSEN|NEWS", " - OSTHESSEN|NEWS"], ["Osthessen|News", " - Osthessen|News"]]]
]);
function gleicheBelegteVerlagsMetadaten(a, b) {
  if (a.link_type !== "direct" || b?.link_type !== "direct" || a.id !== b.id
    || a.url !== b.url || a.canonical_url !== b.canonical_url) return false;
  let url, kanonisch;
  try { url = new URL(a.url); kanonisch = new URL(a.canonical_url); } catch { return false; }
  if ([url, kanonisch].some(u => u.protocol !== "https:" || u.username || u.password || u.port)
    || kanonisch.hostname !== url.hostname.replace(/^www\./, "")) return false;
  const namen = VERLAGSMETADATEN.get(url.hostname);
  if (!namen) return false;
  for (const [links, rechts] of [[a, b], [b, a]]) {
    const [[name, suffix], [alias, aliasSuffix]] = namen;
    if (links.source_name !== name || rechts.source_name !== alias
      || typeof links.title !== "string" || typeof rechts.title !== "string"
      || !links.title.endsWith(suffix) || !rechts.title.endsWith(aliasSuffix)) continue;
    const rumpf = suffix ? links.title.slice(0, -suffix.length) : links.title;
    const aliasRumpf = aliasSuffix ? rechts.title.slice(0, -aliasSuffix.length) : rechts.title;
    if (rumpf.trim() && rumpf === aliasRumpf) return true;
  }
  return false;
}
function gleicheHerausgeberMetadaten(a, b) {
  if (a.title === b.title && a.source_name === b.source_name) return true;
  for (const [kurz, lang] of [[a, b], [b, a]]) {
    const name = kurz.source_name;
    if (!/^[A-Z0-9]{2,8}$/.test(name || "") || typeof lang.source_name !== "string") continue;
    let host;
    try { const u = new URL(kurz.url); if (u.protocol !== "https:" || u.username || u.password || u.port) continue;
      host = u.hostname.replace(/^www\./, "").split("."); } catch { continue; }
    if (host.length !== 2 || host[0] !== name.toLowerCase()) continue;
    const ende = " | " + name;
    if (!lang.source_name.endsWith(ende)) continue;
    const voll = lang.source_name.slice(0, -ende.length);
    if (voll.length < 5 || voll.includes("|") || voll === name) continue;
    const kurzSuffix = " - " + name + " - " + voll, langSuffix = " - " + voll + ende;
    if (typeof kurz.title !== "string" || typeof lang.title !== "string"
      || !kurz.title.endsWith(kurzSuffix) || !lang.title.endsWith(langSuffix)) continue;
    const rumpf = kurz.title.slice(0, -kurzSuffix.length);
    if (rumpf.trim() && rumpf === lang.title.slice(0, -langSuffix.length)) return true;
  }
  return false;
}
function gleicherStand(input, row) {
  const zeit = (a, b) => (!a && !b) || (Number.isFinite(Date.parse(a)) && Date.parse(a) === Date.parse(b));
  return row && row.id === input.id && row.url === input.url
    && row.canonical_url === input.canonical_url && gleicheHerausgeberMetadaten(input, row)
    && zeit(row.published_at, input.published_at);
}

function gleicheDirekteAdresse(a, b, host, artikelpfad) {
  if (a?.link_type !== "direct" || b?.link_type !== "direct" || !/^rd-[a-f0-9]{64}$/.test(a.id || "")
    || a.id !== b.id || a.url !== b.url || a.canonical_url !== b.canonical_url) return false;
  try {
    const url = new URL(a.url);
    return url.origin === `https://www.${host}` && !url.username && !url.password && !url.search && !url.hash
      && artikelpfad.test(url.pathname) && a.canonical_url === `https://${host}${url.pathname}`;
  } catch { return false; }
}

function textloseWirtschaftswocheFundstelle(kanonisch, fundstelle) {
  const titelOhneRubrik = ({ title }) => typeof title === "string"
    ? /^\p{Lu}[\p{L} -]{0,35}: (.{20,}) - WirtschaftsWoche$/u.exec(title)?.[1] : null;
  const abstand = Math.abs(Date.parse(kanonisch?.published_at) - Date.parse(fundstelle?.published_at));
  const pfad = doc => doc.raw?.retrievalPathId ?? doc.quellenabrufpfad;
  return gleicheDirekteAdresse(kanonisch, fundstelle, "wiwo.de", /^\/politik\/[a-z0-9-]+\/[a-z0-9-]+\/\d+\.html$/u)
    && kanonisch.source_id === "news-wirtschaftswoche" && pfad(kanonisch) === "rp-news-wirtschaftswoche"
    && fundstelle.source_id === "signal-pflegekrise" && pfad(fundstelle) === "rp-signal-pflegekrise"
    && [kanonisch, fundstelle].every(q => q.source_name === "WirtschaftsWoche" && q.source_type === "media" && !q.summary)
    && abstand <= 15 * 60000 && Boolean(titelOhneRubrik(kanonisch))
    && titelOhneRubrik(kanonisch) === titelOhneRubrik(fundstelle);
}

// Zeitungssuche und Themensuche melden denselben taz-Titel auch ohne
// Artikellink. Der Alias belegt nur den vorhandenen Nur-Titel-Eintrag.
function textloseTazFundstelle(kanonisch, fundstelle) {
  return kanonisch.source_id === "news-taz"
    && (kanonisch.raw?.retrievalPathId ?? kanonisch.quellenabrufpfad) === "rp-news-taz"
    && kanonisch.source_name === "taz" && fundstelle.source_name === "taz.de"
    && /^rd-[a-f0-9]{64}$/.test(kanonisch.id || "") && kanonisch.id === fundstelle.id
    && typeof kanonisch.title === "string" && kanonisch.title.endsWith(" - taz.de")
    && kanonisch.title === fundstelle.title && Number.isFinite(Date.parse(kanonisch.published_at))
    && Date.parse(kanonisch.published_at) === Date.parse(fundstelle.published_at)
    && [kanonisch, fundstelle].every(row => row.source_type === "media" && row.link_type === "publisher"
      && row.url === null && row.canonical_url === null && !row.summary);
}

function istGoogleArtikelProxy(url) {
  return typeof url === "string" && url.length <= 420
    && /^https:\/\/news\.google\.com\/rss\/articles\/[a-zA-Z0-9_-]+(?:\?oc=\d+)?$/.test(url);
}

const BUNDESREGIERUNG_SUCHFUNDE = new Map([
  ["process-gesetzentwurf-arbeit-soziales", ["ministry", "bundesregierung.de"]],
  ["general-bundeskabinett", ["ministry", "bundesregierung.de"]],
  ["committee-digitales", ["committee", "Bundesregierung"]]
]);

function bundesregierungOriginalNachSuchfund(original, suchfund) {
  const neu = Date.parse(original?.published_at), alt = Date.parse(suchfund?.published_at);
  const [typ, name] = BUNDESREGIERUNG_SUCHFUNDE.get(suchfund?.source_id) || [];
  const katalogSuchfund = Boolean(typ) && suchfund.source_type === typ && suchfund.source_name === name;
  // Ein dynamischer Suchweg hat keinen festen Katalogschlüssel. Der gespeicherte
  // Google-Artikellink und der Herausgebersuffix belegen den textlosen Treffer.
  const dynamischerSuchfund = suchfund?.source_type === "media"
    && ["bundesregierung.de", "Bundesregierung"].includes(suchfund.source_name)
    && typeof suchfund.title === "string" && suchfund.title.endsWith(" - bundesregierung.de")
    && istGoogleArtikelProxy(suchfund.raw?.originalUrl ?? suchfund.quellensuchlink);
  return gleicheDirekteAdresse(original, suchfund, "bundesregierung.de", /^\/breg-de\/aktuelles\/[a-z0-9-]+-\d{6,}$/u)
    && original.source_id === "bundesregierung" && original.source_type === "ministry" && original.source_name === "Bundesregierung"
    && original.raw?.retrievalPathId === "rp-bundesregierung"
    && (katalogSuchfund || dynamischerSuchfund) && !suchfund.summary
    && Number.isFinite(alt) && Number.isFinite(neu) && neu > alt && typeof original.summary === "string"
    && require("./quellen-auszug").hatOriginalinhalt(original);
}

// Der vorhandene atomare SQL-Pfad nimmt nur diese konkrete Altquelle an.
function bregSuchfundFuerErstbindung(fund) {
  return fund?.source_id === "process-gesetzentwurf-arbeit-soziales"
    && fund.source_name === "bundesregierung.de" && fund.source_type === "ministry"
    && fund.link_type === "direct" && !fund.summary
    && typeof fund.url === "string" && fund.url === fund.canonical_url?.replace("https://bundesregierung.de/", "https://www.bundesregierung.de/");
}

function bregOriginalFuerErstbindung(original, suchfund, jetztMs = Date.now()) {
  return bregSuchfundFuerErstbindung(suchfund)
    && /^\d{4}-\d{2}-\d{2}T/u.test(original.published_at) && Date.parse(original.published_at) <= jetztMs
    && bundesregierungOriginalNachSuchfund(original, suchfund);
}

const VERLAGSNAMEN = new Map([
  ["www.n-tv.de", { quelle: "news-ntv", name: "ntv", alias: "n-tv.de" }],
  ["www.zeit.de", { quelle: "news-zeit", name: "ZEIT Online", alias: "DIE ZEIT" }],
  ["table.media", { quelle: "news-table-media", name: "Table.Media", alias: "Table.Briefings" }],
  ["www.sueddeutsche.de", { quelle: "news-sueddeutsche", name: "Süddeutsche Zeitung", alias: "SZ.de" }]
]);

// Eine Suchfundstelle kann denselben Verlag anders nennen als der Katalog.
// Nur beim Lesen gilt der Alias, und nur für denselben direkt belegten Artikel.
function gleicherStandMitVerlagsalias(a, b) {
  if (gleicheBelegteVerlagsMetadaten(a, b) && Number.isFinite(Date.parse(a.published_at))
    && Date.parse(a.published_at) === Date.parse(b.published_at)) return true;
  // Verlagslink ohne abrufbare Artikeladresse (belegt05.12.2026: ntv): Katalog
  // und Herausgeberalias bezeichnen nur dann dieselbe Meldung, wenn Kennung,
  // Titel, Publikationszeit und Auszug exakt uebereinstimmen. Ohne diese
  // Identitaet bleibt der Konflikt bestehen.
  if (a.link_type === "publisher" && b?.link_type === "publisher"
    && a.url === null && b.url === null
    && a.canonical_url === null && b.canonical_url === null) {
    const exakt = a.id === b.id && a.title === b.title
      && (a.summary ?? null) === (b.summary ?? null)
      && Number.isFinite(Date.parse(a.published_at))
      && Date.parse(a.published_at) === Date.parse(b.published_at);
    if (!exakt) return false;
    for (const namen of VERLAGSNAMEN.values()) {
      const katalogeintrag = row => row.source_id === namen.quelle
        && row.source_type === "media" && row.source_name === namen.name;
      const fundstelle = katalogeintrag(a) ? b : katalogeintrag(b) ? a : null;
      if (fundstelle?.source_name === namen.alias) return true;
    }
    return false;
  }
  if (a.link_type !== "direct" || b?.link_type !== "direct") return false;
  let url;
  try { url = new URL(a.url); } catch { return false; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const namen = VERLAGSNAMEN.get(url.hostname);
  if (!namen) return false;
  const katalogeintrag = row => row.source_id === namen.quelle
    && row.source_type === "media" && row.source_name === namen.name;
  const [katalog, fundstelle] = katalogeintrag(a) ? [a, b] : [b, a];
  if (!katalogeintrag(katalog) || fundstelle.source_name !== namen.alias) return false;
  return gleicherStand({ ...katalog, source_name: namen.alias }, fundstelle);
}

// Der bestaetigte hib-Feed ist fuer dieselbe Meldung massgeblich, wenn der
// Suchindex zuerst gespeichert wurde. Die Uhrzeit des Suchindex ersetzt nie
// die Originalzeit. Diese Richtung gilt nur beim Lesen eines Archivstands.
const HIB_SUCHWEGE = new Map([["general-hib", "rp-general-hib"],
  ["process-hib-arbeit-soziales", "rp-process-hib-arbeit-soziales"]]);
// Der Suchindex setzt Anfuehrungszeichen anders als der Bundestag, auch falsch herum
// (24.12.2026: `Transmänner„ und “Transfrauen„`). Worte, Suffix und Leerzeichen bleiben exakt.
const hibTitel = value => typeof value === "string" ? value.replace(/[„“”]/g, '"') : value;
function amtlicherHibFeedstand(amtlich, fundstelle) {
  if (amtlich.source_id !== "bundestag" || amtlich.source_name !== "Bundestag"
    || amtlich.raw?.retrievalPathId !== "rp-bundestag" || amtlich.source_type !== "bundestag"
    || !HIB_SUCHWEGE.has(fundstelle?.source_id) || fundstelle.source_name !== "Deutscher Bundestag"
    || fundstelle.quellenabrufpfad !== HIB_SUCHWEGE.get(fundstelle.source_id) || fundstelle.source_type !== "bundestag"
    || amtlich.link_type !== "direct" || fundstelle.link_type !== "direct"
    || amtlich.id !== fundstelle.id || amtlich.url !== fundstelle.url
    || amtlich.canonical_url !== fundstelle.canonical_url
    || !/^https:\/\/www\.bundestag\.de\/presse\/hib\/kurzmeldungen-\d+$/.test(amtlich.url || "")
    || amtlich.canonical_url !== amtlich.url.replace("www.", "")
    || typeof amtlich.title !== "string" || !amtlich.title.trim()
    || hibTitel(fundstelle.title) !== `${hibTitel(amtlich.title)} - Deutscher Bundestag`) return false;
  const originalzeit = Date.parse(amtlich.published_at), indexzeit = Date.parse(fundstelle.published_at);
  // Der Suchindex darf die amtliche Originalzeit um hoechstens 15 Minuten
  // verfehlen, und zwar in beide Richtungen: Production 06.12.2026 zeigt
  // general-hib 16:37:50Z gegen den kanonischen Bundestagsstand 16:42:00Z
  // (-4:10). Die Feed-Zeit ist nur Suchhinweis und ersetzt die Originalzeit
  // nie; einseitig >= 0 verwarf diesen belegten Fall faelschlich als Dublette.
  const abstand = indexzeit - originalzeit;
  // Beim belegten textlosen Google-Treffer ist dessen Indexzeit kein
  // Publikationsbeleg. Zur exakten HIB-Adresse und zum Titel passt allein die
  // Originalzeit, auch wenn der Index mehr als 15 Minuten abweicht.
  return Number.isFinite(abstand) && (Math.abs(abstand) <= 15 * 60000
    || (fundstelle.summary === null && istGoogleArtikelProxy(fundstelle.raw?.originalUrl ?? fundstelle.quellensuchlink)));
}

// Eine amtliche Ausschuss-RSS-Fundstelle kann dieselbe Meldung erneut belegen,
// wenn der kanonische Bundestagsstand bereits gespeichert ist. Beide Seiten
// muessen denselben Artikel exakt und vollstaendig tragen; die Fundstelle
// fuehrt kein eigenes Veroeffentlichungsdatum. Kein Fuzzy-Matching.
const AUSSCHUSS_FEED = /^bt-fach-[a-z0-9-]+-rss$/;
function amtlicheArtikelAdresse(wert) {
  if (typeof wert !== "string") return false;
  try { const u = new URL(wert);
    return u.protocol === "https:" && !u.username && !u.password && !u.port; } catch { return false; }
}
function amtlicherAusschussFeedstand(kanonisch, fundstelle) {
  return kanonisch?.source_id === "bundestag" && kanonisch.source_type === "bundestag"
    && kanonisch.source_name === "Bundestag"
    && kanonisch.quellenabrufpfad === "rp-bundestag"
    && kanonisch.link_type === "direct"
    && typeof kanonisch.id === "string" && /^rd-[a-f0-9]{64}$/.test(kanonisch.id)
    && typeof kanonisch.title === "string" && kanonisch.title.trim().length > 0
    && typeof kanonisch.summary === "string" && kanonisch.summary.trim().length > 0
    && Number.isFinite(Date.parse(kanonisch.published_at))
    && amtlicheArtikelAdresse(kanonisch.url) && amtlicheArtikelAdresse(kanonisch.canonical_url)
    && typeof fundstelle?.source_id === "string" && AUSSCHUSS_FEED.test(fundstelle.source_id)
    && fundstelle.source_type === "committee"
    && fundstelle.quellenabrufpfad === "rp-" + fundstelle.source_id
    && fundstelle.link_type === "direct"
    && typeof fundstelle.source_name === "string" && fundstelle.source_name.endsWith(" — amtlicher RSS")
    && fundstelle.published_at === null
    && fundstelle.id === kanonisch.id
    && fundstelle.url === kanonisch.url && fundstelle.canonical_url === kanonisch.canonical_url
    && fundstelle.title === kanonisch.title
    && fundstelle.summary === kanonisch.summary;
}

// Dieselbe HIB-Meldung erscheint zusaetzlich im Ausschuss-RSS: der HIB-Stand
// traegt den amtlichen Herausgebersuffix, der Feed den Rumpftitel ohne Suffix.
// Beide zeigen auf dieselbe unveraenderliche bundestag.de-Adresse. Nur diese
// exakte Ableitung belegt die Dublette; der Feedtext wird nie Modelltext.
// Amtliche HIB-Kurzmeldungen beginnen im Auszug mit einer Ressort-/Dokumentart
// ("Auswärtiges/AntwortAufGroßeAnfrage", "Verteidigung/Antrag"). Der Bundestag
// korrigiert diese Kennung auf derselben unveraenderlichen Seite auch nachtraeglich
// (Production 29./30.12.2026: "AntwortAufGroßeAnfrage" -> "Antwort",
// "Antrag" -> "Antwort"). Zugelassen sind ausschliesslich diese belegten
// Dokumentart-Wechsel innerhalb desselben Ressorts; freie Wort-/Zahlenpaare
// ("21/9082" gegen "21/9083") bleiben ein Versionskonflikt. Der Meldungstext
// hinter der Kennung muss bytegleich bleiben.
const HIB_DOKUMENTART_WECHSEL = new Map([
  ["AntwortAufGroßeAnfrage", "Antwort"],
  ["Antrag", "Antwort"]
]);
const HIB_RESSORT = /^\p{Lu}[\p{L}-]*$/u;
function gleichesHibAusschussAuszug(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a === b) return true;
  if (!a.trim() || !b.trim()) return false;
  const zerlegen = wert => {
    const m = /^([^/\s]+)\/([^/\s]+)\s+(\S[\s\S]*)$/u.exec(wert.trim());
    return m ? { ressort: m[1], art: m[2], text: m[3] } : null;
  };
  const links = zerlegen(a), rechts = zerlegen(b);
  if (!links || !rechts || links.text !== rechts.text) return false;
  if (links.ressort !== rechts.ressort || !HIB_RESSORT.test(links.ressort)) return false;
  return HIB_DOKUMENTART_WECHSEL.get(links.art) === rechts.art
    || HIB_DOKUMENTART_WECHSEL.get(rechts.art) === links.art;
}
function amtlicherHibAusschussFeedstand(kanonisch, fundstelle) {
  const suchweg = HIB_SUCHWEGE.get(kanonisch?.source_id), suffix = " - Deutscher Bundestag";
  const gemeinsameFundstelle = kanonisch?.link_type === "direct"
    && typeof kanonisch?.id === "string" && /^rd-[a-f0-9]{64}$/.test(kanonisch.id)
    && Number.isFinite(Date.parse(kanonisch?.published_at))
    && /^https:\/\/www\.bundestag\.de\/presse\/hib\/kurzmeldungen-\d+$/.test(kanonisch?.url || "")
    && kanonisch.canonical_url === kanonisch.url.replace("www.", "")
    && typeof fundstelle?.source_id === "string" && AUSSCHUSS_FEED.test(fundstelle.source_id)
    && fundstelle.source_type === "committee"
    && fundstelle.quellenabrufpfad === "rp-" + fundstelle.source_id
    && fundstelle.link_type === "direct"
    && typeof fundstelle.source_name === "string" && fundstelle.source_name.endsWith(" — amtlicher RSS")
    && fundstelle.published_at === null
    && fundstelle.id === kanonisch.id
    && fundstelle.url === kanonisch.url && fundstelle.canonical_url === kanonisch.canonical_url
    && typeof fundstelle.title === "string";
  if (!gemeinsameFundstelle) return false;
  // Suchindex-Fundstelle (general-hib/process-hib) mit Herausgebersuffix im Titel.
  if (suchweg) return kanonisch.source_type === "bundestag"
    && kanonisch.source_name === "Deutscher Bundestag"
    && kanonisch.quellenabrufpfad === suchweg
    && typeof kanonisch.title === "string" && kanonisch.title.length > suffix.length
    && kanonisch.title.endsWith(suffix)
    && (kanonisch.summary === null
      || (typeof kanonisch.summary === "string" && kanonisch.summary.trim().length > 0))
    && hibTitel(fundstelle.title) === hibTitel(kanonisch.title.slice(0, -suffix.length));
  // Amtlicher HIB-Direktfeed (`bundestag`) mit unveraendertem Rumpftitel.
  return kanonisch.source_id === "bundestag"
    && kanonisch.source_type === "bundestag"
    && kanonisch.source_name === "Bundestag"
    && kanonisch.quellenabrufpfad === "rp-bundestag"
    && typeof kanonisch.title === "string" && kanonisch.title.trim().length > 0
    && typeof kanonisch.summary === "string" && kanonisch.summary.trim().length > 0
    && hibTitel(fundstelle.title) === hibTitel(kanonisch.title)
    && gleichesHibAusschussAuszug(kanonisch.summary, fundstelle.summary);
}

// Eine textlose amtliche Ausschuss-RSS-Fundstelle kann dieselbe DIP-Drucksache
// erneut belegen. Die DIP-Zeile traegt den amtlichen Text und das
// Publikationsdatum; der Feed liefert weder Text noch eigenes Datum und ist
// ausschliesslich Fundstelle. Identitaet ist die gemeinsame, unveraenderliche
// Drucksachen-PDF-Adresse, nicht der vom Feed erzeugte Anzeigetitel.
const DIP_DRUCKSACHE = /^https:\/\/dserver\.bundestag\.de\/btd\/\d{2}\/\d{3}\/\d+\.pdf$/;
function amtlicherDipAusschussFeedstand(kanonisch, fundstelle) {
  return kanonisch?.source_id === "dip" && kanonisch.source_type === "bundestag"
    && kanonisch.source_name === "DIP Bundestag"
    && kanonisch.quellenabrufpfad === "rp-dip"
    && (kanonisch.link_type == null || kanonisch.link_type === "direct")
    && typeof kanonisch.id === "string" && /^rd-[a-f0-9]{64}$/.test(kanonisch.id)
    && typeof kanonisch.title === "string" && kanonisch.title.trim().length > 0
    && typeof kanonisch.summary === "string" && kanonisch.summary.trim().length > 0
    && Number.isFinite(Date.parse(kanonisch.published_at))
    && DIP_DRUCKSACHE.test(kanonisch.url || "") && DIP_DRUCKSACHE.test(kanonisch.canonical_url || "")
    && typeof fundstelle?.source_id === "string" && AUSSCHUSS_FEED.test(fundstelle.source_id)
    && fundstelle.source_type === "committee"
    && fundstelle.quellenabrufpfad === "rp-" + fundstelle.source_id
    && fundstelle.link_type === "direct"
    && typeof fundstelle.source_name === "string" && fundstelle.source_name.endsWith(" — amtlicher RSS")
    && typeof fundstelle.title === "string" && fundstelle.title.trim().length > 0
    && fundstelle.published_at === null
    && fundstelle.summary === null
    && fundstelle.id === kanonisch.id
    && fundstelle.url === kanonisch.url && fundstelle.canonical_url === kanonisch.canonical_url;
}

// Umgekehrte Reihenfolge (Befund 01.01.2027): Zuerst kannte ein Ausschuss-Feed oder eine Suche nur die Überschrift der
// Drucksache, danach liefert DIP sie mit Datum und amtlichen Angaben. Dann gilt DIP, als wäre es zuerst gekommen.
// Identität ist auch hier die unveränderliche PDF-Adresse. Eine Fassung mit eigenem Text wird nie abgelöst.
function dipOriginalNachTextlosemFund(neu, alt) {
  return neu?.source_id === "dip" && neu.source_type === "bundestag" && neu.source_name === "DIP Bundestag"
    && (neu.raw?.retrievalPathId ?? neu.quellenabrufpfad) === "rp-dip"
    && /^rd-[a-f0-9]{64}$/.test(neu.id || "") && neu.id === alt?.id
    && DIP_DRUCKSACHE.test(neu.url || "") && neu.url === alt.url && neu.canonical_url === alt.canonical_url
    && Boolean(neu.title) && Number.isFinite(Date.parse(neu.published_at))
    && alt.source_id !== "dip" && alt.source_type !== "person" && alt.link_type === "direct" && alt.document_type == null
    && (typeof alt.summary === "string" ? !alt.summary.trim() : alt.summary == null)
    && Date.parse(neu.retrieved_at) > Date.parse(alt.retrieved_at);
}

// Dieselbe Mitteilung der Bundesregierung kommt aus zwei Dateien: Der RSS-Feed darf nur die Überschrift liefern, die offene
// Datei auf GovData den Text. Die Textfassung löst den RSS-Stand ab, auch einen älteren mit Kurztext, denn dessen Text ist
// nicht freigegeben. Umgekehrt löst der RSS-Feed die Textfassung nie ab. Den Lizenzbeleg prüft der Speicherpfad.
// Die Datei kann Tage nachhängen: Nennt der RSS-Feed später eine andere Überschrift, ist ihr Text überholt und löst nichts ab.
// Eine Korrektur in der Datei selbst (Text, Überschrift oder Datum) löst ihren eigenen früher gelesenen Stand ab. Sonst
// zeigten Lage und Briefing den alten Auszug zu einer Auswertung des neuen.
function gleicheBregMitteilung(datei, doc) {
  const { ID } = require("./quellen-bundesregierung-govdata");
  return datei?.source_id === ID && datei.source_type === "ministry" && doc?.source_type === "ministry"
    && (datei.raw?.retrievalPathId ?? datei.quellenabrufpfad) === "rp-" + ID
    && /^rd-[a-f0-9]{64}$/.test(datei.id || "") && datei.id === doc.id
    && typeof datei.url === "string" && datei.url === doc.url && datei.canonical_url === doc.canonical_url
    && datei.link_type === "direct" && doc.link_type === "direct" && Number.isFinite(Date.parse(datei.published_at));
}
// Der RSS-Stand ist jünger als die Datei und trägt eine andere Überschrift. 15 Minuten sind die belegte Feed-Toleranz.
function ueberholteBregDatei(datei, rss) {
  const kern = doc => require("./quellen-auszug").plain(doc.title);
  return gleicheBregMitteilung(datei, rss) && rss.source_id === "bundesregierung" && kern(datei) !== kern(rss)
    && Date.parse(rss.published_at) - Date.parse(datei.published_at) > 15 * 60000;
}
function offeneBregFassung(neu, alt) {
  if (!gleicheBregMitteilung(neu, alt) || !(Date.parse(neu.retrieved_at) > Date.parse(alt.retrieved_at))
    || !require("./quellen-auszug").hatOriginalinhalt(neu)) return false;
  if (alt.source_id === "bundesregierung") return !ueberholteBregDatei(neu, alt);
  return alt.source_id === neu.source_id && alt.source_name === neu.source_name && (neu.title !== alt.title
    || neu.summary !== alt.summary || Date.parse(neu.published_at) !== Date.parse(alt.published_at));
}

// Dieselbe amtliche Veroeffentlichung erreicht HELMUT ueber mehrere amtliche
// Abrufwege: den kanonischen Bundestags-/hib-Stand UND einen Ausschuss- oder
// Fach-RSS. Kennung, Adresse und Herausgeberfamilie sind dabei unveraendert;
// nur Titelprojektion (Herausgebersuffix), Auszug und Abrufpfad unterscheiden
// sich. Diese Fassungsgleichheit ist reine Feldgleichheit, niemals Fuzzy-Matching.
// Die Fundstelle bleibt reine Fundstelle: aus ihr wird nie Modelltext.
// BELEGTER ANLASS 06.12.2026: 56 von 56 Artikeln des gescheiterten Morgenlaufs
// trugen den kanonischen Stand bereits, 50 davon ohne amtlichen Abrufpfad am
// kanonischen Datensatz (`rp=null`). Die bisherigen Praedikate verlangten genau
// diesen Pfad und verwarfen die belegte Gleichheit als Eingangsfehler.
const AMTLICHE_QUELLENFAMILIE =
  /^(bundestag|general-hib|process-hib-[a-z0-9-]+|bt-fach-[a-z0-9-]+-rss|ausschuss-[a-z0-9-]+)$/;
const AMTLICHER_HERAUSGEBERSUFFIX = " - Deutscher Bundestag";
// Der Herausgebername ist je amtlicher Familie fest (Production 06.12.2026 fuer
// alle Familien belegt). Ein fremder Name auf derselben Adresse ist eine andere
// Fassung, keine Dublette.
function amtlicherHerausgebername(seite) {
  const id = seite?.source_id;
  if (id === "bundestag") return seite.source_name === "Bundestag";
  if (id === "general-hib" || /^process-hib-[a-z0-9-]+$/.test(id))
    return seite.source_name === "Deutscher Bundestag";
  if (/^bt-fach-[a-z0-9-]+-rss$/.test(id)) return typeof seite.source_name === "string"
    && seite.source_name.endsWith(" — amtlicher RSS");
  if (/^ausschuss-[a-z0-9-]+$/.test(id)) return typeof seite.source_name === "string"
    && seite.source_name.startsWith("Ausschuss ");
  return false;
}
// Ein vorhandener Abrufpfad muss zum eigenen amtlichen Feed gehoeren. Fehlt er
// am kanonischen Datensatz (Production 06.12.2026: Mehrheitsfall), bleibt die
// Bindung ueber Kennung, Adresse und Herausgeberfamilie belegt.
function amtlicherAbrufpfadPasst(seite) {
  const pfad = seite?.raw?.retrievalPathId ?? seite?.quellenabrufpfad;
  return pfad == null || pfad === "rp-" + seite.source_id;
}
function amtlicherFassungstitel(seite) {
  if (typeof seite?.title !== "string") return null;
  const titel = hibTitel(seite.title);
  // HIB-Original und amtlicher RSS kodieren denselben bedingten Trennstrich unterschiedlich.
  return /^https:\/\/www\.bundestag\.de\/presse\/hib\/kurzmeldungen-\d+$/.test(seite.url)
    ? titel.replaceAll("&shy;", "\u00ad") : titel;
}
function amtlicheFassungsgleichheit(kanonisch, fundstelle) {
  if (kanonisch?.link_type !== "direct" || fundstelle?.link_type !== "direct") return false;
  if (typeof kanonisch.id !== "string" || !/^rd-[a-f0-9]{64}$/.test(kanonisch.id)
    || fundstelle.id !== kanonisch.id) return false;
  const govdata = require("./quellen-bundesregierung-govdata");
  if (govdata.claims(fundstelle)) return kanonisch.url === fundstelle.url
    && kanonisch.canonical_url === fundstelle.canonical_url && govdata.belegtGleicheFassung(kanonisch, fundstelle);
  if (!amtlicheArtikelAdresse(kanonisch.url) || !amtlicheArtikelAdresse(kanonisch.canonical_url)
    || fundstelle.url !== kanonisch.url
    || fundstelle.canonical_url !== kanonisch.canonical_url) return false;
  const amtlich = seite => ["bundestag", "committee"].includes(seite?.source_type)
    && AMTLICHE_QUELLENFAMILIE.test(seite?.source_id || "")
    && amtlicherHerausgebername(seite) && amtlicherAbrufpfadPasst(seite);
  if (!amtlich(kanonisch) || !amtlich(fundstelle)) return false;
  // Zwei vorhandene, aber WIDERSPRUECHLICHE Auszuege sind eine echte andere
  // Fassung. Das entscheidet der bestehende Versionspfad, nicht diese Gleichheit.
  const links = typeof kanonisch.summary === "string" ? kanonisch.summary : null;
  const rechts = typeof fundstelle.summary === "string" ? fundstelle.summary : null;
  if (links !== null && rechts !== null && links !== rechts) return false;
  if (links === null && rechts === null) {
    // Beide textlos (belegt: Ausschuss-Tagesordnung als PDF): Kennung, Adresse und
    // Herausgeberfamilie belegen allein dieselbe amtliche Veroeffentlichung.
    if (typeof kanonisch.title !== "string" || typeof fundstelle.title !== "string") return false;
  } else {
    const a = amtlicherFassungstitel(kanonisch), b = amtlicherFassungstitel(fundstelle);
    if (!a || !b) return false;
    if (!(a === b || a === b + AMTLICHER_HERAUSGEBERSUFFIX
      || b === a + AMTLICHER_HERAUSGEBERSUFFIX)) return false;
  }
  const linksZeit = kanonisch.published_at === null ? null : Date.parse(kanonisch.published_at);
  const rechtsZeit = fundstelle.published_at === null ? null : Date.parse(fundstelle.published_at);
  // Eine Seite ohne Veroeffentlichungsdatum ist nur Fundstelle. Vorhandene Zeiten
  // duerfen sich hoechstens um die belegte Feed-Toleranz (15 min) unterscheiden.
  if (linksZeit === null || rechtsZeit === null) return true;
  return Number.isFinite(linksZeit) && Number.isFinite(rechtsZeit)
    && Math.abs(rechtsZeit - linksZeit) <= 15 * 60000;
}

// Ein textloser Indexfund kann den bereits gespeicherten amtlichen Artikel
// erneut belegen. Der Suchstand bleibt getrennt und liefert keinen Modelltext.
function hibFundBestaetigtOriginal(amtlich, fund) {
  return fund?.summary === null && amtlich?.source_id === "bundestag"
    && amtlicherHibFeedstand(amtlich, { ...fund, quellenabrufpfad: fund.raw?.retrievalPathId })
    && require("./quellen-auszug").hatOriginalinhalt(amtlich);
}

// Nur derselbe amtliche Direktabruf kann eine ältere Fassung ablösen.
function amtlicheDirektNachfolge(neu, alt) {
  if (!["ministry", "bundestag", "committee"].includes(neu?.source_type)
    || neu.source_id === "dip" || require("./artikelstand").leseStand(neu)
    || neu.source_type !== alt?.source_type || neu.link_type !== "direct" || alt.link_type !== "direct"
    || !/^rd-[a-f0-9]{64}$/.test(neu.id || "") || neu.id !== alt.id
    || !/^[a-z0-9-]+$/.test(neu.source_id || "") || neu.source_id !== alt.source_id
    || neu.raw?.retrievalPathId !== "rp-" + neu.source_id
    || neu.source_name !== alt.source_name || !neu.title || neu.title !== alt.title
    || neu.url !== alt.url || neu.canonical_url !== alt.canonical_url
    || !Number.isFinite(Date.parse(alt.published_at)) || !(Date.parse(neu.published_at) > Date.parse(alt.published_at))) return false;
  try {
    return [neu.url, neu.canonical_url].every(value => {
      const url = new URL(value);
      return url.protocol === "https:" && !url.port && !url.username && !url.password && !url.search && !url.hash;
    });
  } catch { return false; }
}

function amtlicherNeuerFeedtext(neu, alt) {
  const { hatOriginalinhalt } = require("./quellen-auszug");
  if (neu?.source_id !== "bundesregierung" || !alt || typeof neu.summary !== "string"
    || Buffer.byteLength(neu.summary, "utf8") > 1280 || !hatOriginalinhalt(neu)
    || typeof alt.summary !== "string" || !/[A-Za-z0-9ÄÖÜäöüß]/u.test(alt.summary)) return false;
  // Dieselbe geschlossene Wortklasse und derselbe Fallwechsel wie im Schreibvertrag.
  const woerter = s => new Set(s.replace(/[A-ZÄÖÜ]/gu, c => c.toLowerCase())
    .match(/[a-z0-9äöüß]{5,}/gu) || []);
  const vorher = woerter(alt.summary);
  return [...woerter(neu.summary)].filter(w => !vorher.has(w)).length >= 4;
}

// Plenarseiten des Bundestags: Ankündigung, Debatte und Ergebnis stehen nacheinander unter
// derselben Adresse, meist mit neuer Überschrift.
const istBundestagsseite = url => require("./bundestag-artikelstand").BUNDESTAG_ARTIKEL_URL.test(url || "");

// Kurzmeldungen (hib) haben eine feste Adresse. Der Suchindex hängt den Herausgeber an die Überschrift.
const istKurzmeldung = url => /^https:\/\/(?:www\.)?bundestag\.de\/presse\/hib\/kurzmeldungen-\d+$/.test(url || "");
const gleicherKurzmeldungstitel = (a, b) => {
  const kern = t => hibTitel(t).replace(/ - Deutscher Bundestag$/, "");
  return typeof a === "string" && typeof b === "string" && Boolean(kern(a)) && kern(a) === kern(b);
};

// Anlass 19.12.2026: Das Ergebnis der Rentenabstimmung lag im Archiv, gespeichert und
// ausgewertet blieb die Ankündigung. Nur der später gelesene, datierte Feed des Bundestags
// löst die gespeicherte Fassung ab. Eine datierte Fassung mit Text weicht nur einer neueren.
function neuereBundestagsseite(neu, alt) {
  const { hatOriginalinhalt } = require("./quellen-auszug");
  if (neu?.source_id !== "bundestag" || neu.source_type !== "bundestag" || !amtlicherHerausgebername(neu)
    || neu.raw?.retrievalPathId !== "rp-bundestag" || neu.link_type !== "direct" || alt?.link_type !== "direct"
    || !/^rd-[a-f0-9]{64}$/.test(neu.id || "") || neu.id !== alt.id
    || neu.url !== alt.url || neu.canonical_url !== alt.canonical_url || !istBundestagsseite(neu.url)
    || !neu.title || !hatOriginalinhalt(neu)) return false;
  const datum = Date.parse(neu.published_at), gelesen = Date.parse(neu.retrieved_at);
  if (!(datum <= gelesen) || !(Date.parse(alt.retrieved_at) < gelesen)) return false;
  if (alt.published_at == null || !hatOriginalinhalt(alt)) return true;
  const bisher = Date.parse(alt.published_at);
  // Der Bundestag tauscht Überschrift und Text oft aus, ohne das Datum zu ändern.
  if (bisher === datum) return neu.title !== alt.title || neu.summary !== alt.summary;
  // Ankündigungen tragen oft ein Datum nach ihrem Abruf. Das ist kein erreichter Stand.
  return bisher < datum || bisher > Date.parse(alt.retrieved_at);
}

// Dieselbe Quelle liefert ihren eigenen Artikel spaeter mit neuer Ueberschrift, ohne das Datum
// zu aendern oder ohne je eines zu nennen (22.12.2026: Ergebnis statt Ankuendigung im Ausschuss-RSS).
function neuGeleseneFassung(neu, alt) {
  const weg = doc => doc?.raw?.retrievalPathId ?? doc?.quellenabrufpfad ?? null;
  const [datum, bisher] = [neu, alt].map(doc => doc?.published_at == null ? null : Date.parse(doc.published_at));
  return /^rd-[a-f0-9]{64}$/.test(neu?.id || "") && neu.id === alt?.id
    && typeof neu.url === "string" && neu.url === alt.url && neu.canonical_url === alt.canonical_url
    && neu.link_type === "direct" && alt.link_type === "direct"
    && Boolean(neu.source_id) && ["source_id", "source_name", "source_type"].every(k => neu[k] === alt[k])
    && neu.source_type !== "person" && weg(neu) !== null && weg(neu) === weg(alt)
    && !istGoogleArtikelProxy(neu.raw?.originalUrl ?? neu.quellensuchlink)
    && Boolean(neu.title) && neu.title !== alt.title && datum === bisher
    && Date.parse(neu.retrieved_at) > Date.parse(alt.retrieved_at);
}

// Zuerst fand die Suche nur die Ueberschrift, dann liefert die Quelle denselben Artikel mit Text.
// Name, Ueberschrift und Uhrzeit weichen dabei oft ab oder sind gleich; es zaehlen Adresse und Text.
function originalNachTextlosemFund(neu, alt) {
  if (!/^rd-[a-f0-9]{64}$/.test(neu?.id || "") || neu.id !== alt?.id || !neu.url || neu.url !== alt.url
    || neu.canonical_url !== alt.canonical_url || neu.link_type !== "direct" || alt.link_type !== "direct"
    || [neu, alt].some(doc => doc.source_type === "person" || doc.document_type != null)
    || (typeof alt.summary === "string" ? alt.summary.trim() : alt.summary != null)
    || istGoogleArtikelProxy(neu.raw?.originalUrl ?? neu.quellensuchlink)
    || !Number.isFinite(Date.parse(neu.published_at)) || !(Date.parse(neu.retrieved_at) > Date.parse(alt.retrieved_at))) return false;
  try { const url = new URL(neu.url); if (url.protocol !== "https:" || url.pathname === "/" || url.hostname === "news.google.com") return false; }
  catch { return false; }
  return require("./quellen-auszug").hatOriginalinhalt(neu);
}

// DIP meldet eine Drucksache oft zuerst nur mit Überschrift und Urheber. Der amtliche Text folgt Tage später (Befund
// 01.01.2027: bei acht Dokumenten lag er nur im Archiv). Er gehört in dieselbe Dokumentzeile, wenn der geprüfte DIP-Beleg
// (Kennung, Überschrift, Adresse, Datum, Urheber) unverändert ist, die Zeile noch keinen eigenen Text trägt und die
// Rechteliste den Text freigibt. Urheber, Ressort und Überweisung sind DIP-Angaben und kein Text der Drucksache.
function dipTextNachTitel(neu, alt) {
  const weg = doc => doc?.raw?.retrievalPathId ?? doc?.quellenabrufpfad;
  if (neu?.source_id !== "dip" || alt?.source_id !== "dip" || weg(neu) !== "rp-dip" || weg(alt) !== "rp-dip"
    || !DIP_DRUCKSACHE.test(neu.url || "") || !gleicherStand(neu, alt) || !(Date.parse(neu.retrieved_at) >= Date.parse(alt.retrieved_at))) return false;
  const DIP = require("./dip-quellfelder"), [neuBeleg, altBeleg] = [neu, alt].map(doc => DIP.quellenangaben(doc));
  return Boolean(neuBeleg && altBeleg) && neuBeleg.quellfelderHash === altBeleg.quellfelderHash
    && !DIP.auszugOhneMetadaten(alt.summary, altBeleg) && Boolean(DIP.auszugOhneMetadaten(neu.summary, neuBeleg))
    // Eine schon belegte Überweisung darf dabei nicht verloren gehen. Dann trägt erst die nächste Lesung mit beidem nach.
    && (!altBeleg.ueberweisungLautDIP || Boolean(neuBeleg.ueberweisungLautDIP))
    && require("./quellenrechte-anzeige").beitragsrecht(neu) === "frei";
}

// Der nachgelieferte Text macht das Dokument nicht ein zweites Mal „neu“: Die Zeile behält die Zeit, zu der es bei HELMUT
// ankam. Nur eine bisher unbekannte Ausschussüberweisung ist eine Neuigkeit und zählt mit ihrer eigenen Abrufzeit.
function abrufzeitNachTextnachtrag(neu, alt) {
  const ueberweisung = doc => JSON.stringify(require("./dip-quellfelder").quellenangaben(doc)?.ueberweisungLautDIP ?? null);
  return dipTextNachTitel(neu, alt) && ueberweisung(neu) === ueberweisung(alt) ? alt.retrieved_at : neu.retrieved_at;
}

// Welche gespeicherte Fassung weicht der neu gelesenen? Beide liegen vorher im Archiv. Ein
// Suchtreffer ohne Text weicht dem Original, sonst bliebe er in der Datenbank massgeblich.
function loestGespeicherteFassungAb(neu, alt) {
  if (ueberholteBregDatei(neu, alt)) return false;
  return neuereBundestagsseite(neu, alt) || originalNachTextlosemFund(neu, alt) || dipOriginalNachTextlosemFund(neu, alt) || dipTextNachTitel(neu, alt)
    || offeneBregFassung(neu, alt) || (neuGeleseneFassung(neu, alt) && require("./quellen-auszug").hatOriginalinhalt(neu));
}

// Ein Fund ohne Text zu einem schon gespeicherten Artikel. Er nennt oft nur den Verlag anders und
// enthaelt nichts Eigenes. "gleich": dieselbe Ueberschrift, massgeblich ist der gespeicherte Artikel
// mit seinem eigenen Abschluss. "anders": Die Adresse traegt eine andere Ueberschrift. Der Fund gilt
// dann nie als gelesen, sondern bekommt einen eigenen Auftrag. Sonst null.
function textloserFund(kanonisch, fund) {
  if (!kanonisch || !fund || !/^rd-[a-f0-9]{64}$/.test(fund.id || "") || fund.id !== kanonisch.id
    || fund.url !== kanonisch.url || fund.canonical_url !== kanonisch.canonical_url
    || !(fund.summary == null || (typeof fund.summary === "string" && !fund.summary.trim()))
    || fund.link_type !== kanonisch.link_type || fund.document_type != null || kanonisch.document_type != null
    || [fund, kanonisch].some(doc => doc.source_type === "person" || typeof doc.title !== "string" || !doc.title.trim()))
    return null;
  const kern = doc => hibTitel(require("./herausgeber").titelRumpf(doc)).trim();
  const gleicherTitel = fund.title === kanonisch.title || (Boolean(kern(fund)) && kern(fund) === kern(kanonisch));
  if (fund.link_type === "publisher")
    return fund.url === null && fund.canonical_url === null && gleicherTitel
      && Number.isFinite(Date.parse(fund.published_at)) && Date.parse(fund.published_at) === Date.parse(kanonisch.published_at)
      ? "gleich" : null;
  if (fund.link_type !== "direct") return null;
  try {
    const url = new URL(fund.url), kanon = new URL(fund.canonical_url);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.pathname === "/"
      || url.hostname.replace(/^www\./, "") !== kanon.hostname || kanon.hostname === "news.google.com") return null;
  } catch { return null; }
  return gleicherTitel ? "gleich" : "anders";
}

module.exports = { loestGespeicherteFassungAb, offeneBregFassung, ueberholteBregDatei, dipOriginalNachTextlosemFund, dipTextNachTitel, abrufzeitNachTextnachtrag, originalNachTextlosemFund, neuGeleseneFassung, textloserFund, istBundestagsseite, istKurzmeldung, gleicherKurzmeldungstitel, neuereBundestagsseite, amtlicheDirektNachfolge, amtlicherNeuerFeedtext, gleicherStand, gleicherStandMitVerlagsalias,
  gleicheHerausgeberMetadaten, gleicheBelegteVerlagsMetadaten, amtlicherHibFeedstand,
  textloseWirtschaftswocheFundstelle, textloseTazFundstelle, bundesregierungOriginalNachSuchfund,
  bregSuchfundFuerErstbindung, bregOriginalFuerErstbindung,
  amtlicherAusschussFeedstand, amtlicherDipAusschussFeedstand, amtlicherHibAusschussFeedstand,
  amtlicheFassungsgleichheit, hibFundBestaetigtOriginal, istGoogleArtikelProxy };
