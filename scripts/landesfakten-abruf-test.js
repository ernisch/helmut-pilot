"use strict";

const assert = require("node:assert/strict");
const { crawlSource } = require("../lib/helmut/crawler");
const { toRawDocumentRow } = require("../lib/helmut/dedup");
const A = require("../lib/helmut/landesfakten-abruf");
const kalender = require("../lib/helmut/berlin-sitzungskalender");
const fristen = require("../lib/helmut/brandenburg-landtag-vorgangsfrist");
const beschluesse = require("../lib/helmut/brandenburg-landtag-beschlussstand");
const { buildFullModel } = require("../lib/helmut/quellenarchitektur");
const { buildRelationalCrawlPlan } = require("../lib/helmut/quellenarchitektur/source-mode");
const { kompiliereQuellenbedarf } = require("../lib/helmut/source-demand");
const { HANDLER } = require("../lib/helmut/scalable-pipeline");

const abgerufenAm = "2026-06-22T10:00:00.000Z";
const env = { ...process.env, HELMUT_OP03_LOCAL: "1", HELMUT_AUTH_MODE: "accounts" };
const drs = "https://www.parlamentsdokumentation.brandenburg.de/starweb/LBB/ELVIS/parladoku/w8/drs/ab_2600/2624.pdf";
const quelle = (id, url) => ({ id, url, type: "parliament", crawlMethod: A.ABRUFMETHODE });

function kalendervorlage(q) {
  const werte = { Termin_ID: "7510", committee_name: q.art === "plenum" ? "Plenum" : "Ausschuss für Inneres",
    wahlperiode: "20", date_time: "2026-11-18 10:00:00", date_time_end: "2026-11-18 13:15:00",
    title: "Synthetische Sitzung", updated: "2026-06-21 08:00:00" };
  const felder = Object.entries(werte).map(([name, value]) => `<field name="${name}">${value}</field>`).join("");
  return `<?xml version="1.0"?><resultset statement="CALL GetAppointmentsForNewsMLG2(${q.sqlId})" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
    <row>${felder}<field name="address" xsi:nil="true" /><field name="capacity" xsi:nil="true" /></row></resultset>`;
}

function html(url, inhalt) {
  return `<!doctype html><html lang="de"><head><link rel="canonical" href="${url}"></head>
    <body><main class="col-lg">${inhalt}</main></body></html>`;
}

const entlarvenderText = "Synthetischer Auszug zur Rohtextkontrolle";
const agenda = html(A.AGENDA_URL, `<h6>Tagesordnung</h6><h6>Entwurf der Tagesordnung</h6>
  <p><strong>3. ${entlarvenderText}</strong><br />Gesetzentwurf – Drucksache <a href="${drs}">8/2624</a></p>
  <p>(Um Einreichung von Änderungsanträgen wird bis zum 05.06.2026 gebeten.)</p><h6>Beschreibung</h6>`);
const verzeichnis = html(A.BESCHLUSS_URL.split("?")[0], `<h1>Beschlossene Gesetze der 8. Wahlperiode</h1>
    <div class="table-responsive my-4"><table><thead><tr><th><abbr>lfd. Nr.</abbr></th><th>Gesetz</th></tr></thead><tbody>
      <tr><td>30</td><td><strong>${entlarvenderText}</strong><br>
      <span class="icon-calendar d-block my-1">Verkündung: 22.06.2026 | Beschluss: 17.06.2026</span>
      <a class="download parldoc" href="${drs}">8/2624</a></td></tr>
    </tbody></table></div>
    <nav class="pagination-wrapper" aria-label="In den Ergebnissen blättern"><ul class="pagination">
    <li class="page-item active" aria-current="page"><a class="page-link" href="#">2</a></li>
    </ul></nav>`);

