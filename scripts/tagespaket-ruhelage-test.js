"use strict";

// Neue enge Regression fuer den Liefervertrag eines ruhigen Tages.
// Bestehende synthetische Quellen; echter Materialisierer und Paketleser,
// ausschliesslich mandatsgebundener Speicher im Prozess, kein Modell/HTTP/DB.
const A = require("node:assert/strict");
const B = require("../lib/helmut/briefing-speicher");
const D = require("../lib/helmut/tagespaket-auslieferung");
const L = require("../lib/helmut/briefing-lauf");
const S = require("../lib/helmut/storage");
const fixture = require("./fixtures/profilhash-integration");
const { profile } = fixture;
const { berlinTagKey } = require("../lib/helmut/briefing-frische");

async function ausliefern({ kind = "quiet", status = "empty",
  versorgung = { version: 1, zustand: "kein-bekannter-rueckstand", informationsluecken: [] }, lage = true,
  now = fixture.now, radarStatus = "fresh", alterInformationsbeleg = false } = {}) {
  const day = berlinTagKey(now);
  const original = fixture.fixture(), rows = new Map();
  if (lage) rows.set(original.text.id, structuredClone(original.text));
  const briefing = structuredClone(fixture.briefing);
  briefing.currentHelmutState = { status, items: [], emptyState: { kind,
    headline: "Kein belegter Tagesanlass fuer ein Briefing" }, ...(versorgung ? { versorgung } : {}) };
  const { vorgang_id: vorgangId, quellenbelege: [beleg] } = original.text.payload.quellen[0];
  const artikel = { title: beleg.titel, url: beleg.url, publishedAt: beleg.veroeffentlichtAm };
  briefing.items.find(item => item.vorgangId === vorgangId).sources = [artikel];
  if (kind === "information") {
    Object.assign(briefing.currentHelmutState, { profileId: profile.id, generatedAt: now.toISOString(),
      informationsfensterStart: alterInformationsbeleg
        ? new Date(Date.parse(artikel.publishedAt) + 1).toISOString() : day + "T00:00:00Z" });
    Object.assign(briefing.items[0], { primarySource: artikel, decision: "Beobachten",
      aktuellerInformationsbeleg: true, whyItMatters: "Der Haushaltsentwurf berührt Ihre Ausschussarbeit." });
  }
  briefing.currentRadarState = { status: radarStatus, anzeige: { status: radarStatus, lastUpdated: artikel.publishedAt, dynamics: [{
    vorgangId, title: artikel.title, sourceUrl: artikel.url, publishedAt: artikel.publishedAt }],
    mentions: [], articles: [], environment: { party: [], constituency: [], committees: [] } } };
  const lageAnsicht = lage ? { ...B.lageAusgabe(original.text.payload), vorgaenge: [{
    vorgangId: "vg-synth-1", displayTitle: "Gespeicherte synthetische Lagekarte",
    sources: [{ url: "https://example.invalid/dokument/1" }] }] } : null;
  const storage = { assertTenant: S.assertTenant,
    listKnowledgeObjectsByIds: require("./fixtures/paket-rechtestand"), getRenderedBriefingV3: async (userId, slot, tag) => {
      A.equal(userId, profile.id); A.equal(tag, day);
      return structuredClone(rows.get(`bf-${userId}-${slot}-${tag}`) || null);
    },
    insertRenderedBriefingV3: async row => {
      A.equal(row.user_id, profile.id); A.equal(rows.has(row.id), false);
      rows.set(row.id, structuredClone(row)); return { saved: true };
    },
    saveRenderedBriefingV3: async row => {
      A.equal(row.user_id, profile.id); rows.set(row.id, structuredClone(row)); return { saved: true };
    }
  };
  const gespeichert = await B.materialisiere({ userId: profile.id, profile, now, storage, briefing, lageAnsicht });
  const row = rows.get(`bf-${profile.id}-${B.SLOT}-${day}`);
  const receipt = L.quittung({ tenantId: profile.id, berlinTag: day, erzeugtAm: now,
    status: L.STATUS_ERFOLG, ausgabeBeleg: require("../lib/helmut/briefing-ausgabebeleg").ausPaket(row),
    fensterStart: day + "T00:00:00Z" });
  A.equal((await L.schreibeQuittung(storage, receipt)).verifiziert, true);
  const before = JSON.stringify([...rows]);
  const result = await D.lese({ userId: profile.id, profile, storage, now });
  A.equal(JSON.stringify([...rows]), before, "Auslieferung veraendert den gespeicherten Stand nicht");
  A.equal(result.briefing.paketStatus.quittungGebunden, true);
  A.deepEqual(result.briefing.currentRadarState, briefing.currentRadarState);
  return { gespeichert, result, row, lageAnsicht,
    adminStand: () => require("../lib/helmut/admin-ergebnisstand").bewerte({
      userId: profile.id, tag: day, rows: [...rows.values()] }) };
}

