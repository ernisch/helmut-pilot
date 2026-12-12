"use strict";

// Helmut — Quellenarchitektur · EXTERNE fachliche Sollmenge: Zusammensetzung der Parlamente,
// auf die sich Paketanforderungen berufen.
//
// WARUM DIESE DATEI EXISTIERT
// ---------------------------
// Zwei Paketanforderungen waren zuvor **katalogrelativ** oder nur als Freitext begruendet:
//
//   1. "alle Fraktionen" (bund-basis) — die Sollmenge wurde aus dem Katalog abgeleitet und dann
//      gegen den Katalog geprueft. Dasselbe Fehlermuster wie bei den Ausschuessen (23 statt 24).
//      Gemessen wurde "8 von 8"; der Katalog fuehrte aber FDP, BSW und SSW als Fraktionen mit,
//      obwohl FDP und BSW im 21. Bundestag ueberhaupt nicht vertreten sind und der SSW mit einem
//      Mandat keinen Fraktionsstatus hat. Fachlich richtig sind **5 Fraktionen**.
//   2. "fachlich nicht anwendbar" (die-linke-brandenburg) — die Begruendung stand nur als
//      Freitext im Anforderungsobjekt. Sie war damit nicht ueberpruefbar: niemand haette
//      gemerkt, wenn eine echte Quellenluecke als "nicht anwendbar" getarnt worden waere.
//
// Diese Datei liefert fuer beides eine PRUEFBARE Grundlage: welche Fraktionen und Gruppen ein
// Parlament in einer Wahlperiode tatsaechlich hat. Sie wird NICHT aus dem Katalog abgeleitet;
// der Katalog und die Paketanforderungen werden gegen sie geprueft.
//
// REINE DATEN. Kein Netz, keine KI, kein Storage-Zugriff. Die Datei wird NICHT automatisch
// aktualisiert: ein Wahlperiodenwechsel ist eine bewusste, belegpflichtige Pflege (und macht die
// Pruefungen bis dahin rot — das ist gewollt).

