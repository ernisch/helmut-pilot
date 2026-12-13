"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { toRawDocumentRow } = require("../../lib/helmut/dedup");
const { einzelArtikelAuftrag } = require("../../lib/helmut/scalable-pipeline");

const STUNDE = 3600000;
const BEREIT = 96;
const SPAETER = 723;
const WEITERE_MANDATE = [
  { id: "synthetik-nachrichtentag-cdu", fullName: "Joris Zweigprobe", party: "CDU", faction: "CDU/CSU",
    constituency: "Stadt Hannover I", state: "Niedersachsen", committees: ["Arbeit und Soziales", "Verkehr"],
    focusTopics: ["Arbeit", "Verkehr"], relevantMinistries: ["BMV"] },
  { id: "synthetik-nachrichtentag-gruene", fullName: "Lina Fiktivmann", party: "Bündnis 90/Die Grünen", faction: "Bündnis 90/Die Grünen",
    constituency: "Berlin-Mitte", state: "Berlin", committees: ["Arbeit und Soziales", "Umwelt, Klimaschutz, Naturschutz und nukleare Sicherheit"],
    focusTopics: ["Arbeit", "Klimaschutz"], relevantMinistries: ["BMUV"] }
].map(p => ({ ...p, name: p.fullName, parliamentType: "Bundestag", profileActive: true }));

