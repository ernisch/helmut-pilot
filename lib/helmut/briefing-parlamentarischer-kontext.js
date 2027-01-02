"use strict";

const { normText } = require("./quellenarchitektur/classification");
const { profileZustaendigkeit } = require("./matching");
const { LAENDER } = require("./quellenarchitektur/seeds/geographies");
const Q = require("./quellen-auszug");
const S = require("./sourceSafety");
const { verfahren, verfahrensHauptsatz, kritischBelegt, sichtbareQuellen } = require("./briefing-sachbelege");

const SAMMELGRENZE = 6;
const FENSTER_MS = 7 * 864e5;
const PARLAMENT = /^(?:der |das |die )?(bundestag|bundesrat|europaeisches? parlament|landtag|abgeordnetenhaus|(?:hamburgische |bremische )?buergerschaft)\b(.*)$/u;
const VORLAGE = /\b(?:[a-z]*gesetzentw(?:urf|uerfe)[a-z]*|[a-z]*gesetz(?:es|e|en)?|antrag|antraege|drucksache|[a-z]*regelung|lesung|staatsvertrag)\b/u;
const AMT = /\b(?:ministerpraesident(?:in|en)?|bundeskanzler(?:in)?|bundespraesident(?:in|en)?|(?:bundestags|landtags)praesident(?:in|en)?)\b/u;

function vorwahl(kos, profile, ausgeschlossen = new Set()) {
  const { istRedeVorgang } = require("./reden-plaetze");
  const mandat = profileZustaendigkeit(profile);
  if (!mandat.ebene) return [];
  return kos.filter(ko => ko?.id && ko.vorgang_id && !ausgeschlossen.has(ko.vorgang_id)
    && ko.understanding_status === "complete" && ko.status !== "pending" && !require("./ko-sichtbarkeit").istAusgeschlossen(ko)
    && [ko.headline, ko.was_ist_passiert].some(value => {
      const inhalt = normText(value);
      return /\b(?:bundestag|bundesrat|europaeisches? parlament|landtag|abgeordnetenhaus|buergerschaft)\b/u.test(inhalt)
        && (VORLAGE.test(inhalt) || AMT.test(inhalt)
          || /\b(?:beschliesst|beschlossen|verabschiedet|abgelehnt|gewaehlt)\b/u.test(inhalt));
    }))
    .sort((a, b) => istRedeVorgang(a) - istRedeVorgang(b) || String(b.updated_at || "").localeCompare(String(a.updated_at || "")) || a.id.localeCompare(b.id))
    .slice(0, SAMMELGRENZE);
}

