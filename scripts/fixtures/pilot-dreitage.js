"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const soll = require("./pilot-dreitage-quellen.json");
const { abrufwege } = require("../../lib/helmut/source-demand");
const { toCrawlerSource } = require("../../lib/helmut/quellenarchitektur/source-mode");
const tagesbetrieb = require("../../lib/helmut/quellen-tagesbetrieb");
const tagGrenzen = tag => tagesbetrieb.betriebstag(Date.parse(`${tag}T12:00:00Z`));
const sqlTag = tag => {
  const { startMs, endeMs } = tagGrenzen(tag);
  return `first_due_at >= to_timestamp(${startMs / 1000}) and first_due_at < to_timestamp(${endeMs / 1000})`;
};

const betriebstag = process.argv[2] === "pilot-betriebstag";
const siebentage = process.argv[2] === "pilot-siebentage" && require("./pilot-siebentage");
const paketerholung = process.argv[2] === "pilot-paketerholung" || siebentage;
const pflichtquellen = process.argv[2] === "pilot-pflichtquellen";
// Drei- und Fünftagelauf führen denselben Katalog mit den Fachpaketen des Mandats.
const mitFachpaketen = !betriebstag && !paketerholung;
const { PFLICHTBEREICHE } = require("./pflichtabrufe");
const tage = Object.freeze(siebentage ? siebentage.tage : betriebstag ? ["2026-12-11"] : paketerholung ? ["2026-12-11", "2026-12-12"]
  : pflichtquellen ? ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"]
    : ["2026-12-14", "2026-12-15", "2026-12-16"]);
const artBudget = Object.freeze({ googleMinute: 30, originaleTag: 16 });
const fachbericht = require("../../lib/helmut/quellen-wirtschaftsdienst").PATH_ID;
// Freigegebene Wege, die in der eingefrorenen Planprobe fehlen: Fachbericht und Textdatei der Bundesregierung.
const ergaenzteWege = [fachbericht, "rp-" + require("../../lib/helmut/quellen-bundesregierung-govdata").ID];
// Seit #1913 sechs Titelsuchen je Mandat. Personensuchen plant Helmut ohne Katalogeintrag nicht.
const mandatsarten = ["ausschuss-themen", "ausschuss-themen-digitales", "ausschuss-themen-wirtschaft-energie",
  "bundespolitik", "fraktion-partei", "region"].sort();
const rechtepausen = ["rp-deutschlandfunk-politik", "rp-tagesschau-politik"];
const pflichtFachpakete = new Set(["pkg-fach-wirtschaft-energie", "pkg-arbeit-und-soziales", "pkg-fach-digitales-staatsmodernisierung"]);
const synthetischerVerlag = { id: "publisher-fixture-bundesmedien", name: "Synthetische Bundesmedien",
  canonical_domain: "nachrichten.fixture.invalid", publisher_type: "media", evidence_role: "journalistic" };
const synthetischeBundesmedien = ["bundespolitik", "hauptstadt", "deutschlandpolitik"].map(name => ({
  id: `rp-synthetik-${name}`, legacy_source_id: `synthetik-${name}`, publisher_id: synthetischerVerlag.id,
  name, url: `https://nachrichten.fixture.invalid/feeds/${name}.xml`, method: "rss", represents_type: "media",
  status: "healthy", activation_mode: "auto", coverage_classes: ["leitmedien_bund"]
}));
const dipInformationsluecken = ["Parlamentarische Vorgänge und Drucksachen (Bund Basis)",
  "Fachbezogene Parlamentsvorgänge (Arbeit und Soziales)"];
const plenumInformationsluecke = "Plenartagesordnungen (Bund Basis)";
const artikelPfad = tag => `/breg-de/aktuelles/synthetische-arbeitsvermittlung-${tag.replaceAll("-", "")}`;
const wiwo = Object.freeze({
  url: "https://www.wiwo.de/politik/deutschland/synthetische-pflegevorlage/100276000.html",
  titel: "Bundestag berät die synthetische Pflegevorlage - WirtschaftsWoche",
  originalZeit: tage[0] + "T00:15:05Z",
  fundZeit: tage[0] + "T00:20:47Z"
});
const dipUnbelegt = Object.freeze({ tag: paketerholung ? null : tage[pflichtquellen ? 3 : betriebstag ? 0 : 1],
  ids: Object.freeze(["990181", "990182", "990183"]) });
const pflichtquellenStoerungen = Object.freeze(pflichtquellen ? [
  ["rp-bundesregierung", 503, tage[0]], ["rp-bt-fach-landwirtschaft-ernaehrung-heimat-rss", 200, tage[1]],
  ["rp-dip", 503, tage[2]], ["rp-bundesregierung", 503, tage[3]],
  ["rp-bt-fach-landwirtschaft-ernaehrung-heimat-rss", 200, tage[3]], ["rp-dip", 503, tage[3]]
] : []);

