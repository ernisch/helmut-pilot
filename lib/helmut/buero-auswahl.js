"use strict";

const P = require("./lage-profilbezug");
const { berlinTagKey } = require("./briefing-frische");
const { artikelUrl } = require("./lage-quellenbeleg");
const Safety = require("./sourceSafety");
const { hash } = require("./quellen-lektuerebeleg");
const VERSION = 2;
// Ohne Tagesthema bietet das Büro so viele belegte Vorgänge zur Vorbereitung an, nicht mehr.
const VORBEREITUNG_MAX = 3;
const DRINGLICH = ["Sofort reagieren", "Beobachten"];
const EIGENER_BEZUG = ["haupt", "stellvertretung", "aufgabe", "fachgebiet", "thema"];
// Beratungsstände aus DIP, nach denen es nichts mehr vorzubereiten gibt. Belegt in den offenen DIP-Daten des Bundestags
// (github.com/bundestag/dip21-daten, Feld AKTUELLER_STAND), ergänzt um gleichbedeutende Schreibweisen. Verglichen wird der
// Anfang ohne Groß- und Kleinschreibung; Zusätze wie „siehe Vorgangsablauf“ zählen mit.
// „Beantwortet“ fehlt absichtlich: An eine Antwort der Regierung knüpft die weitere Arbeit an.
const ABGESCHLOSSEN = ["Abgelehnt", "Ablehnung", "Angenommen", "Zurückgezogen", "Zurückgenommen", "Für erledigt erklärt", "Erledigt",
  "Verabschiedet", "Verkündet", "Für nichtig erklärt", "Für mit dem Grundgesetz unvereinbar erklärt", "Abgeschlossen", "Zusammengeführt mit", "Einbringung abgelehnt", "Nicht ausgefertigt",
  "Keine parlamentarische Behandlung", "Bundesrat hat zugestimmt", "Bundesrat hat Vermittlungsausschuss nicht angerufen"];
// Ein halbes Jahr deckt Sommerpause und übliche Ausschussberatung. Was so lange ohne belegten Schritt liegt, ist kein Arbeitsthema mehr.
const HOECHSTALTER_TAGE = 183;

const normal = wert => String(wert || "").normalize("NFKC").replace(/\u00ad/gu, "").toLocaleLowerCase("de").replace(/\s+/gu, " ").trim();
/**
 * Enthält der Text ein im Profil ausgeschlossenes Thema? Derselbe Abgleich gilt für die Auswahl und für den fertigen Entwurf.
 * Bis drei Zeichen zählt nur das ganze Wort („EU“ steckt in „Deutscher“, „Ehe“ in „ehemalig“), längere Einträge ab Wortanfang („Asylrecht“).
 */
function ausgeschlossen(text, sperren) {
  const inhalt = normal(text);
  return Array.isArray(sperren) && sperren.some(wert => {
    const eintrag = typeof wert === "string" ? normal(wert) : "";
    return Boolean(eintrag) && new RegExp(`(?<![\\p{L}\\p{N}])${eintrag.replace(/[\\^$.*+?()[\]{}|\/]/gu, "\\$&")}${eintrag.length <= 3 ? "(?![\\p{L}\\p{N}])" : ""}`, "u").test(inhalt);
  });
}

