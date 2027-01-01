"use strict";

// Bewertungsbogen für eine ausgelieferte Morgenausgabe. Jede Frage steht für einen Nutzen im
// Abgeordnetenbüro und wird allein an der Kundenausgabe beantwortet: kein Modell, keine Datenbank,
// kein Blick in den Erzeugungsweg. Die Nummern entsprechen dem internen Bewertungsbogen.
const PLATZHALTER = /^(?:Quellenhinweis|Politischer Vorgang|Vorgang|Ohne Titel)$/iu;
const NUR_TITEL = new Set(["Artikelauszug fehlt; nur Quellentitel verfügbar.", "Keine nutzbaren Quellentexte für eine Zusammenfassung."]);
const TEXTRESTE = [
  [/[:;]\s*(?:[IVX]{1,4}|\d{1,2}|\p{L})[.)]?$/u, "endet an einer Gliederungsnummer"],
  [/\bB\s?u\s?n\s?d\s?e\s?s\s?(?:r\s?a\s?t|t\s?a\s?g)(?<!Bundesrat|Bundestag)\b/u, "zerrissenes Wort"],
  [/\p{L}{2,}- \p{Ll}{3,}(?<!- (?:und|oder|bzw|sowie|bis|als|wie|noch|statt|beziehungsweise))\b/u, "PDF-Trennstrich"],
  [/Drucksache \d+\/\d+ (?:\d{2}\.\d{2}\.\d{2}\b|\d{2}\. ?Wahlperiode)/u, "Dokumentkopf"]
];
const norm = text => String(text || "").toLocaleLowerCase("de").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const lagekarten = stand => (stand?.lageBriefing?.vorgaenge || []).map(v => {
  const text = v.displaySummary || v.summary?.wasIstPassiert || "";
  return { bereich: "Lage", titel: v.displayTitle || v.title || "", text: NUR_TITEL.has(text) ? "" : text, karte: v };
});
const briefingkarten = stand => (stand?.items || []).map(i => ({ bereich: "Briefing", titel: i.displayTitle || i.title || "", text: i.summary || "", karte: i }));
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
      if (!k.text) ohneText ??= ort;
      else if (ohneText) { maengel.push(`${ohneText} ohne Text steht vor ${ort}`); ohneText = null; }
      const schluessel = `${norm(k.titel)}|${norm(k.text)}`;
      if (gesehen.has(schluessel)) maengel.push(`${ort}: gleich wie ${gesehen.get(schluessel)}`);
      gesehen.set(schluessel, ort);
    });
  }
  return maengel;
}

// Kein Termin liegt vor dem Lesetag, und nichts Älteres als eine Woche ist ohne kommenden Termin dringend.
const WOCHE_MS = 7 * 86400000;
function kommenderTermin(karte, tag) {
  const text = [karte.summary, karte.whyItMatters, ...(karte.sources || []).map(q => q.summary)].join(" ");
  const monate = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];
  return [...text.matchAll(/(\d{1,2})\.\s*(?:(\d{1,2})\.|(\p{L}+))\s*(20\d{2})/gu)].some(m => {
    const monat = m[2] ? Number(m[2]) : monate.indexOf(String(m[3]).toLowerCase()) + 1;
    return monat > 0 && `${m[4]}-${String(monat).padStart(2, "0")}-${m[1].padStart(2, "0")}` >= tag;
  });
}
function frage5(stand, tag) {
  const anlaesse = [stand?.currentHelmutState?.tagesAnlass, ...(stand?.currentHelmutState?.items || []).map(i => i.tagesAnlass)].filter(Boolean);
  const grenze = Date.parse(tag) - WOCHE_MS;
  return [...anlaesse.filter(a => a.termin && a.termin < tag).map(a => `Termin ${a.termin} liegt vor dem ${tag}`),
    ...(stand?.items || []).filter(i => i.decision === "Sofort reagieren" && Date.parse(i.primarySource?.publishedAt || "") < grenze
      && !/überwiesen/u.test(i.whyItMatters || "") && !kommenderTermin(i, tag)).map(i => `„${i.title}“ ist dringend, obwohl älter als eine Woche`)];
}

// Der Bezug steht im Text oder als genannte Zuständigkeit an der Karte. `fachwoerter` nennt
// Wörter, die im geprüften Bestand eindeutig zum Ausschuss gehören („Tarif“ zu Arbeit).
function frage6(stand, profil, fachwoerter) {
  const begriffe = [...(profil?.committees || []), ...(profil?.focusTopics || []), profil?.constituency, profil?.state, profil?.region]
    .flat().map(v => norm(typeof v === "string" ? v : v?.name)).filter(Boolean);
  const staemme = begriffe.flatMap(b => b.split(" ")).filter(w => w.length > 4).map(w => w.slice(0, 7)).concat(fachwoerter.map(norm));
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
