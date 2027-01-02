"use strict";

// Der Kontenspeicher ist eine mehrere MB grosse Zeile. Geprueft wird am echten Konto- und
// Speicherweg, nur der Transport ist ersetzt: Kein Vorgang liest oder schreibt die Kostenhistorie,
// wenn er sie nicht braucht, und das Ergebnis ist dasselbe wie auf dem bisherigen Gesamtweg.
// Teil 2 prueft das Kuerzen der Nutzungsliste: Deckel und Summen bleiben auf den Cent gleich.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
process.env.HELMUT_STORAGE_BACKEND = "supabase";
process.env.SUPABASE_URL = "https://example.invalid";
process.env.SUPABASE_SERVICE_ROLE_KEY = "synthetic-test-key";
const storage = require("../lib/helmut/storage");

// Merkt je Mutation, welche Felder die Aenderung wirklich anfasst, auch nur lesend.
const echteMutation = storage.mutateAuthStore;
let angefasst = [];
storage.mutateAuthStore = (change, options = {}) => echteMutation(store => change(new Proxy(store, {
  get(ziel, feld) {
    if (typeof feld === "string") angefasst.push({ feld, erlaubt: !options.fields || options.fields.includes(feld) });
    return ziel[feld];
  }
})), options);
const accounts = require("../lib/helmut/accounts");
const selectedRow = require("./fixtures/store-json-selection");
const ring = require("../lib/helmut/nutzungsring");
const betrieb = require("../lib/helmut/betriebskosten-budget");
const abgleich = require("../lib/helmut/betriebskosten-abgleich");
const EU = require("../lib/helmut/synthetik-500-eu-service-contract");
const worker = require("../worker");

const echterFetch = globalThis.fetch;
const sha = text => crypto.createHash("sha256").update(text).digest("hex");
const TOKEN = "synthetisches-sitzungstoken", LINK = "synthetischer-link";
const HISTORIE = "x".repeat(200000);
let blob, anfragen, fremd;

function bestand() {
  const spaeter = new Date(Date.now() + 7200000).toISOString();
  const passwort = accounts.hashPassword("altes-passwort-1");
  const konto = (id, role, extra = {}) => ({ id, email: `${id}@example.invalid`, name: id, role, politicianId: null,
    active: true, status: "aktiv", ...passwort, updatedAt: "2026-12-01T00:00:00.000Z", ...extra });
  return {
    _authStoreRevision: crypto.randomUUID(),
    users: [konto("chef", "admin"), konto("mandat", "abgeordneter", { politicianId: "mandat-a" }), konto("hilfe", "referent")],
    sessions: [{ id: "s1", userId: "mandat", tokenHash: sha(TOKEN), expiresAt: spaeter },
      { id: "s2", userId: "hilfe", tokenHash: sha("anderes"), expiresAt: spaeter }],
    passwordTokens: [{ id: "p1", userId: "mandat", purpose: "reset", tokenHash: sha(LINK), createdAt: "2026-12-01T00:00:00.000Z",
      expiresAt: spaeter, usedAt: null }],
    assignments: [{ id: "a1", userId: "hilfe", politicianId: "mandat-a" }],
    dailyInputs: [{ id: "i1", politicianId: "mandat-a", day: "2027-01-02", title: "Termin" }],
    auditEvents: [{ id: "e1", action: "alt", userId: "mandat" }],
    systemErrors: [{ id: "f1", userId: "mandat-a", errorType: "timeout" }],
    processRuns: [{ runId: "alt", process: "alt" }],
    understandingRetries: {}, updateRetries: { eins: 1, zwei: 2 },
    pipelineLocks: {}, adminSettings: { bleibt: true }, adminRecoveryLastRun: null,
    llmUsage: [{ id: "n1", politicianId: "mandat-a", history: HISTORIE }, { id: "n2", politicianId: "mandat-b" }],
    betriebskostenBudget: { calls: { offen: { status: "ungeklaert", reserved: 212000 } }, history: HISTORIE },
    kuenftigesFeld: { bleibt: true }
  };
}

globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input), method = options.method || "GET";
  const body = options.body ? JSON.parse(options.body) : null;
  const antwort = (status, daten) => {
    const text = JSON.stringify(daten);
    anfragen.push({ method, pfad: url.pathname, auswahl: url.searchParams.get("select"), zeile: url.searchParams.get("id"), body,
      bytes: Buffer.byteLength(text) + Buffer.byteLength(options.body || "") });
    return { ok: status < 400, status, text: async () => text };
  };
  if (url.pathname === "/rest/v1/helmut_auth_store_v2")
    return { ok: false, status: 404, text: async () => JSON.stringify({ code: "PGRST205",
      message: "Could not find the table 'public.helmut_auth_store_v2' in the schema cache" }) };
  if (url.pathname === "/rest/v1/helmut_store" && method === "GET") {
    return antwort(200, url.searchParams.get("id") === "eq.main-auth" ? [selectedRow("main-auth", blob, input)] : []);
  }
  if (url.pathname === "/rest/v1/rpc/helmut_auth_cas_patch_v1" || (url.pathname === "/rest/v1/helmut_store" && method === "PATCH")) {
    const rpc = url.pathname.includes("/rpc/");
    if (fremd) { const aendere = fremd; fremd = null; aendere(blob); blob._authStoreRevision = crypto.randomUUID(); }
    const erwartet = rpc ? body.p_expected_revision : url.searchParams.get("data->>_authStoreRevision").slice(3);
    if (erwartet !== blob._authStoreRevision) return antwort(200, []);
    if (rpc) {
      for (const feld of body.p_remove) delete blob[feld];
      blob = { ...blob, ...structuredClone(body.p_set), _authStoreRevision: body.p_new_revision };
    } else blob = body.data;
    return antwort(200, [{ id: "main-auth" }]);
  }
  if (url.pathname.startsWith("/rest/v1/rpc/")) return antwort(404, { code: "PGRST202" });
  return antwort(200, []);
};

// Zufallswerte und Uhrzeiten unterscheiden zwei Laeufe zwangslaeufig.
function vergleichbar(stand) {
  const { _authStoreRevision, ...rest } = stand;
  return JSON.parse(JSON.stringify(rest, (feld, wert) => {
    if (["id", "tokenHash", "passwordHash", "passwordSalt", "runId"].includes(feld) && typeof wert === "string"
      && !/^(chef|mandat|hilfe|[a-z]\d)$/.test(wert)) return `<${feld}>`;
    return typeof wert === "string" && /^\d{4}-\d\d-\d\dT/.test(wert) ? "<zeit>" : wert;
  }));
}
const gross = anfrage => (anfrage.auswahl === "data" && anfrage.zeile === "eq.main-auth") || /llmUsage|betriebskostenBudget/.test(anfrage.auswahl || "")
  || ["llmUsage", "betriebskostenBudget"].some(feld => Object.hasOwn(anfrage.body?.p_set || {}, feld));

let bestanden = 0;
async function pruefe(name, lauf) {
  process.env.HELMUT_AUTH_PATCH_V1 = "on";
  blob = bestand(); anfragen = []; angefasst = []; fremd = null;
  await lauf(); bestanden++; console.log("PASS " + name);
}

