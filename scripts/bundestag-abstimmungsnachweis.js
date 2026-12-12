"use strict";

const { open } = require("node:fs/promises");
const { createHash } = require("node:crypto");
const { MAX_BYTES, ausPdf, auswerten } = require("../lib/helmut/bundestag-abstimmungslisten");

async function main() {
  const [datei, originalUrl, erwarteterHash, ...rest] = process.argv.slice(2);
  if (process.env.HELMUT_LOKALER_SCHUTZ !== "aktiv" || !datei || !originalUrl || rest.length
    || !/^[a-f0-9]{64}$/.test(erwarteterHash || ""))
    throw Error("Aufruf unter scripts/lokal.js mit PDF-Datei, Original-URL und bestätigtem SHA-256");
  const original = await open(datei, "r");
  let bytes;
  try {
    const stat = await original.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > MAX_BYTES)
      throw Error("Abstimmungsnachweis: Dateigröße ungültig");
    const puffer = Buffer.alloc(MAX_BYTES + 1);
    const { bytesRead } = await original.read(puffer);
    if (bytesRead !== stat.size) throw Error("Abstimmungsnachweis: Dateigröße hat sich geändert");
    bytes = puffer.subarray(0, bytesRead);
  } finally { await original.close(); }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== erwarteterHash) throw Error("Abstimmungsnachweis: Originalhash abweichend");
  console.log(JSON.stringify(await ausPdf(bytes, originalUrl, sha256), null, 2));
}

if (require.main === module) main().catch(error => {
  const meldung = error?.message;
  console.error(typeof meldung === "string" && /^(Abstimmungsnachweis:|Aufruf unter scripts\/lokal\.js)/.test(meldung)
    ? meldung : "Abstimmungsnachweis: Original konnte lokal nicht gelesen werden");
  process.exitCode = 1;
});

module.exports = { auswerten };
