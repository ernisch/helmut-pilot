"use strict";

// Lokales KI-Gateway fuer den ausdruecklich aktivierten Azure-Testmodus.
//
// Laeuft AUSSERHALB der Betriebssystem-Netzsperre als eigener Prozess und ist der EINZIGE Weg, auf dem
// der Pruefstand das Netz verlassen kann. Eigenschaften:
//   * hoert nur auf 127.0.0.1, Zufallsport
//   * leitet ausschliesslich POST /openai/v1/responses an den EINEN konfigurierten Testendpunkt
//   * haelt den Testschluessel selbst; der Pruefstand sieht ihn nie (er sendet einen Platzhalter)
//   * harte Obergrenzen: Aufrufzahl, Anfragegroesse, Laufzeit je Aufruf
//   * keine Datenbank, keine Production-Kennung; protokolliert Zaehler (keine Inhalte)
// Es ersetzt NICHT den Kostenvertrag des Produktcodes — der gilt unveraendert zusaetzlich.

const http = require("node:http");
const https = require("node:https");

function starteGateway({ endpoint, key, maxAufrufe = 40, maxBytes = 1024 * 1024, timeoutMs = 30000, upstream = https } = {}) {
  const ziel = new URL(endpoint);
  const stand = { aufrufe: 0, abgelehnt: 0, fehler: 0, tokens: { eingabe: 0, ausgabe: 0 } };
  const server = http.createServer((req, res) => {
    const pfad = new URL(req.headers["x-helmut-fixture-ziel"] || "http://x/", "http://x").pathname;
    if (req.method !== "POST" || pfad !== "/openai/v1/responses") { stand.abgelehnt++; res.writeHead(404).end(); return; }
    if (stand.aufrufe >= maxAufrufe) { stand.abgelehnt++; res.writeHead(429, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: "gateway-limit", message: `Gateway-Obergrenze ${maxAufrufe} Aufrufe erreicht` } })); return; }
    const teile = []; let groesse = 0;
    req.on("data", c => { groesse += c.length; if (groesse > maxBytes) req.destroy(); else teile.push(c); });
    req.on("end", () => {
      stand.aufrufe++;
      const u = upstream.request({ protocol: ziel.protocol, hostname: ziel.hostname, port: ziel.port || undefined, method: "POST",
        path: "/openai/v1/responses", timeout: timeoutMs,
        headers: { "content-type": "application/json", "api-key": key, "content-length": Buffer.concat(teile).length } }, r => {
        const antwort = [];
        r.on("data", c => antwort.push(c));
        r.on("end", () => {
          const body = Buffer.concat(antwort);
          try { const j = JSON.parse(body.toString("utf8")); stand.tokens.eingabe += j.usage?.input_tokens || 0; stand.tokens.ausgabe += j.usage?.output_tokens || 0; } catch { /* Fehlertext bleibt unveraendert */ }
          res.writeHead(r.statusCode, { "content-type": r.headers["content-type"] || "application/json", ...(r.headers["retry-after"] ? { "retry-after": r.headers["retry-after"] } : {}) }).end(body);
        });
      });
      u.on("timeout", () => u.destroy(new Error("gateway-timeout")));
      u.on("error", () => { stand.fehler++; res.writeHead(502).end(); });
      u.end(Buffer.concat(teile));
    });
  });
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve({
    url: `http://127.0.0.1:${server.address().port}`, stand, stoppe: () => new Promise(r => server.close(r))
  })));
}

module.exports = { starteGateway };

// Eigenstaendiger Start (vom Zentralbefehl): Konfiguration NUR ueber die Umgebung dieses Prozesses.
if (require.main === module) {
  const { HELMUT_LOKAL_AZURE_TEST_ENDPOINT: endpoint, HELMUT_LOKAL_AZURE_TEST_KEY: key, HELMUT_LOKAL_KI_MAX_AUFRUFE } = process.env;
  starteGateway({ endpoint, key, maxAufrufe: Number(HELMUT_LOKAL_KI_MAX_AUFRUFE) || 40 }).then(g => {
    process.stdout.write(JSON.stringify({ url: g.url }) + "\n");
    const ende = () => { process.stdout.write(JSON.stringify({ stand: g.stand }) + "\n"); g.stoppe().then(() => process.exit(0)); };
    process.on("SIGTERM", ende); process.on("SIGINT", ende);
  });
}
