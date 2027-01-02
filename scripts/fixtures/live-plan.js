"use strict";

// Der Abrufplan, wie er in Production steht. Der Bestand kommt nicht aus einer eigenen Liste: Alle Katalogwege liegen
// eingeschaltet in der Datenbank, danach laufen die echten Migrationen ab der Sperre vom 30.12.2026. Was dann noch aktiv
// ist, ist der Plan. Die Rechteliste bleibt unverändert aktiv. Alle Meldungen und Personen sind erfunden.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const ORDNER = path.join(__dirname, "../../supabase/migrations");
const SPERRE = "20261230210000_quellenrechte_sperre.sql";
// Migrationen, die der Prüfstand nicht ausführt. Eine neue, in Production noch offene Datenmigration kommt ebenfalls hier hinein.
// Das Löschen der Google-Wege ist in Production angewendet (02.01.2027 08:22 UTC, dort Version 20270102082203). Hier läuft es trotzdem
// nicht: Es verlangt exakt den Production-Bestand oder gar keinen Google-Weg, und der Prüfstand hat andere Google-Zeilen. Darum
// stehen diese hier weiter ausgeschaltet in der Datenbank, in Production nicht mehr. Die aktiven Katalogwege sind davon unberührt.
// Die Tagesordnungen weiterer Ausschüsse sind in Production noch nicht freigegeben. Mit der Anwendung dort fällt ihr Eintrag hier weg.
const AUSSCHUSSWEGE = "20270102210000_bundestag_ausschuss_tagesordnungen.sql";
const NICHT_ANGEWENDET = Object.freeze(["20270102041700_google_wege_entfernen.sql", AUSSCHUSSWEGE]);
// Aktive Katalogwege ohne die Personensuche je Mandat. Eine neue Datenmigration verändert die Zahl und macht den Lauf rot,
// bis jemand entschieden hat, ob sie in Production schon gilt.
const WEGE_IN_PRODUCTION = 23;
const tage = Object.freeze(["2027-01-12", "2027-01-13"]);
const STOERUNG = Object.freeze({ tag: tage[1], id: "fach-destatis-aktuell-rss" });

// Inhaltsweg wie auf dem Quellenworker (docs/betrieb/env-inventar.md, gelesen 01.01.2027; Hosts nach
// docs/betrieb/globale-inhaltsversorgung-20261109.md). Ohne ihn würde das Modell auch bloße Pressetitel auswerten.
const UMGEBUNG = Object.freeze({ HELMUT_ARTIKELKONTEXT: "on", HELMUT_SUCHWEGAUSZUEGE_HOSTS: ["www.dgb.de", "www.radio-hannover.de", "www.bundestag.de",
  "www.bundesrat.de", "www.bundesregierung.de", "www.bmas.de", "www.bundesgesundheitsministerium.de", "www.deutschlandfunk.de", "www.tagesschau.de",
  "www.zdfheute.de", "www.ndr.de", "www.verdi.de", "www.vdk.de", "www.cducsu.de", "www.spdfraktion.de", "www.gruene-bundestag.de", "www.die-linke.de",
  "www.dielinkebt.de"].join(",") });

const mandat = Object.freeze({
  id: "synthetik-live-plan", fullName: "Mara Beispiel", name: "Mara Beispiel", party: "SPD", faction: "SPD",
  parliamentType: "Bundestag", state: "Niedersachsen", constituency: "Stadt Hannover I",
  committees: ["Arbeit und Soziales", "Wirtschaft und Energie", "Digitales und Staatsmodernisierung"],
  // Die Stellvertretungen brauchen die übrigen Fachpakete. Ohne sie plant Helmut deren freie Quellen nicht.
  deputyCommittees: ["Gesundheit", "Umwelt, Klimaschutz, Naturschutz und nukleare Sicherheit", "Bildung, Familie, Senioren, Frauen und Jugend",
    "Angelegenheiten der Europäischen Union"],
  focusTopics: ["Arbeit", "Wirtschaft", "Digitales"], profileActive: true
});

function migrationen() {
  const ab = fs.readdirSync(ORDNER).filter(name => /^\d{14}_[a-z0-9_]+\.sql$/.test(name) && name >= SPERRE).sort();
  assert.equal(ab[0], SPERRE, "Migration der Quellensperre fehlt");
  for (const name of NICHT_ANGEWENDET) assert(ab.includes(name), `Nicht angewendete Migration fehlt: ${name}`);
  return { zurueckgehalten: ab, angewendet: ab.filter(name => !NICHT_ANGEWENDET.includes(name)) };
}

