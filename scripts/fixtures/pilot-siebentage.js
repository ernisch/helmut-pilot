"use strict";

const assert = require("node:assert/strict");
const tage = Object.freeze([
  "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"
]);
const profilaufnahme = { tag: tage[2], slot: "09:00" };
const drosselung = { tag: tage[3], id: "rp-committee-sport" };
const fehlendesOriginal = { tag: tage[1], url: "https://www.bundesregierung.de/synthetik-siebentage/ohne-original",
  titel: "Synthetische Mitteilung zur Arbeitsvermittlung" };
const unbelegterAbsatz = { tag: tage[5], text: "Der Ausschuss hat die Vorlage am 31. Juli 2099 einstimmig angenommen." };
const infra = [
  { tag: tage[4], art: "db-ausfall", ab: "10:00", slots: 2 },
  { tag: tage[4], art: "neustart", ab: "10:30" }
];

const inaktiveProfile = ["synthetik-siebentage-nord", "synthetik-siebentage-sued"];

async function reserviereUnterbrochenenAuftrag(storage, profil) {
  // Isolierter Lease-Fall nach demselben Vertrag wie jobqueue-datenbank-test.js §5.
  // Der erste Halter schreibt absichtlich keine Quittung, bevor PostgREST ausfällt.
  const { neu, id } = await storage.jobQueueEnqueue({ jobType: "mandate_projection", tenantId: profil.id,
    idempotencyKey: "synthetik-siebentage-lease", freshnessWindow: infra[0].tag, maxAttempts: 2 });
  assert(neu && id, "Synthetischer Lease-Auftrag fehlt");
  const erster = await storage.jobQueueClaimById({ jobId: id, owner: "fixture-vor-ausfall", leaseMs: 20 * 60000 });
  const parallel = await storage.jobQueueClaimById({ jobId: id, owner: "fixture-nach-ausfall" });
  assert(erster.uebernommen && erster.attempts === 1 && parallel.verfuegbar && !parallel.uebernommen,
    "Exklusive erste Reservierung fehlt");
  return id;
}

async function schliesseUnterbrochenenAuftrag(storage, id) {
  assert(id, "Lease-Probe vor dem Ausfall fehlt");
  const owner = "fixture-nach-ausfall";
  const weiter = await storage.jobQueueClaimById({ jobId: id, owner });
  const altabschluss = await storage.jobQueueFinish({ id, owner: "fixture-vor-ausfall", ok: true });
  const abschluss = await storage.jobQueueFinish({ id, owner, ok: true });
  const doppelt = await storage.jobQueueClaimById({ jobId: id, owner });
  assert(weiter.uebernommen && weiter.id === id && weiter.attempts === 2
    && altabschluss.verfuegbar && !altabschluss.uebernommen && abschluss.uebernommen && abschluss.neuerStatus === "erledigt"
    && doppelt.grund === "bereits-erledigt", "Lease-Nachzug oder Doppelverarbeitungssperre fehlt");
  return { versuche: weiter.attempts, status: abschluss.neuerStatus, erneut: doppelt.grund };
}

async function nehmeProfilAuf(storage) {
  for (const [nr, id] of inaktiveProfile.entries()) {
    const profil = { id, fullName: `Inaktives Testmandat ${nr + 1}`, parliamentType: "Bundestag", party: "SPD",
      faction: "SPD", state: "Niedersachsen", committees: ["Arbeit und Soziales"], profileActive: false };
    const konto = await require("../../lib/helmut/accounts").createUser({ email: `${id}@example.invalid`,
      name: profil.fullName, role: "abgeordneter", politicianId: id, active: false });
    assert.equal(konto.politicianId, id);
    assert.equal(konto.active, false);
    await storage.saveProfile(profil);
  }
}

async function pruefeOriginal() {
  const { url, titel } = fehlendesOriginal;
  const { fetchUrl } = require("../../lib/helmut/crawler");
  const { fromHtml } = require("../../lib/helmut/quellen-auszug");
  const antwort = await fetchUrl(url, 0, { meldeStatus: true });
  const { ok, reason } = fromHtml({ url, canonical_url: url, title: titel }, antwort);
  return { http: antwort.status, belegt: ok, grund: reason };
}