async function pruefeSerienauftrag() {
  const katalog = buildFullModel();
  const serienEnv = { HELMUT_SOURCE_MODE: "on", HELMUT_LANDESMODULE: "berlin,brandenburg",
    HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_SCALABLE_PIPELINE: "on" };
  const profiles = [
    { id: "fixture-berlin-a", fullName: "Synthetisches Berlin A", party: "SPD", faction: "SPD",
      profileActive: true, parliamentType: "Landtag", state: "Berlin", wahlperiode: 20, committees: ["Hauptausschuss"] },
    { id: "fixture-berlin-b", fullName: "Synthetisches Berlin B", party: "CDU", faction: "CDU",
      profileActive: true, parliamentType: "Landtag", state: "Berlin", wahlperiode: 20, committees: ["Hauptausschuss"] },
    { id: "fixture-brandenburg", fullName: "Synthetisches Brandenburg", party: "SPD", faction: "SPD",
      profileActive: true, parliamentType: "Landtag", state: "Brandenburg", wahlperiode: 8, committees: ["Finanzen"] }
  ];
  const serienPfade = katalog.retrievalPaths.filter(p => A.serienKennung(p.id));
  assert.equal(serienPfade.length, 3);
  assert(serienPfade.every(p => p.status === "paused" && p.activation_mode === "manual"));
  const plan = () => buildRelationalCrawlPlan({ ...katalog, profiles, env: serienEnv });
  assert(!plan().aktiv.some(p => A.serienKennung(p.id)));
  serienPfade.forEach(p => Object.assign(p, { status: "healthy", activation_mode: "auto", rights_review_required: false }));
  const basis = katalog.packages.filter(p => ["berlin-basis", "brandenburg-basis"].includes(p.key));
  katalog.packages = katalog.packages.map(p => basis.includes(p) ? { ...p, status: "active" } : p);
  const landesQuellen = plan().aktiv.filter(p => A.serienKennung(p.id)).map(p => p.source);
  assert.equal(landesQuellen.length, 3);
  const now = () => Date.parse(abgerufenAm);
  const bedarf = await kompiliereQuellenbedarf({ profile: profiles, jetztMs: now(), env: serienEnv,
    quellenFuerProfil: p => landesQuellen.filter(q => A.serienWeg(q).land === p.state.toLowerCase()) });
  assert.equal(bedarf.auftraege.length, 3);
  assert(bedarf.auftraege.every(j => j.tenantId === null));
  assert.equal(bedarf.auftraege.filter(j => j.payload.angefordertVon === 2).length, 2);

  const aufgezeichnet = [];
  const quelleAus = job => job.payload.quelle;
  const queueZeile = (job, suffix) => ({ ...job, id: "30000000-0000-4000-8000-00000000000" + suffix,
    firstDueAt: "2026-06-22T00:00:00.000Z", attempts: 1 });
  const plenumJob = queueZeile(bedarf.auftraege.find(j => quelleAus(j).id === kalender.QUELLEN[0].sourceId), "1");
  const beschlussJob = queueZeile(bedarf.auftraege.find(j => quelleAus(j).id === beschluesse.SOURCE_ID), "2");
  const quittungen = new Map();
  const F = require("../lib/helmut/quellen-faelligkeit");
  const robotsBerlin = "User-agent: *\nDisallow: /opendata/\n";
  const deps = {
    env: serienEnv, now, leseLandesfaktenKatalog: async () => katalog, listFullProfiles: async () => profiles,
    leseLandesfaktenAbrufpause: async () => null,
    quellenbelegSpeicher: options => F.speicher({ ...options, storeId: "test",
      request: async (target, req) => {
        if (req?.method === "POST") {
          const row = JSON.parse(req.body);
          quittungen.set(row.id, row);
          return [row];
        }
        const id = new URL(target, "http://127.0.0.1").searchParams.get("id").slice(3);
        return quittungen.has(id) ? [quittungen.get(id)] : [];
      }
    }),
    enqueue: async () => assert.fail("Keine Modellaufträge aus Faktenständen"),
    reserviereBundestagOriginal: async () => { aufgezeichnet.push("quote"); return { geprueft: true, erlaubt: true }; },
    bundestagTermineFetch: async (target, redirect, optionen) => {
      assert.equal(redirect, 0);
      assert.equal(optionen.bundestagFakten, true);
      aufgezeichnet.push(target);
      const url = new URL(target);
      const isBerlin = url.hostname === "www.parlament-berlin.de";
      const text = url.pathname === "/robots.txt" ? (isBerlin ? robotsBerlin : "template not found")
        : isBerlin ? kalendervorlage(kalender.QUELLEN[0])
          : verzeichnis.replace('href="#">2</a>', 'href="#">1</a>');
      return { status: 200, finalUrl: target, bytes: Buffer.from(text) };
    },
    persistRohdokumente: async rows => {
      const [row] = rows.map(toRawDocumentRow);
      assert.equal(row.published_at, null);
      assert.equal(row.summary, null);
      assert(!JSON.stringify(row).includes(entlarvenderText));
      aufgezeichnet.push("speicher");
      return { ok: true, fundstellenBestaetigt: true, bestaetigteIds: [row.id] };
    }
  };
  const run = (job, overrides) => HANDLER.source_fetch(job, { ...deps, ...overrides }, {
    auftragsDeadlineMs: now() + 45000
  });
  const ok = await run(plenumJob);
  assert.equal(ok.abrufErgebnis.art, "faktenstand");
  assert.equal(ok.abrufErgebnis.rohId, "rd-" + ok.abrufErgebnis.belegHash);
  assert.deepEqual(aufgezeichnet.splice(0), [
    "https://www.parlament-berlin.de/robots.txt", "quote", quelleAus(plenumJob).url, "speicher"
  ]);
  assert.deepEqual(await run({ ...plenumJob, attempts: 2 }), { ok: true });
  assert.deepEqual(aufgezeichnet, []);
  const stop = await run(beschlussJob);
  assert.equal(stop.grund, "landesfakten-zugriff-nicht-bestaetigt");
  assert.deepEqual(aufgezeichnet.splice(0), ["https://www.landtag.brandenburg.de/robots.txt"]);
  const ohneMandat = await run(plenumJob, { listFullProfiles: async () => [profiles.at(-1)] });
  assert.equal(ohneMandat.grund, "landesfakten-katalog-oder-mandat-nicht-freigegeben");
  assert.deepEqual(aufgezeichnet, []);
  const rechtePfad = serienPfade.find(p => p.id === quelleAus(plenumJob).retrievalPathId);
  rechtePfad.rights_review_required = true;
  assert.equal((await run(plenumJob)).grund, "landesfakten-katalog-oder-mandat-nicht-freigegeben");
  rechtePfad.rights_review_required = false;
  assert.deepEqual(aufgezeichnet, []);
  const ohneQuittung = queueZeile(plenumJob, "3");
  await assert.rejects(() => run(ohneQuittung, { persistRohdokumente: async () => ({ ok: true }) }),
    /speicherausgang-unbekannt/);
  aufgezeichnet.length = 0;
  assert.equal((await run({ ...ohneQuittung, attempts: 2 })).grund, "landesfakten-quittung-unbekannt");
  assert.deepEqual(aufgezeichnet, []);
  await assert.rejects(() => run({ ...plenumJob, id: "" }), /quittungsbindung-fehlt/);
  const rate = await run(queueZeile(plenumJob, "4"), { bundestagTermineFetch: async () => {
    throw Object.assign(new Error("synthetische 429"), { statusCode: 429, retryAfterMs: 120000 });
  } });
  assert(rate.bundestagAbrufpauseMs >= 120000);
  const pausierterFolgeauftrag = await run(queueZeile(plenumJob, "6"), {
    leseLandesfaktenAbrufpause: async (id, zeit) => {
      assert.equal(id, quelleAus(plenumJob).id);
      assert.equal(zeit, now());
      return rate;
    }
  });
  assert.equal(pausierterFolgeauftrag, rate);
  assert.deepEqual(aufgezeichnet, []);
  let laufzeit = now();
  await assert.rejects(() => run(queueZeile(plenumJob, "5"), { now: () => laufzeit,
    persistRohdokumente: async () => { laufzeit += 45000; throw new Error("Verspätete Speicherantwort"); }
  }), /speicherausgang-unbekannt/);
  console.log("PASS Serienauftrag: Katalog, Mandatsgate, gemeinsamer Plan, Robots, Quote, bestätigte Ablage und kein Modellauftrag");
}