// --- Bundestag, 21. Wahlperiode ---------------------------------------------
// Grundlage: amtliche Sitzverteilung des 21. Deutschen Bundestages (630 Sitze) —
//   bundestag.de/parlament/plenum/sitzverteilung
//   bundestag.de/dokumente/textarchiv/2025/kw09-wahlergebnis-1049580
//     ("CDU/CSU wird staerkste Fraktion im neuen Bundestag")
// CDU 164 + CSU 44 = 208 · AfD 152 · SPD 120 · Buendnis 90/Die Gruenen 85 · Die Linke 64 ·
// SSW 1 = 630. Die Sitzzahlen sind der Stand der Konstituierung; Fraktionswechsel aendern sie,
// nicht aber die Menge der Fraktionen — deshalb ist `sitze` nur dokumentarisch und wird NICHT
// als Zusicherung geprueft.
const BUNDESTAG_21 = Object.freeze({
  parlament: "bundestag",
  name: "Deutscher Bundestag",
  wahlperiode: 21,
  // Die darunterliegenden historischen Sitzzahlen bleiben zur Nachvollziehbarkeit
  // erhalten. Aktuelle Fraktionszugehörigkeit und Partei sind NICHT dasselbe.
  stand: "2025-03-25",
  aktuellerStand: Object.freeze({
    geprueftAm: "2026-11-06", beleg: "https://www.bundestag.de/static/appdata/sitzplan/data.json",
    entdecktAuf: "https://www.bundestag.de/parlament/plenum/sitzverteilung",
    sitze: 630, fraktionen: Object.freeze({ "cdu-csu": 208, afd: 150, spd: 120, gruene: 85, linke: 64 }),
    fraktionslos: 3,
    hinweis: "Die amtliche Sitzplan-Gruppierung belegt Fraktionszugehörigkeit, keine Parteimitgliedschaften der drei Fraktionslosen. Keine individuelle Zuordnung abgeleitet."
  }),
  sitze: 630,
  grundlage: "Amtliche Sitzverteilung des 21. Deutschen Bundestages (630 Sitze)",
  belege: Object.freeze([
    "bundestag.de/parlament/plenum/sitzverteilung",
    "bundestag.de/dokumente/textarchiv/2025/kw09-wahlergebnis-1049580"
  ]),
  // Parlamentarische Zusammenschluesse MIT Fraktionsstatus. Die Bezeichnungen sind die
  // Plenarbezeichnungen der amtlichen Sitzverteilung.
  fraktionen: Object.freeze([
    { key: "cdu-csu", name: "CDU/CSU", typ: "fraktion", sitze: 208, beleg: "Sitzverteilung 21. WP (CDU 164 + CSU 44)" },
    { key: "afd", name: "AfD", typ: "fraktion", sitze: 152, beleg: "Sitzverteilung 21. WP" },
    { key: "spd", name: "SPD", typ: "fraktion", sitze: 120, beleg: "Sitzverteilung 21. WP" },
    { key: "gruene", name: "Bündnis 90/Die Grünen", typ: "fraktion", sitze: 85, beleg: "Sitzverteilung 21. WP" },
    { key: "linke", name: "Die Linke", typ: "fraktion", sitze: 64, beleg: "Sitzverteilung 21. WP" }
  ]),
  // Mandate OHNE Fraktionsstatus. Bewusst getrennt gefuehrt, damit sie nicht versehentlich in
  // die Fraktionszaehlung geraten (genau das war der Fehler der Alt-Zaehlung "8 von 8").
  ohneFraktionsstatus: Object.freeze([
    {
      key: "ssw", name: "SSW (Südschleswigscher Wählerverband)", typ: "ohne_fraktionsstatus", sitze: 1,
      grund: "Ein Mandat. Als Partei der daenischen und friesischen Minderheit von der Fuenf-Prozent-Huerde befreit, aber mit einem Sitz ohne Fraktionsstatus.",
      beleg: "Sitzverteilung 21. WP (1 Sitz SSW)"
    }
  ]),
  // Parteien, die im 21. Bundestag NICHT vertreten sind. Fuer Negativkontrollen: ein
  // Katalogeintrag, der eine dieser Parteien als Fraktion fuehrt, ist ein Befund.
  nichtVertreten: Object.freeze([
    { key: "fdp", name: "FDP", ergebnis: "4,3 %", grund: "Fuenf-Prozent-Huerde nicht erreicht", beleg: "bundestag.de/dokumente/textarchiv/2025/kw09-wahlergebnis-1049580" },
    { key: "bsw", name: "BSW", ergebnis: "4,97 %", grund: "Fuenf-Prozent-Huerde nicht erreicht", beleg: "bundestag.de/dokumente/textarchiv/2025/kw09-wahlergebnis-1049580" }
  ]),
  // Gruppen (Zusammenschluesse ohne Fraktionsstatus nach § 10 Abs. 4 GO-BT) existieren in der
  // 21. WP nicht: die Sitzverteilung weist alle 630 Sitze den 5 Fraktionen und EINEM
  // SSW-Mandat zu. Ein einzelnes Mandat kann keine Gruppe bilden. Abgeleitet aus der
  // Sitzverteilung, nicht separat zitiert — deshalb ausdruecklich als Ableitung markiert.
  gruppen: Object.freeze([]),
  gruppenAbleitung: "Aus der Sitzverteilung abgeleitet: 208+152+120+85+64 Fraktionssitze + 1 SSW-Mandat = 630. Fuer eine Gruppe bleibt kein Mandat uebrig."
});

