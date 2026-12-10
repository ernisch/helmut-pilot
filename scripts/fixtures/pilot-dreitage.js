"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const soll = require("./pilot-dreitage-quellen.json");
const { abrufwege } = require("../../lib/helmut/source-demand");
const { toCrawlerSource } = require("../../lib/helmut/quellenarchitektur/source-mode");

const tage = Object.freeze(["2026-12-14", "2026-12-15", "2026-12-16"]);
const artBudget = Object.freeze({ googleMinute: 30, originaleTag: 16 });
const mandatsarten = ["ausschuss-themen", "fraktion-partei", "ministerien", "person-aktuell", "person-archiv",
  "regierung-vorhaben", "region", "themen-medien"].sort();
const artikelPfad = tag => `/synthetik-pilotmorgen/arbeitsmarkt-${tag}`;

function vorbereiten(basis) {
  const mandat = { ...basis.mandat, relevantMinistries: ["Bundesministerium für Arbeit und Soziales"] };
  const modell = require("../../lib/helmut/quellenarchitektur").buildFullModel();
  const { v1Sources } = require("../../lib/helmut/sources");
  const vorlagen = basis.katalog();
  const termine = vorlagen.retrievalPaths.filter(p => p.method === "structured_download");
  const pfade = new Map([...modell.retrievalPaths, ...termine].map(p => [p.id, p]));
  const retrievalPaths = soll.katalog.map(id => {
    assert(pfade.has(id), `Öffentlicher Pilotweg fehlt ${id}`);
    const { legacy_source_id, publisher_id, url, method, parser, name, represents_type, priority,
      max_items, status, activation_mode, expected_frequency } = { ...pfade.get(id), ...soll.abweichungen[id] };
    return { id, legacy_source_id, publisher_id, url, method, parser, name, represents_type, priority,
      max_items, status, activation_mode, expected_frequency };
  });
  const quellenIds = new Set(retrievalPaths.map(p => p.legacy_source_id));
  const legacySources = v1Sources.filter(q => quellenIds.has(q.id));
  const legacy = new Map(legacySources.map(q => [q.id, q]));
  const quellen = new Map(retrievalPaths.map(p => [p.id, p.method === "api" ? { url: p.url } : toCrawlerSource(p, legacy)]));
  const publisherIds = new Set(retrievalPaths.map(p => p.publisher_id));
  const publishers = modell.publishers.filter(p => publisherIds.has(p.id))
    .map(({ id, name, canonical_domain, publisher_type, evidence_role }) => ({ id, name, canonical_domain, publisher_type, evidence_role }));
  assert.equal(publishers.length, publisherIds.size);
  const paketLinks = vorlagen.packagePaths.filter(l => termine.some(t => t.id === l.retrieval_path_id));
  const pakete = new Set(["pkg-bund-basis", ...paketLinks.map(l => l.package_id)]);
  const packages = vorlagen.packages.filter(p => pakete.has(p.id));
  const packagePaths = [...paketLinks, ...retrievalPaths.filter(p => p.method !== "structured_download")
    .map(p => ({ package_id: "pkg-bund-basis", retrieval_path_id: p.id }))];
  const { mandateNewsSources, personNewsSource } = require("../../lib/helmut/scheduler");
  const mandatsquellen = [...mandateNewsSources(mandat), personNewsSource(mandat)];
  assert.equal(mandatsquellen.length, 7);
  assert.equal(hashWege(quellen), soll.wegeHash, "Katalogleser muss die öffentliche Planprobe exakt binden");
  return { mandat, katalog: { retrievalPaths, publishers, packages, packagePaths }, legacySources,
    quellen, mandatsquellen, manifest: soll.manifest };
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

function nachweisGebunden(bericht) {
  const { tag, planbeleg: plan, quellen, dreitagesbeleg: { stoerungen } } = bericht;
  const erwarteteStoerungen = tag === tage[1] ? [["rp-bmas", 503], ["rp-committee-sport", 429]] : [];
  return {
    planGebunden: plan.auftraege === soll.katalog.length + mandatsarten.length && plan.oeffentlich === soll.katalog.length
      && plan.wegeHash === soll.wegeHash && isDeepStrictEqual(plan.mandatswege.map(weg => weg.split("-news-").at(-1)).sort(), mandatsarten)
      && bericht.planluecken === 0,
    wiederaufnahme: isDeepStrictEqual(stoerungen.map(({ id, antwort }) => [id, antwort]).sort(), erwarteteStoerungen)
      && stoerungen.every(s => abgerufen(quellen.find(q => q.wegId === s.id)))
  };
}

function abgerufen(q) {
  return q?.belegHash && ["rohfassungen", "terminstand", "keine-funde", "bestaetigt_unveraendert"].includes(q.abruf);
}

function pruefeTag(db, bericht, vorher, { slots, cronTermine, transport, altauftraege, tageslimit, dipOriginal }) {
  const { tag, morgenstand, kundenausgaben, budgettage, quellen } = bericht;
  const pflicht = morgenstand?.versorgung?.pflichtAbrufabdeckung;
  const abdeckung = morgenstand?.versorgung?.abrufabdeckung;
  const tagesbuch = budgettage.find(b => b.tag === tag);
  const dip = quellen.find(q => q.wegId === "rp-dip");
  const analysen = bericht.folgearbeit.filter(a => a.job_type === "document_understanding");
  const stoerungen = transport.injizierteAntworten.filter(s => s.tag === tag);
  const spitzenwertGoogle = Number(db.psql(`select coalesce(max(verbraucht),0) from public.helmut_anbieter_fenster
    where schluessel='google|news|quellenabruf' and fensterart='minute'
    and fenster_start >= '${tag}'::date and fenster_start < '${tag}'::date + 1`));
  const folgeOffen = JSON.parse(db.psql(`select coalesce(json_agg(to_jsonb(bilanz)), '[]') from (
    select job_type, status, count(*) as anzahl from public.helmut_jobs
    where job_type <> 'source_fetch' and due_at <= now() and status in ('wartend','laeuft')
    group by job_type, status order by job_type, status) bilanz`));
  const altbestand = JSON.parse(db.psql(`select coalesce(json_agg(to_jsonb(bilanz)), '[]') from (
    select job_type, status, attempts, split_part(last_error, ':', 1) as grund from public.helmut_jobs
    where id in (${altauftraege.map(id => "'"+id+"'").join(",")}) order by job_type) bilanz`));
  const buchUebernahme = vorher ? budgettage.filter(b => b.tag !== tag) : [];
  bericht.dreitagesbeleg = { spitzenwertGoogle, folgeOffen, altbestand, stoerungen,
    unbekannteAdressen: transport.unbekannt.length, bestaetigteAbrufe: quellen.filter(abgerufen).length };
  return {
    ...nachweisGebunden(bericht),
    ganzerTag: bericht.laeufe.filter(l => l.pfad === "worker.js").length === slots
      && bericht.laeufe.length === slots + cronTermine && kundenausgaben.length === 3,
    quellenBestaetigt: quellen.every(abgerufen) && transport.unbekannt.length === 0,
    pflichtenRechtzeitig: pflicht?.geplant === 41 && pflicht.geliefert === 41 && pflicht.bestaetigt === 41
      && abdeckung?.geplant > 0 && abdeckung.geplant === abdeckung.bestaetigt,
    kundenausgabenVollstaendig: bericht.lageFrist && bericht.briefingFrist && morgenstand?.lageQuellenGebunden
      && morgenstand.dipDokumente.includes(dipOriginal) && dip?.grund === null && dip.produkt === "mandatspaket_belegt"
      && morgenstand.lageQuellenUrls.length === 2 && morgenstand.lageQuellenUrls.every(url => url === dipOriginal)
      && kundenausgaben.every(a => a.gebunden && a.vollstaendig && a.lage.sichtbareVorgaenge
        && a.briefing.sichtbarerFachinhalt && a.radar.vorhanden && a.radar.sichtbareSignale
        && a.paketErzeugtAm === kundenausgaben[0].paketErzeugtAm)
      && (!vorher || Date.parse(kundenausgaben[0].paketErzeugtAm) > Date.parse(vorher.kundenausgaben[0].paketErzeugtAm)),
    keineTechnischenLaufabbrueche: bericht.laeufe.every(l => l.ok === true || l.lage?.vollstaendig
      || (l.pfad === "worker.js" && ["automatik-wartet", "automatik-erledigt"].includes(l.grund))),
    keinFaelligerRueckstand: bericht.rueckstandEnde === 0 && folgeOffen.length === 0,
    altAuftraegeAbgeschlossen: altbestand.length === 2 && altbestand.every(a =>
      a.status === "erledigt" || (a.job_type === "document_understanding" && a.status === "fehlgeschlagen" && a.grund === "nicht-mehr-relevant")),
    anbieterlimits: spitzenwertGoogle <= artBudget.googleMinute && bericht.originalReservierungen <= artBudget.originaleTag,
    modellAufrufe: tagesbuch?.aufrufe === 4 && tagesbuch.aufrufe === bericht.httpAnfragen.modell
      && tagesbuch.nicht_abgerechnet === 0 && tagesbuch.abgerechnet_mikro_usd > 0
      && tagesbuch.abgerechnet_mikro_usd <= tageslimit * 1_000_000
      && JSON.stringify(buchUebernahme) === JSON.stringify(vorher?.budgettage || []),
    artikelanalysenAbgeschlossen: analysen.length === 1 && analysen[0].status === "erledigt" && analysen[0].anzahl === 2
      && bericht.dipAnalyse.length === 1 && bericht.dipAnalyse[0].status === "erledigt"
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

module.exports = { tage, artikelPfad, vorbereiten, planbeleg, pruefeTag, nachweisGebunden, seedAltauftraege, wegeHash: soll.wegeHash };