function vorbereiten(basis) {
  // Dieses synthetische Fachmandat dient der vollständig versorgbaren
  // Gegenprobe. Regionalbedarf wird im getrennten Mehrmandatstest geprüft.
  const grundprofil = paketerholung ? { ...basis.mandat, constituency: null }
    : { ...basis.mandat, state: "Hessen" };
  const mandat = { ...grundprofil, party: "SPD", faction: "SPD",
    relevantMinistries: ["Bundesministerium für Arbeit und Soziales"] };
  // Die eingefrorene Planprobe enthält 137 Google-Wege, die nicht mehr im Katalog stehen. Der Prüfstand öffnet die
  // Rechteliste und antwortet selbst; sie halten hier die Last und den Google-Abrufcode prüfbar, bis Schritt D ihn entfernt.
  const modell = require("./google-altbestand").mitAltbestand(require("../../lib/helmut/quellenarchitektur").buildFullModel(),
    { status: "needs_review", activation_mode: "auto" });
  const { v1Sources } = require("../../lib/helmut/sources");
  const vorlagen = basis.katalog(false, false, false, paketerholung || mitFachpaketen);
  const termine = vorlagen.retrievalPaths.filter(p => p.method === "structured_download");
  // Der Nachzug prüft die fachlichen Paketzuordnungen. Die RSS-Antworten
  // laufen durch den Worker und der Prüfstand legt dafür keine Quittungen an.
  const zusatzPfade = paketerholung
    ? [...vorlagen.morgenBelegPfade.filter(p => ![...rechtepausen, "rp-rbb24-politik", "rp-fach-dlf-wirtschaft-rss"].includes(p.id)),
      ...synthetischeBundesmedien] : [];
  if (paketerholung || mitFachpaketen) {
    // Derselbe simulierte Leerfeed deckt beide Fachpakete über das reguläre frühe Abruffenster.
    for (const id of ergaenzteWege) {
      const pfad = modell.retrievalPaths.find(p => p.id === id);
      assert(pfad && pfad.method === "rss", `Freigegebener Weg fehlt im Basiskatalog: ${id}`);
      zusatzPfade.push(pfad);
    }
  }
  const pfade = new Map([...modell.retrievalPaths, ...termine, ...zusatzPfade].map(p => [p.id, p]));
  const katalogIds = new Set([...soll.katalog, ...zusatzPfade.map(p => p.id)]);
  const retrievalPaths = [...katalogIds].map(id => {
    assert(pfade.has(id), `Öffentlicher Pilotweg fehlt ${id}`);
    const { legacy_source_id, publisher_id, url, method, parser, name, represents_type, priority,
      max_items, status, activation_mode, expected_frequency, coverage_classes } = { ...pfade.get(id), ...soll.abweichungen[id],
      ...(zusatzPfade.some(p => p.id === id) ? { status: "healthy", activation_mode: "auto" } : {}) };
    return { id, legacy_source_id, publisher_id, url, method, parser, name, represents_type, priority,
      max_items, status, activation_mode, expected_frequency,
      ...(publisher_id === synthetischerVerlag.id ? { coverage_classes } : {}) };
  });
  const quellenIds = new Set(retrievalPaths.map(p => p.legacy_source_id));
  const legacySources = v1Sources.filter(q => quellenIds.has(q.id));
  const legacy = new Map(legacySources.map(q => [q.id, q]));
  const quellen = new Map(retrievalPaths.map(p => [p.id, p.method === "api" ? { url: p.url } : toCrawlerSource(p, legacy)]));
  const publisherIds = new Set(retrievalPaths.map(p => p.publisher_id));
  const katalogHerausgeber = new Map([...vorlagen.publishers, ...modell.publishers, synthetischerVerlag].map(p => [p.id, p]));
  const publishers = [...katalogHerausgeber.values()].filter(p => publisherIds.has(p.id))
    .map(({ id, name, canonical_domain, publisher_type, evidence_role }) => ({ id, name, canonical_domain, publisher_type, evidence_role }));
  assert.equal(publishers.length, publisherIds.size);
  const paketLinks = vorlagen.packagePaths.filter(l => paketerholung
    ? katalogIds.has(l.retrieval_path_id) : termine.some(t => t.id === l.retrieval_path_id));
  if (paketerholung || mitFachpaketen) {
    for (const id of rechtepausen) {
      const pfad = retrievalPaths.find(p => p.id === id);
      assert.equal(pfad?.status, "paused", id);
      assert.equal(pfad.activation_mode, "manual", id);
      assert.equal(legacy.get(pfad.legacy_source_id)?.rechtePause, true, id);
    }
  }
  if (paketerholung) {
    paketLinks.push(...modell.packagePaths.filter(l => ergaenzteWege.includes(l.retrieval_path_id)));
  }
  if (mitFachpaketen) {
    // Nur bereits im Prüfplan vorhandene Wege an ihre tatsächlichen Fachpakete binden.
    // Pausierte Leitmedien und fehlende Regionalwege bleiben draußen und sind seit Abbau F keine Pflicht.
    const fachLinks = [...vorlagen.packagePaths, ...modell.packagePaths].filter(l =>
      katalogIds.has(l.retrieval_path_id) && pflichtFachpakete.has(l.package_id));
    const gebunden = new Set(paketLinks.map(l => `${l.package_id}/${l.retrieval_path_id}`));
    for (const link of fachLinks) {
      const key = `${link.package_id}/${link.retrieval_path_id}`;
      if (gebunden.has(key)) continue;
      paketLinks.push(link);
      gebunden.add(key);
    }
  }
  const bundLinks = new Set(paketLinks.filter(l => l.package_id === "pkg-bund-basis").map(l => l.retrieval_path_id));
  const pakete = new Set(["pkg-bund-basis", ...paketLinks.map(l => l.package_id)]);
  const packages = vorlagen.packages.filter(p => pakete.has(p.id));
  const packagePaths = [...paketLinks, ...retrievalPaths.filter(p => p.method !== "structured_download" && !bundLinks.has(p.id))
    .map(p => ({ package_id: "pkg-bund-basis", retrieval_path_id: p.id }))];
  const { mandateNewsSources, personNewsSource } = require("../../lib/helmut/scheduler");
  const mandatsquellen = mandateNewsSources(mandat);
  if (!pflichtquellen) mandatsquellen.push(personNewsSource(mandat));
  assert.equal(mandatsquellen.length, paketerholung || pflichtquellen ? 6 : 7);
  if (paketerholung) {
    const bereiche = require("../../lib/helmut/morgen-abdeckung").planFuerMandat(mandat,
      { retrievalPaths, publishers, packages, packagePaths });
    const { informationsbereiche } = require("./pilot-paketerholung");
    assert.deepEqual(bereiche?.map(b => b.name).sort(), [...informationsbereiche].sort(),
      "Informationsbedarf des synthetischen Testmandats");
    assert.deepEqual(bereiche.filter(b => !b.pfade.length).map(b => b.name), [],
      "Der Prüfkatalog muss jeden Pflichtbereich über einen echten Abrufweg abdecken");
  } else {
    // #1817 ergänzt Plenarergebnisse am bestehenden Weg, ohne eine Plan-ID anzulegen.
    assert.deepEqual(abrufwege(quellen.get("rp-bundestag")).map(weg => new URL(weg).pathname.split("/").at(-1)),
      ["aktuellethemen.rss", "hib.rss", "pressemitteilungen.rss"]);
    const inventar = new Map([...quellen].filter(([id]) => !mitFachpaketen || !ergaenzteWege.includes(id)));
    assert.equal(hashWege(inventar), soll.wegeHash, "Katalogleser muss die öffentliche Planprobe exakt binden");
  }
  const katalog = { retrievalPaths, publishers, packages, packagePaths };
  let planvertrag;
  if (mitFachpaketen) {
    // Inventar und Abrufdefinition bleiben fixiert. Der Testplan lässt beide
    // Rechtepausen aus und ergänzt den vorhandenen synthetischen Fachabruf.
    const aktiveWege = new Map([...quellen].filter(([id]) => !rechtepausen.includes(id)));
    assert.equal(require("../../lib/helmut/oeffentliche-suchbegriffe").katalogPersonenname(mandat.id, katalog), "");
    const bereiche = require("../../lib/helmut/morgen-abdeckung").planFuerMandat(mandat, katalog);
    assert(bereiche?.length, "Informationsbedarf der Pflichtquellenprobe fehlt");
    assert.deepEqual(bereiche.map(b => b.name).sort(), [...PFLICHTBEREICHE], "Pflichtbereiche weichen vom erwarteten Plan ab");
    assert.deepEqual(bereiche.filter(b => !b.pfade.length).map(b => b.name), [], "Ein Pflichtbereich hat keinen Abrufweg");
    planvertrag = { oeffentlich: aktiveWege.size, wegeHash: hashWege(aktiveWege), rechtepausen, fachbericht, mandatsarten };
  }
  return { mandat, katalog, legacySources, quellen, mandatsquellen, manifest: soll.manifest, planvertrag };
}