function stand(db, wiwoJob) {
  assert.match(wiwoJob, /^[a-f0-9-]{36}$/);
  return JSON.parse(db.psql(`select jsonb_build_object(
    'datenbank', current_database(), 'bytes', pg_database_size(current_database()),
    'roh', (select count(*) from public.raw_documents),
    'wissen', (select count(*) from public.knowledge_objects),
    'briefings', (select count(*) from public.briefings),
    'auftraege', (select count(*) from public.helmut_jobs),
    'rechtefall', (select jsonb_build_object('status', status, 'versuche', attempts,
      'grund', last_error) from public.helmut_jobs where id = '${wiwoJob}')
  )`));
}

async function pruefeTag({ db, app, profil, transport, vortag, original, unterbrochenerAuftrag, bericht, vorher,
  fassungskonflikte, infra: beobachtet }) {
  const { tag, laeufe, quellen } = bericht;
  const speicher = stand(db, fassungskonflikte.wiwoJob);
  const belege = bericht.siebentage = { speicher, vortag };
  belege.googleSpitzeProMinute = Number(db.psql(`select coalesce(max(verbraucht), 0) from public.helmut_anbieter_fenster
    where schluessel = 'google|news|quellenabruf' and fensterart = 'minute'
      and (fenster_start at time zone 'Europe/Berlin')::date = '${tag}'::date`));
  const checks = {
    regelplan: laeufe.filter(l => l.pfad === "worker.js").length === 93,
    googleMinutenlimit: belege.googleSpitzeProMinute > 0 && belege.googleSpitzeProMinute <= 30,
    fortgefuehrteDatenbank: !vorher || (speicher.datenbank === vorher.siebentage.speicher.datenbank
      && speicher.briefings > vorher.siebentage.speicher.briefings && speicher.wissen > vorher.siebentage.speicher.wissen),
    offenerRechtefallBleibtGebunden: speicher.rechtefall?.status === "wartend" && speicher.rechtefall.versuche === 0
      && speicher.rechtefall.grund?.endsWith("herausgeber-nicht-freigegeben"),
    keineUnbekanntenZiele: transport.unbekannt.length === 0
  };
  // Ein gespeicherter Vortag darf dem heutigen Paket keine Quittung oder Priorität geben.
  if (vorher) checks.sichtbarerVortagOhneHeutigesPaket = vortag?.lage === vorher.tag
    && vortag.briefing === vorher.tag && vortag.ansichten.lage.sichtbareVorgaenge
    && !vortag.ansichten.gebunden && !vortag.prioritaetHeute;
  if (tag === fehlendesOriginal.tag) {
    belege.original = original;
    checks.leeresOriginalBleibtUnbelegt = original?.http === 200 && original.belegt === false
      && original.grund === "kein-belastbarer-artikelauszug";
  }
  if (tag >= profilaufnahme.tag) {
    const profile = await db.storage.listFullProfiles();
    belege.mandate = [];
    for (const id of inaktiveProfile) {
      const lese = await app.cron(`/api/cron/briefing-nachweis?mandat=${id}`);
      const archiv = await app.cron(`/api/cron/briefing-nachweis?mandat=${id}&tag=${tag}`);
      const [pakete, auftraege] = db.psql(`select
        (select count(*) from public.briefings where user_id = '${id}'),
        (select count(*) from public.helmut_jobs where tenant_id = '${id}'
          or payload->>'mandatsId' = '${id}')`).trim().split("|").map(Number);
      const radar = lese.data?.currentRadarState?.anzeige || lese.data?.currentRadarState;
      // Der reguläre Leser ergänzt amtliche Originale aus dem gemeinsamen Quellenbestand.
      // Ein dieser Quelle zugeordnetes Signal ist keine Ausgabe des aktiven Mandats.
      const ausschuss = radar?.environment?.committees || [];
      const amtlich = signal => signal.sourceUrl?.startsWith("https://www.bundestag.de/")
        && ["geplanter-ausschusstermin", "ausschuss-veroeffentlichung"].includes(signal.beobachtungsBeleg?.art);
      belege.mandate.push({ inaktiv: profile.find(p => p.id === id)?.profileActive === false, pakete, auftraege,
        lesestatus: lese.status, archivLeer: archiv.status === 200 && archiv.data?.reason === "briefing-nicht-gespeichert",
        quittiert: Boolean(lese.data?.gespeicherterNachweis), paket: lese.data?.paketStatus?.zustand ?? null,
        ausschusssignale: ausschuss.length,
        amtlicheAusschussoriginale: ausschuss.filter(amtlich).length,
        paketInhalte: Boolean(lese.data?.currentHelmutState?.primaryItem || lese.data?.lageBriefing?.paragraphs?.length
          || lese.data?.vortagBriefing?.items?.length) });
    }
    checks.inaktiveMandateBleibenGetrennt = profile.filter(p => p.profileActive !== false).map(p => p.id).join() === profil.id
      && belege.mandate.every(m => m.inaktiv && m.pakete === 0 && m.auftraege === 0
        && m.lesestatus === 200 && m.archivLeer && m.paket === "fehlt" && !m.quittiert && !m.paketInhalte
        && m.ausschusssignale === m.amtlicheAusschussoriginale);
  }
  if (tag === drosselung.tag) {
    const abruf = quellen.find(q => q.wegId === drosselung.id);
    const quittung = JSON.parse(db.psql(`select coalesce(jsonb_agg(jsonb_build_object('status', j.status,
      'bestaetigtAm', b.data->>'bestaetigtAm', 'hash', b.data->>'belegHash')), '[]'::jsonb)
      from public.helmut_jobs j join public.helmut_store b on b.id = 'main-quellenfaelligkeit-' || j.id
      where j.job_type = 'source_fetch' and j.payload#>>'{quelle,retrievalPathId}' = '${drosselung.id}'
        and (j.first_due_at at time zone 'Europe/Berlin')::date = '${tag}'::date`));
    belege.drosselung = { antworten: transport.injizierteAntworten.filter(a => a.tag === tag && a.id === drosselung.id),
      abruf: { klasse: abruf?.abruf, gebunden: Boolean(abruf?.belegHash), faellig: abruf?.urspruenglichFaelligAm }, quittung };
    checks.quelleNach429Bestaetigt = belege.drosselung.antworten.length === 1 && belege.drosselung.antworten[0].antwort === 429
      && belege.drosselung.abruf.gebunden && quittung.length === 1 && quittung[0].status === "erledigt"
      && quittung[0].hash === abruf.belegHash
      && Date.parse(quittung[0].bestaetigtAm) > Date.parse(belege.drosselung.antworten[0].gelesenAm);
  }
  if (tag === infra[0].tag) {
    const abWiederanlauf = laeufe.findIndex(l => l.pfad === "worker.js" && l.slot === infra[1].ab);
    const nachAusfall = abWiederanlauf < 0 ? null
      : laeufe.slice(abWiederanlauf).find(l => l.pfad === "worker.js" && l.ok && l.arbeitsfenster);
    belege.infra = { ...beobachtet, naechsterAbschlussUtc: nachAusfall?.slot ?? null, unterbrochenerAuftrag };
    checks.restAusfallUndWiederanlauf = beobachtet.ausfaelle === 1 && beobachtet.neustarts === 1
      && beobachtet.beobachtungen.length === infra[0].slots && beobachtet.beobachtungen.every(b => b.ok !== true)
      && Boolean(nachAusfall);
    checks.unterbrochenerAuftragEinmalAbgeschlossen = unterbrochenerAuftrag?.status === "erledigt";
  }
  if (tag === unbelegterAbsatz.tag) {
    const lage = await db.storage.getRenderedBriefingV3(profil.id, "lage", tag, { strict: true });
    const abschnitte = lage?.payload?.paragraphs || [];
    belege.belegpruefung = { injektionen: transport.injizierteAntworten.filter(a => a.tag === tag && a.id === "lage-entwurf"),
      zurueckgehalten: lage?.payload?.qualitaet?.datumZurueckgehalten ?? 0, absaetze: abschnitte.length,
      unbelegterTextGespeichert: abschnitte.some(absatz => absatz.text.includes(unbelegterAbsatz.text)) };
    checks.unbelegteAussageVorKundenansichtZurueckgehalten = belege.belegpruefung.injektionen.length === 1
      && belege.belegpruefung.zurueckgehalten === 1 && belege.belegpruefung.absaetze === 2
      && !belege.belegpruefung.unbelegterTextGespeichert;
  }
  if (vorher?.tag === unbelegterAbsatz.tag) {
    const morgen = bericht.kundenausgaben[0]?.kundenstart;
    checks.nachLageTeilstandNeuerVollstand = morgen?.gebunden && morgen.vollstaendig
      && Date.parse(morgen.paketErzeugtAm) > Date.parse(vorher.kundenausgaben[0].kundenstart.paketErzeugtAm)
      && !morgen.fehler.includes("lage-teilstand");
  }
  return checks;
}

module.exports = { tage, profilaufnahme, drosselung, infra, fehlendesOriginal, unbelegterAbsatz,
  nehmeProfilAuf, pruefeOriginal, reserviereUnterbrochenenAuftrag, schliesseUnterbrochenenAuftrag, pruefeTag };
