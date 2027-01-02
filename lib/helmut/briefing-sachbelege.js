"use strict";

const Q = require("./quellen-auszug");
const { artikelUrl } = require("./lage-quellenbeleg");
const Safety = require("./sourceSafety");
const { normText } = require("./quellenarchitektur/classification");
const { istBundestagsseite } = require("./quellenstand-bindung");
const Inhalt = require("./briefing-karteninhalt");
const Reden = require("./reden-plaetze");

const HANDELNDER = /^(?:der |die |das )?(?:deutsche[rn]? )?(ausschuss(?: fuer [a-z ]{2,65}?(?= (?:hat|beriet|beraet|stimmt|stimmte|beschloss|beschliesst|lehnt|lehnte|wird|fordert|forderte|kuendigt|kuendigte)\b))?|[a-z]+ausschuss|bundestag|bundesrat|landtag|abgeordnetenhaus|europaeische[sn]? parlament)\s+(.*)$/u;
const INVERSION = /^(?:am|in|bei|nach|zu beginn)\b.{0,150}?\bhat ((?:der |das )?(?:deutsche[rn]? )?(?:bundestag|bundesrat|landtag|abgeordnetenhaus|europaeische[sn]? parlament)) (.+)$/u;
const ABGESAGT = /\b(?:nicht|kein\w*|wuerde\w*|koennte\w*|angeblich|unbestaetigt|abgesagt|verschoben|abgesetzt)\b/u;
const PLAN = /\b(?:wird|soll(?:en)?|geplant|angekuendigt|vorgesehen)\b|\bkuendigte?\b.*\ban\b/u;
const INSTITUTION = "bundesregierung|landesregierung|bundestag|bundesrat|landtag|abgeordnetenhaus|europaeische kommission|europaeische[sn]? parlament";
const PASSIVE_AUFFORDERUNG = new RegExp(`\\b(${INSTITUTION}) (?:wird|werde|werden|wurde|sei|ist|soll) aufgefordert\\b`, "gu");
const INVERSE_AUFFORDERUNG = new RegExp(`\\b(?:wird|werde|werden|wurde|sei|ist|soll) (?:der |die |das )?(${INSTITUTION}) aufgefordert\\b`, "gu");
const AKTIVE_AUFFORDERUNG = new RegExp(`\\bforderte? (?:den |die |das )?(${INSTITUTION}) auf\\b`, "gu");

function aufforderungsadressaten(satz) {
  const text = normText(satz);
  return [PASSIVE_AUFFORDERUNG, INVERSE_AUFFORDERUNG, AKTIVE_AUFFORDERUNG].flatMap(muster =>
    [...text.matchAll(muster)].map(m => ({ name: m[1], auftrag: text.slice(m.index + m[0].length).trim() })));
}

// Die Verfahrensstufe gehört zum Prädikat des handelnden Gremiums. Ein
// eingebetteter Satz oder ein zweites Subjekt kann einen anderen Stand haben.
function verfahrensHauptsatz(satz) {
  const ohneRelativsatz = String(satz || "").replace(
    /,\s+(?:(?:mit|zu|für|über|von|an)\s+)?(?:der|die|das|den|dem|deren|dessen|denen|welch\p{L}*)\s+[^,]+(?:,|$)/giu, "");
  return ohneRelativsatz.split(/(?:;|\s*,?\s+\b(?:ob|dass|wenn|weil|während|nachdem|bevor|sofern|obwohl)\s+|\s*,?\s+\b(?:und|oder|aber|doch)\s+(?:auch\s+)?(?:der|die|das)\s+(?:deutsche[rn]?\s+)?(?:Bundestag|Bundesrat|Landtag|Abgeordnetenhaus|Ausschuss|Regierung|Bundesregierung|Landesregierung|Bürgerschaft|Europäisches Parlament)\b)/iu, 1)[0];
}

