"use strict";

// Zustellung der Health-Watch-Befunde über den vorhandenen Monitoring-Webhook.
// Nichts wird gelöscht, freigegeben oder ausgeblendet: Jede Nachricht nennt alle
// offenen Befunde. Getrennt wird nur, was seit der letzten ZUGESTELLTEN Nachricht
// neu ist. Neue kritische Fälle melden sofort, auch mehrmals am Tag, jeder Fall aber
// nur einmal. Bekanntes steht einmal täglich im Tagesstand statt in jedem Lauf.
// Der Merkstand liegt je Prüfmodus im Statusverzeichnis des Dienstes. Systemd
// startet denselben Modus nie doppelt, deshalb schreibt nur ein Lauf je Datei.

const fs = require("node:fs/promises");
const path = require("node:path");
const F = require("./briefing-frische");
const { BEFUNDE: B } = require("./betriebsmonitor");

const VERSION = 1;
const TAG_MS = 24 * 3600000;
// Abschlüsse der letzten Minuten können noch unterwegs sein. Der nächste Lauf zählt sie.
const NACHLAUF_MS = 2 * 60000;
const LESELIMIT = 1000;
const STATUS_AB_STUNDE = 9;
const NICHT_AUSWERTBAR = "monitor-nicht-auswertbar";
const ZAEHLUNG_OFFEN = "neuzaehlung-nicht-lesbar";

// Diese Befunde tragen Altbestand. Neu sind sie nur mit neuen Zeilen.
const MIT_ALTBESTAND = new Set([B.terminal, B.casOffen, B.queueKritisch]);
const TECHNISCH = new Set([B.queueUnbekannt, B.queueKritisch, B.lease, B.terminal, B.casUnbekannt, B.casOffen,
  B.analyseHaengt,
  B.laufUnbekannt, B.laufFehler, B.laufAlt, B.laufHaengt, B.laufTeil,
  B.pipelineUnbekannt, B.pipelineFehler, B.pipelineHaengt, B.pipelineTeil, B.serverUnbekannt, B.serverFehler]);
// Ein Ausfall der Tagesausgabe ist an jedem Tag eine eigene Störung.
const TAGESAUSFALL = new Set([B.mandatUnbekannt, B.ausgabeFehlt, B.ausgabeSpaet, B.ausgabeUnbekannt,
  B.briefingUnbrauchbar, B.briefingOhneMeldung, B.lageFehlt, B.lageAlt, B.lageUnbrauchbar, B.radarFehlt, B.radarAlt, B.radarUnbrauchbar]);

// Kritisch und wieder aufgetreten heißt neue Störung, auch am selben Tag. Alle übrigen
// Befunde sind Warnungen und melden sich höchstens einmal je Berliner Tag.
const KRITISCH = new Set([...MIT_ALTBESTAND, ...TAGESAUSFALL, B.analyseHaengt, B.laufFehler, B.laufAlt, B.laufHaengt,
  B.pipelineFehler, B.pipelineHaengt, B.serverFehler, NICHT_AUSWERTBAR]);
// Ein unlesbarer Zustand beweist keine Behebung. Verdeckte Befunde bleiben bekannt.
const VERDECKT = new Map([
  [B.queueUnbekannt, [B.lease]],
  [B.casUnbekannt, [B.analyseHaengt]],
  [B.laufUnbekannt, [B.laufFehler, B.laufAlt, B.laufHaengt, B.laufTeil]],
  [B.pipelineUnbekannt, [B.pipelineFehler, B.pipelineHaengt, B.pipelineTeil]],
  [B.serverUnbekannt, [B.serverFehler]],
  [B.mandatUnbekannt, [B.paketTeilweise, B.informationenOffen, B.radarTeilweise, B.quellenOffen]]
]);