// Wege und Pakete, die erst eine spätere Migration anlegt, standen vor der Sperre nicht in der Datenbank.
// Die Kennungen stehen direkt im Insert oder in einer Hilfstabelle davor.
function spaeterAngelegt(namen) {
  const ids = new Set();
  for (const name of namen) {
    const sql = fs.readFileSync(path.join(ORDNER, name), "utf8");
    for (const [tabelle, kennung] of [["retrieval_paths", /'(rp-[a-z0-9-]+)'/g], ["source_packages", /'(pkg-[a-z0-9-]+)'/g]]) {
      if (!sql.includes(`insert into public.${tabelle}`)) continue;
      for (const [befehl] of sql.matchAll(new RegExp(`insert into (?:public\\.${tabelle}|(?!public\\.)\\w+ values)[\\s\\S]*?;`, "g")))
        for (const [, id] of befehl.matchAll(kennung)) ids.add(id);
    }
  }
  return ids;
}

function katalogVorDerSperre(mandate = [mandat]) {
  const modell = require("./google-altbestand").mitAltbestand(require("../../lib/helmut/quellenarchitektur").buildFullModel());
  // Die Wege mit eigenem Paket legt erst AUSSCHUSSWEGE an.
  const QUELLEN = require("../../lib/helmut/quellen-bundestag-termine").QUELLEN.filter(q => q.packageId !== `pkg-${q.id}`);
  const { serienKennung } = require("../../lib/helmut/landesfakten-abruf");
  const { GOOGLE_NEWS_PUBLISHER_ID } = require("../../lib/helmut/quellenarchitektur/model");
  const neu = spaeterAngelegt(migrationen().zurueckgehalten);
  const wege = [...modell.retrievalPaths.filter(w => !neu.has(w.id)),
    ...QUELLEN.map(q => ({ id: q.retrievalPathId, legacy_source_id: q.id, publisher_id: "publisher-bundestag.de",
      name: q.name || q.id, method: q.crawlMethod, url: q.url, parser: "bundestag-termine-v2" })),
    { id: "rp-rbb24-politik", legacy_source_id: "rbb24-politik", publisher_id: "publisher-rbb24.de", name: "rbb24",
      method: "rss", url: "https://www.rbb24.de/politik/index.xml/feed=rss.xml", parser: "rss-regex" },
    ...mandate.map(m => ({ id: `rp-${m.id}-news`, legacy_source_id: `${m.id}-news`, publisher_id: GOOGLE_NEWS_PUBLISHER_ID, name: "Personensuche",
      method: "googlenews_search", parser: "googlenews-batchexecute", represents_type: "person",
      url: `https://news.google.com/rss/search?q=${encodeURIComponent(`"${m.fullName}"`)}%20when%3A7d&hl=de&gl=DE&ceid=DE:de` }))];
  assert.equal(new Set(wege.map(w => w.id)).size, wege.length, "Katalogweg doppelt");
  const spalten = (zeile, namen) => Object.fromEntries(namen.filter(n => zeile[n] !== undefined).map(n => [n, zeile[n]]));
  const retrievalPaths = wege.map(w => ({ ...spalten(w, ["id", "legacy_source_id", "publisher_id", "name", "method", "url", "query",
    "parser", "expected_frequency", "priority", "is_critical", "max_items", "represents_type"]),
    // Faktenserien (Abstimmungslisten) plant Helmut nur mit bestätigtem Status, so stehen sie auch in Production.
    status: w.status === "healthy" || serienKennung(w.id) ? "healthy" : "needs_review", activation_mode: w.activation_mode === "always_on" ? "always_on" : "auto" }));
  const herausgeber = new Map([...modell.publishers, { id: "publisher-rbb24.de", name: "rbb24", canonical_domain: "rbb24.de",
    publisher_type: "media", evidence_role: "journalistic" }].map(p => [p.id, p]));
  const benutzt = new Set(retrievalPaths.map(w => w.publisher_id));
  for (const id of benutzt) assert(herausgeber.has(id), `Herausgeber fehlt: ${id}`);
  const packagePaths = [...modell.packagePaths.filter(l => !neu.has(l.retrieval_path_id) && !neu.has(l.package_id)),
    ...QUELLEN.map(q => ({ package_id: q.packageId, retrieval_path_id: q.retrievalPathId })),
    ...mandate.map(m => ({ package_id: `pkg-profil-${m.id}`, retrieval_path_id: `rp-${m.id}-news` }))]
    .map(l => ({ package_id: l.package_id, retrieval_path_id: l.retrieval_path_id }));
  // Production hat jedes Paket eingeschaltet, dem ein aktiver Weg gehört. Die Fraktionspakete bleiben ohne Weg.
  const packages = [...modell.packages.filter(p => !neu.has(p.id)).map(p => ({ ...spalten(p, ["id", "key", "name", "purpose", "is_base", "political_level"]), status: "active" })),
    ...mandate.map(m => ({ id: `pkg-profil-${m.id}`, key: `profil-${m.id}`, name: "Mandat", status: "active", is_base: false, political_level: "bund" }))];
  return { geographies: modell.geographies.map(g => ({ id: g.id, level: g.level, name: g.name, parent_id: g.parent_id ?? null })),
    publishers: [...herausgeber.values()].filter(p => benutzt.has(p.id) || p.id === "publisher-bundesregierung.de")
    .map(p => spalten(p, ["id", "name", "canonical_domain", "publisher_type", "evidence_role"])), retrievalPaths, packages, packagePaths };
}

