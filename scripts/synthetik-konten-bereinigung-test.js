"use strict";
const assert = require("node:assert/strict");
const B = require("../lib/helmut/synthetik-konten-bereinigung");
const { main } = require("./synthetik-konten-entfernen");

const mk = () => ({
  users: [
    { id: "user-a", role: "admin", status: "aktiv" },
    { id: "user-c", role: "abgeordneter", status: "aktiv", politicianId: "pilotmandat" },
    { id: "user-s1", role: "abgeordneter", status: "deaktiviert", politicianId: "test-kohorte-synthetik-bt-001" },
    { id: "user-s2", role: "abgeordneter", status: "deaktiviert", politicianId: "test-kohorte-synthetik-bt-002" },
    { id: "user-s3", role: "abgeordneter", status: "aktiv", politicianId: "test-kohorte-synthetik-bt-003" },
    { id: "user-s4", role: "admin", status: "deaktiviert", politicianId: "test-kohorte-synthetik-bt-004" }
  ],
  sessions: [{ userId: "user-s1" }, { userId: "user-c" }],
  passwordTokens: [{ userId: "user-s2" }],
  assignments: [{ userId: "user-s1" }, { userId: "user-a" }]
});
const speicher = (store) => ({ readAuthStore: async () => structuredClone(store),
  mutateAuthStore: async (fn) => { fn(store); } });
const stumm = async (f) => { const l = console.log, e = console.error; console.log = console.error = () => {};
  try { return await f(); } finally { console.log = l; console.error = e; } };

(async () => {
  const p = B.plane(mk());
  assert.deepEqual(p.ids, ["user-s1", "user-s2"]); // aktive und Admin-Konten bleiben
  assert.equal(p.bleiben, 4);
  const s = B.entferne(mk(), p.ids);
  assert.deepEqual(s.users.map(u => u.id), ["user-a", "user-c", "user-s3", "user-s4"]);
  assert.deepEqual(s.sessions, [{ userId: "user-c" }]); assert.deepEqual(s.passwordTokens, []);
  assert.deepEqual(s.assignments, [{ userId: "user-a" }]);
  // Trockenlauf aendert nichts, auch nicht mit falscher Bestaetigung ohne --ausfuehren.
  let store = mk();
  assert.equal(await stumm(() => main([], {}, { storage: speicher(store) })), 0);
  assert.equal(store.users.length, 6);
  // Ausfuehren ohne Bestaetigung bricht ab.
  assert.equal(await stumm(() => main(["--ausfuehren"], {}, { storage: speicher(store) })), 2);
  assert.equal(store.users.length, 6);
  // Mit Bestaetigung wird genau die Auswahl entfernt.
  assert.equal(await stumm(() => main(["--ausfuehren"], { HELMUT_BESTAETIGUNG: "synthetik-konten-entfernen" },
    { storage: speicher(store) })), 0);
  assert.deepEqual(store.users.map(u => u.id), ["user-a", "user-c", "user-s3", "user-s4"]);
  console.log("PASS 5 Gruppen zur Bereinigung synthetischer Konten");
})().catch(e => { console.error(e); process.exitCode = 1; });
