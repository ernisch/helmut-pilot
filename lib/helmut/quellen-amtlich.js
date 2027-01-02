"use strict";
// Drei amtliche Quellen, jede so eng wie ihr belegtes Recht (docs/betrieb/quellenrechte-20261230.md, Originale gelesen am 31.12.2026):
//   EU-Kommission, Vertretung in Deutschland: Auszug, CC BY 4.0 laut https://commission.europa.eu/legal-notice_en
//   Bundesgesetzblatt Teil I: nur Titel, Fundstelle, Datum, Ressort, Sachgebiet und Link. Einzelseiten und PDF werden nie abgerufen.
//   Amt für Statistik Berlin-Brandenburg: Auszug aus Pressemitteilungen, CC BY 3.0 DE laut Impressum.
// Jede Seite muss ihren Rechtehinweis selbst tragen. Trägt sie einen abweichenden, bleiben Überschrift, Datum und Link.
const { isDeepStrictEqual } = require("node:util");
const { hash } = require("./briefing-speicher");
const { protokollGrund } = require("./redact");

const TEXT_MAX = 1200, TAG_MS = 86400000, VERALTET_TAGE = 30;
const REGIONALPAKETE = ["regional-berlin", "regional-brandenburg"];
const klar = wert => require("./quellen-auszug").plain(wert).replace(/\s+([:.,])(?=\s|$)/g, "$1");
const deutschesDatum = wert => { const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(wert); return m ? `${m[3]}-${m[2]}-${m[1]}` : ""; };
const politik = zusatz => ({ commercialUseApproved: true, fullTextAllowed: false, imagesAllowed: false, aiTrainingAllowed: false, ...zusatz });
const quelle = zusatz => ({ type: "official", evidenceRole: "official_primary", priority: 80, active: false, preparedOnly: true,
  coverageClasses: ["amtliche_daten"], rightsReviewRequired: false, ...zusatz });

// ── EU-Kommission, Vertretung in Deutschland ───────────────────────────────────
const EU_HOST = "germany.representation.ec.europa.eu";
const EU = {
  ID: "amt-eu-vertretung-rss", KURZ: "eu-vertretung", HOST: EU_HOST, NAME: "Europäische Kommission, Vertretung in Deutschland",
  URL: `https://${EU_HOST}/node/2/rss_de`, METHODE: "rss", TAGE: 14, MAX: 10, mitText: true,
  LIZENZ: "https://creativecommons.org/licenses/by/4.0/", LIZENZNAME: "CC BY 4.0", URHEBER: "© Europäische Union. ", originalLabel: "Meldung der Vertretung",
  artikelUrl: url => typeof url === "string" && url.length <= 400
    && /^https:\/\/germany\.representation\.ec\.europa\.eu\/nachrichten-und-veranstaltungen\/pressemitteilungen\/[a-z0-9-]+-20\d{2}-\d{2}-\d{2}(?:-\d+)?_de$/.test(url),
  abrufUrl: url => url,
  eintraege: async ({ leseFeed }) => leseFeed(EU.URL, 40),
  // Der Rechtliche Hinweis der Kommission gilt für ihre Websites. Die Fußzeile jeder Meldung verweist darauf.
  rechtehinweis: seite => /<a\b[^>]*href="https:\/\/commission\.europa\.eu\/legal-notice_de"/i.test(seite),
  andereLizenz: /creativecommons\.org\/licenses\/(?!by\/4\.0)/i,
  textteil(seite) {
    const anfang = seite.split('<article dir="ltr">');
    if (anfang.length !== 2 || !/<h1\b[^>]*class="ecl-page-header__title"/i.test(anfang[0])) return null;
    const ende = anfang[1].indexOf("</main>");
    return ende < 0 ? null : anfang[1].slice(0, ende);
  }
};
EU.QUELLE = quelle({ id: EU.ID, name: EU.NAME, url: EU.URL, crawlMethod: "rss", maxItems: EU.MAX, packageKeys: ["bund-basis"],
  usagePolicy: politik({ status: "licensed_excerpt", scope: "title_link_and_licensed_excerpt", textLicense: "CC-BY-4.0",
    note: "Auszug aus Meldungen der Vertretung mit Quellenangabe und Hinweis auf Kürzung. Keine Bilder, keine Inhalte Dritter.",
    evidenceUrls: ["https://commission.europa.eu/legal-notice_en"] }) });

