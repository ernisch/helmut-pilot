"use strict";

// Abnahme der Variante `live-plan`: zwei Betriebstage mit dem Abrufplan aus Production.
// Die Prüfpunkte stehen fest in PUNKTE. Jeder läuft immer, keiner hängt an einer Bedingung. Fehlt einer, ist der Lauf rot.

const assert = require("node:assert/strict");
const P = require("./fixtures/live-plan");

const TERMINWEGE = 5;
const TAGESSTAND = require("../lib/helmut/bundestag-abstimmungslisten").SOURCE_ID;
const LIZENZ = "Datenlizenz Deutschland – Namensnennung – Version 2.0";
const [ERSTER, ZWEITER] = P.tage;
const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const klartext = html => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const jeTag = (b, pruefe) => P.tage.map(tag => pruefe(b.tage[tag], tag)).join(" · ");
const zeile = (b, url) => b.dokumente.filter(d => d.url === url);

const PUNKTE = Object.freeze([
  ["Abrufplan entsteht aus den echten Datenmigrationen", b => {
    const katalog = b.wege.filter(w => w.quelle !== `${P.mandat.id}-news`);
    assert.equal(katalog.length, P.WEGE_IN_PRODUCTION, `Aktive Katalogwege: ${katalog.map(w => w.id).join(", ")}`);
    assert.equal(b.wege.length, katalog.length + 1, "Personensuche des Mandats fehlt im Plan");
    assert(b.ruhend > 200, "Die übrigen Katalogwege müssen vorhanden und pausiert sein");
    return `${katalog.length} aktive Katalogwege, dazu die Personensuche; ${b.ruhend} ruhende Wege`;
  }],
  ["Jeder Weg ist geplant und abgerufen", b => {
    const soll = [...new Set([...b.wege.map(w => w.quelle), ...b.suchen])].sort();
    assert(b.suchen.length >= 6, "Mandatssuchen fehlen");
    // Das Amt für Statistik Berlin-Brandenburg gehört zu zwei Regionalpaketen. Ein Mandat aus einem anderen Land darf es nicht auslösen.
    const regional = ["amt-statistik-bbb-presse"];
    assert(!["Berlin", "Brandenburg"].includes(P.mandat.state) && regional.every(id => soll.includes(id)));
    assert(!P.tage.some(tag => b.tage[tag].abrufauftraege.some(j => regional.includes(j.quelle))), "Regionalquelle ohne passendes Mandat abgerufen");
    const ohne = (tag, erlaubt) => soll.filter(id => !erlaubt.includes(id) && !regional.includes(id)
      && !b.tage[tag].abrufauftraege.some(j => j.quelle === id && j.status === "erledigt" && j.ergebnis));
    assert.deepEqual(ohne(ERSTER, []), [], "Am ersten Tag ohne bestätigten Abruf");
    assert.deepEqual(ohne(ZWEITER, [P.STOERUNG.id]), [], "Am zweiten Tag ohne bestätigten Abruf");
    return `${soll.length} Wege, davon ${b.suchen.length} Mandatssuchen`;
  }],
  ["Kein Abruf an einen gesperrten Anbieter", b => {
    assert(b.abrufe.length > 50, "Abrufe wurden nicht aufgezeichnet");
    assert.deepEqual(b.abrufe.filter(a => !a.erlaubt || /(?:^|\.)google\.com$/.test(new URL(a.url).hostname)), []);
    assert.deepEqual(b.unbekannt, [], "Abruf ohne simulierte Antwort");
    assert.deepEqual(b.spuren.gesperrt, [], "Inhalt eines gesperrten Anbieters gespeichert");
    return `${b.abrufe.length} Abrufe gegen die unveränderte Rechteliste geprüft`;
  }],
  ["Mitteilung der Bundesregierung kommt mit Textauszug und Lizenzhinweis an", b => jeTag(b, (t, tag) => {
    const m = P.mitteilungen.find(x => x.tag === tag);
    const [dokument] = zeile(b, m.url);
    assert.equal(dokument?.quelle, "bundesregierung-presse-govdata-rss");
    assert(dokument.text?.includes(m.satz), "Textauszug fehlt am Dokument");
    assert(klartext(t.html.lage).includes(m.satz), `${tag}: Aussage fehlt in der Lage`);
    assert(t.html.lage.includes(m.url.replace("https://www.", "")), `${tag}: Link zum Original fehlt in der Lage`);
    assert(klartext(t.html.lage + t.html.briefing).includes(LIZENZ), `${tag}: Lizenzhinweis ist für den Kunden nicht sichtbar`);
    return tag;
  })],
  ["Dieselbe Mitteilung erscheint nicht doppelt", b => jeTag(b, (t, tag) => {
    for (const m of P.mitteilungen.filter(x => x.tag <= tag)) {
      assert.equal(zeile(b, m.url).length, 1, `Dokument doppelt: ${m.url}`);
      assert.equal(b.vorgaenge.filter(v => v.url === m.url).length, 1, `Vorgang doppelt: ${m.url}`);
      assert.equal(t.stand.items.filter(i => i.url === m.url).length, 1, `${tag}: Briefing nennt ${m.url} nicht genau einmal`);
      assert.equal(t.stand.lageBriefing.paragraphs.filter(a => a.text.includes(m.satz)).length, 1, `${tag}: Lage nennt ${m.url} nicht genau einmal`);
    }
    return tag;
  })],
  ["Titelquellen speichern nur die Überschrift", b => {
    const titel = [...Object.values(P.titelquellen), [P.nurImRss.url, P.nurImRss.titel], ...P.PRESSE.slice(0, -1)];
    for (const [url, name] of titel) {
      const treffer = zeile(b, url);
      assert.equal(treffer.length, 1, `Titelmeldung nicht genau einmal gespeichert: ${url}`);
      assert.equal(treffer[0].titel, name);
      assert.equal(treffer[0].text, null, `Text an reiner Titelquelle: ${url}`);
    }
    assert.deepEqual(b.spuren.text, [], "Gesperrter Feedtext gespeichert");
    return `${titel.length} Meldungen`;
  }],
  ["Terminquellen liefern nur Tatsachen", b => {
    const wege = b.wege.filter(w => w.quelle.startsWith("bt-termine-")).map(w => w.quelle).sort();
    assert.equal(wege.length, TERMINWEGE);
    assert.equal(b.dokumente.filter(d => d.quelle.startsWith("bt-termine-")).length, 0, "Terminquelle als Artikel gespeichert");
    for (const tag of P.tage) assert.deepEqual(b.tage[tag].abrufauftraege.filter(j => j.ergebnis === "terminstand").map(j => j.quelle).sort(), wege);
    assert.equal(b.terminstaende.length, TERMINWEGE * P.tage.length);
    for (const s of b.terminstaende) assert(s.dateien > 0 && s.ohneVolltext === s.dateien, `Volltext am Terminstand ${s.quelle}`);
    return jeTag(b, (t, tag) => {
      const sitzungen = t.stand.currentRadarState.environment.committees.filter(i => i.beobachtungsBeleg?.art === "geplanter-ausschusstermin");
      assert.equal(sitzungen.length, P.mandat.committees.length, `${tag}: Ausschusstermine im Radar`);
      for (const s of sitzungen) assert(t.html.radar.includes(s.sourceUrl), `${tag}: Link zur Tagesordnung fehlt`);
      return `${tag}: ${sitzungen.length} Ausschusstermine`;
    });
  }],
  ["Presse erscheint nur als Hinweis mit Überschrift, Medium und Link", b => {
    const hinweise = b.tage[ZWEITER].stand.currentRadarState.presseHinweise || [];
    assert.deepEqual([...new Set(hinweise.map(h => h.bereich))].sort(), ["fraktion", "person", "region", "thema"]);
    for (const h of hinweise) {
      const [dokument] = zeile(b, h.sourceUrl);
      assert(h.ueberschrift && h.ueberschrift === dokument?.titel && h.ueberschrift.length <= 160, `Überschrift weicht ab: ${h.sourceUrl}`);
    }
    // Die Vorschau zeigt drei, der Rest steht hinter dem vorhandenen Knopf.
    const radar = klartext(b.tage[ZWEITER].html.radar), sichtbar = hinweise.filter(h => radar.includes(h.ueberschrift) && radar.includes(h.sourceName));
    assert.equal(sichtbar.length, Math.min(3, hinweise.length), "Sichtbare Presse-Hinweise");
    // Nur der Radar zeigt sie, und nie die eines gesperrten Anbieters. Lage und Briefing bleiben frei davon.
    for (const tag of P.tage) for (const [url, name] of P.PRESSE) for (const [bereich, html] of Object.entries(b.tage[tag].html))
      if (bereich !== "radar" || !require("../lib/helmut/gdelt-hinweise").medium(url)) assert(!klartext(html).includes(name), `${tag}: Presseüberschrift in ${bereich}: ${name}`);
    assert.deepEqual(b.modellarbeit.filter(m => P.PRESSE.some(([url]) => url === m.url)), [], "Modell hat eine Presseüberschrift ausgewertet");
    return `${hinweise.length} Hinweise`;
  }],
  ["Lage, Briefing und Radar sind lesbar", b => jeTag(b, (t, tag) => {
    for (const bereich of ["lage", "briefing", "radar"]) {
      assert.equal(t.fachinhalt[bereich], true, `${tag}: ${bereich} ohne Inhalt`);
      assert(!/undefined|\[object Object\]|\bNaN\b/.test(klartext(t.html[bereich])), `${tag}: ${bereich} enthält technische Platzhalter`);
    }
    assert(t.stand.lageBriefing.paragraphs.length >= 2, `${tag}: Lage zu kurz`);
    assert(t.stand.currentHelmutState.tagesAnlass, `${tag}: Briefing ohne Tagesanlass`);
    assert.equal(t.stand.paketStatus.quittungGebunden, true);
    assert(gleich(t.start.lageBriefing.paragraphs, t.stand.lageBriefing.paragraphs), `${tag}: App zeigt eine andere Lage als gespeichert`);
    return `${tag}: ${t.stand.lageBriefing.paragraphs.length} Absätze`;
  })],
  ["Bewertungsbogen: Inhalt, Aktualität, Bezug, nächster Schritt, Umfang", b => jeTag(b, (t, tag) => {
    const antworten = require("./lib/bewertungsbogen").bewerte({ stand: t.stand, profil: P.mandat, tag, fachwoerter: ["Tarif", "Mindestlohn"] });
    const nein = Object.entries(antworten).filter(([, gruende]) => gruende.length).map(([nr, gruende]) => `Frage ${nr}: ${gruende.join("; ")}`);
    assert.deepEqual(nein, [], `${tag}: ${nein.join(" | ")}`);
    return `${tag}: Fragen ${Object.keys(antworten).join(", ")} mit Ja`;
  })],
  ["Zweiter Morgen ohne unnötige Wiederholung", b => {
    const verstehen = b.modellarbeit.filter(m => m.art === "verstehen");
    assert.equal(new Set(verstehen.map(m => m.url)).size, verstehen.length, "Derselbe Artikel wurde zweimal ausgewertet");
    const neu = verstehen.filter(m => m.tag === ZWEITER).map(m => m.url).sort();
    assert(neu.includes(P.mitteilungen[1].url) && neu.length === 2, `Auswertungen am zweiten Tag: ${neu.join(", ")}`);
    assert.equal(b.modellarbeit.some(m => m.art === "unbekannt"), false, "Modellanfrage ohne passende Antwort");
    // Die Abstimmungsliste ist ein Tagesstand mit genau einem Beleg je Tag, alles andere ein einmaliger Artikel.
    const artikel = b.dokumente.filter(d => d.quelle !== TAGESSTAND);
    assert.equal(b.dokumente.length - artikel.length, P.tage.length, "Abstimmungsliste nicht genau einmal je Tag");
    assert.equal(new Set(artikel.map(d => d.url)).size, artikel.length, "Dokument doppelt gespeichert");
    const [alt, heute] = P.tage.map(tag => b.tage[tag].stand);
    assert.notEqual(heute.currentHelmutState.primaryItem.id, alt.currentHelmutState.primaryItem.id, "Briefing führt mit dem Thema von gestern");
    assert(!gleich(heute.lageBriefing.paragraphs, alt.lageBriefing.paragraphs), "Lage vom Vortag unverändert");
    return `${verstehen.length} Artikel je einmal ausgewertet, ${neu.length} davon am zweiten Tag`;
  }],
  ["Gestörte Quelle bleibt als Störung sichtbar", b => {
    assert(b.injiziert.length > 0 && b.injiziert.every(i => i.id === P.STOERUNG.id && i.tag === P.STOERUNG.tag));
    const fehler = b.abgleich.faelligkeiten.filter(f => f.abruf === "fehlgeschlagen");
    assert.deepEqual(fehler.map(f => [f.wegId, f.grund, f.blocker]), [["rp-" + P.STOERUNG.id, "abruf_endfehler", "HTTP 503"]]);
    assert.notEqual(b.abgleich.zustand, "gruen");
    return `Verwaltung nennt ${fehler[0].wegId}: ${fehler[0].blocker}`;
  }],
  // Solange Pflichtbereiche ohne freie Quelle sind, heißt das Paket „teilweise“. Beide Zustände sind richtig, ein stiller Mangel nicht.
  ["Tagespaket ist vollständig oder benennt seine Lücken", b => jeTag(b, (t, tag) => {
    const { vollstaendig, zustand, fehler } = t.stand.paketStatus, versorgung = t.stand.currentHelmutState.versorgung;
    const luecken = require("../lib/helmut/morgen-abdeckung").luecken(versorgung), pflicht = versorgung?.pflichtAbrufabdeckung;
    if (vollstaendig) {
      assert.deepEqual([zustand, fehler, luecken], ["gespeichert", [], []], `${tag}: vollständig trotz Lücken`);
      return `${tag}: vollständig`;
    }
    assert.deepEqual([zustand, fehler], ["teilweise", ["quellenversorgung-unvollstaendig"]], `${tag}: anderer Mangel als fehlende Quellen`);
    const abruffehlt = tag === P.STOERUNG.tag && pflicht?.bestaetigt < pflicht?.geplant;
    assert(luecken.length > 0 || abruffehlt, `${tag}: teilweise ohne benannte Lücke`);
    return `${tag}: teilweise, ${luecken.length} Lücken benannt`;
  })]
].map(Object.freeze));
const NAMEN = Object.freeze(PUNKTE.map(([name]) => name));