// Fiktive Sachverhalte mit unterschiedlichen Themen und Veröffentlichungszeitpunkten.
const THEMEN = [
  ["arbeitsoziales", ["Pfändungsgrenzen für Lohnersatz", "Weiterbildung im Schichtdienst", "Barrierefreie Jobcenter",
    "Schlichtung bei Kurzarbeit", "Arbeitszeiterfassung im Handwerk", "Zuschuss für Ausbildungsmaterial",
    "Sozialversicherung für Saisonkräfte", "Prävention von Berufskrankheiten", "Vergütung von Pflichtpraktika",
    "Rentenberatung im Grenzgebiet", "Wohnkostennachweis im Wohngeld", "Betreuungszeiten für Alleinerziehende",
    "Unfallmeldungen auf Baustellen", "Berufssprachkurse für Pflegekräfte", "Beratung bei Werksschließungen",
    "Übergänge aus Werkstätten", "Teilzeitstellen in der Verwaltung", "Rückkehr nach Elternzeit",
    "Lohnabrechnung in der Logistik", "Ausbildungsverbünde im Handwerk", "Zugang zu Schuldnerberatung", "Wohnangebote für Lehrlinge"]],
  ["verkehr", ["Elektrifizierung einer Nebenbahn", "Fahrradstellplätze am Bahnhof", "Ladesäulen auf Rastplätzen",
    "Achslasten an einer Kanalbrücke", "Sanierung eines Straßentunnels", "Winterfahrplan für Fährbetriebe",
    "Rufbusse für ländliche Kreise", "Güterumschlag am Rangierbahnhof", "Sicherheit am Bahnübergang",
    "Vergabe eines Nachtzugnetzes", "Durchfahrtshöhen am Flusshafen", "Schulwege an Bundesstraßen",
    "Entwässerung einer Anschlussstelle", "Ersatzverkehr während Gleisarbeiten", "Schleusen für Binnenschiffe",
    "Verkehrszeichen für Radumleitungen", "Schallschutz an Güterstrecken", "Baustellenkoordination an Autobahnen",
    "Sicherheitsprüfung von E-Scootern", "Taktdichte eines S-Bahn-Astes", "Aufzüge an Regionalbahnsteigen", "Gehwege an Haltestellen"]],
  ["umwelt", ["Nitratmessung im Trinkwasser", "Rückhaltebecken für Starkregen", "Bodenschutz auf Brachflächen",
    "Kühlung öffentlicher Gebäude", "Renaturierung eines Auenwaldes", "Monitoring von Moorböden",
    "Recycling von Photovoltaikmodulen", "Feinstaubmessung an Schulen", "Schutz von Watvögeln",
    "Mikroplastik im Klärwerksablauf", "Entsorgung von Lithiumbatterien", "Wildkorridore an Fernstraßen",
    "Gewässertemperatur unter Kraftwerken", "Nachweis von Pestizidrückständen", "Kartierung von Altlasten",
    "Entsiegelung kommunaler Höfe", "Trinkwasserspeicher in Trockenperioden", "Küstenschutz vor Sturmfluten",
    "Erfassung alter Obstwiesen", "Verbesserung der Bodenfeuchte", "Prüfung neuartiger Dämmstoffe", "Biotopverbund im Siedlungsraum"]],
  ["bildung", ["Datenschutz bei Schulsoftware", "Lehrstellen in der Metalltechnik", "Bibliothek für Audiomedien",
    "Nachwuchsförderung im Quantenlabor", "Elektronenmikroskop für Werkstoffforschung", "Ersatzteile für Wettersatelliten",
    "Lehrkräftetausch im Grenzraum", "Schülerlabore für Chemie", "Kompetenztests in Berufsschulen",
    "Energieversorgung eines Rechenzentrums", "Datenträger für Forschungsarchive", "Digitale Karten für Geodäsie",
    "Meeresforschung mit autonomen Bojen", "Ausbildungsplätze in der Augenoptik", "Förderung von Lesepatenschaften",
    "Zugänglichkeit digitaler Lernbücher", "Lehrwerkstätten zur Wärmepumpentechnik", "Offene Daten des Wetterdiensts",
    "Studienkollegs für Fachhochschulen", "Nachmittagsräume für Ganztagsschulen", "Netzanschluss eines Hochschulcampus", "Auswertung von Lernstandserhebungen"]],
  ["gesundheit", ["Notfallversorgung in der Geburtshilfe", "Labordiagnostik für seltene Erkrankungen", "Beratung bei Hörverlust",
    "Anbindung von Reha-Kliniken", "Hitzeschutz in Pflegeeinrichtungen", "Telemedizin für Inselgemeinden",
    "Apothekennotdienst auf dem Land", "Mineralstoffversorgung bei Schulessen", "Meldesystem für Lieferengpässe",
    "Nachtsprechstunden für Pflegekräfte", "Dokumentation von Impfreaktionen", "Ersthilfe bei Sportverletzungen",
    "Ausstattung mobiler Zahnarztpraxen", "Wartezeiten auf Physiotherapie", "Atemschutz in Infektionsstationen",
    "Belegungsplan für Kinderstationen", "Sprachmittlung in Notaufnahmen", "Reha-Nachsorge im ländlichen Raum",
    "Sterilisation von Klinikgeräten", "Versorgungsplan für Dialyseplätze", "Ausbildung im Rettungsdienst", "Verfügbarkeit von Spezialarzneien"]],
  ["kultur", ["Digitalisierung historischer Baupläne", "Lichtschutz für Gemäldesammlungen", "Synchronisation von Kinderfilmen",
    "Barrierefreie Konzertsäle", "Restaurierung mechanischer Orgeln", "Rückgabe historischer Handschriften",
    "Förderung freier Radios", "Beschriftung archäologischer Fundorte", "Lagerung historischer Filmrollen",
    "Partituren für Musikschulen", "Erschließung regionaler Pressearchive", "Denkmalschutz für Stellwerke",
    "Kulturelle Jugendbildung auf dem Land", "Urheberrechte in Schulmuseen", "Verzeichnis öffentlicher Kunst",
    "Werkstätten für Textilrestaurierung", "Schutz empfindlicher Fotonegative", "Übertitel in freien Theatern",
    "Inventar für Leihgaben", "Erhalt historischer Tonaufnahmen", "Förderung von Comicarchiven", "Archivierung von Bühnenbildentwürfen"]]
];
const ORTE = ["Uferfeld", "Westhöhe", "Kiefernau", "Nordmark", "Silberhain", "Lindenried", "Felsenrode", "Wiesenfurt",
  "Moosheim", "Sonnenort", "Eichenort", "Sommerau", "Birkenwald", "Buchenau", "Marktsteg", "Auenort"];
const schnitt = wert => "'" + JSON.stringify(wert).replaceAll("'", "''") + "'::jsonb";

function artikel(nr, archiv, ursprung) {
  const [ressort, themen] = THEMEN[nr % THEMEN.length];
  const index = Math.floor(nr / THEMEN.length);
  const thema = themen[index + (archiv ? 0 : ORTE.length)];
  const ort = ORTE[index];
  const title = thema + " in " + ort;
  const content = thema + " steht auf der Tagesordnung in " + ort
    + ". Die zuständige Fachstelle legt dazu einen Bericht vor, den die Mitglieder in öffentlicher Sitzung beraten.";
  const url = archiv ? "https://nachrichten.fixture.invalid/nachrichtentag-archiv/" + nr
    : ursprung + "/synthetischer-nachrichtentag/" + ressort + "/" + nr;
  return { ressort, title, content, url };
}

