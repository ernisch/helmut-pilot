"use strict";

// Automatische Fehlerdiagnose fuer den Bericht der lokalen Testumgebung.
// Reine Funktionen: lesen bericht.json (vom Pruefstand) und den Konsolenlauf-Text und erzeugen
// einen verstaendlichen Befund. Keine Raten ueber Production: es wird nur gesagt, was der Lauf
// belegt, und was er nicht belegen kann.

const UMGEBUNG = [
  [/Betriebssystem-Netzsperre/i, "Die Betriebssystem-Netzsperre ist nicht aktiv. Lauf nur ueber `node scripts/helmut-lokal.js lauf` starten."],
  [/Nur über scripts\/lokal\.js|lokaler-schutz-fehlt/i, "Der lokale Netzschutz fehlt. Lauf nur ueber `node scripts/helmut-lokal.js lauf` starten."],
  [/ECONNREFUSED|Isoliertes PostgREST nicht bereit|pg_isready|connection refused/i, "Datenbank oder PostgREST ist nicht erreichbar. `node scripts/helmut-lokal.js status`, danach `start` bzw. `reset`."],
  [/Kontrollierte Datenbankuhr fehlt|FAKETIME|faketime/i, "Die kontrollierte Datenbankuhr ist nicht verfuegbar. `node scripts/helmut-lokal.js werkzeuge` und `reset` ausfuehren."],
  [/Checkout ohne lokale Zugangsdaten/i, "Im Arbeitsverzeichnis liegen lokale Zugangsdateien (.env*). Der Pruefstand startet bewusst nicht; Dateien nicht ausgeben, Checkout ohne sie verwenden."],
  [/ERR_WORKER_OUT_OF_MEMORY/i, "Speichergrenze des Testworkers erreicht (Umgebung, nicht zwingend ein Produktfehler)."],
  [/ETIMEDOUT|Zeitgrenze|timeout/i, "Zeitgrenze ueberschritten. Rechnerlast pruefen; hoechstens ein erneuter Versuch, dann Ursache neu bewerten."]
];
const MIGRATION = /Migration im Prüfstand fehlgeschlagen \(([^)]+)\)/;

function klassifiziere(text) {
  const t = String(text || "");
  const m = MIGRATION.exec(t);
  if (m) return { art: "datenbank", hinweis: `Migration ${m[1]} laesst sich lokal nicht anwenden. Das ist ein Befund ueber Schema oder Migrationskette, kein Umgebungsfehler.` };
  for (const [muster, hinweis] of UMGEBUNG) if (muster.test(t)) return { art: "umgebung", hinweis };
  return { art: "produkt", hinweis: "Kein Umgebungsmuster erkannt: wahrscheinlich ein Verhaltensfehler im Produktcode oder im Szenario-Vertrag." };
}

function diagnose({ bericht, konsole = "", exitCode = null, echtMs = null, ki = null, stoerungen = null }) {
  const pruefungen = Array.isArray(bericht?.pruefungen) ? bericht.pruefungen : [];
  const fehl = pruefungen.filter(p => /fehlgeschlagen|offen|abgewiesen/i.test(p.status) && p.art !== "simulation");
  const erstfehler = fehl[0] || null;
  const ergebnis = exitCode === 0 ? bericht?.ergebnis || "unbekannt"
    : exitCode == null ? "unbekannt" : "fehlgeschlagen";
  const grundtext = [erstfehler?.beleg, erstfehler?.name, konsole.split("\n").filter(z => /Error|ERROR|assert|Assertion/.test(z)).slice(0, 3).join("\n")].filter(Boolean).join("\n");
  const providerStatus = ki?.providerFehler?.length ? `Azure antwortete mit HTTP ${ki.providerFehler.join(", ")}. ` : "";
  const antwortgruende = [...new Set((ki?.antwortbelege || []).flatMap(b => b.grund ? [b.grund] : []))];
  const azureBlocker = ki?.modus === "azure" && (ki.unbekannt ? `${providerStatus}Azure-Verbrauch ungeklärt. Reservierung und Einmalbeleg bleiben gebunden.${
    antwortgruende.length ? " " + antwortgruende.join(", ") + "." : ""}`
    : ki.budgetstopp ? "Der freigegebene Azure-Testbetrag reichte für die noch nötigen Aufrufe nicht aus." : null);
  const kl = ergebnis === "bestanden" ? null : azureBlocker ? { art: "umgebung", hinweis: azureBlocker }
    : klassifiziere(grundtext || konsole.slice(-2000));
  const tage = Array.isArray(bericht?.tage) ? bericht.tage : [];
  return {
    ergebnis, exitCode, echtMs,
    virtuelleLeerlaufzeitMs: bericht?.konfiguration?.lokaleZeitmessung?.virtuellerLeerlaufMs ?? null,
    geprueft: pruefungen.filter(p => /geprueft|bestanden/i.test(p.status)).length,
    auffaellig: fehl.length, gesamt: pruefungen.length,
    erstfehler: erstfehler ? { name: erstfehler.name, status: erstfehler.status, beleg: erstfehler.beleg } : null,
    klasse: kl?.art || null, empfehlung: kl?.hinweis || null,
    tage: tage.length,
    simuliert: pruefungen.filter(p => p.art === "simulation").map(p => p.name),
    ki: ki || null,
    stoerungen: stoerungen || null,
    netzsperreWiederholungen: Number((/\[netzsperre\] (\d+) Loopback-Wiederholung/.exec(konsole) || [])[1] || 0) + (konsole.match(/\[netzsperre\] psql-Wiederholung/g) || []).length
  };
}

