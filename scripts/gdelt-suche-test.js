"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), zlib = require("node:zlib");
const G = require("../lib/helmut/gdelt-suche"), T = require("../lib/helmut/gdelt-themen");

const JETZT = Date.UTC(2027, 0, 5, 12, 0), VIERTEL = 15 * 60000;
const a = (titel, host = "beispiel.de", zeit = JETZT - VIERTEL, pfad = titel.length) => ({ titel, host, url: `https://${host}/${pfad}`, zeit });
const titel = (query, liste, opt = {}) => G.suche(query, liste, { jetztMs: JETZT, ...opt }).map(t => t.titel);

test("Suchsprache: Wortanfang, Wortende, ganze Wörter und Wendungen", () => {
  const l = ["Rentenalter steigt", "Altersrente sinkt", "Konkurrenten einig", "SPD berät", "Spdxyz", "Ministerin Reiche spricht", "Reichensteuer kommt", "Merz’ Pläne", "Merzig feiert"].map(t => a(t));
  assert.deepEqual(titel("Rente OR *rente", l).sort(), ["Altersrente sinkt", "Rentenalter steigt"]);
  assert.deepEqual(titel("SPD", l), ["SPD berät"]);
  assert.deepEqual(titel('"Reiche"', l), ["Ministerin Reiche spricht"]);
  assert.deepEqual(titel('"Merz"', l), ["Merz’ Pläne"]);
});
test("Umlaute und Genitiv einer Wendung werden gefunden", () => {
  assert.equal(titel('"Jürgen Müßig"', [a("Juergen Müßigs Rede")]).length, 1);
});
test("OR bindet die Nachbarn, Klammern und UND gelten", () => {
  const l = ["Pflege Reform", "Rente Reform", "Pflege Tipps"].map(t => a(t));
  assert.deepEqual(titel("(Pflege OR Rente) Reform", l).sort(), ["Pflege Reform", "Rente Reform"]);
  assert.deepEqual(titel("Pflege OR Rente Reform", l).sort(), ["Pflege Reform", "Rente Reform"]);
});
test("Die Parteisuche der Grünen findet keine Grüne Woche und keinen Garten", () => {
  const partei = ["Grüne fordern Digitalabgabe", "Die Grünen wollen das Deutschlandticket", "Grünen-Chefin kritisiert Haushalt", "Berliner Grüne stellen Plan vor", "Union und Grüne streiten",
    "Bündnis 90/Die Grünen beschließen Konzept", "Grüne Jugend wählt Vorstand", "Grüne Abgeordnete fragt nach", "GRÜNE: Kritik am Etat", "Streit im Grünen-Vorstand", "Grüne Vorsitzende tritt ab", "Grüne Co-Chefin fordert Tempo", "Grüne Umweltpolitikerin warnt", "Grüne Familienministerin im Gespräch", "Grüne Woche: Grüne fordern Hilfe für Höfe"];
  const alltag = ["Grüne Woche in Berlin eröffnet", "Wohnen im Grünen: Was ein Garten kostet", "Ausflug ins Grüne", "Grüne Happen fürs Brot", "So wird der Rasen grüne Pracht", "Rezepte: Grüne Smoothies"];
  const query = `(${T.PRESSE_PARTEIEN["Bündnis 90/Die Grünen"]}) when:2d`;
  assert.deepEqual(titel(query, [...partei, ...alltag].map(t => a(t)), { max: 50 }).sort(), [...partei].sort());
  // Andere Suchen lesen die Überschrift unverändert.
  assert.deepEqual(titel("Woche", [a("Grüne Woche in Berlin eröffnet")]), ["Grüne Woche in Berlin eröffnet"]);
});
test("Berliner Wahlkreise werden mit ihren Ortsteilen gesucht, „Mitte“ nie allein", () => {
  const { orte, regionen } = require("../lib/helmut/oeffentliche-suchbegriffe");
  const namen = Object.values(require("../lib/helmut/quellenarchitektur/seeds/regionale-originale").BUND_WAHLKREISNAMEN);
  assert.deepEqual(orte(["Berlin-Tempelhof-Schöneberg"]), ["Tempelhof", "Schöneberg"]);
  assert.deepEqual(orte(["Berlin-Spandau – Charlottenburg Nord"]), ["Spandau", "Charlottenburg Nord"]);
  assert.deepEqual(orte(["Berlin-Friedrichshain-Kreuzberg – Prenzlauer Berg Ost"]), ["Friedrichshain", "Kreuzberg", "Prenzlauer Berg Ost"]);
  assert.deepEqual(orte(["Berlin-Mitte"]), ["Berlin-Mitte"]);
  assert.deepEqual(orte(["Tempelhof-Schöneberg 3"]), ["Tempelhof", "Schöneberg"]);
  assert.deepEqual(orte(["Potsdam – Potsdam-Mittelmark II – Teltow-Fläming II"]), ["Potsdam", "Potsdam-Mittelmark", "Teltow-Fläming"]);
  assert.deepEqual(titel(`(${orte(regionen(["Berlin-Pankow"])).join(" OR ")})`, [a("Pankow: Neue Schule eröffnet"), a("Pankower Tor wird bebaut"), a("Berlin feiert")]).sort(),
    ["Pankow: Neue Schule eröffnet", "Pankower Tor wird bebaut"]);
  assert.ok(namen.filter(n => n.startsWith("Berlin-")).every(n => orte([n]).every(ort => ort === "Berlin-Mitte" || !/Berlin|^Mitte$/.test(ort))));
});
test("Das Profilformular bietet jeden Wahlkreis in Berlin und Brandenburg an, und die Pressesuche findet jeden", () => {
  const S = require("../lib/helmut/oeffentliche-suchbegriffe"), { BUND_WAHLKREISNAMEN: W } = require("../lib/helmut/quellenarchitektur/seeds/regionale-originale");
  const quelltext = fs.readFileSync(path.join(__dirname, "../client.js"), "utf8");
  const auswahl = new Function("return " + /const constituencyOptionsByState = (\{[\s\S]*?\n\});/.exec(quelltext)[1])();
  for (const [land, von, bis] of [["Brandenburg", 56, 65], ["Berlin", 74, 85]]) {
    const amtlich = Object.entries(W).filter(([nr]) => nr >= von && nr <= bis).map(([, name]) => name);
    assert.equal(amtlich.length, bis - von + 1);
    assert.deepEqual([...auswahl[land]].sort(), amtlich.sort(), land);
    assert.ok(auswahl[land].every(name => S.istMandatswert("wahlkreis", name) && S.orte(S.regionen([name])).length));
  }
});
test("site: gilt für das Haus und seine Unterseiten, nicht für fremde Endungen", () => {
  const l = [a("Eins", "taz.de"), a("Zwei", "blogs.taz.de"), a("Drei", "nichttaz.de")];
  assert.deepEqual(titel("site:taz.de", l).sort(), ["Eins", "Zwei"]);
});
test("when: begrenzt das Alter, künftige Zeiten zählen nie", () => {
  const l = [a("Neu"), a("Alt", "beispiel.de", JETZT - 3 * 86400000), a("Morgen", "beispiel.de", JETZT + 3600000)];
  assert.deepEqual(titel("site:beispiel.de when:2d", l), ["Neu"]);
});
test("unlesbare Suchen scheitern statt still nichts zu finden", () => {
  for (const q of ["", "(Rente", "Rente)", "OR Rente", "Rente OR", "()", '""', "-Rente", "intitle:Rente", '"offen'])
    assert.throws(() => G.baueSuche(q), /gdelt-suche/, q);
});
test("gleiche Meldung zählt einmal, breite Berichte stehen vorn, Vertreter ist ein bundesweites Haus", () => {
  const frueh = JETZT - 8 * VIERTEL;
  const r = G.suche("Rente", [a("Rente steigt", "klein.de"), a("Rente: Streit", "regional.de", frueh), a("Rente – Streit", "welt.de"), a("Rente Streit", "ort.de")], { jetztMs: JETZT });
  assert.deepEqual(r.map(m => [m.host, m.medien.length]), [["welt.de", 3], ["klein.de", 1]]);
  assert.equal(r[0].zeit, frueh, "ein Nachdruck macht eine Meldung nicht neu");
});
test("Suchadresse ist umkehrbar und nimmt keine fremde Adresse an", () => {
  assert.equal(G.leseSuchadresse(G.suchadresse('"A & B" OR C')), '"A & B" OR C');
  for (const u of ["https://news.google.com/rss/search?q=x", "http://data.gdeltproject.org/gdeltv3/gal/?q=x", G.suchadresse("x") + "&y=1", "kaputt"]) assert.equal(G.leseSuchadresse(u), "");
});
test("Datei: nur deutsche Artikel, nur Titel, Adresse und Zeit", () => {
  const z = o => JSON.stringify({ lang: "de", title: "Titel", url: "https://www.taz.de:443/x", desc: "Vorspann", author: "N", image: "i", ...o });
  const r = G.leseDatei([z({}), z({ lang: "en" }), z({ url: "https://orf.at/x" }), z({ url: "https://srf.ch/x" }), z({ url: "javascript:1" }), z({ url: "https://www.tagesschau.de/x" }), z({ title: "" }), '{"lang":"de" kaputt'].join("\n"), 5);
  assert.deepEqual(r, [{ titel: "Titel", url: "https://www.taz.de/x", host: "taz.de", zeit: 5 }]);
});
test("jede Presse-Suche ist lesbar und trifft ein eigenes Beispiel", () => {
  for (const t of Object.keys(T.PRESSE_THEMEN)) {
    const wort = T.PRESSE_THEMEN[t].match(/"[^"]+"|\S+/g).find(w => !w.startsWith("*")).replaceAll('"', "");
    assert.equal(titel(T.presseSuche(t), [a(wort + " heute")]).length, 1, t);
  }
  assert.throws(() => T.presseSuche("gibt-es-nicht"), /unbekannt/);
});

