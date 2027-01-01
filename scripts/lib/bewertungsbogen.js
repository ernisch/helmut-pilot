"use strict";

// Bewertungsbogen für eine ausgelieferte Morgenausgabe. Jede Frage steht für einen Nutzen im
// Abgeordnetenbüro und wird allein an der Kundenausgabe beantwortet: kein Modell, keine Datenbank,
// kein Blick in den Erzeugungsweg. Die Nummern entsprechen dem internen Bewertungsbogen.
const PLATZHALTER = /^(?:(?:Politischer Vorgang|Vorgang|Ohne Titel)$|Quellenhinweis(?:$| [·–-]))/iu;
const NUR_TITEL = new Set(["Artikelauszug fehlt; nur Quellentitel verfügbar.", "Keine nutzbaren Quellentexte für eine Zusammenfassung."]);
const EINLEITUNG = "(?:Erste (?:Forderung|Frage)|Lösung laut|Worum es|Im (?:Antrag|Gesetzentwurf) heißt|In der \\p{Lu}\\p{Ll}+ heißt|Die Fragesteller schreiben)";
const ABKUERZUNG = "(?:\\p{L}|Mrd|Mio|Tsd|Dr|Prof|Nr|Abs|Art|ca|bzw|vgl|ggf)";
const TEXTRESTE = [
  [new RegExp(`(?<!\\p{L})${ABKUERZUNG}\\.(?:$| ${EINLEITUNG})`, "u"), "bricht an einer Abkürzung oder Gliederung ab"],
  [/^(?:Antrag|Gesetzentwurf|(?:Kleine|Große) Anfrage|Unterrichtung) der (?:Fraktion|Bundesregierung|Abgeordneten) .*(?:Entwurf eines|Drucksache|Wahlperiode)/u, "Dokumentkopf"],
  [/(?<!\p{L})\p{Lu}\p{Ll}{2,}(?:ebenso|sowie|beziehungsweise)(?!\p{L})/u, "falsch verbundenes Wort"],
  [/\p{Ll}{4,}\p{Lu}\p{Ll}{2,}/u, "zusammengeklebte Wörter"],
  [/^Inhaltsverzeichnis|(?:\.\s?){5,}/u, "Inhaltsverzeichnis"],
  [/[:;]\s*(?:[IVX]{1,4}|\d{1,2}|\p{L})[.)]?$/u, "endet an einer Gliederungsnummer"],
  [/\bB\s?u\s?n\s?d\s?e\s?s\s?(?:r\s?a\s?t|t\s?a\s?g)(?<!Bundesrat|Bundestag)\b/u, "zerrissenes Wort"],
  [/\p{L}{2,}- \p{Ll}{3,}(?<!- (?:und|oder|bzw|sowie|bis|als|wie|noch|statt|beziehungsweise))\b/u, "PDF-Trennstrich"],
  [/Drucksache \d+\/\d+ (?:\d{2}\.\d{2}\.\d{2}\b|\d{2}\. ?Wahlperiode)/u, "Dokumentkopf"]
];
const norm = text => String(text || "").toLocaleLowerCase("de").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// Ohne Buchstaben, als Platzhalter oder als wiederholte Überschrift ist ein Text kein Inhalt.
const inhalt = (titel, text) => NUR_TITEL.has(text) || !norm(text) || norm(text) === norm(titel) ? "" : text;

const lagekarten = stand => (stand?.lageBriefing?.vorgaenge || []).map(v => {
  const text = v.displaySummary || v.summary?.wasIstPassiert || "";
  const titel = v.displayTitle || v.title || "";
  return { bereich: "Lage", titel, text: inhalt(titel, text), roh: text, karte: v };
});
const briefingkarten = stand => (stand?.items || []).map(i => {
  const titel = i.displayTitle || i.title || "";
  return { bereich: "Briefing", titel, text: inhalt(titel, i.summary || ""), roh: i.summary || "", karte: i };
});
// Was ein Antrag oder eine Anfrage über Beschlüsse schreibt, ist kein Verfahrensstand.
const fremderStand = k => /^(?:Im (?:Antrag|Gesetzentwurf) heißt es|Die Fragesteller schreiben|Erste Forderung)/u.test(k.text)
  && /Beschluss|Ablehnung|Abstimmung|Beratung/u.test(k.karte.standLabel || k.karte.verfahrenshinweis || "");