const KONTOVORGAENGE = {
  "Konto anlegen": () => accounts.createUser({ email: "neu@example.invalid", name: "Neu", role: "referent", password: "neues-passwort-1" }),
  "Mandat anlegen": () => accounts.createUser({ email: "neu@example.invalid", name: "Neues Mandat", role: "abgeordneter" }),
  "Anmeldung": () => accounts.loginUser("mandat", { email: "mandat@example.invalid", ip: "127.0.0.1" }),
  "Sitzung anlegen": () => accounts.createSession("mandat"),
  "Abmeldung": () => accounts.destroySession(TOKEN),
  "Kontoname aendern": () => accounts.updateUser("mandat", { name: "Anders" }),
  "E-Mail aendern widerruft Zugang": () => accounts.updateUser("mandat", { email: "anders@example.invalid" }),
  "Konto sperren widerruft Zugang": () => accounts.updateUser("mandat", { status: "deaktiviert" }),
  "Konto loeschen": () => accounts.deleteUser("hilfe", "chef"),
  "Zugangslink erstellen": () => accounts.createPasswordToken("mandat", "reset"),
  "Passwort setzen": () => accounts.setPasswordWithToken(LINK, "neues-passwort-1"),
  "Passwort setzen und anmelden": () => accounts.setPasswordAndCreateSession(LINK, "neues-passwort-1", { ip: "127.0.0.1" }),
  "Login zaehlen": () => accounts.markLogin("mandat"),
  "Zuweisung anlegen": () => accounts.addAssignment("hilfe", "mandat-b"),
  "Zuweisung entfernen": () => accounts.removeAssignment("hilfe", "mandat-a"),
  "Protokoll": () => accounts.recordAudit({ action: "test", userId: "chef" }),
  "Systemfehler": () => accounts.recordSystemError({ scope: "api", message: "timeout" }),
  "Tagesinput anlegen": () => accounts.addDailyInput({ politicianId: "mandat-a", title: "Neu", day: "2027-01-02" }),
  "Tagesinput entfernen": () => accounts.removeDailyInput("i1", "mandat-a"),
  "Prozesslauf": () => storage.recordProcessRun({ process: "probe", runId: "r1", status: "success" }),
  "Wiederholungszaehler": async () => assert.equal(await storage.saveUnderstandingRetries({ a: 1 }), true),
  "Vormerkungen": async () => assert.equal(await storage.saveUpdateRetries({ a: 1 }), true),
  "Webhookstand": () => storage.saveMonitoringDeliveryState({ eventId: "e", at: "2027-01-02T00:00:00.000Z" }),
  "Wiederanlaufstand": () => storage.saveAdminRecoveryLastRun({ status: "running" }),
  "Quellenmodus-Messung": () => storage.saveSourceModeShadowRun({ alt: { fehlerQuellen: [] } })
};

// ── Teil 2: Nutzungsliste ───────────────────────────────────────────────────
const JETZT = Date.parse("2027-01-02T12:00:00.000Z"), TAG = 86400000;
const VERTRAG = { version: 1, profileId: "synthetisch", startsAt: "2026-11-05T00:00:00.000Z", dailyLimitUsd: 2, totalLimitUsd: 60,
  route: { provider: "azure", responsesUrl: "https://offline.openai.azure.com/openai/v1/responses", model: "gpt-5-mini" } };
const UMGEBUNG = { [betrieb.ENV]: JSON.stringify(VERTRAG) };
const auftrag = { version: EU.ORDER_VERSION, serviceContractHash: EU.HASH };