// Die Nachricht liest auch, wer die Befundcodes nicht kennt. Der Code bleibt für die Suche dahinter stehen.
const KLARTEXT = {
  [B.queueUnbekannt]: "Die Warteschlange läuft nicht oder ist nicht lesbar",
  [B.queueKritisch]: "Die Warteschlange ist ernsthaft gestört",
  [B.lease]: "Ein Auftrag wurde nicht sauber beendet",
  [B.terminal]: "Aufträge sind endgültig gescheitert",
  [B.casUnbekannt]: "Stand der Auswertungen ist nicht lesbar",
  [B.casOffen]: "Auswertungen mit ungeklärtem Ausgang",
  [B.analyseHaengt]: "Mehrere Artikel hängen aus demselben Grund",
  [B.laufUnbekannt]: "Letzter Quellenabruf ist nicht nachweisbar",
  [B.laufFehler]: "Quellenabruf ist fehlgeschlagen",
  [B.laufAlt]: "Seit über 75 Minuten kein Quellenabruf",
  [B.laufHaengt]: "Quellenabruf hängt",
  [B.laufTeil]: "Quellenabruf ist nicht vollständig abgeschlossen",
  [B.pipelineUnbekannt]: "Letzter manueller Verarbeitungslauf ist nicht nachweisbar",
  [B.pipelineFehler]: "Manueller Verarbeitungslauf ist fehlgeschlagen",
  [B.pipelineHaengt]: "Manueller Verarbeitungslauf hängt",
  [B.pipelineTeil]: "Manueller Verarbeitungslauf ist nicht vollständig abgeschlossen",
  [B.serverUnbekannt]: "Serverfehler sind nicht lesbar",
  [B.serverFehler]: "Serverfehler in der letzten Stunde",
  [B.mandatUnbekannt]: "Kein aktives Mandat gefunden oder nicht lesbar",
  [B.ausgabeFehlt]: "Das Morgenbriefing fehlt",
  [B.ausgabeSpaet]: "Das Morgenbriefing kam zu spät",
  [B.ausgabeUnbekannt]: "Rechtzeitiges Morgenbriefing ist nicht nachweisbar",
  [B.paketTeilweise]: "Das Morgenpaket ist unvollständig",
  [B.briefingUnbrauchbar]: "Das Morgenbriefing ist leer oder nicht brauchbar",
  [B.briefingOhneMeldung]: "Das Morgenbriefing zeigt nur die Lage, keine aktuelle Meldung",
  [B.lageFehlt]: "Die Lage fehlt",
  [B.lageAlt]: "Die Lage ist nicht von heute",
  [B.lageUnbrauchbar]: "Die Lage ist leer oder nicht belegt",
  [B.radarFehlt]: "Der Radar fehlt",
  [B.radarAlt]: "Der Radar ist nicht von heute",
  [B.radarTeilweise]: "Dem Radar fehlen Quellen",
  [B.radarUnbrauchbar]: "Der Radar ist leer oder nicht belegt",
  [B.quellenOffen]: "Pflichtquellen fehlen teilweise",
  [B.informationenOffen]: "Zu Pflichtbereichen fehlen geprüfte Informationen",
  [B.artikelOffen]: "Artikel aus Pflichtquellen sind nicht ausgewertet",
  [B.quellenUnbekannt]: "Stand der Pflichtquellen ist nicht lesbar",
  [NICHT_AUSWERTBAR]: "Die Überwachung selbst konnte nicht prüfen",
  [ZAEHLUNG_OFFEN]: "Neue Fälle konnten nicht gezählt werden"
};

const istZeit = wert => typeof wert === "string" && Number.isFinite(Date.parse(wert));

function pruefeStand(stand) {
  const gemeldet = stand?.gemeldet;
  if (stand?.version !== VERSION || !stand.seit || typeof stand.seit !== "object" || Array.isArray(stand.seit)
    || !Object.values(stand.seit).every(istZeit) || !stand.bekannt || typeof stand.bekannt !== "object" || Array.isArray(stand.bekannt)
    || !Object.values(stand.bekannt).every(tag => typeof tag === "string")
    || !stand.verpasst || typeof stand.verpasst !== "object" || Array.isArray(stand.verpasst) || !Object.values(stand.verpasst).every(istZeit)
    || !Array.isArray(gemeldet?.codes) || (stand.zustellung !== null && typeof stand.zustellung !== "object"))
    throw Error("alarmstand-ungueltig");
  return stand;
}
const leererStand = () => ({ version: VERSION, seit: {}, bekannt: {}, verpasst: {}, gemeldet: { tag: null, codes: [] },
  statusTag: null, zustellung: null });

