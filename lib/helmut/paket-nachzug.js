"use strict";

// Automatischer Paketnachzug im Quellenarbeitsfenster (05.12.2026)
// =============================================================================
// BEFUND. Ein Morgenpaket, das wegen fehlender Nachlieferung strukturell
// unvollstaendig gespeichert wurde, wurde spaeter NICHT automatisch aufgewertet.
// Erst der naechste Morgenlauf (oder manuelles Eingreifen) schloss die Luecke —
// eine erfolgreiche Nachlieferung blieb fuer den Kunden bis zum Folgetag unsichtbar.
//
// DIESER SCHRITT ist KEIN paralleles System. Er laeuft ausschliesslich im
// bestehenden Hetzner-Quellenfenster NACH erledigter Arbeit und nutzt den
// vorhandenen bedingten Paketspeicher (`morgenversorgung.speicherePaket` ->
// `briefing-speicher.materialisiere`, CAS `ergaenzeUnvollstaendigesBriefing`).
// Keine zweite Ablage, kein neues Schreibrecht, keine KI: `buildV3Briefing` und
// die `cacheOnly`-Lage sind reine Lese-Transformationen.
//
// GRENZEN. Nur aktive Mandate, nur ein vorhandenes Tagespaket, nur strukturell
// unvollstaendige Pakete (nur die kann der CAS aufwerten; ein vollstaendiges Paket
// wird nie ueberschrieben), gleicher Berlin-Tag (erzwingt `speicherePaket`),
// harte Zeitgrenze je Lauf. Kein Push, keine neue Frischequittung.
//
// Alles, was DB/Server beruehrt, ist injizierbar — so bleibt die Ablauflogik
// offline pruefbar, ohne echte Datenbank und ohne Modell.

const { berlinTagKey } = require("./briefing-frische");

async function nachziehen({
  jetztMs = Date.now(), deadlineMs = 45000, quellenBis = null,
  ladeProfile, lesePaket, speicherePaket, buildBriefing, buildLage,
  storage, now = () => new Date(jetztMs), deps = {}
} = {}) {
  const bilan = { ok: true, tag: berlinTagKey(now()), geprueft: 0, unvollstaendig: 0,
    aufgewertet: 0, offen: 0, uebersprungen: 0, abgebrochen: null, gruende: {} };
  // Die drei Ausstiegspfade (Build-Fehler, unveraendert, CAS/Schreibfehler) waren
  // bisher nicht unterscheidbar. Genau diese Zaehler machen den Lauf belegbar.
  const zaehle = grund => { bilan.gruende[grund] = (bilan.gruende[grund] || 0) + 1; };
  const B = require("./briefing-speicher");
  const lade = ladeProfile || (() => require("./storage").listFullProfiles());
  const speicher = storage || require("./storage");
  const lesen = lesePaket || (({ userId, tag, profile }) => B.lese({ userId, day: tag, profile, storage: speicher }));
  const speichern = speicherePaket || ((args) => require("./morgenversorgung").speicherePaket(args));
  const bauen = buildBriefing || ((profile, id, opts) => require("../../server").__buildV3Briefing(profile, id, opts));
  const lageBauen = buildLage || ((profile, opts) => require("../../server").__buildLageBriefing(profile, opts));
  const istAktiv = deps.isActiveMandate || require("./tenant-context").isActiveMandate;

  let profile;
  try { profile = await lade(); }
  catch (_) { return { ...bilan, ok: false, grund: "profile-nicht-lesbar" }; }

  const tag = berlinTagKey(now());
  if (!tag) return { ...bilan, ok: false, grund: "tag-unbekannt" };
  bilan.tag = tag;

  for (const p of (Array.isArray(profile) ? profile : [])) {
    if (!p || !p.id || !istAktiv(p)) continue;
    if (Date.now() >= jetztMs + deadlineMs) { bilan.abgebrochen = "zeitbudget"; break; }
    bilan.geprueft += 1;
    let row;
    try { row = await lesen({ userId: p.id, tag, profile: p }); }
    catch (_) { bilan.uebersprungen += 1; continue; }
    if (!row || !row.payload) { bilan.uebersprungen += 1; continue; }
    // Nur strukturell unvollstaendige Pakete sind per CAS aufwertbar. Ein
    // vollstaendiges Paket darf dieser Nachzug nie ersetzen.
    let strukturell;
    try {
      strukturell = B.pruefeInhalt(row.payload.briefing, row.payload.lage, row.payload.lageAnsicht)
        .strukturellVollstaendig === true;
    } catch (_) { strukturell = false; }
    if (strukturell) { bilan.uebersprungen += 1; continue; }
    bilan.unvollstaendig += 1;
    try {
      const briefing = await bauen(p, p.id, { quellenBis });
      if (!briefing || briefing.reason === "store-error" || briefing.reason === "v3-store-disabled") {
        bilan.offen += 1; zaehle(briefing?.reason || "build-leer"); continue;
      }
      // Die cacheOnly-Lage kann ein ungebundenes Shell liefern (kein Cache-Treffer:
      // `available`/`fromCache` gesetzt, aber leere Absaetze). Ein solches Shell darf
      // NICHT weitergereicht werden: der Speicher setzt dann den vorhandenen, gueltigen
      // Lagetext auf null und blockiert zu Recht mit `BRIEFING_VOLLTEXT_ERHALT`.
      // Ist der vorhandene Lagetext unveraendert gueltig UND das Paket besitzt eine
      // daran gebundene Ansicht, wird genau diese bestehende Bindung wiederverwendet —
      // kein Alttext unter neuem Quellenkontext, da Quellenbindung und Hashes gleich bleiben.
      let lageAnsicht = await lageBauen(p, { politicianId: p.id, cacheOnly: true, quellenBis }).catch(() => null);
      const lageKontext = { userId: p.id, tag, profile: p, now: now() };
      const lageText = row.payload.lage;
      const ansichtGebunden = a => a != null && B.lageAnsichtGebunden(lageText, a, lageKontext);
      if (!ansichtGebunden(lageAnsicht))
        lageAnsicht = ansichtGebunden(row.payload.lageAnsicht) ? row.payload.lageAnsicht : undefined;
      const paket = await speichern({ profile: p, userId: p.id, briefing, lageAnsicht,
        storage: speicher, tag, now: now() });
      if (paket?.beleg?.vollstaendig === true) bilan.aufgewertet += 1;
      else { bilan.offen += 1; zaehle(paket?.beleg?.unveraendert === true ? "unveraendert" : "nicht-vollstaendig"); }
    } catch (error) {
      // CAS verweigert (z. B. Rueckstand, Volltextschutz) oder Schreibfehler: ehrlich
      // als offen zaehlen, nichts behaupten. Der Grundcode bleibt nachvollziehbar.
      bilan.offen += 1;
      zaehle(error?.code === "BRIEFING_VOLLTEXT_ERHALT" ? "volltextschutz"
        : String(error?.code || error?.message || "speicher-fehler").slice(0, 80));
    }
  }
  return bilan;
}

module.exports = { nachziehen };