// Die Klassifikation bezieht sich auf einen vollständigen Originalsatz.
// Eine Drucksache oder ein Akteur im Titel allein ist kein Beschluss.
function verfahren(satz, behauptung = false) {
  const text = normText(verfahrensHauptsatz(satz));
  if (!text || ABGESAGT.test(text)) return null;
  if (/\bwolle beschliessen\b/u.test(text)) return { art: "antrag", akteur: null };
  const vorangestellt = INVERSION.exec(text);
  const akteur = HANDELNDER.exec(vorangestellt ? `${vorangestellt[1]} hat ${vorangestellt[2]}` : text);
  if (!akteur) return /^(?:antrag|gesetzentwurf)\b/u.test(text)
    && !/\b(?:angenommen|abgelehnt|beschlossen|verabschiedet|beraten|abgestimmt)\b/u.test(text)
    ? { art: "antrag", akteur: null } : null;
  const [, institution, aussage] = akteur;
  if (PLAN.test(aussage)) {
    return /\b(?:beratung|anhoerung|abstimmung|beraten|debattieren|abstimmen)\b/u.test(aussage)
      ? { art: "ankuendigung", akteur: institution } : null;
  }
  if (/^hat\b.*\b(?:abgelehnt|verworfen)\b|^lehnte\b.*\bab\b/u.test(aussage)
    || behauptung && /^lehnt\b.*\bab\b/u.test(aussage)) return { art: "ablehnung", akteur: institution };
  if (/^hat\b.*\b(?:beschlossen|verabschiedet|angenommen|gebilligt|zugestimmt)\b|^(?:beschloss|verabschiedete|billigte)\b/u.test(aussage)
    || behauptung && /^beschliesst\b/u.test(aussage))
    return { art: "beschluss", akteur: institution };
  if (/^hat\b.*\b(?:abgestimmt|gestimmt)\b|^stimmte\b/u.test(aussage)
    || behauptung && /^stimmt\b.*\bab\b/u.test(aussage)) return { art: "abstimmung", akteur: institution };
  // Ein Präsens in einer Tagesordnung trägt ohne Vollzugsbeleg keine erfolgte Beratung.
  if (/^hat\b.*\b(?:beraten|debattiert|eroertert)\b|^(?:beriet|debattierte)\b/u.test(aussage)) return { art: "beratung", akteur: institution };
  if (/^(?:beraet|debattiert)\b/u.test(aussage) && /\b(?:am|morgen|heute|erstmals)\b/u.test(aussage))
    return { art: "ankuendigung", akteur: institution };
  if (/^forderte?\b|^hat\b.*\bgefordert\b/u.test(aussage)) return { art: "forderung", akteur: institution };
  return null;
}

const labels = { antrag: "Antrag", ankuendigung: "Angekündigter Verfahrensschritt",
  beratung: "Beratung", abstimmung: "Abstimmung", beschluss: "Beschluss", ablehnung: "Ablehnung", forderung: "Forderung" };

function amtlicherAbschnitt(q, text) {
  const link = Safety.assessLink(q.url || q.canonical_url);
  const linkTyp = q.linkType || q.link_type;
  if ((linkTyp && linkTyp !== "direct") || !link.https || link.suspicious
    || link.category !== "offiziell" || link.trust !== "hoch") return null;
  const pdf = /\.pdf$/iu.test(new URL(q.url || q.canonical_url).pathname);
  if (!pdf) return { text };
  // PDF-Kontaktzeilen und ineinander gelesene Spalten sind kein Fließtext.
  const kopf = /^(\d+\. Wahlperiode)\s+([^\d]{3,80}?)\s+\d+\.\s*(?:Änderungs|Ergänzungs)/u.exec(text);
  if (kopf && /\b(?:abgesagt|abgesetzt|entfällt|entfallen|gegenstandslos|aufgehoben|verschoben|fällt aus|absage)\b/iu.test(text))
    return { text: "", stufe: "tagesordnung-ungeklaert" };
  const sitzung = kopf && /\bTagesordnung der (\d+)\. Sitzung\b.{0,220}?\bam \p{L}+, dem (\d{1,2}\. \p{L}+ 20\d{2})\b/u.exec(text);
  if (sitzung && normText(text.slice(sitzung.index, sitzung.index + sitzung[0].length)).includes(normText(kopf[2]))) {
    const tag = require("./quellen-bundestag-termine").datum(sitzung[2]);
    if (tag) return { titel: `Tagesordnung zur ${sitzung[1]}. Sitzung – ${kopf[2]}`,
      text: `Die Tagesordnung nennt den ${sitzung[2]} als Sitzungstag.`,
      quellname: kopf[2], stufe: "tagesordnung", termin: tag };
  }
  // Empfehlungen eines Ausschusses sind ein eigener Verfahrensstand. Die
  // nachfolgende Beschlussvorlage beschreibt keinen vollzogenen Beschluss.
  const empfehlung = /\bDer (?:federführende )?Ausschuss [^.!?:]{3,105}? empfiehlt (?:dem Bundesrat|dem Bundestag|dem Landtag), [^.!?:]{12,210}:/u.exec(text.slice(0, 1000));
  if (empfehlung && /\b(?:Gesetzentwurf|Antrag|Vorlage)\b/u.test(empfehlung[0]))
    return { text: empfehlung[0].slice(0, -1) + ".", stufe: "empfehlung" };
  return { text };
}