// ── Bundesgesetzblatt Teil I ───────────────────────────────────────────────────
const BGBL_FUNDSTELLE = /^BGBl\. (20\d{2}) I Nr\. ([1-9]\d{0,3}[a-z]?)$/;
const BGBL = {
  ID: "amt-bgbl-1-rss", KURZ: "bundesgesetzblatt", HOST: "recht.bund.de", NAME: "Bundesgesetzblatt Teil I",
  URL: "https://www.recht.bund.de/rss/feeds/rss_bgbl-1.xml", METHODE: "rss", TAGE: 7, MAX: 20, mitText: false, originalLabel: "Bundesgesetzblatt",
  artikelUrl: url => typeof url === "string" && /^https:\/\/www\.recht\.bund\.de\/eli\/bund\/bgbl-1\/20\d{2}\/[1-9]\d{0,3}[a-z]?$/.test(url),
  // Der Feed nennt bis zu 500 Einträge. Gelesen wird nur, was jünger als TAGE ist, davon höchstens MAX.
  eintraege: async ({ leseRoh }) => leseBgbl(await leseRoh(BGBL.URL))
};
BGBL.QUELLE = quelle({ id: BGBL.ID, name: BGBL.NAME, url: BGBL.URL, crawlMethod: "rss", maxItems: BGBL.MAX, packageKeys: ["bund-basis"],
  // Die geschäftliche Nutzung ist nicht ausdrücklich erlaubt. Der Weg bleibt aus, bis der Betreiber ihn eigens einschaltet.
  rightsReviewRequired: true,
  usagePolicy: politik({ status: "metadata_only", scope: "title_link_metadata", commercialUseApproved: false,
    note: "Nur Titel, Fundstelle, Datum, Ressort, Sachgebiet und Link. Nutzungshinweise der Website nicht gelesen, robots.txt sperrt sie.",
    evidenceUrls: ["https://www.recht.bund.de/de/service/webservice/webservice_node.html"] }) });

function leseBgbl(xml) {
  const innen = typeof xml === "string" && !/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)
    && /^\s*(?:<\?xml[^?]*\?>\s*)?<rss\b[^>]*>\s*<channel\b[^>]*>([\s\S]*)<\/channel>\s*<\/rss>\s*$/.exec(xml)?.[1];
  const bloecke = innen ? innen.match(/<item>[\s\S]*?<\/item>/g) || [] : [];
  if (!innen || (innen.match(/<item\b/g) || []).length !== bloecke.length) throw Error("bundesgesetzblatt-feed-ungueltig");
  return bloecke.map(block => {
    const feld = name => klar(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(block)?.[1] || "");
    const [, fundstelle = "", tag = ""] = /^(BGBl\. 20\d{2} I Nr\. \S+) vom (\d{2}\.\d{2}\.\d{4})$/.exec(feld("meta:fundstelle")) || [];
    const datum = feld("pubDate"), amtlich = feld("title"), kurz = feld("meta:shortTitle");
    // Widersprechen sich Datum und Fundstelle, ist der Eintrag nicht sicher gelesen.
    if (!amtlich || !fundstelle || deutschesDatum(tag) !== datum) return { url: feld("link") };
    const platz = 300 - fundstelle.length - 3, gekuerzt = amtlich.length > platz;
    const voll = gekuerzt && kurz ? `${kurz}: ${amtlich}` : amtlich;
    const titel = gekuerzt ? voll.slice(0, platz - 2).replace(/\s+\S*$/, "") + " …" : amtlich;
    const sachgebiet = feld("meta:sachgebiet").split("; ").filter(Boolean).slice(0, 5).join("; ");
    return { title: `${titel} (${fundstelle})`, url: feld("link"), publishedAt: datum,
      fakten: { fundstelle, ressort: feld("meta:initiant").slice(0, 200) || null, sachgebiet: sachgebiet.slice(0, 400) || null, titelGekuerzt: gekuerzt } };
  });
}