// 10.000 Eintraege ueber 200 Tage, dazu ein gueltiges Betriebsbuch mit offenen Altbuchungen.
function kostenstand() {
  const llmUsage = Array.from({ length: 10000 }, (_, i) => ({ id: `n${i}`, createdAt: new Date(JETZT - i * 1728000).toISOString(),
    politicianId: i % 3 ? null : "mandat-a", callType: "understanding", model: "gpt-5-mini", runId: null,
    promptTokens: 1000 + i, completionTokens: 100, totalTokens: 1100 + i, estimatedCost: 0.0005 + i / 1e7, success: true }));
  const contract = betrieb.vertrag(UMGEBUNG);
  const buch = { version: 1, contractHash: contract.contractHash, contract, bound: 0, calls: {}, frozen: null };
  const buche = (createdAt, status, beleg) => {
    const id = crypto.randomUUID(), reserved = betrieb.kosten(400000, 3000);
    const cost = beleg && betrieb.kosten(beleg.promptTokens, beleg.completionTokens);
    buch.calls[id] = { id, day: createdAt.slice(0, 10), reserved, maxOutputTokens: 3000, model: "gpt-5-mini", requestHash: "a".repeat(64),
      createdAt, contractHash: contract.contractHash, runId: null, callType: "understanding", politicianId: null, status,
      ...(beleg ? { cost, usageReceiptId: beleg.id } : {}) };
    buch.bound += beleg ? cost : reserved;
  };
  for (const beleg of llmUsage.filter(e => e.createdAt >= VERTRAG.startsAt && !e.politicianId).slice(0, 400))
    buche(new Date(Date.parse(beleg.createdAt) - 1000).toISOString(), "abgerechnet", beleg);
  buche("2026-11-06T10:00:00.000Z", "ungeklaert");
  return { llmUsage, testKostenAuftrag: auftrag, betriebskostenBudget: buch,
    testKostenTage: { "2026-08-01": { calls: { alt: { status: "ungeklaert", createdAt: "2026-08-01T10:00:00.000Z" } } } } };
}
async function zahlen(auth) {
  const deps = { readAuth: async () => structuredClone(auth), env: UMGEBUNG, mitBetriebsbuch: true };
  const buch = auth.betriebskostenBudget, iso = new Date(JETZT).toISOString();
  const ohneListe = ({ fenster, ...rest }) => rest;
  return JSON.parse(JSON.stringify({
    deckel: betrieb.pruefeBuch(buch, betrieb.vertrag(UMGEBUNG)), tag: betrieb.tagesstand(buch, iso.slice(0, 10), UMGEBUNG),
    heute: await storage.getLlmUsageBreakdownToday(iso, deps), monat: await storage.getLlmCostSince(null, "2027-01-01", iso, deps),
    vormonat: await storage.getLlmCostSince("mandat-a", "2026-12-01", iso, deps),
    ...Object.fromEntries(await Promise.all([1, 7, 30, 90].map(async days =>
      [`tage${days}`, ohneListe(await storage.getAdminStatsCosts({ days, referenceIso: iso }, deps))]))),
    abgleich: abgleich.bewerteOffene(buch, auth.llmUsage, { jetztMs: JETZT, stalenessMs: 0 })
  }));
}
const plane = auth => ring.plane(auth, { jetztMs: JETZT, ringMax: storage.LLM_USAGE_RING_MAX });