// ── Antworten der Anbieter ─────────────────────────────────────────────────
const SPERRTEXT = "NURTITELMARKE"; // Steht in jedem Feedtext, den Helmut nicht übernehmen darf.
const vortag = tag => new Date(Date.parse(tag) - 86400000).toISOString().slice(0, 10);
const rfc = (tag, zeit) => new Date(`${tag}T${zeit}:00Z`).toUTCString().replace("GMT", "+0000");
const xml = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const feed = eintraege => ({ type: "application/rss+xml; charset=utf-8", body: `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>Feed</title>
${eintraege.map(e => `<item><title>${xml(e.titel)}</title><link>${xml(e.url)}</link><guid>${xml(e.url)}</guid><pubDate>${e.zeit}</pubDate>${
  e.autor ? `<dc:creator><![CDATA[${e.autor}]]></dc:creator>` : ""}<description><![CDATA[${e.text}]]></description>${
  e.voll ? `<content:encoded><![CDATA[${e.voll}]]></content:encoded>` : ""}</item>`).join("\n")}</channel></rss>` });

const BREG = "https://www.bundesregierung.de";
// Dieselbe Mitteilung steht im RSS-Feed (nur Überschrift erlaubt) und in der offenen Datei auf GovData (Text erlaubt).
const mitteilungen = Object.freeze(tage.map((tag, i) => Object.freeze({
  tag, url: `${BREG}/breg-de/aktuelles/${["tarifbindung-gesetzentwurf-2467474", "mindestlohn-kontrollen-2467511"][i]}`,
  titel: ["Kabinett beschließt Gesetzentwurf zur Tarifbindung", "Mindestlohn: Bundesregierung stärkt die Kontrollen"][i],
  zeit: rfc(vortag(tag), "12:30"),
  satz: ["Das Bundeskabinett hat den Gesetzentwurf zur Stärkung der Tarifbindung bei öffentlichen Aufträgen des Bundes beschlossen.",
    "Die Bundesregierung stellt der Finanzkontrolle Schwarzarbeit für Mindestlohnkontrollen zusätzliches Personal bereit."][i],
  text: [" Betriebe müssen ihren Beschäftigten bei diesen Aufträgen tarifliche Bedingungen gewähren. Der Entwurf geht nun an den Bundesrat.",
    " Geprüft werden vor allem Baustellen und Lieferdienste. Die Regelung gilt ab dem 1. April."][i]
})));
const nurImRss = Object.freeze({ url: `${BREG}/breg-de/aktuelles/wochenueberblick-kabinett-2467600`, titel: "Die Woche im Kabinett" });
const bisher = tag => mitteilungen.filter(m => m.tag <= tag);
const titelquellen = Object.freeze({
  "https://www.bundesgesundheitsministerium.de/meldungen.xml": ["https://www.bundesgesundheitsministerium.de/pflegeberatung-dialog-pm-11-01-2027", "Ministerium startet Dialog zur Pflegeberatung"],
  "https://www.dji.de/news-rss.xml": ["https://www.dji.de/veroeffentlichungen/aktuelles/news/article/1900-ganztag-beispiel.html", "Neue Zahlen zum Ganztag in der Grundschule"],
  "https://www.g-ba.de/letzte-aenderungen/rss.xml": ["https://www.g-ba.de/presse/pressemitteilungen-meldungen/1500/", "Beschluss zur Versorgung chronisch Kranker"],
  "https://www.umweltbundesamt.de/rss/presse": ["https://www.umweltbundesamt.de/presse/pressemitteilungen/luftqualitaet-beispiel", "Luftqualität im Jahr 2026 ausgewertet"]
});

function iabSeite(url, titel) {
  const lizenz = "https://creativecommons.org/licenses/by-sa/4.0/deed.de";
  return `<html><head><link rel="canonical" href="${url}" /></head><body><h1 class="blog-head h1" id="forum-title">${titel} </h1>
  <p><a href="https://iab-forum.de/autor/x/">Jana Muster</a></p><div role="article"><div class="single-content">
  <p class="teaser">Die Zahl der tarifgebundenen Beispielbetriebe ist nach einer erfundenen Auswertung im Jahr 2026 leicht gestiegen.</p>
  <p>Besonders kleine Beispielbetriebe verhandeln seltener über einen eigenen Tarifvertrag als große Betriebe.</p>
  <div id="lizenz"><p>Diese Publikation ist unter folgender Creative-Commons-Lizenz veröffentlicht: Namensnennung – Weitergabe unter gleichen Bedingungen 4.0 International (CC BY-SA 4.0): <a href="${lizenz}" target="_blank">${lizenz}</a></p></div></div></div></body></html>`;
}

