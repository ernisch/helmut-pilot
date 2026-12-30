"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { entscheide, leererMerkstand, leseErgebnis, leseAbnahme, gesperrteDateien } = require("../infra/mac/motor-waechter");
const sperrregeln = require("../infra/mac/motor-waechter-sperre");
const { auszug, meldungsInstanz } = require("../infra/hetzner/waechter-stand");
const meldung = require("./waechter-meldung");
const WAECHTER = path.join(__dirname, "../infra/mac/motor-waechter.js");

const T = Date.parse("2026-12-30T13:20:00Z"); // 14:20 Uhr Berlin
const TAG = "2026-12-30";
const modus = (neu = [], x = {}) => ({ tag: TAG, neu, bekannt: neu, verpasst: {}, offen: neu, gelaufen: new Date(T - 8 * 60000).toISOString(), ...x });
const stand = (neu, x) => ({ version: 1, jetzt: new Date(T).toISOString(), betrieb: modus(neu, x), morgen: modus() });
// Laufender Betrieb, Tagesprüfung heute schon erledigt.
const merk = (x = {}) => ({ ...leererMerkstand(), gestartet: "2026-12-20T08:00:00.000Z", tagespruefung: TAG, ...x });
const versuch = (ergebnis, vorStunden, code = "quellenlauf-fehlgeschlagen") =>
  ({ zeit: new Date(T - vorStunden * 3600000).toISOString(), codes: [code], erholt: ergebnis === "erholt" ? [code] : [], ergebnis });

test("ruhiger Betrieb startet keine KI, auch nicht bei bekannten offenen Befunden", () => {
  assert.equal(entscheide({ stand: stand([]), merk: merk(), jetztMs: T }).ki, false);
  const bekannt = stand([], { bekannt: ["auftraege-terminal-offen"], offen: ["auftraege-terminal-offen"] });
  assert.equal(entscheide({ stand: bekannt, merk: merk(), jetztMs: T }).ki, false);
});

test("ein neuer Befund startet genau eine Reparatur", () => {
  const s = stand(["quellenlauf-fehlgeschlagen"]);
  const e = entscheide({ stand: s, merk: merk(), jetztMs: T });
  assert.equal(e.ki, true);
  assert.deepEqual(e.reparieren.map(f => f.code), ["quellenlauf-fehlgeschlagen"]);
  const gesehen = Object.fromEntries(e.reparieren.map(f => [f.schluessel, new Date(T).toISOString()]));
  assert.equal(entscheide({ stand: s, merk: merk({ gesehen }), jetztMs: T }).ki, false);
});

test("ein nicht zugestellter Alarm geht nicht verloren", () => {
  const s = stand([], { verpasst: { "serverfehler-im-letzten-stundenfenster": new Date(T).toISOString() } });
  assert.equal(entscheide({ stand: s, merk: merk(), jetztMs: T }).ki, true);
});

test("gescheiterte Reparatur wird gemeldet statt wiederholt", () => {
  for (const ergebnis of ["nicht-geloest", "braucht-betreiber", "abgebrochen", "korrektur-bereit"]) {
    const e = entscheide({ stand: stand(["quellenlauf-fehlgeschlagen"]), merk: merk({ versuche: [versuch(ergebnis, 30)] }), jetztMs: T });
    assert.equal(e.ki, false);
    assert.equal(e.melden.length, 1);
  }
});

test("Befund war weg und kommt wieder: ein zweiter Versuch, dann der Betreiber", () => {
  const s = stand(["quellenlauf-fehlgeschlagen"]);
  assert.equal(entscheide({ stand: s, merk: merk({ versuche: [versuch("erholt", 30)] }), jetztMs: T }).ki, true);
  const e = entscheide({ stand: s, merk: merk({ versuche: [versuch("erholt", 60), versuch("erholt", 30)] }), jetztMs: T });
  assert.equal(e.ki, false);
  assert.equal(e.melden.length, 1);
});

test("erster Start repariert keinen Altbestand", () => {
  const e = entscheide({ stand: stand(["quellenlauf-fehlgeschlagen"], { tag: "2026-12-26" }), merk: leererMerkstand(), jetztMs: T });
  assert.equal(e.ki, false);
  assert.equal(e.erledigt.length, 1);
});

