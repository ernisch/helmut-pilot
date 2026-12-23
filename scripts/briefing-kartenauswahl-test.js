"use strict";
// Auswahl der drei Stand-Karten im Briefing. Anlass 23.12.2026: Zwei gleiche nachrangige Meldungen und ein
// Workshop verdrängten eine Abstimmung mit der höchsten Bewertung. Alle Texte sind erfunden.
const A = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "..", "client.js"), "utf8");
const funktion = name => {
  const start = source.indexOf(`function ${name}(`); A.ok(start >= 0, name);
  const ende = source.indexOf("\n}\n", start); return source.slice(start, ende + 3);
};
const sandbox = { URL, hstandText: t => String(t ?? "").trim(), hstandWhen: () => "",
  sourceHref: q => q?.url || "", hasPreciseSource: i => Boolean(i.url) };
const auswahl = vm.runInNewContext(["hstandHatInhalt", "hstandStandQuelle", "hstandStandAuswahl"].map(funktion).join("\n")
  + "\nhstandStandAuswahl", sandbox);
const karte = (id, finalScore, mehr = {}) => ({ id, finalScore, decision: "Beobachten", summary: `Text ${id}`,
  url: `https://beispiel.test/${id}`, ...mehr });
const nachrangig = (id, score, mehr) => karte(id, score, { decision: "Ignorieren", aktuellerInformationsbeleg: true, ...mehr });
const ids = items => Array.from(auswahl(items), i => i.id);
let n = 0; const test = (name, fn) => { fn(); n++; console.log("PASS", name); };

test("Relevantes steht vorn, die beste nachrangige neue Meldung auf Platz drei", () => {
  const gleich = { url: "https://beispiel.test/gleich", summary: "Derselbe Text" };
  A.deepEqual(ids([karte("abstimmung", 88), karte("pflege", 60), karte("kasse", 55),
    nachrangig("a", 30, gleich), nachrangig("b", 28, gleich), nachrangig("workshop", 6)]).slice(0, 3),
  ["abstimmung", "pflege", "a"]);
});
test("Eine relevante neue Meldung bleibt ganz vorn und braucht keinen Zusatzplatz", () => {
  A.deepEqual(ids([karte("alt1", 88), karte("alt2", 70), karte("neu", 45, { aktuellerInformationsbeleg: true }),
    nachrangig("klein", 30)]).slice(0, 3), ["neu", "alt1", "alt2"]);
});
test("Ohne relevanten Stand bleibt die nachrangige neue Meldung sichtbar", () => {
  A.deepEqual(ids([nachrangig("klein", 6), nachrangig("besser", 30)]), ["besser", "klein"]);
});
test("Nachrangige neue Meldungen füllen freie Plätze", () => {
  A.deepEqual(ids([nachrangig("a", 30), karte("stand", 60), nachrangig("b", 20), nachrangig("c", 10)]).slice(0, 3),
    ["stand", "a", "b"]);
});
test("Der höchstbewertete Vorgang bleibt auch neben drei relevanten neuen Meldungen sichtbar", () => {
  const neu = { aktuellerInformationsbeleg: true };
  A.deepEqual(ids([karte("alt", 88), karte("n1", 42, neu), karte("n2", 41, neu), karte("n3", 40, neu)]),
    ["n1", "n2", "alt", "n3"]);
});
test("Dieselbe Quelle mit anderem Text ist keine Doppelung", () => {
  const url = "https://beispiel.test/protokoll";
  A.deepEqual(ids([karte("x", 50, { url }), karte("y", 40, { url })]), ["x", "y"]);
});
test("Doppelte Karten behalten die höher bewertete, ohne Quelle, Inhalt oder Beleg keine Karte", () => {
  const g = { url: "https://beispiel.test/g", summary: "Gleich" };
  A.deepEqual(ids([karte("tief", 40, g), karte("hoch", 50, g), karte("ohneQuelle", 90, { url: "" }),
    karte("leer", 90, { summary: "" }), karte("ignoriert", 20, { decision: "Ignorieren" })]), ["hoch"]);
});
test("Fehlende Liste ergibt keine Karten, die Eingabe bleibt unverändert", () => {
  A.deepEqual(ids(undefined), []);
  const liste = Object.freeze([karte("a", 1), karte("b", 2)]); A.deepEqual(ids(liste), ["b", "a"]);
});
console.log(`${n}/8 Tests bestanden`);