// Abgeordnetenhaus Berlin, 20. Wahlperiode. Die Sitzstärken stammen aus
// der Fraktionsübersicht und bezeichnen den geprüften Fraktionsstand.
const BERLIN_FRAKTIONEN_BELEG = "https://www.parlament-berlin.de/das-parlament/fraktionen";
const LANDTAG_BERLIN_20 = Object.freeze({
  parlament: "landtag-berlin",
  name: "Abgeordnetenhaus von Berlin",
  wahlperiode: 20,
  wahltag: "2026-09-20",
  sitze: 153,
  grundlage: "Amtliches Endergebnis vom 12.10.2026 und Fraktionsübersicht des Abgeordnetenhauses",
  belege: Object.freeze([
    "https://www.wahlen-berlin.de/wahlen/BE2026/Afspraes/agh/ergebnisse.html",
    BERLIN_FRAKTIONEN_BELEG
  ]),
  aktuellerStand: Object.freeze({
    geprueftAm: "2026-12-12", beleg: BERLIN_FRAKTIONEN_BELEG, fraktionslos: 2,
    fraktionsloseParteizugehoerigkeitOffen: true,
    hinweis: "Die Übersichtsseite belegt zwei fraktionslose Sitze. Parteizugehörigkeiten lassen sich daraus nicht ableiten."
  }),
  fraktionen: Object.freeze([
    { key: "linke", name: "Die Linke", typ: "fraktion", sitze: 43, beleg: BERLIN_FRAKTIONEN_BELEG },
    { key: "cdu", name: "CDU", typ: "fraktion", sitze: 33, beleg: BERLIN_FRAKTIONEN_BELEG },
    { key: "afd", name: "AfD", typ: "fraktion", sitze: 29, beleg: BERLIN_FRAKTIONEN_BELEG },
    { key: "gruene", name: "Bündnis 90/Die Grünen", typ: "fraktion", sitze: 25, beleg: BERLIN_FRAKTIONEN_BELEG },
    { key: "spd", name: "SPD", typ: "fraktion", sitze: 21, beleg: BERLIN_FRAKTIONEN_BELEG }
  ]),
  ohneFraktionsstatus: Object.freeze([]),
  nichtVertreten: Object.freeze([]),
  gruppen: Object.freeze([]),
  gruppenAbleitung: "Die amtliche Übersicht ordnet alle 153 Sitze den fünf Fraktionen und zwei fraktionslosen Sitzen zu."
});