function quellenauszug(q, ko) {
  if (!Q.hatOriginalinhalt(q)) return null;
  // Plenarseiten des Bundestags nennen Gegenstand, Ergebnis und Stimmen am Anfang. Danach folgen Reden
  // und Anträge, deren Einzelsätze das Ergebnis nicht mehr zeigen.
  if (istBundestagsseite(q.url) && !q.artikelkontext)
    return { text: require("./quellentext-karte").anfang(Q.plain(q.summary).replace(LINKHINWEIS, "")), anfang: true };
  if (!Q.istAbschnittsquelle(q)) return { text: Q.geleseneQuelle(q).summary };
  const gelesen = Q.waehleGelesenenArtikelabschnitt(q, ko);
  if (gelesen) return amtlicherAbschnitt(q, Q.plain(gelesen.text)) || gelesen;
  return null;
}

function verfahrenslabel({ art, akteur }) {
  if (art === "beschluss" && akteur?.includes("ausschuss")) return "Ausschussbeschluss";
  if (art === "beschluss" && akteur === "bundestag") return "Beschluss des Bundestags";
  return labels[art];
}

function originalSaetze(auszug) {
  const text = Q.plain(auszug);
  const antrag = /\bDer Bundestag wolle beschlie(?:ß|ss)en:/iu.exec(text);
  return Q.saetze(Q.satzpraefix(antrag ? text.slice(antrag.index) : text, 1800))
    .map(s => s.replace(/^Begründung:\s+/u, "")).filter(Boolean);
}

function verfahrenGebunden(text, quelle) {
  const originals = [quelle.titel, ...originalSaetze(quelle.auszug)].filter(Boolean);
  const beauftragte = originals.flatMap(aufforderungsadressaten);
  const mehrere = new Set(beauftragte.map(a => a.name)).size > 1;
  const saetze = Q.saetze(text);
  if (!saetze.flatMap(aufforderungsadressaten).every(a => beauftragte.some(b => b.name === a.name
    && (!mehrere || a.auftrag.length > 0 && b.auftrag === a.auftrag)))) return false;
  const belege = originals.map(s => verfahren(s)).filter(Boolean);
  // Ein Titel im Präsens allein liefert kein Abstimmungs- oder Beschlussergebnis.
  // Der bestehende unabhängige Quellenprüfer beurteilt weiterhin die ganze Aussage.
  return saetze.map(s => verfahren(s, true)).filter(Boolean).every(schritt =>
    belege.some(b => b.art === schritt.art && b.akteur === schritt.akteur));
}

