"use strict";

const Q = require("./quellen-auszug");
const { artikelUrl } = require("./lage-quellenbeleg");
const { assessLink } = require("./sourceSafety");
const { normText } = require("./quellenarchitektur/classification");

const HANDELNDER = /^(?:der |die |das )?(?:deutsche[rn]? )?(ausschuss(?: fuer [a-z ]{2,65}?(?= (?:hat|beriet|beraet|stimmt|stimmte|beschloss|beschliesst|lehnt|lehnte|wird|fordert|forderte|kuendigt|kuendigte)\b))?|bundestag|bundesrat|landtag|abgeordnetenhaus|europaeische[sn]? parlament)\s+(.*)$/u;
const INVERSION = /^(?:am|in|bei|nach|zu beginn)\b.{0,150}?\bhat ((?:der |das )?(?:deutsche[rn]? )?(?:bundestag|bundesrat|landtag|abgeordnetenhaus|europaeische[sn]? parlament)) (.+)$/u;
const ABGESAGT = /\b(?:nicht|kein\w*|wuerde\w*|koennte\w*|angeblich|unbestaetigt|abgesagt|verschoben|abgesetzt)\b/u;
const PLAN = /\b(?:wird|soll(?:en)?|geplant|angekuendigt|vorgesehen)\b|\bkuendigte?\b.*\ban\b/u;
const INSTITUTION = "bundesregierung|landesregierung|bundestag|bundesrat|landtag|abgeordnetenhaus|europaeische kommission|europaeische[sn]? parlament";
const PASSIVE_AUFFORDERUNG = new RegExp(`\\b(${INSTITUTION}) (?:wird|werde|werden|wurde|sei|ist|soll) aufgefordert\\b`, "gu");
const AKTIVE_AUFFORDERUNG = new RegExp(`\\bforderte? (?:den |die |das )?(${INSTITUTION}) auf\\b`, "gu");

function aufforderungsadressaten(satz) {
  const text = normText(satz);
  return [PASSIVE_AUFFORDERUNG, AKTIVE_AUFFORDERUNG].flatMap(muster => [...text.matchAll(muster)].map(m => m[1]));
}

// Die Klassifikation bezieht sich auf einen vollständigen Originalsatz.
// Eine Drucksache oder ein Akteur im Titel allein ist kein Beschluss.
function verfahren(satz, behauptung = false) {
  const text = normText(satz);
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
  if (/^hat\b.*\b(?:beschlossen|verabschiedet|angenommen|gebilligt)\b|^beschloss\b/u.test(aussage)
    || behauptung && /^beschliesst\b/u.test(aussage))
    return { art: "beschluss", akteur: institution };
  if (/^hat\b.*\b(?:abgestimmt|gestimmt)\b|^stimmte\b.*\bab\b/u.test(aussage)
    || behauptung && /^stimmt\b.*\bab\b/u.test(aussage)) return { art: "abstimmung", akteur: institution };
  // Ein Präsens in einer Tagesordnung trägt ohne Vollzugsbeleg keine erfolgte Beratung.
  if (/^hat\b.*\b(?:beraten|debattiert|eroertert)\b|^beriet\b/u.test(aussage)) return { art: "beratung", akteur: institution };
  if (/^(?:beraet|debattiert)\b/u.test(aussage) && /\b(?:am|morgen|heute|erstmals)\b/u.test(aussage))
    return { art: "ankuendigung", akteur: institution };
  if (/^forderte?\b|^hat\b.*\bgefordert\b/u.test(aussage)) return { art: "forderung", akteur: institution };
  return null;
}

