"use strict";

// Kartentext aus dem gespeicherten Quellentext: Eine Karte beginnt am Anfang des Textes und
// nennt, wer spricht. Alles bleibt wörtlich; ergänzt werden nur Absender und Tag aus denselben
// Quellenangaben. Passt eine Form nicht eindeutig, bleibt die bisherige Karte unverändert.
const Q = require("./quellen-auszug");

const MAX_KOPF = 420;
const MAX_TEXT = 600;
const AUF = "\"„“»";
const ZU = "\"“”«";
// Pressefeeds kürzen „Zu … erklärt Name:“ oft auf „zu …:“. Nur diese Form gilt als Stellungnahme.
const ANLASS = /^(?:zu[rm]?|anlässlich|angesichts|mit Blick auf|nach|vor)(?!\p{L})/iu;
const SPRECHER = /(?<!\p{L})(?:erklär|sag|kommentier|beton|warn|forder|kritisier|äußer)(?:t|en|te|ten) (?:(?:gestern|heute|dazu|hierzu) )?(?:\p{Lu}|der |die |das )/u;
const SAETZE = /(?<=[.!?])\s+(?=\p{Lu})/u;
const MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

const zahl = (text, muster) => (text.match(muster) || []).length;
const sauber = value => Q.plain(value).replace(/[\u200b-\u200d\u2060\ufeff]/gu, "").replace(/\s+/gu, " ").trim();

function tag(quelle) {
  if (quelle?.publishedAtConflict) return "";
  const ms = Date.parse(quelle?.publishedAt || quelle?.published_at || "");
  if (!Number.isFinite(ms)) return "";
  const [jahr, monat, tagZahl] = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(ms)).split("-").map(Number);
  return `${tagZahl}. ${MONATE[monat - 1]} ${jahr}`;
}