function meldungen(url, jetzt) {
  const ressort = url.pathname.match(/^\/static\/appdata\/includes\/rss\/([a-z]+)\.rss$/)?.[1];
  if (!THEMEN.some(([name]) => name === ressort)) return null;
  const index = THEMEN.findIndex(([name]) => name === ressort);
  // Je Fachfeed eine gestaffelte Frühserie von sechs Meldungen.
  return Array.from({ length: 6 }, (_, ausgabe) => {
    const nr = ausgabe * THEMEN.length + index;
    const publishedAt = new Date(Date.UTC(jetzt.getUTCFullYear(), jetzt.getUTCMonth(), jetzt.getUTCDate() - 1,
      23, index * 6 + ausgabe * 3)).toISOString();
    return { ...artikel(nr, false, url.origin), publishedAt };
  }).filter(a => Date.parse(a.publishedAt) <= jetzt.getTime());
}

function passenderBeleg(q) {
  const archiv = q.url?.startsWith("https://nachrichten.fixture.invalid/nachrichtentag-archiv/");
  const neu = q.url?.startsWith("https://www.bundestag.de/synthetischer-nachrichtentag/");
  if (!archiv && !neu) return null;
  const nr = Number(q.url.split("/").at(-1));
  if (!Number.isInteger(nr) || nr < 0 || nr >= (archiv ? BEREIT : 36)) return null;
  const a = artikel(nr, archiv, "https://www.bundestag.de");
  return q.url === a.url && q.titel === a.title && q.auszug?.includes(a.content) ? a : null;
}

function analyseAntwort(quellen, basis) {
  // Folgeaufträge enthalten auch bereits gelesene Fassungen. Die Antwort
  // darf diesen Fall nur abdecken, wenn wirklich jeder Beleg im Fixture liegt.
  const belege = quellen.map(passenderBeleg);
  if (!belege.length || belege.some(b => !b)) return null;
  return {
    ...Object.fromEntries(Object.entries(basis).map(([k, v]) => [k, Array.isArray(v) ? [] : v])),
    headline: belege[0].title, display_title: belege[0].title,
    was_ist_passiert: [...new Set(belege.map(b => b.content))].slice(0, 3).join(" "),
    confidence_score: 70, source_document_count: belege.length, status: "neu", zeitdruck: "keiner", decision_level: "bund",
    event_type: "bericht", warum_wichtig: "Die Fachstelle legt einen Bericht zur öffentlichen Beratung vor.",
    wer_ist_betroffen: "Die im Quelltext genannte Fachstelle und die Mitglieder der Sitzung.",
    handlungsempfehlung: "Keine Handlung aus den gelieferten Quellen ableitbar."
  };
}

function original(url) {
  const pfad = url.pathname.match(/^\/synthetischer-nachrichtentag\/([a-z]+)\/(\d+)$/);
  if (url.origin !== "https://www.bundestag.de" || !pfad || Number(pfad[2]) >= 36) return null;
  const a = artikel(Number(pfad[2]), false, url.origin);
  return a.url === url.href ? a : null;
}

async function startbestand(db, start, rechteId) {
  const zeit = new Date(start - 2 * STUNDE).toISOString();
  const fenster = zeit.slice(0, 13) + "Z";
  const docs = Array.from({ length: BEREIT }, (_, i) => ({ ...artikel(i, true), sourceId: "nachrichtentag-alt",
    sourceType: "media", sourceName: "Prüfverlag", linkType: "direct", publishedAt: zeit, retrievedAt: zeit }));
  const versionen = new Map((await db.storage.persistiereRohdokumenteWarteschlange(docs)).quellenversionen.map(d => [d.id, d]));
  assert.equal(versionen.size, BEREIT);
  const jobs = Array.from({ length: BEREIT + SPAETER }, (_, i) => {
    const hash = createHash("sha256").update("nachrichtentag/alt/" + i).digest("hex");
    const doc = i < BEREIT ? versionen.get(toRawDocumentRow(docs[i]).id) : { id: "rd-" + hash, stand: hash };
    assert(doc);
    const job = einzelArtikelAuftrag({ ...doc, fenster });
    // Vormittag, Mittag und Spätnachmittag erhalten je eine regulär fällige Charge.
    return { key: job.idempotencyKey, payload: job.payload, bereit: i < BEREIT,
      faellig: new Date(start + (i < BEREIT ? [3, 11, 16][Math.floor(i / 32)] : 25) * STUNDE).toISOString(),
      grund: i >= BEREIT && i < BEREIT + 330 ? "zurueckgestellt: titel-only: inhalt-fehlt" : "zurueckgestellt: verstehen-fortsetzung" };
  });
  db.psql("create schema pruefstand; create table pruefstand.ueberhang (id uuid primary key, gruppe text, vorwert jsonb);");
  assert.match(rechteId, /^[a-f0-9-]{36}$/);
  db.psql(`insert into pruefstand.ueberhang select id, 'rechte', to_jsonb(j) from public.helmut_jobs j where id='${rechteId}';`);
  for (let i = 0; i < jobs.length; i += 60) {
    db.psql(`with eingaben as (select value d from jsonb_array_elements(${schnitt(jobs.slice(i, i + 60))})),
      neu as (insert into public.helmut_jobs(job_type,idempotency_key,payload,freshness_window,due_at,first_due_at,
        priority,status,last_error,created_at)
      select 'document_understanding',d->>'key',d->'payload','${fenster}',(d->>'faellig')::timestamptz,
        (d->>'faellig')::timestamptz,80,'wartend',d->>'grund','${zeit}'::timestamptz from eingaben returning *)
      insert into pruefstand.ueberhang select id, case when (d->>'bereit')::boolean then 'tag' else 'spaeter' end, to_jsonb(neu)
        from neu join eingaben on d->>'key'=neu.idempotency_key;`);
  }
  assert.equal(Number(db.psql("select count(*) from pruefstand.ueberhang;")), 820);
}

