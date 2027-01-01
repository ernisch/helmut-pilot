"use strict";

// Sieben Betriebstage mit dem Abrufplan aus Production. Bestand, Rechteliste und Antwortformate kommen aus live-plan.js,
// hier stehen nur Kalender, Meldungen, Störungen und die weiteren Mandate. Alle Meldungen und Personen sind erfunden.

const P = require("./live-plan");
const aufzeichnung = process.env.HELMUT_LOKAL_AUFZEICHNUNG ? require("../lokal-umgebung/aufzeichnung") : null;

const tageAb = (erster, n = 7) => Object.freeze(Array.from({ length: n }, (_, i) => new Date(Date.parse(erster) + i * 86400000).toISOString().slice(0, 10)));
// Mittwoch bis Dienstag: Sitzungstage, Wochenende und Monatswechsel. Mit echten Antworten beginnt die Woche am Tag nach der Aufzeichnung.
const tage = tageAb(aufzeichnung ? aufzeichnung.ersterTag() : "2027-01-27");
const [MI, DO, FR, SA, SO, MO, DI] = tage;
const mandate = Object.freeze([P.mandat, Object.freeze({
  id: "synthetik-live-woche-b", fullName: "Nora Musterprobe", name: "Nora Musterprobe", party: "CDU", faction: "CDU/CSU",
  parliamentType: "Bundestag", state: "Berlin", constituency: "Berlin-Mitte", committees: ["Gesundheit"],
  deputyCommittees: ["Arbeit und Soziales"], focusTopics: ["Gesundheit", "Pflege"], profileActive: true }), Object.freeze({
  id: "synthetik-live-woche-c", fullName: "Ida Probewald", name: "Ida Probewald", party: "BÜNDNIS 90/DIE GRÜNEN", faction: "BÜNDNIS 90/DIE GRÜNEN",
  parliamentType: "Bundestag", state: "Brandenburg", constituency: "Potsdam – Potsdam-Mittelmark II – Teltow-Fläming II", committees: ["Arbeit und Soziales"],
  deputyCommittees: ["Gesundheit"], focusTopics: ["Arbeit", "Pflege"], profileActive: true })]);

