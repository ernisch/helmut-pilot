"use strict";

// Lädt den ganzen amtlichen Text einer Bundestagsdrucksache, erst wenn ein Büroentwurf genau dieses Dokument braucht.
//
// RECHT: DIP-Nutzungsbedingungen vom 27.02.2023, Nr. 4 b: Daten aus der API dürfen „umfassend in jeglicher Form genutzt
// und weiterverarbeitet werden“. Weitergabe nur mit Quelle und Drucksachennummer; die Fundstelle trägt beides.
// SPEICHER: Der Text bleibt nur im Arbeitsspeicher. Keine Zeile in der Datenbank, keine Migration, keine Löschfrist.
// Gespeicherte Auszüge, Prüfsummen und Auswertungen ändern sich nicht.
// MANDANTEN: Zwischenspeicher und Abruf kennen nur die Kennung des öffentlichen Dokuments, nie ein Mandat.
// GRENZEN: 40 Abrufe je Tag für alle Mandate zusammen, 8 Sekunden für alles einschließlich Reservierung, 8 MB Antwort,
// 1,5 Millionen Zeichen, rund 40 MB Zwischenspeicher.
// ANTWORTEN der Bundesregierung brauchen zwei Abrufe: Erst der Wortlaut der beantworteten Anfrage trennt Frage und Antwort sicher.
// Jede Störung ergibt `{ ok: false, grund }`; der Entwurf nutzt dann den gespeicherten Auszug und sagt das.
// SCHALTER: HELMUT_DRUCKSACHEN_VOLLTEXT, nur „on“ schaltet ein. Zusätzlich nötig: DIP_API_KEY und HELMUT_ANBIETER_STEUERUNG=on.
const A = require("./anbieter-steuerung");
const Dip = require("./dip-quellfelder");
const K = require("./drucksachen-karte");

const LISTE = "https://search.dip.bundestag.de/api/v1/drucksache-text";
const ABRUFE_TAG = 40;
const ZEIT_MS = 8000;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_ZEICHEN = 1500000;
const MERKEN_MS = 24 * 60 * 60 * 1000;
const FEHLER_MERKEN_MS = 30 * 60 * 1000;
const MAX_DOKUMENTE = 12;
const MAX_SPEICHER = 40 * 1000 * 1000;
const TAGESSCHLUESSEL = "drucksachen-volltext|abrufe";

const aktiv = (env = process.env) => String(env.HELMUT_DRUCKSACHEN_VOLLTEXT || "").trim().toLowerCase() === "on";
const nein = grund => ({ ok: false, grund });
const abbruch = (grund, anbieter = false) => Object.assign(new Error("volltext"), { grund, anbieter });

// Gleichzeitige Entwürfe zum selben Dokument teilen sich einen Abruf.
const speicher = new Map();
const belegt = () => [...speicher.values()].reduce((n, e) => n + e.groesse, 0);
function raeumeAuf() { while (speicher.size > MAX_DOKUMENTE || (speicher.size > 1 && belegt() > MAX_SPEICHER)) speicher.delete(speicher.keys().next().value); }

/** Ein Dokument aus der Textliste. `passt` bestätigt die Bindung; genau ein Treffer zählt. */
async function ladeText({ filter, passt, env, request, deps, frist }) {
  const bereich = { ...A.anbieterAusUrl(LISTE), klasse: "volltext", env, deps };
  const tag = await frist.warte((deps.reserviere || (o => require("./storage").anbieterReserviere(o)))({ schluessel: TAGESSCHLUESSEL, menge: 1, grenzeMinute: 0, grenzeTag: ABRUFE_TAG }).catch(() => null));
  if (tag?.verfuegbar !== true) return { ...nein("tagesgrenze-nicht-pruefbar"), merken: false };
  if (tag.erlaubt !== true) return { ...nein("tagesgrenze-erreicht"), merken: false };
  // Eigene Klasse: Störungen hier dürfen den Quellenabruf am Morgen nicht sperren.
  const zulassung = await frist.warte(A.reserviere(bereich));
  if (!zulassung.erlaubt) return { ...nein("anbietergrenze"), merken: false };
  let antwort, leser;
  try {
    antwort = await frist.warte(request(`${LISTE}?${new URLSearchParams([...filter, ["format", "json"]])}`, {
      headers: { Authorization: "ApiKey " + env.DIP_API_KEY, Accept: "application/json" }, redirect: "error", signal: frist.signal }));
    if (!antwort.ok) throw abbruch("abruf-status", A.istAnbieterFehler(Number(antwort.status)));
    if (!/application\/json/i.test(antwort.headers.get("content-type") || "")) throw abbruch("abruf-antworttyp");
    leser = antwort.body.getReader();
    const stuecke = [];
    for (let bytes = 0; ;) {
      const { done, value } = await frist.warte(leser.read());
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) throw abbruch("dokument-zu-gross");
      stuecke.push(Buffer.from(value));
    }
    let daten;
    try { daten = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(stuecke))); } catch { throw abbruch("abruf-antwort"); }
    A.melde({ ...bereich, ok: true }).catch(() => ({}));
    const treffer = Array.isArray(daten?.documents) ? daten.documents.filter(passt) : [], d = treffer[0];
    if (treffer.length !== 1) return nein("text-anderer-drucksache");
    if (typeof d.text !== "string" || !d.text.trim()) return nein("text-leer-oder-gescannt");
    return d.text.length > MAX_ZEICHEN ? nein("dokument-zu-gross") : { ok: true, text: d.text };
  } catch (fehler) {
    // Transportfehler können Adresse und Kopfzeilen enthalten. Weitergegeben werden nur eigene feste Gründe.
    const zeit = frist.signal.aborted, grund = zeit ? "abruf-zeit" : fehler?.grund || "abruf-fehlgeschlagen";
    A.melde({ ...bereich, ok: !(zeit || fehler?.anbieter || !fehler?.grund), grund }).catch(() => ({}));
    return nein(grund);
  } finally {
    if (leser) leser.cancel().catch(() => {}); else antwort?.body?.cancel().catch(() => {});
  }
}

