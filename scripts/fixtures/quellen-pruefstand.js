"use strict";

const http = require("node:http");
const https = require("node:https");
const assert = require("node:assert/strict");
const { createHash, randomBytes } = require("node:crypto");
const { once } = require("node:events");

// Die eingefrorene Planprobe enthält auch die Wege, die Abbauplan Schritt E aus dem Katalog nahm. Der Prüfstand öffnet
// die Rechteliste und antwortet selbst.
require("./abbau-e-altbestand").imKatalog();
require("./abbau-e-altbestand").landeswegeImKandidatenstand();

const BT = "https://www.bundestag.de";
const GOOGLE = "https://news.google.com";
const VERLAG = "https://nachrichten.fixture.invalid";
const AZURE = "https://helmut-fixture.openai.azure.com";
const DIP = "https://search.dip.bundestag.de/api/v1";
const DIP_TITEL = "Antrag zur Beratung über Arbeitsmarktpolitik";
const DIP_RESSORT = "Bundesministerium für Arbeit und Soziales";
const DIP_VORSCHLAG = "Die Bundesregierung wird aufgefordert, ein Konzept zur Arbeitsmarktpolitik vorzulegen.";
const DIP_ANHOERUNG = ["Der Ausschuss für Arbeit und Soziales hat eine öffentliche Anhörung",
  "zur Anerkennung ausländischer Berufsabschlüsse beschlossen."];
const DIP_VORGANG = "990002";
const DIP_DATUM = "2026-11-19";
const DIP_ORIGINAL = "https://dserver.bundestag.de/btd/21/099/2109900.pdf";
const PILOTTAG_MELDUNG = Object.freeze({
  url: VERLAG + "/artikel/synthetik-pilottag",
  titel: "Bundeskabinett berät über Arbeitsmarktpolitik",
  publikation: "2026-11-19T13:00:00Z"
});
const PILOTMORGEN_ARTIKEL = "https://www.bundesregierung.de/synthetik-pilotmorgen/arbeitsmarkt";
function pilotmeldung(tag) {
  return tag === DIP_DATUM ? PILOTTAG_MELDUNG : { ...PILOTTAG_MELDUNG,
    url: PILOTTAG_MELDUNG.url + "-" + tag, publikation: tag + "T13:00:00Z",
    titel: PILOTTAG_MELDUNG.titel + " am " + tag.slice(-2) + ". November" };
}
const mandat = Object.freeze({
  id: "synthetik-quellenpruefstand", fullName: "Mara Beispiel", name: "Mara Beispiel",
  party: "Fraktionslos", parliamentType: "Bundestag", constituency: "Beispielregion",
  committees: ["Arbeit und Soziales", "Wirtschaft und Energie", "Digitales und Staatsmodernisierung"],
  focusTopics: ["Arbeit", "Wirtschaft", "Digitales"], profileActive: true
});

function monatsquellen() {
  const ids = ["bundesregierung", "bmas"];
  return ids.map(id => require("../../lib/helmut/sources").v1Sources.find(q => q.id === id));
}

const EIGENES_FORMAT = new Set(["rp-amt-eu-vertretung-rss", "rp-amt-bgbl-1-rss"]);
function pilotPflichtfeeds() {
  const modell = require("../../lib/helmut/quellenarchitektur").buildFullModel();
  const { v1Sources } = require("../../lib/helmut/sources");
  const { toCrawlerSource } = require("../../lib/helmut/quellenarchitektur/source-mode");
  const { amtlicheMorgenPrioritaet, abrufwege } = require("../../lib/helmut/source-demand");
  const legacy = new Map(v1Sources.map(q => [q.id, q]));
  const feeds = modell.retrievalPaths.flatMap(pfad => {
    if (amtlicheMorgenPrioritaet(toCrawlerSource(pfad)) !== 50) return [];
    // Diese zwei Leser lehnen einen leeren Standardfeed zu Recht ab und tragen keinen Pflichtbereich. Geprüft werden sie in
    // quellen-amtlich-test.js. Die Datei der Bundesregierung trägt einen und läuft mit eigener Antwort mit (`govdataDatei`).
    if (EIGENES_FORMAT.has(pfad.id)) return [];
    const quelle = toCrawlerSource(pfad, legacy);
    return [{ pfad, abrufwege: abrufwege(quelle), startseite: quelle.url }];
  });
  const herausgeber = new Set(feeds.map(f => f.pfad.publisher_id));
  return { feeds, publishers: modell.publishers.filter(p => herausgeber.has(p.id)) };
}

const TEILMORGEN_PFADE = new Set([
  "rp-bundestag", "rp-bundesregierung", "rp-bundesregierung-presse-govdata-rss", "rp-tagesschau-politik", "rp-bmas",
  "rp-bt-fach-wirtschaft-energie-rss", "rp-fach-dlf-wirtschaft-rss",
  "rp-bt-fach-arbeit-soziales-rss", "rp-bt-fach-digitales-staatsmodernisierung-rss", "rp-fach-irights-rss",
  "rp-bt-fach-gesundheit-rss", "rp-fach-aerztezeitung-rss", "rp-fach-g-ba-rss"
]);

// Bestätigte, rein synthetische Abrufe vervollständigen die Informationsbereiche
// des 15. Dezember. Die realen Katalogwege bleiben weiterhin im eigentlichen
// Worker-Nachlauf. Die ergänzenden Testquittungen tragen keine Modellinhalte.
const MORGEN_15_DEZ_PAKETWEGE = [
  ["bund-basis", "rp-tagesschau-politik"],
  ["fach-wirtschaft-energie", "rp-bt-fach-wirtschaft-energie-rss"],
  ["fach-wirtschaft-energie", "rp-fach-dlf-wirtschaft-rss"],
  ["arbeit-und-soziales", "rp-bmas"],
  ["arbeit-und-soziales", "rp-bt-fach-arbeit-soziales-rss"],
  ["arbeit-und-soziales", "rp-fach-g-ba-rss"],
  ["arbeit-und-soziales", "rp-fach-aerztezeitung-rss"],
  ["fach-digitales-staatsmodernisierung", "rp-bt-fach-digitales-staatsmodernisierung-rss"],
  ["fach-digitales-staatsmodernisierung", "rp-fach-irights-rss"],
  ["regional-berlin", "rp-rbb24-politik"]
];

const mandat15Dez = Object.freeze({ ...mandat, constituency: null, state: "Berlin", listenmandat: true });