const istEnde = wert => ABGESCHLOSSEN.some(ende => normal(wert).startsWith(normal(ende)));
// Tag des Abschlusses, wenn er heute oder gestern liegt: Verkündung oder letzter belegter Schritt des Vorgangs.
function frischesEnde(vorgang, jetzt) {
  const heute = berlinTagKey(jetzt), gestern = new Date(Date.parse(heute) - 86400000).toISOString().slice(0, 10);
  const verkuendet = (vorgang.verkuendungen || []).map(v => v?.verkuendungsdatum).filter(Boolean);
  const tag = (verkuendet.length ? verkuendet : [vorgang.dokumentdatum, ...(vorgang.schritte || []).map(s => s?.datum)])
    .filter(t => /^\d{4}-\d{2}-\d{2}$/.test(t || "") && t <= heute).sort().at(-1);
  return tag >= gestern ? tag : "";
}
function mitTag(wert, tag) {
  const datum = new Intl.DateTimeFormat("de-DE", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(new Date(tag));
  // „Abgelehnt am …“, aber nicht „Zusammengeführt mit... am …“.
  return /^[\p{L} ]+$/u.test(wert) ? `${wert} am ${datum}` : `${wert}, Schritt vom ${datum}`;
}

// Amtliche Vorgänge der gebundenen Quelle. Ohne DIP-Dokument null, ohne belegten Stand „unbekannt“.
function beratungsstand(quelle, jetzt) {
  const vorgaenge = Array.isArray(quelle.dipBeratungsstaende) ? quelle.dipBeratungsstaende : null;
  if (!vorgaenge && !require("./drucksachen-karte").drucksache(quelle.url)) return null;
  const staende = (vorgaenge || []).map(v => {
    const wert = String(v?.stand || "unbekannt").trim(), ende = istEnde(wert), frisch = ende && frischesEnde(v, jetzt);
    return { ende, frisch: Boolean(frisch), text: frisch ? mitTag(wert, frisch) : wert };
  });
  return { text: [...new Set(staende.length ? staende.map(s => s.text) : ["unbekannt"])].join("; "), ids: (vorgaenge || []).map(v => v?.vorgangId).filter(Boolean),
    abgeschlossen: staende.length > 0 && staende.every(s => s.ende), frischBeendet: staende.some(s => s.frisch) };
}

// Jüngster belegter Tag: Veröffentlichung, Überweisung an einen eigenen Ausschuss oder Schritt des amtlichen Vorgangs.
function juengsterTag(item, quelle, jetzt) {
  const heute = berlinTagKey(jetzt), zeit = Date.parse(quelle.publishedAt || "");
  return [Number.isFinite(zeit) ? berlinTagKey(new Date(zeit)) : null, item.buero.ereignistag,
    ...(quelle.dipBeratungsstaende || []).flatMap(v => [v?.dokumentdatum, ...(v?.schritte || []).map(s => s?.datum)])]
    .filter(tag => /^\d{4}-\d{2}-\d{2}$/.test(tag || "") && tag <= heute).sort().at(-1) || null;
}

// Nur ein heutiger Anlass oder ein kommender Termin hält ein altes Dokument im Büro.
function zuAlt(item, tag, jetzt) {
  if (item.buero.rang !== null || item.naechsterTermin) return false;
  if (!tag) return Boolean(item.buero.vorbereitung);
  return Date.parse(berlinTagKey(jetzt)) - Date.parse(tag) > HOECHSTALTER_TAGE * 86400000;
}

function prioritaeten(stand, jetzt) {
  const ergebnis = new Map();
  const heute = berlinTagKey(jetzt);
  if (!stand?.primaryItem?.id || stand.primaryVorgangId !== stand.primaryItem.id || stand.errorState
    || ["empty", "error"].includes(stand.status) || !heute || berlinTagKey(stand.generatedAt) !== heute) return ergebnis;
  for (const [rang, item] of [stand.primaryItem, ...(stand.items || [])].entries()) {
    const anlass = rang === 0 ? stand.tagesAnlass : item.tagesAnlass;
    if (item.id && require("./briefing-bereichsvertrag").istTagesauftrag(anlass)
      && item.sourceIds?.includes(anlass.beleg.documentId) && artikelUrl(item.sourceUrl) === artikelUrl(anlass.beleg.url))
      ergebnis.set(item.id, { rang, anlass });
  }
  return ergebnis;
}

function vorbereitung(beleg) {
  const stufen = beleg.belegteStufen;
  if (stufen.includes("empfehlung")) return "Die Ausschussempfehlung eignet sich zum Vergleich mit dem Gesetzentwurf.";
  if (stufen.some(stufe => ["beschluss", "ablehnung", "abstimmung", "beratung"].includes(stufe)))
    return "Anhand des belegten Verfahrensschritts lassen sich Änderungen und offene Fragen prüfen.";
  if (/\b(?:ist Thema einer Kleinen Anfrage|ist Gegenstand einer Kleinen Anfrage|Kleine Anfrage wurde (?:eingereicht|gestellt))\b/iu.test(beleg.text))
    return "Die Kleine Anfrage bietet einen Anlass, die Fragen und den Antwortstand zu prüfen.";
  if (stufen.includes("antrag")) return "Anhand des Antrags lassen sich die vorgeschlagenen Änderungen prüfen.";
  return "";
}

function sachsaetze(beleg) {
  const { originalSaetze } = require("./briefing-sachbelege");
  const { docsShareEvent } = require("./vorgang-identity");
  return originalSaetze(beleg.text).filter(satz => docsShareEvent({ title: beleg.titel }, { title: satz },
    { satzDerselbenQuelle: true }).gleich);
}

function ausschuesse(item, beleg, profile) {
  const ebene = new Set([profile.parliamentType, profile.politische_ebene]
    .filter(v => typeof v === "string").map(v => v.trim().toLowerCase())
    .filter(v => ["bundestag", "landtag"].includes(v)));
  if (ebene.size !== 1 || (ebene.has("landtag") && !String(profile.state || profile.bundesland || "").trim())) return [];
  const gruppen = [profile.committees || profile.ausschuesse || profile.committee,
    profile.deputyCommittees || profile.stellvertretende_ausschuesse];
  const rollen = gruppen.flat().filter(rolle => typeof rolle === "string" && rolle.trim());
  if (!rollen.length) return [];
  const { briefingMandatsbezug } = require("./briefing-bereichsvertrag");
  const belege = sachsaetze(beleg).flatMap(satz => briefingMandatsbezug(
    { vorgang_id: item.vorgangId, was_ist_passiert: satz }, { summary: satz, title: "" }, profile)?.belege || []);
  return [...new Set(rollen.filter(rolle => belege.some(b =>
    ["haupt", "stellvertretung"].includes(b.art) && b.text.endsWith(": " + rolle))))];
}

// Ruhige Tage: amtlicher, frei nutzbarer Text mit Bezug zu eigenem Ausschuss oder Thema, unabhängig von der Dringlichkeit.
function zurVorbereitung(original, profile, heuteNeu) {
  const link = Safety.assessLink(original.url);
  if (link.category !== "offiziell" || link.trust !== "hoch" || require("./quellenrechte").recht(original.url).nutzung !== "frei"
    || original.belegteStufen.includes("tagesordnung")
    || !require("./briefing-textbeleg").istTextbelegt({ title: original.titel, summary: original.text })) return null;
  const bezug = P.bewerte({ headline: original.titel, was_ist_passiert: original.text }, profile);
  if (!bezug.belege.some(b => EIGENER_BEZUG.includes(b.art))) return null;
  return { version: VERSION, url: original.url, text: original.text, vorbereitung: true, rang: null, gewicht: bezug.gewicht, bezug: bezug.erklaerung.satz,
    grund: `${bezug.erklaerung.satz} ${heuteNeu ? "Zur Vorbereitung geeignet." : "Zur Vorbereitung geeignet, kein neuer Tagesanlass."}` };
}

/**
 * `redaktionellAusgelassen`: Eine bewusste Auslassung wird auch kein Thema zur Vorbereitung.
 * `ueberholt`: Ein späteres Dokument führt denselben amtlichen Vorgang fort. `dokumente`: gespeicherte Quellen des Vorgangs.
 */
function grundlage(item, beleg, profile, prioritaet, originalZumTagesanlass,
  { redaktionellAusgelassen = false, ueberholt = false, dokumente = [], jetzt = new Date() } = {}) {
  if (!item?.vorgangId || !item.knowledgeObjectId || !beleg || !profile || (ueberholt && !prioritaet)) return null;
  const gewaehlt = auswahl(item, beleg, profile, prioritaet, originalZumTagesanlass, redaktionellAusgelassen, jetzt);
  if (!gewaehlt || ausgeschlossen([item.title, item.displayTitle, beleg.titel, gewaehlt.text].join(" "), profile.noGoTopics)) return null;
  // Produktvertrag 24: Grundlage eines Landtagsmandats sind die Unterlagen des eigenen Parlaments.
  if (new URL(gewaehlt.url).hostname === "dserver.bundestag.de" && require("./config").parliamentTypeOf(profile) === "Landtag") return null;
  const dokument = dokumente.find(d => artikelUrl(d?.url || d?.canonical_url) === gewaehlt.url);
  const ereignistag = dokument && require("./briefing-alter").ereignistag([dokument], profile, jetzt);
  return ereignistag ? { ...gewaehlt, ereignistag } : gewaehlt;
}

function auswahl(item, beleg, profile, prioritaet, originalZumTagesanlass, redaktionellAusgelassen, jetzt) {
  const dringlich = DRINGLICH.includes(item.decision);
  const geeignet = b => {
    if (!b?.text || b.text.trim().length < 30 || b.belegteStufen.includes("tagesordnung-ungeklaert")) return false;
    const quelle = item.sources?.find(q => artikelUrl(q?.url) === b.url);
    if (!quelle || (quelle.linkType && quelle.linkType !== "direct")) return false;
    const link = Safety.assessLink(b.url);
    return link.https && !link.suspicious && !link.aggregator && ["hoch", "mittel"].includes(link.trust);
  };
  const amSachverhalt = b => {
    if (!b?.text) return b;
    const { originalSaetze, verfahren } = require("./briefing-sachbelege");
    // Der Stand einer Drucksache ist ihre Dokumentart, nicht eine Behauptung im Text.
    const istDrucksache = Boolean(require("./drucksachen-karte").drucksache(b.url));
    const gesamt = originalSaetze(b.text);
    if (gesamt.length <= 1) return b;
    const saetze = sachsaetze(b);
    if (saetze.length === gesamt.length) return b;
    return { ...b, text: saetze.join(" "), belegteStufen: istDrucksache ? b.belegteStufen : saetze.map(s => verfahren(s)?.art).filter(Boolean) };
  };
  const ganzerBeleg = beleg;
  beleg = amSachverhalt(beleg);
  const mitProfilRevision = (original, felder) => {
    const quelle = item.sources?.find(q => artikelUrl(q?.url) === original.url);
    return quelle?.documentId && Number.isFinite(Date.parse(profile.updatedAt))
      ? { ...felder, profilRevision: profile.updatedAt } : felder;
  };
  if (dringlich && prioritaet) {
    const { anlass, rang } = prioritaet;
    const url = artikelUrl(anlass.beleg.url);
    const original = beleg.url === url ? beleg : amSachverhalt(originalZumTagesanlass?.(url));
    if (original?.url === url && geeignet(original)
      && (!original.belegteStufen.includes("tagesordnung") || anlass.beleg.terminOriginal))
      return mitProfilRevision(original, { version: VERSION, url, text: original.text, ausschuesse: ausschuesse(item, original, profile),
      bezug: anlass.text || anlass.profilbezug.satz, grund: `${anlass.text || anlass.profilbezug.satz} ${anlass.recommendation}`, rang, gewicht: 0 });
  }

  const zweck = vorbereitung(beleg);
  const bezug = dringlich && zweck && geeignet(beleg)
    ? P.bewerte({ headline: beleg.titel, was_ist_passiert: beleg.text }, profile) : null;
  if (!bezug?.passt) {
    // Eine Drucksache hat einen Gegenstand; ihr gebundener Auszug bleibt ganz. Ein Artikel kann mehrere mischen.
    const quelle = require("./drucksachen-karte").drucksache(ganzerBeleg.url) ? ganzerBeleg : beleg;
    const erschienen = Date.parse(item.sources?.find(q => artikelUrl(q?.url) === quelle.url)?.publishedAt || "");
    const heuteNeu = Boolean(prioritaet || item.aktuellerInformationsbeleg
      || (Number.isFinite(erschienen) && berlinTagKey(new Date(erschienen)) === berlinTagKey(jetzt)));
    const ruhig = !redaktionellAusgelassen && geeignet(quelle) ? zurVorbereitung(quelle, profile, heuteNeu) : null;
    return ruhig && mitProfilRevision(quelle, { ...ruhig, ausschuesse: ausschuesse(item, quelle, profile) });
  }
  return mitProfilRevision(beleg, { version: VERSION, url: beleg.url, text: beleg.text, ausschuesse: ausschuesse(item, beleg, profile),
    bezug: bezug.erklaerung.satz, grund: `${bezug.erklaerung.satz} ${zweck}`, rang: null, gewicht: bezug.gewicht });
}

function ansicht(briefing, jetzt) {
  const gruppen = new Map();
  const prior = prioritaeten(briefing.currentHelmutState, jetzt);
  for (const item of briefing.items || []) {
    if (!item?.vorgangId) continue;
    const gruppe = gruppen.get(item.vorgangId) || [];
    gruppe.push(item);
    gruppen.set(item.vorgangId, gruppe);
  }
  return [...gruppen.values()].filter(gruppe => gruppe.length === 1).map(([item]) => item)
    .filter(item => item.buero?.version === VERSION && Array.isArray(item.buero.ausschuesse))
    .filter(item => item.buero.rang === null || (prior.has(item.vorgangId)
      && artikelUrl(prior.get(item.vorgangId).anlass.beleg.url) === item.buero.url))
    .sort((a, b) => Number(Boolean(a.buero.vorbereitung)) - Number(Boolean(b.buero.vorbereitung))
      || (a.buero.rang ?? Infinity) - (b.buero.rang ?? Infinity)
      || b.buero.gewicht - a.buero.gewicht || b.finalScore - a.finalScore)
    .flatMap(item => {
      const { id, vorgangId, knowledgeObjectId, title, displayTitle, decision, finalScore, buero } = item;
      const original = item.sources?.find(q => artikelUrl(q.url) === buero.url);
      if (!original) return [];
      const stand = beratungsstand(original, jetzt), beendet = Boolean(stand?.abgeschlossen);
      // Am Tag des Abschlusses und am Tag danach bleibt ein dringlicher Vorgang Tagesthema, etwa für eine Pressemitteilung.
      if (beendet && !(stand.frischBeendet && DRINGLICH.includes(decision))) return [];
      if (zuAlt(item, juengsterTag(item, original, jetzt), jetzt)) return [];
      // Nach dem Abschluss gilt kein Vorbereitungszweck mehr, nur noch der Bezug und das Ergebnis.
      const vorbereitet = Boolean(buero.vorbereitung) && !beendet, grund = beendet ? buero.bezug || buero.grund : buero.grund;
      const standSatz = !stand || (buero.rang !== null && stand.text === "unbekannt") ? "" : stand.text === "unbekannt" ? " Beratungsstand unbekannt." : ` Beratungsstand laut DIP: ${stand.text}.`;
      const { url, title: originaltitel, name, sourceName, sourceNotice, linkType, publishedAt } = original;
      const quelle = { url, title: originaltitel, name, sourceName, sourceNotice, linkType, publishedAt, excerpt: buero.text,
        ...(original.documentId ? { documentId: original.documentId } : {}) };
      const ausschuesse = buero.ausschuesse;
      const quellenbindung = hash({ version: VERSION, vorgangId, knowledgeObjectId, title, displayTitle, quelle, ausschuesse });
      return [{ id, vorgangId, knowledgeObjectId, title, displayTitle, decision, finalScore,
        ...(vorbereitet ? { bueroVorbereitung: true } : {}), summary: buero.text, bueroBegruendung: grund + standSatz, bueroAusschuesse: ausschuesse,
        ...(stand ? { bueroVerfahrensstand: stand.text, ...(beendet ? { bueroVerfahrenBeendet: true } : {}), bueroVorgaenge: stand.ids } : {}),
        ...(buero.profilRevision ? { bueroProfilRevision: buero.profilRevision } : {}),
        bueroQuellenbindung: quellenbindung, primarySource: quelle, sources: [quelle] }];
    });
}

/** Themen für die App. Vorgänge zur Vorbereitung erscheinen nur, wenn es kein Tagesthema gibt, je Dokument, Titel und amtlichem Vorgang einmal. */
function angebot(briefing, jetzt) {
  const alle = ansicht(briefing, jetzt), tagesthemen = alle.filter(t => !t.bueroVorbereitung);
  const ausgabe = ({ bueroVorgaenge, ...thema }) => thema;
  if (tagesthemen.length) return tagesthemen.map(ausgabe);
  const gleich = (a, b) => a.primarySource.url === b.primarySource.url || (a.displayTitle || a.title) === (b.displayTitle || b.title);
  const gleicherVorgang = (a, b) => (a.bueroVorgaenge || []).some(id => b.bueroVorgaenge?.includes(id));
  // Vom selben amtlichen Vorgang bleibt das neueste Dokument, bei gleichem Tag das besser passende.
  const neueste = alle.filter((t, i) => !alle.some((a, j) => a !== t && gleicherVorgang(a, t)
    && (a.primarySource.publishedAt > t.primarySource.publishedAt || (a.primarySource.publishedAt === t.primarySource.publishedAt && j < i))));
  return neueste.filter((t, i) => neueste.findIndex(a => gleich(a, t)) === i).slice(0, VORBEREITUNG_MAX).map(ausgabe);
}

/** Erlaubt die Bewertung einen Entwurf zu diesem serverseitig gebauten Thema? */
const entwurfErlaubt = thema => DRINGLICH.includes(thema?.decision) || thema?.bueroVorbereitung === true;

module.exports = { VORBEREITUNG_MAX, HOECHSTALTER_TAGE, ABGESCHLOSSEN, ausgeschlossen, prioritaeten, grundlage, ansicht, angebot, entwurfErlaubt };