function keinePausiertenLeitmedien(quellen) {
  return quellen.every(q => !rechtepausen.includes(q.wegId));
}

function synthetischesLeitmediumQuittiert(quellen) {
  const ids = new Set(synthetischeBundesmedien.map(pfad => pfad.id));
  return quellen.some(q => ids.has(q.wegId) && q.aktuell && q.abruf === "keine-funde" && q.belegHash);
}

function hashWege(quellen) {
  const wege = [...quellen].map(([id, q]) => [id, abrufwege(q)]).sort(([a], [b]) => a.localeCompare(b));
  return createHash("sha256").update(JSON.stringify(wege)).digest("hex");
}

function planbeleg(plan) {
  const oeffentlich = new Map(), mandatswege = [];
  for (const { payload: { quelle, art } } of plan) {
    const id = quelle.retrievalPathId || (art === "dip" || quelle.id === "dip" ? "rp-dip" : null);
    if (id) oeffentlich.set(id, quelle);
    else mandatswege.push(art.startsWith("person-") ? art : quelle.id);
  }
  return { auftraege: plan.length, oeffentlich: oeffentlich.size, wegeHash: hashWege(oeffentlich), mandatswege };
}

function nachweisGebunden(bericht, vertrag) {
  const { tag, planbeleg: plan, quellen, dreitagesbeleg: { stoerungen, pflichtquittungen } } = bericht;
  const erwartet = vertrag || { oeffentlich: soll.katalog.length, wegeHash: soll.wegeHash, mandatsarten };
  const erwarteteStoerungen = pflichtquellen ? pflichtquellenStoerungen.filter(s => s[2] === tag).map(s => s.slice(0, 2)).sort()
    : tag === tage[1] ? [["rp-bmas", 503], ["rp-committee-sport", 429]]
    : tag === tage[2] ? [["rp-bt-termine-wirtschaft-energie", 503]] : [];
  return {
    planGebunden: plan.auftraege === erwartet.oeffentlich + erwartet.mandatsarten.length && plan.oeffentlich === erwartet.oeffentlich
      && plan.wegeHash === erwartet.wegeHash
      && isDeepStrictEqual(plan.mandatswege.map(weg => weg.split("-news-").at(-1)).sort(), erwartet.mandatsarten)
      && bericht.planluecken === 0,
    wiederaufnahme: isDeepStrictEqual(stoerungen.map(({ id, antwort }) => [id, antwort]).sort(), erwarteteStoerungen)
      && stoerungen.every(s => {
        const q = quellen.find(q => q.wegId === s.id);
        const quittung = pflichtquittungen?.find(p => p.weg === s.id && p.belegHash === q?.belegHash);
        return (pflichtquellen && s.id === "rp-dip" && tag === dipUnbelegt.tag ? q?.abruf === "teilweise" && q.belegHash : abgerufen(q))
          && (!pflichtquellen || (quittung?.status === "erledigt" && Date.parse(quittung.zeit) > Date.parse(s.gelesenAm)));
      })
  };
}