function katalog(monat = false, pilotMorgen = false, teilmorgen = false, morgen15Dez = false, pflichtwege = false) {
  const { QUELLEN } = require("../../lib/helmut/quellen-bundestag-termine");
  const { resolveProfilePackages } = require("../../lib/helmut/quellenarchitektur/profile-packages");
  const pakete = resolveProfilePackages(morgen15Dez ? mandat15Dez : mandat);
  const publishers = [
    ["publisher-bundestag.de", "bundestag.de", "parliament", "official_primary"],
    ["publisher-dip.bundestag.de", "dip.bundestag.de", "parliament", "official_primary"],
    ["publisher-news.google.com", "news.google.com", "aggregator", "aggregator"],
    ["publisher-fixture.invalid", "nachrichten.fixture.invalid", "media", "journalistic"]
  ].map(([id, canonical_domain, publisher_type, evidence_role]) =>
    ({ id, name: id, canonical_domain, publisher_type, evidence_role }));
  if (monat) {
    for (const q of monatsquellen()) {
      const domain = new URL(q.rssUrl).hostname.replace(/^www\./,"");
      publishers.push({ id:"publisher-" + domain, name:q.name, canonical_domain:domain,
        publisher_type:"ministry", evidence_role:"official_primary" });
    }
  }
  const retrievalPaths = [], packagePaths = [];
  const links = new Set();
  function weg(row, packageId) {
    retrievalPaths.push({ status: "healthy", activation_mode: "auto", ...row });
    links.add(packageId);
    packagePaths.push({ package_id: packageId, retrieval_path_id: row.id });
  }
  if (pilotMorgen) {
    const pilot = pilotPflichtfeeds();
    for (const { id, name, canonical_domain, publisher_type, evidence_role } of pilot.publishers) {
      if (!publishers.some(p => p.id === id)) publishers.push({ id, name, canonical_domain, publisher_type, evidence_role });
    }
    for (const { pfad: { id, legacy_source_id, publisher_id, url, method, parser, name, represents_type, priority, max_items } } of pilot.feeds) {
      // Fiktive Aktivierung nur im frisch angelegten Prüfstand-Katalog.
      weg({ id, legacy_source_id, publisher_id, url, method, parser, name, represents_type, priority, max_items }, "pkg-bund-basis");
    }
  }
  if (monat) for (const q of monatsquellen()) weg({
    id:"rp-" + q.id, legacy_source_id:q.id, publisher_id:"publisher-" + new URL(q.rssUrl).hostname.replace(/^www\./,""),
    name:q.name, represents_type:q.type, method:"rss", url:q.rssUrl
  }, "pkg-bund-basis");
  for (const q of QUELLEN) weg({
    id: q.retrievalPathId, legacy_source_id: q.id, publisher_id: "publisher-bundestag.de",
    method: q.crawlMethod, url: q.url
  }, q.packageId);
  weg({ id: "rp-dip", legacy_source_id: "dip", publisher_id: "publisher-dip.bundestag.de",
    method: "api", activation_mode: "always_on", parser: "dip-json", url: DIP }, "pkg-bund-basis");
  // Der echte Profilresolver ergänzt seine Suchwege zusätzlich zum relationalen Katalog.
  const profilQuellen = require("../../lib/helmut/scheduler").mandateNewsSources(mandat);
  const geteilteGoogle = 143 - new Set(profilQuellen.flatMap(q => q.rssUrls || [q.rssUrl])).size;
  for (let i = 1; i <= geteilteGoogle; i++) weg({
    id: `rp-fixture-google-${i}`, publisher_id: "publisher-news.google.com",
    method: "googlenews_search", url: `${GOOGLE}/rss/search?q=fixture-ressort-${i}&hl=de&gl=DE&ceid=DE:de`
  }, "pkg-bund-basis");
  for (let i = 1; i <= 11; i++) weg({
    id: `rp-fixture-rss-${i}`, publisher_id: "publisher-fixture.invalid",
    method: "rss", url: `${VERLAG}/feeds/${i}.xml`
  }, "pkg-bund-basis");
  weg({ id: "rp-fixture-pausiert", publisher_id: "publisher-fixture.invalid", method: "rss",
    status: "paused", url: `${VERLAG}/feeds/gesperrt.xml` }, "pkg-bund-basis");
  const teilmorgenFeeds = [];
  const morgenBelegPfade = [];
  if (morgen15Dez) {
    const standard = require("../../lib/helmut/quellenarchitektur/paket-vollstaendigkeit").buildCompletenessModel();
    for (const [paket, pfadId] of MORGEN_15_DEZ_PAKETWEGE) {
      const paketId = `pkg-${paket}`;
      const bestehtSchon = retrievalPaths.some(p => p.id === pfadId);
      if (bestehtSchon) {
        links.add(paketId);
        packagePaths.push({ package_id: paketId, retrieval_path_id: pfadId });
        continue;
      }
      const { id, legacy_source_id, publisher_id, url, method, parser, name, represents_type, priority, max_items }
        = standard.paths.find(p => p.id === pfadId);
      if (!publishers.some(p => p.id === publisher_id)) {
        const { id: herausgeberId, name: herausgeber, canonical_domain, publisher_type, evidence_role }
          = standard.publishers.find(p => p.id === publisher_id);
        publishers.push({ id: herausgeberId, name: herausgeber, canonical_domain, publisher_type, evidence_role });
      }
      const pfad = { id, legacy_source_id, publisher_id, url, method, parser, name, represents_type, priority, max_items };
      weg(pfad, paketId);
      morgenBelegPfade.push(pfad);
    }
  }
  if (teilmorgen || pflichtwege) {
    const { v1Sources } = require("../../lib/helmut/sources");
    const { toCrawlerSource } = require("../../lib/helmut/quellenarchitektur/source-mode");
    const { abrufwege } = require("../../lib/helmut/source-demand");
    const legacy = new Map(v1Sources.map(q => [q.id, q]));
    const modell = require("../../lib/helmut/quellenarchitektur").buildFullModel();
    const gewaehlt = teilmorgen ? TEILMORGEN_PFADE : new Set(require("./pflichtabrufe").PFLICHTWEGE);
    const pfade = modell.retrievalPaths.filter(p => gewaehlt.has(p.id));
    require("node:assert/strict").equal(pfade.length, gewaehlt.size);
    for (const pfad of pfade) {
      const { id: herausgeberId, name: herausgeberName, canonical_domain, publisher_type, evidence_role }
        = modell.publishers.find(v => v.id === pfad.publisher_id);
      if (!publishers.some(v => v.id === herausgeberId)) publishers.push({ id: herausgeberId, name: herausgeberName,
        canonical_domain, publisher_type, evidence_role });
      const { id, legacy_source_id, publisher_id, url, method, parser, name, represents_type, priority, max_items } = pfad;
      // Nur der Fixture-Transport liefert Antworten für diese Prüfkatalogwege.
      // Der Pilotmorgen führt den Regierungsfeed bereits mit eigenem Inhalt.
      if (retrievalPaths.some(p => p.id === id)) continue;
      retrievalPaths.push({ id, legacy_source_id, publisher_id, url, method, parser, name, represents_type,
        priority, max_items, status: "healthy", activation_mode: "auto" });
      const quelle = toCrawlerSource(pfad, legacy);
      teilmorgenFeeds.push(quelle.url, ...abrufwege(quelle));
      for (const link of modell.packagePaths.filter(v => v.retrieval_path_id === id)) {
        links.add(link.package_id);
        packagePaths.push(link);
      }
    }
  }
  // Katalog-ID und Paket-Key bleiben getrennt. Amtliche Pakete behalten ihre
  // exakten IDs, auch wenn die Fiktion nur einen Teil der Paketwege abbildet.
  const keyFuerId = new Map(require("../../lib/helmut/quellenarchitektur/seeds/packages").PACKAGE_DEFINITIONS.map(p => [p.id, p.key]));
  const packages = [...links].map(id => ({
    id, key: keyFuerId.get(id) || id.slice(4), name: id, status: "active",
    is_base: pakete.required.includes(keyFuerId.get(id) || id.slice(4))
  }));
  return { publishers, retrievalPaths, packages, packagePaths,
    ...(teilmorgen || pflichtwege ? { teilmorgenFeeds } : {}), ...(morgen15Dez ? { morgenBelegPfade } : {}) };
}

