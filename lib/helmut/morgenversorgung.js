"use strict";

// Laufquittung, gespeichertes Paket und fachliche Abnahme sind getrennte Belege.
// Verwendet ausschliesslich den vorhandenen bedingten Paketspeicher; keine KI.
const B = require("./briefing-speicher");
const E = require("./lage-quellenbeleg");
const L = require("./briefing-lauf");
const { berlinTagKey } = require("./briefing-frische");

async function speicherePaket({ profile, userId, briefing, lageAnsicht, storage, tag, now = new Date() }) {
  if (berlinTagKey(now) !== tag) throw new Error("morgenpaket-tag-abweichend");
  const stand = await B.materialisiere({ profile, userId, briefing, lageAnsicht, storage, now });
  const row = await B.lese({ userId, day: tag, profile, storage });
  if (!row || stand.id !== row.id || stand.erzeugtAm !== row.payload.erzeugtAm || stand.inhaltHash !== row.payload.inhaltHash)
    throw new Error("morgenpaket-nicht-bestaetigt");
  // Auch bereits vorhandene Pakete am aktuellen Vertrag pruefen. Ein altes
  // gespeichertes Gruen ersetzt weder die Inhaltspruefung noch die Quellenbindung.
  const vollstaendig = paketVollstaendig(row, briefing);
  return { briefing: row.payload.briefing, zeile: row,
    ausgabeBeleg: require("./briefing-ausgabebeleg").ausPaket(row, 2), beleg: {
    tag, gespeichert: true, verifiziert: true, vollstaendig,
    // `bereitsVorhanden` heisst: kein neuer Stand geschrieben (Inhalt unveraendert
    // oder CAS lieferte den vorhandenen Stand). Der Nachzug unterscheidet damit
    // ehrliches "unveraendert" von einer Verweigerung.
    unveraendert: stand.bereitsVorhanden === true,
    // Keine neue fachliche Pruefung durch diesen technischen Speicherpfad.
    fachlichGeprueft: false
  } };
}

// Eine einheitliche Vollstaendigkeitsformel fuer Speicherung UND automatischen Nachzug.
// `vollstaendig` ist NUR false, wenn (a) ein belegter Rueckstand offen/unbekannt ist,
// (b) das Paket strukturell unvollstaendig ist oder (c) der gespeicherte Lagetext
// ungueltig ist. Der Nachzug greift ausschliesslich bei (b): nur dann kann der bedingte
// Speicher (`materialisiere` -> `ergaenzeUnvollstaendigesBriefing`) ehrlich aufwerten.
function paketVollstaendig(row, briefing) {
  if (!row || !row.payload) return false;
  const inhalt = B.pruefeInhalt(row.payload.briefing, row.payload.lage, row.payload.lageAnsicht);
  // Frische Versorgung hat Vorrang: materialisiere schreibt auf dem Pfad
  // "bestehendes vollstaendiges Paket" nicht, ein aktueller Rueckstand darf
  // dann nicht durch das gespeicherte Gruen verdeckt werden.
  const versorgung = (briefing ?? row.payload.briefing)?.currentHelmutState?.versorgung;
  const rueckstand = require("./morgen-abdeckung").luecken(versorgung).length > 0
    || (versorgung?.version === 1 && ["offen", "unbekannt"].includes(versorgung.zustand));
  return !rueckstand && inhalt.strukturellVollstaendig && E.gespeicherterTextGueltig(row.payload.lage);
}

function bilanziere(summary, tag, vertragAktiv) {
  const rows = summary.results || [];
  const ziel = Number(summary.tenants) || 0;
  const eindeutig = new Map();
  for (const r of rows) {
    if (!r?.politicianId) continue;
    // Doppelte oder widersprechende Ausgaenge sind keine doppelte Versorgung.
    eindeutig.set(r.politicianId, eindeutig.has(r.politicianId) ? null : r);
  }
  const ergebnisse = [...eindeutig.values()].filter(Boolean);
  const quittung = r => r.frischeBeleg?.tag === tag && L.paketstatus(r.frischeBeleg.status)
    && (r.frischeBeleg.verifiziert === true || r.frischeBeleg.wiederholung === true);
  const erfolg = r => quittung(r) && r.frischeBeleg.status === L.STATUS_ERFOLG;
  const paket = r => r.paketBeleg?.tag === tag && r.paketBeleg.gespeichert === true
    && r.paketBeleg.verifiziert === true;
  const ausgabeAbgeschlossen = summary.ok !== false && !summary.fairnessGestoert
    && rows.length === ziel && ergebnisse.length === ziel && ergebnisse.every(r => !r.skipped
      && (r.ok !== false ? !r.failed && quittung(r) && paket(r)
        : r.bauAbgebrochen === true && r.frischeBeleg?.tag === tag
          && r.frischeBeleg.status === "fehler" && r.frischeBeleg.verifiziert === true));
  const vollstaendigePakete = ergebnisse.filter(r => paket(r) && r.paketBeleg.vollstaendig === true).length;
  const versorgt = ergebnisse.filter(r => erfolg(r) && paket(r) && r.paketBeleg.vollstaendig === true).length;
  const fehlt = Math.max(0, ziel - versorgt);
  const fehlgeschlagen = ergebnisse.filter(r => r.failed || r.ok === false).length;
  const vollstaendig = vertragAktiv && versorgt === ziel && !summary.fairnessGestoert && summary.ok !== false;
  const unvollstaendigePakete = ergebnisse.some(r => paket(r) && r.paketBeleg.vollstaendig !== true);
  const status = summary.ok === false || (ziel > 0 && fehlgeschlagen === ziel) ? "failed"
    : summary.fairnessGestoert || fehlgeschlagen > 0 || unvollstaendigePakete
      || (vertragAktiv && !vollstaendig) ? "partial" : "success";
  return { tag, ziel, quittungen: ergebnisse.filter(quittung).length,
    paketeGespeichert: ergebnisse.filter(paket).length, vollstaendigePakete,
    versorgt, fehlt, fehlgeschlagen, vollstaendig, ausgabeAbgeschlossen, status, fachlicheAbnahme: "offen" };
}

module.exports = { speicherePaket, bilanziere, paketVollstaendig };