function wirtschaftsdienstSeite(url, doi, tag) {
  const titel = "Tarifbindung und Lohnentwicklung in Deutschland", autor = "Mara Muster";
  const text = "Der Beitrag untersucht die Tarifbindung in Deutschland und ordnet die Lohnentwicklung der vergangenen Jahre ein.";
  const daten = { "@type": "ScholarlyArticle", url, identifier: { propertyID: "doi", value: doi }, headline: titel,
    isPartOf: { issn: "1613-978X" }, isAccessibleForFree: true, author: [{ name: autor }] };
  return `<html><head><link rel="canonical" href="${url}"><meta property="og:url" content="${url}"><meta name="citation_doi" content="${doi}">
  <meta name="citation_title" content="${titel}"><meta name="dc.title" content="${titel}"><meta name="citation_publication_date" content="${vortag(tag).replaceAll("-", "/")}">
  <meta name="dc.description" content="${text}"><meta name="citation_abstract" content="${text}">
  <script type="application/ld+json">${JSON.stringify(daten)}</script></head><body><div id="main-content"><h1>${titel}</h1>
  <div class="text-neutral-20 leading-relaxed"><p>© 2027 ${autor}, published by ZBW – Leibniz-Informationszentrum Wirtschaft<br/>This work is licensed under the <a href="https://creativecommons.org/licenses/by/4.0">Creative Commons Attribution 4.0 License</a>.</p></div></div></body></html>`;
}

const irightsText = () => {
  const absatz = "Öffentliche Verwaltungen dürfen offene Lizenzen für eigene Lernmaterialien nutzen und die Ergebnisse dauerhaft frei bereitstellen.";
  return { absatz, voll: `<p>${absatz}</p><p>Hinweis: Dieser Beitrag ist Teil einer Kooperation von <a href="https://irights.info/schlagwort/oerinfo">iRights.info</a>, dem <a href="https://www.bildungsserver.de/">Deutschen Bildungsserver</a> und OERinfo. Der Text stammt von Jana Muster, steht unter der Lizenz <a href="https://creativecommons.org/licenses/by/4.0/deed.de">CC BY 4.0</a> und wurde zunächst bei <a href="https://open-educational-resources.de/offene-lizenzen-verwaltung/">OERinfo</a> veröffentlicht.</p>` };
};

const rkiSatz = () => {
  const q = require("../../lib/helmut/quellen-fachpublikationen").QUELLEN.find(f => f.id === "fach-rki-johm-14611");
  return `<?xml version="1.0" encoding="UTF-8"?><OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/"><GetRecord><record><header><identifier>oai:edoc.rki.de:176904/14172</identifier>
  <setSpec>col_176904_46</setSpec></header><metadata><oai_dc:dc xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:identifier>${q.original}</dc:identifier><dc:rights>${q.lizenz}</dc:rights><dc:date>2026-12-16</dc:date><dc:title>Beispielstudie zur Gesundheit im Betrieb</dc:title>
  <dc:creator>Anna Muster</dc:creator><dc:description>Hintergrund: Die erfundene Auswertung beschreibt die Gesundheit von Beschäftigten in Beispielbetrieben.</dc:description>
  </oai_dc:dc></metadata></record></GetRecord></OAI-PMH>`;
};

const abstimmungsPdf = tag => `/resource/blob/990101/${vortag(tag).replaceAll("-", "")}_1.pdf`;
const deutsch = tag => tag.split("-").reverse().join(".");

// Die Überschriftenliste nennt Medien mit Überschrift und Link. Der gesperrte Anbieter darf nirgends ankommen.
const PRESSE = Object.freeze([
  ["https://www.zeit.de/politik/2027-01/mara-beispiel-tarifbindung", "Mara Beispiel fordert mehr Tarifbindung"],
  ["https://www.taz.de/Mindestlohn/!6100001/", "Mindestlohn: Streit über Kontrollen auf Baustellen"],
  ["https://www.zeit.de/wirtschaft/2027-01/strompreise-industrie", "Strompreise belasten die Industrie"],
  ["https://www.taz.de/Glasfaser/!6100002/", "Glasfaser: Ausbau kommt langsamer voran"],
  ["https://www.zeit.de/politik/2027-01/spd-klausur", "SPD berät über ihr Arbeitsprogramm"],
  ["https://www.taz.de/Niedersachsen/!6100003/", "Niedersachsen plant neue Hilfen für Betriebe"],
  ["https://www.tagesschau.de/inland/gesperrter-beitrag-100.html", "Mindestlohn: GESPERRTERANBIETER berichtet"]
]);
const kopfzeile = (pfad, i) => JSON.stringify({ date: "2027-01-12T00:00:00Z", lang: "de", outletName: "Beispielmedium",
  title: `Wetterbericht der Beispielstadt ${i}`, url: `https://wetter.example/${pfad}/${i}`, desc: SPERRTEXT, author: "Autor Beispiel" });