async function main() {
  assert.equal(process.env.HELMUT_LOKALER_SCHUTZ, "aktiv");
  const faelle = [
    ...kalender.QUELLEN.map(q => [quelle(q.sourceId, q.url), kalendervorlage(q), kalender.berlinStand]),
    [quelle(fristen.SOURCE_ID, A.AGENDA_URL), agenda, fristen.leseVorgangsfristen],
    [quelle(beschluesse.SOURCE_ID, A.BESCHLUSS_URL), verzeichnis, beschluesse.leseBeschlussstand],
    [quelle(fristen.SOURCE_ID, A.AGENDA_URL.replace("/45272", "/45273")),
      agenda.replace("/45272", "/45273"), fristen.leseVorgangsfristen],
    [quelle(beschluesse.SOURCE_ID, A.BESCHLUSS_URL.replace("skip=12", "skip=24")),
      verzeichnis.replace('href="#">2</a>', 'href="#">3</a>'), beschluesse.leseBeschlussstand]
  ];
  for (const [source, text, lese] of faelle) {
    let aufrufe = 0;
    const rows = await crawlSource(source, { env, landesfaktenLokal: true, now: () => Date.parse(abgerufenAm),
      fetchUrl: async (target, redirect, optionen) => {
        aufrufe++;
        assert.equal(target, source.url);
        assert.equal(optionen.allowedHost, new URL(target).hostname.replace(/^www\./, ""));
        assert.equal(redirect, 0);
        assert.equal(optionen.binary, true);
        assert(optionen.maxBytes <= 1024 * 1024);
        return { status: 200, finalUrl: target, bytes: Buffer.from(text) };
      } });
    assert.equal(aufrufe, 1);
    assert.equal(rows.length, 1);
    const [row] = rows;
    const gespeichert = toRawDocumentRow(row);
    assert.equal(gespeichert.url, source.url);
    assert.equal(gespeichert.published_at, null);
    assert.equal(gespeichert.id, row.id);
    assert.equal(lese(gespeichert)?.abgerufenAm, abgerufenAm);
    assert(!JSON.stringify(row).includes(entlarvenderText));
  }
  const [erlaubt] = faelle[0];
  const netz = () => assert.fail("Kein Abruf bei ungültiger Quelle");
  for (const source of [
    { ...erlaubt, id: "fremde-quelle" },
    { ...erlaubt, type: "government" },
    { ...erlaubt, url: kalender.QUELLEN[1].url },
    { ...erlaubt, url: "https://www.parlament-berlin.de/opendata/pardok-wp20.xml" },
    quelle(fristen.SOURCE_ID, "https://www.parlamentsdokumentation.brandenburg.de/exportWP8.xml"),
    quelle(fristen.SOURCE_ID, A.AGENDA_URL + "?fremd=1"),
    quelle(beschluesse.SOURCE_ID, A.BESCHLUSS_URL.replace("skip=12", "skip=13"))
  ]) await assert.rejects(() => crawlSource(source, { env, landesfaktenLokal: true, fetchUrl: netz }), /quellweg-ungueltig/);
  for (const gesperrt of [{ ...env, HELMUT_OP03_LOCAL: "0" }, { ...env, NODE_ENV: "production" }, { ...env, VERCEL: "1" }])
    await assert.rejects(() => crawlSource(erlaubt, { env: gesperrt, landesfaktenLokal: true, fetchUrl: netz }), /nur-op03-lokal/);
  await assert.rejects(() => crawlSource(erlaubt, { env, fetchUrl: netz }), /nur-op03-lokal/);
  await assert.rejects(() => crawlSource(erlaubt, { env, landesfaktenLokal: true,
    deadlineMs: Date.now() + 10_000 }), /quellweg-ungueltig/);
  for (const antwort of [
    { status: 302, finalUrl: erlaubt.url, bytes: Buffer.from("Umleitung") },
    { status: 200, finalUrl: kalender.QUELLEN[1].url, bytes: Buffer.from("Umleitung") },
    { status: 200, finalUrl: erlaubt.url, bytes: Buffer.alloc(1024 * 1024 + 1) },
    { status: 200, finalUrl: erlaubt.url, bytes: Buffer.from([255]) }
  ]) await assert.rejects(() => crawlSource(erlaubt, {
    env, landesfaktenLokal: true, fetchUrl: async () => antwort
  }), /original-ungueltig/);
  for (const headers of [{ "x-robots-tag": "noai" }, { "tdm-reservation": "1" }])
    await assert.rejects(() => crawlSource(erlaubt, { env, landesfaktenLokal: true,
      fetchUrl: async () => ({ status: 200, finalUrl: erlaubt.url, headers, bytes: Buffer.from(faelle[0][1]) })
    }), /nutzungsvorbehalt/);
  console.log("PASS Berliner XML und Brandenburger Originalfamilien: geschlossene Rohzeilen, explizite Einzelabrufe und gesperrte Fremdwege");
  await pruefeSerienauftrag();
}

main().catch(error => { console.error(error); process.exitCode = 1; });