// Eine Frist für den ganzen Vorgang. Auch eine hängende Reservierung endet mit ihr.
function neueFrist(zeitMs) {
  const controller = new AbortController(), uhr = setTimeout(() => controller.abort(), zeitMs);
  const abgelaufen = new Promise((_, ablehnen) => controller.signal.addEventListener("abort", () => ablehnen(abbruch("abruf-zeit")), { once: true }));
  abgelaufen.catch(() => {});
  return { signal: controller.signal, warte: arbeit => Promise.race([arbeit, abgelaufen]), ende: () => { clearTimeout(uhr); controller.abort(); } };
}

async function ladeUndGliedere({ felder, url, nummer, zeitMs, ...umgebung }) {
  const G = require("./drucksache-gliederung"), frist = neueFrist(zeitMs), id = felder.dokumentId;
  try {
    const haupt = await ladeText({ ...umgebung, frist, filter: [["f.id", id]],
      passt: d => String(d?.id) === id && d.fundstelle?.pdf_url === url && (d.dokumentnummer == null || d.dokumentnummer === nummer) });
    if (!haupt.ok) return haupt;
    let anfrage = null;
    const nr = felder.dokumenttyp === "Antwort" && G.anfrageNummer(haupt.text);
    if (nr) {
      const vorlage = await ladeText({ ...umgebung, frist, filter: [["f.wahlperiode", nr.split("/")[0]], ["f.dokumentnummer", nr]],
        passt: d => d?.dokumentnummer === nr && /^(?:Kleine|Große) Anfrage$/u.test(d.drucksachetyp || "") && K.drucksache(d.fundstelle?.pdf_url) === nr });
      if (!vorlage.ok) return vorlage;
      anfrage = { nummer: nr, text: vorlage.text };
    }
    return G.gliedere({ nummer, felder, text: haupt.text, anfrage });
  } catch (fehler) {
    return fehler?.grund ? { ...nein(fehler.grund), merken: false } : nein("text-nicht-verarbeitbar");
  } finally { frist.ende(); }
}

/** Gliederung des ganzen Dokuments oder `{ ok: false, grund }`. Wirft nicht. */
async function gliederung({ dokument, env = process.env, fetch: request = globalThis.fetch, deps = {}, now = Date.now, zeitMs = ZEIT_MS }) {
  if (!aktiv(env)) return nein("schalter-aus");
  const felder = Dip.lese(dokument), url = dokument?.url, nummer = K.drucksache(url);
  if (!felder || !nummer) return nein("dokument-nicht-gebunden");
  const R = require("./quellenrechte");
  if ([url, LISTE].some(u => R.recht(u).nutzung !== "frei")) return nein("quellenrechte");
  if (!env.DIP_API_KEY) return nein("zugang-fehlt");
  if (!A.steuerungAktiv(env)) return nein("anbietersteuerung-ausgeschaltet");
  const schluessel = `${felder.dokumentId}|${url}|${felder.hash}`, alt = speicher.get(schluessel);
  if (alt && alt.bis > now()) return alt.arbeit;
  const eintrag = { bis: Infinity, arbeit: null, groesse: 0 };
  eintrag.arbeit = ladeUndGliedere({ felder, url, nummer, env, request, deps, zeitMs }).then(({ merken, ...ergebnis }) => {
    if (merken === false) { if (speicher.get(schluessel) === eintrag) speicher.delete(schluessel); return ergebnis; }
    eintrag.bis = now() + (ergebnis.ok ? MERKEN_MS : FEHLER_MERKEN_MS);
    // Zwei Byte je Zeichen und ein Anteil je Abschnitt.
    if (ergebnis.ok) eintrag.groesse = 2 * ergebnis.zeichen + 400 * ergebnis.teile.length;
    raeumeAuf();
    return ergebnis;
  });
  speicher.delete(schluessel);
  speicher.set(schluessel, eintrag);
  raeumeAuf();
  return eintrag.arbeit;
}

module.exports = { aktiv, gliederung, leere: () => speicher.clear(), belegt, ABRUFE_TAG, MAX_SPEICHER, MAX_BYTES, MAX_ZEICHEN, TAGESSCHLUESSEL };
