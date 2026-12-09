"use strict";
// Bereinigung der synthetischen Testkonten (500er-Tests, 09.12.2026). Reine Funktionen ohne IO:
// Auswahl und Entfernung arbeiten auf einem Auth-Store-Objekt. Geschrieben wird nur ueber den
// bedingten Schreibweg des Aufrufers (mutateAuthStore, Compare-and-Set).
const PRAEFIX = "test-kohorte-synthetik-";

function istSynthetischesKonto(user) {
  if (!user || typeof user !== "object") return false;
  const kennung = String(user.politicianId || "").startsWith(PRAEFIX) || String(user.id || "").startsWith(PRAEFIX);
  // Nur bereits deaktivierte Nicht-Administratoren; alles andere bleibt unangetastet.
  return kennung && user.status === "deaktiviert" && user.role !== "admin";
}

function plane(store) {
  const users = Array.isArray(store?.users) ? store.users : [];
  const ids = users.filter(istSynthetischesKonto).map(user => user.id);
  return { ids, gesamt: users.length, bleiben: users.length - ids.length };
}

function entferne(store, ids) {
  const weg = new Set(ids);
  store.users = (store.users || []).filter(entry => !weg.has(entry.id));
  for (const feld of ["sessions", "passwordTokens", "assignments"])
    store[feld] = (store[feld] || []).filter(entry => !weg.has(entry.userId));
  return store;
}

module.exports = { PRAEFIX, istSynthetischesKonto, plane, entferne };