function schritt(satz, mandat, publikation) {
  const text = normText(verfahrensHauptsatz(satz)).replace(/^(?:nach (?:langer|laengerer|einer) (?:debatte|diskussion|beratung) )(hat|beschliesst|verabschiedet) (der|das|die) (bundestag|bundesrat|europaeisches? parlament|landtag|abgeordnetenhaus|buergerschaft)\b/u,
    "$2 $3 $1");
  const akteur = PARLAMENT.exec(text);
  if (!akteur || /\b(?:nicht|kein\w*|wuerde\w*|koennte\w*|soll(?:te|en)?|will|falls|vielleicht|moeglicherweise|voraussichtlich|unbestaetigt|angeblich|damals|rueckblick|vor jahren)\b/u.test(text)) return null;
  const [, institution, rest] = akteur;
  const organ = institution === "europaeische parlament" ? "europaeisches parlament" : institution;
  let aussage = rest.trim();
  if (mandat.ebene === "land") {
    if (!mandat.land || !/^(?:landtag|abgeordnetenhaus|.*buergerschaft)$/u.test(organ)) return null;
    const land = normText(LAENDER.find(l => l.id === mandat.land)?.name);
    const wortlaut = land && new RegExp(`^(?:(?:von|in|des landes) )?${land} `, "u").exec(aussage);
    const eigenerName = { abgeordnetenhaus: "berlin", "hamburgische buergerschaft": "hamburg", "bremische buergerschaft": "bremen" }[organ];
    if (!wortlaut && eigenerName !== mandat.land) return null;
    if (wortlaut) aussage = aussage.slice(wortlaut[0].length);
  } else if (mandat.ebene !== "bund" || !["bundestag", "bundesrat", "europaeisches parlament"].includes(organ)) return null;

  // Das Parlament muss selbst handeln. Forderungen Dritter und die bloße
  // Nennung des Parlaments im Kontext sind kein Verfahrensbeleg.
  const verb = /^(hat|waehlte|waehlt|beschliesst|beschloss|verabschiedet|verabschiedete|billigt|billigte|lehnt|lehnte|stimmt|stimmte|beraet|beriet|debattiert|debattierte|wird)\b(.*)$/u.exec(aussage);
  if (!verb) return null;
  const [, form, sachverhalt] = verb;
  // Ein neuer Artikel über einen ausdrücklich früher datierten Beschluss
  // macht dessen Verfahrensschritt nicht neu. Jahreszahlen in Vorlagentiteln
  // bleiben zulässig (etwa »Haushaltsgesetz 2025«).
  const historisch = /^(?:bereits )?(?:im jahr )?((?:19|20)\d\d)\b/u.exec(sachverhalt.trim());
  if (historisch && Number(historisch[1]) < new Date(publikation).getUTCFullYear()) return null;
  if (AMT.test(sachverhalt) && (form === "waehlte" || form === "hat" && /\bgewaehlt\b/u.test(sachverhalt))) return { art: "wahl", organ };
  const vollzug = verfahren(`${organ} ${aussage}`)?.art;
  if (!VORLAGE.test(sachverhalt)) return vollzug === "beratung" && VORLAGE.test(normText(satz))
    ? { art: "beratung", organ, stufe: "durchgefuehrt" } : null;
  if (/\b(?:antrag zur (?:tagesordnung|sitzungsunterbrechung|vertagung)|antrag auf (?:unterbrechung|vertagung)|tagesordnungspunkt absetzen)\b/u.test(sachverhalt)) return null;
  if (["beschluss", "ablehnung"].includes(vollzug)) return { art: "entscheidung", organ };
  if (vollzug === "abstimmung") return { art: "abstimmung", organ };
  if (vollzug === "beratung") return { art: "beratung", organ, stufe: "durchgefuehrt" };
  const lesung = /\b(erstmals|erste[nr]?|zweite[nr]?|dritte[nr]?) (?:ueber|lesung|beratung)|\b(erstmals)\b/u.exec(sachverhalt);
  if (lesung && (/^(?:beraet|debattiert)$/u.test(form) || form === "wird" && /\b(?:beraten|debattieren)\b/u.test(sachverhalt))) {
    const stufe = lesung[1]?.startsWith("zweit") ? "zweit" : lesung[1]?.startsWith("dritt") ? "dritt" : "erst";
    return { art: "beratung", organ, stufe };
  }
  return null;
}

function belegterFolgeschritt(satz, mandat, offiziell) {
  if (!offiziell || mandat.ebene !== "bund") return null;
  const text = normText(verfahrensHauptsatz(satz));
  // Ein einziges amtliches Original muss Wahl, Amtsbezug, Regierung und
  // Befassung in derselben Aussage verbinden. Der Ort im Titel genügt nicht.
  const bruecke = /^(?:(?:\w+ )?tage )?nach der wahl\b(.+?)\bhat der bundestag\b(.+)$/u.exec(text);
  if (!bruecke || !AMT.test(bruecke[1]) || /\b(?:nicht|kein\w*|moeglicherweise|soll|koennte|wuerde|damals)\b/u.test(text)) return null;
  if (!/\b(?:ueber|zu)\b.{0,135}\b(?:bildung|folgen|konsequenzen)\b.{0,110}\blandesregierung\b.{0,90}\b(?:debattiert|beraten)\b/u.test(bruecke[2])) return null;
  const land = /\bministerpraesident(?:in|en)? (?:von|des landes) (.+?)\s*$/u.exec(bruecke[1])?.[1];
  const person = /\bnach der Wahl von (.{2,80}?) zu[rm] Ministerpräsident(?:in|en)?\b/iu.exec(satz)?.[1];
  return person && LAENDER.some(l => normText(l.name) === land) ? { art: "beratung", organ: "bundestag", stufe: "durchgefuehrt",
    kontextTitel: `Bundestagsberatung nach der Wahl von ${person}` } : null;
}