// --- Landtag Brandenburg, 8. Wahlperiode -------------------------------------
// Grundlage: amtliches Endergebnis der Landtagswahl vom 22.09.2024 (Landeswahlleiterin) und
// das Handbuch des Landtags fuer die 8. Wahlperiode.
//   wahlen.brandenburg.de/wahlen/de/pressemitteilungen/detail/~07-10-2024-endgueltiges-ergebnis-ltw-24
//   landtag.brandenburg.de/media_fast/6/Handbuch_lang_Inhalt_2025-web.pdf
//     ("Landtag Brandenburg Namen – Daten – Fakten 8. Wahlperiode 2024 – 2029")
// Konstituierung: SPD 32 · AfD 30 · BSW 14 · CDU 12 = 88. Alle weiteren Landeslisten blieben
// unberuecksichtigt, weil sie weder die Fuenf-Prozent-Huerde ueberwanden noch ein Direktmandat
// gewannen — darunter Die Linke und Bündnis 90/Die Grünen.
const LANDTAG_BRANDENBURG_8 = Object.freeze({
  parlament: "landtag-brandenburg",
  name: "Landtag Brandenburg",
  wahlperiode: 8,
  zeitraum: "2024–2029",
  wahltag: "2024-09-22",
  sitze: 88,
  grundlage: "Amtliches Endergebnis der Landtagswahl 22.09.2024 + Landtagshandbuch 8. Wahlperiode",
  belege: Object.freeze([
    "wahlen.brandenburg.de/wahlen/de/pressemitteilungen/detail/~07-10-2024-endgueltiges-ergebnis-ltw-24",
    "landtag.brandenburg.de/media_fast/6/Handbuch_lang_Inhalt_2025-web.pdf"
  ]),
  fraktionen: Object.freeze([
    { key: "spd", name: "SPD", typ: "fraktion", sitze: 32, beleg: "Endergebnis LTW 2024 / Landtagshandbuch 8. WP" },
    { key: "afd", name: "AfD", typ: "fraktion", sitze: 30, beleg: "Endergebnis LTW 2024 / Landtagshandbuch 8. WP" },
    { key: "bsw", name: "BSW", typ: "fraktion", sitze: 14, beleg: "Endergebnis LTW 2024 / Landtagshandbuch 8. WP" },
    { key: "cdu", name: "CDU", typ: "fraktion", sitze: 12, beleg: "Endergebnis LTW 2024 / Landtagshandbuch 8. WP" }
  ]),
  ohneFraktionsstatus: Object.freeze([]),
  nichtVertreten: Object.freeze([
    {
      key: "linke", name: "Die Linke", ergebnis: "unter 5 %, kein Direktmandat",
      grund: "Alle weiteren Landeslisten blieben unberuecksichtigt, weil sie weder die Fuenf-Prozent-Huerde ueberwanden noch ein Direktmandat gewannen.",
      beleg: "wahlen.brandenburg.de — Endgueltiges Ergebnis LTW 24"
    },
    {
      key: "gruene", name: "Bündnis 90/Die Grünen", ergebnis: "4,13 % der Zweitstimmen, kein Direktmandat",
      grund: "Die Landesliste wurde bei der Sitzverteilung nicht berücksichtigt. Die Partei errang kein Wahlkreismandat.",
      beleg: "https://wahlen.brandenburg.de/wahlen/de/pressemitteilungen/detail/~07-10-2024-endgueltiges-ergebnis-ltw-24"
    }
  ]),
  gruppen: Object.freeze([]),
  gruppenAbleitung: "Keine Gruppe im Konstituierungsstand; das Landtagshandbuch der 8. WP fuehrt vier Fraktionen.",
  // Ehrlicher Hinweis: nach Fraktionsaustritten (Januar 2026) gibt es fraktionslose Abgeordnete.
  // Das aendert die MENGE der Fraktionen nicht und ist fuer die Paketanforderung ohne Belang.
  hinweis: "Nach Fraktionsaustritten im Januar 2026 verschieben sich Fraktionsstaerken und es gibt fraktionslose Abgeordnete; die Menge der Fraktionen (4) bleibt unveraendert."
});

const PARLAMENTE = Object.freeze({
  "bundestag": BUNDESTAG_21,
  "landtag-berlin": LANDTAG_BERLIN_20,
  "landtag-brandenburg": LANDTAG_BRANDENBURG_8
});

function parlament(key) {
  return PARLAMENTE[String(key || "")] || null;
}

// Hat die Partei in diesem Parlament/dieser Wahlperiode eine Fraktion?
// Liefert { bekannt, hatFraktion, hatMandate, eintrag } — `bekannt: false`, wenn das Parlament
// oder die Wahlperiode nicht hinterlegt ist (dann darf NICHTS daraus geschlossen werden).
function fraktionsLage({ parlament: pKey, wahlperiode, partei } = {}) {
  const p = parlament(pKey);
  if (!p) return { bekannt: false, grund: `Parlament '${pKey}' nicht hinterlegt` };
  if (Number(wahlperiode) !== Number(p.wahlperiode)) {
    return { bekannt: false, grund: `Wahlperiode ${wahlperiode} weicht von der hinterlegten (${p.wahlperiode}) ab` };
  }
  const key = String(partei || "").toLowerCase();
  const fraktion = p.fraktionen.find((f) => f.key === key) || null;
  const gruppe = p.gruppen.find((g) => g.key === key) || null;
  const ohne = p.ohneFraktionsstatus.find((o) => o.key === key) || null;
  const nicht = p.nichtVertreten.find((n) => n.key === key) || null;
  const eintrag = fraktion || gruppe || ohne || nicht || null;
  if (!eintrag && p.aktuellerStand?.fraktionsloseParteizugehoerigkeitOffen === true) {
    return { bekannt: false, grund: `Parteizugehörigkeit der fraktionslosen Sitze in ${p.name} ungeklärt` };
  }
  return {
    bekannt: true,
    parlament: p.parlament,
    parlamentName: p.name,
    wahlperiode: p.wahlperiode,
    hatFraktion: !!fraktion,
    hatGruppe: !!gruppe,
    hatMandate: !!fraktion || !!gruppe || !!ohne,
    nichtVertreten: !!nicht,
    eintrag,
    belege: p.belege
  };
}