const leer = "<rss><channel></channel></rss>";
const item = (url, titel, publikation, herausgeber = VERLAG) => `<item><title>${titel}</title>` +
  `<description>Synthetischer Bericht zu einer öffentlichen parlamentarischen Beratung.</description>` +
  `<link>${url.replaceAll("&", "&amp;")}</link><pubDate>${publikation}</pubDate>` +
  `<source url="${herausgeber}">Synthetischer Herausgeber</source></item>`;
// Die offene Datei der Bundesregierung in ihrem eigenen Format. Sie ist nie leer: Hier steht nur eine alte Mitteilung, also keine neue.
const GOVDATA = require("../../lib/helmut/quellen-bundesregierung-govdata");
const govdataDatei = `<?xml version="1.0" encoding="UTF-8"?><items><item><title>Synthetische Mitteilung aus dem Archiv</title>
  <link>/breg-de/aktuelles/synthetische-archivmitteilung-2300001</link><pubDate>Wed, 07 May 2025 09:00:00 GMT</pubDate>
  <text><![CDATA[Die Bundesregierung veröffentlicht eine erfundene Mitteilung für den lokalen Prüfstand.]]></text></item></items>`;
const rss = items => `<rss version="2.0"><channel>${items.join("")}</channel></rss>`;

function pdf(zeilen) {
  const stream = "BT /F1 12 Tf 50 750 Td " + zeilen.map(line => `(${line}) Tj`).join(" 0 -20 Td ") + " ET";
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>", `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let text = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => { offsets.push(text.length); text += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = text.length;
  text += "xref\n0 6\n0000000000 65535 f \n";
  text += offsets.slice(1).map(n => String(n).padStart(10, "0") + " 00000 n \n").join("");
  return Buffer.from(text + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, "latin1");
}

function drucksachennummer(dip) {
  return Number(new URL(dip.original).pathname.match(/\/21(\d+)\.pdf$/u)[1]);
}

function termine(saubererMorgen, wiederanlauf, monatstag, tagesaktuell = false) {
  const terminDatum = monatstag && new Date(Date.parse(monatstag) + 86400000).toLocaleDateString("de-DE", {weekday:"long", day:"2-digit", month:"2-digit", year:"numeric", timeZone:"UTC"}).replace(", ", ", dem ");
  const kalenderDatum = datum => datum.replaceAll("-", "");
  const publikation = tagesaktuell ? monatstag.split("-").reverse().join(".") : "19.11.2026";
  const { QUELLEN } = require("../../lib/helmut/quellen-bundestag-termine");
  const seiten = new Map();
  for (const [nummer, q] of QUELLEN.entries()) {
    const link = (n, name) => `/resource/blob/${1000 * (nummer + 1) + n}/${name}`;
    if (q.art === "kalender") {
      const url = link(1, "fixture.ics");
      seiten.set(new URL(q.url).pathname, () => ({ body: `<a href="${url}">Synthetischer Kalender</a>` }));
      seiten.set(url, tag => ({
        type: "text/calendar",
        body: tag === "2026-11-20" ? "BEGIN:VCALENDAR\r\nungueltig" :
          ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:fixture.invalid",
            monatstag ? "DTSTART;VALUE=DATE:" + kalenderDatum(monatstag) : "DTSTART;VALUE=DATE:20261123",
            monatstag ? "DTEND;VALUE=DATE:" + kalenderDatum(new Date(Date.parse(monatstag) + 5 * 86400000).toISOString().slice(0,10)) : "DTEND;VALUE=DATE:20261128",
            "SUMMARY:Sitzungswoche Deutscher Bundestag", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n")
      }));
      continue;
    }
    const pfad = new URL(q.url).pathname;
    const wirtschaftErsatz = process.argv[2] === "pilot-dreitage" && q.key === "wirtschaft-energie"
      && ["2026-12-15", "2026-12-16"].includes(monatstag);
    const listenTag = wirtschaftErsatz ? "15.12.2026" : publikation;
    const liste = Array.from({ length: saubererMorgen ? 1 : 5 }, (_, i) => {
      const url = link(i + 1, q.art === "plenum" ? "Tagesordnung-komplett.pdf" : `tagesordnung-${i + 1}.pdf`);
      const termin = wirtschaftErsatz ? "Donnerstag, dem 17.12.2026"
        : terminDatum || (wiederanlauf ? "Donnerstag, dem 26.11.2026" : "Dienstag, dem 24. November 2026");
      const plenumTermin = saubererMorgen ? termin : "24.11.2026";
      const sitzung = q.art === "plenum" ? `7. Sitzung des Deutschen Bundestages am ${plenumTermin}, 09 Uhr`
        : `der 7. Sitzung am ${wiederanlauf ? termin : "Dienstag, dem 24.11.2026"}, 09 Uhr`;
      const pilotAusschuss = q.key === "arbeit-soziales";
      const revision = pilotAusschuss && i ? `${i}. Ergänzungsmitteilung` : null;
      const drucksachen = monatstag && pilotAusschuss ? [drucksachennummer(dipProbe(monatstag, true))]
        : wiederanlauf && pilotAusschuss ? [9923, 9924, 9925]
          : [pilotAusschuss && i === 0 ? drucksachennummer(dipProbe(null, false)) : 9001 + i];
      // Im gebundenen Pilotszenario führen fremde Tagesordnungen keine
      // Drucksache auf, für die das Fixture keine amtliche Antwort kennt.
      // Eine Tagesordnung nennt nur Drucksachen, die es an dem Tag schon gibt.
      const tops = tag => (tagesaktuell === "ohne-drucksachen" || ["pilot-dreitage", "pilot-paketerholung", "pilot-siebentage", "pilot-pflichtquellen", "zwei-mandate-morgen", "zwei-mandate-teilmorgen",
        "pilottage", "wiederanlauf", "live-plan"].includes(process.argv[2])) && !pilotAusschuss
        ? ["Tagesordnungspunkt 1", "Mitteilungen zum weiteren Sitzungsablauf"]
        : drucksachen.filter(nr => !(wiederanlauf && !monatstag && pilotAusschuss) || nr - 9900 <= Number(tag.slice(-2))).flatMap((nr, index) => [`Tagesordnungspunkt ${pilotAusschuss ? i + index + 1 : 1}`,
          "Beratung zum Arbeitsmarkt", `BT-Drucksache 21/${nr}`]);
      seiten.set(url, tag => ({ type: "application/pdf", body:
        nummer === 1 && i === 1 && tag === "2026-11-19" ? "%PDF-fehlerhaft" :
          pdf(["Berlin, den " + listenTag, "Tagesordnung " + sitzung,
            ...(revision ? [revision, "Die Tagesordnung wird um folgende Tagesordnungspunkte ergänzt."] : []),
            ...tops(tag),
            ...(tag === "2026-11-20" && i === 0 ? ["Geaenderte Fassung"] : [])])
      }));
      const sitzungstag = wiederanlauf ? termin : "Dienstag, dem 24.11.2026";
      return `<tr><td>${listenTag}</td><td><a href="${url}">7. Sitzung am ${sitzungstag}${revision ? `, ${revision}` : ""}</a></td></tr>`;
    }).join("");
    if (q.art === "ausschuss") {
      const endpoint = wirtschaftErsatz
        ? new URL(require("../../lib/helmut/quellen-bundestag-termine").amtlicheListenUrl(q)).pathname
        : `/ajax/filterlist/de${pfad}/1-1`;
      seiten.set(pfad, tag => ({ body: `{"endpoint":"${endpoint}"}`,
        ...(nummer === 2 && tag === "2026-11-20" ? { headers: { "tdm-reservation": "1" } } : {}) }));
      seiten.set(endpoint, () => ({ body: `<table>${liste}</table>` }));
    } else seiten.set(pfad, () => ({ body: liste }));
  }
  return seiten;
}