function abgerufen(q) {
  return q?.belegHash && ["rohfassungen", "terminstand", "keine-funde", "bestaetigt_unveraendert"].includes(q.abruf);
}

function pflichtquellenFristBelegt(quellen, frist, dipTeilstand, verspaetet = null) {
  const pflichten = quellen.filter(q => Date.parse(q.morgenbriefingFrist) === frist);
  return pflichten.length === 42 && new Set(pflichten.map(q => q.wegId)).size === 42
    && pflichten.some(q => q.wegId === "rp-dip")
    && (!verspaetet || pflichten.some(q => q.quelle === verspaetet))
    && pflichten.every(q => q.aktuell && q.verspaetet === (q.quelle === verspaetet) && q.belegHash
      && (dipTeilstand && q.wegId === "rp-dip"
        ? q.abruf === "teilweise" && q.grund === "abruf_inhalt_unvollstaendig"
        : abgerufen(q)));
}

function quittierterTeilmorgen(lauf, tag) {
  const { morgenversorgung: versorgung, morgenergebnisse } = lauf;
  const beleg = morgenergebnisse?.[0]?.paketBeleg;
  return lauf.grund === "morgenversorgung-unvollstaendig" && versorgung?.status === "partial"
    && versorgung.ausgabeAbgeschlossen === true && versorgung.paketeGespeichert === 1
    && versorgung.quittungen === 1 && versorgung.fehlgeschlagen === 0
    && morgenergebnisse?.length === 1 && beleg?.tag === tag && beleg.gespeichert === true
    && beleg.verifiziert === true && beleg.vollstaendig === false;
}

function pruefeRadarQuellen() {
  const { beobachtung } = require("../../lib/helmut/briefing-bereichsvertrag");
  const urtext = {
    title: "Synthetische Ministerpräsidentenkonferenz berät gemeinsame Vorhaben",
    summary: "Bei der synthetischen Ministerpräsidentenkonferenz wurden die Vorhaben erörtert. Die Beteiligten haben einen weiteren Austausch angekündigt.",
    url: "https://www.deutschlandfunk.de/synthetische-ministerpraesidentenkonferenz-100.html",
    id: "rd-fixture-mpk-100", published_at: "2026-12-10T18:35:06Z"
  };
  const neuerAbruf = { ...urtext, id: "rd-fixture-mpk-106",
    url: urtext.url.replace("-100.html", "-106.html"), published_at: "2026-12-11T06:27:04Z" };
  const jetzt = new Date("2026-12-11T10:15:00Z");
  assert.equal(beobachtung([urtext, neuerAbruf], jetzt), null);
  const echterSachstand = { ...neuerAbruf,
    summary: "Die Beteiligten haben laut synthetischem Beschluss ein gemeinsames Finanzierungskonzept für den Regionalverkehr verabschiedet." };
  const signal = beobachtung([urtext, echterSachstand], jetzt);
  assert.equal(signal?.publishedAt, echterSachstand.published_at);
  assert.deepEqual(signal.documentIds, [urtext.id, echterSachstand.id]);
}