function faktenGueltig(f, title, url) {
  const m = BGBL_FUNDSTELLE.exec(f?.fundstelle || ""), text = (wert, max) => wert === null || typeof wert === "string" && wert.length > 0 && wert.length <= max;
  return Boolean(m) && url.endsWith(`/${m[1]}/${m[2]}`) && title.endsWith(` (${f.fundstelle})`)
    && text(f.ressort, 200) && text(f.sachgebiet, 400) && typeof f.titelGekuerzt === "boolean" && Object.keys(f).length === 4;
}

// ── Amt für Statistik Berlin-Brandenburg ───────────────────────────────────────
const STAT = {
  ID: "amt-statistik-bbb-presse", KURZ: "statistik-bbb", HOST: "statistik-berlin-brandenburg.de", NAME: "Amt für Statistik Berlin-Brandenburg",
  URL: "https://www.statistik-berlin-brandenburg.de/presse/", METHODE: "html", TAGE: 14, MAX: 10, mitText: true,
  LIZENZ: "https://creativecommons.org/licenses/by/3.0/de/", LIZENZNAME: "CC BY 3.0 DE", originalLabel: "Pressemitteilung des Amtes",
  artikelUrl: url => typeof url === "string" && url.length <= 400
    && /^https:\/\/www\.statistik-berlin-brandenburg\.de\/presse\/20\d{2}\/\d{1,4}-[A-Za-z0-9_-]+$/.test(url),
  // Das Amt nennt die Adresse ohne Schrägstrich als maßgeblich, leitet sie aber auf die Fassung mit Schrägstrich um.
  abrufUrl: url => `${url}/`,
  // Einen Feed gibt es nicht. Die Presseseite nennt Datum, Art und Überschrift, die Sitemap nicht.
  eintraege: async ({ leseRoh }) => {
    const html = ohneCode(await leseRoh(STAT.URL)), bloecke = html.match(/<article\b[^>]*class="afs-item-result\b[\s\S]*?<\/article>/g) || [];
    return bloecke.filter(b => />Pressemitteilung<\/span>/.test(b)).map(b => {
      const m = /<a\b[^>]*href="(\/presse\/[^"]+)"[^>]*>\s*<h4\b[^>]*>([\s\S]*?)<\/h4>/.exec(b);
      return { title: klar(m?.[2] || ""), url: m ? `https://www.${STAT.HOST}${m[1].replace(/\/$/, "")}` : "",
        publishedAt: deutschesDatum(/<span\b[^>]*>(\d{2}\.\d{2}\.\d{4})<\/span>/.exec(b)?.[1] || "") };
    });
  },
  rechtehinweis: seite => /Diese Seite steht unter einer Creative Commons Namensnennung 3\.0 Deutschland Lizenz/.test(klar(seite))
    && /href="https?:\/\/creativecommons\.org\/licenses\/by\/3\.0\/de\/"/.test(seite),
  andereLizenz: /creativecommons\.org\/licenses\/(?!by\/3\.0\/de\/)/i,
  textteil(seite) {
    const anfang = seite.split("pm-header-section");
    if (anfang.length !== 2) return null;
    const start = anfang[1].indexOf("</section>"), rest = anfang[1].slice(start);
    const ende = rest.search(/afs-contact-card|Ähnliche Pressemitteilungen/);
    return start < 0 || ende < 0 ? null : rest.slice(0, ende);
  }
};
STAT.QUELLE = quelle({ id: STAT.ID, name: STAT.NAME, url: STAT.URL, crawlMethod: "html", evidenceRole: "data_source", maxItems: STAT.MAX,
  packageKeys: REGIONALPAKETE,
  usagePolicy: politik({ status: "licensed_excerpt", scope: "title_link_and_licensed_excerpt", textLicense: "CC-BY-3.0-DE",
    note: "Auszug nur aus Pressemitteilungen mit Lizenzhinweis auf der Seite. Keine Berichte, Datenbanken, Bilder oder Grafiken.",
    evidenceUrls: ["https://www.statistik-berlin-brandenburg.de/impressum/"] }) });