(async () => {
  // Separater neuer Admin-Nachweis, ohne die sieben Lieferfaelle zu wiederholen.
  if (process.argv.includes("--admin-only")) {
    const ruhig = await ausliefern();
    A.deepEqual(ruhig.adminStand().positionen.briefing, {
      stufe: 3, ursache: null, code: null, hinweis: "ruhiger-tag"
    });
    console.log("PASS Verwaltung behaelt den Ruhelagehinweis beim vollstaendigen Paket");
    for (const [name, args, code] of [
      ["Gap", { kind: "gap" }, "briefing-ohne-tagesanlass"],
      ["offene Quellenversorgung", { versorgung: { version: 1, zustand: "offen" } }, "quellenversorgung-unvollstaendig"]
    ]) {
      const f = await ausliefern(args);
      A.deepEqual(f.adminStand().positionen.briefing, { stufe: 2, ursache: "unvollstaendig", code });
      console.log(`PASS Verwaltung meldet ${name} ohne Ruhelagehinweis als unvollstaendig`);
    }
    console.log("3 neue Admin-Ruhelagefaelle bestanden; sieben Lieferfaelle nicht ausgefuehrt.");
    return;
  }
  let n = 0;
  const ruhig = await ausliefern();
  A.equal(ruhig.gespeichert.vollstaendig, true);
  A.equal(ruhig.row.payload.pruefung.strukturellVollstaendig, true);
  A.deepEqual(ruhig.row.payload.pruefung.fehler, []);
  A.equal(ruhig.result.briefing.paketStatus.zustand, "gespeichert");
  A.equal(ruhig.result.briefing.paketStatus.vollstaendig, true);
  A.equal(ruhig.result.briefing.paketStatus.fachlicheVollabnahme, false);
  A.deepEqual(ruhig.result.briefing.lageBriefing.vorgaenge, ruhig.lageAnsicht.vorgaenge);
  A(ruhig.result.briefing.lageBriefing.paragraphs.length > 0);
  console.log("PASS Explizite Ruhelage liefert ein vollstaendiges gebundenes Tagespaket mit Lage und Radar"); n++;

  for (const zustand of ["kein-bekannter-rueckstand", "offen"]) {
    const f = await ausliefern({ kind: "information", versorgung: { version: 1, zustand, informationsluecken: [] } });
    const b = f.result.briefing;
    A.equal(b.paketStatus.vollstaendig, zustand === "kein-bekannter-rueckstand");
    A(!b.paketStatus.fehler.includes("briefing-ohne-tagesanlass"));
    A.equal(b.currentHelmutState.tagesAnlass, undefined);
    A.equal(b.vorlaeufigerBriefingstand?.zustand, zustand === "offen" ? "vorlaeufig" : "informativ");
    A.equal(b.vorlaeufigerBriefingstand.absaetze.length, 2);
    console.log(`PASS Informationsbriefing ohne Arbeitsauftrag, Quellenversorgung ${zustand}`); n++;
  }

  const alt = await ausliefern({ kind: "information", alterInformationsbeleg: true,
    versorgung: { version: 1, zustand: "offen" } });
  A.equal(alt.result.briefing.vorlaeufigerBriefingstand, null);
  A.equal(alt.result.briefing.lageBriefing.paragraphs.length, 2);
  console.log("PASS Abgewiesener Informationsbeleg umgeht die redaktionelle Prüfung nicht"); n++;

  const Vertrag = require("../lib/helmut/briefingContract");
  const { quellenstandBis } = require("../lib/helmut/quellen-tagesbetrieb");
  const jetzt = new Date("2026-09-13T12:00:00Z"), schnitt = Date.parse("2026-09-13T05:00:00Z");
  const ko = { id: "ko-pflege", vorgang_id: "vg-pflege", understanding_status: "complete", status: "active",
    headline: "Pflegebedürftige in Niedersachsen", was_ist_passiert: "Neue Angaben zur Pflege in Niedersachsen liegen vor." };
  const titelquelle = { id: "rd-a", title: ko.headline, url: "https://example.invalid/pflege/titel", published_at: "2026-09-13T03:00:00Z", retrieved_at: "2026-09-13T04:30:00Z" };
  const original = { id: "rd-b", title: ko.headline, summary: "Die amtliche Statistik zählt 20.000 Pflegebedürftige in Niedersachsen.",
    url: "https://example.invalid/pflege/statistik", published_at: "2026-09-13T04:00:00Z", retrieved_at: "2026-09-13T06:00:00Z" };
  for (const ebene of ["Bundestag", "Landtag"]) {
    const args = { profile: { ...profile, parliamentType: ebene, bundesland: "Niedersachsen", focusTopics: ["Pflege"] },
      decisions: [{ knowledge_object_id: ko.id, decision: "Beobachten", score: 60 }], kosById: { [ko.id]: ko }, now: jetzt,
      frischeFenster: { start: "2026-09-13T00:00:00Z" }, originalbelege: true };
    const vor = Vertrag.toBriefingContractV3({ ...args, sourcesByVorgang: quellenstandBis({ [ko.vorgang_id]: [titelquelle, original] }, schnitt) });
    A.notEqual(vor.currentHelmutState.emptyState?.kind, "information");
    const nach = Vertrag.toBriefingContractV3({ ...args, sourcesByVorgang: quellenstandBis({ [ko.vorgang_id]: [titelquelle, original] }, schnitt, jetzt.getTime()) });
    A.equal(nach.currentHelmutState.emptyState.kind, "information");
    A.equal(nach.items[0].primarySource.url, original.url);
    A.equal(nach.items[0].summary, original.summary);
    A(nach.items[0].whyItMatters);
    A.equal(nach.items[0].recommendedAction, "");
    console.log(`PASS ${ebene}: verspätet gelieferter Originaltext ersetzt Titelhinweis, keine erfundene Handlung`); n++;
  }

  for (const zustand of ["offen", "unbekannt"]) {
    const f = await ausliefern({ versorgung: { version: 1, zustand } });
    A.equal(f.gespeichert.vollstaendig, false);
    A.equal(f.result.briefing.paketStatus.zustand, "teilweise");
    A(f.result.briefing.paketStatus.fehler.includes("quellenversorgung-unvollstaendig"));
    console.log(`PASS Ruhelage bei ${zustand}er Quellenversorgung bleibt unvollstaendig`); n++;
  }
  for (const args of [{ kind: "gap" }, { kind: "stale" }, { status: "fresh" }]) {
    const f = await ausliefern(args);
    A.equal(f.gespeichert.vollstaendig, false);
    A.equal(f.result.briefing.paketStatus.zustand, "teilweise");
    A(f.result.briefing.paketStatus.fehler.includes("briefing-ohne-tagesanlass"));
    console.log(`PASS ${JSON.stringify(args)} wird ohne Tagesanlass nicht zur Ruhelage umgedeutet`); n++;
  }
  const ohneLage = await ausliefern({ lage: false });
  A.equal(ohneLage.gespeichert.vollstaendig, false);
  A.equal(ohneLage.result.briefing.paketStatus.zustand, "teilweise");
  A(ohneLage.result.briefing.paketStatus.fehler.includes("lage-text-fehlt"));
  A.deepEqual(ohneLage.result.briefing.lageBriefing?.paragraphs || [], []);
  console.log("PASS Ruhelage ohne gepruefte Lage bleibt unvollstaendig"); n++;

  const morgens = await ausliefern({ now: new Date("2026-12-16T06:10:00Z"),
    kind: "gap", versorgung: { version: 1, zustand: "offen" }, lage: false, radarStatus: "stale" });
  const ausgabe = morgens.result.briefing;
  A.equal(ausgabe.paketStatus.quittungGebunden, true);
  A.equal(ausgabe.paketStatus.vollstaendig, false);
  for (const fehler of ["quellenversorgung-unvollstaendig", "briefing-ohne-tagesanlass", "lage-text-fehlt"])
    A(ausgabe.paketStatus.fehler.includes(fehler), fehler);
  A.equal(ausgabe.currentHelmutState.tagesAnlass, undefined);
  A.deepEqual(ausgabe.lageBriefing?.paragraphs || [], []);
  A.equal(ausgabe.currentRadarState.anzeige.status, "stale");
  A.notEqual(berlinTagKey(ausgabe.currentRadarState.anzeige.lastUpdated), "2026-12-16");
  console.log("PASS 16.12. 07:10 Berlin: quittierte Teilfassung im Kundenleser mit ehrlichem Lage- und Radarstand"); n++;
  console.log(`${n} Ruhelage-Lieferfaelle bestanden.`);
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
