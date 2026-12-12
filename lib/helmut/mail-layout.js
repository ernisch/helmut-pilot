"use strict";

// Helmut — gemeinsames Layout fuer Systemmails (HTML + reiner Text).
// =============================================================================================
// ZWECK, IN EINEM SATZ: Es gibt GENAU EINE Stelle, die aus einer Inhaltsbeschreibung eine
// fertige Helmut-Mail baut — HTML und Textfassung entstehen aus DEMSELBEN Datensatz und
// koennen deshalb inhaltlich nicht auseinanderlaufen.
//
// WAS HIER NICHT PASSIERT: Es wird nichts versendet, nichts konfiguriert, nichts
// protokolliert. Die Transportauswahl steckt vollstaendig in mail-transport.js, die
// Wortlaute in invite-mail.js. Dieses Modul ist reine Formatierung.
//
// GESTALTUNGSENTSCHEIDUNGEN (begruendet, nicht beliebig):
//   1. TABELLENLAYOUT + DIREKTE STILE. Outlook (Word-Renderer) kann weder Flexbox noch Grid
//      und ignoriert `<style>`-Bloecke teilweise vollstaendig. Jede layoutrelevante Regel
//      steht deshalb als `style=""` direkt am Element; der `<style>`-Block traegt nur
//      Verbesserungen, ohne die die Mail trotzdem richtig aussieht (Mobil-Abstaende).
//   2. SYSTEMSCHRIFTEN. Keine extern geladene Schrift — das waere ein Ladevorgang zu einem
//      fremden Server und damit ein Rueckkanal, der verraet, wann eine Mail geoeffnet wurde.
//   3. Das statische Helmut-Zeichen kommt ohne Abruf aus. Der Schriftzug ist echter
//      Text und bleibt sichtbar, wenn ein Mailprogramm das Zeichen entfernt.
//   4. MARINEBLAU, WARMWEISS UND HELLBLAU, schmale Spalte (max. 600 px). 600 px ist die Breite, ab der
//      Outlook-Leseansichten zuverlaessig nicht mehr umbrechen.
//   5. FARBEN AUS DER HELMUT-VERWALTUNG (verwaltung/einfach/styles.css) — als
//      deckende Hex-Werte, weil `rgba()` und CSS-Variablen in Mailprogrammen unzuverlaessig
//      sind. Jede Text-/Hintergrundkombination erfüllt WCAG AAA.
//
// SICHERHEIT:
//   - JEDER dynamische Wert (Name, Link, Absender) geht durch `escapeHtml`. Es gibt in
//     diesem Modul KEINEN Pfad, auf dem ein Wert unmaskiert in die HTML-Ausgabe gelangt.
//     Der Escaper ist bewusst der EINE bereits vorhandene im Repo (template.js) — eine
//     zweite, eigene Kopie wuerde frueher oder spaeter davon abweichen.
//   - Ziel-Links werden zusaetzlich geprueft: nur `http:`/`https:`. Ist der Link nicht
//     sicher, entfaellt Schaltflaeche UND Verlinkung; die Adresse erscheint dann nur noch
//     als maskierter Text (fail closed). Das ist relevant, weil die Basis-URL im lokalen
//     Betrieb aus der `Host`-Kopfzeile stammt.

const { escapeHtml } = require("./template");

// --- Markenwerte ---------------------------------------------------------------------------
// Markenwerte aus verwaltung/einfach/styles.css und design/v2_tokens.css.
// Die Vorlagen-Suite prüft den Textkontrast auf dem jeweiligen Hintergrund.
const FARBE = Object.freeze({
  seite: "#070b16",
  karte: "#f5f1e8",
  linie: "#c9c4bb",
  text: "#0a0f1c",
  gedaempft: "#445064",
  gedaempftAufSeite: "#9ca8bc",
  akzent: "#7fa8e0",
  aufAkzent: "#0a0f1c",
  link: "#254b78"
});

// Markenschriften, sofern lokal vorhanden; sonst bewusst passende Systemschriften.
// Kein Font-Download, kein Rueckkanal beim Oeffnen. Outlook bekommt explizite Ersatzschriften.
const SCHRIFT = "'Hanken Grotesk', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif";
const TITELSCHRIFT = "'Spectral', Georgia, 'Times New Roman', serif";

const MAX_BREITE = 600;

