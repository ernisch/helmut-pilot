"use strict";

// Gezielte Nachladung der in Tagesordnungen genannten Drucksachen: reine Helfer.
// Kein Netz, keine DB, kein Modell.
const A = require("node:assert/strict");
const N = require("../lib/helmut/dip-terminnachladung");

// 1) Nummer aus der amtlichen PDF-Adresse
A.equal(N.nummerAusUrl("https://dserver.bundestag.de/btd/21/030/2103025.pdf"), "21/3025");
A.equal(N.nummerAusUrl("https://dserver.bundestag.de/btd/21/094/2109474.pdf"), "21/9474");
A.equal(N.nummerAusUrl("https://dserver.bundestag.de/btd/21/030/2103025.pdf?x=1"), null);
A.equal(N.nummerAusUrl("https://example.invalid/btd/21/030/2103025.pdf"), null, "nur dserver-Pfade");
A.equal(N.nummerAusUrl("https://dserver.bundestag.de/btd/21/030/3025.pdf"), null, "Praefix muss stimmen");

// 2) Nummern aus Terminstaenden (dedupliziert, Reihenfolge stabil)
const staende = [
  { stand: { meetings: [{ tops: [{ references: ["21/3025", "21/3248"] }, { references: ["21/3025"] }] }] } },
  { stand: { meetings: [{ tops: [{ references: ["21/6653", "kaputt"] }] }] } },
  { stand: null }
];
A.deepEqual(N.nummernAusStaenden(staende), ["21/3025", "21/3248", "21/6653"]);
A.deepEqual(N.nummernAusStaenden(null), []);

// 3) Bestand
const vorhanden = N.vorhandeneNummern(["https://dserver.bundestag.de/btd/21/094/2109474.pdf",
  "https://dserver.bundestag.de/btd/21/030/2103025.pdf", "https://example.invalid/x.pdf"]);
A.deepEqual([...vorhanden].sort(), ["21/3025", "21/9474"]);

// 4) Offene Nummern: Bestand raus, harte Obergrenze
A.deepEqual(N.offeneNummern(staende, vorhanden), ["21/3248", "21/6653"]);
A.equal(N.offeneNummern(staende, new Set(), 2).length, 2, "Obergrenze greift");
A.equal(N.offeneNummern(staende, new Set(), 0).length, 0, "0 = nichts nachladen");

// 5) DIP-Antwort: genau ein Dokument zur passenden Nummer, mit Vorgangsbezug
const antwort = (nummer, extra = {}) => ({ documents: [{ id: "283539", titel: "x",
  fundstelle: { pdf_url: `https://dserver.bundestag.de/btd/${nummer.slice(0, 2)}/030/21${nummer.split("/")[1].padStart(5, "0")}.pdf` },
  vorgangsbezug: [{ id: "328819" }], ...extra }] });
A.ok(N.pruefeAntwort(antwort("21/3025"), "21/3025"));
A.equal(N.pruefeAntwort(antwort("21/3025"), "21/3248"), null, "andere Nummer abgelehnt");
A.equal(N.pruefeAntwort({ documents: [...antwort("21/3025").documents, ...antwort("21/3025").documents] }, "21/3025"), null, "mehrdeutig abgelehnt");
A.equal(N.pruefeAntwort(antwort("21/3025", { vorgangsbezug: [] }), "21/3025"), null, "ohne Vorgang abgelehnt");
const zweiVorgaenge = [{ id: "328819", titel: "Erster Vorgang", vorgangstyp: "Gesetzgebung" },
  { id: "328820", titel: "Zweiter Vorgang", vorgangstyp: "Antrag" }];
const mehrfachGebunden = antwort("21/3025", { datum: "2026-11-28", dokumentart: "Drucksache", vorgangsbezug: zweiVorgaenge });
const original = N.pruefeAntwort(mehrfachGebunden, "21/3025");
A.deepEqual(original?.vorgangsbezug, zweiVorgaenge,
  "Ein amtlich eindeutig identifiziertes Dokument behält beide veröffentlichten Vorgangsbezüge");
const D = require("../lib/helmut/dip"), Q = require("../lib/helmut/dip-quellfelder");
const item = require("../lib/helmut/scheduler").dipDocToRawItem(D.normalizeDrucksache(original), { primary: true });
A.deepEqual(Q.lese(item)?.vorgangsbezug, zweiVorgaenge);
A.equal(D.normalizeDrucksache({ ...original, vorgangsbezug: [zweiVorgaenge[0], zweiVorgaenge[0]] }).dipQuellfelder, undefined);
A.deepEqual(require("../lib/helmut/parlamentsbelege-produkt").terminAnlaesse({ ...item,
  id: "synthetisch-dip-termin", parlamentsOriginalbelege: [{}] }, {}, new Date("2026-12-12T05:30:00Z")), []);
A.equal(N.pruefeAntwort(null, "21/3025"), null);

console.log("PASS 5 Nachlade-Helfer (Nummern, Bestand, Obergrenze, Antwortvertrag); nur lokal");