// Selbstschutz der Sollmengen: Anzahl, Eindeutigkeit, Typen, Belege, Widerspruchsfreiheit.
function validateSollmenge() {
  const fehler = [];
  for (const p of Object.values(PARLAMENTE)) {
    const alle = [...p.fraktionen, ...p.gruppen, ...p.ohneFraktionsstatus];
    const keys = alle.map((e) => e.key);
    if (new Set(keys).size !== keys.length) fehler.push(`${p.parlament}: doppelte Kennung`);
    const namen = p.fraktionen.map((f) => f.name);
    if (new Set(namen).size !== namen.length) fehler.push(`${p.parlament}: doppelte Fraktionsbezeichnung`);
    if (!Number.isInteger(p.wahlperiode) || p.wahlperiode <= 0) fehler.push(`${p.parlament}: ungueltige Wahlperiode`);
    if (!Array.isArray(p.belege) || p.belege.length < 1) fehler.push(`${p.parlament}: kein Beleg`);
    for (const f of p.fraktionen) {
      if (f.typ !== "fraktion") fehler.push(`${p.parlament}/${f.key}: typ muss 'fraktion' sein`);
      if (!f.key || !/^[a-z0-9-]+$/.test(f.key)) fehler.push(`${p.parlament}/${f.key}: ungueltige Kennung`);
      if (!f.name || !f.beleg) fehler.push(`${p.parlament}/${f.key}: Bezeichnung oder Beleg fehlt`);
    }
    for (const g of p.gruppen) {
      if (g.typ !== "gruppe") fehler.push(`${p.parlament}/${g.key}: typ muss 'gruppe' sein`);
    }
    // Widerspruchsfreiheit: eine Partei kann nicht gleichzeitig Fraktion und nicht vertreten sein.
    for (const n of p.nichtVertreten) {
      if (p.fraktionen.some((f) => f.key === n.key)) fehler.push(`${p.parlament}/${n.key}: als Fraktion UND als nicht vertreten gefuehrt`);
      if (p.gruppen.some((g) => g.key === n.key)) fehler.push(`${p.parlament}/${n.key}: als Gruppe UND als nicht vertreten gefuehrt`);
      if (p.ohneFraktionsstatus.some((o) => o.key === n.key)) fehler.push(`${p.parlament}/${n.key}: ohne Fraktionsstatus UND nicht vertreten`);
      if (!n.beleg || !n.grund) fehler.push(`${p.parlament}/${n.key}: Beleg oder Grund fehlt`);
    }
    for (const o of p.ohneFraktionsstatus) {
      if (o.typ !== "ohne_fraktionsstatus") fehler.push(`${p.parlament}/${o.key}: typ muss 'ohne_fraktionsstatus' sein`);
      if (!o.grund || !o.beleg) fehler.push(`${p.parlament}/${o.key}: Grund oder Beleg fehlt`);
    }
    if (!p.gruppen.length && !p.gruppenAbleitung) fehler.push(`${p.parlament}: leere Gruppenliste ohne Ableitungsbegruendung`);
  }
  return { ok: fehler.length === 0, fehler };
}