test("auf unsicherem Stand startet keine KI und der Fall bleibt stehen", () => {
  const faellig = merk({ tagespruefung: null });
  for (const s of [null, { ...stand(["quellenlauf-fehlgeschlagen"]), morgen: null }, stand(["quellenlauf-fehlgeschlagen"], { offen: null }),
    stand(["quellenlauf-fehlgeschlagen"], { gelaufen: new Date(T - 80 * 60000).toISOString() })]) {
    const e = entscheide({ stand: s, merk: faellig, jetztMs: T });
    assert.ok(e.blind);
    assert.equal(e.ki, false);
    assert.equal(e.erledigt.length, 0);
  }
});

test("ein Befund, der schon wieder weg ist, startet keine Reparatur", () => {
  const e = entscheide({ stand: stand(["quellenlauf-fehlgeschlagen"], { offen: [] }), merk: merk(), jetztMs: T });
  assert.equal(e.ki, false);
  assert.equal(e.erledigt.length, 1);
});

test("Morgenbefunde gehören der Tagesprüfung: einmal täglich ab 9 Uhr, nach einer Reparatur", () => {
  const morgens = { ...stand([]), morgen: modus(["radar-veraltet"]) };
  assert.equal(entscheide({ stand: morgens, merk: merk(), jetztMs: T }).ki, false);
  const faellig = merk({ tagespruefung: "2026-12-29" });
  assert.equal(entscheide({ stand: morgens, merk: faellig, jetztMs: T }).tagespruefung, true);
  const e = entscheide({ stand: stand(["lease-abgelaufen"]), merk: faellig, jetztMs: T });
  assert.equal(e.tagespruefung, false);
  assert.equal(e.reparieren.length, 1);
  const frueh = Date.parse("2026-12-30T07:50:00Z"); // 08:50 Uhr Berlin
  assert.equal(entscheide({ stand: stand([], { gelaufen: new Date(frueh).toISOString() }), merk: faellig, jetztMs: frueh }).ki, false);
});

test("Tageslimit begrenzt Reparaturen", () => {
  const versuche = [1, 2, 3].map(h => versuch("erholt", h, "anderer-befund"));
  const e = entscheide({ stand: stand(["lease-abgelaufen"]), merk: merk({ versuche }), jetztMs: T });
  assert.equal(e.ki, false);
  assert.equal(e.tageslimit, true);
});

test("unlesbar, unvollständig oder veraltet ist nie in Ordnung", () => {
  const b = s => entscheide({ stand: s, merk: merk(), jetztMs: T }).blind;
  assert.equal(b(null), "zugang");
  assert.equal(b({ ...stand([]), morgen: null }), "stand-unvollstaendig");
  assert.equal(b(stand([], { offen: null })), "stand-unvollstaendig");
  assert.equal(b(stand([], { gelaufen: new Date(T - 80 * 60000).toISOString() })), "pruefung-steht");
  assert.equal(b(stand([], { gelaufen: "unsinn" })), "pruefung-steht");
  assert.equal(b(stand([])), null);
});

test("ein Abschluss ohne klares Ergebnis gilt nicht als gelöst", () => {
  assert.equal(leseErgebnis("Alles prima gelöst.").ergebnis, "nicht-geloest");
  assert.equal(leseErgebnis("ERGEBNIS=super\nMELDUNG=x").ergebnis, "nicht-geloest");
  assert.equal(leseErgebnis("ERGEBNIS=geloest\nMELDUNG=x").ergebnis, "nicht-geloest");
  assert.deepEqual(leseErgebnis("Text\nERGEBNIS=korrektur-bereit\nMELDUNG=Der Abruf läuft wieder."), { ergebnis: "korrektur-bereit", meldung: "Der Abruf läuft wieder." });
});