async function beobachte({ db, app, uhr, transport, quellenlauf, ausgaben, profil, tage, workerTermine, tagesbeginn, tagesende,
  leseKundenausgabe, leseKundenstart }) {
  const tagesbetrieb = require("../lib/helmut/quellen-tagesbetrieb"), ansichten = require("./lib/briefing-ansichten");
  const json = sql => JSON.parse(db.psql(`select coalesce(json_agg(t),'[]') from (${sql}) t`));
  const marke = text => db.psql("select string_agg(tablename, ',' order by tablename) from pg_tables where schemaname = 'public'").split(",")
    .filter(tabelle => db.psql(`select exists(select 1 from public."${tabelle}" x where x::text like '%${text}%')`) === "t");
  const wege = json(`select id, legacy_source_id as quelle from public.retrieval_paths where status not in ('paused','archived')
    and activation_mode not in ('manual','dev_only') order by id`);
  const ruhend = Number(db.psql("select count(*) from public.retrieval_paths where status in ('paused','archived')"));
  const suchen = require("../lib/helmut/scheduler").mandateNewsSources(profil)
    .filter(require("../lib/helmut/gdelt-suche").istGdeltQuelle).map(q => q.id);

  const ergebnis = {};
  for (const tag of P.tage) {
    uhr.setze(tagesbeginn(tag));
    const { frist } = tagesbetrieb.zeiten(uhr.now());
    const slots = [...workerTermine(tag), ...ausgaben]
      .map(slot => ({ ...slot, soll: slot.termin ?? Date.parse(`${tag}T${slot.zeit}:00Z`) })).sort((a, b) => a.soll - b.soll);
    const fuehreAus = async slot => {
      uhr.setze(slot.soll);
      if (slot.worker) {
        const lauf = await quellenlauf();
        if (lauf.arbeitsfenster) assert.equal(lauf.lauftelemetrie?.ende, true, "Worker-Abschluss nicht quittiert");
      } else assert.equal((await app.cron(slot.path)).status, 200, `Ausgabe-Cron ${slot.path}`);
    };
    for (const slot of slots.filter(s => s.soll < frist)) await fuehreAus(slot);
    // Gelesen wird um 07:30 Uhr Berliner Zeit, wie es ein Büro morgens sieht. Danach läuft der Tag zu Ende.
    uhr.setze(frist);
    const stand = await leseKundenausgabe(app, profil), start = await leseKundenstart(app, profil);
    const { html, fachinhalt } = ansichten(stand, new Date(frist).toISOString(), profil);
    for (const slot of slots.filter(s => s.soll >= frist)) await fuehreAus(slot);
    const abrufauftraege = json(`select j.payload->'quelle'->>'id' as quelle, j.status, b.data#>>'{ergebnis,art}' as ergebnis
      from public.helmut_jobs j left join public.helmut_store b on b.id = 'main-quellenfaelligkeit-' || j.id
      where j.job_type = 'source_fetch' and j.first_due_at >= to_timestamp(${tagesbeginn(tag) / 1000})
        and j.first_due_at < to_timestamp(${tagesende(tag) / 1000}) order by 1`);
    ergebnis[tag] = { stand, start, html, fachinhalt, abrufauftraege };
    tage.push({ tag, gelesenAm: new Date(frist).toISOString(), paket: stand.paketStatus?.zustand ?? null,
      abrufe: abrufauftraege.length, lageAbsaetze: stand.lageBriefing?.paragraphs?.length || 0 });
  }
  const abgleich = await require("../lib/helmut/quellenarchitektur/faelligkeitsabgleich").lese({
    catalog: await db.storage.listSourceArchitectureRows(), profiles: [profil], jetztMs: uhr.now(), storage: db.storage });
  return { wege, ruhend, suchen, tage: ergebnis, abgleich,
    dokumente: json("select source_id as quelle, title as titel, summary as text, url from public.raw_documents order by url"),
    vorgaenge: json("select vorgang_id, best_source_url as url from public.knowledge_objects"),
    terminstaende: json(`select data->>'sourceId' as quelle, jsonb_array_length(data->'documents') as dateien,
      (select count(*) from jsonb_array_elements(data->'documents') d where d->>'fullTextStored' = 'false') as "ohneVolltext"
      from public.helmut_store where id like 'main-bt-terminstand-%'`),
    spuren: { text: marke(P.SPERRTEXT), gesperrt: [...marke("GESPERRTERANBIETER"), ...marke("gesperrter-beitrag")] },
    abrufe: transport.abrufe, unbekannt: transport.unbekannt, injiziert: transport.injizierteAntworten, modellarbeit: transport.modellarbeit };
}

module.exports = async function abnahme(umgebung) {
  const { note, pruefungen, schreibeZwischenstand, abnahmeAbgeschlossen } = umgebung;
  const b = await beobachte(umgebung);
  for (const [name, pruefe] of PUNKTE) {
    try { note(name, "geprueft", pruefe(b)); } catch (error) { note(name, "fehlgeschlagen", String(error.message).replace(/\s+/g, " ").slice(0, 1500)); }
  }
  schreibeZwischenstand();
  const offen = NAMEN.filter(name => pruefungen.filter(p => p.name === name && p.status === "geprueft").length !== 1);
  assert.deepEqual(offen, [], "Prüfpunkte nicht erfüllt");
  note(abnahmeAbgeschlossen, "geprueft", `${NAMEN.length} Prüfpunkte an ${P.tage.length} Betriebstagen`);
};
module.exports.NAMEN = NAMEN;