// ── Meldungen der Woche ────────────────────────────────────────────────────
const BREG = "https://www.bundesregierung.de";
const mitteilung = (tag, kurz, titel, satz, rest, zeit = P.rfc(P.vortag(tag), "12:30")) => Object.freeze({ tag, titel, satz, zeit, text: " " + rest, url: `${BREG}/breg-de/aktuelles/${kurz}` });
const mitteilungen = Object.freeze([
  mitteilung(MI, "tarifbindung-gesetzentwurf-2470001", "Kabinett beschließt Gesetzentwurf zur Tarifbindung",
    "Das Bundeskabinett hat den Gesetzentwurf zur Stärkung der Tarifbindung bei öffentlichen Aufträgen des Bundes beschlossen.", "Der Entwurf geht nun an den Bundesrat."),
  mitteilung(DO, "mindestlohn-kontrollen-2470002", "Mindestlohn: Bundesregierung stärkt die Kontrollen",
    "Die Bundesregierung stellt der Finanzkontrolle Schwarzarbeit für Mindestlohnkontrollen zusätzliches Personal bereit.", "Geprüft werden vor allem Baustellen und Lieferdienste."),
  mitteilung(FR, "pflegeausbildung-reform-2470003", "Pflege: Ausbildung soll einheitlich werden",
    "Das Bundeskabinett hat eine bundesweit einheitliche Ausbildung für Pflegeassistenzkräfte auf den Weg gebracht.", "Die Ausbildung soll achtzehn Monate dauern."),
  // Erscheint um 00:30 Uhr Berliner Zeit am 1. Februar, in UTC also noch im Januar.
  mitteilung(MO, "arbeitsschutz-februar-2470004", "Arbeitsschutz: Neue Regeln ab Februar",
    "Betriebe müssen Gefährdungen durch Hitze und Kälte am Arbeitsplatz ab dem 1. Februar jährlich dokumentieren.", "Die Aufsicht liegt bei den Ländern.", P.rfc(SO, "23:30")),
  mitteilung(DI, "krankenhaus-personal-2470005", "Krankenhäuser melden ihr Personal künftig digital",
    "Krankenhäuser übermitteln ihre Personalzahlen nach einem Beschluss des Bundeskabinetts künftig digital an den Bund.", "Die Papiermeldung entfällt.")
]);
const nurImRss = Object.freeze({ url: `${BREG}/breg-de/aktuelles/wochenueberblick-kabinett-2470000`, titel: "Die Woche im Kabinett" });
const dip = Object.freeze([
  [MI, "Anerkennung ausländischer Berufsabschlüsse beschleunigen", "die Anerkennung ausländischer Berufsabschlüsse in der Arbeitsverwaltung zu beschleunigen"],
  [DO, "Weiterbildung in kleinen Betrieben fördern", "die berufliche Weiterbildung in kleinen Betrieben mit einem festen Zuschuss zu fördern"],
  [FR, "Personalbemessung in der Pflege verbindlich regeln", "die Personalbemessung in der Pflege bundesweit verbindlich zu regeln"],
  [MO, "Arbeitslosengeld digital beantragen", "einen vollständig digitalen Antrag auf Arbeitslosengeld bereitzustellen"],
  [DI, "Teilhabe am Arbeitsleben stärken", "die Teilhabe schwerbehinderter Menschen am Arbeitsleben durch feste Ansprechstellen zu stärken"]
].map(([tag, titel, forderung]) => Object.freeze({ tag, titel, satz: `Die Bundesregierung wird aufgefordert, ${forderung}.` })));
const DESTATIS = "https://www.destatis.de/SiteGlobals/Functions/RSSFeed/DE/RSSNewsfeed/Aktuell.xml";
const destatis = Object.freeze([
  [MI, "010", "Tarifverdienste im Jahr 2026 gestiegen", "Die Tarifverdienste sind nach erfundenen Beispielzahlen im Jahr 2026 um drei Prozent gestiegen."],
  [DO, "011", "Mehr Beschäftigte in der Pflege", "In der Pflege arbeiteten nach erfundenen Beispielzahlen im Jahr 2026 zwei Prozent mehr Beschäftigte."],
  [DI, "012", "Arbeitskosten steigen langsamer", "Die Arbeitskosten sind nach erfundenen Beispielzahlen im vierten Quartal 2026 um ein Prozent gestiegen."]
].map(([tag, nr, titel, text]) => Object.freeze({ tag, titel, text, zeit: P.rfc(P.vortag(tag), "07:00"),
  url: `https://www.destatis.de/DE/Presse/Pressemitteilungen/2027/01/PD27_${nr}_621.html` })));
const BMG = "https://www.bundesgesundheitsministerium.de/meldungen.xml", UBA = "https://www.umweltbundesamt.de/rss/presse";
const bmg = Object.freeze([[MI, "pflegeberatung-dialog-pm-26-01-2027", "Ministerium startet Dialog zur Pflegeberatung"],
  [FR, "organspende-register-pm-28-01-2027", "Register zur Organspende wächst"]].map(([tag, kurz, titel]) => Object.freeze({ tag, titel, text: P.SPERRTEXT,
  zeit: P.rfc(P.vortag(tag), "09:00"), url: `https://www.bundesgesundheitsministerium.de/${kurz}` })));

// Überschriften der Medien je Veröffentlichungstag. Sonntag bleibt leer. Der gesperrte Anbieter darf nirgends ankommen.
const PERSON = Object.freeze(mandate.map((m, i) => Object.freeze({ mandat: m.id,
  url: ["https://www.zeit.de/politik/2027-01/mara-beispiel-tarifbindung", "https://www.zeit.de/politik/2027-01/nora-musterprobe-pflege", "https://www.zeit.de/politik/2027-01/ida-probewald-arbeit"][i],
  titel: [`${m.fullName} fordert mehr Tarifbindung`, `${m.fullName} besucht Pflegeheim in Berlin`, `${m.fullName} spricht über gute Arbeit`][i] })));
