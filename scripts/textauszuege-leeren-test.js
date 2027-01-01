"use strict";
// Textauszüge von Anbietern ohne dokumentierte Textfreigabe leeren: Entscheidung, Probelauf, Grenzen und Aufruf ohne Datenbank.
// Die echte Wirkung prüft scripts/textauszuege-leeren-datenbank-test.js gegen PostgreSQL und PostgREST.
const A = require("node:assert/strict"), { spawnSync } = require("node:child_process"), path = require("node:path");
const L = require("../lib/helmut/textauszuege-leeren"), Q = require("../lib/helmut/quellenrechte"), { beitragsrecht } = require("../lib/helmut/quellenrechte-anzeige");
const { v1Sources } = require("../lib/helmut/sources");
let pass = 0;
const test = async (name, fn) => { await fn(); pass++; console.log("PASS " + name); };
const rd = z => "rd-" + String(z).repeat(64).slice(0, 64);
const gesperrt = "https://www.spd.de/aktuelles/beispiel", titel = "https://www.dji.de/beispiel", unbekannt = "https://www.unbekannte-zeitung.de/a";
const frei = "https://irights.info/artikel/beispiel";

(async () => {
  await test("Die Entscheidung folgt der Rechteliste und kennt keine eigene Anbieterliste", () => {
    for (const url of [gesperrt, titel, unbekannt]) { A.notEqual(beitragsrecht({ url }), "frei"); A.equal(L.urteil({ url }), "leeren", url); }
    A.equal(L.urteil({ url: frei }), "freigegeben");
    A.equal(L.urteil({ url: null, canonical_url: null }), "ohneAdresse", "ohne Beleg wird nichts geleert");
    A.equal(L.urteil({ url: null, canonical_url: null, originalUrl: gesperrt }), "leeren");
    for (const url of ["https://medien.example/a", "https://example/b"]) A.equal(L.urteil({ url }), "freigegeben", "eigene Beispielmeldung " + url);
    for (const url of ["https://medien.example.de/a", "https://www.spd.de/?q=medien.example/", "https://spd.de/medien.example", "https://x.example@spd.de/a"])
      A.equal(L.urteil({ url }), "leeren", url);
    // Was die Anzeige mit seinem Text zeigt, wird nie geleert.
    for (const q of v1Sources) for (const url of [q.url, q.rssUrl].filter(Boolean))
      if (beitragsrecht({ url, source_id: q.id }) === "frei") A.notEqual(L.urteil({ url, source_id: q.id }), "leeren", q.id);
  });
  await test("Eine freie Fundstelle genügt, eine weitere gesperrte ändert daran nichts", () => {
    const funde = [{ source_id: "x", original_url: gesperrt }, { source_id: "y", original_url: frei }];
    A.equal(L.urteil({ url: gesperrt }, funde), "freieFundstelle");
    A.equal(L.urteil({ url: gesperrt }, funde.slice(0, 1)), "leeren");
  });
  await test("Termine bleiben, Lizenzen mit Vermerk nur auf ihrem eigenen Weg", () => {
    const termin = require("../lib/helmut/quellen-bundestag-termine").QUELLEN[0];
    A.equal(L.urteil({ url: "https://www.bundestag.de/a", source_id: termin.id }), "fakten");
    A.equal(L.urteil({ url: "https://www.bundestag.de/a" }, [{ source_id: termin.id, original_url: null }]), "fakten");
    const mitVermerk = v1Sources.filter(q => Q.recht(q.rssUrl || q.url).nurMitVermerk);
    A(mitVermerk.length >= 1);
    for (const q of mitVermerk) {
      const url = q.rssUrl || q.url;
      A.notEqual(L.urteil({ url, source_id: q.id }), "leeren", q.id);
      A.equal(L.urteil({ url, source_id: "fremd" }), "leeren", q.id);
    }
  });
  await test("Freie Daten behalten ihren Text, egal wohin und in welcher Schreibweise der Eintrag verweist", () => {
    const fach = require("../lib/helmut/quellen-fachpublikationen").QUELLEN, G = require("../lib/helmut/quellen-bundesregierung-govdata");
    const verkuendung = "https://www.recht.bund.de/bgbl/1/2026/1/VO.html", kanon = require("../lib/helmut/dedup").canonicalizeUrl;
    for (const q of fach) {
      const doi = "https://doi.org/" + q.doi;
      for (const url of [q.original, kanon(q.original), q.url, doi, doi.replace("https", "http"), doi.replace("//doi", "//dx.doi"), doi + ".2", q.bekanntgabe].filter(Boolean)) {
        A.notEqual(L.urteil({ url, canonical_url: kanon(url), source_id: q.id }), "leeren", q.id + " " + url);
        if (url !== q.url) A.notEqual(L.urteil({ url, canonical_url: kanon(url), source_id: "x" }, [{ source_id: q.id, original_url: q.original }]), "leeren");
      }
      A.equal(L.urteil({ url: doi + ".2", source_id: "fremd" }), "leeren", "ohne die Quelle gilt nur die Adresse");
    }
    const ids = ["dip", G.ID, require("../lib/helmut/bundestag-abstimmungslisten").SOURCE_ID, "oeffentliche-auftraege-wk-1",
      ...require("../lib/helmut/berlin-pardok-serienstand").QUELLEN.map(q => q.id), ...fach.map(q => q.id)];
    for (const source_id of ids) {
      A.equal(L.urteil({ url: verkuendung, source_id }), "freieDaten", source_id);
      A.equal(L.urteil({ url: verkuendung, source_id }, [], { artikelseite: true }), "leeren", "der Text der verlinkten Seite gehört nicht zu den Daten: " + source_id);
    }
    // Ein Feed mit fremden Links, eine Quelle nur mit Titeln und eine unbekannte Kennung geben nichts frei.
    for (const source_id of ["fach-irights-rss", require("../lib/helmut/quellen-amtlich").BGBL.ID, "dip-x", "", null]) A.equal(L.urteil({ url: gesperrt, source_id }), "leeren", String(source_id));
  });
  await test("Mit leerer, gekürzter oder unwirksamer Rechteliste beginnt kein Lauf", async () => {
    L.pruefeRechteliste();
    const alle = Object.entries(Q.RECHTE), nie = async () => { throw Error("darf nicht lesen"); };
    for (const liste of [null, {}, Object.fromEntries(alle.slice(0, 30)), Object.fromEntries(alle.filter(([, r]) => r[0] !== "frei"))]) A.throws(() => L.pruefeRechteliste(liste), /rechteliste-unplausibel/);
    A.throws(() => L.pruefeRechteliste(Q.RECHTE, []), /rechteliste-unplausibel/);
    const echt = Q.recht; Q.recht = () => ({ nutzung: "nein", schluessel: null });
    try { for (const bereich of L.BEREICHE) await A.rejects(L.fuehreAus({ bereich }, { request: nie, storage: {} }), /rechteliste-unplausibel/); } finally { Q.recht = echt; }
  });
  await test("Die Aufschlüsselung bleibt bei 60 Zeilen, verliert keine Zahl und nennt kein Mandat", () => {
    const g = L.aufschluesselung();
    for (let i = 0; i < 100; i++) for (let n = 0; n <= i; n++) g.merke({ source_id: "q" + i, url: "https://www.a" + i + ".de/geheimer-titel", canonical_url: "https://a" + i + ".de/geheimer-titel" });
    let z = Object.entries(g.zeilen());
    A.equal(z.length, 60); A.deepEqual(z[0], ["q99 | a99.de", 100]); A.match(z[59][0], /^weitere 41 Gruppen$/); A.equal(z.reduce((n, [, x]) => n + x, 0), 5050); A(!JSON.stringify(z).includes("geheim"));
    const m = L.aufschluesselung(), suchen = ["-news", "-news-region", "-news-fraktion-partei", "-news-ausschuss-themen-arbeit"];
    for (const art of suchen) m.merke({ source_id: "mandat-x" + art, url: gesperrt });
    m.merke({ source_id: "news-beispiel", url: gesperrt });
    A.ok(!JSON.stringify(m.zeilen()).includes("mandat-x") && JSON.stringify(m.zeilen()).includes("news-beispiel"), "Mandatskennung nie im Bericht");
    const h = L.aufschluesselung(); h.merke({ source_id: "mandat-x-news", url: gesperrt, canonical_url: frei }); h.merke({ source_id: null, url: null });
    A.deepEqual(h.zeilen(), { "Personensuche | spd.de + irights.info": 1, "ohne Quelle | ohne Adresse": 1 });
  });
  await test("Der Probelauf schreibt nichts, der Bericht nennt nur Zahlen", async () => {
    const zeilen = [{ id: rd(1), url: gesperrt, canonical_url: gesperrt, source_id: "x", summary: "Geheimer Auszug ".repeat(30) }, { id: rd(2), url: frei, canonical_url: frei, source_id: "y", summary: "Freier Text" },
      { id: rd(3), url: titel, canonical_url: titel, source_id: "x", summary: "In Arbeit" }];
    const request = async (u, o = {}) => { A.equal(o.method, undefined);
      return u.includes("/raw_documents?") ? zeilen : u.includes("/helmut_jobs?") ? [{ id: "j", dokumentIds: [rd(3)] }] : []; };
    const b = await L.fuehreAus({}, { request });
    A.deepEqual([b.gelesen, b.betroffen, b.betroffenLang, b.freigegeben, b.offenerAuftrag, b.geschrieben, b.fertig], [3, 1, 1, 1, 1, 0, true]);
    A.deepEqual(b.aufschluesselung, { "x | spd.de": 1 });
    A(Object.entries({ ...b, ...b.aufschluesselung }).every(([k, v]) => ["bereich", "aufschluesselung"].includes(k) || typeof v === "number" || typeof v === "boolean"));
  });
  await test("Unlesbare Antworten, fremde Speicher und ungültige Grenzen brechen ab", async () => {
    await A.rejects(L.fuehreAus({}, { request: async () => null }), /textauszuege-leseantwort/);
    for (const x of [{ storeId: "main-p-abc" }, { max: 0 }, { max: 5000 }, { block: 0 }, { bereich: "constructor" }, { bereich: "vorgaenge", schreiben: true }])
      await A.rejects(L.fuehreAus(x, { request: async () => { throw Error("darf nicht lesen"); } }), /textauszuege-/);
  });
  await test("Schreiben verlangt Schalter, Umgebungsvariable, Bereich und Obergrenze", () => {
    const lauf = (args, env = {}) => spawnSync(process.execPath, [path.join(__dirname, "textauszuege-leeren.js"), ...args],
      { encoding: "utf8", env: { PATH: process.env.PATH, HELMUT_LOKALER_SCHUTZ: process.env.HELMUT_LOKALER_SCHUTZ || "", ...env } });
    const an = { HELMUT_TEXTAUSZUEGE_LEEREN: "on" };
    for (const [args, env, muster] of [[["--schreiben", "--bereich=dokumente", "--max=5"], {}, /verlangt zusätzlich HELMUT_TEXTAUSZUEGE_LEEREN/],
      [["--schreiben", "--max=5"], an, /--bereich und --max/], [["--schreiben", "--bereich=dokumente"], an, /--bereich und --max/],
      [["--execute"], an, /Unbekannte Angabe/], [["--bereich=alles"], an, /--bereich muss/], [["--schreiben", "--bereich=vorgaenge", "--max=5"], an, /zählt nur/], [[], an, /nicht eingerichtet/]]) {
      const r = lauf(args, env); A.equal(r.status, 2, args.join(" ") + r.stdout); A.match(r.stdout, muster);
    }
  });
  await test("Ein geleerter Beitrag wird wie ein Nur-Titel-Fund geparkt, ohne Modellaufruf", async () => {
    // Der bestehende Torwächter vor dem Verstehen: kein Text, kein freier Weg zur Artikelseite, also kein Auftrag an das Modell.
    const { urteil } = require("../lib/helmut/artikel-warteschlange"), env = { HELMUT_ARTIKELKONTEXT: "on", HELMUT_SUCHWEGAUSZUEGE_HOSTS: "irights.info" };
    for (const url of [gesperrt, titel, unbekannt]) {
      const doc = { id: rd(1), url, canonical_url: url, title: "Erfundene Überschrift zur Rente", summary: null, link_type: "direct", source_id: "x", published_at: "2026-12-31T08:00:00Z", retrieved_at: "2026-12-31T09:00:00Z" };
      const u = await urteil(doc, 80, env, Date.parse("2026-12-31T10:00:00Z"), async () => ({ ok: false, reason: "beleg-fehlt" }));
      A.equal(u.grund, "artikel-abseits: herausgeber-nicht-freigegeben", url);
      A.throws(() => Q.pruefeAbruf(url, { artikelseite: true }), /quellenrechte-gesperrt/);
    }
  });
  console.log(`\n${pass}/${pass} bestanden`);
})().catch(e => { console.error("FAIL", e); process.exit(1); });
