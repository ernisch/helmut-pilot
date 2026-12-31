"use strict";
const assert = require("node:assert/strict");
const Q = require("../lib/helmut/briefing-quellenqualitaet");
const storage = require("../lib/helmut/storage");
const decisions = require("../lib/helmut/decisions");
let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log("PASS " + name); }
  catch (e) { failed++; console.error("FAIL " + name + ": " + e.message); }
}
const ko = { id: "ko-quellenpflicht", vorgang_id: "vg-quellenpflicht", status: "active",
  understanding_status: "complete", display_title: "Bericht zur kommunalen Energieberatung",
  was_ist_passiert: "Die Kommune stellt ihren Bericht zur Energieberatung vor.",
  warum_wichtig: "Die Energieberatung betrifft kommunale Aufgaben.",
  recommendation: "Den Bericht fachlich einordnen.", updated_at: new Date().toISOString() };
const doc = { id: "d-quellenpflicht", title: ko.display_title,
  summary: ko.was_ist_passiert + " Abgabefrist bis Monatsende. Weitere Fristen: heute Mittag, heute 14 Uhr und morgen bis 12 Uhr.",
  url: "https://dserver.bundestag.de/dokumente/beispiel-energieberatung",
  source_name: "Deutscher Bundestag", source_type: "parliament", published_at: new Date().toISOString() };
