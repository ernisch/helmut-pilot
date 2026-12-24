"use strict";

// Nur Zeitfenster und Fallformen aus dem bereinigten Betriebsnachweis.
// Der Ausgangsbestand des vorangegangenen UTC-Tags ist nicht rekonstruierbar.
const assert = require("node:assert/strict");
const stichtag = "2026-12-11T16:06:47Z";
const belegteVorphase = "2026-12-10T23:45Z";
const ausgelassen = new Set(["05:45", "06:00", "06:15", "11:00", "12:15", "12:45"]);
const slots = Array.from({ length: 65 }, (_, i) => new Date(Date.parse("2026-12-11T00:00:00Z") + i * 900000)
  .toISOString().slice(11, 16)).filter(slot => !ausgelassen.has(slot));

function cron(slot) {
  return (slot.path.startsWith("/api/cron/lage-briefing?") && ["05:45", "05:55"].includes(slot.zeit))
    || (slot.path.startsWith("/api/cron/morning-briefing?") && ["05:10", "05:20", "06:10", "06:20"].includes(slot.zeit));
}

function buero(stand, html) {
  const themen = Array.isArray(stand.officeTopics) ? stand.officeTopics : [];
  return { themen: themen.length,
    quellengebunden: themen.every(t => Boolean(t.bueroQuellenbindung && t.bueroBegruendung)),
    sichtbareThemen: [...(html || "").matchAll(/class="buero-topic-evidence"/g)].length,
    sichtbarerLeerzustand: (html || "").includes("Noch kein Thema für einen Entwurf") };
}

const pruefslot = "16:00";
const ursache = "modellausgang-unbekannt: quellenbeleg-ausschuesse";

async function seedGesperrteAnalyse(db, startMs) {
  const { einzelArtikelAuftrag } = require("../../lib/helmut/scalable-pipeline");
  const identity = require("../../lib/helmut/vorgang-identity");
  const { eingabeHash } = require("../../lib/helmut/verstehen-vertrag");
  const zeit = new Date(startMs - 15 * 60 * 1000).toISOString();
  const doc = { title: "Synthetischer Ausschussbeleg zur beruflichen Weiterbildung",
    sourceId: "ausschuss-arbeit-soziales", sourceName: "Prüfausschuss", sourceType: "committee",
    linkType: "direct", url: "https://www.bundestag.de/synthetische-pruefung/weiterbildung-1211",
    content: "Der fiktive Ausschuss prüfte die Verfügbarkeit beruflicher Weiterbildungsplätze. Die schriftliche Unterlage dokumentiert die Beratung, die geltenden Teilnahmebedingungen und die zur Beratung eingeladenen Sachverständigen.",
    publishedAt: zeit, retrievedAt: zeit };
  const { quellenversionen } = await db.storage.persistiereRohdokumenteWarteschlange([doc]);
  assert.equal(quellenversionen.length, 1);
  const [version] = quellenversionen;
  const dokumente = await db.storage.getRawDocumentsByIds([version.id], { requireArray: true });
  assert.equal(dokumente.length, 1);
  const vorgang = identity.deriveVorgangId(identity.clusterRawDocuments(dokumente)[0]);
  const hash = eingabeHash({ vorgangId: vorgang, dokumente, modus: "erst" });
  assert.match(vorgang, /^[a-z0-9-]+$/);
  assert.match(hash, /^[a-f0-9]{40}$/);
  const job = await db.storage.jobQueueEnqueue({ ...einzelArtikelAuftrag({ ...version, fenster: zeit.slice(0, 13) + "Z" }),
    dueAt: new Date(startMs).toISOString() });
  assert(job.neu && /^[a-f0-9-]{36}$/.test(job.id));
  // Synthetischer belegter Erstfehlschlag. Die Produktlogik entscheidet ab hier selbst.
  db.psql(`insert into public.helmut_verstehen_reservierungen
      (vorgang_id,eingabe_hash,zustand,fencing,versuche,ki_aufrufe,letzter_grund)
      values ('${vorgang}','${hash}','unbekannt',1,1,1,'validierung-fehlgeschlagen');
    insert into public.knowledge_objects(id,vorgang_id,ko_version,headline,source_document_count,status,understanding_status)
      values ('ko-${vorgang}','${vorgang}',1,'Synthetischer Ausschussbeleg',1,'pending','failed');
    insert into public.ko_document_links(knowledge_object_id,raw_document_id) values ('ko-${vorgang}','${version.id}');
    update public.helmut_jobs set attempts=1,last_error='${ursache}' where id='${job.id}' and status='wartend';`);
  return { id: job.id, vorgang };
}