function kritischBelegt(text, quellen = []) {
  if (!Safety.detectCriticalClaim(text).isCritical) return true;
  const wortlaut = normText(text);
  const bestaetiger = quellen.filter(q => [q.title, q.summary, q.titel, q.auszug, q.excerpt]
    .flatMap(wert => Q.saetze(Q.plain(wert)))
    .some(satz => !/[?]|^\s*[„“»"'‚]/u.test(satz) && normText(satz) === wortlaut));
  return Safety.guardKnowledgeObject({ headline: text }, bestaetiger).status !== "quarantine";
}

function sichtbareQuellen(docs = []) {
  return docs.filter(d => [d.title, d.summary || d.excerpt].filter(Boolean).flatMap(s => Q.saetze(Q.plain(s)))
    .every(s => kritischBelegt(s, docs)));
}

function kritischerLageAbsatzBelegt(text, quelle) {
  const original = [quelle.titel, quelle.auszug].map(value => Q.plain(value || "")).join(" ");
  const originalKategorien = Safety.detectCriticalClaim(original).terms;
  return Q.saetze(text).every(satz => {
    const kritisch = Safety.detectCriticalClaim(satz);
    if (!kritisch.isCritical) return true;
    // Ein amtlicher Vollbeleg darf paraphrasiert werden. Die unabhängige
    // Absatzprüfung bleibt für Akteure und Sachverhalt verbindlich.
    const link = Safety.assessLink(quelle.url);
    return kritischBelegt(satz, [quelle]) || (link.https && !link.suspicious
      && link.category === "offiziell" && link.trust === "hoch"
      && kritisch.terms.every(term => originalKategorien.includes(term)));
  });
}

// Bundestagsdrucksachen sind amtliche Werke mit bekanntem Aufbau. Die Karte zeigt höchstens zwei
// Sätze daraus, mit Zuschreibung an den Urheber. Gebunden ist der Text über Nummer und DIP-Felder.
function drucksachensatz(q) {
  const K = require("./drucksachen-karte"), Dip = require("./dip-quellfelder");
  if (!K.drucksache(q.url)) return null;
  let karte;
  try {
    const angaben = Dip.quellenangaben(q);
    karte = angaben && K.lies({ dokument: q, text: Dip.auszugOhneMetadaten(q.summary, angaben) });
  } catch { return null; }
  if (!karte) return null;
  // Zwei Absätze sind Befund und Forderung, Problem und Lösung oder Votum und Gegenstand: je ein Satz.
  const [erster, zweiter] = karte.absaetze.slice(1).map(a => Q.saetze(a));
  const saetze = zweiter ? [erster[0], zweiter[0]] : erster.slice(0, 2);
  return { text: saetze.join(" ") };
}

function original(docs, ko = {}, now = new Date(), { quellUrl = null, passtSachtext = null, undatiert = false } = {}) {
  const zeit = require("./briefing-kandidatenzeit");
  const quellen = undatiert ? zeit.undatierteQuellen(docs || []) : zeit.konfliktfreieQuellen(docs || [], now);
  let titelbeleg = null;
  for (const q of require("./briefing-alter").neuesteZuerst(sichtbareQuellen(quellen), new Date(now))) {
    const url = artikelUrl(q?.url || q?.canonical_url);
    const titel = Q.plain(q?.title);
    if (!url || (quellUrl && url !== quellUrl) || !titel || q.publishedAtConflict || Safety.assessLink(url).suspicious) continue;
    let auszug;
    try {
      auszug = quellenauszug(q, ko);
    } catch { /* Der Originaltitel bleibt bei einem nicht bestätigten Auszug sichtbar. */ }
    if (auszug?.stufe && kritischBelegt(auszug.text, quellen)) {
      return { titel: auszug.titel || titel, text: auszug.text, stufen: [auszug.stufe], belegteStufen: [auszug.stufe],
        verfahrenshinweis: auszug.stufe === "tagesordnung" ? "Tagesordnung"
          : auszug.stufe === "tagesordnung-ungeklaert" ? "Tagesordnung mit Absage- oder Änderungsvermerk" : "Ausschussempfehlung",
        quellname: auszug.quellname, termin: auszug.termin, url };
    }
    const art = Inhalt.drucksachenart(q), istDrucksache = art !== null;
    const amtstext = Inhalt.amtstext(url, auszug?.text), rede = Reden.istRede(q);
    const saetze = (istDrucksache ? Inhalt.drucksachensaetze(amtstext, titel)
      : rede ? Reden.ohneAnrede(originalSaetze(amtstext)) : originalSaetze(amtstext)).map(satz => satz.replace(
      /^(?:(?:[\p{L}-]+:\s*)?\(hib\/[A-Z]+\)\s*|[\p{L}-]+\/[\p{L}-]+\s+)/u, ""));
    const belege = saetze.filter(satz => (auszug.anfang || satz.length <= 240) && kritischBelegt(satz, quellen))
      .map(satz => ({ satz, ...(istDrucksache || rede ? null : verfahren(satz)) }));
    const lesbare = belege.filter(b => !Inhalt.istTextrest(b.satz, istDrucksache));
    // Bei DIP liegen Quellenkopf, Antrag und Ausschussakt oft im selben Auszug.
    // Gegenüberstellung nur vollständiger Sätze, ohne neue Zuschreibung.
    const sachsaetze = lesbare.filter(s => s.art);
    const auswahl = sachsaetze.length && !auszug.anfang ? sachsaetze : lesbare;
    const folge = index => auszug?.anfang ? auswahl : auswahl.slice(index, index + 2);
    const alsText = saetze => saetze.map(b => b.satz).join(" ");
    const passend = passtSachtext ? auswahl.findIndex((_, index) => passtSachtext(titel, alsText(folge(index)))) : -1;
    // „Der Bundesrat hat das Vorhaben gebilligt“ nennt den Gegenstand oft erst im
    // Satz davor. Dann gilt der kürzeste lückenlose Originalabschnitt mit beidem.
    const zusammenhang = () => {
      const folgeImOriginal = saetze.map(satz => lesbare.find(b => b.satz === satz));
      for (const laenge of [2, 3]) for (let i = 0; i + laenge <= folgeImOriginal.length; i++) {
        const abschnitt = folgeImOriginal.slice(i, i + laenge);
        if (abschnitt.every(Boolean) && abschnitt.some(b => b.art) && passtSachtext(titel, alsText(abschnitt))) return abschnitt;
      }
      return null;
    };
    const gewaehlteSaetze = (passtSachtext && passend < 0 && sachsaetze.length && zusammenhang())
      || folge(Math.max(0, passend));
    const amtlich = drucksachensatz(q);
    // Trägt der gelesene Abschnitt einen ungeprüften Vorwurf, bleibt auch der Satz daneben weg.
    const gewaehlt = amtlich && !kritischBelegt(amtlich.text, quellen) ? "" : alsText(gewaehlteSaetze);
    const ausDrucksache = amtlich && kritischBelegt(amtlich.text, quellen)
      && (!passtSachtext || !gewaehlt || passtSachtext(titel, amtlich.text)) ? amtlich : null;
    const text = ausDrucksache?.text || (istDrucksache ? Inhalt.zugeschrieben(gewaehlt, art, amtstext) : gewaehlt);
    const schritte = istDrucksache ? [] : [verfahren(titel), ...gewaehlteSaetze.filter(satz => satz.art)].filter(Boolean);
    const stand = istDrucksache ? Inhalt.drucksachenstand(art) : { stufen: [...new Set(schritte.map(s => s.art))],
      hinweis: [...new Set(schritte.map(verfahrenslabel))].join(" · ") };
    const beleg = { titel, text, stufen: stand.stufen,
      belegteStufen: istDrucksache ? stand.stufen : [...new Set(belege.filter(s => s.art).map(s => s.art))],
      verfahrenshinweis: stand.hinweis, url };
    if (text) return beleg;
    titelbeleg ||= beleg;
  }
  return titelbeleg || { titel: Inhalt.PLATZHALTER, text: "", stufen: [], belegteStufen: [], verfahrenshinweis: "", url: "" };
}

// Der Korpus bleibt für Fach- und Zeitselektion verfügbar. Die Veröffentlichung
// verwendet daraus nur gebundene Originale; ein freies Modellfeld ist kein Beleg.
function vorgang(ko, docs, now, beleg = original(docs, ko, now)) {
  // Eine Quelle ohne Datum behält ihren eigenen Titel. Text, Stand und Frische verlangen weiter ein Datum.
  if (beleg.titel === Inhalt.PLATZHALTER) beleg = { ...beleg, titel: original(docs, ko, now, { undatiert: true }).titel };
  return { ...ko, headline: beleg.titel, display_title: beleg.titel,
    was_ist_passiert: beleg.text, display_summary: beleg.text, stage: beleg.verfahrenshinweis,
    display_category: beleg.text ? "Originalquelle" : "Quellenhinweis",
    warum_wichtig: "", wer_ist_betroffen: "", why_relevant: "", empfehlung: "", recommendation: "",
    handlungsempfehlung: "", risk_of_no_action: "", opportunity_summary: "", action_items: [], action_items_struct: [],
    recommended_communication: "", recommended_communication_struct: {},
    ausschuesse: [], ministerien: [], parteien: [], mentioned_people: [], mentioned_parties: [],
    mentioned_committees: [], mentioned_ministries: [], policy_field: [], tags: [], sachbeleg: beleg };
}

function primaerbeleg(quellen, beleg, url = q => q.url) {
  if (!beleg?.url) return quellen;
  const index = quellen.findIndex(q => url(q) === beleg.url);
  return index < 1 ? quellen : [quellen[index], ...quellen.slice(0, index), ...quellen.slice(index + 1)];
}

function lageKarte(karte, jetzt, absaetze = []) {
  if (karte?.sachbelegVersion === 1) return karte;
  const belege = sichtbareQuellen(karte.sources || []).map(s => ({ ...s, summary: "" }));
  const gefunden = original(belege, {}, jetzt);
  // Ohne eindeutige Quellenzeit bleibt wenigstens der echte Titel der Quelle stehen.
  const b = gefunden.titel === Inhalt.PLATZHALTER ? { ...gefunden, titel: belege.map(q => Q.plain(q.title)).find(Boolean) || gefunden.titel } : gefunden;
  const quellen = new Set(belege.map(q => q.url));
  const geprueft = absaetze.filter(a => a.vorgangIds?.length === 1 && a.vorgangIds[0] === karte.vorgangId
    && a.sources?.length === 1 && quellen.has(a.sources[0].url));
  const text = geprueft.map(a => a.text).join("\n\n");
  return { ...karte, sources: belege, title: b.titel, displayTitle: b.titel, displaySummary: text,
    summary: { wasIstPassiert: text, werIstBetroffen: "", warumWichtig: "" },
    displayCategory: text ? "Geprüfte Lageeinordnung" : "Quellenhinweis",
    standLabel: b.verfahrenshinweis, whyRelevant: "", nextStep: "", empfehlung: "", recommendation: "",
    policyField: "", parteien: [], ausschuesse: [], ministerien: [], mentionedPeople: [],
    mentionedParties: [], mentionedCommittees: [], mentionedMinistries: [] };
}

// hib-Meldungen beginnen mit Ressort und Vorgangsart; Links tragen einen Vorlesetext.
const HIB_KOPF = /^\p{Lu}[\p{L}\u00ad-]*(?:(?:, | und | der | )(?:humanitäre |nukleare )?\p{Lu}[\p{L}\u00ad-]*){0,6}\/(?:(?:Kleine|Große) ?Anfrage|(?:Öffentliche )?Anhörung|Aktuelle Stunde|Antrag|Antwort|Unterrichtung|Gesetzentwurf|Ausschuss|Bericht|Fachgespräch|Petitionen|Verordnung|EU-Vorlage)\s+(?=[\p{Lu}„"])/u;
const LINKHINWEIS = /\s*\((?:Dokument, )?öffnet ein neues Fenster\)/gu;

// Ohne Veröffentlichungstag ist „heute“ oder „am Mittwoch“ keinem Tag zuzuordnen.
const RELATIVER_TAG = /(?<!\p{L})(?:heute|gestern|vorgestern|morgen|übermorgen|(?:diese|nächste|kommende|vergangene|letzte)[rn]? (?:Woche|Monat)|(?:Mon|Diens|Donners|Frei|Sams|Sonn)tag\p{L}*(?!\p{L}|,? (?:den |dem )?\d{1,2}\.)|Mittwoch\p{L}*(?!\p{L}|,? (?:den |dem )?\d{1,2}\.))/iu;

// Eine Karte ohne Text zeigt den Originaltext einer amtlichen Quelle ohne Datum.
// Titel, Text und Link stammen dann aus derselben Quelle; ein Datum, eine Dringlichkeit
// oder ein Verfahrensstand wird daraus nicht abgeleitet. Ein bereits belegter
// Verfahrensstand bleibt mit seiner Quelle stehen.
function mitOriginaltext(item, jetzt) {
  if (!item || item.summary || item.verfahrenshinweis || !Array.isArray(item.sources)) return item;
  const amtlich = sichtbareQuellen(item.sources).filter(q => {
    const link = Safety.assessLink(q.url);
    return !Q.istAbschnittsquelle(q) && (!q.linkType || q.linkType === "direct") && link.https && !link.suspicious
      && link.category === "offiziell" && link.trust === "hoch";
  }).map(q => ({ ...q, summary: Q.plain(q.summary).replace(HIB_KOPF, "").replace(LINKHINWEIS, "") }));
  const beleg = original(amtlich, {}, jetzt, { undatiert: true });
  if (!beleg.text || RELATIVER_TAG.test(`${beleg.titel} ${beleg.text}`)) return item;
  const sources = primaerbeleg(item.sources, beleg, q => artikelUrl(q.url));
  return { ...item, title: beleg.titel, displayTitle: beleg.titel, summary: beleg.text,
    sources, primarySource: sources[0], url: sources[0].url, linkType: sources[0].linkType || item.linkType };
}

const SACHFELDER = ["summary", "displaySummary", "whyRelevant", "whyItMatters", "risk", "chance",
  "personal_relevance_explanation", "recommended_action", "recommendedAction", "recommendation",
  "consequence_if_ignored", "possible_upside", "riskOfNoAction", "riskSummary", "opportunitySummary",
  "riskNote", "opportunityNote", "action"];
const ENTWURFSFELDER = { recommendedCommunication: {}, recommended_communication_struct: {},
  recommended_communication: "", actionItems: [], action_items: [], action_items_struct: [] };

function entferneEntwuerfe(value) {
  return Object.fromEntries([...SACHFELDER.map(key => [key, ""]), ...Object.entries(ENTWURFSFELDER)]
    .filter(([key]) => Object.hasOwn(value, key)));
}

// Ausgewählte Einzelsätze können mitten in einem Zitat beginnen und den Absender verlieren.
// Steht der Anfang desselben Quellentextes bereit, beginnt die Karte dort. Ein abgebrochener
// letzter Satz („… Abg. Dr.“) entfällt. Ein belegter Verfahrensstand bleibt unberührt.
function mitTextanfang(item) {
  // Drucksachenkarten tragen hier bereits ihren gelesenen Originaltext.
  if (!item?.summary || item.originaltext?.length || item.verfahrenshinweis || !Array.isArray(item.sources)) return item;
  const K = require("./quellentext-karte"), url = item.primarySource?.url || item.url;
  const quelle = sichtbareQuellen(item.sources).find(q => q.url === url && Q.plain(q.summary).includes(item.summary));
  const link = quelle && Safety.assessLink(quelle.url);
  // Nur wer auf der eigenen Adresse veröffentlicht, spricht dort selbst; Medien und Suchtreffer nicht.
  const eigene = ["partei_fraktion", "offiziell"].includes(link?.category) || ["party", "parliamentary_group"].includes(
    require("./quellenarchitektur/seeds/publishers").DOMAIN_PUBLISHERS[link?.host]?.type);
  const nutzbar = link?.https && !link.suspicious && eigene && (!quelle.linkType || quelle.linkType === "direct");
  const datiert = quelle?.publishedAt && !quelle.publishedAtConflict;
  const stellungnahme = nutzbar && (datiert || !RELATIVER_TAG.test(Q.plain(quelle.summary))) ? K.lies(quelle, item.summary) : null;
  if (stellungnahme) return { ...item, originaltext: stellungnahme.absaetze, summary: stellungnahme.absaetze.join(" ") };
  let summary = item.summary.replace(HIB_KOPF, "");
  // Rechte an hib-Texten sind ungeklärt: Dort bleibt es bei den ausgewählten Sätzen.
  if (nutzbar && link.category === "offiziell" && link.trust === "hoch" && !/\/presse\/hib\//u.test(quelle.url) && !Q.istAbschnittsquelle(quelle)) {
    const anfang = K.anfang(Inhalt.amtstext(quelle.url, Q.plain(quelle.summary)).replace(HIB_KOPF, "").replace(LINKHINWEIS, ""));
    // Die Begründung der Karte bezieht sich auf die ausgewählten Sätze; sie bleiben immer enthalten.
    const enthalten = Q.saetze(summary.replace(LINKHINWEIS, "")).every(satz => anfang.includes(satz.trim()));
    if (enthalten && anfang.length > summary.length && !K.istDokumentkopf(anfang) && (datiert || !RELATIVER_TAG.test(anfang))
      && !K.maengel({ summary: anfang }).length) summary = anfang;
  }
  summary = K.ohneAbbruch(summary);
  // Ohne lesbaren Text hat auch die Begründung keine Grundlage; die App blendet die Karte dann aus.
  if (!summary) return { ...item, summary, whyItMatters: "" };
  return summary === item.summary ? item : { ...item, summary };
}

function briefingsAusgabe(briefing, jetzt) {
  if (briefing?.engine !== "v3" || briefing.prosaVorschau || briefing.prosaEinordnung) return briefing;
  // Das letzte Briefing vor dem heutigen Morgenlauf bekommt dieselbe Kartenprojektion, ohne Buerogrundlage.
  if (briefing.vortagBriefing) briefing = { ...briefing, vortagBriefing: { ...briefing.vortagBriefing,
    items: Inhalt.ordne((briefing.vortagBriefing.items || []).map(({ buero, ...item }) => mitTextanfang(mitOriginaltext(item, jetzt)))) } };
  const radar = briefing.currentRadarState;
  // Die Rohzuordnungen sind Kandidaten für den Radar, auch wenn ihre URL
  // existiert. Für ältere API-Leser gelten dieselben Belege wie für die App.
  if (radar?.anzeige) {
    const beschrieben = new Set((briefing.lageBriefing?.vorgaenge || [])
      .flatMap(v => v.beschriebeneVerfahrenssignale || []));
    const vorher = radar.anzeige.dynamics || [];
    const dynamics = vorher.filter(item => {
      const beleg = item.beobachtungsBeleg;
      return beleg?.art !== "parlamentarischer-schritt" || !beschrieben.has(`${item.vorgangId}|${beleg.schritt}`);
    });
    const gefiltert = dynamics.length !== vorher.length;
    const anzeige = gefiltert
      ? require("./radarState").bewerteAnzeige({ ...radar.anzeige, dynamics }, jetzt) : radar.anzeige;
    const { mentions, environment, articles, summary, lastUpdated, status } = anzeige;
    briefing = { ...briefing, currentRadarState: { ...radar, mentions, environment, articles, summary, dynamics, anzeige,
      ...(gefiltert ? { lastUpdated, status } : {}) } };
  }
  const lage = briefing.lageBriefing;
  const lageBriefing = lage && { ...lage, vorgaenge: Inhalt.ordne((lage.vorgaenge || []).map(karte => lageKarte(karte, jetzt, lage.paragraphs || [])),
    new Map((lage.paragraphs || []).flatMap(a => (a.vorgangIds || []).map(id => [id, (a.sources || []).map(q => q.url)])))) };
  const buero = require("./buero-auswahl");
  const stand = briefing.currentHelmutState;
  if (briefing.sachbelegVersion === 1) {
    const officeTopics = buero.angebot(briefing, jetzt);
    const alle = (briefing.items || []).map(({ buero, ...item }) => mitTextanfang(mitOriginaltext(item, jetzt)));
    const items = Inhalt.ordne(alle);
    if (items === alle && !lage && !officeTopics.length && !briefing.officeTopics
      && !briefing.items?.some((item, i) => item.buero || item.summary !== items[i].summary)) return briefing;
    // Die Bürogrundlage zeigt die App nur über officeTopics; in den abgeleiteten Listen wäre sie ungenutzter Text.
    const ohneBuero = wert => Array.isArray(wert) ? wert.map(ohneBuero)
      : wert && Object.hasOwn(wert, "buero") ? (({ buero, ...item }) => item)(wert) : wert;
    const abgeleitet = Object.fromEntries(["situationalBriefing", "themeOfDay"].filter(k => briefing[k]).map(k => [k, ohneBuero(briefing[k])]));
    return { ...briefing, ...abgeleitet, items, ...(lage ? { lageBriefing } : {}), officeTopics };
  }

  const belege = new Map((briefing.items || []).flatMap(item => [item.vorgangId, item.id].filter(Boolean)
    .map(id => [id, item.sources || []])));
  const karte = item => {
    if (!item) return item;
    const quellen = sichtbareQuellen(item.sources || belege.get(item.vorgangId || item.vorgang_id || item.id) || []);
    const url = item.sourceUrl || item.primarySource?.url || item.url;
    // Eine Paketquittung belegt den Speicherstand. Alte DTOs ohne
    // Sachbelegprojektion tragen keinen dokumentgebundenen Nutzungsnachweis.
    const anzeigeQuellen = quellen.flatMap(({ summary, excerpt, content, variants, ...quelle }) => {
      const link = artikelUrl(quelle.url || quelle.canonical_url);
      if (!link) return [];
      const name = new URL(link).hostname.replace(/^www\./u, "");
      return [{ ...quelle, url: link, name, sourceName: name }];
    });
    const b = original(primaerbeleg(anzeigeQuellen, { url }), {}, jetzt);
    return { ...item, buero: null, title: b.titel, displayTitle: b.titel, content: "", excerpt: "",
      ...entferneEntwuerfe(item), ...(item.sources ? { sources: anzeigeQuellen } : {}),
      ...(item.primarySource ? { primarySource: anzeigeQuellen.find(q => artikelUrl(q.url) === b.url) || null } : {}),
      summary: "", verfahrenshinweis: "", contextChips: [] };
  };
  const items = Inhalt.ordne((briefing.items || []).map(karte));
  const ausgabe = { ...briefing, items, ...(lage ? { lageBriefing } : {}),
    officeTopics: [],
    personalizedRecommendations: (briefing.personalizedRecommendations || []).map(i => karte(i)),
    situationalBriefing: (briefing.situationalBriefing || []).map(i => karte(i)),
    themeOfDay: karte(briefing.themeOfDay), riskOfDay: null, chanceOfDay: null,
    homeSections: Object.fromEntries(Object.entries(briefing.homeSections || {})
      .map(([key, cards]) => [key, Array.isArray(cards) ? cards.map(i => karte(i)) : []])),
    helmutAssessment: {
      assessment: "", chance: "", engine: "v3",
      generatedAt: typeof briefing.generatedAt === "string" ? briefing.generatedAt : "",
      greeting: "", priorityStatus: "stable", recommendation: "", risk: "",
      source: "deterministic", whyImportant: ""
    },
    executiveSummary: "", personMentions: [] };
  if (stand?.primaryItem) ausgabe.currentHelmutState = { ...stand, ...entferneEntwuerfe(stand),
    status: "empty", headline: "", primaryItem: null, primaryVorgangId: null, tagesAnlass: null, items: [],
    emptyState: { kind: "gap", headline: "Quellentext im Altstand nicht belegt",
      detail: "Die Originalquellen bleiben einsehbar. Für eine Tagespriorität fehlt ein bestätigter Textbeleg." } };
  return ausgabe;
}

module.exports = { verfahren, verfahrenGebunden, verfahrensHauptsatz, kritischBelegt, sichtbareQuellen, kritischerLageAbsatzBelegt, originalSaetze,
  original, vorgang, primaerbeleg, briefingsAusgabe };