(async () => {
  await test("Ohne Dokument entsteht keine Quellenbindung", () => assert.equal(Q.quellengebunden(ko, []), false));
  await test("Ein Quelltitel ohne auslieferbare URL reicht nicht", () => assert.equal(Q.quellengebunden(ko, [{ ...doc, url: null }]), false));
  await test("Ein Portal statt eines Artikels reicht nicht", () => assert.equal(Q.quellengebunden(ko, [{ ...doc, url: "https://dserver.bundestag.de/" }]), false));
  await test("Eine ungueltige bevorzugte URL wird nicht durch canonical verdeckt", () => assert.equal(Q.quellengebunden(ko, [{ ...doc, url: "javascript:alert(1)", canonical_url: doc.url }]), false));
  await test("Ein alter best_source_url ersetzt kein Quelldokument", () => assert.equal(Q.quellengebunden({ ...ko, best_source_url: doc.url }, []), false));
  await test("Ein konkretes Quelldokument bleibt zulaessig", () => assert.equal(Q.quellengebunden(ko, [doc]), true));
  await test("Eine alleinige kanonische Artikeladresse bleibt zulaessig", () => assert.equal(Q.quellengebunden(ko, [{ ...doc, url: null, canonical_url: doc.url }]), true));
  await test("Anschreiben belegt nur den Beschluss der Bundesregierung über die benannte Verordnung", () => {
    const aussage = "Die Bundesregierung hat eine Verordnung zur Energieberatung beschlossen";
    const quelle = summary => [{ ...doc, title: "Anschreiben zur Verordnung", summary,
      url: "https://dserver.bundestag.de/brd/2026/0999-26.pdf" }];
    const text = "Der Bundeskanzler […] hiermit übersende ich die von der Bundesregierung beschlossene Verordnung zur Energieberatung mit Begründung und Vorblatt.";
    const belegt = (display_summary, auszug = text) => Q.quellengebunden({ display_summary }, quelle(auszug), { mitLageQuellenreview: true });
    assert.equal(Q.quellengebunden({ display_summary: aussage }, quelle(text)), false);
    assert.equal(belegt(aussage + " und dem Bundesrat zur Zustimmung übersandt. Im Vorblatt wird der Klärungsbedarf beschrieben."), true);
    assert.equal(belegt(aussage.replace("Energieberatung", "Wohnförderung")), false);
    assert.equal(belegt(aussage.replace("Bundesregierung", "Bundesrat")), false);
    for (const zusatz of ["Die Verordnung ist in Kraft getreten.", "Der Bundesrat hat die Verordnung beschlossen.", "Die Maßnahme wurde bewilligt.",
      "Die Zustimmung des Bundesrates wurde erteilt.", "Die in Kraft getretene Verordnung enthält neue Vorgaben.", "Das Kabinett billigte ein zweites Abkommen.",
      "Der Bundesrat nahm die Verordnung an.", "Die Verordnung wurde wirksam."])
      assert.equal(belegt(`${aussage}. ${zusatz}`), false);
    assert.equal(belegt(`${aussage} und der Bundesrat stimmte zu.`), false);
    for (const auszug of [text.replace("von der", "noch nicht von der"), text.replace("beschlossene", "noch nicht endgültig beschlossene"),
      text.replace("beschlossene", "nie beschlossene"), text.replace("beschlossene", "vorgeschlagene"),
      text.replace("Der Bundeskanzler", "Ein Verbandsvertreter")])
      assert.equal(belegt(aussage, auszug), false);
  });
  for (const amt of ["Bundestagspräsidentin", "Landtagspräsident", "Parlamentspräsidentin"]) {
    const behauptet = { ...ko, display_summary: `${amt} Alex Beispiel ordnet die Beratung ein.` };
    await test(`Unbelegtes Parlamentsamt wird nicht aus dem Namen abgeleitet: ${amt}`, () =>
      assert.equal(Q.quellengebunden(behauptet, [doc]), false));
    await test(`Im Originaltext genanntes Parlamentsamt bleibt zulässig: ${amt}`, () =>
      assert.equal(Q.quellengebunden(behauptet, [{ ...doc, summary: behauptet.display_summary }]), true));
  }
  const old = [{ ...doc, published_at: "2020-03-20T08:00:00Z" }], now = new Date("2026-09-11T08:00:00Z");
  const minister = {...ko,display_summary:"Bundesministerin Alex Beispiel ordnet die Beratung ein."};
  for(const role of ["Bundesminister","Bundesministerin","Bundesministerinnen","Bundesministers","Bundesministern","Bundesbildungsministerin","Bundesarbeitsminister","Bundesarbeitsministerinnen","Bundesarbeitsministers","Bundesarbeitsministern"]) {
    await test(`Explizite Bundesressortrolle belegt das Gattungsamt: ${role}`,()=>
      assert.equal(Q.quellengebunden(minister,[{...doc,summary:`Die Stellungnahme ${role} Alex Beispiel liegt vor.`}]),true));
  }
  for(const role of ["Landesbildungsministerin","Bildungsministerin","Bundesministerium","Bundesbildungsministerium","Bundesbildungsministerkonferenz"]) {
    await test(`Kein Bundesamtsbeleg aus Land/Institution/Ableitung: ${role}`,()=>
      assert.equal(Q.quellengebunden(minister,[{...doc,summary:`Die Stellungnahme ${role} Alex Beispiel liegt vor.`}]),false));
  }
  await test("Explizites Bundesressort im Quelltitel genügt weiterhin",()=>
    assert.equal(Q.quellengebunden(minister,[{...doc,title:"Bundesbildungsministerin Alex Beispiel",summary:null}]),true));
  await test("Belegte Aussage des Bundesministeriums bleibt eine Institution statt einer Amtsbehauptung",()=>
    assert.equal(Q.quellengebunden({...ko,display_summary:"Das Bundesministerium ordnet die Beratung ein."},
      [{...doc,summary:"Das Bundesministerium ordnet die Beratung ein."}]),true));
  await test("Bestehende Belegschranke fuer eine unbelegte Bundesinstitution bleibt erhalten",()=>
    assert.equal(Q.quellengebunden({...ko,display_summary:"Das Bundesministerium ordnet die Beratung ein."},[doc]),false));
  await test("Ein belegtes Ressortamt befreit keine zusaetzliche unbelegte Institution",()=>{
    const gemischt = {...ko,display_summary:"Bundesministerin Alex Beispiel und das Bundesministerium ordnen die Beratung ein."};
    const rolle = "Bundesbildungsministerin Alex Beispiel ordnet die Beratung ein.";
    assert.equal(Q.quellengebunden(gemischt,[{...doc,summary:rolle}]),false);
    assert.equal(Q.quellengebunden(gemischt,[{...doc,summary:rolle+" Das Bundesministerium ordnet die Beratung ein."}]),true);
  });
  await test("Bisher erkanntes Rollenkompositum bleibt belegt und unbelegt geprueft",()=>{
    for(const rolle of ["Altbundesministerin","Alt-Bundesministerin","Alt‑Bundesministerin","Alt\u00adBundesministerin","Alt\u200dBundesministerin","Alt\u203fBundesministerin","Bundesministerin-im-Ruhestand"]) {
      const alt = {...ko,display_summary:`${rolle} Alex Beispiel ordnet die Beratung ein.`};
      const ressort = "Bundesbildungsministerin Alex Beispiel ordnet die Beratung ein.";
      assert.equal(Q.quellengebunden(alt,[doc]),false);
      assert.equal(Q.quellengebunden(alt,[{...doc,summary:alt.display_summary}]),true);
      assert.equal(Q.quellengebunden(alt,[{...doc,summary:ressort}]),false);
      const gemischt = {...alt,display_summary:alt.display_summary+" Bundesministerin Alex Beispiel nimmt teil."};
      assert.equal(Q.quellengebunden(gemischt,[{...doc,summary:ressort}]),false);
      assert.equal(Q.quellengebunden(gemischt,[{...doc,summary:ressort+" "+alt.display_summary}]),true);
    }
    for(const rolle of ["Altbundesbildungsministerin","Alt-Bundesbildungsministerin","Alt‑Bundesbildungsministerin","Alt\u00adBundesbildungsministerin","Alt\u200dBundesbildungsministerin","Alt\u203fBundesbildungsministerin","Bundesbildungsministerin-im-Ruhestand"])
      assert.equal(Q.quellengebunden(minister,[{...doc,summary:`${rolle} Alex Beispiel ordnet die Beratung ein.`}]),false);
  });
  await test("Belegtes anderes Bundesressort ersetzt keine spezifische Amtsbehauptung",()=>
    assert.equal(Q.quellengebunden({...ko,display_summary:"Bundesarbeitsministerin Alex Beispiel berichtet."},
      [{...doc,summary:"Bundesbildungsministerin Alex Beispiel berichtet."}]),false));
  for (const text of ["Bis Monatsende entscheiden.", "In einer Woche abstimmen.", "Innerhalb von zwei Wochen pruefen.", "Bis Ende des Monats vorlegen.", "Bis Mitte nächster Woche abstimmen.", "Bis Ende kommender Woche vorlegen."])
    await test("Alte Quelle traegt keine Frist: " + text, () => assert.equal(Q.relativeFristZulaessig({ recommendation: text }, old, now), false));
  await test("Aktuelle Quelle behaelt die bestehende Alterspruefung", () => assert.equal(Q.relativeFristZulaessig({ recommendation: "Bis Monatsende entscheiden." }, [doc], new Date()), true));
  await test("Historischer Hintergrund ohne neue Frist bleibt erhalten", () => assert.equal(Q.relativeFristZulaessig({ recommendation: "Historische Erfahrungen fachlich einordnen." }, old, now), true));
  const sommer = new Date("2026-09-11T11:00:00Z"), winter = new Date("2026-01-11T10:00:00Z");
  const aktuell = at => [{ ...doc, published_at: new Date(at.getTime()-60000).toISOString() }];
  await test("Heutiger Mittag ist nach Berliner Mittag nicht mehr zulaessig", () => assert.equal(Q.relativeFristZulaessig({ recommendation: "Bis heute Mittag abstimmen." }, aktuell(sommer), sommer), false));
  await test("Heutige Uhrzeit bleibt vor ihrer Grenze zulaessig", () => assert.equal(Q.relativeFristZulaessig({ recommendation: "Bis heute 14 Uhr abstimmen." }, aktuell(sommer), sommer), true));
  await test("Uhrzeit an ihrer Grenze ist abgelaufen", () => assert.equal(Q.relativeFristZulaessig({ recommendation: "Bis 13 Uhr abstimmen." }, aktuell(sommer), sommer), false));
  await test("Berliner Winterzeit wird korrekt verwendet", () => assert.equal(Q.relativeFristZulaessig({ recommendation: "Bis heute Mittag abstimmen." }, aktuell(winter), winter), true));
  await test("Morgen vor der Uhrzeit bleibt ein zukuenftiger Auftrag", () => assert.equal(Q.relativeFristZulaessig({ recommendation: "Morgen bis 12 Uhr abstimmen." }, aktuell(sommer), sommer), true));
  await test("Morgen nach bis bleibt ein zukuenftiger Auftrag", () => assert.equal(Q.relativeFristZulaessig({ recommendation: "Bis morgen 12 Uhr abstimmen." }, aktuell(sommer), sommer), true));
  const profile = { id: "quellenpflicht-test", fullName: "Alex Beispiel", committees: ["Innenausschuss"] };
  const ohne = { ...ko, id: "ko-ohne-quelle", vorgang_id: "vg-ohne-quelle",
    display_title: "Unbelegte Sondersteuer", was_ist_passiert: "Eine neue Sondersteuer soll Einnahmen bringen." };
  const original = JSON.stringify({ ko, ohne, doc });
  storage.v3StoreReady = () => true;
  storage.listKnowledgeObjects = async () => [ohne, ko];
  const fixtureSources = id => {
    assert([ohne, ko].some(k => k.vorgang_id === id), "Nur bekannte Vorgangsquellen");
    return id === ko.vorgang_id ? [doc] : [];
  };
  storage.getSourcesForVorgang = async id => fixtureSources(id);
  storage.getPruefSourcesByVorgaenge = async rows => {
    assert(Array.isArray(rows)); assert.equal(new Set(rows.map(k => k.id)).size, rows.length);
    return Object.fromEntries(rows.map(k => {
      assert([ohne, ko].some(known => known.id === k.id && known.vorgang_id === k.vorgang_id), "Exakte KO-/Vorgangsbindung");
      return [k.vorgang_id, fixtureSources(k.vorgang_id)];
    }));
  };
  decisions.decideForUser = () => [ohne, ko].map((k, i) => ({ knowledge_object_id: k.id,
    vorgang_id: k.vorgang_id, score: 80-i*10, decision: "Sofort reagieren", priority_type: "chance", matched_features: [] }));
  const server = require("../server");
  await test("Echter Briefingpfad liefert nur den quellengebundenen Eintrag", async () => {
    const b = await server.__buildV3Briefing(profile, profile.id);
    assert.equal(b.items.length, 1);
    assert.equal(b.items[0].vorgangId, ko.vorgang_id);
    assert.equal(b.currentHelmutState.primaryVorgangId, null,
      "Quellenbindung allein belegt noch keinen Mandatsauftrag");
    assert(!JSON.stringify(b).includes(ohne.display_title));
  });
  await test("Ungeklaerte Quellenfassung nutzt trotz vorhandener Legacyquellen keinen Ersatz", async () => {
    const batch = storage.getPruefSourcesByVorgaenge;
    const single = storage.getSourcesForVorgang;
    const error = new storage.StorageReadError("ko_quellenfassungen", new Error("synthetisch-fehlender-satz"));
    assert.equal(error.code, "KO_QUELLENFASSUNG_UNAVAILABLE");
    let fallbackReads = 0;
    storage.getPruefSourcesByVorgaenge = async () => { throw error; };
    storage.getSourcesForVorgang = async id => { fallbackReads++; return fixtureSources(id); };
    try {
      await assert.rejects(server.__buildV3Briefing(profile, profile.id), e => e === error);
      assert.equal(fallbackReads, 0);
    } finally {
      storage.getPruefSourcesByVorgaenge = batch; storage.getSourcesForVorgang = single;
    }
  });
  await test("Die Lesepruefung veraendert keinen gespeicherten Inhalt", () => assert.equal(JSON.stringify({ ko, ohne, doc }), original));
  console.log(`${passed}/${passed+failed} Quellenpflichtgruppen bestanden`);
  if (failed) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; });
