"use strict";

// KI-Texte tragen beim Weitergeben eine Hinweiszeile, im HTML und in der Auskunft ein maschinenlesbares Merkmal.
// Originale und eigene Texte des Büros bekommen beides nicht. Echte Clientfunktionen und echte Routen, kein Netz, kein Modellaufruf.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { once } = require("node:events");

for (const name of ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "HELMUT_V3_STORE"]) delete process.env[name];
Object.assign(process.env, { HELMUT_AUTH_MODE: "accounts", HELMUT_STORAGE_BACKEND: "local", HELMUT_STORE_CACHE_MS: "0" });
const daten = path.join(__dirname, "../.helmut-data"), dateien = ["auth.json", "store.json", "p-ki-hinweis.json"];
const vorher = dateien.map(name => { try { return fs.readFileSync(path.join(daten, name)); } catch { return null; } });
process.on("exit", () => dateien.forEach((name, i) => vorher[i] ? fs.writeFileSync(path.join(daten, name), vorher[i])
  : fs.rmSync(path.join(daten, name), { force: true })));
dateien.forEach(name => fs.rmSync(path.join(daten, name), { force: true }));

const K = require("../lib/helmut/ki-kennzeichnung");
const MERKMAL = `data-ki-erzeugt="true" data-digital-source-type="${K.DIGITAL_SOURCE_TYPE}"`;
const client = require("./lib/briefing-ansichten").loadClient("2027-01-01T08:00:00Z", `
  globalThis.__helmutTest = { ...globalThis.__helmutTest, mitKiHinweis, kiMerkmal,
    xErsatz: d => channelFallbackStatement(d, "x"),
    sheet: v => vsheetContentHtml(v),
    hero: (state, b = {}) => { briefing = { ...b, currentHelmutState: state }; return renderUiBriefingHero(state); },
    karten: (items, b) => { briefing = b; return renderHstandStandKarten(items); },
    aufgabe: (task, d = []) => { decisions = d; return { text: taskShareText(task), mail: decodeURIComponent(taskMailtoHref(task)) }; },
    teilen: async (wege, task) => {
      const aus = []; decisions = [];
      if (wege.share) navigator.share = async d => { aus.push(d.text); }; else delete navigator.share;
      navigator.clipboard = { writeText: async t => { aus.push(t); } };
      window.open = url => { aus.push(decodeURIComponent(url)); };
      await shareTaskViaMethod(task, wege.methode); return aus;
    },
    kommunikation: async (quelle, text, decision) => {
      decisions = [decision]; selectedDecisionId = decision.id; generatedStatement = text; generatedStatementSource = quelle;
      const html = renderCommunicationSection();
      // Der echte Klickweg: Knopf und Textfeld so, wie das HTML sie ausweist.
      let klick, kopiert = "";
      navigator.clipboard = { writeText: async t => { kopiert = t; } };
      const alt = app.querySelectorAll, altEins = app.querySelector;
      app.querySelectorAll = s => s === "[data-copy]" ? [{ dataset: { copy: "generated-statement" }, addEventListener: (_, f) => { klick = f; } }] : [];
      app.querySelector = s => s.startsWith("[data-copy-source") ? { textContent: "\\n  " + text + "\\n",
        dataset: /generated-copy"[^>]*data-ki-erzeugt="true"/.test(html) ? { kiErzeugt: "true" } : {} } : null;
      bindActions(); klick(); await null; app.querySelectorAll = alt; app.querySelector = altEins;
      return { html, kopiert };
    } };`);

let n = 0;
async function fall(name, pruefe) {
  try { await pruefe(); n += 1; console.log(`PASS ${name}`); }
  catch (error) { process.exitCode = 1; console.error(`FAIL ${name}: ${error.message}`); }
}

