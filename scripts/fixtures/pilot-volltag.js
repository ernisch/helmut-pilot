"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { einzelArtikelAuftrag } = require("../../lib/helmut/scalable-pipeline");

const BUDGET = Object.freeze({ tagUsd: 2, gesamtUsd: 60, aufrufe: 300 });
const ANALYSEBESTAND = Object.freeze([
  { name: "faellig-ohne-fehler", n: 6, faellig: true, fehler: null },
  { name: "faellig-vertagt", n: 6, faellig: true, fehler: "zurueckgestellt: zeitbudget-des-laufs-erschoepft" },
  { name: "spaeter-nur-titel", n: 330, faellig: false, fehler: "zurueckgestellt: titel-only: inhalt-fehlt" },
  { name: "spaeter-vertagt", n: 489, faellig: false, fehler: "zurueckgestellt: verstehen-uebersprungen: verstehen-fortsetzung" }
]);
const ALTTHEMEN = [
  ["Bibliotheken verleihen mehr digitale Medien", "Die synthetische Bibliotheksstatistik zeigt im Vergleich zum Vorjahr mehr ausgeliehene digitale Bücher."],
  ["Hochwasserschutz am Fluss wird erweitert", "In der synthetischen Stadtplanung sind zusätzliche Rückhalteflächen für Starkregen vorgesehen."],
  ["Schienengüterverkehr erhält neue Ladegleise", "Die synthetische Bahnstudie prüft einen zusätzlichen Güterumschlag am Rangierbahnhof."],
  ["Pflegeeinrichtungen erproben Nachtsprechstunden", "Ein synthetischer Projektbericht dokumentiert einen ersten nächtlichen Beratungsdienst für Pflegepersonal."],
  ["Kulturstätten prüfen barrierefreie Zugänge", "Ein synthetischer Prüfbericht erfasst bauliche Hürden an den Eingängen mehrerer Museen."],
  ["Brachflächen kommen in ein Solarkataster", "Der synthetische Flächenatlas markiert ehemalige Gewerbeareale für eine mögliche Solarstromnutzung."],
  ["Wasseranalysen zeigen weniger Nitrat", "Eine synthetische Messreihe weist sinkende Nitratgehalte in den untersuchten Grundwasserbrunnen aus."],
  ["Sporthallen verbessern ihre Lüftung", "Ein synthetischer Bauausschussbericht dokumentiert die Erneuerung zweier Lüftungsanlagen."],
  ["Schulen öffnen Werkstätten am Nachmittag", "Die synthetische Schulverwaltung erprobt zusätzliche Nachmittagszeiten für berufliche Orientierung."],
  ["Fischereibetriebe erproben schonendere Netze", "Ein synthetischer Fachbericht beschreibt einen Pilotversuch mit neuen Netzen zur Vermeidung von Beifang."],
  ["Kommunen wechseln zu digitalen Akten", "Ein synthetischer Kommunalbericht meldet den Umstieg mehrerer Verwaltungen auf elektronische Akten."],
  ["Zivilschutz erprobt mobile Funkstationen", "Ein synthetischer Einsatzbericht dokumentiert den Aufbau mobiler Funkverbindungen bei einer Übung."]
];
const STUNDE = 3600000;
const json = wert => "'" + JSON.stringify(wert).replaceAll("'", "''") + "'::jsonb";