let kiZustand;
function kiModi() {
  if (!kiZustand) kiZustand = require("../lokal-umgebung/ki-modi").erzeugeKi(process.env);
  return kiZustand;
}

function modellAntwort(schema, eingabe, tagesoriginal, tagesRegierungsfassung) {
  const basis = require("./z3-plattform").baueSchemaAntwort(schema);
  if (typeof eingabe !== "string") return basis;
  const zeilen = eingabe.split("\n");
  const json = text => { try { return JSON.parse(text); } catch { return null; } };
  const sachverhalte = [DIP_VORSCHLAG, DIP_ANHOERUNG.join(" ")];
  const aussagen = sachverhalte.map(satz => "Laut DIP Bundestag: " + satz);
  const mandatstexte = ["Der Ausschuss Arbeit und Soziales ist für den arbeitsmarktpolitischen Antrag zuständig.",
    "Der Ausschuss Arbeit und Soziales hat laut Quelle die Anhörung zur Anerkennung beschlossen."];
  const amtlich = q => q?.titel === DIP_TITEL && q.quelle === "DIP Bundestag"
    && (!tagesoriginal || q.url === tagesoriginal)
    && sachverhalte.every(satz => q.auszug?.includes(satz));
  if (schema?.properties?.paragraphs) {
    const quellen = zeilen.filter(z => z.startsWith("[vg-")).map(z => json(z.slice(z.indexOf("] ") + 2)));
    const vorgang = quellen.find(v => v?.quellenbelege?.some(amtlich));
    const quelle = vorgang?.quellenbelege.find(amtlich);
    if (!quelle) return basis;
    return { paragraphs: aussagen.map((text, i) => ({ text, vorgang_ids: [vorgang.vorgang_id],
      quelle_id: quelle.quelle_id, auswahlbegruendung: mandatstexte[i],
      mandatsbezug: { feld: "ausschuss", wert: "Arbeit und Soziales" } })) };
  }
  if (schema?.properties?.pruefungen && schema.properties.vergleiche) {
    const aus = prefix => json(zeilen.find(z => z.startsWith(prefix))?.slice(prefix.length));
    const quellen = aus("QUELLEN: "), absaetze = aus("ABSAETZE: ");
    const quelle = quellen?.flatMap(v => v.quellenbelege).find(amtlich);
    if (!quelle || absaetze?.length !== 2 || !absaetze.every((p, i) =>
      p.quelle_id === quelle.quelle_id && p.text === aussagen[i])) return basis;
    return { pruefungen: aussagen.map((_, absatz) => ({ absatz, quelle_id: quelle.quelle_id,
      belegfeld: "auszug", pruefbegruendung: "Die jeweilige Angabe steht im DIP-Beleg.", vollstaendig_belegt: true,
      themenrein: true, mandatsbegruendung: mandatstexte[absatz], profilbezug: true, textart: "konkreter_sachverhalt" })),
      vergleiche: [{ erster_absatz: 0, zweiter_absatz: 1, eigenstaendige_sachverhalte: true,
        pruefbegruendung: "Der Antrag fordert ein Arbeitsmarktkonzept. Der Ausschuss hat eine Anhörung zur Anerkennung beschlossen." }] };
  }
  // Nur bekannte, belegte Fixture-Dokumente erhalten fachliche Modellantworten.
  if (!schema?.properties?.was_ist_passiert) return basis;
  const quellen = zeilen.filter(z => z.startsWith("{")).map(json).filter(q => q?.quelle_id && q.titel);
  const regierungsfassung = quellen.find(q => (q.url === PILOTTAG_MELDUNG.url
    || q.url === PILOTMORGEN_ARTIKEL
    || q.url === tagesRegierungsfassung
    || ["2026-11-23", "2026-11-24"].some(tag => q.url === pilotmeldung(tag).url)
    || /^https:\/\/www\.bundesregierung\.de\/synthetik-monatsprobe\/beleg-[12]$/.test(q.url))
    && q.auszug?.includes("Synthetischer Bericht zu einer öffentlichen parlamentarischen Beratung."));
  if (regierungsfassung) return {
    ...Object.fromEntries(Object.entries(basis).map(([k, v]) => [k, Array.isArray(v) ? [] : v])),
    headline: regierungsfassung.titel, display_title: regierungsfassung.titel,
    confidence_score: 80, source_document_count: 1, status: "neu", zeitdruck: "keiner", decision_level: "bund",
    event_type: "antrag", was_ist_passiert: regierungsfassung.titel + ".",
    warum_wichtig: "Der Bericht betrifft eine öffentliche parlamentarische Beratung.",
    wer_ist_betroffen: "Das Bundeskabinett ist in der Überschrift genannt.",
    handlungsempfehlung: "Die parlamentarische Beratung beobachten."
  };
  const ueberwiesen = process.argv[2] === "pilot-paketerholung" && require("./pilot-paketerholung").modellUeberweisung(quellen,
    Object.fromEntries(Object.entries(basis).map(([k, v]) => [k, Array.isArray(v) ? [] : v])));
  if (ueberwiesen) return ueberwiesen;
  if (quellen.length !== 1 || quellen[0].titel !== DIP_TITEL
    || quellen[0].herausgeber !== "DIP Bundestag") return basis;
  return {
    ...Object.fromEntries(Object.entries(basis).map(([k, v]) => [k, Array.isArray(v) ? [] : v])),
    headline: DIP_TITEL, display_title: DIP_TITEL, confidence_score: 80, source_document_count: 1,
    status: "neu", zeitdruck: "keiner", decision_level: "bund", event_type: "antrag",
    was_ist_passiert: DIP_TITEL + ".", warum_wichtig: "Der Antrag betrifft die Arbeitsmarktpolitik.",
    wer_ist_betroffen: "Das " + DIP_RESSORT + " ist als Ressort gelistet.",
    handlungsempfehlung: "Die weitere Beratung zur Arbeitsmarktpolitik beobachten.",
    ministerien: [DIP_RESSORT]
  };
}

function dipProbe(tag, wiederanlauf) {
  if (!wiederanlauf) return { datum: DIP_DATUM, dokumentId: "990001", vorgangId: DIP_VORGANG, original: DIP_ORIGINAL };
  const tagNummer = tag.slice(-2);
  return { datum: tag, dokumentId: "9901" + tagNummer, vorgangId: "9902" + tagNummer,
    original: `https://dserver.bundestag.de/btd/21/099/21099${tagNummer}.pdf` };
}

function dokumente(tag, wiederanlauf) {
  const dip = dipProbe(tag, wiederanlauf);
  const aktuell = {
        id: Number(dip.dokumentId), titel: DIP_TITEL, drucksachetyp: "Antrag",
        dokumentart: "Drucksache", datum: dip.datum, wahlperiode: 21,
        urheber: [{ titel: "Fraktion Beispiel", einbringer: true }],
        ressort: [{ titel: DIP_RESSORT }],
        vorgangsbezug: [{ id: dip.vorgangId, titel: DIP_TITEL, vorgangstyp: "Antrag" }],
        fundstelle: { pdf_url: dip.original }
      };
  return [aktuell];
}

