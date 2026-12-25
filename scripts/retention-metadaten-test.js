"use strict";

// Retention-Metadaten: Pagination/Fail-Closed (lokaler synthetischer HTTP-Server).

const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const { test, before, after } = require("node:test");

const ALT_ENV = Object.fromEntries(["HELMUT_V3_STORE", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_SERVICE_KEY", "SUPABASE_SECRET_KEY", "HELMUT_STORAGE_BACKEND"].map((k) => [k, process.env[k]]));
let server, storage, modus = "ok";
let anfragen = [];
let abschlussAnfragen = [];
let korrekturAnfragen = [];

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
    if (tabelle === "helmut_vorgang_abschliessen" && req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        const daten = JSON.parse(body || "{}");
        abschlussAnfragen.push({ pfad: req.url, body: daten });
        res.end(antwort([{ vorgang_id: daten.p_vorgang_id, geaenderte_zeilen: 1,
          status: "abgeschlossen",
          abgeschlossen_am: daten.p_abgeschlossen_am || "2026-12-25T00:00:00.000Z",
          abschluss_beleg: daten.p_beleg }]));
      });
      return;
    }
    if (tabelle === "helmut_vorgang_abschluss_korrigieren" && req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        const daten = JSON.parse(body || "{}");
        korrekturAnfragen.push({ pfad: req.url, body: daten });
        res.end(antwort([{ vorgang_id: daten.p_vorgang_id, geaenderte_zeilen: 1,
          status: "abgeschlossen", abgeschlossen_am: daten.p_abgeschlossen_am,
          abschluss_beleg: daten.p_beleg, abschluss_korrigiert_am: "2026-12-25T12:00:00.000Z",
          abschluss_korrektur_grund: daten.p_begruendung }]));
      });
      return;
    }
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
    if (tabelle === "decisions") {
      res.end(antwort(offset === 0 ? [{ knowledge_object_id: "ko-entscheidung" }] : []));
      return;
    }
    if (tabelle === "topic_memory") {
      res.end(antwort(offset === 0 ? [{ knowledge_object_id: "ko-thema" }] : []));
      return;
    }
    if (tabelle === "interactions") {
      res.end(antwort(offset === 0 ? [{ knowledge_object_id: "ko-interaktion" }] : []));
      return;
    }
    if (tabelle === "office_outputs") {
      res.end(antwort(offset === 0 ? [{ knowledge_object_id: "ko-buero" }] : []));
      return;
    }
    if (tabelle === "matching_results") {
      res.end(antwort(offset === 0 ? [{ knowledge_object_id: "ko-matching" }] : []));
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
  abschlussAnfragen = [];
  korrekturAnfragen = [];
  const meta = await storage.loadRetentionMetadata();
  assert.equal(meta.available, true);
  assert.equal(meta.rawDocuments.length, 1001, "zweite Seite darf nicht still abgeschnitten werden");
  assert.equal(meta.knowledgeObjects.length, 1);
  assert.equal(meta.koDocumentLinks.length, 1);
  assert.deepEqual(meta.protectedKoIds.slice().sort(),
    ["ko-buero", "ko-entscheidung", "ko-geschuetzt", "ko-interaktion", "ko-matching", "ko-thema"]);
  assert.deepEqual(meta.protectedRawIds, [`rd-${String(2).padStart(64, "0")}`]);
  const rawSeiten = anfragen.filter((u) => u.includes("/rest/v1/raw_documents?"));
  assert.ok(rawSeiten.length >= 2 && rawSeiten.some((u) => /offset=1000/.test(u)),
    "Seitenabruf mit Offset muss belegt sein");
  const koAnfrage = anfragen.find((u) => u.includes("/rest/v1/knowledge_objects?"));
  assert.ok(koAnfrage && koAnfrage.includes("abgeschlossen_am") && koAnfrage.includes("abschluss_beleg"),
    "Abschlussfelder für 90-Tage-Regel");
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

test("Belegter Vorgangsabschluss läuft über den regulären RPC mit Pflicht-Beleg", async () => {
  modus = "ok";
  anfragen = [];
  abschlussAnfragen = [];
  korrekturAnfragen = [];
  const r = await storage.schliesseVorgangAb({
    vorgangId: "vg-abschluss", beleg: "Amtliche Drucksache 21/123"
  });
  assert.equal(r.vorgangId, "vg-abschluss");
  assert.equal(r.status, "abgeschlossen");
  assert.equal(r.abschlussBeleg, "Amtliche Drucksache 21/123");
  const aufruf = abschlussAnfragen.find((a) => a.pfad.includes("helmut_vorgang_abschliessen"));
  assert.ok(aufruf);
  assert.equal(aufruf.body.p_vorgang_id, "vg-abschluss");
  assert.equal(aufruf.body.p_beleg, "Amtliche Drucksache 21/123");
  assert.equal(Object.hasOwn(aufruf.body, "p_abgeschlossen_am"), false);
  await assert.rejects(() => storage.schliesseVorgangAb({ vorgangId: "vg-abschluss", beleg: "  " }),
    /beleg-erforderlich/);
  await assert.rejects(() => storage.schliesseVorgangAb({ vorgangId: "", beleg: "Beleg" }),
    /vorgang-ungueltig/);
  await assert.rejects(() => storage.schliesseVorgangAb({
    vorgangId: "vg-abschluss", beleg: "Beleg",
    abgeschlossenAm: "2000-01-01T00:00:00.000Z"
  }), /rueckdatierung-nur-korrektur/);
});

test("Rückdatierung läuft nur über das ausdrückliche Korrekturverfahren mit Begründung", async () => {
  modus = "ok";
  anfragen = [];
  abschlussAnfragen = [];
  korrekturAnfragen = [];
  const r = await storage.korrigiereVorgangsabschluss({
    vorgangId: "vg-abschluss", beleg: "Korrigierter Beleg",
    abgeschlossenAm: "2000-01-01T00:00:00.000Z",
    begruendung: "Historischer Abschlussnachweis nachgetragen"
  });
  assert.equal(r.status, "abgeschlossen");
  assert.equal(r.abgeschlossenAm, "2000-01-01T00:00:00.000Z");
  assert.equal(r.korrekturGrund, "Historischer Abschlussnachweis nachgetragen");
  assert.equal(abschlussAnfragen.length, 0);
  const aufruf = korrekturAnfragen.find((a) => a.pfad.includes("helmut_vorgang_abschluss_korrigieren"));
  assert.ok(aufruf);
  assert.equal(aufruf.body.p_vorgang_id, "vg-abschluss");
  assert.equal(aufruf.body.p_abgeschlossen_am, "2000-01-01T00:00:00.000Z");
  assert.equal(aufruf.body.p_begruendung, "Historischer Abschlussnachweis nachgetragen");
  await assert.rejects(() => storage.korrigiereVorgangsabschluss({
    vorgangId: "vg-abschluss", beleg: "Beleg",
    abgeschlossenAm: "2000-01-01T00:00:00.000Z", begruendung: "  "
  }), /begruendung-erforderlich/);
});