// Vergleich einer IST-Menge (aus dem Quellenkatalog) gegen die Fraktions-Sollmenge EINES
// Parlaments. `ist`: [{ key, name, typ }]. Eine Umbenennung erscheint als `abweichenderName`,
// ein falsch typisierter Eintrag als `abweichenderTyp` — nie als bloßer Zahlengleichstand.
function vergleicheFraktionen(pKey, ist = []) {
  const p = parlament(pKey);
  if (!p) return { bekannt: false, vollstaendig: false, grund: `Parlament '${pKey}' nicht hinterlegt` };
  const istListe = (Array.isArray(ist) ? ist : []).filter(Boolean);
  const sollByKey = new Map(p.fraktionen.map((f) => [f.key, f]));
  const istByKey = new Map();
  const doppelt = [];
  for (const e of istListe) {
    const k = String(e.key || "");
    if (istByKey.has(k)) doppelt.push(k);
    else istByKey.set(k, e);
  }
  const fehlend = p.fraktionen.filter((f) => !istByKey.has(f.key)).map((f) => ({ key: f.key, name: f.name, typ: f.typ }));
  const unbekannt = [...istByKey.values()]
    .filter((e) => !sollByKey.has(String(e.key || "")))
    .map((e) => {
      const k = String(e.key || "");
      return {
        key: k, name: String(e.name || ""),
        nichtVertreten: p.nichtVertreten.find((n) => n.key === k) || null,
        ohneFraktionsstatus: p.ohneFraktionsstatus.find((o) => o.key === k) || null
      };
    });
  const abweichenderName = [...istByKey.values()]
    .filter((e) => sollByKey.has(String(e.key || "")))
    .filter((e) => !nameEnthaeltBezeichnung(String(e.name || ""), sollByKey.get(String(e.key || "")).name))
    .map((e) => ({ key: String(e.key || ""), ist: String(e.name || ""), soll: sollByKey.get(String(e.key || "")).name }));
  const abweichenderTyp = [...istByKey.values()]
    .filter((e) => sollByKey.has(String(e.key || "")))
    .filter((e) => String(e.typ || "fraktion") !== sollByKey.get(String(e.key || "")).typ)
    .map((e) => ({ key: String(e.key || ""), ist: String(e.typ || ""), soll: sollByKey.get(String(e.key || "")).typ }));
  return {
    bekannt: true,
    parlament: p.parlament,
    wahlperiode: p.wahlperiode,
    soll: p.fraktionen.length,
    ist: istByKey.size,
    fehlend, unbekannt, abweichenderName, abweichenderTyp, doppelt,
    vollstaendig: fehlend.length === 0 && unbekannt.length === 0
      && abweichenderName.length === 0 && abweichenderTyp.length === 0 && doppelt.length === 0
  };
}

// Traegt die Quellenbezeichnung die amtliche Bezeichnung? Umlautgefaltet und ohne
// Trennzeichen-Rauschen, damit "Linksfraktion" fuer "Die Linke" NICHT als Treffer gilt, aber
// "SPD-Fraktion" fuer "SPD" schon. Bewusst streng: eine Umbenennung soll auffallen.
function nameEnthaeltBezeichnung(quellenname, amtlich) {
  const fold = (v) => String(v || "").toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  const q = fold(quellenname);
  const a = fold(amtlich);
  if (!q || !a) return false;
  if (q.includes(a)) return true;
  // Mehrteilige amtliche Bezeichnungen: jeder tragende Bestandteil muss vorkommen
  // ("buendnis 90 die gruenen" -> "gruene fraktion" traegt "gruenen" nicht wortgleich).
  const teile = a.split(" ").filter((t) => t.length >= 4);
  return teile.length > 1 && teile.every((t) => q.includes(t.slice(0, Math.max(4, t.length - 1))));
}

module.exports = {
  BUNDESTAG_21,
  LANDTAG_BERLIN_20,
  LANDTAG_BRANDENBURG_8,
  PARLAMENTE,
  parlament,
  fraktionsLage,
  validateSollmenge,
  vergleicheFraktionen,
  nameEnthaeltBezeichnung
};
