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
  B.laufUnbekannt, B.laufFehler, B.laufAlt, B.laufHaengt, B.laufTeil, B.releaseWartet,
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
  [B.laufUnbekannt, [B.laufFehler, B.laufAlt, B.laufHaengt, B.laufTeil, B.releaseWartet]],
  [B.pipelineUnbekannt, [B.pipelineFehler, B.pipelineHaengt, B.pipelineTeil]],
  [B.serverUnbekannt, [B.serverFehler]],
  [B.mandatUnbekannt, [B.paketTeilweise, B.informationenOffen, B.radarTeilweise, B.quellenOffen]]
]);

// Diese Befunde halten HELMUT an, bis sie behoben sind. Ihr Ende wird deshalb einmal gemeldet.
const ENTWARNUNG = {
  [B.laufAlt]: "Der Quellenlauf ist wieder belegt",
  [B.releaseWartet]: "Keine alte ungeklärte Arbeit hält mehr Updates auf"
};

// Die Nachricht liest ein Unternehmer, kein Entwickler (Betreiberentscheidung 24.12.2026). Je Befund stehen hier
// ein einfacher Satz und die Folge. Die Folge sagt nur, was sein kann. Der Befundcode steht am Ende als Kennwort.
const FOLGE = {
  spaeter: "Neue Nachrichten können fehlen oder später kommen.",
  einzelne: "Einzelne Nachrichten können fehlen.",
  blind: "HELMUT kann gerade nicht sicher sagen, ob hier alles läuft.",
  keinBriefing: "Mindestens ein Kunde hat heute kein brauchbares neues Briefing.",
  lage: "Mindestens ein Kunde sieht heute keine gute Lage.",
  radar: "Mindestens ein Kunde sieht heute keinen guten Radar.",
  duenn: "Bei mindestens einem Kunden kann heute etwas fehlen."
};
const ERKLAERUNG = {
  [B.queueUnbekannt]: ["Die Aufgabenliste läuft nicht oder ist nicht lesbar", FOLGE.spaeter],
  [B.queueKritisch]: ["Die Aufgabenliste ist ernsthaft gestört", FOLGE.spaeter],
  [B.lease]: ["Eine Aufgabe wurde nicht sauber beendet", FOLGE.einzelne],
  [B.terminal]: ["Aufgaben sind endgültig gescheitert", FOLGE.einzelne],
  [B.casUnbekannt]: ["Der Stand der Auswertungen ist nicht lesbar", FOLGE.blind],
  [B.casOffen]: ["Bei Auswertungen ist unklar, ob sie fertig wurden", FOLGE.einzelne],
  [B.analyseHaengt]: ["Mehrere Artikel hängen aus demselben Grund fest", FOLGE.spaeter],
  [B.laufUnbekannt]: ["Es ist unklar, ob die Quellen zuletzt gelesen wurden", FOLGE.blind],
  [B.laufFehler]: ["Das Lesen der Quellen ist fehlgeschlagen", FOLGE.spaeter],
  [B.laufAlt]: ["Seit über 75 Minuten ist kein neuer Start des regulären Quellenlaufs belegt", FOLGE.spaeter],
  [B.laufHaengt]: ["Das Lesen der Quellen hängt fest", FOLGE.spaeter],
  [B.laufTeil]: ["Das letzte Lesen der Quellen wurde nicht ganz fertig", FOLGE.einzelne],
  [B.releaseWartet]: ["Eine Arbeit wurde vor über einer Stunde unterbrochen und ist nicht geklärt", "Neue Versionen von HELMUT werden nicht eingespielt, bis das geprüft ist."],
  [B.pipelineUnbekannt]: ["Es ist unklar, ob ein von Hand gestarteter Lauf geklappt hat", FOLGE.blind],
  [B.pipelineFehler]: ["Ein von Hand gestarteter Lauf ist fehlgeschlagen", FOLGE.einzelne],
  [B.pipelineHaengt]: ["Ein von Hand gestarteter Lauf hängt fest", FOLGE.einzelne],
  [B.pipelineTeil]: ["Ein von Hand gestarteter Lauf wurde nicht ganz fertig", FOLGE.einzelne],
  [B.serverUnbekannt]: ["Die Fehlerliste der App ist nicht lesbar", FOLGE.blind],
  [B.serverFehler]: ["Die App hatte in der letzten Stunde Fehler", "Bei Kunden kann etwas nicht funktioniert haben."],
  [B.mandatUnbekannt]: ["Es wurde kein aktiver Kunde gefunden, oder die Liste ist nicht lesbar", FOLGE.blind],
  [B.ausgabeFehlt]: ["Das Briefing von heute fehlt", FOLGE.keinBriefing],
  [B.ausgabeSpaet]: ["Das Briefing von heute kam zu spät", "Mindestens ein Kunde musste auf sein Briefing warten."],
  [B.ausgabeUnbekannt]: ["Es ist unklar, ob das Briefing von heute pünktlich da war", FOLGE.blind],
  [B.paketTeilweise]: ["Das Briefing von heute ist nicht vollständig", FOLGE.duenn],
  [B.briefingUnbrauchbar]: ["Das Briefing von heute ist leer oder nicht brauchbar", FOLGE.keinBriefing],
  [B.briefingOhneMeldung]: ["Das Briefing von heute zeigt keine aktuelle Meldung, nur die Lage", FOLGE.duenn],
  [B.lageFehlt]: ["Die Lage fehlt", FOLGE.lage],
  [B.lageAlt]: ["Die Lage ist nicht von heute", FOLGE.lage],
  [B.lageUnbrauchbar]: ["Die Lage ist leer oder ohne Belege", FOLGE.lage],
  [B.radarFehlt]: ["Der Radar fehlt", FOLGE.radar],
  [B.radarAlt]: ["Der Radar ist nicht von heute", FOLGE.radar],
  [B.radarTeilweise]: ["Dem Radar fehlen Quellen", FOLGE.duenn],
  [B.radarUnbrauchbar]: ["Der Radar ist leer oder ohne Belege", FOLGE.radar],
  [B.quellenOffen]: ["Wichtige Quellen fehlen teilweise", FOLGE.duenn],
  [B.informationenOffen]: ["Zu wichtigen Themen fehlen geprüfte Informationen", FOLGE.duenn],
  [B.artikelOffen]: ["Artikel aus wichtigen Quellen sind noch nicht ausgewertet", FOLGE.duenn],
  [B.quellenUnbekannt]: ["Der Stand der wichtigen Quellen ist nicht lesbar", FOLGE.blind],
  [NICHT_AUSWERTBAR]: ["Die Überwachung selbst konnte nicht prüfen", FOLGE.blind],
  [ZAEHLUNG_OFFEN]: ["Neue Fälle konnten nicht gezählt werden", FOLGE.blind]
};
const KLARTEXT = Object.fromEntries(Object.entries(ERKLAERUNG).map(([code, [satz]]) => [code, satz]));
const TEXTLIMIT = 1950;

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
  if (code === B.casOffen) {
    const { fasseUnbekannteAusgaengeZusammen } = require("./befundklassen");
    return zaehle(await lies("helmut_verstehen_reservierungen", [
      ["select", "updated_at,letzter_grund"], ["zustand", "eq.unbekannt"],
      ["updated_at", "gt." + zeit(seitMs)], ["updated_at", "lte." + zeit(bisMs)]]),
    row => fasseUnbekannteAusgaengeZusammen([row]).aktuell === 1);
  }
  if (code === B.terminal) return zaehle(await lies("helmut_jobs", [["select", "last_error,attempts,max_attempts,wiedervorlagen"],
    ["status", "eq.fehlgeschlagen"], ["finished_at", "gt." + zeit(seitMs)], ["finished_at", "lte." + zeit(bisMs)],
    ["order", "finished_at.desc"]]), j => abschlussKlasse(j.last_error) === "fehler"
    && (j.attempts >= j.max_attempts || j.wiedervorlagen >= 2));
  // Neu überfällig: Die 24-Stunden-Marke wurde erst im betrachteten Zeitraum überschritten.
  const grenze = zeit(bisMs - TAG_MS), vorher = zeit(seitMs - TAG_MS);
  return zaehle(await lies("helmut_jobs", [["select", "last_error"], ["status", "in.(wartend,laeuft)"],
    ["created_at", "lte." + grenze], ["first_due_at", "lte." + grenze],
    ["or", `(created_at.gt.${vorher},first_due_at.gt.${vorher})`]]),
    // Wie im Betriebsstatus: Wer nur auf Rechte wartet oder nur den Titel trägt, ist kein Rückstau.
    j => abschlussKlasse(j.last_error) !== "titel" && !require("./befundklassen").istExternBlockiert(j.last_error));
}