// Rein lesend. Die Fehlertexte bleiben in diesem Prozess, zurück geht nur eine Anzahl.
// Eine gekappte Lesung ist eine Mindestzahl. Ohne Treffer beweist sie nichts und gilt als nicht lesbar.
async function zaehleNeue(code, { seitMs, bisMs, storage = require("./storage") }) {
  const zeit = ms => new Date(ms).toISOString();
  const lies = async (tabelle, felder) => {
    const rows = await storage.supabaseRequest(`/rest/v1/${tabelle}?`
      + new URLSearchParams([...felder, ["limit", String(LESELIMIT)]]), { timeoutMs: 6000 });
    if (!Array.isArray(rows)) throw Error("alarm-lesung-ungueltig");
    return rows;
  };
  const zaehle = (rows, passt = () => true) => {
    const anzahl = rows.filter(passt).length, gekappt = rows.length >= LESELIMIT;
    if (gekappt && !anzahl) throw Error("alarm-lesung-gekappt");
    return { anzahl, gekappt };
  };
  const { abschlussKlasse } = require("./quellen-abschluss");
  if (code === B.casOffen) return zaehle(await lies("helmut_verstehen_reservierungen", [["select", "updated_at"],
    ["zustand", "eq.unbekannt"], ["updated_at", "gt." + zeit(seitMs)], ["updated_at", "lte." + zeit(bisMs)]]));
  if (code === B.terminal) return zaehle(await lies("helmut_jobs", [["select", "last_error,attempts,max_attempts,wiedervorlagen"],
    ["status", "eq.fehlgeschlagen"], ["finished_at", "gt." + zeit(seitMs)], ["finished_at", "lte." + zeit(bisMs)],
    ["order", "finished_at.desc"]]), j => abschlussKlasse(j.last_error) === "fehler"
    && (j.attempts >= j.max_attempts || j.wiedervorlagen >= 2));
  // Neu überfällig: Die 24-Stunden-Marke wurde erst im betrachteten Zeitraum überschritten.
  const grenze = zeit(bisMs - TAG_MS), vorher = zeit(seitMs - TAG_MS);
  return zaehle(await lies("helmut_jobs", [["select", "last_error"], ["status", "in.(wartend,laeuft)"],
    ["created_at", "lte." + grenze], ["first_due_at", "lte." + grenze],
    ["or", `(created_at.gt.${vorher},first_due_at.gt.${vorher})`]]),
    j => abschlussKlasse(j.last_error) !== "titel");
}

async function leseBestand({ storage = require("./storage") } = {}) {
  const [queue, cas] = await Promise.all([storage.jobQueueMetrics(), storage.verstehenKennzahlen()]
    .map(p => Promise.resolve(p).catch(() => null)));
  const unbekannt = Array.isArray(cas?.zustaende) ? cas.zustaende.find(z => z.zustand === "unbekannt") : null;
  return { [B.terminal]: queue?.kennzahlen?.endgueltig_fehler ?? null, [B.casOffen]: unbekannt?.anzahl ?? null };
}

function text({ modus, neu, verpasst, bekannt, zahlen, bestand }) {
  const uhr = zeit => new Date(zeit).toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" });
  const frueher = Object.keys(verpasst).filter(c => !neu.includes(c)).sort();
  const benannt = (code, teile) => `- ${KLARTEXT[code] || "Unbekannter Befund"} [${code}]` + (teile.length ? ` (${teile.join(", ")})` : "");
  const zuerst = code => verpasst[code] ? [`zuerst ${uhr(verpasst[code])} Uhr`] : [];
  const zaehlung = code => {
    const teile = [];
    if (zahlen[code] === null) teile.push("Anzahl neuer Fälle nicht lesbar");
    else if (zahlen[code]) teile.push(`${zahlen[code].gekappt ? "mindestens " : ""}${zahlen[code].anzahl} seit letzter Meldung`);
    if (bestand?.[code] != null) teile.push(`${bestand[code]} insgesamt offen`);
    return teile;
  };
  const bereich = modus === "morgen" ? "Morgenausgabe" : "Technik";
  const nachricht = [neu.length ? `HELMUT ${bereich}: neue Störung`
    : frueher.length ? `HELMUT ${bereich}: Nachmeldung zu einer früheren Störung`
    : bekannt.length ? `HELMUT ${bereich}: Tagesstand, bekannte Befunde weiter offen`
      : `HELMUT ${bereich}: Tagesstand ohne Befund. Die ${modus === "morgen" ? "Technik" : "Morgenausgabe"} meldet sich getrennt.`,
  ...(neu.length ? ["Neu:", ...neu.map(c => benannt(c, [...zuerst(c), ...zaehlung(c)]))] : []),
  // Ohne Aussage zum heutigen Stand. Was offen ist, steht unter „Neu“ oder „weiter offen“.
  ...(frueher.length ? ["Früher aufgetreten, konnte noch nicht gemeldet werden:", ...frueher.map(c => benannt(c, zuerst(c)))] : []),
  ...(bekannt.length ? ["Bereits bekannt und weiter offen:", ...bekannt.map(c => benannt(c, zaehlung(c)))] : [])].join("\n");
  // Der Webhook kürzt bei 2.000 Zeichen. Die Codelisten der Nachricht bleiben immer vollständig.
  return nachricht.length <= 1950 ? nachricht
    : nachricht.slice(0, nachricht.lastIndexOf("\n", 1900)) + "\n(Text gekürzt, weitere Befunde offen)";
}