function monatsfeed(quelle, tag) {
  if (tag !== "2026-11-24") return leer;
  const namen = quelle.id === "bundesregierung"
    ? ["Bundeskabinett zum Klimabericht", "Kabinett zur Wohnraumförderung"]
    : ["Arbeitsmarktbericht zur Qualifizierung"];
  return rss(namen.map((titel,i) => item(new URL("/synthetik-monatsprobe/beleg-" + (i+1),quelle.url).href,
    titel, "Mon, 23 Nov 2026 20:00:00 GMT", quelle.url)));
}

// Der 15. Dezember hatte elf belegte Ausschussausfälle. Ein zusätzlicher
// Plenarfehler prüft gezielt die Auswirkung eines fehlenden Pflichtbereichs.
const PILOT_AUSFALL_15_DEZ = new Set([
  "arbeit-soziales", "auswaertiges", "europaeische-union", "forschung-technologie-raumfahrt", "haushalt",
  "kultur-medien", "menschenrechte-humanitaere-hilfe", "petitionen", "sport-ehrenamt", "verteidigung",
  "wahlpruefung-immunitaet-geschaeftsordnung"
].map(bereich => `rp-bt-fach-${bereich}-rss`));

function antworten(uhr, { saubererMorgen, stoertag, monat, optionalerStoertag, pilottag, pilotfolge, pilotMorgen,
  pilotMorgenAusfall, pilotMorgenTeilfeed, abnahme, azure, dipFixtureTage, teilmorgenFeeds }) {
  const siebentage = process.argv[2] === "pilot-siebentage" && require("./pilot-siebentage");
  const wiederanlauf = Boolean(stoertag);
  const dynamischeTermine = monat || pilotfolge || pilotMorgen || abnahme;
  const pilotFeeds = pilotMorgen ? pilotPflichtfeeds().feeds : [];
  const pilotAdressen = new Set(pilotFeeds.flatMap(f => f.abrufwege));
  const ausfallAdressen = new Map(pilotMorgenAusfall ? pilotFeeds
    .filter(({ pfad }) => PILOT_AUSFALL_15_DEZ.has(pfad.id))
    .flatMap(({ pfad, abrufwege, startseite }) => [...abrufwege, startseite].map(adresse => [adresse, pfad.id])) : []);
  const pilotStartseiten = new Set(pilotFeeds.map(f => new URL(f.startseite).href));
  const { abrufwege, kanonischeUrl } = require("../../lib/helmut/source-demand");
  const teilmorgenAdressen = new Set(teilmorgenFeeds.map(kanonischeUrl));
  const dreiTageFeeds = abnahme ? [
    ...abnahme.katalog.retrievalPaths.filter(p => ["rss", "googlenews_search"].includes(p.method))
      .map(p => abnahme.quellen.get(p.id)),
    ...abnahme.mandatsquellen
  ] : [];
  const dreiTageRss = new Set(dreiTageFeeds.flatMap(abrufwege).map(kanonischeUrl));
  const dreiTageStartseiten = new Set(dreiTageFeeds.filter(q => q.url).map(q => new URL(q.url).href));
  const pflichtquellenStoerungen = abnahme ? require("./pilot-dreitage").pflichtquellenStoerungen : [];
  const injizierteAntworten = [];
  const bt = termine(saubererMorgen, wiederanlauf), tage = new Map(), zaehler = new Map(), unbekannt = [], proAdresse = new Map(), proOriginal = new Map();
  const { QUELLEN } = require("../../lib/helmut/quellen-bundestag-termine");
  const plenum = QUELLEN.find(q => q.art === "plenum").url;
  const hib = `${BT}/static/appdata/includes/rss/hib.rss`;
  const pressemitteilungen = `${BT}/static/appdata/includes/rss/pressemitteilungen.rss`;
  const wirtschaft = QUELLEN.find(q => q.key === "wirtschaft-energie");
  let stoerungen = 0, optionaleStoerungen = 0;
  function antwort(url, methode, modellAnfrage) {
    const jetzt = new Date(uhr.now());
    const tag = require("../../lib/helmut/quellen-tagesbetrieb").betriebstag(jetzt.getTime())?.tag
      || jetzt.toISOString().slice(0, 10);
    const gdelt = url.origin === "https://data.gdeltproject.org" && methode === "GET" && /^\/gdeltv3\/gal\/\d{14}\.gal\.json\.gz$/.test(url.pathname);
    const art = gdelt ? "gdelt" : url.origin === GOOGLE ? "google" : url.origin === AZURE ? "modell" :
      url.origin === BT && url.pathname.startsWith("/resource/") ? "original" : "sonstige";
    const key = tag + "|" + art;
    zaehler.set(key, (zaehler.get(key) || 0) + 1);
    const adresse = tag + "|" + url.href;
    const vorher = proAdresse.get(adresse) || 0;
    proAdresse.set(adresse, vorher + 1);
    if (art === "original") proOriginal.set(adresse, vorher + 1);
    // Transportzeit des beobachteten Medienmixes ist eine explizite Annahme.
    // Azure-Abnahmen verwenden im Fachlauf einen festen Takt. Die echte
    // Anbieterlatenz wird am Vermittler gemessen und verändert keinen Prompt.
    // Die Überschriftenliste besteht aus vielen kleinen Dateien, die gleichzeitig laden. Ganze Sekunden, weil die Datenbankuhr nur diese kennt.
    uhr.setze(uhr.now() + (gdelt ? (zaehler.get(key) % 200 ? 0 : 1000) : art === "google" ? 2000 : art === "modell" ? (azure ? 10000 : 2000) : 1000));
    // Wie im Original gibt es nicht zu jeder Minute eine Datei. Die Meldungen treffen keine Suche.
    if (gdelt) return /(?:00|15|30|45)00\.gal/.test(url.pathname)
      ? { type: "application/gzip", body: require("node:zlib").gzipSync(Array.from({ length: 30 }, (_, i) =>
        JSON.stringify({ lang: "de", title: `Synthetische Wettermeldung ${i}`, url: `https://nachrichten.fixture.invalid${url.pathname}/${i}` })).join("\n")) }
      : { status: 404, body: "" };
    if (pilotMorgenTeilfeed && tag === "2026-12-15" && methode === "GET" && url.href === hib) {
      // Eine Fehlerseite mit erfolgreichem Transport lässt den zweiten Feed
      // erreichen und prüft das Bündel ohne einen vorgeschalteten Providerstopp.
      return { status: 200, type: "text/html", body: "<html><body>Kein RSS-Dokument</body></html>" };
    }
    if (pilotMorgenAusfall && tag === "2026-12-15" && methode === "GET"
      && (ausfallAdressen.has(url.href) || url.href === plenum)) {
      injizierteAntworten.push({ tag, id: ausfallAdressen.get(url.href) ?? "bt-termine-plenum",
        antwort: 503, gelesenAm: jetzt.toISOString() });
      return { status: 503, body: "Quellenausfall im lokalen Morgenprüffall" };
    }
    // Die ältere Pressemitteilung belegt, dass der zweite Feed Inhalt liefert.
    // Sie löst keine zusätzliche Tagesanalyse aus und ändert keinen anderen Pflichtbereich.
    if (pilotMorgenTeilfeed && tag === "2026-12-15" && methode === "GET" && url.href === pressemitteilungen)
      return { type: "application/rss+xml", body: rss([item(`${BT}/presse/pressemitteilungen/arbeitsmarkt-1000420`,
        "Bundestag informiert über die Beratung zur Arbeitsmarktpolitik", "Mon, 30 Nov 2026 09:00:00 GMT", BT)]) };
    if (url.href === GOVDATA.URL_XML && methode === "GET") return { type: "application/xml", body: govdataDatei };
    if (teilmorgenAdressen.has(kanonischeUrl(url.href)) && methode === "GET") {
      return { type: "application/rss+xml", body: leer };
    }
    if (url.origin === AZURE && url.pathname === "/openai/v1/responses" && methode === "POST") {
      if (azure) return { weiterleiten: true };
      // Genau den vorgesehenen Aufruf am synthetischen HTTP-Endpunkt stören.
      const ki = kiModi();
      const fehlerArt = ki.naechste();
      if (fehlerArt === "timeout") return { haengen: true };
      if (fehlerArt) return require("../lokal-umgebung/ki-modi").fehlerAntwort(fehlerArt);
      const schema = modellAnfrage?.text?.format?.schema;
      const regierungsfassung = abnahme ? "https://www.bundesregierung.de" + require("./pilot-dreitage").artikelPfad(tag) : null;
      const modell = modellAntwort(schema, modellAnfrage?.input, abnahme ? dipProbe(tag, true).original : null, regierungsfassung);
      if (siebentage?.unbelegterAbsatz?.tag === tag && schema?.properties?.paragraphs && modell.paragraphs?.length === 2) {
        modell.paragraphs.push({ ...modell.paragraphs[0], text: siebentage.unbelegterAbsatz.text });
        const art = "unbelegtes-datum";
        ki.protokoll.injiziert[art] = (ki.protokoll.injiziert[art] || 0) + 1;
        ki.sichere();
        injizierteAntworten.push({ tag, id: "lage-entwurf", antwort: art, gelesenAm: jetzt.toISOString() });
      }
      const text = JSON.stringify(modell);
      return { type: "application/json", body: JSON.stringify({
        id: "fixture-antwort", status: "completed",
        output_text: text, output: [{ type: "message", content: [{ type: "output_text", text }] }],
        usage: { input_tokens: 400, output_tokens: 2 }
      }) };
    }
    if (siebentage?.fehlendesOriginal?.tag === tag && url.href === siebentage.fehlendesOriginal.url)
      return { type: "text/html", body: `<html><head><title>${siebentage.fehlendesOriginal.titel}</title></head><body></body></html>` };
    if (url.origin === BT && url.pathname === "/robots.txt") return { body: "User-agent: *\nDisallow: /xml/\n" };
    if (process.argv[2] === "pilot-dreitage" && tag === "2026-12-16" && url.href === wirtschaft.url) {
      injizierteAntworten.push({ tag, id: wirtschaft.retrievalPathId, antwort: 503, gelesenAm: jetzt.toISOString() });
      return { status: 503, body: "Synthetischer Ausfall der Einstiegsseite" };
    }
    if ((Array.isArray(stoertag) ? stoertag.includes(tag) : tag === stoertag) && url.href === plenum
      && jetzt.getTime() < require("../../lib/helmut/quellen-tagesbetrieb").zeiten(jetzt.getTime()).frist) {
      stoerungen++;
      return { status: 503, body: "Vorübergehend ausgefallener Bundestag-Abruf im Prüfstand" };
    }
    if (url.origin === BT) {
      if (dynamischeTermine && !tage.has(tag)) tage.set(tag, termine(true, true, tag, Boolean(abnahme)));
      const seiten = dynamischeTermine ? tage.get(tag) : bt;
      if (seiten.has(url.pathname)) return seiten.get(url.pathname)(tag);
    }
    if (monat) {
      for (const quelle of monatsquellen()) {
        if (url.href === quelle.rssUrl) return { type:"application/rss+xml", body:monatsfeed(quelle,tag) };
        // Bei einem leeren bestätigten Feed liest der Produktionscrawler die separat
        // konfigurierte Startseite. Sie enthält im Szenario keinen weiteren Artikel.
        if (url.href === new URL(quelle.url).href) return { type:"text/html; charset=utf-8", body:
          "<html><head><title>" + quelle.name + " – Startseite</title></head><body>Übersicht des Ministeriums.</body></html>" };
      }
    }
    if (abnahme && dreiTageRss.has(kanonischeUrl(url.href))) {
      const { artikelPfad, tage: proefentage, wiwo } = require("./pilot-dreitage");
      const weg = kanonischeUrl(url.href);
      const pflicht = !vorher && pflichtquellenStoerungen.find(([id, , datum]) => datum === tag && id !== "rp-dip"
        && abrufwege(abnahme.quellen.get(id)).map(kanonischeUrl).includes(weg));
      if (pflicht) {
        const [id, status] = pflicht;
        injizierteAntworten.push({ tag, id, antwort: status, gelesenAm: jetzt.toISOString() });
        return status === 503 ? { status, body: "Synthetischer Ausfall des Regierungsfeeds" }
          : { type: "text/html", body: '<html><head><title>Synthetische HIB-Einzelmeldung</title>'
          + '<meta property="article:published_time" content="' + jetzt.toISOString() + '">'
          + '<meta name="description" content="Diese Meldung deckt den HIB-Themenfeed nicht ab."></head></html>' };
      }
      const stoerquelle = [ ["rp-bmas", 503], ["rp-committee-sport", 429] ].find(([id]) =>
        abrufwege(abnahme.quellen.get(id)).map(kanonischeUrl).includes(weg));
      const stoerzeit = ["pilot-paketerholung", "pilot-pflichtquellen"].includes(process.argv[2]) ? null : proefentage[1];
      const drosselung = siebentage && tag === siebentage.drosselung.tag && stoerquelle?.[0] === siebentage.drosselung.id;
      if (!vorher && stoerquelle && (siebentage ? drosselung : tag === stoerzeit)) {
        const [id, status] = stoerquelle;
        injizierteAntworten.push({ tag, id, antwort: status, gelesenAm: jetzt.toISOString() });
        return { status, headers: status === 429 ? { "retry-after": "1" } : {}, body: "Synthetische vorübergehende Störung" };
      }
      if (tag === proefentage[0] && abrufwege(abnahme.quellen.get("rp-signal-pflegekrise")).map(kanonischeUrl).includes(weg))
        return { type: "application/rss+xml", body: rss([`<item><title>Pflegereform: ${wiwo.titel}</title>
          <link>${wiwo.url}</link><pubDate>${new Date(wiwo.fundZeit).toUTCString()}</pubDate>
          <source url="https://www.wiwo.de">WirtschaftsWoche</source></item>`]) };
      if (url.hostname === "www.bundesregierung.de") {
        const artikel = url.origin + artikelPfad(tag);
        return { type: "application/rss+xml", body: rss([item(artikel,
          "Bundeskabinett berät über digitale Arbeitsvermittlung in Jobcentern am " + tag.slice(-2) + ". Dezember",
          new Date(tag + "T00:00:00Z").toUTCString(), url.origin)]) };
      }
      return { type: "application/rss+xml", body: leer };
    }
    if (pilotMorgen && pilotAdressen.has(url.href) && url.hostname === "www.bundesregierung.de") {
      return { type: "application/rss+xml", body: rss([item(PILOTMORGEN_ARTIKEL,
        "Bundeskabinett berät über Arbeitsmarktpolitik", new Date(tag + "T00:00:00Z").toUTCString(), url.origin)]) };
    }
    if (pilotAdressen.has(url.href)) return { type: "application/rss+xml", body: leer };
    if (pilotStartseiten.has(url.href) || dreiTageStartseiten.has(url.href)) return { type: "text/html; charset=utf-8", body:
      "<html><head><title>Synthetische Startseite</title></head><body>Keine weiteren Meldungen.</body></html>" };
    if ((pilotMorgen || abnahme) && methode === "GET" && url.origin + url.pathname === require("../../lib/helmut/quellen-eurlex-cellar").ENDPOINT
      && url.searchParams.get("format") === "application/sparql-results+json" && url.searchParams.has("query")) {
      return { type: "application/sparql-results+json", body: JSON.stringify({
        head: { vars: ["work", "celex", "published", "ojIdentity", "title"] }, results: { bindings: [] }
      }) };
    }
    const dip = dipProbe(tag, wiederanlauf || pilotfolge || pilotMorgen || abnahme);
    const archivTage = dipFixtureTage?.filter(tagImArchiv => tagImArchiv <= tag);
    const archiv = archivTage ? archivTage.map(tagImArchiv => dipProbe(tagImArchiv, true)) : [dip];
    const original = archiv.find(stand => stand.original === url.href);
    // Amtliches Original der DIP-Drucksache (PDF). Der Produktionscode laedt es fuer den Belegtext
    // (PDF-Belegpfad, #1584); ohne diese Antwort meldete der Pruefstand ein unbekanntes Ziel.
    // Synthetischer, vollstaendig extrahierbarer Inhalt, an den DIP-Titel gebunden.
    if (original) return { type: "application/pdf", body: pdf([
      `Deutscher Bundestag Drucksache 21/${drucksachennummer(original)}`,
      DIP_TITEL, "Antrag der Fraktion Beispiel", "Der Bundestag wolle beschliessen:",
      DIP_VORSCHLAG, "Begründung:", ...DIP_ANHOERUNG]) };
    const ueberweisung = url.origin === new URL(DIP).origin && process.argv[2] === "pilot-paketerholung"
      && require("./pilot-paketerholung").dipUeberweisung(url, tag);
    if (ueberweisung) return ueberweisung;
    // Ohne synthetische Überweisung sind beide Zusatzlisten vollständig gelesen und leer.
    if (url.origin === new URL(DIP).origin && (url.pathname === "/api/v1/drucksache-text"
      || (url.pathname === "/api/v1/vorgangsposition" && !url.searchParams.has("f.vorgang"))))
      return { type: "application/json", body: JSON.stringify({ numFound: 0, documents: [], cursor: "" }) };
    if (url.origin === new URL(DIP).origin && url.pathname === "/api/v1/drucksache") {
      const nummer = url.searchParams.get("f.dokumentnummer");
      if (nummer && (abnahme || archivTage)) {
        // Ein DIP-Einzelabruf liefert das angefragte Dokument, auch wenn es aus
        // dem Vortagsbestand stammt. Die tagesgleiche Liste wäre eine Falschantwort.
        const prueftage = archivTage || require("./pilot-dreitage").tage;
        const belege = prueftage.flatMap(prueftag => dokumente(prueftag, true));
        const { nummerAusUrl } = require("../../lib/helmut/dip-terminnachladung");
        return { type: "application/json", body: JSON.stringify({ documents: belege.filter(
          doc => nummerAusUrl(doc.fundstelle.pdf_url) === nummer) }) };
      }
      if (!vorher && !nummer && pflichtquellenStoerungen.some(([id, , datum]) => id === "rp-dip" && datum === tag)) {
        injizierteAntworten.push({ tag, id: "rp-dip", antwort: 503, gelesenAm: jetzt.toISOString() });
        return { status: 503, body: "Synthetischer Ausfall der amtlichen DIP-Liste" };
      }
      const documents = dokumente(tag, wiederanlauf || pilotfolge || pilotMorgen || abnahme);
      const { dipUnbelegt } = abnahme ? require("./pilot-dreitage") : {};
      if (tag === dipUnbelegt?.tag) {
        // Abgewiesene Metadaten wie im Betriebsbeleg, ohne die unbekannten
        // Originalfelder der drei realen Dokumente nachzubilden.
        documents.push(...dipUnbelegt.ids.map(id => ({
          ...documents[0], id, fundstelle: { pdf_url: "https://fremde-fixture.invalid/drucksache.pdf" }
        })));
      }
      return { type: "application/json", body: JSON.stringify({ documents }) };
    }
    const vorgang = archiv.find(stand => url.pathname === `/api/v1/vorgang/${stand.vorgangId}`);
    if (url.origin === new URL(DIP).origin && vorgang)
      return { type: "application/json", body: JSON.stringify({ id: vorgang.vorgangId, typ: "Vorgang",
        titel: DIP_TITEL, vorgangstyp: "Antrag", wahlperiode: 21, datum: vorgang.datum,
        aktualisiert: `${vorgang.datum}T01:00:00Z` }) };
    if (url.origin === new URL(DIP).origin && url.pathname === "/api/v1/vorgangsposition"
      && archiv.some(stand => url.searchParams.get("f.vorgang") === stand.vorgangId))
      return { type: "application/json", body: JSON.stringify({ numFound: 0, documents: [], cursor: "" }) };
    if (!abnahme && url.origin === GOOGLE && url.pathname === "/rss/search") {
      if (saubererMorgen) return { type: "application/rss+xml", body: leer };
      const query = url.searchParams.get("q") || "";
      if (query === "fixture-ressort-7" && !vorher && tag === "2026-11-20")
        return { status: 429, headers: { "retry-after": "8" }, body: "Synthetische Drosselung" };
      const hash = createHash("sha256").update(query).digest("hex").slice(0, 14);
      const person = query.includes(mandat.fullName);
      const publikation = new Date("2026-11-19T00:15:00Z").toUTCString();
      return { type: "application/rss+xml", body: rss(Array.from({ length: person ? 2 : 12 }, (_, i) =>
        item(`${GOOGLE}/rss/articles/fixture-${hash}-${person ? i + 4 : i}`,
          `${person ? mandat.fullName + " zur" : "Beratung zur"} Arbeitsmarktpolitik ${i + 1}`, publikation))) };
    }
    if (url.origin === GOOGLE && url.pathname.startsWith("/rss/articles/fixture-")) {
      const id = url.pathname.split("/").at(-1), i = Number(id.split("-").at(-1));
      if (i < 4) return { body: `<div data-n-a-id="${id}" data-n-a-ts="1795047300" data-n-a-sg="fixture"></div>` };
      return { status: 302, headers: { location: `${VERLAG}/artikel/${id}` }, body: "" };
    }
    if (url.origin === GOOGLE && url.pathname === "/_/DotsSplashUi/data/batchexecute" && methode === "POST")
      return { body: "[]\n\n" };
    if (url.origin === VERLAG && url.pathname.startsWith("/artikel/")) {
      return { body: "<html><head><meta property='og:image' content='https://nachrichten.fixture.invalid/bild.png'></head><body>Synthetischer Artikel.</body></html>" };
    }
    if (url.origin === VERLAG && /^\/feeds\/\d+\.xml$/.test(url.pathname)) {
      if (pilottag && url.pathname === "/feeds/11.xml") {
        const meldung = pilotmeldung(tag);
        if (jetzt >= new Date(meldung.publikation))
          return { type: "application/rss+xml", body: rss([item(meldung.url, meldung.titel, new Date(meldung.publikation).toUTCString())]) };
      }
      if (tag === optionalerStoertag && url.pathname === "/feeds/10.xml"
        && jetzt.getTime() < require("../../lib/helmut/quellen-tagesbetrieb").zeiten(jetzt.getTime()).redaktionsschluss + 300000) {
        optionaleStoerungen++;
        return { status: 503, body: "Vorübergehend ausgefallener Tagesabruf im Prüfstand" };
      }
      if (saubererMorgen) return { type: "application/rss+xml", body: leer };
      if (url.pathname === "/feeds/2.xml" && !vorher && tag === "2026-11-20")
        return { unterbrechen: true, body: leer };
      const anderung = tag === "2026-11-20" ? " – aktualisierte Fassung" : "";
      return { type: "application/rss+xml", body: url.pathname === "/feeds/1.xml"
        ? rss([item(VERLAG + "/artikel/arbeitsmarkt", "Beratung zur Arbeitsmarktpolitik" + anderung, "Thu, 19 Nov 2026 00:30:00 GMT")])
        : leer };
    }
    unbekannt.push(url.origin + url.pathname);
    return { status: 503, body: "Fixture-Ziel fehlt" };
  }
  return { antwort, zaehler, unbekannt, proOriginal, injizierteAntworten, anzahlStoerungen: () => stoerungen,
    anzahlOptionaleStoerungen: () => optionaleStoerungen, kiNachweis: () => structuredClone(kiModi().protokoll) };
}