const SATZGRENZE = /(?<!\d\.)(?<=[.!?][“”"'’»)]?)\s+(?=[A-ZÄÖÜ])/u;
const labels = { antrag: "Antrag", ankuendigung: "Angekündigter Verfahrensschritt",
  beratung: "Beratung", abstimmung: "Abstimmung", beschluss: "Beschluss", ablehnung: "Ablehnung", forderung: "Forderung" };

function verfahrenslabel({ art, akteur }) {
  if (art === "beschluss" && akteur?.startsWith("ausschuss")) return "Ausschussbeschluss";
  if (art === "beschluss" && akteur === "bundestag") return "Beschluss des Bundestags";
  return labels[art];
}

function originalSaetze(auszug) {
  const text = Q.plain(auszug);
  const antrag = /\bDer Bundestag wolle beschlie(?:ß|ss)en:/iu.exec(text);
  return Q.satzpraefix(antrag ? text.slice(antrag.index) : text, 1800).split(SATZGRENZE)
    .map(s => s.replace(/^Begründung:\s+/u, "")).filter(Boolean);
}

function verfahrenGebunden(text, quelle) {
  const originals = [quelle.titel, ...originalSaetze(quelle.auszug)].filter(Boolean);
  const belegteAdressaten = new Set(originals.flatMap(aufforderungsadressaten));
  if (!aufforderungsadressaten(text).every(akteur => belegteAdressaten.has(akteur))) return false;
  const belege = originals.map(s => verfahren(s)).filter(Boolean);
  // Ein Titel im Präsens allein liefert kein Abstimmungs- oder Beschlussergebnis.
  // Der bestehende unabhängige Quellenprüfer beurteilt weiterhin die ganze Aussage.
  return String(text || "").split(SATZGRENZE).map(s => verfahren(s, true)).filter(Boolean).every(schritt =>
    belege.some(b => b.art === schritt.art && b.akteur === schritt.akteur));
}

function original(docs, ko = {}, now = new Date()) {
  const quellen = require("./briefing-kandidatenzeit").konfliktfreieQuellen(docs || [], now);
  for (const q of quellen) {
    const url = artikelUrl(q?.url || q?.canonical_url);
    const titel = Q.plain(q?.title);
    if (!url || !titel || q.publishedAtConflict || assessLink(url).suspicious) continue;
    let saetze = [];
    try {
      if (Q.hatOriginalinhalt(q)) {
        const auszug = Q.istAbschnittsquelle(q) ? Q.waehleGelesenenArtikelabschnitt(q, ko)?.text : Q.geleseneQuelle(q).summary;
        saetze = originalSaetze(auszug);
      }
    } catch { /* Der Originaltitel bleibt bei einem nicht bestätigten Auszug sichtbar. */ }
    const belege = saetze.filter(satz => satz.length <= 240).map(satz => ({ satz, ...verfahren(satz) }));
    // Bei DIP liegen Quellenkopf, Antrag und Ausschussakt oft im selben Auszug.
    // Gegenüberstellung nur vollständiger Sätze, ohne neue Zuschreibung.
    const sachsaetze = belege.filter(s => s.art);
    const text = (sachsaetze.length ? sachsaetze.slice(0, 2) : belege.slice(0, 2)).map(b => b.satz).join(" ");
    const schritte = [verfahren(titel), ...sachsaetze.slice(0, 2)].filter(Boolean);
    const stufen = [...new Set(schritte.map(s => s.art))];
    return { titel, text, stufen, verfahrenshinweis: [...new Set(schritte.map(verfahrenslabel))].join(" · "), url };
  }
  return { titel: "Quellenhinweis", text: "", stufen: [], verfahrenshinweis: "", url: "" };
}

// Der Korpus bleibt für Fach- und Zeitselektion verfügbar. Die Veröffentlichung
// verwendet daraus nur gebundene Originale; ein freies Modellfeld ist kein Beleg.
function vorgang(ko, docs, now) {
  const beleg = original(docs, ko, now);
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
  const belege = (karte.sources || []).map(s => ({ ...s, summary: "" }));
  const b = original(belege, {}, jetzt);
  const quellen = new Set(belege.map(q => q.url));
  const geprueft = absaetze.filter(a => a.vorgangIds?.length === 1 && a.vorgangIds[0] === karte.vorgangId
    && a.sources?.length === 1 && quellen.has(a.sources[0].url));
  const text = geprueft.map(a => a.text).join("\n\n");
  return { ...karte, title: b.titel, displayTitle: b.titel, displaySummary: text,
    summary: { wasIstPassiert: text, werIstBetroffen: "", warumWichtig: "" },
    displayCategory: text ? "Geprüfte Lageeinordnung" : "Quellenhinweis",
    standLabel: b.verfahrenshinweis, whyRelevant: "", nextStep: "", empfehlung: "", recommendation: "",
    policyField: "", parteien: [], ausschuesse: [], ministerien: [], mentionedPeople: [],
    mentionedParties: [], mentionedCommittees: [], mentionedMinistries: [] };
}

const SACHFELDER = ["summary", "displaySummary", "whyRelevant", "whyItMatters", "risk", "chance",
  "personal_relevance_explanation", "recommended_action", "recommendedAction", "recommendation",
  "consequence_if_ignored", "possible_upside", "riskOfNoAction", "riskSummary", "opportunitySummary",
  "riskNote", "opportunityNote", "action"];

function briefingsAusgabe(briefing, jetzt) {
  if (briefing?.engine !== "v3" || briefing.prosaVorschau || briefing.prosaEinordnung) return briefing;
  const radar = briefing.currentRadarState;
  // Die Rohzuordnungen sind Kandidaten für den Radar, auch wenn ihre URL
  // existiert. Für ältere API-Leser gelten dieselben Belege wie für die App.
  if (radar?.anzeige) {
    const { mentions, environment, dynamics, articles, summary } = radar.anzeige;
    briefing = { ...briefing, currentRadarState: { ...radar, mentions, environment, dynamics, articles, summary } };
  }
  const lage = briefing.lageBriefing;
  const lageBriefing = lage && { ...lage, vorgaenge: (lage.vorgaenge || []).map(karte => lageKarte(karte, jetzt, lage.paragraphs || [])) };
  if (briefing.sachbelegVersion === 1) return lage ? { ...briefing, lageBriefing } : briefing;

  const belege = new Map((briefing.items || []).flatMap(item => [item.vorgangId, item.id].filter(Boolean)
    .map(id => [id, item.sources || []])));
  const karte = (item, anlass = null) => {
    if (!item) return item;
    const quellen = item.sources || belege.get(item.vorgangId || item.vorgang_id || item.id) || [];
    const url = item.sourceUrl || item.primarySource?.url || item.url;
    const b = original(primaerbeleg(quellen, { url }), {}, jetzt);
    return { ...item, title: b.titel, displayTitle: b.titel,
      ...Object.fromEntries(SACHFELDER.filter(k => Object.hasOwn(item, k)).map(k => [k, ""])),
      summary: b.text, verfahrenshinweis: b.verfahrenshinweis, contextChips: [],
      ...(anlass ? { recommendation: anlass.recommendation, whyRelevant: anlass.text } : {}) };
  };
  const stand = briefing.currentHelmutState;
  const kopf = stand?.primaryItem && karte(stand.primaryItem, stand.tagesAnlass);
  const items = (briefing.items || []).map(i => karte(i));
  const ausgabe = { ...briefing, items, ...(lage ? { lageBriefing } : {}),
    personalizedRecommendations: (briefing.personalizedRecommendations || []).map(i => karte(i)),
    situationalBriefing: (briefing.situationalBriefing || []).map(i => karte(i)),
    themeOfDay: karte(briefing.themeOfDay), riskOfDay: null, chanceOfDay: null,
    homeSections: Object.fromEntries(Object.entries(briefing.homeSections || {})
      .map(([key, cards]) => [key, Array.isArray(cards) ? cards.map(i => karte(i)) : []])),
    helmutAssessment: {}, executiveSummary: "", personMentions: [] };
  if (kopf) ausgabe.currentHelmutState = { ...stand, headline: kopf.title, primaryItem: kopf,
    items: (stand.items || []).map(i => karte(i, i.tagesAnlass)), contextChips: [],
    ...Object.fromEntries(SACHFELDER.filter(k => Object.hasOwn(stand, k)).map(k => [k, ""])),
    recommendation: stand.tagesAnlass?.recommendation || "", whyItMatters: stand.tagesAnlass?.text || "" };
  return ausgabe;
}

module.exports = { verfahren, verfahrenGebunden, original, vorgang, primaerbeleg, briefingsAusgabe };
