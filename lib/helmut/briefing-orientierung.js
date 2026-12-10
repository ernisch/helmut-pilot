"use strict";

// Auswahl aus vorhandenem Inhalt, kein Abruf und keine neue Understanding-Analyse.
// Eine Ankündigung belegt einen Prüfauftrag, niemals ihre fortdauernde Offenheit.
const P = require("./lage-profilbezug");
const Q = require("./quellen-auszug");
const { berlinTagKey } = require("./briefing-frische");
const TAGE = 7;
const schritt = /\b(Nachbesserungen|Änderungsantrag|Gesetzentwurf|Anhörung|Beratung|Stellungnahme)\b/iu;
const geschlossen = /\b(?:abgesagt|abgeschlossen|zurückgezogen|verworfen|erledigt|verschoben|nicht\s+(?:mehr\s+)?(?:geplant|vorgesehen)|keine\s+(?:weiteren\s+)?Nachbesserungen)\b|\b(?:Nachbesserungen|Änderungsantrag|Gesetzentwurf|Stellungnahme)\b.{0,80}\b(?:beschlossen|vorgelegt|umgesetzt)\b/iu;
const ankuendigung = /\b(?:angekündigt|kündigt\b.{0,160}\ban|wird\b.{0,160}\b(?:vorlegen|beraten|stattfinden)|findet\b.{0,160}\bstatt)\b/iu;
const plenarform = /^(?:Der )?(?:Deutsche )?Bundestag (?:debattiert|berät|stimmt\b.{1,190}\bab\b)/iu;
const sitzungsdatum = /\b(?:am|für den|für)\s+(?:(?:Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag),?\s+)?(?=20\d{2}-\d{2}-\d{2}|\d{1,2}\.\s*(?:\d{1,2}\.|\p{L}+\s+)\s*20\d{2})/iu;
const plenumMitDatum = /^(?:Der )?(?:Deutsche )?Bundestag (?:debattiert|berät|stimmt)\s+/iu;
function vorwahl(kos, profile) {
  return (kos || []).filter(k => k?.understanding_status === "complete" && k.status !== "pending"
    && !require("./ko-sichtbarkeit").istAusgeschlossen(k)
    && P.bewerte(k, profile).passt && (k.deadline || schritt.test([k.headline, k.was_ist_passiert].join(" "))
      || plenarform.test(k.was_ist_passiert)));
}
function datum(text) {
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(text);
  const de = /\b(\d{1,2})\.(\d{1,2})\.(20\d{2})\b/.exec(text);
  const m = iso ? [iso[1],iso[2],iso[3]] : de ? [de[3],de[2].padStart(2,"0"),de[1].padStart(2,"0")] : null;
  if (!m) {
    const deutsch = /\b\d{1,2}\.\s+[A-Za-zäÄ]+\s+20\d{2}\b/u.exec(text)?.[0];
    return deutsch ? require("./quellen-bundestag-termine").datum(deutsch) : null;
  }
  const day = m.join("-"), ms = Date.parse(day + "T12:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === day ? day : null;
}
function amtlicherPlenartermin(text, d, tag, profile) {
  if (!tag || require("./matching").profileZustaendigkeit(profile).ebene !== "bund") return false;
  const link = require("./sourceSafety").assessLink(d.url || d.canonical_url);
  const taetigkeit = plenumMitDatum.exec(text);
  return link.https && !link.suspicious && link.trust === "hoch" && /^(?:www\.)?bundestag\.de$/u.test(link.host)
    && plenarform.test(text) && taetigkeit && sitzungsdatum.exec(text.slice(taetigkeit[0].length))?.index === 0;
}
function belege(ko, docs, now, profile) {
  if (!P.bewerte(ko, profile).passt || ko.status === "pending"
    || require("./ko-sichtbarkeit").istAusgeschlossen(ko) || ko.understanding_status !== "complete") return null;
  const jetzt = new Date(now), heute = berlinTagKey(jetzt);
  if (!Number.isFinite(jetzt.getTime())) return null;
  // Wiederverwendung des Identitaets-/Zeitvertrags; kein updated_at als Frische.
  const vollquellen = require("./briefing-bereichsvertrag").quellen(
    require("./briefing-kandidatenzeit").konfliktfreieQuellen(docs, jetzt), jetzt).map(Q.geleseneQuelle);
  // Nur bereits bestaetigte Abschnitte sind hier Quelleninhalt. Alle geladenen
  // bestaetigten Teile bleiben fuer Gegenbelege erhalten; keine blosse Praefixwahl.
  const sources = vollquellen.flatMap(d => Q.istAbschnittsquelle(d)
    ? Q.geleseneArtikelabschnitte(d, ko).map(p => ({ ...d, summary: p.text })) : [d]);
  // Auch spätere Gegenbelege verhindern, dass die ältere Ankündigung fortlebt.
  const gegenbelege = sources.filter(d => geschlossen.test([d.title, d.summary].join(" ")));
  const B = require("./briefing-bereichsvertrag");
  const frist = B.fristDaten(ko, sources, jetzt);
  const satzgrenze = { kalenderdatumAmSatzende: Boolean(frist) };
  for (const d of [...sources].reverse()) {
    const alter = jetzt.getTime() - Date.parse(d.published_at);
    if (alter < 0 || alter > TAGE * 864e5 || !d.id || !Q.hatOriginalinhalt(d, satzgrenze)) continue;
    const auszug = Q.plain(d.summary);
    // Ein abgeschnittenes Satzende koennte Absage/Verneinung verlieren.
    if (Q.satzpraefix(auszug, 12000, satzgrenze) !== auszug) continue;
    for (const text of auszug.split(/(?<!\d\.)(?<=[.!?][“”"'’»)]?)\s+(?=[A-ZÄÖÜ])/u)) {
      // Nicht der Titel oder ein anderer Absatz, sondern derselbe Handlungssatz
      // muss den persoenlichen Fachbezug tragen.
      const bezug = B.briefingMandatsbezug(ko, { ...d, title: "", summary: text }, profile);
      if (!bezug) continue;
      const ausSatz = frist && B.fristDaten(ko, [{ ...d, title: "", summary: text }], jetzt);
      if (!gegenbelege.length && ausSatz && ausSatz.tag === frist.tag && ausSatz.ms === frist.ms
        && frist.tag > heute && Date.parse(frist.tag) - Date.parse(heute) <= TAGE * 864e5) {
        const recommendation = B.fristEmpfehlung(text);
        if (!recommendation) continue;
        const schluss = require("./briefing-fristbeleg").fristAnzeige(frist);
        return {
          art: "kommende-frist", documentIds: [d.id], termin: frist.tag,
          text: `${bezug.satz} Die quellenbelegte Frist am ${schluss} lässt Zeit für die Vorbereitung; sie ist nicht heute fällig.`,
          recommendation,
          beleg: { documentId: d.id, text, url: d.url || d.canonical_url, publishedAt: d.published_at }, profilbezug: bezug
        };
      }
      if (/\b(?:\p{L}*frist|einzureichen|einreichen|abgeben)\b/iu.test(text)) continue;
      // Kein gemischter Termin-/Ankündigungsabsatz als automatischer Zeitbeleg.
      if ([...text.matchAll(/\b(?:20\d{2}-\d{2}-\d{2}|\d{1,2}\.\s*(?:\d{1,2}\.\s*|[A-Za-zäÄ]+\s+)20\d{2})\b/gu)].length > 1) continue;
      const zeitbezug = sitzungsdatum.exec(text);
      const tag = zeitbezug ? datum(text.slice(zeitbezug.index + zeitbezug[0].length)) : null;
      // Das Bezugsdatum eines Antrags ist kein Sitzungstermin.
      if (!tag && datum(text)) continue;
      const plenum = amtlicherPlenartermin(text, d, tag, profile);
      if (gegenbelege.some(g => !plenum || Date.parse(g.published_at) >= Date.parse(d.published_at))) continue;
      const ziel = /\bNachbesserungen\b/iu.test(text) ? "Nachbesserungen" : [...text.matchAll(new RegExp(schritt.source, "giu"))].at(-1)?.[1];
      if ((!plenum && (!ziel || !ankuendigung.test(text)))
        || /\b(?:nicht|kein\w*|könnte|würde|vielleicht|möglicherweise|voraussichtlich|abgesetzt)\b/iu.test(text)) continue;
      if (!tag && /\b(?:20\d{2}|\d{1,2}\.\d{1,2}\.|morgen|gestern|nächste\w*|kommende\w*)\b/iu.test(text)) continue;
      if (tag && (tag < heute || Date.parse(tag) - Date.parse(heute) > TAGE * 864e5)) continue;
      // Uhrzeiten ohne eindeutige Zone sind kein automatischer Tagesauftrag.
      if (/\b\d{1,2}(?:[.:]\d{2})?\s*Uhr\b/iu.test(text)) continue;
      const quelleTag = berlinTagKey(new Date(d.published_at));
      const terminiert = Boolean(tag);
      return {
        art: terminiert ? "bevorstehender-schritt" : "angekuendigter-schritt",
        documentIds: [d.id],
        text: `${bezug.satz} ${terminiert
          ? (plenum ? `Der Bundestag nennt den ${tag} als Termin für die Befassung mit dem Vorgang.`
            : `Vorbereitung für den quellenbelegten Verfahrensschritt am ${tag}.`)
          : `Die Ankündigung vom ${quelleTag} gibt Anlass, den weiteren Verfahrensstand zu prüfen. Ein Termin und die inzwischen erfolgte Umsetzung sind im gespeicherten Beleg nicht bestätigt.`}`,
        recommendation: terminiert
          ? `Prüfen Sie die Unterlagen zum angekündigten Verfahrensschritt am ${tag} und halten Sie die für Ihr Mandat offenen Fragen fest.`
          : ziel.toLowerCase() === "nachbesserungen"
            ? "Prüfen Sie, ob die angekündigten Nachbesserungen inzwischen vorliegen, und halten Sie die offenen Punkte für die weitere Beratung fest."
            : "Prüfen Sie den Stand des angekündigten Verfahrensschritts und halten Sie die offenen Punkte für die weitere Beratung fest.",
        beleg: { documentId: d.id, text, url: d.url || d.canonical_url, publishedAt: d.published_at },
        ...(tag ? { termin: tag } : {}),
        profilbezug: bezug
      };
    }
  }
  return null;
}
module.exports = { vorwahl, belege };