// ── Gemeinsamer Weg ────────────────────────────────────────────────────────────
const ANBIETER = [EU, BGBL, STAT];
for (const a of ANBIETER) a.PATH_ID = `rp-${a.ID}`;
const QUELLEN = ANBIETER.map(a => a.QUELLE);

function anbieter(q = {}) {
  const ids = [q.id, q.sourceId, q.source_id, q.primary_source_id, q.parlamentsdatenHerkunft?.sourceId, q.raw?.parlamentsdatenHerkunft?.sourceId];
  const wege = [q.retrievalPathId, q.raw?.retrievalPathId];
  return ANBIETER.find(a => ids.includes(a.ID) || wege.includes(a.PATH_ID)) || null;
}
const beansprucht = q => anbieter(q || {}) !== null;

function istQuelle(q) {
  const a = anbieter(q || {});
  return Boolean(a) && q.id === a.ID && q.retrievalPathId === a.PATH_ID && q.crawlMethod === a.METHODE && q.url === a.URL
    && (q.rssUrls == null || Array.isArray(q.rssUrls)) && [q.rssUrl, ...(q.rssUrls || [])].filter(Boolean).every(url => url === a.URL);
}

// Pressemitteilungen des Landesamts gehen nur an Mandate, denen die vorhandene Regionslogik Berlin oder Brandenburg zuordnet.
function profilGeeignet(pfadId, profil) {
  if (![STAT.ID, STAT.PATH_ID].includes(pfadId)) return true;
  return require("./quellenarchitektur/profile-packages").resolveProfilePackages(profil).all.some(key => REGIONALPAKETE.includes(key));
}

function ohneCode(html) {
  if (typeof html !== "string") return "";
  return html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
}