test("der Server gibt nur Codes und Zeitpunkte heraus", () => {
  const a = auszug({ gemeldet: { tag: TAG, codes: ["lease-abgelaufen", "Max Muster <a@b.de>"] }, bekannt: { "https://geheim": TAG },
    verpasst: { "lease-abgelaufen": "2026-12-30T10:00:00Z" }, zustellung: { reason: "geheim" } });
  assert.deepEqual(a, { tag: TAG, neu: ["lease-abgelaufen"], bekannt: [], verpasst: { "lease-abgelaufen": "2026-12-30T10:00:00.000Z" } });
});

test("die Abnahme gilt nur bei einem eindeutigen Ja", () => {
  assert.equal(leseAbnahme("ABNAHME=ja\nGRUND=Ursache behoben.").ja, true);
  for (const t of ["", "Sieht gut aus.", "ABNAHME=nein\nGRUND=x", "ABNAHME=ja\nABNAHME=nein", "ABNAHME=ja, aber"]) assert.equal(leseAbnahme(t).ja, false, t);
});

test("die KI ändert nur Fachcode, Tests und Dokumentation", () => {
  const zu = [".github/workflows/ci.yml", ".claude/settings.json", ".gitattributes", "infra/mac/motor-waechter.js", "supabase/migrations/x.sql", "AGENTS.md", "CLAUDE.md",
    "claude.md", "Claude.md", "Dockerfile", "package.json", "package-lock.json", "helmut-flags.json", "sub/.git", "node_modules/x/index.js", "docs/x.js",
    "scripts/hetzner-app-direkt.js", "scripts/lokal.js", "scripts/ci-pruefplan.js", "scripts/health-watch-check.js", "scripts/motor-waechter-test.js", "scripts/waechter-meldung.js",
    ...["alarm-payload.js", "betriebsalarm.js", "betriebsmonitor.js", "befundklassen.js", "monitoring-webhook.js", "quellen-abschluss.js", "zeitplan.json", "llm-budget.js",
      "betriebskosten-deckel.js", "cost-model.js", "auth.js", "accounts.js", "tenant-context.js", "retention.js", "mandatsloeschung.js", "mail-transport.js", "push.js",
      "flags.js", "cron-fairness.js", "release-wartung.js", "kommunikationsriegel.js", "redact.js",
      "quellen-tagesbetrieb.js", "op03-runtime.js", "op03-kontowechsel.js", "op03-buero-beleg.js", "herausgeber.js"].map(d => "lib/helmut/" + d)];
  const auf = ["lib/helmut/scheduler.js", "lib/helmut/quellenarchitektur/faelligkeitsabgleich.js", "scripts/quellen-faelligkeiten-test.js", "server.js", "docs/WEITERMACHEN.md"];
  assert.deepEqual(gesperrteDateien([...zu, ...auf]), zu);
  for (const d of [...auf, ...zu.filter(d => d.startsWith("lib/"))]) assert.ok(fs.existsSync(path.join(__dirname, "..", d)), d);
});

test("eine heikle Datei bleibt auch in anderer Schreibweise gesperrt", () => {
  assert.deepEqual(gesperrteDateien(["lib/helmut/Auth.js", "lib/helmut/OP03-Runtime.js"]), ["lib/helmut/Auth.js", "lib/helmut/OP03-Runtime.js"]);
});

test("bei einem Zustellfehler gilt ein neuer Befund nicht als erledigt", () => {
  const e = entscheide({ stand: stand(["quellenlauf-fehlgeschlagen"], { offen: ["alarm-nicht-zugestellt"] }), merk: merk(), jetztMs: T });
  assert.deepEqual([e.reparieren, e.erledigt], [[], []]);
});

test("nichts gefunden, aber der Befund bleibt: Der Betreiber hört davon, genau einmal", () => {
  const v = { ...versuch("nichts-gefunden", 2), ende: new Date(T - 3600000).toISOString() };
  const bekannt = stand([], { offen: ["quellenlauf-fehlgeschlagen"] });
  const fuer = (s, x = {}) => entscheide({ stand: s, merk: merk({ versuche: [{ ...v, ...x }] }), jetztMs: T }).widerspruch;
  assert.deepEqual(fuer(bekannt), ["quellenlauf-fehlgeschlagen"]);
  assert.deepEqual(fuer(bekannt, { nachgemeldet: "2026-12-30T12:30:00Z" }), []);
  assert.deepEqual(fuer(bekannt, { ende: new Date(T).toISOString() }), [], "erst eine Prüfung nach dem Lauf zählt");
  assert.deepEqual(fuer(stand([])), []);
  assert.deepEqual(fuer(bekannt, { ergebnis: "abgebrochen", ende: undefined }), ["quellenlauf-fehlgeschlagen"], "auch ein Absturz bleibt nicht still");
});

