"use strict";

// Retention-Metadatenleser: vollständige Pagination und FAIL CLOSED bei
// Lesefehlern oder abgeschnittenen Seiten. Nur lokaler synthetischer HTTP-Server
// (Loopback), keine echten Daten, kein Production-Zugriff.

const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const { test, before, after } = require("node:test");

const ALT_ENV = Object.fromEntries(["HELMUT_V3_STORE", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_SERVICE_KEY", "SUPABASE_SECRET_KEY", "HELMUT_STORAGE_BACKEND"].map((k) => [k, process.env[k]]));
let server, storage, modus = "ok";
let anfragen = [];

function antwort(rows) {
  return JSON.stringify(rows);
}

before(async () => {
  server = http.createServer((req, res) => {
    anfragen.push(req.url);
    const url = new URL(req.url, "http://127.0.0.1");
    const teile = url.pathname.split("/");
    const tabelle = teile[teile.length - 1];
    const offset = Number(url.searchParams.get("offset") || "0");
    res.setHeader("Content-Type", "application/json");
    if (modus === "fehler" && tabelle === "ko_document_links") {
      res.statusCode = 500;
      res.end(JSON.stringify({ message: "synthetischer-lesefehler" }));
      return;
    }
    if (modus === "ungueltig" && tabelle === "knowledge_objects") {
      res.end(JSON.stringify({ kein: "array" }));
      return;
    }
    if (tabelle === "raw_documents") {
      if (offset === 0) {
        const rows = Array.from({ length: 1000 }, (_, i) => ({ id: `rd-${String(i).padStart(64, "0")}`,
          created_at: "2026-01-01T00:00:00Z" }));
        res.end(antwort(rows));
      } else {
        res.end(antwort([{ id: `rd-${String(1000).padStart(64, "0")}`, created_at: "2026-01-01T00:00:00Z" }]));
      }
      return;
    }
    if (tabelle === "knowledge_objects") {
      res.end(antwort(offset === 0 ? [{ id: "ko-1", vorgang_id: "vg-1", status: "abgeschlossen",
        understanding_status: "complete", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" }] : []));
      return;
    }
    if (tabelle === "ko_document_links") {
      res.end(antwort(offset === 0 ? [{ knowledge_object_id: "ko-1", raw_document_id: `rd-${String(1).padStart(64, "0")}` }] : []));
      return;
    }
    if (tabelle === "helmut_ko_quellenfassungen") {
      res.end(antwort(offset === 0 ? [{ knowledge_object_id: "ko-geschuetzt" }] : []));
      return;
    }
    if (tabelle === "helmut_jobs") {
      res.end(antwort(offset === 0 ? [{ id: "j-1", status: "wartend",
        payload: { dokumentIds: [`rd-${String(2).padStart(64, "0")}`] } }] : []));
      return;
    }
    res.end(antwort([]));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  process.env.HELMUT_V3_STORE = "1";
  process.env.SUPABASE_URL = `http://127.0.0.1:${port}`;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "offline-synthetik";
  delete process.env.SUPABASE_SERVICE_KEY;
  delete process.env.SUPABASE_SECRET_KEY;
  storage = require("../lib/helmut/storage");
});

after(async () => {
  for (const [k, v] of Object.entries(ALT_ENV)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  if (server) await new Promise((resolve) => server.close(resolve));
});

test("Retention-Metadaten werden vollständig paginiert und schützen offene Aufträge/Quellenfassungen", async () => {
  modus = "ok";
  anfragen = [];
  const meta = await storage.loadRetentionMetadata();
  assert.equal(meta.available, true);
  assert.equal(meta.rawDocuments.length, 1001, "zweite Seite darf nicht still abgeschnitten werden");
  assert.equal(meta.knowledgeObjects.length, 1);
  assert.equal(meta.koDocumentLinks.length, 1);
  assert.deepEqual(meta.protectedKoIds, ["ko-geschuetzt"]);
  assert.deepEqual(meta.protectedRawIds, [`rd-${String(2).padStart(64, "0")}`]);
  const rawSeiten = anfragen.filter((u) => u.includes("/rest/v1/raw_documents?"));
  assert.ok(rawSeiten.length >= 2 && rawSeiten.some((u) => /offset=1000/.test(u)),
    "Seitenabruf mit Offset muss belegt sein");
  assert.ok(anfragen.filter((u) => u.includes("/rest/v1/helmut_jobs?")).every((u) =>
    /status=in\.\(wartend,laeuft\)/.test(u)), "Auftragsleser darf nur offene/laufende Aufträge laden");
});

test("Ein Lesefehler liefert available:false statt stiller leerer Listen", async () => {
  modus = "fehler";
  const meta = await storage.loadRetentionMetadata();
  assert.equal(meta.available, false);
  assert.match(meta.reason, /Supabase storage failed \(500\)|retention-metadaten/i);
});

test("Unerwartete Antwortform liefert available:false", async () => {
  modus = "ungueltig";
  const meta = await storage.loadRetentionMetadata();
  assert.equal(meta.available, false);
  assert.match(meta.reason, /retention-metadaten/);
});

test("Der alte ID-Listen-Löschpfad bleibt ohne sicheren Token deaktiviert", async () => {
  modus = "ok";
  const vorher = process.env.HELMUT_RETENTION_EXECUTE;
  process.env.HELMUT_RETENTION_EXECUTE = "on";
  try {
    const r = await storage.deleteRetention({ rawToDelete: ["rd-x"], koToDelete: ["ko-x"], integrityOk: true });
    assert.equal(r.skipped, true);
    assert.equal(r.reason, "unsicherer-altplan-deaktiviert");
  } finally {
    if (vorher === undefined) delete process.env.HELMUT_RETENTION_EXECUTE;
    else process.env.HELMUT_RETENTION_EXECUTE = vorher;
  }
});