(async () => {
  const stumm = console.error; console.error = () => {};
  try {
    for (const [name, vorgang] of Object.entries(KONTOVORGAENGE)) {
      await pruefe(`${name}: nur eigene Felder, gleiches Ergebnis wie der Gesamtweg`, async () => {
        const start = structuredClone(blob);
        await vorgang();
        const feldweg = vergleichbar(blob), feldanfragen = anfragen;
        assert.deepEqual(feldanfragen.filter(gross).map(a => a.auswahl || Object.keys(a.body.p_set)), []);
        assert.deepEqual([...new Set(angefasst.filter(a => !a.erlaubt).map(a => a.feld))], [], "nicht angeforderte Felder");
        assert.notDeepEqual(feldweg, vergleichbar(start), "der Vorgang muss etwas aendern");
        process.env.HELMUT_AUTH_PATCH_V1 = "off";
        blob = start; anfragen = [];
        await vorgang();
        // Der Gesamtweg ergaenzt leere Standardfelder; sonst sind beide Staende gleich.
        assert.deepEqual({ sourceModeShadowLastRun: null, monitoringWebhookDelivery: null, ...feldweg },
          { sourceModeShadowLastRun: null, monitoringWebhookDelivery: null, ...vergleichbar(blob) });
      });
    }
    await pruefe("Anmeldung uebertraegt keine Kostenhistorie", async () => {
      await KONTOVORGAENGE.Anmeldung();
      const bytes = anfragen.reduce((summe, a) => summe + a.bytes, 0);
      assert(bytes < 10000, `uebertragen: ${bytes}`);
    });
    await pruefe("Auskunft und Kundenloeschung bleiben vollstaendig, fremde Nutzung bleibt", async () => {
      const auskunft = await accounts.exportAuthDataForPolitician("mandat-a");
      assert.deepEqual(Object.entries(auskunft).filter(([k]) => k !== "vollstaendig").map(([k, v]) => [k, v.length]),
        [["konten", 1], ["sitzungen", 1], ["passwortLinks", 1], ["zuweisungen", 1], ["tagesinputs", 1], ["auditEreignisse", 1],
          ["kiNutzung", 1], ["systemFehler", 1]]);
      const geld = JSON.stringify(blob.betriebskostenBudget);
      const ergebnis = await accounts.deleteAuthDataForPolitician("mandat-a");
      assert.equal(ergebnis.ok, true);
      assert(Object.values(ergebnis.before).every(n => n === 1) && Object.values(ergebnis.verifiziert).every(n => n === 0));
      assert.deepEqual(blob.llmUsage, [{ id: "n2", politicianId: "mandat-b" }]);
      assert.deepEqual(blob.users.map(u => u.id), ["chef", "hilfe"]);
      assert.equal(JSON.stringify(blob.betriebskostenBudget), geld);
      assert.deepEqual(blob.kuenftigesFeld, { bleibt: true });
      assert(anfragen.every(a => a.auswahl !== "data" && !/betriebskostenBudget/.test(a.auswahl || "")));
    });
    await pruefe("Kundenloeschung kuerzt die Nutzung anderer Mandate beim EU-Auftrag nicht", async () => {
      blob.testKostenAuftrag = auftrag;
      blob.llmUsage.push(...Array.from({ length: 6000 }, (_, i) => ({ id: `b${i}`, politicianId: "mandat-b" })));
      assert.equal((await accounts.deleteAuthDataForPolitician("mandat-a")).ok, true);
      assert.equal(blob.llmUsage.length, 6001);
    });
    await pruefe("Ein nicht gelesenes Feld wird nie ueberschrieben", async () => {
      const vorher = JSON.stringify(blob);
      await assert.rejects(echteMutation(store => { store.auditEvents = [{ id: "neu" }]; }, { fields: ["users"] }),
        { code: "AUTH_STORE_FIELD_UNDECLARED" });
      assert.equal(JSON.stringify(blob), vorher);
    });
    await pruefe("Konflikt: eigener Prozesslauf und fremde Anmeldung bleiben beide erhalten", async () => {
      fremd = stand => { stand.sessions.push({ id: "s9", userId: "chef" }); stand.processRuns.unshift({ runId: "fremd", process: "x" }); };
      assert.equal((await storage.recordProcessRun({ process: "probe", runId: "r1" }, { relationalAktiv: false })).ok, true);
      assert.deepEqual(blob.processRuns.map(r => r.runId), ["r1", "fremd", "alt"]);
      assert(blob.sessions.some(s => s.id === "s9"));
    });
    for (const [feld, lese, speichere] of [["updateRetries", "getUpdateRetries", "saveUpdateRetries"],
      ["understandingRetries", "getUnderstandingRetries", "saveUnderstandingRetries"]]) {
      await pruefe(`${feld}: zwei gleichzeitige Laeufe verlieren keine Zaehler`, async () => {
        blob[feld] = { eins: 1, zwei: 2 };
        const a = await storage[lese](), b = await storage[lese]();
        a.eins = 2; delete a.zwei; b.drei = 1;
        assert.equal(await storage[speichere](b), true);
        fremd = stand => { stand[feld].vier = 1; };
        assert.equal(await storage[speichere](a), true);
        assert.deepEqual(blob[feld], { eins: 2, drei: 1, vier: 1 });
        b.drei = 2; assert.equal(await storage[speichere](b), true);
        assert.deepEqual(blob[feld], { eins: 2, drei: 2, vier: 1 });
      });
    }

    const vorher = kostenstand(), bild = JSON.stringify(vorher), plan = plane(vorher);
    await pruefe("Nutzungsliste: Deckel, Tages- und Gesamtsummen bleiben auf den Cent gleich", async () => {
      assert(plan.entfernt > 3000, `entfernt: ${plan.entfernt}`);
      assert.deepEqual(await zahlen({ ...vorher, llmUsage: plan.liste }), await zahlen(vorher));
      assert.equal(JSON.stringify(vorher), bild, "Planung aendert nichts");
    });
    await pruefe("Nutzungsliste: neueste 5.000, 92 Tage und Belege offener Buchungen bleiben", async () => {
      const bleibt = new Set(plan.liste.map(e => e.id));
      const offen = [Date.parse("2026-08-01T10:00:00.000Z")];
      vorher.llmUsage.forEach((e, i) => {
        const t = Date.parse(e.createdAt);
        const schutz = i < 5000 || t >= JETZT - 92 * TAG || offen.some(o => Math.abs(t - o) <= 600000);
        assert.equal(bleibt.has(e.id), schutz, `Eintrag ${i}`);
      });
      const dicht = { ...vorher, llmUsage: vorher.llmUsage.map((e, i) => ({ ...e, createdAt: new Date(JETZT - i * 60000).toISOString() })) };
      assert.equal(plane(dicht).entfernt, 0, "innerhalb von 92 Tagen faellt nichts weg");
    });
    await pruefe("Nutzungsliste: laufender oder fehlender Testauftrag und mehrdeutiger Beleg kuerzen nichts", async () => {
      assert.equal(ring.plane(vorher, { jetztMs: Date.parse("2026-10-20T00:00:00Z"), ringMax: 5000 }).grund, "testauftrag-laeuft");
      assert.equal(plane({ ...vorher, testKostenAuftrag: null }).grund, "kein-testauftrag");
      // Zwei passende Belege mit derselben Kennung: einer davon fiele weg, der andere wuerde eindeutig.
      const doppelt = structuredClone(vorher), offen = Object.values(doppelt.betriebskostenBudget.calls).find(c => c.status === "ungeklaert");
      const beleg = { ...doppelt.llmUsage[10], id: "doppelt", politicianId: null, createdAt: new Date(Date.parse(offen.createdAt) + 1000).toISOString() };
      doppelt.llmUsage = doppelt.llmUsage.filter(e => Math.abs(Date.parse(e.createdAt) - Date.parse(offen.createdAt)) > 600000);
      doppelt.llmUsage.splice(3000, 0, beleg); doppelt.llmUsage.push({ ...beleg, createdAt: "2026-07-01T00:00:00.000Z" });
      assert.equal(plane(doppelt).grund, "abgleich-abweichend");
    });
    await pruefe("Nutzungsliste: Schalter aus liest nichts, trocken schreibt nichts, an schreibt nur die Liste", async () => {
      for (const wert of [undefined, "", "1", "on", "quatsch"]) assert.equal(ring.modus({ HELMUT_LLM_USAGE_RING: wert }), "aus");
      // Der Worker rechnet mit der echten Uhr; der Bestand liegt dafuer weit genug zurueck.
      const verschoben = Date.now() - JETZT, log = console.log, zeilen = [];
      Object.assign(blob, structuredClone(vorher));
      blob.llmUsage.forEach(e => { e.createdAt = new Date(Date.parse(e.createdAt) + Math.min(0, verschoben)).toISOString(); });
      const stand = JSON.stringify(blob);
      assert.equal(await worker.betreibeNutzungsring({}), null);
      assert.equal(anfragen.length, 0);
      console.log = zeile => zeilen.push(JSON.parse(zeile));
      try {
        await worker.betreibeNutzungsring({ HELMUT_LLM_USAGE_RING: "trocken" });
        assert.equal(JSON.stringify(blob), stand);
        fremd = s => { s.llmUsage.unshift({ id: "zwischendurch", createdAt: new Date().toISOString() }); };
        await worker.betreibeNutzungsring({ HELMUT_LLM_USAGE_RING: "an" });
      } finally { console.log = log; }
      assert.deepEqual(zeilen.map(z => z.ereignis), ["nutzungsring-trocken", "nutzungsring"]);
      assert(zeilen[1].entfernt > 3000 && zeilen[1].verbleibend === blob.llmUsage.length);
      assert.equal(blob.llmUsage[0].id, "zwischendurch");
      assert.deepEqual(Object.keys(anfragen.filter(a => a.body).at(-1).body.p_set), ["llmUsage"]);
      const { llmUsage: _a, _authStoreRevision: _b, ...rest } = blob, { llmUsage: _c, _authStoreRevision: _d, ...alt } = JSON.parse(stand);
      assert.deepEqual(rest, alt);
    });
    console.log(`\n${bestanden} Pruefungen bestanden. Ausschliesslich offline.`);
  } finally { console.error = stumm; globalThis.fetch = echterFetch; }
})().catch(error => { console.error(error); process.exitCode = 1; });
