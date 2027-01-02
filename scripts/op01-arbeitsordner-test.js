"use strict";

// OP 01: Die Wiederherstellungsprobe darf nur in einem verschluesselten Image auf der externen SSD
// arbeiten. Alle Auskuenfte von macOS sind erfunden; es wird nichts eingehaengt oder wiederhergestellt.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ssdArbeitsordner } = require("./op01-sicherung");

const wurzel = fs.mkdtempSync(path.join(fs.realpathSync("/tmp"), "o1-"));
const ziel = path.join(wurzel, "arbeit");
fs.mkdirSync(ziel, { mode: 0o700 });
test.after(() => fs.rmSync(wurzel, { recursive: true, force: true }));

const SSD = "/Volumes/External", IMAGE = SSD + "/erfunden.sparseimage";
function system({ ssd = {}, image = {}, mount = wurzel, geraete = {}, plattform = "darwin" } = {}) {
  const dev = { [SSD]: 1, [IMAGE]: 1, [wurzel]: 2, [ziel]: 2, ...geraete };
  return {
    plattform,
    realpath: datei => datei,
    stat: datei => ({ dev: dev[datei] ?? 9, isFile: () => true }),
    plist: programm => programm.endsWith("diskutil")
      ? { MountPoint: SSD, Internal: false, BusProtocol: "USB", ...ssd }
      : { images: [{ "image-encrypted": true, "image-path": IMAGE,
        "system-entities": [{ "mount-point": mount }], ...image }] }
  };
}
const gesperrt = (ordner, auskunft) => assert.throws(() => ssdArbeitsordner(ordner, system(auskunft)),
  /nicht nachweisbar/);

test("Verschlüsseltes Image auf der externen SSD wird angenommen", () => {
  assert.deepEqual(ssdArbeitsordner(ziel, system()), { ordner: ziel, geraet: 2 });
});

test("Fehlende, interne oder falsch angeschlossene SSD sperrt", () => {
  for (const ssd of [{ MountPoint: "" }, { Internal: true }, { BusProtocol: "Apple Fabric" }]) gesperrt(ziel, { ssd });
  assert.throws(() => ssdArbeitsordner(ziel, { ...system(), plist: () => { throw Error("kein Volume"); } }),
    /nicht nachweisbar/);
});

test("Unverschlüsseltes oder fremd abgelegtes Image sperrt", () => {
  gesperrt(ziel, { image: { "image-encrypted": false } });
  gesperrt(ziel, { image: { "image-path": "/Users/erfunden/image.sparseimage" } });
  gesperrt(ziel, { geraete: { [IMAGE]: 7 } });
});

test("Ausweichende Pfade sperren", () => {
  // Ziel liegt nicht im Image, auf der SSD selbst oder auf einem anderen Dateisystem.
  gesperrt(ziel, { mount: "/Volumes/anderes" });
  gesperrt(ziel, { geraete: { [ziel]: 1, [wurzel]: 1 } });
  gesperrt(ziel, { geraete: { [ziel]: 3 } });
  // Eine Verknuepfung im Image, die hinausfuehrt, wird vor der Pruefung aufgeloest.
  const draussen = fs.mkdtempSync(path.join(fs.realpathSync("/tmp"), "o1-"));
  try {
    const alias = path.join(ziel, "alias");
    fs.symlinkSync(draussen, alias);
    gesperrt(alias, { geraete: { [draussen]: 2 } });
  } finally { fs.rmSync(draussen, { recursive: true, force: true }); }
});

test("Fehlendes Ziel, relativer Pfad, offene Rechte und anderes System sperren", () => {
  assert.throws(() => ssdArbeitsordner(path.join(wurzel, "fehlt"), system()), /ENOENT/);
  assert.throws(() => ssdArbeitsordner("arbeit", system()), /Absoluter Arbeitsordner/);
  assert.throws(() => ssdArbeitsordner(ziel, system({ plattform: "linux" })), /Absoluter Arbeitsordner/);
  fs.chmodSync(ziel, 0o755);
  try { assert.throws(() => ssdArbeitsordner(ziel, system()), /0700/); }
  finally { fs.chmodSync(ziel, 0o700); }
});