// Wird das Zitat vor dem Textende geschlossen, folgt ein anderer Sprecher oder Fließtext.
// Andere Anführungszeichen im Zitat sind mehrdeutig. Beides darf niemandem zugeschrieben werden.
function einZitat(zitat) {
  if (/["»«]/u.test(zitat)) return false;
  let tiefe = 0;
  for (const zeichen of zitat) {
    if (zeichen === "„") tiefe++;
    else if (/[“”]/u.test(zeichen) && --tiefe < 0) return false;
  }
  return true;
}

/** Zerlegt „zu …: „Zitat““ in Anlass, Sprecher und Zitat. null, wenn die Form nicht eindeutig ist. */
function stellungnahme(value) {
  const text = sauber(value), grenze = text.search(new RegExp(`: ?[${AUF}]`, "u"));
  if (grenze < 8 || grenze > MAX_KOPF) return null;
  const kopf = text.slice(0, grenze).trim(), rest = text.slice(grenze + 1).trim();
  if (!ANLASS.test(kopf) || /[.!?] \p{Lu}/u.test(kopf)) return null;
  const zitat = rest.slice(1).replace(new RegExp(`[${ZU}]\\s*$`, "u"), "").trim();
  const geschlossen = zitat.length < rest.length - 1 && /[.!?]$/u.test(zitat);
  if (zitat.length < 40 || !einZitat(zitat)) return null;
  return { kopf, zitat, geschlossen, mitSprecher: SPRECHER.test(kopf) };
}

// Ganze Sätze ab Textanfang. Ein einzelner langer Satz bleibt ganz, statt den Anfang zu verlieren.
function anfang(text, max = MAX_TEXT) {
  const kurz = Q.satzpraefix(text, max).trim();
  return kurz || Q.satzpraefix(text, 2 * max).split(SAETZE)[0].trim();
}

/** Absätze einer Stellungnahme: Kopfzeile mit Absender, danach das Zitat vom ersten Satz an.
 *  Liegt der ausgewählte Satz weiter hinten, folgt er nach einer Auslassung. */
function lies(quelle, auswahl = "") {
  const s = stellungnahme(quelle?.summary);
  if (!s) return null;
  // Zitate im Zitat machen die Anführungszeichen mehrdeutig; dann entscheidet nur der ganze Text.
  // Ein geschlossenes kurzes Zitat ist vollständig, auch wenn es auf „2025.“ endet.
  let text = s.geschlossen && s.zitat.length <= MAX_TEXT ? s.zitat : anfang(s.zitat);
  let ganz = text.length === s.zitat.length;
  // Die Begründung der Karte bezieht sich auf die ausgewählten Sätze; sie bleiben immer enthalten.
  const gewaehlt = sauber(auswahl).replace(new RegExp(`^[${AUF}]|[${ZU}]$`, "gu"), "").split(SAETZE).filter(satz => s.zitat.includes(satz));
  const fehlt = gewaehlt.slice(Math.max(0, gewaehlt.findIndex(satz => !text.includes(satz)))).join(" ");
  if (text && fehlt && !text.includes(fehlt) && s.zitat.includes(fehlt)) {
    const ab = s.zitat.indexOf(fehlt);
    text = ab <= text.length + 1 ? s.zitat.slice(0, ab + fehlt.length) : `${text} […] ${fehlt}`; ganz = s.zitat.endsWith(fehlt);
  }
  if (!text || zahl(text, /„/gu) !== zahl(text, /“|”/gu)) return null;
  const absender = String(quelle.name || quelle.sourceName || quelle.source_name || "").trim(), datum = tag(quelle);
  if (!s.mitSprecher && !absender) return null;
  // Der Absender steht immer davor: Ein Verb im Anlass („Dobrindt fordert …“) nennt nicht sicher den Sprecher.
  const vorn = `${absender}${absender && datum ? ` am ${datum}` : ""}`, gross = s.kopf[0].toLocaleUpperCase("de") + s.kopf.slice(1);
  const kopf = !vorn ? gross : s.mitSprecher ? `${vorn}: ${gross}` : `${vorn} ${s.kopf[0].toLocaleLowerCase("de")}${s.kopf.slice(1)}`;
  return { absaetze: [`${kopf}:`, `„${text}${ganz ? "" : " …"}“`] };
}

// Der Kopf eines Dokuments („21. Wahlperiode …“, „Drucksache 21/1“) ist kein Meldungsanfang.
const DOKUMENTKOPF = /^(?:\S+ ){0,4}(?:\d+\. Wahlperiode|Drucksache \d|Tagesordnung|Stenografischer Bericht)/u;
const istDokumentkopf = text => DOKUMENTKOPF.test(text);

// Endet der Text auf einer Abkürzung, brach er mitten im Satz ab. Nur dieser Rest entfällt.
const ABGEBROCHEN = /(?<!\p{L})(?:Dr|Prof|Nr|Abs|Art|bzw|ca|Abg(?:\. \p{Lu})?)\.$/u;
function ohneAbbruch(value) {
  const text = String(value || "").trim();
  if (!ABGEBROCHEN.test(text)) return text;
  const saetze = text.split(SAETZE);
  while (saetze.length && (saetze.at(-1).length < 5 || ABGEBROCHEN.test(saetze.at(-1)) || /(?<!\d)\d{1,2}\.$/u.test(saetze.at(-1)))) saetze.pop();
  return saetze.join(" ");
}

/** Mängel, die eine Karte für Leser unverständlich machen. Leer heißt: lesbar, nicht inhaltlich geprüft. */
function maengel(item = {}) {
  const text = Array.isArray(item.originaltext) && item.originaltext.length ? item.originaltext.join(" ") : String(item.summary || "").trim();
  if (!text) return item.verfahrenshinweis ? [] : ["ohne-text"];
  const befunde = [];
  if (/^[\p{Ll}]/u.test(text)) befunde.push("beginnt-mitten-im-satz");
  if (zahl(text, /"/gu) % 2 || zahl(text, /„/gu) !== zahl(text, /“|”/gu)) befunde.push("halbes-zitat");
  // Reste aus Tagesordnungen: „… [CDU/CSU] Abg. N.“ ist kein Satz.
  if (ABGEBROCHEN.test(text)) befunde.push("bruchstueck");
  else if (!/[.!?:…]["“”«')\]]*$/u.test(text)) befunde.push("endet-mitten-im-satz");
  return befunde;
}

module.exports = { stellungnahme, anfang, lies, istDokumentkopf, ohneAbbruch, maengel, MAX_TEXT };
