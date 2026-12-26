"use strict";

const assert = require("node:assert/strict");
const tage = Object.freeze([
  "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"
]);
const profilaufnahme = { tag: tage[2], slot: "09:00" };
const drosselung = { tag: tage[3], id: "rp-committee-sport" };
const infra = [
  { tag: tage[4], art: "db-ausfall", ab: "10:00", slots: 2 },
  { tag: tage[4], art: "neustart", ab: "10:30" }
];

const inaktiveProfile = ["synthetik-siebentage-nord", "synthetik-siebentage-sued"];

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

async function pruefeTag({ db, app, profil, transport, vortag, bericht, vorher, fassungskonflikte, infra: beobachtet }) {
  const { tag, laeufe, quellen } = bericht;
  const speicher = stand(db, fassungskonflikte.wiwoJob);
  const belege = bericht.siebentage = { speicher, vortag };
  const checks = {
    regelplan: laeufe.filter(l => l.pfad === "worker.js").length === 93,
    fortgefuehrteDatenbank: !vorher || (speicher.datenbank === vorher.siebentage.speicher.datenbank
      && speicher.briefings > vorher.siebentage.speicher.briefings && speicher.wissen > vorher.siebentage.speicher.wissen),
    offenerRechtefallBleibtGebunden: speicher.rechtefall?.status === "wartend" && speicher.rechtefall.versuche === 0
      && speicher.rechtefall.grund.endsWith("herausgeber-nicht-freigegeben"),
    keineUnbekanntenZiele: transport.unbekannt.length === 0
  };
  // Ein gespeicherter Vortag darf dem heutigen Paket keine Quittung oder Priorität geben.
  if (vorher) checks.sichtbarerVortagOhneHeutigesPaket = vortag?.lage === vorher.tag
    && vortag.ansichten.lage.sichtbareVorgaenge && !vortag.ansichten.gebunden && !vortag.prioritaetHeute;
  if (tag >= profilaufnahme.tag) {
    const profile = await db.storage.listFullProfiles();
    belege.mandate = [];
    for (const id of inaktiveProfile) {
      const lese = await app.cron(`/api/cron/briefing-nachweis?mandat=${id}`);
      const [pakete, auftraege] = db.psql(`select
        (select count(*) from public.briefings where user_id = '${id}'),
        (select count(*) from public.helmut_jobs where payload::text like '%${id}%')`).trim().split("|").map(Number);
      belege.mandate.push({ inaktiv: profile.find(p => p.id === id)?.profileActive === false, pakete, auftraege,
        lesestatus: lese.status, quittiert: Boolean(lese.data?.gespeicherterNachweis) });
    }
    checks.inaktiveMandateBleibenGetrennt = profile.filter(p => p.profileActive !== false).map(p => p.id).join() === profil.id
      && belege.mandate.every(m => m.inaktiv && m.pakete === 0 && m.auftraege === 0 && !m.quittiert);
  }
  if (tag === drosselung.tag) {
    const abruf = quellen.find(q => q.wegId === drosselung.id);
    belege.drosselung = { antworten: transport.injizierteAntworten.filter(a => a.tag === tag && a.id === drosselung.id),
      abruf: { klasse: abruf?.abruf, gebunden: Boolean(abruf?.belegHash), faellig: abruf?.urspruenglichFaelligAm } };
    checks.quelleNach429Bestaetigt = belege.drosselung.antworten.length === 1 && belege.drosselung.antworten[0].antwort === 429
      && belege.drosselung.abruf.gebunden;
  }
  if (tag === infra[0].tag) {
    const nachAusfall = laeufe.find(l => l.pfad === "worker.js" && l.slot >= infra[1].ab && l.ok && l.arbeitsfenster);
    belege.infra = { ...beobachtet, naechsterAbschlussUtc: nachAusfall?.slot ?? null };
    checks.restAusfallUndWiederanlauf = beobachtet.ausfaelle === 1 && beobachtet.neustarts === 1
      && beobachtet.beobachtungen.length === infra[0].slots && beobachtet.beobachtungen.every(b => b.ok !== true)
      && Boolean(nachAusfall);
  }
  return checks;
}

module.exports = { tage, profilaufnahme, drosselung, infra, nehmeProfilAuf, pruefeTag };
