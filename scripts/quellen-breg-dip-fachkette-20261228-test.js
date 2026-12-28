"use strict";

// Zwei kleine synthetische Architektur-Abnahmen gegen dd82f02f:
// 1. Exakter BReg-Neufassungsuebergang (RSS/Archiv -> Manifest -> sichtbare Ausgabe).
// 2. Missgebildeter Abruf/HTML bzw. Timeout + partielles DIP-503 bis zur sichtbaren
//    Pflichtluecke und zur anschliessenden sichtbaren Verarbeitung nach Erholung.
// Nur konstruierte Quelldaten, keine Netze, Modelle, Datenbanken oder Kundendaten.
const A = require("node:assert/strict");
const crawler = require("../lib/helmut/crawler");
const D = require("../lib/helmut/dedup");
const F = require("../lib/helmut/ko-quellenfassung");
const R = require("../lib/helmut/roh-quellenstaende");
const B = require("../lib/helmut/quellenstand-bindung");
const Q = require("../lib/helmut/quellen-faelligkeit");
const H = require("../lib/helmut/briefing-speicher");
const V = require("../lib/helmut/quellen-versorgungsstand");
const C = require("../lib/helmut/briefingContract");
const render = require("./lib/briefing-ansichten");

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log("PASS " + name + " (synthetisch, ohne Netz/Modell/DB)");
}