test("Datenbank: nur die vorbereiteten Leseabfragen, wortgleich und im richtigen Projekt", () => {
  const frage = (query, tool_name = sperrregeln.SQL_WERKZEUG, project_id = sperrregeln.PROJEKT) =>
    sperrregeln.hookEntscheidung({ tool_name, tool_input: { query, project_id } }).hookSpecificOutput.permissionDecision;
  for (const sql of Object.values(sperrregeln.ABFRAGEN)) {
    assert.equal(frage(sql), "allow");
    assert.match(sql, /^BEGIN READ ONLY; SELECT [^;]+ LIMIT 20; ROLLBACK;$/);
    assert.doesNotMatch(sql, /payload|tenant_id|user_id|source_name/);
    assert.equal(frage(sql + " DELETE FROM public.helmut_jobs;"), "deny");
    assert.equal(frage(sql, "mcp__claude_ai_Supabase__apply_migration"), "deny");
    assert.equal(frage(sql, undefined, "anderes"), "deny");
  }
  assert.equal(frage("SELECT 1"), "deny");
  assert.equal(frage("x", "mcp__claude_ai_Gmail__send_message"), "deny");
  const hook = eingabe => JSON.parse(spawnSync(process.execPath, [path.join(__dirname, "../infra/mac/motor-waechter-sperre.js")],
    { input: eingabe, encoding: "utf8" }).stdout).hookSpecificOutput.permissionDecision;
  assert.equal(hook("kaputt"), "deny");
  assert.equal(hook(JSON.stringify({ tool_name: sperrregeln.SQL_WERKZEUG, tool_input: { project_id: sperrregeln.PROJEKT, query: Object.values(sperrregeln.ABFRAGEN)[0] } })), "allow");
});

test("die Sperre schließt Netz, Schlüssel und fremde Ordner", () => {
  const e = sperrregeln.einstellungen({ ordner: "/Volumes/X/kopie", repo: "/Volumes/X", temp: "/private/tmp/hw-1", schreiben: true });
  assert.equal(e.permissions.defaultMode, "dontAsk");
  assert.deepEqual(e.permissions.allow, ["Bash", "Edit(//Volumes/X/kopie/**)"]);
  assert.deepEqual([e.sandbox.enabled, e.sandbox.failIfUnavailable, e.sandbox.allowUnsandboxedCommands], [true, true, false]);
  assert.deepEqual(e.sandbox.network, { allowedDomains: [], strictAllowlist: true });
  assert.deepEqual(e.sandbox.filesystem.allowRead, ["/Volumes/X/kopie", "/Volumes/X/node_modules", "/private/tmp/hw-1"]);
  assert.deepEqual(e.sandbox.filesystem.allowWrite, ["/private/tmp/hw-1"]);
  assert.ok(e.sandbox.filesystem.denyWrite.includes(`/private/tmp/claude-${process.getuid()}`));
  for (const p of ["/Users", "/Volumes", "/Library/Keychains", "/private/tmp", "/private/var/tmp", "/private/var/folders"]) assert.ok(e.sandbox.filesystem.denyRead.includes(p));
  assert.deepEqual(sperrregeln.einstellungen({ ordner: "/k", repo: "/r", temp: "/t", schreiben: false }).permissions.allow, ["Bash"]);
});