function pruefeTag(db, bericht, vorher, { slots, cronTermine, transport, altauftraege, tageslimit, dipOriginal,
  fassungskonflikte, frist, paketStart, mandatsId, planvertrag }) {
  const { tag, morgenstand, kundenausgaben, budgettage, quellen } = bericht;
  const tagesbuch = budgettage.find(b => b.tag === tag);
  const dip = quellen.find(q => q.wegId === "rp-dip");
  const analysen = bericht.folgearbeit.filter(a => a.job_type === "document_understanding");
  const erwartetTeil = tag === dipUnbelegt.tag;
  const plenumVerspaetet = !pflichtquellen && tag === tage[2];
  const morgenTeil = erwartetTeil || plenumVerspaetet;
  const erwarteteInformationsluecken = [...(erwartetTeil ? dipInformationsluecken : []),
    ...(plenumVerspaetet ? [plenumInformationsluecke] : [])].sort();
  // Zwei getrennte Zeugen: die Quittungen in der Datenbank und der Stand, den das Paket nennt.
  const pflichtstandBelegt = isDeepStrictEqual(bericht.pflichtabrufe?.bereiche, [...PFLICHTBEREICHE])
    && isDeepStrictEqual(bericht.pflichtabrufe.offen, erwarteteInformationsluecken)
    && isDeepStrictEqual([...(morgenstand?.versorgung?.informationsluecken || ["fehlt"])].sort(), erwarteteInformationsluecken)
    && morgenstand.versorgung.zustand === (morgenTeil ? "offen" : "kein-bekannter-rueckstand");
  const dipEingangsfehler = JSON.parse(db.psql(`select coalesce(jsonb_agg(to_jsonb(fall) order by dokument), '[]'::jsonb) from (
    select payload->>'dipDokumentId' as dokument, status, attempts from public.helmut_jobs
    where job_type='document_understanding' and ${sqlTag(tag)}
    and payload->>'artikelFehler'='dip-quellfelder-nicht-bestaetigt') fall`));
  const dipEhrlich = isDeepStrictEqual(dipEingangsfehler, erwartetTeil
    ? dipUnbelegt.ids.map(dokument => ({ dokument, status: "fehlgeschlagen", attempts: 1 })) : []);
  const wiwoAltauftrag = JSON.parse(db.psql(`select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'status', status, 'attempts', attempts, 'grund', last_error)), '[]'::jsonb)
    from public.helmut_jobs where job_type='document_understanding' and payload->'dokumentIds' ? '${fassungskonflikte.wiwoRohId}'`));
  const regierungsfassung = JSON.parse(db.psql(`select coalesce(jsonb_agg(jsonb_build_object(
    'stand', s.data->>'quellenHash', 'quelle', d.source_id, 'analyse', a.status, 'gebunden', f.raw_source_version_id is not null)), '[]'::jsonb)
    from public.raw_documents d
    join public.helmut_jobs q on q.job_type='source_fetch' and q.payload->'quelle'->>'retrievalPathId'='rp-bundesregierung'
      and q.first_due_at >= to_timestamp(${tagGrenzen(tag).startMs / 1000})
      and q.first_due_at < to_timestamp(${tagGrenzen(tag).endeMs / 1000})
    join public.helmut_store b on b.id='main-quellenfaelligkeit-' || q.id
    cross join lateral jsonb_array_elements(b.data#>'{ergebnis,analyse}') beleg
    join public.helmut_jobs a on a.id::text=beleg->>'jobId'
    join public.helmut_store s on s.id='main-rohstand-' || substring(d.id from 4) || '-' || (beleg->>'stand')
    left join public.helmut_ko_quellenfassungen f on f.raw_document_id=d.id and f.raw_source_version_id=s.id
    where d.url='https://www.bundesregierung.de${artikelPfad(tag)}' and d.id=beleg->>'rohId'
      and s.data#>>'{dokument,source_id}'='bundesregierung' and nullif(s.data#>>'{dokument,summary}', '') is not null`));
  const stoerungen = transport.injizierteAntworten.filter(s => s.tag === tag);
  assert.match(mandatsId, /^[a-z0-9-]+$/);
  const listenbelege = JSON.parse(db.psql(`select coalesce(json_agg(to_jsonb(nachweis)), '[]') from (
    select l.data->'nachweis' as ersatz, s.data->>'listHash' = v.data->>'listHash' as gleiche_liste,
      s.data->'documents' = v.data->'documents' as gleiche_originale,
      exists (select 1 from public.briefings p where p.user_id = '${mandatsId}' and p.slot = 'mandatsbriefing'
        and p.payload->>'tag' = '${tag}' and p.payload#>'{briefing,amtlicheQuellenbelege}' @>
          jsonb_build_array(jsonb_build_object('sourceId', 'bt-termine-wirtschaft-energie',
            'belegHash', s.data->>'belegHash', 'standHash', s.data->>'standHash', 'aktuell', true))) as im_paket
    from public.helmut_jobs j
    join public.helmut_store b on b.id = 'main-quellenfaelligkeit-' || j.id
    join public.helmut_store s on s.id = 'main-bt-terminstand-' || (b.data#>>'{ergebnis,belegHash}')
    join public.helmut_store l on l.id = 'main-bt-listennachweis-' || (s.data->>'belegHash')
    join public.helmut_store v on v.id = 'main-bt-terminstand-' || (l.data#>>'{nachweis,ursprungBelegHash}')
    where j.job_type='source_fetch' and j.first_due_at >= to_timestamp(${tagGrenzen(tag).startMs / 1000}) and j.first_due_at < to_timestamp(${tagGrenzen(tag).endeMs / 1000})
    and j.payload#>>'{quelle,id}' = 'bt-termine-wirtschaft-energie' and b.data#>>'{ergebnis,listenErsatz}' = 'true'
    limit 2) nachweis`));
  const spitzenwertGoogle = Number(db.psql(`select coalesce(max(verbraucht),0) from public.helmut_anbieter_fenster
    where schluessel='google|news|quellenabruf' and fensterart='minute'
    and fenster_start >= to_timestamp(${tagGrenzen(tag).startMs / 1000})
    and fenster_start < to_timestamp(${tagGrenzen(tag).endeMs / 1000})`));
  const folgeOffen = JSON.parse(db.psql(`select coalesce(json_agg(to_jsonb(bilanz)), '[]') from (
    select job_type, status, count(*) as anzahl from public.helmut_jobs
    where job_type <> 'source_fetch' and due_at <= now() and status in ('wartend','laeuft')
    group by job_type, status order by job_type, status) bilanz`));
  const altbestand = JSON.parse(db.psql(`select coalesce(json_agg(to_jsonb(bilanz)), '[]') from (
    select job_type, status, attempts, split_part(last_error, ':', 1) as grund from public.helmut_jobs
    where id in (${altauftraege.map(id => "'"+id+"'").join(",")}) order by job_type) bilanz`));
  const buchUebernahme = vorher ? budgettage.filter(b => b.tag !== tag) : [];
  const htmlAlsQuelle = pflichtquellen && Number(db.psql(`select count(*) from public.raw_documents
    where url in ('https://www.bundesregierung.de', 'https://www.bundesregierung.de/',
      'https://www.bundestag.de/static/appdata/includes/rss/landwirtschafternaehrung.rss')`));
  const pflichtquittungen = pflichtquellen && JSON.parse(db.psql(`select coalesce(json_agg(to_jsonb(q) order by weg), '[]') from (
    select j.payload#>>'{quelle,retrievalPathId}' weg, j.status, j.attempts,
      b.data->>'bestaetigtAm' zeit, b.data->>'belegHash' "belegHash", b.data#>>'{ergebnis,art}' ergebnis
    from public.helmut_jobs j join public.helmut_store b on b.id='main-quellenfaelligkeit-' || j.id
    where j.job_type='source_fetch' and j.first_due_at >= to_timestamp(${tagGrenzen(tag).startMs / 1000}) and j.first_due_at < to_timestamp(${tagGrenzen(tag).endeMs / 1000})
      and j.payload#>>'{quelle,retrievalPathId}' in
      ('rp-bundesregierung','rp-bt-fach-landwirtschaft-ernaehrung-heimat-rss','rp-dip','${fachbericht}')) q`));
  const fachQuittungen = pflichtquellen && pflichtquittungen.filter(q => q.weg === fachbericht);
  const belegtTeilweise = l => morgenTeil && dipEhrlich && l.lage?.gespeichert === 1
    && l.lage.ergebnisse.length === 1 && l.lage.ergebnisse[0]?.available === true
    && l.lage.ergebnisse[0].reason === "quellenversorgung-offen";
  const lageRechtzeitig = morgenTeil ? bericht.laeufe.some(belegtTeilweise)
    && bericht.ausgaben.some(a => a.slot === "lage" && Date.parse(a.generated_at) <= paketStart) : bericht.lageFrist;
  bericht.dreitagesbeleg = { spitzenwertGoogle, folgeOffen, altbestand, stoerungen, dipEingangsfehler, wiwoAltauftrag, regierungsfassung, listenbelege,
    ...(pflichtquellen ? { pflichtquittungen } : {}),
    unbekannteAdressen: transport.unbekannt.length, bestaetigteAbrufe: quellen.filter(abgerufen).length };
  return {
    ...nachweisGebunden(bericht, planvertrag),
    ...(pflichtquellen ? {
      keineHtmlErsatzmeldung: htmlAlsQuelle === 0,
      katalogTeilstandBelegt: pflichtstandBelegt && keinePausiertenLeitmedien(quellen)
        && (morgenstand.versorgung.artikelLuecken ?? 0) === Number(erwartetTeil),
      fachabrufVorRedaktionsschluss: fachQuittungen.length === 1 && fachQuittungen.every(q =>
        q.status === "erledigt" && q.ergebnis === "keine-funde" && q.belegHash
        && Date.parse(q.zeit) <= tagesbetrieb.zeiten(tagGrenzen(tag).startMs).redaktionsschluss
        && quellen.some(quelle => quelle.wegId === fachbericht && quelle.belegHash === q.belegHash))
    } : {}),
    ganzerTag: bericht.laeufe.filter(l => l.pfad === "worker.js").length === slots
      && bericht.laeufe.length === slots + cronTermine && kundenausgaben.length === 3,
    quellenBestaetigt: quellen.every(q => erwartetTeil && q === dip
      ? q.belegHash && q.abruf === "teilweise" && q.grund === "abruf_inhalt_unvollstaendig"
      : abgerufen(q)) && transport.unbekannt.length === 0 && dipEhrlich,
    pflichtenRechtzeitig: dipEhrlich && pflichtstandBelegt
      && pflichtquellenFristBelegt(quellen, frist, erwartetTeil, plenumVerspaetet ? "bt-termine-plenum" : null),
    kundenausgabenBelegt: lageRechtzeitig && (morgenTeil || bericht.briefingFrist) && morgenstand?.lageQuellenGebunden
      && morgenstand.dipDokumente.includes(dipOriginal)
      && (morgenTeil || (dip?.grund === null && dip.produkt === "mandatspaket_belegt"))
      && morgenstand.lageQuellenUrls.length === 2 && morgenstand.lageQuellenUrls.every(url => url === dipOriginal)
      && kundenausgaben.every((a, i) => {
        const teilweise = erwartetTeil || (plenumVerspaetet && i === 0);
        return a.gebunden && a.vollstaendig === !teilweise && a.lage.sichtbareVorgaenge
          && a.briefing.sichtbarerFachinhalt && a.radar.vorhanden && a.radar.sichtbareSignale
          && (teilweise ? a.paket === "teilweise" && a.fehler.includes("quellenversorgung-unvollstaendig")
            && a.briefing.quellenluecke : !a.briefing.quellenluecke) && a.briefing.nurStandSichtbar
          && (i === 0 || !plenumVerspaetet ? Date.parse(a.paketErzeugtAm) <= frist
            && a.paketErzeugtAm === kundenausgaben[0].paketErzeugtAm : Date.parse(a.paketErzeugtAm) > frist);
      })
      && (!vorher || Date.parse(kundenausgaben[0].paketErzeugtAm) > Date.parse(vorher.kundenausgaben[0].paketErzeugtAm)),
    artikelLueckeBelegt: kundenausgaben.every(a => a.briefing.artikelLuecken === Number(erwartetTeil)
      && a.kundenstart?.briefing.artikelLuecken === Number(erwartetTeil) && a.kundenstart.briefing.nurStandSichtbar),
    plenumNachzug: !plenumVerspaetet || quellen.some(q => q.quelle === "bt-termine-plenum"
      && q.belegHash && q.verspaetet && q.abruf === "terminstand") && kundenausgaben.slice(1).every(a => a.vollstaendig),
    amtlicherErsatz: plenumVerspaetet
      ? listenbelege.length === 1 && listenbelege[0].ersatz?.http === 503 && listenbelege[0].gleiche_liste
        && listenbelege[0].gleiche_originale && listenbelege[0].im_paket && quellen.some(q => q.quelle === "bt-termine-wirtschaft-energie"
          && q.listenErsatz && abgerufen(q) && Date.parse(q.direktabrufBestaetigtAm) <= Date.parse(q.frist))
        && kundenausgaben.slice(1).every(a => a.vollstaendig)
      : listenbelege.length === 0 && !quellen.some(q => q.listenErsatz),
    radarMitAktuellemBeleg: kundenausgaben.flatMap(a => [a, a.kundenstart]).every(a => a?.radar.status === "fresh"
      && a.radar.letzterBeleg?.startsWith(tag) && Date.parse(a.radar.letzterBeleg) <= Date.parse(a.gelesenAm)
      && a.radar.sichtbaresAusschussoriginal),
    kundenstartQuittungsgebunden: kundenausgaben.every(a => a.kundenstart?.gebunden
      && /^[a-f0-9]{64}$/.test(a.paketHash || "") && a.kundenstart.paketHash === a.paketHash
      && a.kundenstart.paketErzeugtAm === a.paketErzeugtAm && a.kundenstart.vollstaendig === a.vollstaendig
      && a.kundenstart.briefing.quellenluecke === a.briefing.quellenluecke
      && a.kundenstart.lage.sichtbareVorgaenge && a.kundenstart.briefing.sichtbarerFachinhalt),
    keineTechnischenLaufabbrueche: bericht.laeufe.every(l => {
      if (pflichtquellen && l.morgenversorgung?.status === "partial") return quittierterTeilmorgen(l, tag);
      return l.ok === true || l.lage?.vollstaendig || belegtTeilweise(l)
        || (morgenTeil && dipEhrlich && l.grund === "morgenversorgung-unvollstaendig"
          && l.morgenversorgung?.status === "partial" && l.morgenversorgung?.paketeGespeichert === 1
          && l.morgenversorgung?.fehlgeschlagen === 0)
        || (l.pfad === "worker.js" && ["automatik-wartet", "automatik-erledigt"].includes(l.grund));
    }),
    keinFaelligerRueckstand: bericht.rueckstandEnde === 0 && folgeOffen.length === 0,
    altAuftraegeAbgeschlossen: altbestand.length === 2 && altbestand.every(a =>
      a.status === "erledigt" || (a.job_type === "document_understanding" && a.status === "fehlgeschlagen" && a.grund === "nicht-mehr-relevant")),
    anbieterlimits: spitzenwertGoogle <= artBudget.googleMinute && bericht.originalReservierungen <= artBudget.originaleTag,
    modellAufrufe: tagesbuch?.aufrufe === 4 && tagesbuch.aufrufe === bericht.httpAnfragen.modell
      && tagesbuch.nicht_abgerechnet === 0 && tagesbuch.abgerechnet_mikro_usd > 0
      && tagesbuch.abgerechnet_mikro_usd <= tageslimit * 1_000_000
      && JSON.stringify(buchUebernahme) === JSON.stringify(vorher?.budgettage || []),
    artikelanalysenAbgeschlossen: analysen.find(a => a.status === "erledigt")?.anzahl === 2
      && analysen.every(a => a.status === "erledigt"
        || (tag === tage[0] && a.status === "wartend" && a.grund === "zurueckgestellt" && a.anzahl === 1)
        || (erwartetTeil && a.status === "fehlgeschlagen" && ((a.grund === "artikel-eingangsfehler" && a.anzahl === dipUnbelegt.ids.length)
          || (a.grund === "artikel-pruefung-fehlgeschlagen" && a.anzahl === 1))))
      && bericht.dipAnalyse.length === (erwartetTeil ? 2 : 1)
      && bericht.dipAnalyse.filter(a => a.status === "erledigt").length === 1
      && (!erwartetTeil || bericht.dipAnalyse.some(a => a.status === "fehlgeschlagen"
        && a.grund === "artikel-pruefung-fehlgeschlagen: skipped-failed")),
    wirtschaftswocheRechtefallUnveraendert: isDeepStrictEqual(wiwoAltauftrag, [{
      id: fassungskonflikte.wiwoJob, status: "wartend", attempts: 0,
      grund: "zurueckgestellt: artikelkontext-offen: herausgeber-nicht-freigegeben"
    }]) && (tag !== tage[0] || quellen.find(q => q.wegId === "rp-signal-pflegekrise")?.abruf === "rohfassungen"),
    bundesregierungNeufassungGebunden: quellen.find(q => q.wegId === "rp-bundesregierung")?.abruf === "rohfassungen"
      && regierungsfassung.length === 1 && regierungsfassung[0].quelle === "process-gesetzentwurf-arbeit-soziales"
      && regierungsfassung[0].analyse === "erledigt" && regierungsfassung[0].gebunden
  };
}