// `plan` tauscht einzelne Antworten aus: `quelle`, `stoere`, `meldungen`, `terminTag` (Woche in live-woche.js).
function antworten(uhr, plan = {}) {
  const F = require("./quellen-pruefstand"), { recht } = require("../../lib/helmut/quellenrechte");
  const tagesbetrieb = require("../../lib/helmut/quellen-tagesbetrieb"), T = require("../../lib/helmut/quellen-bundestag-termine");
  const zaehler = new Map(), proOriginal = new Map(), unbekannt = [], injizierteAntworten = [], abrufe = [], modellarbeit = [], termine = new Map();
  const erster = plan.erster || tage[0];
  const betriebstag = () => tagesbetrieb.betriebstag(uhr.now())?.tag || new Date(uhr.now()).toISOString().slice(0, 10);
  const json = wert => ({ type: "application/json", body: JSON.stringify(wert) });

  function dip(url, tag) {
    const pfad = url.pathname.replace("/api/v1", ""), archiv = tage.filter(t => t <= tag);
    if (pfad === "/drucksache") {
      const nummer = url.searchParams.get("f.dokumentnummer");
      const { nummerAusUrl } = require("../../lib/helmut/dip-terminnachladung");
      const documents = (nummer ? archiv : [tag]).flatMap(t => F.dokumente(t, true))
        .filter(d => !nummer || nummerAusUrl(d.fundstelle.pdf_url) === nummer);
      return json({ numFound: documents.length, documents, cursor: "" });
    }
    const vorgang = archiv.map(t => F.dipProbe(t, true)).find(d => pfad === `/vorgang/${d.vorgangId}`);
    if (vorgang) return json({ id: vorgang.vorgangId, typ: "Vorgang", titel: F.dokumente(vorgang.datum, true)[0].titel,
      vorgangstyp: "Antrag", wahlperiode: 21, datum: vorgang.datum, aktualisiert: `${vorgang.datum}T01:00:00Z` });
    if (["/vorgangsposition", "/drucksache-text", "/person"].includes(pfad)) return json({ numFound: 0, documents: [], cursor: "" });
    return null;
  }

  function cellar(tag) {
    const E = require("./eurlex-original"), uri = value => ({ type: "uri", value });
    const literal = (value, art) => ({ type: "literal", value, datatype: `http://www.w3.org/2001/XMLSchema#${art}` });
    return { type: "application/sparql-results+json", body: JSON.stringify({ head: { link: [], vars: ["work", "celex", "published", "ojIdentity", "title"] },
      results: { distinct: false, ordered: true, bindings: [{ work: uri(E.cellar.workUri), celex: literal("32027D0099", "string"),
        published: literal(vortag(tag), "date"), ojIdentity: uri("http://publications.europa.eu/resource/oj/L_202700099"),
        title: { type: "literal", value: "Beschluss (EU) 2027/99 der Kommission über erfundene Meldepflichten im Arbeitsschutz", "xml:lang": "de" } }] } }) };
  }

  function quelle(url, tag) {
    const href = url.href, jetzt = uhr.now(), eigene = plan.quelle?.(url, tag) || require("./freie-quellen").antwort(url, erster);
    if (eigene) return eigene;
    if (href === `${BREG}/service/rss/breg-de/1151242/feed.xml`) return feed([...bisher(tag).map(m => ({ ...m, text: `${SPERRTEXT} ${m.satz}` })),
      { ...nurImRss, zeit: rfc(vortag(erster), "08:00"), text: SPERRTEXT }].reverse());
    if (href === `${BREG}/service/opendata/breg-de/pressemitteilungen-1584990.xml`) return { type: "application/xml; charset=utf-8",
      body: `<?xml version="1.0" encoding="UTF-8"?><items>${bisher(tag).reverse().map(m => `<item><title>${xml(m.titel)}</title><link>${m.url.slice(BREG.length)}</link>`
        + `<pubDate>${m.zeit}</pubDate><text><![CDATA[<p>${m.satz}</p><p>${m.text.trim()}</p>]]></text></item>`).join("")}</items>` };
    if (Object.hasOwn(titelquellen, href)) return feed([{ url: titelquellen[href][0], titel: titelquellen[href][1], zeit: rfc(vortag(erster), "09:00"), text: SPERRTEXT }]);
    if (href === "https://www.destatis.de/SiteGlobals/Functions/RSSFeed/DE/RSSNewsfeed/Aktuell.xml") {
      if (tag === STOERUNG.tag) {
        injizierteAntworten.push({ tag, id: STOERUNG.id, antwort: 503, gelesenAm: new Date(jetzt).toISOString() });
        return { status: 503, body: "Synthetischer Ausfall" };
      }
      return feed([{ url: "https://www.destatis.de/DE/Presse/Pressemitteilungen/2027/01/PD27_010_621.html", titel: "Tarifverdienste im Jahr 2026 gestiegen",
        zeit: rfc(vortag(erster), "07:00"), text: "Die Tarifverdienste sind nach erfundenen Beispielzahlen im Jahr 2026 um drei Prozent gestiegen." }]);
    }
    if (href === "https://bundespuls.de/feed/vorgang") return feed([{ url: "https://bundespuls.de/vorgang/349001", titel: "Kontrollen zum Arbeitsschutz auf Baustellen",
      zeit: rfc(vortag(erster), "10:00"), text: "Kleine Anfrage · Beratungsstand: Noch nicht beantwortet · Initiative: Fraktion Beispiel" }]);
    if (href === "https://irights.info/feed") { const t = irightsText(); return feed([{ url: "https://irights.info/artikel/offene-lizenzen-verwaltung/33001",
      titel: "Offene Lizenzen in der Verwaltung", zeit: rfc(vortag(erster), "11:00"), autor: "Jana Muster", text: t.absatz, voll: t.voll }]); }
    const iab = "https://iab-forum.de/tarifbindung-in-beispielbetrieben/";
    if (href === "https://iab-forum.de/feed/") return feed([{ url: iab, titel: "Tarifbindung in Beispielbetrieben", zeit: rfc(vortag(erster), "09:30"), text: "Ganzen Artikel lesen" }]);
    if (href === iab) return { body: iabSeite(iab, "Tarifbindung in Beispielbetrieben") };
    const doi = "10.2478/wd-2027-0001", wd = `https://reference-global.com/article/${doi}`;
    if (href === "https://reference-global.com/2/rss/journal/WD") return feed([{ url: wd, titel: "Tarifbindung", zeit: rfc(vortag(erster), "10:30"), text: SPERRTEXT }]);
    if (href === wd) return { body: wirtschaftsdienstSeite(wd, doi, erster) };
    if (url.origin === "https://edoc.rki.de") return { type: "text/xml; charset=utf-8", body: rkiSatz() };
    if (url.origin + url.pathname === "https://publications.europa.eu/webapi/rdf/sparql") return cellar(erster);
    if (url.origin === "https://search.dip.bundestag.de") return dip(url, tag);
    if (url.origin === "https://dserver.bundestag.de") {
      const stand = tage.map(t => F.dipProbe(t, true)).find(d => d.original === href), [dokument] = stand ? F.dokumente(stand.datum, true) : [];
      return stand && { type: "application/pdf", body: F.pdf([`Deutscher Bundestag Drucksache 21/${Number(/21(\d+)\.pdf$/.exec(href)[1])}`, dokument.titel,
        "Antrag der Fraktion Beispiel", "Der Bundestag wolle beschliessen:", "Die Bundesregierung wird aufgefordert, ein Konzept zur Arbeitsmarktpolitik vorzulegen.",
        "Begründung:", "Der Ausschuss für Arbeit und Soziales hat eine öffentliche Anhörung", "zur Anerkennung ausländischer Berufsabschlüsse beschlossen."]) };
    }
    if (url.origin === "https://www.bundestag.de") {
      const A = require("../../lib/helmut/bundestag-abstimmungslisten");
      if (url.pathname === "/robots.txt") return { type: "text/plain", body: "User-agent: *\nDisallow: /xml/\n" };
      if (href === A.INDEX_URL) return { body: `<html><body><div data-js-config="{&quot;endpoint&quot;: &quot;${new URL(A.LISTEN_URL).pathname}&quot;}"></div></body></html>` };
      if (href === A.LISTEN_URL) return { body: `<template data-js-document-results="table"><tr class="e-table__row"><td class="e-table__data">${deutsch(vortag(erster))}</td>`
        + `<td><a href="https://www.bundestag.de${abstimmungsPdf(erster)}">PDF</a></td></tr></template><template data-js-document-results="list"></template>` };
      if (url.pathname === abstimmungsPdf(erster)) return { type: "application/pdf", body: F.pdf(["67. Sitzung des Deutschen Bundestages",
        "Endgültiges Ergebnis der Namentlichen Abstimmung Nr. 1", `Berlin, den ${deutsch(vortag(erster))} Beginn: 16:08`, "Ende: 16:19", "Drucksachen 21/7867 und 21/8140",
        "Abgegebene Stimmen insgesamt: 578", "Nicht abgegebene Stimmen: 52", "Ja-Stimmen: 307", "Nein-Stimmen: 194", "Enthaltungen: 77", "Ungültige: 0"]) };
      const stichtag = plan.terminTag?.(tag) ?? tag;
      if (!termine.has(stichtag)) termine.set(stichtag, F.termine(true, true, stichtag, "ohne-drucksachen"));
      return termine.get(stichtag).get(url.pathname)?.(stichtag);
    }
    return null;
  }

  function antwort(url, methode, modellAnfrage, kopf) {
    const tag = betriebstag(), gdelt = url.origin === "https://data.gdeltproject.org", modell = url.origin === F.AZURE;
    const art = gdelt ? "gdelt" : modell ? "modell" : url.pathname.startsWith("/resource/") ? "original" : "sonstige", key = `${tag}|${art}`;
    zaehler.set(key, (zaehler.get(key) || 0) + 1);
    if (art === "original") proOriginal.set(`${tag}|${url.href}`, (proOriginal.get(`${tag}|${url.href}`) || 0) + 1);
    uhr.setze(uhr.now() + (gdelt ? (zaehler.get(key) % 200 ? 0 : 1000) : modell ? 2000 : 1000));
    if (modell && url.pathname === "/openai/v1/responses" && methode === "POST") {
      const ki = F.kiModi(), fehler = ki.naechste();
      if (fehler === "timeout") return { haengen: true };
      if (fehler) return require("../lokal-umgebung/ki-modi").fehlerAntwort(fehler);
      const { art, url: adresse, antwort: wert } = modellAntwort(modellAnfrage?.text?.format?.schema, modellAnfrage?.input);
      const unbrauchbar = plan.modellFehler?.(tag, art);
      modellarbeit.push({ tag, art, ...(adresse ? { url: adresse } : {}), ...(unbrauchbar ? { unbrauchbar } : {}) });
      if (unbrauchbar) return require("../lokal-umgebung/ki-modi").fehlerAntwort(unbrauchbar);
      const text = JSON.stringify(wert);
      return json({ id: "fixture-antwort", status: "completed", output_text: text, output: [{ type: "message", content: [{ type: "output_text", text }] }],
        usage: { input_tokens: 400, output_tokens: 2 } });
    }
    // Die Rechteliste entscheidet unabhängig vom Produktabruf noch einmal. Nur die fünf Terminquellen haben den Faktenweg.
    const fakten = T.QUELLEN.some(q => T.faktenadresse(q.id, url.href));
    abrufe.push({ tag, url: url.href, erlaubt: fakten || recht(url.href).nutzung !== "nein" });
    const vorab = plan.vorab?.(url, kopf);
    if (vorab) return vorab;
    const gestoert = plan.stoere?.(url, tag);
    if (gestoert) {
      injizierteAntworten.push({ tag, url: url.href, antwort: gestoert.status, gelesenAm: new Date(uhr.now()).toISOString() });
      return gestoert;
    }
    if (gdelt) {
      const zeit = /^\/gdeltv3\/gal\/(\d{8})(\d{2})(\d{2})00\.gal\.json\.gz$/.exec(url.pathname);
      if (!zeit || Number(zeit[3]) % 15) return { status: 404, body: "" };
      const liste = plan.meldungen ? plan.meldungen(zeit[1], zeit[2] + zeit[3]) : tage.some(t => vortag(t).replaceAll("-", "") === zeit[1]) && zeit[2] === "17" && zeit[3] === "00"
        ? PRESSE : [];
      const meldungen = liste.map(([u, title]) => JSON.stringify({ date: "2027-01-11T17:00:00Z", lang: "de", outletName: "Beispielmedium", title, url: u, desc: SPERRTEXT }));
      return { type: "application/gzip", body: zlib.gzipSync([...meldungen, ...Array.from({ length: 30 }, (_, i) => kopfzeile(zeit[0].slice(13, 27), i))].join("\n")) };
    }
    // Der Volltext im Amtsblatt fehlt hier. Dann bleibt die amtliche Überschrift, wie im Betrieb.
    if (url.href === "https://publications.europa.eu/resource/oj/L_202700099.DEU.fmx4") return { status: 404, body: "" };
    const treffer = quelle(url, tag);
    if (treffer) return treffer;
    unbekannt.push(url.href);
    return { status: 503, body: "Fixture-Ziel fehlt" };
  }
  return { antwort, zaehler, unbekannt, proOriginal, injizierteAntworten, abrufe, modellarbeit, kiNachweis: () => structuredClone(F.kiModi().protokoll) };
}

