"use strict";

// Prüft einen fertigen Büroentwurf gegen die Auszüge, aus denen er entstanden ist. Ziffern und
// längere wörtliche Zitate müssen dort stehen. Ausgeschriebene Zahlen, Namen und Sachaussagen
// erkennt diese Prüfung nicht; dafür bleiben der Auftrag an die KI und der Mensch zuständig.
const ZAHLWORT = { zwei: "2", drei: "3", vier: "4", fünf: "5", sechs: "6", sieben: "7", acht: "8", neun: "9",
  zehn: "10", elf: "11", zwölf: "12" };
const NUMMERIERT = /^[ \t]*(\d{1,2})[.)][ \t]+/gm;
const REDEANWEISUNG = /[ \t]*[([](?:kurze |lange |kleine )?(?:pause|applaus|beifall|geste|betont|lauter|leiser|lächelt|atmet)[^)\]\n]{0,60}[)\]]/giu;

const normal = wert => String(wert || "").normalize("NFKC").toLocaleLowerCase("de").replace(/[\s\u00ad]+/gu, " ").trim();

function zahlen(text) {
  return (String(text || "").replace(/Bündnis\s*90/giu, "").match(/\d+(?:[.,]\d+)*/gu) || [])
    // „1.000“ ist eine Zahl; „3.1.2027“ und „20.30 Uhr“ bestehen aus mehreren.
    .flatMap(zahl => zahl.replace(/\.(?=\d{3}(?:\D|$))/gu, "").split("."))
    .map(zahl => zahl.replace(/^0+(?=\d)/u, ""));
}

function berlinerTag(wert) {
  const datum = new Date(wert || NaN);
  return Number.isFinite(datum.getTime()) ? new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin",
    day: "numeric", month: "numeric", year: "numeric" }).format(datum) : "";
}

function belegt(text, belege, titel) {
  const grundlage = [titel, ...belege.flatMap(b => [b.title, b.excerpt, b.sourceName, berlinerTag(b.publishedAt)])]
    .filter(Boolean).join("\n");
  const erlaubt = new Set([...zahlen(grundlage), ...(normal(grundlage).match(/\p{L}+/gu) || []).map(w => ZAHLWORT[w]).filter(Boolean)]);
  if (!zahlen(text.replace(NUMMERIERT, "")).every(zahl => erlaubt.has(zahl))) return false;
  // Kurze Anführungen sind Titel oder Begriffe; ab vier Wörtern ist es ein Zitat.
  const wortlaut = normal(grundlage);
  return [...text.matchAll(/[„“"»«]([^„“”"»«]{1,600})[“”"«»]/gu)].map(m => normal(m[1]).replace(/[.,!?…]+$/u, ""))
    .every(zitat => zitat.split(" ").length < 4 || wortlaut.includes(zitat));
}

function kleineAnfrage(text) {
  // Manche Antworten setzen die Nummern in eine Zeile.
  const zeilen = text.replace(/\?[ \t]+(?=\d{1,2}[.)][ \t])/gu, "?\n").replace(/([.:])[ \t]+(?=1[.)][ \t]+\p{Lu}[^\n]*\?)/u, "$1\n");
  const nummern = [...zeilen.matchAll(NUMMERIERT)];
  if (nummern.length < 5 || nummern.length > 8 || !zeilen.slice(0, nummern[0].index).trim()) return "";
  const fragen = nummern.map((m, i) => zeilen.slice(m.index + m[0].length, nummern[i + 1]?.index).trim());
  return nummern.every((m, i) => Number(m[1]) === i + 1) && fragen.every(frage => frage.endsWith("?")) ? zeilen : "";
}

/** Gibt den verwendbaren Text zurück oder "", wenn er nicht ausgegeben werden darf. */
function pruefe({ kanal, text, belege = [], titel = "" }) {
  let entwurf = String(text || "").trim();
  if (kanal === "rede") {
    entwurf = entwurf.replace(REDEANWEISUNG, "").trim();
    // Rund 130 Wörter sind eine Minute; ab 200 ist es keine kurze Rede mehr.
    if (entwurf.split(/\s+/u).length > 200) return "";
  }
  if (kanal === "kleine_anfrage") entwurf = kleineAnfrage(entwurf);
  if (["rede", "kleine_anfrage"].includes(kanal) && /\[[^\]\n]*\]/u.test(entwurf)) return "";
  return entwurf && belegt(entwurf, belege, titel) ? entwurf : "";
}

module.exports = { pruefe };
