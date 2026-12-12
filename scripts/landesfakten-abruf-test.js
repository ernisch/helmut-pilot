"use strict";

const assert = require("node:assert/strict");
const { crawlSource } = require("../lib/helmut/crawler");
const { toRawDocumentRow } = require("../lib/helmut/dedup");
const A = require("../lib/helmut/landesfakten-abruf");
const kalender = require("../lib/helmut/berlin-sitzungskalender");
const fristen = require("../lib/helmut/brandenburg-landtag-vorgangsfrist");
const beschluesse = require("../lib/helmut/brandenburg-landtag-beschlussstand");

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
}

main().catch(error => { console.error(error); process.exitCode = 1; });