async function leseHistorischeEndfehler(storage) {
  const { HISTORISCHER_STAND_BIS } = require("./befundklassen");
  const { abschlussKlasse } = require("./quellen-abschluss");
  let cursor = "", anzahl = 0;
  // Drei Datenseiten für den belegten Bestand und eine Abschlussprobe. Bei
  // größerer oder unvollständiger Lesung wird keine exakte Zahl behauptet.
  for (let seite = 0; seite < 4; seite++) {
    const filter = new URLSearchParams({ status: "eq.fehlgeschlagen", finished_at: "lt." + HISTORISCHER_STAND_BIS,
      select: "id,last_error,attempts,max_attempts", order: "id.asc", limit: String(LESELIMIT) });
    if (cursor) filter.set("id", "gt." + cursor);
    const rows = await storage.supabaseRequest(`/rest/v1/helmut_jobs?${filter}`, { timeoutMs: 2000 });
    if (!Array.isArray(rows) || rows.length > LESELIMIT) return null;
    if (!rows.length) return anzahl;
    for (const row of rows) {
      if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(row?.id) || row.id <= cursor
        || ![row.attempts, row.max_attempts].every(n => Number.isSafeInteger(n) && n >= 0)
        || !(row.last_error === null || typeof row.last_error === "string")) return null;
      cursor = row.id;
      if (row.attempts >= row.max_attempts && abschlussKlasse(row.last_error) === "fehler") anzahl++;
    }
  }
  return null;
}