// Nur der Transport wird umgebogen. URL, Status, Header und Byte-Streams bleiben
// für die Produktionsleser sichtbar. DNS und TLS liegen außerhalb dieses Nachweises.
async function transport(uhr, { saubererMorgen = false, stoertag = null, monat = false,
  optionalerStoertag = null, pilottag = false, pilotfolge = false, pilotMorgen = false, pilotMorgenAusfall = false,
  pilotMorgenTeilfeed = false,
  abnahme = null, azure = null, dipFixtureTage = null,
  teilmorgenFeeds = [], rendezvous = null, eigeneAntworten = null } = {}) {
  const fixtures = eigeneAntworten || antworten(uhr, { saubererMorgen, stoertag, monat, optionalerStoertag, pilottag, pilotfolge, pilotMorgen,
    pilotMorgenAusfall, pilotMorgenTeilfeed, abnahme, azure, dipFixtureTage, teilmorgenFeeds });
  const weg = "/openai/v1/responses";
  const eingang = azure ? randomBytes(32).toString("hex") : null;
  const server = http.createServer((req, res) => {
    if (eingang && req.headers["x-helmut-fixture-freigabe"] !== eingang) {
      res.writeHead(403).end();
      return;
    }
    const teile = [];
    let bytes = 0;
    req.on("data", chunk => {
      if (req.headers["x-helmut-fixture-ziel"] === AZURE + weg) {
        bytes += chunk.length;
        if (bytes > 1024 * 1024) req.destroy();
        else teile.push(chunk);
      }
    });
    req.on("end", () => {
      try {
        if (rendezvous?.(req.headers["x-helmut-fixture-ziel"])) return;
        const daten = Buffer.concat(teile);
        const r = fixtures.antwort(new URL(req.headers["x-helmut-fixture-ziel"]), req.method,
          !azure && daten.length ? JSON.parse(daten) : null, req.headers);
        if (r.weiterleiten) {
          // Nur dieser POST geht weiter, bytegleich und ohne Eingangsheader.
          const ablauf = http.request(`http://127.0.0.1:${azure.port}${weg}`, { method: "POST",
            headers: { "content-type": "application/json", "content-length": daten.length,
              "x-helmut-lokal-freigabe": azure.token } }, antwort => {
            const bedienteVersion = antwort.headers["x-ms-served-model"];
            res.writeHead(antwort.statusCode, { "content-type": "application/json",
              ...(bedienteVersion === undefined ? {} : { "x-ms-served-model": bedienteVersion }) });
            antwort.on("error", () => res.destroy());
            antwort.pipe(res);
          });
          res.on("close", () => ablauf.destroy());
          ablauf.on("error", () => res.destroy());
          ablauf.end(daten);
          return;
        }
        if (r.haengen) return; // Anbieter antwortet nicht: der Produktcode bricht nach seinem echten Timeout ab
        res.writeHead(r.status || 200, { "content-type": r.type || "text/html; charset=utf-8", ...r.headers,
          ...(r.unterbrechen ? { "content-length": Buffer.byteLength(r.body) + 300 } : {}) });
        if (r.unterbrechen) res.write(r.body, () => res.destroy());
        else res.end(r.body);
      } catch {
        fixtures.unbekannt.push("Fixture-Antwortfehler");
        res.destroy();
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const ziel = `http://127.0.0.1:${server.address().port}/`;
  const { request: httpRequest, get: httpGet } = http;
  const { request: httpsRequest, get: httpsGet } = https;
  const fetch = globalThis.fetch;
  function lokal(url) { return url.protocol === "http:" && url.hostname === "127.0.0.1"; }
  function umleiten(args, protokoll, original, get) {
    const [input, weitere, callback] = args;
    const url = input instanceof URL || typeof input === "string" ? new URL(input)
      : new URL(input.path || "/", `${protokoll}//${input.hostname || input.host}:${input.port || (protokoll === "https:" ? 443 : 80)}`);
    if (lokal(url)) return original(...args);
    const options = typeof input === "object" && !(input instanceof URL) ? input :
      typeof weitere === "object" ? weitere : {};
    const req = httpRequest(ziel, { method: options.method, signal: options.signal, timeout: options.timeout,
      headers: { ...options.headers, "x-helmut-fixture-ziel": url.href,
        ...(eingang ? { "x-helmut-fixture-freigabe": eingang } : {}) } },
    [callback, weitere].find(fn => typeof fn === "function"));
    if (get) req.end();
    return req;
  }
  http.request = (...args) => umleiten(args, "http:", httpRequest, false);
  http.get = (...args) => umleiten(args, "http:", httpGet, true);
  https.request = (...args) => umleiten(args, "https:", httpsRequest, false);
  https.get = (...args) => umleiten(args, "https:", httpsGet, true);
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (lokal(url)) return fetch(input, init);
    assert(!(input instanceof Request), "Unerwarteter Fixture-Request");
    const headers = new Headers(init?.headers);
    headers.set("x-helmut-fixture-ziel", url.href);
    if (eingang) headers.set("x-helmut-fixture-freigabe", eingang);
    return fetch(ziel, { ...init, headers, redirect: "error" });
  };
  async function stoppe() {
    Object.assign(http, { request: httpRequest, get: httpGet });
    Object.assign(https, { request: httpsRequest, get: httpsGet });
    globalThis.fetch = fetch;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  return { ...fixtures, stoppe };
}

module.exports = { mandat, mandat15Dez, katalog, transport, dipProbe, dokumente, termine, pdf, item, rss, kiModi, monatsquellen, monatsfeed, AZURE,
  pilotmeldung, pilotPflichtfeeds, PILOT_AUSFALL_15_DEZ };