test("Handy-Meldung: nur feste Arten, nie freier Text", async () => {
  assert.equal(meldungsInstanz("melde bereit 1905"), "bereit-1905");
  assert.equal(meldungsInstanz("melde braucht-dich"), "braucht-dich");
  for (const b of ["", "id", "melde", "melde bereit", "melde bereit 0", "melde braucht-dich 5", "melde bereit 5; id", "melde bereit 5\nid", "melde hallo"]) assert.equal(meldungsInstanz(b), null, b);
  assert.match(meldung.text("bereit-1905"), /Reparatur 1905 prüfen und live stellen/);
  assert.match(meldung.text("ki-nicht-gestartet"), /Motor-Wächter/);
  for (const i of ["bereit", "braucht-dich-5", "constructor", "", undefined]) assert.equal(meldung.text(i), null);
  const gesendet = [];
  const deps = { env: { HELMUT_MONITORING_WEBHOOK_URL: "https://alarm.example.com/hook" }, sleep: async () => {},
    fetch: async (ziel, opt) => { gesendet.push(JSON.parse(opt.body)); return { ok: true, status: 200 }; } };
  assert.equal(await meldung.sende("bereit-7", deps), true);
  assert.equal(gesendet.length, 1);
  assert.match(gesendet[0].text, /Nr\. 7/);
  assert.equal(await meldung.sende("quatsch", deps), false);
  assert.equal(await meldung.sende("bereit-7", { ...deps, env: {} }), false);
});