function pruefeGesperrteAnalyse(db, analyse, modellaufrufe) {
  const befund = JSON.parse(db.psql(`select json_build_object('versuche',j.attempts,'diagnose', j.last_error,
    'status', j.status, 'cas', r.zustand, 'casAufrufe', r.ki_aufrufe) from public.helmut_jobs j
    cross join public.helmut_verstehen_reservierungen r where j.id='${analyse.id}' and r.vorgang_id='${analyse.vorgang}';`));
  assert.deepEqual(befund, { versuche: 2, diagnose: ursache, status: "wartend", cas: "unbekannt", casAufrufe: 1 });
  assert.equal(modellaufrufe, 0, "Gesperrter Altauftrag hat einen neuen Modellaufruf verursacht");
  return { ...befund, neueModellaufrufe: modellaufrufe };
}

function abschluss({ tagesbericht, morgenstand, kundenausgaben, transport, note, slots, tagesCrons, quellenchecks }) {
  assert.equal(slots.length, 59);
  assert.equal(tagesCrons.length, 6);
  assert.equal(tagesbericht.laeufe.filter(l => l.pfad === "worker.js").length, slots.length);
  assert.equal(kundenausgaben.length, 3);
  assert.equal(kundenausgaben.at(-1).gelesenAm.slice(0, 19), stichtag.slice(0, 19));
  assert.deepEqual(transport.unbekannt, []);
  assert(kundenausgaben.every(a => a.gebunden && !a.vollstaendig && a.lage.sichtbareVorgaenge
    && a.briefing.sichtbarerFachinhalt && a.briefing.quellenluecke && a.briefing.nurStandSichtbar && a.radar.sichtbaresAusschussoriginal
    && a.kundenstart?.paketHash === a.paketHash && a.kundenstart?.briefing.quellenluecke && a.kundenstart.briefing.nurStandSichtbar
    && a.kundenstart?.buero?.quellengebunden && a.kundenstart.buero.sichtbareThemen === a.kundenstart.buero.themen
    && a.kundenstart.buero.sichtbarerLeerzustand === (a.kundenstart.buero.themen === 0)));
  assert(morgenstand?.lageQuellenGebunden && morgenstand?.mitDipBeleg);
  assert.equal(tagesbericht.gesperrteAnalyse?.neueModellaufrufe, 0);
  assert.equal(tagesbericht.planluecken, 0);
  assert(quellenchecks.bundesregierungNeufassungGebunden, "Amtliche Neufassung muss an erledigte Analyse und Vorgang gebunden sein");
  assert(quellenchecks.wirtschaftswocheRechtefallUnveraendert, "Suchvariante darf einen geparkten Auftrag ohne Herausgeberfreigabe nicht erneut starten");
  note("Fassungszuordnung und Rechte", "geprueft", "Amtliche Neufassung verarbeitet. WiWo-Altauftrag bleibt mit dem ursprünglichen Rechtebefund geparkt.");
  const { spitzenwertGoogle } = tagesbericht.dreitagesbeleg;
  const buch = tagesbericht.budgettage.find(b => b.tag === tagesbericht.tag);
  assert(spitzenwertGoogle <= 30 && tagesbericht.originalReservierungen <= 16);
  assert(buch.aufrufe === tagesbericht.httpAnfragen.modell && buch.aufrufe <= 300 && buch.abgerechnet_mikro_usd <= 2000000);
  tagesbericht.betriebsgrenzen = { spitzenwertGoogle, originalReservierungen: tagesbericht.originalReservierungen, modellaufrufe: buch.aufrufe };
  note("Anbietergrenzen und ursprüngliche Abruffälligkeit", "geprueft", `Google-Spitze ${spitzenwertGoogle}/30, Originale ${tagesbericht.originalReservierungen}/16, simulierte Modelle ${buch.aufrufe}/300.`);
  note("Gespeicherter Analysefehler im 17-Uhr-Fenster", "geprueft", "CAS blieb gesperrt. Diagnose blieb primär und der Modellzähler unverändert.");
  tagesbericht.beleggrenze = { stichtag, belegteVorphase, simulierteWorkerfenster: slots.length,
    nichtRekonstruiert: ["Vorbestand des UTC-Vortags", "vollständige Produktionsaufträge und Originalantworten"] };
  note("Belegte Tagesfenster und Produktleser", "geprueft", `${slots.length} Workerfenster, ${tagesCrons.length} Ausgabe-Crons, ${kundenausgaben.length} Lesezeitpunkte`);
  note("Daten- und Beleggrenze", "simulation", "Ein Vorphasenlauf ist durch die gespeicherte Betriebsquittung belegt. Originale, Antworten und fehlende Altauftragsdaten wurden nicht aus Production übernommen.");
  note("Ehrliche Morgenausgabe", "geprueft", `Abrufbar ${morgenstand?.abrufbar === true}, vollständig ${morgenstand?.vollstaendig === true}`);
}

module.exports = { stichtag, slots, cron, buero, pruefslot, seedGesperrteAnalyse, pruefeGesperrteAnalyse, abschluss };