(async () => {
  await fall("Client und Server führen dieselbe Zeile und dieselbe Kennung", () => {
    assert.equal(client.mitKiHinweis("Text"), `Text\n\n${K.HINWEIS}`);
    assert.equal(client.kiMerkmal(), ` ${MERKMAL}`);
    assert.equal(client.mitKiHinweis(client.mitKiHinweis("Text")), `Text\n\n${K.HINWEIS}`, "nie doppelt");
    assert.equal(client.mitKiHinweis("Eigener Text", false), "Eigener Text");
    assert.equal(client.mitKiHinweis("  "), "", "kein Hinweis ohne Text");
  });
  await fall("Kommunikation: KI-Text und Ersatztext aus KI-Empfehlung tragen den Hinweis, feste Fragen nicht", async () => {
    const d = { id: "d1", title: "Thema", action: "Die Ausschusssitzung am Donnerstag mit einer Nachfrage vorbereiten.", statement: "" };
    const ki = await client.kommunikation("ki", "Modelltext.", d);
    assert.equal(ki.kopiert, `Modelltext.\n\n${K.HINWEIS}`);
    assert(ki.html.includes(MERKMAL));
    const ersatz = await client.kommunikation("regel", `Kurz: ${d.action}`, d);
    assert(ersatz.kopiert.endsWith(K.HINWEIS));
    const fest = await client.kommunikation("regel", "Wann liegen belastbare Zahlen und ein Zeitplan vor?", d);
    assert.equal(fest.kopiert, "Wann liegen belastbare Zahlen und ein Zeitplan vor?");
    assert(!fest.html.includes("data-ki-erzeugt"));
  });
  await fall("Kommunikation: eine frühe Zahl mit Punkt trennt den X-Ersatztext nicht", async () => {
    for (const statement of ["Rund 1.000 Beschäftigte sind von der geplanten Schließung unmittelbar betroffen.",
      "Vom 1. bis 3. März berät der Ausschuss über die geplante Schließung des Standorts."]) {
      const d = { id: "d1", title: "Thema", statement, action: "" };
      const text = client.xErsatz(d);
      assert.equal(text, statement);
      assert((await client.kommunikation("regel", text, d)).kopiert.endsWith(K.HINWEIS), statement);
    }
  });
  await fall("Büroauftrag: jeder Versandweg trägt den Hinweis nur bei Aufgaben aus einem Briefingvorgang", async () => {
    const eigen = { id: "t1", title: "Raum buchen", dueDate: "2027-01-04T10:00:00Z", status: "open" };
    const ausVorgang = { ...eigen, id: "t2", sourceSignalId: "ko-1", riskIfIgnored: "Die Frist verstreicht." };
    assert(!client.aufgabe(eigen).text.includes(K.HINWEIS));
    assert(client.aufgabe(ausVorgang).text.endsWith(K.HINWEIS));
    assert(client.aufgabe(ausVorgang).mail.endsWith(K.HINWEIS), "E-Mail");
    assert(client.aufgabe(eigen, [{ taskTemplate: { id: "t1" } }]).text.endsWith(K.HINWEIS), "Vorlage eines Vorgangs");
    for (const wege of [{ methode: "whatsapp" }, { methode: "telegram" }, { methode: "share", share: true }, { methode: "share" }]) {
      const aus = await client.teilen(wege, ausVorgang);
      assert(aus.length && aus.every(t => t.includes(K.HINWEIS)), JSON.stringify(wege));
      assert((await client.teilen(wege, eigen)).every(t => !t.includes(K.HINWEIS)), `eigen ${JSON.stringify(wege)}`);
    }
  });
  await fall("Lage: KI-Kurzfassung gekennzeichnet und einmal sichtbar benannt, Original und Parlamentsdaten nicht", () => {
    const karte = { id: "v1", vorgangId: "v1", displayTitle: "Vorgang", displaySummary: "Kurzfassung des Vorgangs.", sources: [] };
    const ki = client.sheet({ ...karte, displayCategory: "Geprüfte Lageeinordnung" });
    assert(ki.includes(`class="vsheet-lede" ${MERKMAL}`));
    assert.equal(ki.split("Von KI erstellt").length, 2);
    const mitGrund = client.sheet({ ...karte, displayCategory: "Gesundheit", whyRelevant: "Der Vorgang betrifft viele Haushalte." });
    assert(mitGrund.includes(`class="vsheet-why" ${MERKMAL}`));
    assert.equal(mitGrund.split("Von KI erstellt").length, 2);
    for (const displayCategory of ["Originalquelle", "Quellenhinweis", "Parlamentarischer Kontext"])
      assert(!client.sheet({ ...karte, displayCategory }).includes("data-ki-erzeugt"), displayCategory);
  });
  await fall("Briefing: KI-Empfehlung gekennzeichnet, belegter Anlass und Originaltext nicht", () => {
    const state = { primaryItem: { title: "Vorgang" }, recommendation: "Nachfrage vorbereiten.", whyItMatters: "Begründung." };
    assert(client.hero(state, { sachbelegVersion: 1 }).includes(`class="ui-next-step" ${MERKMAL}`));
    assert(!client.hero({ ...state, tagesAnlass: { recommendation: "Prüfen.", beleg: { text: "Auszug" }, text: "Auszug" } }).includes("data-ki-erzeugt"));
    const karte = { title: "Vorgang", summary: "Zusammenfassung." };
    assert(client.karten([karte], {}).includes(MERKMAL));
    assert(!client.karten([karte], { sachbelegVersion: 1 }).includes("data-ki-erzeugt"));
    assert(!client.karten([{ ...karte, originaltext: ["Wörtlicher Auszug."] }], {}).includes("data-ki-erzeugt"));
  });
  await fall("Auskunft: Merkmal je Entwurf, Notizen und Profil unverändert, Eingabe nicht verändert", () => {
    const eingabe = { profile: { id: "x" }, userNotes: [{ text: "eigene Notiz" }],
      v3Tabellen: { vollstaendig: true, tabellen: { office_outputs: [{ id: "o", content: "Modelltext" }], user_notes: [{ id: "n" }] } } };
    const kopie = structuredClone(eingabe), aus = K.kennzeichneAuskunft(eingabe);
    assert.deepEqual(eingabe, kopie);
    assert.equal(aus.v3Tabellen.tabellen.office_outputs[0].digitalSourceType, K.DIGITAL_SOURCE_TYPE);
    assert.deepEqual([aus.userNotes, aus.profile, aus.v3Tabellen.tabellen.user_notes], [kopie.userNotes, kopie.profile, [{ id: "n" }]]);
    assert.equal(aus.kiKennzeichnung.digitalSourceType, K.DIGITAL_SOURCE_TYPE);
    assert(!K.kennzeichneAuskunft({ v3Tabellen: { tabellen: { office_outputs: { fehler: "x" } } } }).v3Tabellen.tabellen.office_outputs.digitalSourceType);
  });
  await fall("Prüfwert: Umbruch und Hinweiszeile zählen nicht, jede Textänderung schon", () => {
    const wert = K.pruefwert("Erster Satz.\nZweiter Satz.");
    assert.match(wert, /^sha256:[a-f0-9]{64}$/);
    assert.equal(K.pruefwert(client.mitKiHinweis("  Erster Satz. Zweiter\r\n Satz. ")), wert);
    assert.notEqual(K.pruefwert("Erster Satz. Zweiter Satz!"), wert);
    assert.equal(K.pruefwert(""), "");
  });

  const ai = require("../lib/helmut/ai"), echt = ai.generateCommunicationDraft;
  let antwort = { aiEnabled: true, text: "VERTRAULICHER-MODELLTEXT" };
  ai.generateCommunicationDraft = async () => antwort;
  const handler = require("../api/index");
  ai.generateCommunicationDraft = echt;
  const accounts = require("../lib/helmut/accounts"), server = http.createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await accounts.createUser({ name: "Ki Hinweis", email: "ki-hinweis@example.com", role: "abgeordneter", password: "nur-synthetisch-1", politicianId: "ki-hinweis" });
    let cookie = "", csrf = "";
    const ruf = async (methode, pfad, body) => {
      const r = await fetch(`http://127.0.0.1:${server.address().port}${pfad}`, { method: methode,
        headers: { "content-type": "application/json", cookie, "x-csrf-token": csrf }, body: body && JSON.stringify(body) });
      if (r.headers.get("set-cookie")) cookie = r.headers.get("set-cookie").split(";")[0];
      assert.equal(r.status, 200, pfad);
      return r.json();
    };
    await ruf("POST", "/api/auth/login", { email: "ki-hinweis@example.com", password: "nur-synthetisch-1" });
    csrf = (await ruf("GET", "/api/security/csrf")).token;
    const protokoll = async () => (await accounts.listAuditEvents(50)).filter(e => e.action === "ki.text");
    await fall("Erzeugter Text hinterlässt nur den Prüfwert, Ersatztext keinen", async () => {
      assert.equal((await ruf("POST", "/api/communication/generate", { prompt: "p", channel: "press", decision: {} })).text, antwort.text);
      const [eintrag] = await protokoll();
      assert.deepEqual([eintrag.detail, eintrag.politicianId, eintrag.ip], [K.pruefwert(antwort.text), "ki-hinweis", null]);
      assert(!fs.readFileSync(path.join(daten, "auth.json"), "utf8").includes("VERTRAULICHER-MODELLTEXT"));
      antwort = { aiEnabled: false, degraded: true, text: "Ersatz" };
      await ruf("POST", "/api/communication/generate", { prompt: "p", channel: "press", decision: {} });
      assert.equal((await protokoll()).length, 1);
    });
    await fall("Protokoll: höchstens 400 ki.text, andere Einträge werden nicht verdrängt", async () => {
      const { readAuthStore, writeAuthStore } = require("../lib/helmut/storage");
      const store = await readAuthStore(), zuvor = store.auditEvents;
      // Voller Ring: 599 fremde Eintraege (privacy.delete am aeltesten Ende), 401 Pruefwerte.
      const eintrag = (action, i) => ({ id: `${action}-${i}`, action, createdAt: new Date().toISOString() });
      await writeAuthStore({ ...store, auditEvents: [...Array.from({ length: 401 }, (_, i) => eintrag("ki.text", i)),
        ...Array.from({ length: 598 }, (_, i) => eintrag("auth.login", i)), eintrag("privacy.delete", 0)] });
      await accounts.recordAudit({ action: "ki.text", detail: "neu" });
      const nachher = await accounts.listAuditEvents(2000), ki = nachher.filter(e => e.action === "ki.text");
      assert.deepEqual([ki.length, ki[0].detail, ki.at(-1).id], [400, "neu", "ki.text-398"]);
      assert.equal(nachher.filter(e => e.action !== "ki.text").length, 599, "kein anderer Eintrag fällt weg");
      await writeAuthStore({ ...await readAuthStore(), auditEvents: zuvor });
    });
    await fall("Auskunft enthält Merkmal und Prüfwert, die Löschung entfernt den Prüfwert", async () => {
      const auskunft = await ruf("GET", "/api/privacy/export");
      assert.equal(auskunft.kiKennzeichnung.digitalSourceType, K.DIGITAL_SOURCE_TYPE);
      assert(JSON.stringify(auskunft.authDaten).includes(K.pruefwert("VERTRAULICHER-MODELLTEXT")));
      await accounts.deleteAuthDataForPolitician("ki-hinweis");
      assert.equal((await protokoll()).length, 0);
    });
  } finally { server.closeAllConnections(); server.close(); }
  console.log(`${n} PASS`);
})().catch(error => { console.error("FAIL", error); process.exitCode = 1; });