// ── Modell ─────────────────────────────────────────────────────────────────
// Die Antworten wiederholen nur Angaben aus der Eingabe. Geprüft wird der Weg durch das Produkt, nicht die Sprachqualität.
const ersterSatz = text => /^[\s\S]*?[.!?](?=\s|$)/.exec(String(text || ""))?.[0] || "";
const sachverhalt = q => /Die Bundesregierung wird aufgefordert, [^.]+\./.exec(q.auszug || "")?.[0] || ersterSatz(q.auszug) || `${q.titel}.`;
const leer = basis => Object.fromEntries(Object.entries(basis).map(([k, v]) => [k, Array.isArray(v) ? [] : v]));
const alsJson = text => { try { return JSON.parse(text); } catch { return null; } };

function modellAntwort(schema, eingabe) {
  const basis = require("./z3-plattform").baueSchemaAntwort(schema), felder = schema?.properties || {};
  const zeilen = String(eingabe || "").split("\n"), nach = anfang => alsJson(zeilen.find(z => z.startsWith(anfang))?.slice(anfang.length));
  const bezug = text => ({ feld: "ausschuss", wert: /Pflege|Krankenh|Gesundheit/.test(text) ? "Gesundheit" : "Arbeit und Soziales" });
  const grund = text => `Der Ausschuss ${bezug(text).wert} ist für diesen Sachverhalt zuständig.`;
  if (felder.paragraphs) {
    const vorgaenge = zeilen.filter(z => z.startsWith("[vg-")).map(z => alsJson(z.slice(z.indexOf("] ") + 2))).filter(v => v?.quellenbelege?.length);
    const gesehen = new Set();
    const belegt = vorgaenge.flatMap(v => v.quellenbelege.filter(q => q.auszug).slice(0, 1).map(q => ({ v, q })))
      .sort((a, b) => Date.parse(b.q.veroeffentlichtAm) - Date.parse(a.q.veroeffentlichtAm))
      .filter(({ q }) => !gesehen.has(sachverhalt(q)) && gesehen.add(sachverhalt(q))).slice(0, 3);
    return { art: "lage", antwort: { ...basis, paragraphs: belegt.map(({ v, q }) => ({ text: `Laut ${q.quelle}: ${sachverhalt(q)}`, vorgang_ids: [v.vorgang_id],
      quelle_id: q.quelle_id, auswahlbegruendung: grund(sachverhalt(q)), mandatsbezug: bezug(sachverhalt(q)) })) } };
  }
  if (felder.pruefungen && felder.vergleiche) {
    const absaetze = nach("ABSAETZE: ") || [], paare = absaetze.flatMap((_, a) => absaetze.slice(a + 1).map((_, b) => [a, a + 1 + b]));
    return { art: "lagepruefung", antwort: { pruefungen: absaetze.map((p, absatz) => ({ absatz, quelle_id: p.quelle_id, belegfeld: "auszug", pruefbegruendung: "Die Angabe steht wörtlich im Auszug.",
      vollstaendig_belegt: true, themenrein: true, mandatsbegruendung: grund(p.text), profilbezug: true, textart: "konkreter_sachverhalt" })),
      vergleiche: paare.map(([erster_absatz, zweiter_absatz]) => ({ erster_absatz, zweiter_absatz, eigenstaendige_sachverhalte: true,
        pruefbegruendung: "Die Absätze beschreiben verschiedene Sachverhalte." })) } };
  }
  if (!felder.was_ist_passiert) return { art: "unbekannt", antwort: basis };
  const quellen = zeilen.filter(z => z.startsWith("{")).map(alsJson).filter(q => q?.quelle_id && q.titel), [q] = quellen;
  if (!q) return { art: "unbekannt", antwort: basis };
  return { art: "verstehen", url: q.url, antwort: { ...leer(basis), headline: q.titel, display_title: q.titel, confidence_score: 80, source_document_count: quellen.length, status: "neu",
    zeitdruck: "keiner", decision_level: new URL(q.url).hostname.endsWith("statistik-berlin-brandenburg.de") ? "land" : "bund", event_type: "sonstiges", was_ist_passiert: sachverhalt(q), warum_wichtig: "Der Beitrag betrifft die Arbeit im Ausschuss.",
    wer_ist_betroffen: "Die in der Quelle genannten Stellen.", handlungsempfehlung: "Die weitere Beratung beobachten." } };
}

module.exports = { TITEL: "zwei Betriebstage mit dem heutigen Abrufplan", feed, rfc, xml, iabSeite, wirtschaftsdienstSeite, kopfzeile, tage, mandat, UMGEBUNG, STOERUNG, SPERRE, NICHT_ANGEWENDET, WEGE_IN_PRODUCTION, SPERRTEXT, PRESSE, mitteilungen, nurImRss, titelquellen,
  migrationen, katalogVorDerSperre, antworten, vortag };