function netz({ fehlt = () => false, kaputt = () => false } = {}) {
  const abrufe = [];
  const fetchImpl = async url => {
    abrufe.push(url);
    const name = url.slice(G.BASIS.length);
    if (kaputt(name)) return { status: 500, ok: false };
    if (!/(?:00|15|30|45)00\.gal/.test(name) || fehlt(name)) return { status: 404, ok: false };
    const roh = zlib.gzipSync(JSON.stringify({ lang: "de", title: "Rente " + name, url: "https://taz.de/" + name }));
    return { status: 200, ok: true, headers: new Headers(), arrayBuffer: async () => roh };
  };
  return { abrufe, fetchImpl, warte: async () => {} };
}
const ordner = () => fs.mkdtempSync(path.join(os.tmpdir(), "gdelt-test-"));
const quelle = { crawlMethod: "rss", url: G.suchadresse("Rente"), maxItems: 3 };

test("gleichzeitige Suchen teilen einen Ladevorgang, die Ablage erspart spätere Abrufe", async () => {
  const n = netz(), o = ordner(), opt = { ordner: o, now: () => JETZT, stunden: 2, minJeStunde: 1, ...n };
  const b = G.erstelleBestand(opt);
  const [x, y] = await Promise.all([G.rufeAb(quelle, { bestand: b, now: () => JETZT }), G.rufeAb(quelle, { bestand: b, now: () => JETZT })]);
  assert.equal(x.length, 3); assert.deepEqual(x, y);
  assert.equal(n.abrufe.length, 8 * 4);
  assert.equal(x[0].content, "");
  await G.erstelleBestand(opt).lies();
  assert.equal(n.abrufe.length, 8 * 4, "ein neuer Prozess liest die Ablage");
  fs.rmSync(o, { recursive: true });
});
test("Störung ist nie ein leeres Ergebnis", async () => {
  const lies = opt => { const o = ordner(); return G.erstelleBestand({ ordner: o, now: () => JETZT, stunden: 12, minJeStunde: 1, ...netz(opt) }).lies().finally(() => fs.rmSync(o, { recursive: true, force: true })); };
  await assert.rejects(lies({ kaputt: () => true }), /unvollstaendig/);
  await assert.rejects(lies({ fehlt: () => true }), /veraltet/);
  await assert.rejects(lies({ fehlt: n => /^2027010511/.test(n) }), /veraltet/);
  assert.equal((await lies({ fehlt: n => /^202701050[34]00/.test(n) })).da, 46, "einzelne Lücken sind erlaubt");
});
test("Ein Ausfall von GDELT endet nach wenigen Abrufen und ruht, danach geht es weiter", async () => {
  for (const art of ["kaputt", "fehlt"]) {
    let zeit = JETZT, gestoert = true;
    const o = ordner(), n = netz({ [art]: () => gestoert }), b = G.erstelleBestand({ ordner: o, now: () => zeit, minJeStunde: 1, ...n });
    await Promise.all([1, 2, 3].map(() => assert.rejects(b.lies(), /gdelt-bestand/)));
    assert(n.abrufe.length <= 4 * 4 * 3, `${art}: ${n.abrufe.length} Abrufe`);
    const bisher = n.abrufe.length;
    await assert.rejects(b.lies(), /gdelt-bestand/);
    assert.equal(n.abrufe.length, bisher, "in der Pause kein weiterer Abruf");
    gestoert = false; zeit += 11 * 60000;
    assert.equal((await b.lies()).soll, 288);
    fs.rmSync(o, { recursive: true });
  }
});
test("Einzelne defekte Teile sperren die Suche nicht, ein großer Ausfall endet früh", async () => {
  const lauf = async (kaputt, extra = {}) => {
    const o = ordner(), n = netz({ kaputt: name => kaputt((G.dateiliste(JETZT, 72)[0] - Date.UTC(+name.slice(0, 4), name.slice(4, 6) - 1, +name.slice(6, 8), +name.slice(8, 10), +name.slice(10, 12))) / 900000) });
    try { return { ...await G.erstelleBestand({ ordner: o, now: () => JETZT, minJeStunde: 1, ...n, ...extra }).lies(), abrufe: n.abrufe.length }; }
    catch (e) { return { fehlertext: e.message, abrufe: n.abrufe.length }; } finally { fs.rmSync(o, { recursive: true, force: true }); }
  };
  for (const laenge of [16, 24, 28]) assert.equal((await lauf(v => v > 10 && v <= 10 + laenge)).da, 288 - laenge, `${laenge} defekte Teile am Stück`);
  for (const kaputt of [v => v > 10, v => v > 3 && Math.ceil(v) % 8 !== 0]) {
    const r = await lauf(kaputt);
    assert.equal(r.fehlertext, "gdelt-bestand-unvollstaendig"); assert(r.abrufe < 600, String(r.abrufe));
  }
  // Antwortet der Dienst gar nicht mehr, endet das Laden mit der Ladefrist.
  const start = Date.now(), haengt = (url, { signal }) => new Promise((_, nein) => signal.addEventListener("abort", () => nein(signal.reason), { once: true }));
  const wach = setInterval(() => {}, 1000);
  try { assert.match((await lauf(() => false, { fetchImpl: haengt, ladefristMs: 50 })).fehlertext, /gdelt-bestand/); } finally { clearInterval(wach); }
  assert(Date.now() - start < 5000);
});
test("Geändertes Dateiformat und auffällig wenige Artikel sind eine Störung", async () => {
  const zeile = (o, url) => JSON.stringify({ lang: "de", title: "Rente", url, ...o });
  const lies = async (inhalt, minJeStunde) => { const o = ordner();
    try { return await G.erstelleBestand({ ordner: o, now: () => JETZT, stunden: 2, minJeStunde, warte: async () => {}, fetchImpl: async url => ({ status: 200, ok: true, headers: new Headers(),
      arrayBuffer: async () => zlib.gzipSync(inhalt(url)) }) }).lies(); } finally { fs.rmSync(o, { recursive: true, force: true }); } };
  assert.equal((await lies(u => zeile({}, u), 1)).artikel.length, 32);
  await assert.rejects(lies(u => JSON.stringify({ lang: "de", headline: "Rente", url: u }), 1), /unvollstaendig/);
  await assert.rejects(lies(() => "<html>Wartung</html>", 1), /unvollstaendig/);
  await assert.rejects(lies(u => zeile({ lang: "deu" }, u), 0), /unplausibel/);
  await assert.rejects(lies(u => zeile({}, u)), /unplausibel/);
});
test("ausdrücklich gesperrte Anbieter erscheinen auch über GDELT nicht", () => {
  const r = G.suche("Rente", [a("Rente steigt", "tagesschau.de"), a("Rente steigt", "klein.de"), a("Rente fällt", "tagesspiegel.de"), a("Rente bleibt", "ort.de")], { jetztMs: JETZT });
  assert.deepEqual(r.map(m => [m.host, m.medien]).sort(), [["klein.de", ["klein.de"]], ["ort.de", ["ort.de"]]]);
});
test("Eine Störung beim ersten Mandat gilt nicht als Erfolg beim zweiten", async () => {
  const { crawlAllSources } = require("../lib/helmut/crawler"), H = require("../lib/helmut/quellen-abrufgrenze");
  const sharedLedger = H.createSharedFetchLedger(), url = G.suchadresse("Rente"), q = id => ({ id, name: id, type: "media", active: true, crawlMethod: "rss", url, rssUrl: url, rssUrls: [url] });
  let lesungen = 0, gestoert = true;
  const lauf = async id => (await crawlAllSources([q(id)], { sharedLedger, now: () => JETZT, gdeltBestand: { lies: async () => { lesungen++; if (gestoert) throw new Error("gdelt-bestand-unvollstaendig"); return { artikel: [a("Rente steigt")] }; } } })).results[0];
  assert.equal((await lauf("a")).ok, false);
  assert.equal((await lauf("b")).ok, false, "auch das zweite Mandat meldet die Störung");
  gestoert = false;
  assert.equal((await lauf("a")).itemCount, 1);
  const n = lesungen;
  assert.equal((await lauf("b")).status, "skipped-shared"); assert.equal(lesungen, n);
});
test("Ein abgebrochener Auftrag wartet nicht auf den gemeinsamen Ladevorgang", async () => {
  const s = new AbortController(), p = G.rufeAb(quelle, { bestand: { lies: () => new Promise(() => {}) }, signal: s.signal });
  s.abort(new Error("frist")); await assert.rejects(p, /frist/);
});
test("eine fremde oder unlesbare Quelle wird nicht abgerufen", async () => {
  const n = netz(), b = G.erstelleBestand({ ordner: ordner(), now: () => JETZT, ...n });
  await assert.rejects(G.rufeAb({ ...quelle, url: "https://news.google.com/rss/search?q=x" }, { bestand: b }), /ungueltig/);
  await assert.rejects(G.rufeAb({ ...quelle, url: G.suchadresse("(x") }, { bestand: b }), /klammer/);
  assert.equal(n.abrufe.length, 0);
});
test("Abruf über den Crawler: Titel, Medium und direkter Link, kein weiterer Netzzugriff", async () => {
  const { crawlAllSources } = require("../lib/helmut/crawler"), o = ordner(), n = netz();
  try {
    const q = { id: "presse-arbeit-soziales", name: "Presse", type: "media", active: true, crawlMethod: "rss", url: G.suchadresse("Rente"), rssUrl: G.suchadresse("Rente"), rssUrls: [G.suchadresse("Rente")], maxItems: 2 };
    const r = await crawlAllSources([q], { gdeltBestand: G.erstelleBestand({ ordner: o, now: () => JETZT, minJeStunde: 1, ...n }), now: () => JETZT, fetchUrl: async () => { throw new Error("kein Artikelabruf erlaubt"); } });
    assert.equal(r.failedSources, 0, r.results[0].error);
    assert.equal(r.rawItems.length, 2);
    const [x] = r.rawItems;
    assert.deepEqual([x.linkType, x.sourceName, x.content, x.imageUrl], ["direct", "taz.de", x.title, null]);
    assert.match(x.url, /^https:\/\/taz\.de\//);
  } finally { fs.rmSync(o, { recursive: true, force: true }); }
});
test("Fremde Presse-Überschriften werden auf 160 Zeichen an der Wortgrenze gekürzt, Treffer und Kennungen bleiben gleich", async () => {
  const { crawlAllSources } = require("../lib/helmut/crawler"), { toRawDocumentRow } = require("../lib/helmut/dedup");
  const kurz = "Kurze Überschrift zur Rente", lang = "Erfundene sehr lange Überschrift ".repeat(8) + "zur Rente", genau = "x ".repeat(79) + "yz";
  assert.equal(G.kurzeUeberschrift(kurz), kurz); assert.equal(genau.length, 160); assert.equal(G.kurzeUeberschrift(genau), genau);
  const g = G.kurzeUeberschrift(lang);
  assert(g.length <= 160 && g.endsWith("…")); assert(lang.startsWith(g.slice(0, -1) + " "), "ganzes Wort"); assert.equal(G.kurzeUeberschrift(g), g);
  assert.equal(G.kurzeUeberschrift("ä".repeat(300)).length, 160); assert.equal(G.kurzeUeberschrift("😀".repeat(150)).isWellFormed(), true); assert.equal(G.kurzeUeberschrift(null), "");
  const url = G.suchadresse("Rente"), quelle = { id: "presse", name: "Presse", type: "media", active: true, crawlMethod: "rss", url, rssUrl: url, rssUrls: [url] };
  const lauf = async titel => (await crawlAllSources([quelle], { now: () => JETZT, gdeltBestand: { lies: async () => ({ artikel: [{ titel, url: "https://taz.de/a", host: "taz.de", zeit: JETZT - 3600000 }] }) } })).rawItems;
  const [x] = await lauf(lang); // Der Suchbegriff steht erst hinter der Kürzung: Gefunden wird trotzdem.
  assert.deepEqual([x.title, x.content, x.excerpt], [g, g, g]); assert(!JSON.stringify(x).includes(lang));
  const roh = require("node:crypto").createHash("sha256").update(`${lang}|${x.url}|${x.publishedAt}`).digest("hex");
  assert.equal(x.hash, roh, "Kennung wie vor der Kürzung"); assert.equal(toRawDocumentRow(x).id, toRawDocumentRow({ ...x, title: lang }).id); assert.equal(toRawDocumentRow(x).title, g);
});
