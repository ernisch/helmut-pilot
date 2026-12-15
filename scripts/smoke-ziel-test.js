"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { mkdtemp, rm, writeFile } = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

async function smoke(cwd, baseUrl) {
  const child = spawn(process.execPath, [require.resolve("./smoke-test")], {
    cwd,
    env: { ...process.env, HELMUT_BASE_URL: baseUrl, HELMUT_SMOKE_AUTH: "",
      PILOT_SECRET: "", HELMUT_PILOT_SECRET: "", HELMUT_ADMIN_SECRET: "", CRON_SECRET: "" }
  });
  let output = "";
  child.stdout.on("data", chunk => { output += chunk; });
  child.stderr.on("data", chunk => { output += chunk; });
  const [code] = await once(child, "close");
  return { code, output };
}

test("Smoke-Test verlangt ein Ziel aus der Prozessumgebung", async () => {
  const requests = [];
  const server = http.createServer((request, response) => {
    requests.push(request.url);
    if (request.url === "/") {
      response.end("Pilot-Zugang");
      return;
    }
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ ok: true, ready: true, score: 100, storage: true }));
  });
  const cwd = await mkdtemp(path.join(os.tmpdir(), "helmut-smoke-ziel-"));
  try {
    await once(server.listen(0, "127.0.0.1"), "listening");
    const url = `http://127.0.0.1:${server.address().port}`;
    await writeFile(path.join(cwd, ".env.local"), `HELMUT_BASE_URL=${url}\n`);

    const missing = await smoke(cwd, "");
    assert.equal(missing.code, 1);
    assert.match(missing.output, /HELMUT_BASE_URL muss ausdrücklich gesetzt sein/);
    assert.deepEqual(requests, []);

    const configured = await smoke(cwd, url + "/");
    assert.equal(configured.code, 0, configured.output);
    assert.deepEqual(requests, ["/", "/api/release/public"]);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(cwd, { recursive: true, force: true });
  }
});