async function seedAltauftraege(db, start, profil) {
  const { kompiliereQuellenbedarf } = require("../../lib/helmut/source-demand");
  const { getSourcesForProfile } = require("../../lib/helmut/scheduler");
  const { fristen } = require("../../lib/helmut/quellen-faelligkeit");
  const damals = start - 2 * 86400000;
  const plan = await kompiliereQuellenbedarf({ profile: [profil], jetztMs: damals,
    quellenFuerProfil: p => getSourcesForProfile(p, { planCache: {} }) });
  assert.deepEqual(plan.fehlerhafteProfile, []);
  const wiederholung = plan.auftraege.find(j => j.payload.quelle.id === "committee-sport");
  assert(wiederholung);
  const histAbruf = await db.storage.jobQueueEnqueue({ ...wiederholung,
    payload: { ...wiederholung.payload, faelligkeit: fristen(wiederholung, wiederholung.dueAt) } });
  assert(histAbruf.verfuegbar && histAbruf.neu);
  const altZeit = new Date(start - 5 * 86400000).toISOString();
  const doc = { title: "Synthetischer Altbericht zur regionalen Infrastruktur", sourceId: "pilot-altbestand",
    sourceName: "Prüfverlag", sourceType: "media", linkType: "direct", url: "https://nachrichten.fixture.invalid/archiv/pilot-alt",
    content: "Der synthetische Gemeinderat beriet die frühere Finanzierung mehrerer Vorhaben und dokumentierte den Ausgang der öffentlichen Beratung.",
    publishedAt: altZeit, retrievedAt: altZeit };
  const gespeichert = await db.storage.persistiereRohdokumenteWarteschlange([doc]);
  const vers = gespeichert.quellenversionen;
  assert.equal(vers?.length, 1, "Altauftrag braucht eine gespeicherte Rohfassung");
  const { einzelArtikelAuftrag } = require("../../lib/helmut/scalable-pipeline");
  const analyse = await db.storage.jobQueueEnqueue({ ...einzelArtikelAuftrag({ ...vers[0], fenster: altZeit.slice(0, 13) + "Z" }),
    dueAt: altZeit });
  assert(analyse.verfuegbar && analyse.neu);
  return [histAbruf.id, analyse.id];
}