function bilanz(db) {
  return JSON.parse(db.psql(`select jsonb_agg(to_jsonb(b) order by gruppe) from (
    select u.gruppe, count(*) as bestand, count(j.id) as vorhanden,
      count(*) filter(where j.status='erledigt') as erledigt,
      count(*) filter(where j.status='fehlgeschlagen') as endfehler,
      count(*) filter(where j.status in ('wartend','laeuft') and j.due_at <= now()) as offen_faellig,
      count(*) filter(where to_jsonb(j)=u.vorwert) as unveraendert
    from pruefstand.ueberhang u left join public.helmut_jobs j on j.id=u.id group by u.gruppe) b;`));
}

function casStand(db) {
  return JSON.parse(db.psql(`select coalesce(jsonb_agg(to_jsonb(k) order by zustand, grund), '[]') from (
    select zustand, letzter_grund as grund, count(*) as anzahl
    from public.helmut_verstehen_reservierungen group by 1,2
  ) k;`));
}

function auswerten(db, bericht, { mandatsausgaben, casZurFrist, slots, tagesCrons, transport, frist, note, wegeHash, budget }) {
  const { tag, planbeleg, laeufe, quellen, budgettage } = bericht;
  const ueberhang = Object.fromEntries(bilanz(db).map(({ gruppe, ...stand }) => [gruppe, stand]));
  const neueAnalysen = JSON.parse(db.psql(`with dokumente as (
    select id, url from public.raw_documents where url like 'https://www.bundestag.de/synthetischer-nachrichtentag/%'
  ), analyse_audit as (
    select d.url, count(j.id) auftraege, count(j.id) filter(where j.status='erledigt' and j.tenant_id is null) erledigt
    from dokumente d left join public.helmut_jobs j on j.job_type='document_understanding' and j.payload->'dokumentIds' ? d.id
    group by d.url
  ) select jsonb_build_object('rohfassungen', (select count(*) from dokumente),
    'meldungen', count(*), 'einmalAnalysiert', count(*) filter(where auftraege=1 and erledigt=1),
    'ohneErfolg', coalesce(jsonb_agg(url order by url) filter(where auftraege<>1 or erledigt<>1), '[]'::jsonb)) from analyse_audit;`));
  const [dip, maximaleGoogleMinute] = db.psql(`select
    (select count(*) from public.helmut_jobs where job_type='source_fetch' and freshness_window='${tag}T00Z'
      and payload#>>'{quelle,id}'='dip' and tenant_id is null and status='erledigt'),
    (select coalesce(max(verbraucht),0) from public.helmut_anbieter_fenster where
      schluessel='google|news|quellenabruf' and fensterart='minute' and fenster_start::date='${tag}'::date);`).split("|").map(Number);
  const analyseAbweichungen = JSON.parse(db.psql(`select coalesce(jsonb_agg(to_jsonb(a) order by grund), '[]') from (
    select split_part(last_error, ' |', 1) as grund, count(*) as anzahl from public.helmut_jobs
    where job_type='document_understanding' and (status='fehlgeschlagen' or (status='wartend' and due_at <= now()))
    group by 1) a;`));
  const buch = budgettage.find(b => b.tag === tag);
  const belegt = new Set(["rohfassungen", "terminstand", "keine-funde", "bestaetigt_unveraendert"]);
  const bestaetigteQuellen = quellen.filter(q => q.belegHash && belegt.has(q.abruf) && !q.verspaetet).length;
  const laengsterWorkerMs = Math.max(0, ...laeufe.filter(l => l.pfad === "worker.js").map(l => l.simulierteMs));
  const meldungenSichtbar = mandatsausgaben.map(({ mandat, pflichtabrufe, paketErzeugtAm, vollstaendig, fehler }) =>
    ({ mandat, pflichtabrufe, paketErzeugtAm, vollstaendig, fehler }));
  const cas = { zurFrist: casZurFrist, tagesende: casStand(db) };
  const pruefung = {
    casBelegt: Object.values(cas).every(rows => rows.some(r => r.zustand === "fertig")
      && rows.every(r => !["unbekannt", "modell-laeuft"].includes(r.zustand))),
    quellenplan: planbeleg.oeffentlich === 186 && planbeleg.wegeHash === wegeHash
      && planbeleg.auftraege > 194 && planbeleg.mandatswege.filter(w => w === "person-aktuell").length === 3
      && planbeleg.mandatswege.filter(w => w === "person-archiv").length === 3 && dip === 1,
    abrufe: bestaetigteQuellen === planbeleg.auftraege && bericht.rueckstandEnde === 0 && transport.unbekannt.length === 0,
    ganzerTag: laeufe.length === slots.length + tagesCrons.length && laengsterWorkerMs <= 300000
      && laeufe.filter(l => l.pfad === "worker.js").every(l => l.ok === true
        || ["automatik-wartet", "automatik-erledigt"].includes(l.grund)),
    nachrichten: neueAnalysen.meldungen === 36 && neueAnalysen.einmalAnalysiert === 36,
    ueberhang: ueberhang.tag?.bestand === BEREIT && ueberhang.tag.erledigt === BEREIT && ueberhang.tag.offen_faellig === 0,
    geschuetzterBestand: ueberhang.spaeter?.bestand === SPAETER && ueberhang.spaeter.unveraendert === SPAETER
      && ueberhang.rechte?.unveraendert === 1,
    kundenausgaben: mandatsausgaben.length === 3 && new Set(mandatsausgaben.map(a => a.paketHash)).size === 3
      && mandatsausgaben.every(a => a.gebunden && a.kundenstartGebunden && a.getrennt && a.vollstaendig
        && a.pflichtabrufe?.geplant === 41 && a.pflichtabrufe.bestaetigt === 41
        && a.briefing.hatTagesanlass && a.briefing.sichtbarerFachinhalt && a.lage.absaetze >= 2
        && a.paketErzeugtAm && Date.parse(a.paketErzeugtAm) <= frist),
    kostenUndQuoten: Boolean(buch && buch.aufrufe === bericht.httpAnfragen.modell
      && buch.aufrufe <= budget.aufrufe && buch.nicht_abgerechnet === 0
      && buch.abgerechnet_mikro_usd > 0 && buch.abgerechnet_mikro_usd <= budget.tagUsd * 1000000
      && budgettage.reduce((sum, b) => sum + b.abgerechnet_mikro_usd, 0) <= budget.gesamtUsd * 1000000
      && maximaleGoogleMinute <= 30 && bericht.originalReservierungen <= 16)
  };
  Object.assign(bericht, { mandatsausgaben, cas, ueberhang, neueAnalysen, dipMandatslosAbgeschlossen: dip,
    bestaetigteQuellen, analyseAbweichungen, maximaleGoogleMinute, laengsterWorkerMs, unbekannteAdressen: transport.unbekannt });
  const belege = { casBelegt: cas, kundenausgaben: meldungenSichtbar, ueberhang, nachrichten: neueAnalysen,
    abrufe: { bestaetigteQuellen, plan: planbeleg.auftraege, unbekannteAdressen: transport.unbekannt }, kostenUndQuoten: buch };
  for (const [name, ok] of Object.entries(pruefung))
    note(`${tag} ${name}`, ok ? "geprueft" : "fehlgeschlagen", belege[name] && JSON.stringify(belege[name]));
  if (Object.values(pruefung).some(ok => !ok)) process.exitCode = 1;
}

module.exports = { WEITERE_MANDATE, meldungen, original, analyseAntwort, startbestand, casStand, auswerten };
