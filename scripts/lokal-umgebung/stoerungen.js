"use strict";

// Infrastruktur-Stoerungen fuer den lokalen Pruefstand: HELMUT_LOKAL_STOERUNG="art@HH:MM[+N],…"
//   db-ausfall@03:00+4   PostgREST (Supabase-API) faellt ab dem 03:00-Slot fuer 4 Slots aus
//   neustart@03:15       Worker-/App-Prozess verliert seinen Arbeitsspeicher (Neustart), DB bleibt
// Die Angaben beziehen sich auf die UTC-Slots des simulierten Tageskalenders.
// Ohne Variable tut dieses Modul nichts. Nicht simulierbar: siehe docs (CPU, Speicher des Cloud-Hosts).

function parse(spec) {
  if (!spec) return [];
  return String(spec).split(",").map(t => t.trim()).filter(Boolean).map(teil => {
    const m = /^(db-ausfall|neustart)@(\d{2}:\d{2})(?:\+(\d{1,3}))?$/.exec(teil);
    if (!m) throw new Error(`Stoerungsangabe ungueltig: ${teil} (erwartet art@HH:MM[+N], art: db-ausfall|neustart)`);
    return { art: m[1], ab: m[2], slots: m[3] ? Number(m[3]) : (m[1] === "db-ausfall" ? 1 : 0) };
  });
}

const plan = parse(process.env.HELMUT_LOKAL_STOERUNG);
const protokoll = { ausfaelle: 0, neustarts: 0, beobachtungen: [] };
let ausfallRest = 0, ausfallAktiv = false;

async function vorSlot({ tag, slot, db, neustartWorker, szenario = [] }) {
  const ergebnis = { aktiv: false };
  if (!plan.length && !szenario.length && !ausfallAktiv) return ergebnis;
  for (const s of [...plan, ...szenario.filter(e => e.tag === tag)]) {
    if (s.art === "neustart" && slot.zeit === s.ab && slot.worker) {
      const n = neustartWorker(); protokoll.neustarts++;
      console.error(`[stoerung] Serverneustart um ${slot.zeit}: ${n} Module verworfen`);
    }
    if (s.art === "db-ausfall" && slot.zeit === s.ab && !ausfallAktiv) {
      await db.unterbreche(); ausfallAktiv = true; ausfallRest = s.slots; protokoll.ausfaelle++;
      console.error(`[stoerung] Datenbank-API faellt aus ab ${slot.zeit} fuer ${s.slots} Slot(s)`);
    }
  }
  if (ausfallAktiv) {
    ergebnis.aktiv = true;
    if (ausfallRest-- <= 0) {
      ausfallAktiv = false; ergebnis.aktiv = false;
      await db.stelleWiederHer();
      console.error(`[stoerung] Datenbank-API wieder verfuegbar ab ${slot.zeit}`);
    }
  }
  return ergebnis;
}

// Was der Produktcode WAEHREND der Stoerung geliefert hat (ok/Grund je Slot) — ohne Inhalte.
function slotErgebnis(zeit, ok, grund) { protokoll.beobachtungen.push({ slot: zeit, ok, meldung: grund ? String(grund).slice(0, 160) : null }); }
function beobachte(zeit, fehler) { protokoll.beobachtungen.push({ slot: zeit, meldung: String(fehler.message).split("\n")[0].slice(0, 160) }); }

process.on("exit", () => {
  if (plan.length) {
    try { require("node:fs").writeFileSync((process.env.HELMUT_QUELLEN_PRUEFBERICHT || "stoerungen") + ".stoerungen.json", JSON.stringify({ plan, ...protokoll }, null, 2)); } catch { /* Bericht optional */ }
  }
});

module.exports = { parse, vorSlot, beobachte, slotErgebnis, protokoll };