async function verarbeite({ modus, befunde, stand, jetzt = new Date(), env = process.env, fetch, sleep,
  zaehle = zaehleNeue, bestandslesung = leseBestand,
  sende = require("./monitoring-webhook").deliverMonitoringWebhook } = {}) {
  const alt = stand ? pruefeStand(stand) : leererStand();
  const jetztMs = jetzt.getTime(), tag = F.berlinTagKey(jetzt);
  // Der Morgenlauf enthält auch die Technik. Diese meldet ausschließlich der Techniklauf.
  const gelesen = [...new Set(befunde)].filter(c => modus === "betrieb" || !TECHNISCH.has(c));
  const heute = alt.gemeldet.tag === tag ? alt.gemeldet.codes : [];
  const bisMs = jetztMs - NACHLAUF_MS;

  // Je Befund zählt die eigene Grenze. Ohne Merkstand gelten die letzten 24 Stunden als neu.
  // Diese erste Grenze bleibt bis zur bestätigten Zustellung stehen.
  const seit = { ...alt.seit };
  const zahlen = {};
  await Promise.all(gelesen.filter(c => MIT_ALTBESTAND.has(c)).map(async code => {
    seit[code] ||= new Date(jetztMs - TAG_MS).toISOString();
    const seitMs = Math.min(Date.parse(seit[code]), bisMs);
    zahlen[code] = await zaehle(code, { seitMs, bisMs }).catch(() => null);
  }));
  // Nicht lesbar heißt nicht „keine neuen Fälle“ und ist deshalb ein eigener Befund.
  if (Object.values(zahlen).includes(null)) gelesen.push(ZAEHLUNG_OFFEN);
  const offen = gelesen.sort();
  const istNeu = code => {
    if (zahlen[code]) return zahlen[code].anzahl > 0;
    if (!Object.hasOwn(alt.bekannt, code)) return true;
    return (TAGESAUSFALL.has(code) || (modus === "morgen" && code === NICHT_AUSWERTBAR)) && alt.bekannt[code] !== tag;
  };
  const neu = offen.filter(c => istNeu(c) && (KRITISCH.has(c) || !heute.includes(c)));
  const stunde = Number(new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit",
    hourCycle: "h23" }).formatToParts(jetzt).find(p => p.type === "hour").value);
  // Der Morgenlauf nennt seine bekannten offenen Befunde selbst, der Techniklauf kennt sie nicht.
  const status = !neu.length && alt.statusTag !== tag
    && (modus === "betrieb" ? stunde >= STATUS_AB_STUNDE : offen.length > 0);

  // Behobene Befunde fallen aus dem Merkstand. Kommen kritische wieder, sind sie eine neue Störung.
  const verdeckt = offen.includes(NICHT_AUSWERTBAR) ? Object.keys(alt.bekannt) : offen.flatMap(c => VERDECKT.get(c) || []);
  const bekanntVorher = Object.fromEntries(Object.entries(alt.bekannt)
    .filter(([c]) => offen.includes(c) || verdeckt.includes(c)));
  for (const c of offen) if (!KRITISCH.has(c) && heute.includes(c)) bekanntVorher[c] = tag;
  const basis = { ...alt, seit, bekannt: bekanntVorher };
  // Kritisches, dessen Meldung nie ankam, wird nachgemeldet, gleich ob es noch offen ist.
  const frueher = Object.keys(alt.verpasst).filter(c => !neu.includes(c));
  if (!neu.length && !frueher.length && !status) return { art: null, neu, stand: basis };

  const bekannt = offen.filter(c => !neu.includes(c));
  const bestand = offen.some(c => MIT_ALTBESTAND.has(c)) ? await bestandslesung().catch(() => null) : null;
  const nachricht = text({ modus, neu, verpasst: alt.verpasst, bekannt, zahlen, bestand });
  const vorgemerkt = { ...Object.fromEntries(neu.filter(c => KRITISCH.has(c)).map(c => [c, jetzt.toISOString()])), ...alt.verpasst };
  let zustellung = alt.zustellung;
  const ergebnis = await sende({
    ok: !offen.length && !frueher.length, state: neu.length ? "neue-stoerung" : frueher.length ? "nachmeldung" : offen.length ? "bekannte-befunde" : "in-ordnung",
    severity: neu.some(c => KRITISCH.has(c)) ? "kritisch" : neu.length ? "warnung" : offen.length || frueher.length ? "hinweis" : "ok",
    nurTagesstand: !neu.length && !frueher.length, ...(neu.length || frueher.length ? { ereignis: jetzt.toISOString() } : {}),
    healthBlockers: neu, healthWarnings: bekannt,
    text: nachricht
  }, { env, fetch, sleep, now: () => jetztMs,
    // Wiederholungen verhindert der Merkstand, der Fälle statt nur Befundnamen unterscheidet.
    loadState: async () => null, // Der Fehlertext kann die Zieladresse enthalten und bleibt deshalb draußen.
    saveState: async ({ reason, ...eintrag }) => { zustellung = eintrag; } });
  const art = neu.length ? "alarm" : frueher.length ? "nachmeldung" : "tagesstand";
  // Nur eine bestätigte Zustellung verschiebt die Grenze. Sonst bleibt alles neu.
  if (ergebnis?.sent !== true) return { art, neu, zugestellt: false,
    grund: ergebnis?.unconfigured ? "alarmziel-nicht-eingerichtet"
      : ergebnis?.gesperrt ? "alarmkanal-gesperrt" : "alarm-nicht-zugestellt",
    stand: { ...basis, zustellung, verpasst: vorgemerkt } };
  return { art, neu, zugestellt: true, stand: { ...basis, zustellung,
    // Nur gelesene Zählungen rücken vor. Nicht lesbare Zeiträume werden später nachgeholt.
    seit: { ...seit, ...Object.fromEntries(Object.keys(zahlen).filter(c => zahlen[c])
      .map(c => [c, new Date(bisMs).toISOString()])) },
    // Was der Kürzung zum Opfer fiel, kommt mit dem nächsten Lauf.
    verpasst: Object.fromEntries(Object.entries(vorgemerkt).filter(([c]) => !nachricht.includes(`[${c}]`))),
    bekannt: { ...bekanntVorher, ...Object.fromEntries(offen.map(c => [c, tag])) },
    gemeldet: { tag, codes: [...new Set([...heute, ...neu])] }, statusTag: status || modus === "morgen" ? tag : alt.statusTag } };
}

async function lauf({ modus, befunde, env = process.env, ...rest }) {
  const dir = env.STATE_DIRECTORY;
  if (!dir || !path.isAbsolute(dir) || dir.includes(":")) return { zugestellt: false, grund: "alarmstand-pfad-fehlt" };
  const datei = path.join(dir, `alarm-${modus}.json`);
  let stand = null, standUngueltig = false;
  try { stand = pruefeStand(JSON.parse(await fs.readFile(datei, "utf8"))); }
  catch (error) { if (error.code !== "ENOENT") standUngueltig = true; }
  const ergebnis = await verarbeite({ modus, befunde, stand, env, ...rest });
  const neu = datei + ".neu";
  await fs.writeFile(neu, JSON.stringify(ergebnis.stand) + "\n", { mode: 0o600 });
  await fs.rename(neu, datei);
  return { ...ergebnis, standUngueltig };
}

module.exports = { VERSION, NICHT_AUSWERTBAR, ZAEHLUNG_OFFEN, MIT_ALTBESTAND, TECHNISCH, TAGESAUSFALL, KRITISCH, KLARTEXT, zaehleNeue, verarbeite, lauf };