function alsText(d, { variante, laufDir } = {}) {
  const z = [];
  z.push(`# HELMUT lokaler Lauf${variante ? " · " + variante : ""}`, "");
  z.push(`**Ergebnis: ${d.ergebnis.toUpperCase()}** — ${d.geprueft} von ${d.gesamt} Einzelpruefungen belegt, ${d.auffaellig} auffaellig.`);
  if (d.echtMs != null) z.push(`Reale Prüfdauer: ${(d.echtMs / 1000).toFixed(1)} s · virtueller Worker-Leerlauf: ${d.virtuelleLeerlaufzeitMs == null ? "unbekannt" : (d.virtuelleLeerlaufzeitMs / 1000).toFixed(1) + " s"}.`);
  if (d.erstfehler) {
    z.push("", "## Erstfehler", `- Pruefung: ${d.erstfehler.name} (${d.erstfehler.status})`, ...(d.erstfehler.beleg ? [`- Beleg: ${d.erstfehler.beleg}`] : []));
  }
  if (d.empfehlung) z.push("", "## Einordnung", `- Klasse: ${d.klasse}`, `- ${d.empfehlung}`);
  if (d.simuliert.length) z.push("", "## Nur simuliert (nicht mit Production gleichzusetzen)", ...d.simuliert.map(n => `- ${n}`));
  if (d.ki) {
    const inj = Object.entries(d.ki.injiziert || {}).map(([k, v]) => `${k}×${v}`).join(", ") || "keine";
    z.push("", "## KI", d.ki.modus === "azure"
      ? `- Modus: Azure-Testressource · Reservierte Modellversuche: ${d.ki.anfragen}`
      : `- Modus: simuliert (0 USD) · Modellaufrufe: ${d.ki.anfragen}`,
      ...(d.ki.modus === "azure" ? [
        `- Bestätigte Antworten: ${d.ki.bestaetigt} · ungeklärt: ${d.ki.unbekannt} · ungesendet: ${d.ki.nichtGesendet} · Phasen: ${d.ki.art.join(", ") || "keine"}`,
        `- Testbudget: ${d.ki.budgetMicroUsd / 1e6} USD · gebunden: ${d.ki.gebundenMicroUsd / 1e6} USD · bestätigte konservative Kosten: ${d.ki.bestaetigtMicroUsd / 1e6} USD`,
        ...(d.ki.budgetstopp ? ["- Ein weiterer Modellaufruf wurde vor dem Versand am Testbudget gestoppt."] : [])
      ] : []),
      `- Injizierte Fehler: ${inj}${d.ki.fehlerSpec ? ` (Angabe: ${d.ki.fehlerSpec})` : ""}`,
      ...(d.ki.tageslimit ? [`- Tageslimit des Kostenvertrags fuer diesen Lauf: ${d.ki.tageslimit} USD (Ablehnung entscheidet der Produktcode)`] : []));
    if (Object.keys(d.ki.injiziert || {}).length && d.ergebnis !== "bestanden")
      z.push("- Hinweis: Mit injizierten Fehlern ist ein FEHLSCHLAG des Szenario-Vertrags die sichtbare Auswirkung — der Erstfehler oben zeigt, welche Annahme des Produkts die Stoerung verletzt hat.");
  }
  if (d.stoerungen) {
    const b = d.stoerungen.beobachtungen || [];
    const schlecht = b.filter(x => x.ok === false).length;
    z.push("", "## Infrastruktur-Stoerungen",
      `- Geplant: ${(d.stoerungen.plan || []).map(p => `${p.art}@${p.ab}${p.slots ? "+" + p.slots : ""}`).join(", ")} · ausgefuehrt: ${d.stoerungen.ausfaelle} Ausfall/Ausfaelle, ${d.stoerungen.neustarts} Neustart(s)`,
      `- Waehrend der Stoerung: ${b.length} Slot(s) beobachtet, davon ${schlecht} mit ok=false${b.find(x => x.meldung) ? ` (z. B. ${b.find(x => x.meldung).meldung})` : ""}`,
      `- Erholung bis zur Morgenausgabe: ${d.ergebnis === "bestanden" ? "ja — der Szenario-Vertrag (vollstaendiger Morgen) ist erfuellt" : "NEIN — siehe Erstfehler"}`);
  }
  if (d.netzsperreWiederholungen) z.push("", `Hinweis: ${d.netzsperreWiederholungen} Loopback-Wiederholung(en) wegen sporadischer EPERM der macOS-Netzsperre (siehe Doku).`);
  if (laufDir) z.push("", `Belege: ${laufDir}`);
  return z.join("\n") + "\n";
}

module.exports = { diagnose, alsText, klassifiziere };
