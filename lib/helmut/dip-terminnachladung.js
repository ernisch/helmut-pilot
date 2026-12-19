"use strict";

// GEZIELTE NACH-LADUNG DER IN TAGESORDNUNGEN GENANNTEN DRUCKSACHEN
// (Betreiberentscheidung 30.11.2026.)
//
// Befund: Die amtlichen Ausschuss-/Plenartagesordnungen verweisen auf Drucksachen,
// die aelter sind als das 21-Tage-Fenster des regulaeren DIP-Abrufs. Ohne diese
// Dokumente kann `terminAnlaesse` keinen belegten Tagesanlass bilden (es braucht
// Dokumentkennung + genau einen Vorgangsbezug). Gemessen am 30.11.2026: 7
// Referenzen in den aktuellen Tagesordnungen, 0 davon im Bestand.
//
// Dieses Modul ist REIN: es liest keine DB, ruft kein Netz und schreibt nichts.
// Es bestimmt hoechstens MAX noch fehlende Nummern und prueft die DIP-Antwort.
// Der Abruf selbst bleibt im bestehenden DIP-Pfad (Anbieter-/Zeit-/Lease-Grenzen).

const MAX = 8;
const NUMMER = /^\d{1,2}\/\d{1,7}$/;

// "https://dserver.bundestag.de/btd/21/030/2103025.pdf" -> "21/3025"
function nummerAusUrl(url) {
  const text = String(url || "");
  // Nur die amtliche DIP-Ablage zaehlt. Ein fremder Host mit gleichem Pfad ist
  // kein amtlicher Beleg (dieselbe Grenze wie bei den Termin-Originalen).
  if (!/^https:\/\/dserver\.bundestag\.de\//.test(text)) return null;
  const m = /\/btd\/(\d{2})\/(\d{3})\/(\d+)\.pdf$/.exec(text);
  if (!m) return null;
  const nr = m[3].slice(m[1].length);
  return /^\d{5,7}$/.test(nr) && nr.startsWith(m[2]) ? `${Number(m[1])}/${Number(nr)}` : null;
}

function drucksachenUrl(nummer) {
  if (!NUMMER.test(nummer)) return null;
  const [periode, nr] = nummer.split("/");
  const wp = periode.padStart(2, "0"), zahl = nr.padStart(5, "0");
  return `https://dserver.bundestag.de/btd/${wp}/${zahl.slice(0, 3)}/${wp}${zahl}.pdf`;
}

function referenzenAusStaenden(staende, jetzt) {
  const ausschuss = new Set(), plenum = new Set();
  const heute = require("./briefing-frische").berlinTagKey(jetzt);
  const zeit = new Date(jetzt).getTime();
  for (const eintrag of Array.isArray(staende) ? staende : []) {
    const stand = eintrag && eintrag.stand;
    for (const m of (stand && stand.meetings) || []) {
      for (const t of (m && m.tops) || []) {
        for (const r of (t && t.references) || []) {
          const nr = String(r || "").trim();
          if (NUMMER.test(nr)) ausschuss.add(nr);
        }
      }
    }
    const alter = zeit - Date.parse(stand?.retrievedAt);
    if (stand?.art === "plenum" && alter >= 0 && alter <= 86400000) {
      for (const d of stand.documents || []) {
        if (d.conflicts?.length || !d.meetings?.some(m => m.day >= heute)) continue;
        for (const nr of d.references || []) if (NUMMER.test(nr)) plenum.add(nr);
      }
    }
  }
  return { ausschuss, plenum };
}

// Alle in den gespeicherten Terminstaenden genannten Drucksachennummern.
function nummernAusStaenden(staende, jetzt = new Date()) {
  const { ausschuss, plenum } = referenzenAusStaenden(staende, jetzt);
  return [...new Set([...ausschuss, ...plenum])];
}

// Bestand: welche Nummern liegen bereits als /btd/-Dokument vor?
function vorhandeneNummern(urls) {
  const out = new Set();
  for (const url of Array.isArray(urls) ? urls : []) {
    const nr = nummerAusUrl(url);
    if (nr) out.add(nr);
  }
  return out;
}

// Reihenfolge bleibt stabil (Reihenfolge der Staende), harte Obergrenze.
function offeneNummern(staende, vorhanden, max = MAX, jetzt = new Date()) {
  const grenze = Number.isSafeInteger(max) && max >= 0 ? max : MAX;
  const bestand = vorhanden instanceof Set ? vorhanden : new Set();
  const { ausschuss, plenum } = referenzenAusStaenden(staende, jetzt);
  const geplant = [...new Set([...ausschuss, ...plenum])].filter(nr => !bestand.has(nr)).slice(0, grenze);
  // Bei vollem Limit soll ein aktueller Plenumsbeleg einen der vorhandenen
  // Plätze bekommen. Die Ausschussarbeit behält den übrigen Vorrang.
  if (grenze > 1 && geplant.length === grenze && !geplant.some(nr => plenum.has(nr))) {
    const offenesPlenum = [...plenum].find(nr => !bestand.has(nr));
    if (offenesPlenum) geplant[geplant.length - 1] = offenesPlenum;
  }
  return geplant;
}

// Die Dokumentnummer muss genau eine amtliche Drucksache identifizieren.
// Ihre veröffentlichten Vorgangsbezüge bleiben erhalten. Erst der Terminleser
// verlangt einen einzelnen Vorgang, bevor er einen Tagesanlass ableitet.
function pruefeAntwort(data, nummer, beiAblehnung) {
  function verwerfe(feld, grund, doc, reproduktion) {
    beiAblehnung?.(doc, require("./dip-quellfelder").diagnose("terminnachladung", feld, grund, reproduktion));
    return null;
  }
  if (!data || !Array.isArray(data.documents)) return verwerfe("antwort.documents", "liste-erwartet");
  if (data.documents.length !== 1)
    return verwerfe("antwort.documents", "genau-ein-dokument-erwartet", null, { laenge: data.documents.length });
  if (!NUMMER.test(String(nummer || ""))) return verwerfe("dokumentnummer", "nachladekennung-ungueltig");
  const doc = data.documents[0];
  if (!doc || typeof doc !== "object") return verwerfe("dokument", "objekt-erwartet", null);
  const pdf = doc.fundstelle && doc.fundstelle.pdf_url;
  if (nummerAusUrl(pdf) !== nummer) return verwerfe("fundstelle.pdf_url", "drucksachennummer-nicht-bestaetigt", doc);
  if (!Array.isArray(doc.vorgangsbezug)) return verwerfe("vorgangsbezug", "liste-erwartet", doc);
  if (!doc.vorgangsbezug.length) return verwerfe("vorgangsbezug", "vorgangsbezug-fehlt", doc, { laenge: 0 });
  return doc;
}

module.exports = { MAX, nummerAusUrl, drucksachenUrl, nummernAusStaenden, vorhandeneNummern, offeneNummern, pruefeAntwort };