async function leseBestand({ terminalOffen, storage = require("./storage") } = {}) {
  const [queue, cas] = await Promise.all([terminalOffen ? storage.jobQueueMetrics() : null, storage.verstehenKennzahlen()]
    .map(p => Promise.resolve(p).catch(() => null)));
  const unbekannt = Array.isArray(cas?.zustaende) ? cas.zustaende.find(z => z.zustand === "unbekannt") : null;
  const k = queue?.verfuegbar === true ? queue.kennzahlen : null;
  const altbestand = k ? await leseHistorischeEndfehler(storage).catch(() => null) : null;
  const terminal = k ? { altbestand, aktuell: k.endgueltig_fehler_aktuell,
    gesperrt: k.endgueltig_fehler_gesperrt, extern: k.endgueltig_fehler_extern } : null;
  return { [B.terminal]: terminal, [B.casOffen]: unbekannt?.anzahl ?? null };
}

// Rot: neues ernstes Problem. Gelb: neuer Hinweis oder nur Bekanntes. Grün: kein Befund.
function text({ modus, neu, verpasst, bekannt, erledigt, zahlen, bestand, seit, bisMs, jetzt }) {
  const uhr = zeit => new Date(zeit).toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" });
  const bereich = modus === "morgen" ? "HELMUT Briefing" : "HELMUT Technik";
  const ernst = c => KRITISCH.has(c);
  const neue = [...neu].sort((a, b) => ernst(b) - ernst(a));
  const frueher = Object.keys(verpasst).filter(c => !neu.includes(c)).sort();
  const zaehlung = code => {
    if (zahlen[code] === null) return ["neue Fälle nicht zählbar"];
    if (code === B.terminal && zahlen[code]) {
      const { anzahl, gekappt } = zahlen[code];
      return [`${gekappt ? "mindestens " : ""}${anzahl} neu seit ${uhr(Math.min(Date.parse(seit[code]), bisMs))} Uhr (bis ${uhr(bisMs)} Uhr)`];
    }
    return zahlen[code]?.anzahl ? [`${zahlen[code].gekappt ? "mindestens " : ""}${zahlen[code].anzahl} neu`] : [];
  };
  const { altbestand, aktuell, gesperrt, extern } = bestand?.[B.terminal] || {};
  const istBestaetigteZahl = n => Number.isSafeInteger(n) && n >= 0;
  const altbestandBestaetigt = istBestaetigteZahl(altbestand);
  const juengererBestandBestaetigt = [aktuell, gesperrt, extern].every(istBestaetigteZahl);
  const gesamt = code => {
    if (code === B.terminal) {
      if (!altbestandBestaetigt && !juengererBestandBestaetigt) return ["Bestand nicht bestätigt"];
      const historisch = altbestandBestaetigt ? `${altbestand} historisch` : "historischer Bestand nicht bestätigt";
      const juenger = juengererBestandBestaetigt
        ? [`${aktuell} noch zu prüfen`, `${gesperrt} gesperrt`, `${extern} extern blockiert`]
        : ["jüngerer Bestand nicht bestätigt"];
      return [historisch, ...juenger];
    }
    return bestand?.[code] != null ? [`${bestand[code]} insgesamt offen`] : [];
  };
  const zuerst = code => verpasst[code] ? [`zuerst ${uhr(verpasst[code])} Uhr`] : [];
  // Früher verpasste Meldungen stehen ohne Aussage zum heutigen Stand.
  const punkte = [
    ...neue.map(code => ({ teil: "neu", code, zusatz: [...zuerst(code), ...zaehlung(code), ...gesamt(code)] })),
    ...frueher.map(code => ({ teil: "frueher", code, zusatz: zuerst(code) })),
    ...erledigt.map(code => ({ teil: "erledigt", code, zusatz: [] })),
    ...bekannt.map(code => ({ teil: "bekannt", code, zusatz: [...zaehlung(code), ...gesamt(code)] }))];
  if (!punkte.length) return { nachricht: `🟢 ${bereich}: Alles läuft\n\nKein Problem gefunden. Stand: ${uhr(jetzt)} Uhr.\n${modus === "morgen"
    ? "Die Technik" : "Das Briefing"} wird getrennt geprüft.\n\nWas tun?\nNichts.`, genannt: new Set() };

  const rot = neue.some(ernst) || frueher.length > 0;
  const titel = neue.length ? (neue.some(ernst) ? (neue.length === 1 ? "Neues Problem" : `${neue.length} neue Probleme`)
    : neue.length === 1 ? "Neuer Hinweis" : `${neue.length} neue Hinweise`)
    : frueher.length ? "Problem von früher" : erledigt.length ? "Wieder in Ordnung" : "Nichts Neues kaputt";
  const nurErledigt = punkte.length === erledigt.length;
  const terminalBekannt = bekannt.includes(B.terminal);
  const tun = nurErledigt ? "Nichts." : rot ? "Mach einen Screenshot und schick ihn heute noch deiner KI. Schreib dazu: „Bitte prüfen und beheben.“"
    : bekannt.some(c => ernst(c) && !MIT_ALTBESTAND.has(c)) ? "Ein ernstes Problem ist noch nicht gelöst. Frag deine KI, ob sie schon daran arbeitet."
      : terminalBekannt && (!altbestandBestaetigt || !juengererBestandBestaetigt || zahlen[B.terminal] === null)
        ? "Der Stand der endgültigen Fehler ist unbestätigt. Bitte lass ihn prüfen."
      : terminalBekannt && aktuell > 0
        ? "Jüngere endgültige Fehler sind noch zu prüfen. Frag deine KI, ob sie schon daran arbeitet."
      : neue.length ? "Das ist nicht eilig. Mach einen Screenshot und schick ihn bei Gelegenheit deiner KI."
        : "Heute nichts Eiliges. Kennt deine KI das noch nicht, schick ihr einen Screenshot.";
  const ueberschrift = { neu: "Was ist los?", frueher: "Früher aufgetreten, konnte noch nicht gemeldet werden:", erledigt: "Wieder in Ordnung:", bekannt: "Schon bekannt und weiter offen:" };
  const baue = (anzahl, mitFolge) => {
    const gezeigt = punkte.slice(0, anzahl), rest = punkte.length - anzahl;
    const bekannterEndfehler = gezeigt.some(p => p.teil === "bekannt" && p.code === B.terminal);
    const zeile = ({ teil, code, zusatz }) => {
      if (teil === "erledigt") return `🟢 ${ENTWARNUNG[code]}.`;
      const [satz, folge] = ERKLAERUNG[code] || ["Unbekanntes Problem", FOLGE.blind];
      return `${teil === "bekannt" || !ernst(code) ? "🟡" : "🔴"} ${satz}${zusatz.length ? ` (${zusatz.join(", ")})` : ""}.`
        + (mitFolge && teil !== "frueher" ? `\nDas heißt: ${folge}` : "");
    };
    return [`${rot ? "🔴" : nurErledigt ? "🟢" : "🟡"} ${bereich}: ${titel}`,
      ...["neu", "frueher", "erledigt", "bekannt"].filter(teil => gezeigt.some(p => p.teil === teil)).map(teil =>
        (teil === "bekannt" && bekannterEndfehler ? "Schon bekannte Befunde:" : ueberschrift[teil])
          + "\n" + gezeigt.filter(p => p.teil === teil).map(zeile).join(mitFolge ? "\n\n" : "\n")),
      ...(rest ? [`Es gibt noch ${rest} weitere Punkte. Sie passen nicht in diese Nachricht.`] : []),
      `Was tun?\n${tun}`,
      `Für deine KI (HELMUT, ${uhr(jetzt)} Uhr):\n${[...new Set(gezeigt.map(p => p.code))].join(", ")}`].join("\n\n");
  };
  // Der Webhook kürzt bei 2.000 Zeichen. Zuerst entfallen die Erklärungen, erst danach ganze Punkte. Was fehlt,
  // steht nicht in „genannt“ und kommt mit dem nächsten Lauf. Die Codelisten des Umschlags bleiben vollständig.
  let anzahl = punkte.length, nachricht = baue(anzahl, true);
  if (nachricht.length > TEXTLIMIT) nachricht = baue(anzahl, false);
  while (nachricht.length > TEXTLIMIT && anzahl > 1) nachricht = baue(--anzahl, false);
  return { nachricht, genannt: new Set(punkte.slice(0, anzahl).map(p => p.code)) };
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
  const erledigt = Object.keys(alt.bekannt).filter(c => ENTWARNUNG[c] && !offen.includes(c) && !verdeckt.includes(c));
  const bekanntVorher = Object.fromEntries(Object.entries(alt.bekannt)
    .filter(([c]) => offen.includes(c) || verdeckt.includes(c) || erledigt.includes(c)));
  // Ein Befund mit Entwarnung gilt nur als bekannt, wenn sein Alarm zugestellt ist. Sonst käme für jedes Flattern eine Entwarnung.
  // Kehrt er am selben Tag zurück, bleibt er still und ist am nächsten Tag ein neuer Alarm.
  for (const c of offen) if (!KRITISCH.has(c) && heute.includes(c) && !ENTWARNUNG[c]) bekanntVorher[c] = tag;
  const basis = { ...alt, seit, bekannt: bekanntVorher };
  // Kritisches, dessen Meldung nie ankam, wird nachgemeldet, gleich ob es noch offen ist.
  const frueher = Object.keys(alt.verpasst).filter(c => !neu.includes(c));
  if (!neu.length && !frueher.length && !erledigt.length && !status) return { art: null, neu, stand: basis };

  const bekannt = offen.filter(c => !neu.includes(c));
  const bestand = offen.some(c => MIT_ALTBESTAND.has(c))
    ? await bestandslesung({ terminalOffen: offen.includes(B.terminal) }).catch(() => null) : null;
  const { nachricht, genannt } = text({ modus, neu, verpasst: alt.verpasst, bekannt, erledigt, zahlen, bestand, seit, bisMs, jetzt });
  const vorgemerkt = { ...Object.fromEntries(neu.filter(c => KRITISCH.has(c)).map(c => [c, jetzt.toISOString()])), ...alt.verpasst };
  let zustellung = alt.zustellung;
  const ergebnis = await sende({
    ok: !offen.length && !frueher.length, state: neu.length ? "neue-stoerung" : frueher.length ? "nachmeldung" : erledigt.length ? "entwarnung" : offen.length ? "bekannte-befunde" : "in-ordnung",
    severity: neu.some(c => KRITISCH.has(c)) ? "kritisch" : neu.length ? "warnung" : offen.length || frueher.length ? "hinweis" : "ok",
    nurTagesstand: !neu.length && !frueher.length, ...(neu.length || frueher.length || erledigt.length ? { ereignis: jetzt.toISOString() } : {}),
    healthBlockers: neu, healthWarnings: bekannt,
    text: nachricht
  }, { env, fetch, sleep, now: () => jetztMs,
    // Wiederholungen verhindert der Merkstand, der Fälle statt nur Befundnamen unterscheidet.
    loadState: async () => null, // Der Fehlertext kann die Zieladresse enthalten und bleibt deshalb draußen.
    saveState: async ({ reason, ...eintrag }) => { zustellung = eintrag; } });
  const art = neu.length ? "alarm" : frueher.length ? "nachmeldung" : erledigt.length ? "entwarnung" : "tagesstand";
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
    verpasst: Object.fromEntries(Object.entries(vorgemerkt).filter(([c]) => !genannt.has(c))),
    // Die Entwarnung gilt erst mit der Zustellung. Bis dahin bleibt der Befund bekannt und sie folgt später.
    bekannt: { ...Object.fromEntries(Object.entries(bekanntVorher).filter(([c]) => !erledigt.includes(c) || !genannt.has(c))), ...Object.fromEntries(offen.filter(c => !ENTWARNUNG[c] || Object.hasOwn(alt.bekannt, c) || (neu.includes(c) && genannt.has(c))).map(c => [c, tag])) },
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
