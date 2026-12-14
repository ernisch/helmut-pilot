"use strict";

// Prüft die vorbereitete Datenschutzseite der App in beiden Hosting-Zweigen:
// Hetzner-Direktbetrieb und bisheriger Vercel-Betrieb. Lokal, ohne Netz.
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");

function request(server, pathname) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method: "GET", path: pathname, timeout: 15000 }, res => {
      let body = "";
      res.on("data", partial => { body += partial; });
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("timeout", () => req.destroy(new Error("Zeitlimit")));
    req.on("error", reject);
    req.end();
  });
}

async function main() {
  assert.ok(typeof process.env.NODE_OPTIONS === "string" && process.env.NODE_OPTIONS.includes("lokaler-netzschutz"),
    "Ausführung nur mit scripts/lokal.js");
  assert.equal(process.env.HELMUT_STORAGE_BACKEND, "local");
  assert.equal(process.env.HELMUT_SOURCE_MODE, "off");

  const gemerkt = {
    exec: process.env.HELMUT_EXEC_LOCATION,
    vercel: process.env.VERCEL,
    vercelEnv: process.env.VERCEL_ENV
  };
  const originalFetch = globalThis.fetch;
  let fetchVersuche = 0;
  const handler = require(path.join(__dirname, "..", "server.js"));
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    globalThis.fetch = async () => { fetchVersuche++; throw Error("Netzversuch im Datenschutz-Test"); };
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;

    process.env.HELMUT_EXEC_LOCATION = "hetzner-de";
    const hetzner = await request(server, "/datenschutz");
    assert.equal(hetzner.status, 200);
    assert.ok(hetzner.body.includes("Hetzner Online GmbH"));
    assert.ok(hetzner.body.includes("Server in Deutschland"));
    assert.ok(hetzner.body.includes("Bei Hetzner, Supabase"));
    assert.ok(!/vercel/i.test(hetzner.body), "Hetzner-Text nennt kein Vercel");
    assert.ok(!hetzner.body.includes("fra1"));
    assert.ok(hetzner.body.includes("eu-west-1") && hetzner.body.includes("Irland"));
    assert.ok(hetzner.body.includes("Art. 9 Abs. 2 DSGVO"));
    assert.ok(hetzner.body.includes("supabase.com/legal/customer-resources/data-processing-addendum"));
    assert.ok(hetzner.body.includes("learn.microsoft.com/azure/ai-foundry/responsible-ai/openai/data-privacy"));
    console.log("PASS Datenschutz: Hetzner-Direktbetrieb nennt Hetzner und kein Vercel");

    delete process.env.HELMUT_EXEC_LOCATION;
    const bisher = await request(server, "/datenschutz");
    assert.equal(bisher.status, 200);
    assert.ok(bisher.body.includes("<strong>Vercel</strong>"));
    assert.ok(bisher.body.includes("fra1"));
    assert.ok(bisher.body.includes("vercel.com/legal/dpa"));
    assert.ok(bisher.body.includes("Bei Vercel, Supabase"));
    assert.ok(!bisher.body.includes("Hetzner Online GmbH"));
    console.log("PASS Datenschutz: bisheriger Betrieb behält den Vercel-Text");

    process.env.HELMUT_EXEC_LOCATION = "hetzner-de";
    process.env.VERCEL = "1";
    const vercelLaufzeit = await request(server, "/datenschutz");
    assert.equal(vercelLaufzeit.status, 200);
    assert.ok(vercelLaufzeit.body.includes("<strong>Vercel</strong>"));
    assert.ok(!vercelLaufzeit.body.includes("Hetzner Online GmbH"));
    console.log("PASS Datenschutz: Vercel-Laufzeitkennung schaltet nicht auf Hetzner um");

    assert.equal(fetchVersuche, 0);
    console.log("PASS Datenschutz: 0 ausgehende Fetch-Versuche");
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise(resolve => server.close(resolve));
    for (const [key, wert] of [["HELMUT_EXEC_LOCATION", gemerkt.exec], ["VERCEL", gemerkt.vercel],
      ["VERCEL_ENV", gemerkt.vercelEnv]]) {
      if (wert === undefined) delete process.env[key]; else process.env[key] = wert;
    }
  }
}

main().catch(error => {
  console.error("FAIL", error.message);
  process.exitCode = 1;
});