const angezeigt = k => Boolean(k.text) && (k.bereich === "Lage" || k.karte.decision !== "Ignorieren" || k.karte.aktuellerInformationsbeleg === true);

const textrest = text => TEXTRESTE.find(([muster]) => muster.test(String(text || "").trim()))?.[1] || null;

function frage3(stand) {
  const maengel = [];
  for (const karten of [lagekarten(stand), briefingkarten(stand)]) {
    const gesehen = new Map();
    let ohneText = null;
    karten.forEach((k, i) => {
      const ort = `${k.bereich} ${i + 1}`;
      if (!k.titel.trim() || PLATZHALTER.test(k.titel.trim())) maengel.push(`${ort}: kein Titel`);
      for (const teil of [k.titel, k.text]) if (textrest(teil)) maengel.push(`${ort}: ${textrest(teil)}`);
      if (k.roh && !k.text && !NUR_TITEL.has(k.roh)) maengel.push(`${ort}: Text ohne Inhalt`);
      if (k.bereich === "Briefing" && NUR_TITEL.has(k.roh)) maengel.push(`${ort}: Platzhalter statt Text`);
      if (k.text && !/[.!?…][“”"'’»)\]]*$/u.test(k.text.trim())) maengel.push(`${ort}: Text endet mitten im Satz`);
      if (fremderStand(k)) maengel.push(`${ort}: Stand aus dem Text des Urhebers`);
      if (!k.text) ohneText ??= ort;
      else if (ohneText) { maengel.push(`${ohneText} ohne Text steht vor ${ort}`); ohneText = null; }
      // Gleiche Überschriften ohne Text sind nur bei gleicher Adresse dieselbe Karte.
      const schluessel = `${norm(k.titel)}|${norm(k.text) || k.karte.sources?.[0]?.url || ""}`;
      if (gesehen.has(schluessel)) maengel.push(`${ort}: gleich wie ${gesehen.get(schluessel)}`);
      gesehen.set(schluessel, ort);
    });
  }
  return maengel;
}

// Ein beantragter oder geplanter Schritt ist überholt, wenn eine andere Karte über dieselbe Sache
// bereits einen Beschluss meldet. Dieselbe Sache: zwei gemeinsame lange Wörter, ohne Gremien.
const OFFEN = /(?<!\p{L})(?:beantragt|fordert|will|soll|plant)(?!\p{L})/u;
const ENTSCHIEDEN = /(?<!\p{L})hat (?:[^.]{0,120} )?(?:beschlossen|zugestimmt|abgelehnt|verabschiedet|gebilligt)(?!\p{L})/u;
const sachwoerter = k => new Set(norm(`${k.titel} ${k.text}`).split(" ").filter(w => w.length >= 12 && !/^(?:bundes(?:tag|rat|regierung)|abgeordnete)/u.test(w)));
function ueberholte(stand) {
  const karten = lagekarten(stand).filter(angezeigt);
  return karten.filter(k => OFFEN.test(k.text) && !ENTSCHIEDEN.test(k.text)).flatMap(k => {
    const spaeter = karten.find(s => s !== k && ENTSCHIEDEN.test(s.text) && [...sachwoerter(k)].filter(w => sachwoerter(s).has(w)).length >= 2);
    return spaeter ? [`„${k.titel}“ ist durch „${spaeter.titel}“ überholt`] : [];
  });
}

// Nennt die Karte einen kommenden Termin? Ohne Jahresangabe gilt im Zweifel ja, ein Geltungsbeginn zählt nie.
const WOCHE_MS = 7 * 86400000;
const MONATE = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];
const DATUM = new RegExp(`(?<!\\d)(\\d{1,2})\\.\\s*(?:(\\d{1,2})\\.|(${MONATE.join("|")}))\\s*(20\\d{2}|\\d{2}(?!\\d))?(?=([^.,;]{0,40}))`, "giu");
const TERMINWORT = /anhörung|frist|beratung|berät|beraten|abstimm|sitzung|lesung|termin|stellungnahme|tagt/iu;
function kommenderTermin(karte, tag) {
  const text = [karte.summary, karte.whyItMatters, ...(karte.sources || []).map(q => q.summary)].join(" ");
  return TERMINWORT.test(text) && [...text.matchAll(DATUM)].some(([, t, nr, name, jahr, danach]) => {
    const monat = nr ? Number(nr) : MONATE.indexOf(name.toLowerCase()) + 1;
    if (!(monat > 0 && monat < 13) || /in Kraft|gilt/u.test(danach)) return false;
    return !jahr || `${jahr.padStart(4, "20")}-${String(monat).padStart(2, "0")}-${t.padStart(2, "0")}` >= tag;
  });
}
// Kein Termin liegt vor dem Lesetag, nichts Älteres als eine Woche ist ohne kommenden Termin dringend,
// kein Punkt ist durch einen anderen überholt.
function frage5(stand, tag) {
  const anlaesse = [stand?.currentHelmutState?.tagesAnlass, ...(stand?.currentHelmutState?.items || []).map(i => i.tagesAnlass)].filter(Boolean);
  const grenze = new Date(Date.parse(tag) - WOCHE_MS).toISOString().slice(0, 10);
  const erschienen = i => { const zeit = new Date(i.primarySource?.publishedAt || ""); return Number.isFinite(zeit.getTime()) && zeit.toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" }); };
  return [...anlaesse.filter(a => a.termin && a.termin < tag).map(a => `Termin ${a.termin} liegt vor dem ${tag}`),
    ...(stand?.items || []).filter(i => i.decision === "Sofort reagieren" && erschienen(i) && erschienen(i) < grenze
      && !/überwiesen/u.test(i.whyItMatters || "") && !kommenderTermin(i, tag)).map(i => `„${i.title}“ ist dringend, obwohl älter als eine Woche`),
    ...ueberholte(stand)];
}

// Der Bezug steht im Text oder als genannte Zuständigkeit an der Karte. `fachwoerter` nennt
// Wörter, die im geprüften Bestand eindeutig zum Ausschuss gehören („Tarif“ zu Arbeit).
function frage6(stand, profil, fachwoerter) {
  const begriffe = [...(profil?.committees || []), ...(profil?.focusTopics || []), profil?.constituency, profil?.state, profil?.region]
    .flat().map(v => norm(typeof v === "string" ? v : v?.name)).filter(Boolean);
  const staemme = begriffe.flatMap(b => b.split(" ")).filter(w => w.length > 4 && !/^ausschu/u.test(w)).map(w => w.slice(0, 7)).concat(fachwoerter.map(norm));
  return lagekarten(stand).filter(angezeigt).slice(0, 3).filter(k => {
    if (k.karte.relevanz?.belege?.length) return false;
    const text = norm([k.titel, k.text].join(" "));
    return !staemme.some(s => text.includes(s));
  }).map(k => `„${k.titel}“ ohne Bezug zu Ausschuss, Schwerpunkt oder Wahlkreis`);
}

function frage7(stand) {
  const s = stand?.currentHelmutState;
  const treffer = [s?.tagesAnlass, ...(s?.items || []).map(i => i.tagesAnlass)].some(a => a?.termin || a?.recommendation)
    || briefingkarten(stand).filter(angezeigt).some(k => k.karte.recommendedAction || k.karte.naechsterTermin);
  // Gegen das Votum der eigenen Fraktion ist nichts eine Chance.
  const falsch = briefingkarten(stand).filter(k => k.karte.priorityType === "chance").map(k => `„${k.titel}“ heißt ohne Beleg Chance`);
  return [...(treffer ? [] : ["kein Punkt nennt Termin, Frist oder nächsten Schritt"]), ...falsch];
}

function frage8(stand) {
  const lage = lagekarten(stand).filter(angezeigt).length, briefing = briefingkarten(stand).filter(angezeigt).length;
  return [lage < 3 || lage > 8 ? `Lage mit ${lage} Punkten` : "", briefing > 5 ? `Briefing mit ${briefing} Punkten` : ""].filter(Boolean);
}

/** Antworten je Frage: leere Liste heißt Ja, sonst stehen die Gründe für Nein darin. */
function bewerte({ stand, profil, tag, fachwoerter = [] }) {
  return { 3: frage3(stand), 5: frage5(stand, tag), 6: frage6(stand, profil, fachwoerter), 7: frage7(stand), 8: frage8(stand) };
}

module.exports = { bewerte, textrest };