// Ganzer Ablauf mit echtem Git in einem Wegwerf-Repository. Server, KI und GitHub sind nachgestellt.
const BEREIT = "ERGEBNIS=korrektur-bereit\nMELDUNG=Behoben.";
function ablauf({ codes = ["quellenlauf-fehlgeschlagen"], ergebnis = BEREIT, abnahme = "ABNAHME=ja\nGRUND=Ursache behoben.", datei = "lib/helmut/a.js", angemeldet = true, handy = true }) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "waechter-")));
  const bin = path.join(home, "bin"), ablage = path.join(home, "Library/Application Support/Helmut-Waechter"), repo = path.join(home, "repo"), fern = path.join(home, "fern.git");
  fs.mkdirSync(bin); fs.mkdirSync(ablage, { recursive: true });
  const git = (...a) => { const r = spawnSync("git", a, { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  git("init", "-q", "--bare", "-b", "main", fern); git("init", "-q", "-b", "main", repo);
  for (const [k, w] of [["user.name", "T"], ["user.email", "t@example.invalid"], ["commit.gpgsign", "false"]]) git("-C", repo, "config", k, w);
  git("-C", repo, "commit", "-q", "--allow-empty", "-m", "Start"); git("-C", repo, "remote", "add", "origin", fern); git("-C", repo, "push", "-q", "origin", "main");
  const jetzt = new Date();
  const tag = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(jetzt);
  const m = neu => ({ tag, neu, bekannt: neu, verpasst: {}, offen: neu, gelaufen: jetzt.toISOString() });
  const programm = (name, js) => fs.writeFileSync(path.join(bin, name), `#!${process.execPath}\nconst a=process.argv.slice(2),fs=require("fs"),cp=require("child_process");` +
    `fs.appendFileSync(${JSON.stringify(path.join(home, "aufrufe"))},JSON.stringify([${JSON.stringify(name)},...a])+"\\n");${js}`, { mode: 0o755 });
  programm("ssh", `if(a.includes("melde")){console.log(${JSON.stringify(handy ? "gemeldet" : "nicht-gemeldet")});process.exit(${handy ? 0 : 1})}console.log(fs.readFileSync(${JSON.stringify(path.join(home, "stand.json"))},"utf8"))`);
  const setzeStand = x => fs.writeFileSync(path.join(home, "stand.json"), JSON.stringify({ version: 1, betrieb: { ...m(codes), gelaufen: new Date().toISOString(), ...x }, morgen: m([]) }));
  setzeStand({});
  programm("osascript", "");
  programm("gh", `console.log(a[1]==="list"?"[]":"https://github.com/x/y/pull/77")`);
  programm("claude", `if(a[0]==="auth"){console.log('{"loggedIn": ${angemeldet}}');process.exit()}
    const auftrag=fs.readFileSync(0,"utf8"),pruefen=auftrag.startsWith("Du nimmst");
    fs.writeFileSync(${JSON.stringify(home)}+(pruefen?"/abnahme.txt":"/auftrag.txt"),auftrag);
    if(!pruefen&&${JSON.stringify(datei)}){fs.mkdirSync(require("path").dirname(${JSON.stringify(datei)}),{recursive:true});fs.writeFileSync(${JSON.stringify(datei)},"x");cp.execSync("git add -A && git commit -qm Korrektur")}
    console.log(JSON.stringify({result:pruefen?${JSON.stringify(abnahme)}:${JSON.stringify(ergebnis)}}))`);
  const schreibeMerk = x => fs.writeFileSync(path.join(ablage, "merkstand.json"), JSON.stringify({ ...leererMerkstand(), gestartet: "2026-01-01T00:00:00.000Z", tagespruefung: tag, ...x }));
  schreibeMerk({});
  const laufe = () => {
    fs.rmSync(path.join(home, "aufrufe"), { force: true });
    const r = spawnSync(process.execPath, [WAECHTER], { env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, HELMUT_WAECHTER_REPO: repo, GEHEIM: "x" }, cwd: home, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const aufrufe = fs.readFileSync(path.join(home, "aufrufe"), "utf8").trim().split("\n").map(z => JSON.parse(z));
    return { aufrufe, kopien: fs.existsSync(path.join(repo, ".claude/worktrees")) ? fs.readdirSync(path.join(repo, ".claude/worktrees")) : [], ki: aufrufe.filter(z => z[0] === "claude" && z[1] === "-p"), pr: aufrufe.filter(z => z[0] === "gh" && z[2] === "create"),
      handy: aufrufe.filter(z => z[0] === "ssh" && z.includes("melde")).map(z => z.slice(z.indexOf("melde") + 1).join(" ")),
      lokal: git("-C", repo, "for-each-ref", "--format=%(refname)", "refs/heads", "refs/waechter").trim().split("\n").filter(b => b !== "refs/heads/main"),
      fern: git("-C", fern, "branch", "--format=%(refname:short)").split("\n").filter(b => b !== "main"),
      merk: JSON.parse(fs.readFileSync(path.join(ablage, "merkstand.json"), "utf8")) };
  };
  return { laufe, home, repo, schreibeMerk, setzeStand, ende: () => fs.rmSync(home, { recursive: true, force: true }) };
}
const mitAblauf = (name, opt, pruefe) => test("Ablauf: " + name, () => { const a = ablauf(opt); try { pruefe(a); } finally { a.ende(); } });

mitAblauf("Korrektur wird abgenommen, als Pull Request geöffnet, gemeldet und nie gemergt", {}, a => {
  const r = a.laufe();
  assert.equal(r.ki.length, 2);
  assert.equal(r.pr.length, 1);
  assert.equal(r.fern.length, 1);
  assert.deepEqual(r.handy, ["bereit 77"]);
  assert.equal(r.merk.versuche[0].ergebnis, "korrektur-bereit");
  assert.ok(!r.aufrufe.some(z => z.includes("merge")));
  for (const z of r.ki) {
    assert.equal(z[z.indexOf("--setting-sources") + 1], "");
    assert.equal(z[z.indexOf("--permission-mode") + 1], "dontAsk");
    assert.equal(JSON.parse(z[z.indexOf("--settings") + 1]).sandbox.enabled, true);
  }
  assert.doesNotMatch(r.ki[1][r.ki[1].indexOf("--tools") + 1], /Edit|Write/);
  assert.doesNotMatch(fs.readFileSync(path.join(a.home, "auftrag.txt"), "utf8") + fs.readFileSync(path.join(a.home, "abnahme.txt"), "utf8"), /\{\{|undefined/);
  const zweiter = a.laufe();
  assert.equal(zweiter.ki.length, 0);
  assert.deepEqual(zweiter.handy, []);
});

for (const [name, opt, laeufe] of [
  ["abgelehnte Korrektur verlässt den Mac nicht", { abnahme: "ABNAHME=nein\nGRUND=Nur das Symptom." }, 2],
  ["gesperrte Datei verlässt den Mac nicht", { datei: "lib/helmut/betriebsalarm.js" }, 1],
  ["behauptete Korrektur ohne Änderung gilt nicht", { datei: "" }, 1],
  ["Lauf ohne klares Ergebnis gilt nicht", { ergebnis: "Fertig!" }, 1]
]) mitAblauf(name, opt, a => {
  const r = a.laufe();
  assert.equal(r.ki.length, laeufe);
  assert.equal(r.pr.length, 0);
  assert.deepEqual(r.fern, []);
  assert.deepEqual(r.handy, ["braucht-dich"]);
  assert.equal(r.merk.versuche[0].ergebnis, "nicht-geloest");
  assert.deepEqual(r.kopien, [], "keine Kopie der KI bleibt liegen");
  // Ein ungeprüfter Versuch wird nie ein Branch, ohne Commit bleibt gar nichts zurück.
  assert.ok(r.lokal.every(ref => /^refs\/waechter\/waechter-\d{12}$/.test(ref)), r.lokal.join());
  assert.equal(r.lokal.length, opt.datei === "" ? 0 : 1);
});

mitAblauf("Reste eines abgestürzten Laufs verschwinden, fremde Ordner bleiben", { codes: [] }, a => {
  const basis = path.join(a.repo, ".claude/worktrees");
  for (const o of ["waechter-202612301200", "waechter-202612301200-abnahme", "waechter-notizen", "motor-waechter"]) fs.mkdirSync(path.join(basis, o), { recursive: true });
  assert.deepEqual(a.laufe().kopien.sort(), ["motor-waechter", "waechter-notizen"]);
});

mitAblauf("nichts gefunden und weiter offen kommt aufs Handy", { ergebnis: "ERGEBNIS=nichts-gefunden\nMELDUNG=Nichts da.", datei: "" }, a => {
  const erster = a.laufe();
  assert.deepEqual([erster.handy, erster.lokal], [[], []], "ein leerer Lauf hinterlässt nichts");
  a.setzeStand({});
  assert.deepEqual(a.laufe().handy, ["braucht-dich"]);
  assert.deepEqual(a.laufe().handy, []);
});

mitAblauf("ein Zustellfehler gilt nicht als Erholung", { abnahme: "ABNAHME=nein" }, a => {
  assert.match(a.laufe().lokal.join(), /^refs\/waechter\/waechter-\d{12}$/, "ein abgelehnter Versuch wird nie ein Branch");
  a.setzeStand({ neu: [], offen: ["alarm-nicht-zugestellt"] });
  assert.deepEqual(a.laufe().merk.versuche[0].erholt, []);
  a.setzeStand({ neu: [], offen: [] });
  assert.deepEqual(a.laufe().merk.versuche[0].erholt, ["quellenlauf-fehlgeschlagen"]);
});

mitAblauf("ruhiger Lauf ruft Claude gar nicht auf", { codes: [] }, a => assert.ok(!a.laufe().aufrufe.some(z => z[0] === "claude")));

mitAblauf("Tagesprüfung läuft einmal und verbraucht keinen Reparaturversuch", { codes: [], ergebnis: "ERGEBNIS=nichts-gefunden\nMELDUNG=Alles gut.", datei: "" }, a => {
  if (Number(new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).find(p => p.type === "hour").value) < 9) return;
  a.schreibeMerk({ tagespruefung: null });
  const r = a.laufe();
  assert.equal(r.ki.length, 1);
  assert.equal(r.merk.versuche.length, 0);
  assert.deepEqual(r.handy, []);
  assert.equal(a.laufe().ki.length, 0);
});

mitAblauf("fehlende Anmeldung verbraucht keinen Versuch und meldet sich einmal am Tag", { angemeldet: false }, a => {
  const r = a.laufe();
  assert.equal(r.ki.length, 0);
  assert.equal(r.merk.versuche.length, 0);
  assert.deepEqual(r.merk.gesehen, {});
  assert.deepEqual(r.handy, ["ki-nicht-gestartet"]);
  assert.deepEqual(a.laufe().handy, []);
});

mitAblauf("nicht zugestellte Handy-Meldung bleibt stehen", { handy: false }, a => {
  assert.deepEqual(a.laufe().merk.meldungen, ["bereit 77"]);
  assert.deepEqual(a.laufe().handy, ["bereit 77"]);
});