async function seedFassungskonflikte(db) {
  const { einzelArtikelAuftrag } = require("../../lib/helmut/scalable-pipeline");
  const suchfunde = tage.map(tag => ({
    url: "https://www.bundesregierung.de" + artikelPfad(tag), title: "Kabinett: Älterer Suchfund - bundesregierung.de",
    sourceId: "process-gesetzentwurf-arbeit-soziales", sourceName: "bundesregierung.de", sourceType: "ministry",
    linkType: "direct", retrievedAt: "2026-07-15T08:30:00Z", publishedAt: "2026-07-15T08:00:00Z"
  }));
  const index = { url: wiwo.url, title: "Versorgung: " + wiwo.titel, sourceType: "media", sourceName: "WirtschaftsWoche",
    sourceId: "news-wirtschaftswoche", retrievalPathId: "rp-news-wirtschaftswoche", linkType: "direct",
    publishedAt: wiwo.originalZeit, retrievedAt: wiwo.originalZeit };
  const stand = await db.storage.persistiereRohdokumenteWarteschlange([...suchfunde, index]);
  assert.equal(stand.quellenversionen?.length, tage.length + 1);
  const id = require("../../lib/helmut/dedup").toRawDocumentRow(index).id;
  const version = stand.quellenversionen.find(v => v.id === id);
  assert(version);
  const job = await db.storage.jobQueueEnqueue({
    ...einzelArtikelAuftrag({ ...version, fenster: tage[0] + "T00Z" }), dueAt: "2026-12-19T00:00:00Z"
  });
  assert(job.neu && /^[a-f0-9-]{36}$/.test(job.id));
  // Gespeicherter Rechtebefund mit bereits geplanter Nachschau. Der Suchfund
  // darf diesen Originalauftrag weder neu ausführen noch als Erfolg quittieren.
  db.psql(`update public.helmut_jobs set last_error='zurueckgestellt: artikelkontext-offen: herausgeber-nicht-freigegeben'
    where id='${job.id}' and status='wartend';`);
  return { wiwoRohId: id, wiwoJob: job.id };
}

module.exports = { tage, artikelPfad, wiwo, dipUnbelegt, pflichtquellenStoerungen, vorbereiten, planbeleg, pruefeTag, nachweisGebunden,
  keinePausiertenLeitmedien, synthetischesLeitmediumQuittiert,
  pruefeRadarQuellen, seedAltauftraege, seedFassungskonflikte, wegeHash: soll.wegeHash };