// Zeichen aus assets/helmut_logo.svg. Nur seine Form und Farben gehören in die Mail.
const MARKENZEICHEN = [
  `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 1000 1000"`,
  ` aria-hidden="true" focusable="false" style="vertical-align:middle;margin-right:10px;">`,
  `<rect width="1000" height="1000" rx="280" fill="#0A0F1C"/>`,
  `<path fill="#EDEFF4" d="`,
  `M251.43 735.71L251.43 724.29L309.29 695.71L309.29 304.29L251.43 275.71`,
  `L251.43 264.29L440.71 264.29L440.71 275.71L384.29 304.29L384.29 472.86`,
  `L616.43 472.86L616.43 304.29L559.29 275.71L559.29 264.29L748.57 264.29`,
  `L748.57 275.71L690.71 304.29L690.71 695.71L748.57 724.29L748.57 735.71`,
  `L559.29 735.71L559.29 724.29L616.43 695.71L616.43 512.14L384.29 512.14`,
  `L384.29 695.71L440.71 724.29L440.71 735.71L251.43 735.71Z`,
  `"/></svg>`
].join("");

// --- Linkpruefung --------------------------------------------------------------------------

// Liefert die URL zurueck, wenn sie gefahrlos in ein `href` darf, sonst null.
// Bewusst eng: nur http/https, keine Steuerzeichen, kein Leerraum. `javascript:`, `data:`
// und `vbscript:` scheitern damit an der Protokollpruefung, nicht an einer Musterliste.
function sichereZielUrl(roh) {
  const wert = String(roh == null ? "" : roh).trim();
  if (wert === "") return null;
  // Steuerzeichen (inkl. CR/LF/TAB) und Leerraum koennen Parser in Mailprogrammen
  // auseinanderlaufen lassen — `java\nscript:` ist der klassische Fall.
  if (/[\s\u0000-\u001F\u007F]/.test(wert)) return null;
  // Der Anfang der Zeichenkette muss BUCHSTAEBLICH `http://` oder `https://` sein — nicht
  // nur "was der URL-Parser daraus macht". Damit kann keine Form entstehen, die der Parser
  // anders liest als das Mailprogramm, das spaeter dieselbe Zeichenkette bekommt.
  if (!/^https?:\/\//i.test(wert)) return null;
  let url;
  try {
    url = new URL(wert);
  } catch (_) {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  // Zurueck kommt der GEPRUEFTE Wert selbst, nicht `url.href`: eine Normalisierung koennte
  // den Link umschreiben, und verlinkt werden soll genau das, was geprueft wurde. Alle
  // Verwendungsstellen benutzen deshalb diesen Rueckgabewert und nie den Rohwert.
  return wert;
}

// --- Bausteine -----------------------------------------------------------------------------

function absatzHtml(inhalt, { gedaempft = false, oben = 0 } = {}) {
  const farbe = gedaempft ? FARBE.gedaempft : FARBE.text;
  const groesse = gedaempft ? "14px" : "16px";
  const hoehe = gedaempft ? "22px" : "26px";
  return `<p style="margin:${oben}px 0 0 0;padding:0;font-family:${SCHRIFT};font-size:${groesse};`
    + `line-height:${hoehe};color:${farbe};">${inhalt}</p>`;
}

// Schaltflaeche nach dem in Mailprogrammen belastbaren Muster: die Hintergrundfarbe sitzt
// auf der Tabellenzelle (Outlook ignoriert `background` auf `<a>`), die Beschriftung im
// `<a>` mit `display:inline-block` und eigenem Innenabstand.
function schaltflaecheHtml(label, url) {
  const beschriftung = escapeHtml(label);
  const ziel = escapeHtml(url);
  return [
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 0 0;">`,
    `<tr><td align="center" bgcolor="${FARBE.akzent}" style="background-color:${FARBE.akzent};border-radius:10px;">`,
    `<a href="${ziel}" class="h-knopf" style="display:inline-block;padding:14px 30px;font-family:${SCHRIFT};`,
    `font-size:16px;font-weight:600;line-height:20px;color:${FARBE.aufAkzent};text-decoration:none;`,
    `border-radius:10px;">${beschriftung}</a>`,
    `</td></tr></table>`
  ].join("");
}

// Sichtbarer Rueckfallweg unter der Schaltflaeche: die vollstaendige Adresse im Klartext.
// `word-break` verhindert, dass ein langer Token die 600-px-Spalte sprengt.
function rueckfallHtml(url, verlinkbar) {
  const sichtbar = escapeHtml(url);
  const adresse = verlinkbar
    ? `<a href="${sichtbar}" style="color:${FARBE.link};text-decoration:underline;word-wrap:break-word;word-break:break-all;">${sichtbar}</a>`
    : `<span style="color:${FARBE.gedaempft};word-wrap:break-word;word-break:break-all;">${sichtbar}</span>`;
  return [
    absatzHtml("Falls die Schaltfläche nicht funktioniert, kopieren Sie diese Adresse in Ihren Browser:",
      { gedaempft: true, oben: 24 }),
    `<p style="margin:6px 0 0 0;padding:0;font-family:${SCHRIFT};font-size:14px;line-height:22px;`,
    `color:${FARBE.link};word-wrap:break-word;word-break:break-all;">${adresse}</p>`
  ].join("");
}

// --- Zusammenbau ---------------------------------------------------------------------------

/**
 * Baut HTML- und Textfassung EINER Helmut-Systemmail aus derselben Beschreibung.
 *
 * @param {object} spec
 * @param {string} spec.titel            Betreff (nur fuer <title>, erscheint nicht im Rumpf)
 * @param {string} spec.ueberschrift     sichtbare Hauptueberschrift (optional)
 * @param {string} spec.anrede           z. B. "Hallo Eva," oder "Hallo,"
 * @param {string[]} spec.absaetze       Fliesstext, ein Eintrag je Absatz
 * @param {string} spec.aktionLabel      Beschriftung der Schaltflaeche
 * @param {string} spec.aktionUrl        Ziel der Schaltflaeche (vollstaendige URL)
 * @param {string[]} spec.hinweise       gedaempfte Hinweisabsaetze unter der Trennlinie
 * @param {string[]} spec.gruss          Grussformel, ein Eintrag je Zeile
 * @param {string} spec.absender         Absenderangabe fuer die Fusszeile
 * @param {string} spec.impressumUrl     Impressum-Link fuer die Fusszeile
 * @returns {{html: string, text: string}}
 */
function baueLayout(spec = {}) {
  const titel = String(spec.titel || "");
  const ueberschrift = String(spec.ueberschrift || "");
  const anrede = String(spec.anrede || "");
  const absaetze = Array.isArray(spec.absaetze) ? spec.absaetze.map((a) => String(a)) : [];
  const hinweise = Array.isArray(spec.hinweise) ? spec.hinweise.map((h) => String(h)) : [];
  const gruss = Array.isArray(spec.gruss) ? spec.gruss.map((g) => String(g)) : [];
  const aktionLabel = String(spec.aktionLabel || "");
  const aktionUrlRoh = String(spec.aktionUrl || "");
  const absender = String(spec.absender || "");
  const impressumUrl = String(spec.impressumUrl || "");

  const zielUrl = sichereZielUrl(aktionUrlRoh);
  const verlinkbar = zielUrl !== null;
  // Ist das Ziel sicher, wird UEBERALL derselbe geprueufte Wert benutzt — Schaltflaeche,
  // Rueckfall-Ziel, Rueckfall-Text und Textfassung. Sonst stuende im Rueckfall-`href` ein
  // anderer String als der, der die Pruefung durchlaufen hat (der Rohwert ist nicht getrimmt);
  // ein Schema-Bypass waere das nicht, aber „geprueft" und „verlinkt" muessen dasselbe sein.
  // Ist das Ziel NICHT sicher, wird der uebergebene Rohwert gezeigt — aber nirgends verlinkt.
  const anzeigeUrl = verlinkbar ? zielUrl : aktionUrlRoh;

  // --- HTML ---------------------------------------------------------------------------------
  const kopf = [
    `<tr><td style="padding:0 0 18px 0;border-bottom:1px solid ${FARBE.linie};">`,
    MARKENZEICHEN,
    `<span style="font-family:${TITELSCHRIFT};font-size:28px;font-weight:400;letter-spacing:-.4px;`,
    `line-height:36px;vertical-align:middle;color:${FARBE.text};">Helmut</span>`,
    `</td></tr>`
  ].join("");

  const koerper = [
    ueberschrift
      ? `<h1 style="margin:30px 0 0 0;padding:0;font-family:${TITELSCHRIFT};font-size:34px;line-height:42px;font-weight:400;letter-spacing:-.6px;color:${FARBE.text};">${escapeHtml(ueberschrift)}</h1>`
      : "",
    absatzHtml(escapeHtml(anrede), { oben: 24 }),
    ...absaetze.map((a) => absatzHtml(escapeHtml(a), { oben: 16 })),
    // Ohne verlinkbares Ziel gibt es keine Schaltflaeche — die Beschriftung muss trotzdem
    // erscheinen, sonst traegt die Textfassung eine Information, die dem HTML fehlt.
    verlinkbar
      ? schaltflaecheHtml(aktionLabel, zielUrl)
      : absatzHtml(`<strong>${escapeHtml(aktionLabel)}:</strong>`, { oben: 28 }),
    rueckfallHtml(anzeigeUrl, verlinkbar)
  ].join("");

  const hinweisBlock = hinweise.length
    ? [
      // Leerzeile mit unterer Haarlinie: gleicher Abstand ober- und unterhalb der Trennung.
      `<tr><td style="padding:26px 0 0 0;border-bottom:1px solid ${FARBE.linie};font-size:0;line-height:0;">&nbsp;</td></tr>`,
      `<tr><td style="padding:20px 0 0 0;">`,
      hinweise.map((h, i) => absatzHtml(escapeHtml(h), { gedaempft: true, oben: i === 0 ? 0 : 12 })).join(""),
      `</td></tr>`
    ].join("")
    : "";

  const grussBlock = gruss.length
    ? `<tr><td style="padding:28px 0 0 0;">`
      + gruss.map((g, i) => absatzHtml(escapeHtml(g), { oben: i === 0 ? 0 : 4 })).join("")
      + `</td></tr>`
    : "";

  // Der Impressum-Link ist heute eine Code-Konstante und kein Fremdwert — er laeuft trotzdem
  // durch DIESELBE Pruefung wie das Aktionsziel. Wird er eines Tages konfigurierbar, ist der
  // Schutz schon da, statt als Fussangel offen zu stehen. Ist er nicht sicher, steht das
  // Impressum als reiner Text da (fail closed, aber die Angabe geht nicht verloren).
  const impressumZiel = sichereZielUrl(impressumUrl);
  const fussBlock = [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:${MAX_BREITE}px;">`,
    `<tr><td style="padding:20px 8px 0 8px;font-family:${SCHRIFT};font-size:12px;line-height:20px;color:${FARBE.gedaempftAufSeite};">`,
    `Absender: ${escapeHtml(absender)}`,
    impressumUrl
      ? (impressumZiel
        ? ` &middot; <a href="${escapeHtml(impressumZiel)}" style="color:${FARBE.gedaempftAufSeite};text-decoration:underline;">Impressum</a>`
        : ` &middot; Impressum: ${escapeHtml(impressumUrl)}`)
      : "",
    `</td></tr></table>`
  ].join("");

  const html = [
    `<!doctype html>`,
    `<html lang="de">`,
    `<head>`,
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width,initial-scale=1">`,
    `<meta name="color-scheme" content="light">`,
    `<meta name="supported-color-schemes" content="light">`,
    `<title>${escapeHtml(titel)}</title>`,
    // Nur Verbesserungen: faellt der Block weg (manche Programme entfernen ihn), bleibt das
    // Layout durch die direkten Stile trotzdem korrekt.
    `<style>`,
    `@media only screen and (max-width:620px){`,
    `.h-huelle{padding:16px 10px !important;}`,
    `.h-karte{padding:24px 20px !important;}`,
    `.h-knopf{display:block !important;text-align:center !important;}`,
    `}`,
    `</style>`,
    `</head>`,
    `<body style="margin:0;padding:0;width:100%;background-color:${FARBE.seite};">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background-color:${FARBE.seite};">`,
    `<tr><td class="h-huelle" align="center" style="padding:32px 16px;">`,
    `<table role="presentation" width="${MAX_BREITE}" cellpadding="0" cellspacing="0" border="0" bgcolor="${FARBE.karte}" style="width:100%;max-width:${MAX_BREITE}px;background-color:${FARBE.karte};border:1px solid ${FARBE.linie};border-radius:14px;">`,
    `<tr><td class="h-karte" style="padding:36px 40px;">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">`,
    kopf,
    `<tr><td style="padding:0;">${koerper}</td></tr>`,
    hinweisBlock,
    grussBlock,
    `</table>`,
    `</td></tr></table>`,
    fussBlock,
    `</td></tr></table>`,
    `</body>`,
    `</html>`
  ].join("");

  // --- Reiner Text --------------------------------------------------------------------------
  // Semantisch DERSELBE Inhalt, aus DERSELBEN Beschreibung. Keine HTML-Reste, keine
  // Maskierung (Text ist Text) — und der vollstaendige Link steht auch hier.
  const textZeilen = [anrede, ""];
  if (ueberschrift) textZeilen.push(ueberschrift, "");
  for (const a of absaetze) textZeilen.push(a, "");
  textZeilen.push(`${aktionLabel}:`, anzeigeUrl, "");
  for (const h of hinweise) textZeilen.push(h, "");
  for (const g of gruss) textZeilen.push(g);
  textZeilen.push("", "—", `Absender: ${absender}${impressumUrl ? ` · Impressum: ${impressumUrl}` : ""}`);

  return { html, text: textZeilen.join("\n") };
}

module.exports = { baueLayout, sichereZielUrl, FARBE, SCHRIFT, MAX_BREITE };