const gesperrt = P.PRESSE.at(-1);
const presse = Object.freeze({
  [P.vortag(MI)]: [...PERSON.map(p => [p.url, p.titel]), ...P.PRESSE.slice(1, -1)],
  [MI]: [gesperrt],
  [DO]: [["https://www.taz.de/Pflege/!6200001/", "Pflegekräfte: Heime suchen dringend Personal"], ["https://www.zeit.de/wirtschaft/2027-01/mindestlohn-debatte", "Mindestlohn: Verbände streiten weiter"]],
  [FR]: [["https://www.taz.de/Niedersachsen/!6200002/", "Niedersachsen berät über Strompreise für Betriebe"]],
  [MO]: [["https://www.zeit.de/gesundheit/2027-02/krankenhaus-finanzierung", "Kliniken: Länder fordern mehr Geld vom Bund"]]
});

// ── Störungen an festen Tagen ──────────────────────────────────────────────
const STOERUNGEN = Object.freeze({
  ausfall: Object.freeze({ tag: DO, id: "fach-destatis-aktuell-rss", url: DESTATIS, status: 503 }),
  abbruch: Object.freeze({ tag: DO, id: "dip" }),
  kurz: Object.freeze([Object.freeze({ tag: FR, id: "bmg-meldungen-rss", url: BMG, status: 429 }), Object.freeze({ tag: FR, id: "fach-uba-rss", url: UBA, status: 500 })]),
  modell: Object.freeze([Object.freeze({ tag: FR, art: "verstehen", fehler: "fehlformat" }), Object.freeze({ tag: DI, art: "lage", fehler: "leer" })]),
  doppelt: Object.freeze({ tag: MO })
});