async function seedAnalysebestand(db, start) {
  // Mengenform aus dem lesenden Nachweis vom 13.12., auf den Tagesanfang
  // übertragen. Reale Dokumente, Inhalte, Kennungen und Fälligkeiten bleiben außen.
  const zeit = new Date(start - 2 * STUNDE).toISOString();
  const fenster = zeit.slice(0, 13) + "Z";
  const bereit = ALTTHEMEN.map(([title, content], i) => ({
    title, content,
    sourceId: "pilot-volltag-alt",
    sourceName: "Prüfverlag",
    sourceType: "media",
    linkType: "direct",
    url: altUrl(i),
    publishedAt: zeit,
    retrievedAt: zeit
  }));
  const rohfassungen = (await db.storage.persistiereRohdokumenteWarteschlange(bereit)).quellenversionen;
  assert.equal(rohfassungen.length, bereit.length);
  const zuordnung = new Map(rohfassungen.map(d => [d.id, d]));
  const { toRawDocumentRow } = require("../../lib/helmut/dedup");
  let anfang = 0;
  let n = 0;
  for (const gruppe of ANALYSEBESTAND) {
    const jobs = Array.from({ length: gruppe.n }, (_, i) => {
      const eindeutig = gruppe.name + "/" + i;
      const hash = createHash("sha256").update(eindeutig).digest("hex");
      // Für die bewusst außerhalb des Testtags fälligen Jobs genügt die
      // Queue-Last. Diese Platzhalter werden im Prüftag nie abgerufen.
      const doc = gruppe.faellig ? zuordnung.get(toRawDocumentRow(bereit[anfang + i]).id)
        : { id: "rd-" + hash, stand: hash };
      assert(doc);
      const job = einzelArtikelAuftrag({ ...doc, fenster });
      return { key: job.idempotencyKey, payload: job.payload, fenster: job.freshnessWindow,
        faellig: gruppe.faellig ? zeit : new Date(start + 25 * STUNDE).toISOString(),
        prioritaet: job.priority, versuche: gruppe.fehler ? 1 : 0, max: job.maxAttempts,
        fehler: gruppe.fehler, erzeugt: zeit };
    });
    if (gruppe.faellig) anfang += gruppe.n;
    for (let i = 0; i < jobs.length; i += 60) {
      const charge = jobs.slice(i, i + 60);
      n += Number(db.psql(`with eingaben as (select value d from jsonb_array_elements(${json(charge)})),
        jobs as (insert into public.helmut_jobs(job_type,idempotency_key,payload,freshness_window,due_at,first_due_at,
          priority,attempts,max_attempts,status,last_error,created_at)
          select 'document_understanding',d->>'key',d->'payload',d->>'fenster',(d->>'faellig')::timestamptz,
            (d->>'faellig')::timestamptz,(d->>'prioritaet')::int,(d->>'versuche')::int,(d->>'max')::int,
            'wartend', d->>'fehler',(d->>'erzeugt')::timestamptz
          from eingaben returning id)
        select count(*) from jobs;`));
    }
  }
  assert.equal(n, 831);
  return n;
}

function analyseRueckstand(db) {
  return JSON.parse(db.psql(`with analysen as (
    select status, due_at, split_part(last_error, ':', 1) as grund
    from public.helmut_jobs where job_type='document_understanding'
  ), endgruende as (
    select grund,count(*) as anzahl from analysen where status='fehlgeschlagen' group by grund
  )
  select jsonb_build_object(
    'offen',count(*) filter(where status in ('wartend','laeuft')),
    'faellig',count(*) filter(where status in ('wartend','laeuft') and due_at <= now()),
    'erledigt',count(*) filter(where status='erledigt'),
    'endfehler',count(*) filter(where status='fehlgeschlagen'),
    'endgruende',(select coalesce(jsonb_agg(to_jsonb(endgruende) order by grund),'[]') from endgruende))
  from analysen;`));
}

const altUrl = i => "https://nachrichten.fixture.invalid/altanalyse/" + i;
function bestaetigterAltbeleg(quellen) {
  return quellen.length === 1 && ALTTHEMEN.some(([titel, auszug], i) =>
    quellen[0].url === altUrl(i) && quellen[0].titel === titel && quellen[0].auszug?.includes(auszug)) ? quellen[0] : null;
}

module.exports = { BUDGET, seedAnalysebestand, analyseRueckstand, bestaetigterAltbeleg };