function belege(ko, docs, profile, now) {
  const mandat = profileZustaendigkeit(profile);
  if (!mandat.ebene || !ko?.vorgang_id || ko.understanding_status !== "complete" || ko.status === "pending"
    || require("./ko-sichtbarkeit").istAusgeschlossen(ko) || S.guardKnowledgeObject(ko, docs).status === "quarantine") return [];
  const B = require("./briefing-bereichsvertrag");
  const zeit = new Date(now);
  const validiert = sichtbareQuellen(require("./briefing-kandidatenzeit").konfliktfreieQuellen(docs, zeit));
  const belege = B.quellen(validiert, zeit).flatMap(d => {
    const links = [d.url, d.canonical_url].filter(Boolean).map(S.assessLink);
    if (!d.id || d.link_type !== "direct" || d.publishedAtConflict
      || S.assessDocument(d).trust !== "hoch"
      || !links.length || links.some(link => !link.https || link.suspicious || link.aggregator
        || link.trust !== "hoch" || !["offiziell", "medien"].includes(link.category))) return [];
    const datum = Q.publikationszeit(d);
    try {
      if (!Q.hatOriginalinhalt(d)) return [];
      const aussagen = Q.istAbschnittsquelle(d) ? Q.geleseneArtikelabschnitte(d, ko).map(p => p.text) : [Q.geleseneQuelle(d).summary];
      return aussagen.flatMap(a => Q.saetze(Q.satzpraefix(Q.plain(a))))
        .flatMap(aussage => {
          const satz = aussage.replace(/^[\p{L}-]+\/[\p{L}-]+\s+/u, "");
          if (!kritischBelegt(satz, validiert)) return [];
          const verfahren = belegterFolgeschritt(satz, mandat, links.every(link => link.category === "offiziell"))
            || schritt(satz, mandat, datum);
          return verfahren ? [{ ...verfahren, satz, dokument: d, datum }] : [];
        });
    } catch { return []; }
  });
  // Wiederholte Berichterstattung über dieselbe Verfahrensstufe eines
  // Vorgangs bekommt keinen neueren Signalzeitpunkt.
  const stufen = new Map();
  for (const beleg of belege) {
    const id = [beleg.organ, beleg.art, beleg.stufe].join("|");
    if (!stufen.has(id)) stufen.set(id, beleg);
  }
  return [...stufen.values()].filter(b => zeit.getTime() - Date.parse(b.datum) <= FENSTER_MS);
}

function selbeEntwicklung(a, b) {
  if (a.stufe !== b.stufe || a.organ !== b.organ) return false;
  // Ein Bericht über dieselbe vollzogene Abstimmung kann das Ergebnis
  // enthalten. Nur beim belegten selben Ereignis als eine Entwicklung zählen.
  const abstimmungMitErgebnis = Date.parse(a.datum) === Date.parse(b.datum)
    && [a.art, b.art].includes("abstimmung") && [a.art, b.art].includes("entscheidung");
  if (a.art !== b.art && !abstimmungMitErgebnis) return false;
  const { docsShareEvent } = require("./vorgang-identity");
  if (docsShareEvent(a.dokument, b.dokument).gleich) return true;
  // Bei gleichzeitigen Meldungen zur selben Stufe zählt für den Vergleich der
  // konkrete Belegsatz. Ein genanntes späteres Inkrafttreten datiert den
  // Beschluss selbst nicht um. Amtliche Referenzen und Titel bleiben erhalten.
  if (Date.parse(a.datum) !== Date.parse(b.datum)) return false;
  return docsShareEvent({ ...a.dokument, summary: a.satz }, { ...b.dokument, summary: b.satz }).gleich;
}

function label(beleg) {
  if (beleg.stufe === "durchgefuehrt") return "Parlamentarische Beratung";
  return { wahl: "Parlamentarische Wahl", entscheidung: "Parlamentarische Entscheidung",
    abstimmung: "Parlamentarische Abstimmung",
    beratung: "Angekündigte parlamentarische Beratung" }[beleg.art];
}

function signalSchritt({ organ, art, stufe }) {
  return [organ, art, stufe || ""].join("|");
}

function beschreibt(beleg, text, profile) {
  if (typeof text !== "string") return false;
  if (normText(text) === normText(beleg.satz)) return true;
  const mandat = profileZustaendigkeit(profile);
  return Q.saetze(text).some(satz => {
    const verfahren = schritt(satz, mandat, beleg.datum);
    return verfahren && signalSchritt(verfahren) === signalSchritt(beleg);
  });
}

module.exports = { vorwahl, belege, selbeEntwicklung, label, signalSchritt, beschreibt };