function spielplan() {
  const F = require("./quellen-pruefstand"), { nummerAusUrl } = require("../../lib/helmut/dip-terminnachladung");
  const json = wert => ({ type: "application/json", body: JSON.stringify(wert) }), bis = (liste, tag) => liste.filter(m => m.tag <= tag);
  const dokument = d => { const [v] = F.dokumente(d.tag, true); return { ...v, titel: d.titel, vorgangsbezug: v.vorgangsbezug.map(b => ({ ...b, titel: d.titel })) }; };
  const verbraucht = new Set(), einmal = s => !verbraucht.has(s) && Boolean(verbraucht.add(s));

  function dipAntwort(url, tag) {
    const pfad = url.pathname.replace("/api/v1", "");
    if (pfad === "/drucksache") {
      const nummer = url.searchParams.get("f.dokumentnummer");
      const documents = (nummer ? bis(dip, tag) : dip.filter(d => d.tag === tag)).map(dokument).filter(d => !nummer || nummerAusUrl(d.fundstelle.pdf_url) === nummer);
      return json({ numFound: documents.length, documents, cursor: "" });
    }
    const d = bis(dip, tag).find(x => pfad === `/vorgang/${F.dipProbe(x.tag, true).vorgangId}`);
    if (d) return json({ id: F.dipProbe(d.tag, true).vorgangId, typ: "Vorgang", titel: d.titel, vorgangstyp: "Antrag", wahlperiode: 21,
      datum: d.tag, aktualisiert: `${d.tag}T01:00:00Z` });
    return ["/vorgangsposition", "/drucksache-text", "/person"].includes(pfad) ? json({ numFound: 0, documents: [], cursor: "" }) : null;
  }

  function quelle(url, tag) {
    const href = url.href;
    if (url.origin === "https://search.dip.bundestag.de") return dipAntwort(url, tag);
    if (url.origin === "https://dserver.bundestag.de") {
      const d = dip.find(x => F.dipProbe(x.tag, true).original === href);
      return d && { type: "application/pdf", body: F.pdf([`Deutscher Bundestag Drucksache 21/${Number(/21(\d+)\.pdf$/.exec(href)[1])}`, d.titel,
        "Antrag der Fraktion Beispiel", "Der Bundestag wolle beschliessen:", ...d.satz.match(/.{1,80}(?:\s|$)/g).map(z => z.trim()), "Begründung:",
        "Der Ausschuss für Arbeit und Soziales hat eine öffentliche Anhörung", "zu diesem Antrag beschlossen."]) };
    }
    if (href === `${BREG}/service/rss/breg-de/1151242/feed.xml`) return P.feed([...bis(mitteilungen, tag).map(m => ({ ...m, text: `${P.SPERRTEXT} ${m.satz}` })),
      { ...nurImRss, zeit: P.rfc(P.vortag(MI), "08:00"), text: P.SPERRTEXT }].reverse());
    if (href === `${BREG}/service/opendata/breg-de/pressemitteilungen-1584990.xml`) return { type: "application/xml; charset=utf-8",
      body: `<?xml version="1.0" encoding="UTF-8"?><items>${bis(mitteilungen, tag).reverse().map(m => `<item><title>${P.xml(m.titel)}</title><link>${m.url.slice(BREG.length)}</link>`
        + `<pubDate>${m.zeit}</pubDate><text><![CDATA[<p>${m.satz}</p><p>${m.text.trim()}</p>]]></text></item>`).join("")}</items>` };
    if (href === DESTATIS) return P.feed(bis(destatis, tag).reverse());
    if (href === BMG) return P.feed(bis(bmg, tag).reverse());
    return null;
  }

  return { erster: MI, quelle,
    // Am Wochenende gelten die Tagesordnungen des letzten Sitzungstags weiter.
    terminTag: tag => tag === SA || tag === SO ? FR : tag,
    meldungen: (tag8, zeit) => zeit === "1700" ? Object.entries(presse).find(([tag]) => tag.replaceAll("-", "") === tag8)?.[1] || [] : [],
    stoere: (url, tag) => {
      const { ausfall, kurz } = STOERUNGEN;
      if (tag === ausfall.tag && url.href === ausfall.url) return { status: ausfall.status, body: "Synthetischer Ausfall" };
      const s = kurz.find(k => k.tag === tag && k.url === url.href);
      return s && einmal(s) ? { status: s.status, headers: s.status === 429 ? { "retry-after": "60" } : {}, body: "Synthetische Störung" } : null;
    },
    modellFehler: (tag, art) => { const s = STOERUNGEN.modell.find(m => m.tag === tag && m.art === art); return s && einmal(s) ? s.fehler : null; } };
}

let stand = null; // Was der Aufzeichnung im laufenden Lauf gefehlt hat.
const plan = uhr => { if (!aufzeichnung) return spielplan(); const p = aufzeichnung.spielplan(uhr, tage, spielplan()); stand ||= p.aufzeichnung; return p; };

module.exports = { TITEL: aufzeichnung ? "sieben Betriebstage mit aufgezeichneten echten Antworten" : "sieben Betriebstage mit dem heutigen Abrufplan",
  tage, mandate, mandat: mandate[0], UMGEBUNG: P.UMGEBUNG, STOERUNGEN, mitteilungen, nurImRss, dip, destatis, bmg, presse, PERSON, echt: Boolean(aufzeichnung),
  // Die neuen Migrationen schalten drei Wege ein: DIW, EU-Kommission und Amt für Statistik. Das Bundesgesetzblatt bleibt aus.
  WEGE: P.WEGE_IN_PRODUCTION,
  migrationen: P.migrationen, katalogVorDerSperre: () => P.katalogVorDerSperre(mandate),
  aufzeichnungsstand: () => stand, antworten: uhr => P.antworten(uhr, plan(uhr)) };