(async () => {
  await test("BReg: neue amtliche RSS-/Archivfassung bindet Manifest und sichtbare Ausgabe ohne Altstand", async () => {
    const now = new Date("2026-12-28T07:00:00Z");
    const url = "https://www.bundesregierung.de/breg-de/aktuelles/synthetische-neufassung-1000001";
    const altEingang = {
      title: "Synthetische Neufassung der Arbeitsvermittlung",
      url,
      sourceId: "bundesregierung",
      sourceName: "Bundesregierung",
      sourceType: "ministry",
      linkType: "direct",
      retrievalPathId: "rp-bundesregierung",
      publishedAt: "2026-12-27T04:00:00Z",
      retrievedAt: "2026-12-27T05:00:00Z",
      content: "Alter Stand: Die Bundesregierung hat eine ältere amtliche Fassung veröffentlicht."
    };
    const neuEingang = {
      ...altEingang,
      publishedAt: "2026-12-28T04:00:00Z",
      retrievedAt: "2026-12-28T04:10:00Z",
      content: "Die Bundesregierung hat eine neue amtliche Fassung beschlossen. Die Jobcenter erproben digitale Beratung und neue Verfahren."
    };
    const alt = D.toRawDocumentRow(altEingang);
    const neu = D.toRawDocumentRow(neuEingang);
    A.equal(alt.id, neu.id);
    A.notEqual(R.standHash(alt), R.standHash(neu));
    A.equal(B.amtlicheDirektNachfolge(neu, alt), true);
    A.equal(B.amtlicherNeuerFeedtext(neu, alt), true);
    A.equal(B.amtlicheDirektNachfolge(alt, neu), false, "Die aeltere Fassung darf die neuere nicht ablösen");
    A.equal(B.amtlicheDirektNachfolge({ ...neu, url: neu.url + "-abweichend" }, alt), false,
      "Nur die exakte amtliche Adresse ist eine Direktnachfolge");

    const altArchiv = F.bindeArchiv(alt);
    const neuArchiv = F.bindeArchiv(neu);
    A.notEqual(altArchiv[F.FELD].id, neuArchiv[F.FELD].id);
    const koId = "ko-breg-neufassung";
    const link = F.link(koId, neuArchiv);
    const manifest = F.manifest([link]);
    A.deepEqual(manifest, [{
      raw_document_id: neu.id,
      raw_source_version_id: neuArchiv[F.FELD].id,
      raw_source_version_sha256: neuArchiv[F.FELD].sha256
    }]);
    A.notEqual(manifest[0].raw_source_version_id, altArchiv[F.FELD].id);
    A.equal(link.raw_document_id, neu.id);
    A.equal(F.digest(manifest), F.digest([...manifest]));
    A.equal(F.quelle({ ...link, raw_documents: neu })[F.FELD].id, neuArchiv[F.FELD].id);

    const profile = {
      id: "synthetisch-breg",
      fullName: "Synthetisches Testprofil",
      party: "SPD",
      parliamentType: "Bundestag",
      focusTopics: ["Arbeit"],
      state: "Berlin"
    };
    const ko = {
      id: koId,
      vorgang_id: "vg-breg-neufassung",
      status: "active",
      understanding_status: "complete",
      display_title: neu.title,
      headline: neu.title,
      was_ist_passiert: neu.summary,
      warum_wichtig: "Die Neufassung betrifft die Arbeitsvermittlung.",
      recommendation: "Die neue amtliche Fassung fachlich einordnen.",
      created_at: "2026-12-28T05:00:00Z",
      updated_at: "2026-12-28T05:00:00Z"
    };
    const contract = C.toBriefingContractV3({
      profile,
      decisions: [{ knowledge_object_id: koId, vorgang_id: ko.vorgang_id,
        decision: "Sofort reagieren", score: 90, matched_features: [] }],
      kosById: { [koId]: ko },
      sourcesByVorgang: { [ko.vorgang_id]: [neu] },
      now,
      versorgung: { version: 1, zustand: "kein-bekannter-rueckstand" }
    });
    A.equal(contract.items.length, 1);
    A.equal(contract.items[0].sources.length, 1);
    A.equal(contract.items[0].sources[0].publishedAt, neu.published_at);
    const html = render(contract, now.toISOString()).html.briefing;
    A(html.includes(neu.title));
    A(html.includes("28. Dez. 2026"));
    A(html.includes("Die Bundesregierung hat eine neue amtliche Fassung beschlossen"));
    A(!html.includes("27. Dez. 2026"), "Der alte Stand darf nicht als sichtbares Datum erscheinen");
    A(!html.includes("Alter Stand"), "Der alte Inhalt darf nicht in der sichtbaren Ausgabe erscheinen");
  });

  await test("HTML/Timeout und partielles DIP-503 ergeben ehrlichen Stand; Erholung verarbeitet sichtbar", async () => {
    const now = new Date("2026-12-28T07:00:00Z");
    const firstDueAt = "2026-12-28T03:00:00Z";
    const bestaetigtAm = "2026-12-28T06:00:00Z";
    A.equal(crawler.parseRssItems("<html><head><title>Wartung</title></head><body>Kein RSS</body></html>").length, 0);
    A.equal(crawler.parseRssItems("Timeout").length, 0);

    const dipEingang = {
      title: "Synthetische DIP-Drucksache zur Pflegereform",
      url: "https://dserver.bundestag.de/btd/21/001/2100101.pdf",
      sourceId: "dip",
      sourceName: "DIP Bundestag",
      sourceType: "bundestag",
      linkType: "direct",
      retrievalPathId: "rp-dip",
      publishedAt: "2026-12-28T04:00:00Z",
      retrievedAt: "2026-12-28T04:10:00Z",
      content: "Die öffentliche Beratung zur synthetischen Pflegereform findet am 2026-12-29 mit den beteiligten Verbänden im Gesundheitsausschuss statt."
    };
    const dip = D.toRawDocumentRow(dipEingang);
    const beleg = (id, quelleId, ergebnis) => {
      const auftrag = { id, tenantId: null, firstDueAt, payload: { quelle: { id: quelleId } } };
      const basis = { version: 1, bindung: Q.quellbindung(auftrag), bestaetigtAm, ergebnis };
      const data = { ...basis, belegHash: H.hash(basis) };
      A.equal(Q.belegGueltig(data, auftrag), true);
      return data;
    };
    beleg("00000000-0000-4000-8000-000000000001", "rp-bundesregierung",
      { art: "abruf-unbestaetigt", rohIds: [], analyse: [] });
    beleg("00000000-0000-4000-8000-000000000002", "rp-dip",
      { art: "teilweise", rohIds: [dip.id], analyse: [] });
    beleg("00000000-0000-4000-8000-000000000002", "rp-dip",
      { art: "rohfassungen", rohIds: [dip.id], analyse: [] });

    const vorher = {
      version: 1,
      zustand: "offen",
      abrufabdeckung: { geplant: 2, bestaetigt: 1, geliefert: 2 },
      pflichtAbrufabdeckung: { geplant: 2, bestaetigt: 1, geliefert: 2 },
      informationsluecken: [{ bereich: "Arbeit", grund: "DIP-Dokument fehlt" }],
      artikelLuecken: 1
    };
    const nachher = {
      version: 1,
      zustand: "kein-bekannter-rueckstand",
      abrufabdeckung: { geplant: 2, bestaetigt: 2, geliefert: 2 },
      pflichtAbrufabdeckung: { geplant: 2, bestaetigt: 2, geliefert: 2 }
    };
    A.equal(V.ausgabestand(vorher), "teilweise");
    A.equal(V.ausgabestand(nachher), "geprueft");

    const profile = {
      id: "synthetisch-dip",
      fullName: "Synthetisches Testprofil",
      party: "SPD",
      parliamentType: "Bundestag",
      committees: ["Gesundheitsausschuss"],
      focusTopics: ["Pflege"],
      state: "Berlin"
    };
    const ko = {
      id: "ko-dip-fall",
      vorgang_id: "vg-dip-fall",
      status: "active",
      understanding_status: "complete",
      display_title: dip.title,
      headline: dip.title,
      was_ist_passiert: dip.summary,
      warum_wichtig: "Die Drucksache betrifft die Pflege.",
      recommendation: "Drucksache prüfen.",
      created_at: "2026-12-28T05:00:00Z",
      updated_at: "2026-12-28T05:00:00Z"
    };
    const decision = { knowledge_object_id: ko.id, vorgang_id: ko.vorgang_id,
      decision: "Sofort reagieren", score: 90, matched_features: [] };
    const vorGap = C.toBriefingContractV3({
      profile, decisions: [decision], kosById: { [ko.id]: ko },
      sourcesByVorgang: {}, now, versorgung: vorher
    });
    A.equal(vorGap.currentHelmutState.emptyState.kind, "gap");
    A.equal(vorGap.currentHelmutState.primaryItem, null);
    A(/nicht ausgewertet|Abdeckung|Quellenlage/.test(vorGap.currentHelmutState.emptyState.detail +
      vorGap.currentHelmutState.emptyState.headline));
    const htmlGap = render(vorGap, now.toISOString()).html.briefing;
    A(htmlGap.includes('data-empty-kind="gap"'));
    A(!htmlGap.includes("hstand-state-card--quiet"));
    A(!/nichts Neues|ruhiger Tag/i.test(htmlGap));

    const nachErholung = C.toBriefingContractV3({
      profile, decisions: [decision], kosById: { [ko.id]: ko },
      sourcesByVorgang: { [ko.vorgang_id]: [dip] }, now, versorgung: nachher
    });
    A.equal(nachErholung.currentHelmutState.status, "fresh");
    A.equal(nachErholung.currentHelmutState.primaryItem.title, dip.title);
    A(nachErholung.currentHelmutState.primaryItem.sourceIds.includes(dip.id));
    A.equal(nachErholung.items[0].sources[0].publishedAt, dip.published_at);
    A.equal(nachErholung.currentHelmutState.versorgung.zustand, "kein-bekannter-rueckstand");
    const htmlErholung = render(nachErholung, now.toISOString()).html.briefing;
    A(htmlErholung.includes(dip.title));
    A(htmlErholung.includes("28. Dez. 2026"));
    A(!htmlErholung.includes("hstand-state-card--quiet"));
  });

  console.log(`\n${passed}/${passed} synthetische Fachketten-Assertions bestanden; keine Netze, Modelle, DB oder Kundendaten.`);
})().catch((error) => {
  console.error("FAIL:", error.stack || error);
  process.exitCode = 1;
});