// Textanfang einer Meldung. null: Die Seite trägt einen abweichenden Rechtehinweis. Fehler: Seite oder Rechtehinweis nicht erkannt.
// Endet die Kürzung in einem Zitat, geht der Auszug nur bis zum Satz davor. Ein offenes Zitat ließe eigene Worte wie fremde aussehen.
function ohneOffenesZitat(text) {
  let offen = -1;
  for (const { 0: zeichen, index } of text.matchAll(/[„“”"]/g)) {
    if (zeichen === "„") { if (offen < 0) offen = index; }
    else offen = offen < 0 && zeichen === '"' ? index : -1;
  }
  return offen < 0 ? text : require("./quellen-auszug").satzpraefix(text.slice(0, offen).trim(), TEXT_MAX);
}

function auszug(a, url, html) {
  const { satzpraefix, stoertext } = require("./quellen-auszug"), seite = ohneCode(html);
  const canonical = seite.match(/<link\b[^>]*\brel="canonical"[^>]*>/gi) || [];
  const teil = canonical.length && canonical.every(c => c.includes(`href="${url}"`)) ? a.textteil(seite) : null;
  if (teil === null) throw Error(`${a.KURZ}-seitenformat-unbekannt`);
  if (!a.rechtehinweis(seite)) throw Error(`${a.KURZ}-rechtehinweis-fehlt`);
  // Bilder, Tabellen, Zitatkästen und Grafiken bleiben draußen, weil sie andere Rechteinhaber haben können.
  const text = teil.replace(/<(figure|table|aside|blockquote|dl|iframe|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  if (a.andereLizenz.test(seite) || /©|&copy;|\(c\)\s*(?:19|20)\d{2}|copyright|all rights reserved|alle rechte vorbehalten|(?:mit freundlicher|nur (?:mit|nach)[^.<]{0,40}) genehmigung|nachdruck/i.test(text)
    || /<meta\b[^>]*name=["']robots["'][^>]*(?:noindex|nosnippet|noai)/i.test(seite)) return null;
  const absaetze = [];
  for (const [, roh] of text.replace(/<br\s*\/?>\s*<br\s*\/?>/gi, "</p><p>").matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const absatz = klar(roh);
    // Ab hier folgen Kontakte und Verweise, kein Text der Meldung.
    if (/^(?:Pressekontakt|Pressestelle|Anfragen von|Weitere Informationen|Ausführliche Informationen|Bitte beachten)/.test(absatz)) break;
    if (absatz.length >= 60 && /[.!?][”“"'’»)]*$/u.test(absatz) && !/^(?:Bild|Foto|Quelle|Abbildung|Tabelle|Grafik)\b/.test(absatz)) absaetze.push(absatz);
  }
  const content = ohneOffenesZitat(satzpraefix(absaetze.join(" "), TEXT_MAX));
  if (content.length < 60 || stoertext(content)) throw Error(`${a.KURZ}-text-nicht-erkannt`);
  return content;
}

// Gespeicherte Meldungen mit Auszug, deren Seite heute nicht erneut geladen wird. Korrekturen fallen trotzdem auf: Solange eine
// Meldung im Tagesfenster liegt, wird sie täglich gelesen, danach noch einmal am siebten Tag. Ändern sich Überschrift oder Datum
// in der Liste, wird sie sofort neu gelesen. Ohne lesbare Ablage werden alle Seiten geladen.
const KONTROLLE_TAG = 7;
async function ausAblage(a, kandidaten, leseAblage) {
  const bekannt = new Map();
  if (!kandidaten.length || !leseAblage) return bekannt;
  let rows;
  try { rows = await leseAblage(kandidaten.map(e => e.url)); }
  catch (error) { console.warn(`[${a.KURZ}] Ablage nicht lesbar, alle Seiten werden geladen: ${protokollGrund(error)}`); return bekannt; }
  const gesehen = new Set();
  for (const row of rows) { // Die neueste Fassung kommt zuerst, nur sie zählt.
    const e = kandidaten.find(x => x.url === row.url), m = lese(row);
    if (!e || gesehen.has(e.url)) continue;
    gesehen.add(e.url);
    if (m?.scope === "licensed_abstract_excerpt" && row.title === e.title && Date.parse(m.publishedAt) === Date.parse(e.publishedAt)) bekannt.set(e.url, row.summary);
  }
  return bekannt;
}

// Liefert die neuen Meldungen. Alles, was nicht sicher „nichts Neues“ heißt, ist ein Fehler und damit eine sichtbare Störung.
async function rufeAb(source, { abruf, leseFeed, leseAblage, now, pruefeAbbruch = () => {}, meldeTeilausfall = () => {} }) {
  const a = anbieter(source);
  if (!istQuelle(source)) throw Error(`${a?.KURZ || "amtlich"}-feedidentitaet`);
  const jetzt = Number(new Date((typeof now === "function" ? now() : now) ?? Date.now()));
  const lade = async (url, ziel = url) => {
    // allowedHost verlangt die Stufe frei. Beim Bundesgesetzblatt gilt nur titel, dort hält die genaue Zieladresse den Host fest.
    const antwort = await abruf(url, a.mitText ? { allowedHost: a.HOST } : {});
    pruefeAbbruch();
    if (antwort.status && (antwort.status < 200 || antwort.status >= 300) || antwort.finalUrl !== ziel) throw Error(`${a.KURZ}-abruf-nicht-bestaetigt`);
    return antwort.body;
  };
  const roh = await a.eintraege({ leseRoh: lade, leseFeed: (url, max) => leseFeed(url, max, { allowedHost: a.HOST }) });
  pruefeAbbruch();
  const zeit = e => require("./quellen-publikationszeit").publikationszeit(e.publishedAt || "");
  const lesbar = roh.map(e => ({ ...e, title: klar(e.title || ""), publishedAt: zeit(e) }))
    .filter(e => e.title && e.title.length <= 300 && a.artikelUrl(e.url) && e.publishedAt && Date.parse(e.publishedAt) <= jetzt + TAG_MS);
  if (!roh.length) throw Error(`${a.KURZ}-liste-leer`);
  if (!lesbar.length) throw Error(`${a.KURZ}-eintraege-unbekannt`);
  if (lesbar.length < roh.length) console.warn(`[${a.KURZ}] ${roh.length - lesbar.length} von ${roh.length} Einträgen nicht lesbar`);
  const alter = e => (jetzt - Date.parse(e.publishedAt)) / TAG_MS;
  const sortiert = [...new Map(lesbar.map(e => [e.url, e])).values()].sort((x, y) => Date.parse(y.publishedAt) - Date.parse(x.publishedAt));
  if (alter(sortiert[0]) > VERALTET_TAGE) throw Error(`${a.KURZ}-liste-veraltet`);
  const neu = sortiert.filter(e => alter(e) <= a.TAGE), auswahl = neu.slice(0, a.MAX);
  if (neu[a.MAX] && alter(neu[a.MAX]) <= 2) console.warn(`[${a.KURZ}] Mehr als ${a.MAX} Einträge in zwei Tagen, ältere davon ausgelassen`);
  if (!a.mitText) return auswahl.map(({ title, url, publishedAt, fakten }) => ({ title, url, publishedAt, content: title, amtlicheFakten: fakten }));

  const fertig = [], fehler = [], fenster = require("./artikel-tagesrelevanz").fensterTage();
  // Fehlt der Text einer frischen Meldung, gilt der Abruf als unvollständig. Ältere Lücken stehen nur im Protokoll.
  const stoere = (e, error) => { fehler.push(error); if (alter(e) <= fenster) meldeTeilausfall(); };
  const bekannt = await ausAblage(a, auswahl.filter(e => alter(e) > fenster && Math.floor(alter(e)) !== KONTROLLE_TAG), leseAblage);
  pruefeAbbruch();
  let erkannt = bekannt.size;
  for (const e of auswahl) { // Nacheinander, damit jede Behörde nur einen Abruf zugleich sieht.
    const nurTitel = { title: e.title, url: e.url, publishedAt: e.publishedAt, content: e.title };
    if (bekannt.has(e.url)) { fertig.push({ ...nurTitel, content: bekannt.get(e.url) }); continue; }
    let html;
    try { html = await lade(a.abrufUrl(e.url)); }
    catch (error) { pruefeAbbruch(); stoere(e, error); continue; } // Steht beim nächsten Lauf noch in der Liste.
    try {
      const content = auszug(a, e.url, html);
      erkannt++;
      fertig.push(content ? { ...nurTitel, content } : nurTitel);
    } catch (error) { stoere(e, error); fertig.push(nurTitel); }
  }
  if (fehler.length) console.warn(`[${a.KURZ}] ${fehler.length} von ${auswahl.length} Meldungen gestört: ${protokollGrund(fehler[0])}`);
  if (auswahl.length && !erkannt) throw fehler[0];
  return fertig;
}

function beleg(value, title, url, publishedAt, excerpt, fakten) {
  const a = anbieter(value);
  if (!a || typeof title !== "string" || !title || title.length > 300 || !a.artikelUrl(url) || !Number.isFinite(Date.parse(publishedAt))) return null;
  const mitText = excerpt != null;
  if (mitText && (!a.mitText || typeof excerpt !== "string" || !excerpt || excerpt.length > TEXT_MAX)) return null;
  if (a === BGBL ? !faktenGueltig(fakten, title, url) : fakten != null) return null;
  const nachweis = { version: 1, sourceId: a.ID, scope: mitText ? "licensed_abstract_excerpt" : "title_link_metadata", feedUrl: a.URL,
    articleUrl: url, publishedAt: new Date(publishedAt).toISOString(), titleHash: hash(title),
    ...(mitText ? { excerptHash: hash(excerpt), licenseUrl: a.LIZENZ } : {}), ...(fakten ? { fakten } : {}) };
  return { ...nachweis, belegHash: hash(nachweis) };
}

function lese(value = {}) {
  const a = anbieter(value), m = value.parlamentsdatenHerkunft || value.raw?.parlamentsdatenHerkunft;
  if (!a || !m || value.parlamentsdatenHerkunft && value.raw?.parlamentsdatenHerkunft
    && !isDeepStrictEqual(value.parlamentsdatenHerkunft, value.raw.parlamentsdatenHerkunft)) return null;
  const ids = [value.sourceId, value.source_id, value.primary_source_id].filter(Boolean);
  if (!ids.length || ids.some(id => id !== a.ID)) return null;
  // Die gespeicherte Vergleichsadresse steht ohne www.
  const adresse = String(value.url || value.canonical_url || "").replace(`https://${a.HOST}/`, `https://${new URL(a.URL).hostname}/`);
  const erwartung = beleg({ id: a.ID }, value.title, adresse, value.publishedAt || value.published_at,
    value.summary ?? require("./dedup").sourceExcerpt(value), m.fakten);
  return erwartung && isDeepStrictEqual(m, erwartung) ? erwartung : null;
}

// Eigene Kennung für den Abgleich doppelter Meldungen. Zwei Verkündungen oder die Berliner und die Brandenburger
// Fassung einer Statistik heißen oft fast gleich und sind trotzdem verschiedene Dokumente.
function kennung(value) {
  const a = anbieter(value || {});
  return a && a !== EU ? lese(value)?.articleUrl || null : null;
}

function hinweis(value) {
  const a = anbieter(value || {}), m = a && lese(value);
  if (!m) return null;
  const basis = { sourceId: a.ID, scope: m.scope, articleTitle: value.title, articleUrl: m.articleUrl, originalUrl: m.articleUrl,
    originalLabel: a.originalLabel, publishedAt: m.publishedAt };
  if (a === BGBL) {
    const { fundstelle, ressort, sachgebiet, titelGekuerzt } = m.fakten;
    return { ...basis, text: [`Quelle: Bundesgesetzblatt, ${fundstelle}.`, ressort && `Federführend: ${ressort}.`, sachgebiet && `Sachgebiet: ${sachgebiet}.`].filter(Boolean).join(" "),
      changes: `Nur Titel, Fundstelle und Link übernommen.${titelGekuerzt ? " Amtlicher Titel gekürzt." : ""}` };
  }
  return m.scope === "title_link_metadata" ? { ...basis, text: `Quelle: ${a.NAME}.`, changes: "Nur Überschrift und Link übernommen." }
    : { ...basis, licenseUrl: a.LIZENZ, text: `${a.URHEBER || ""}Quelle: ${a.NAME}: „${value.title}“. Lizenz: ${a.LIZENZNAME}.`,
      changes: "Gekürzter Auszug aus der Meldung. Zusammenfassungen stammen von Helmut." };
}

module.exports = { ANBIETER, EU, BGBL, STAT, QUELLEN, beansprucht, istQuelle, profilGeeignet, auszug, ohneOffenesZitat, rufeAb, beleg, lese, kennung, hinweis };
