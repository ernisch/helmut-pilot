"use strict";

// Feste Prüfpunkte der Variante `live-woche`. Jeder läuft immer, keiner hängt an einer Bedingung. Fehlt einer, ist der Lauf rot.
// Bekannte Produktbefunde stehen in BEFUNDE. Sie gelten nur in genau dieser Form, alles andere macht den Lauf rot.

const assert = require("node:assert/strict");
const W = require("./fixtures/live-woche"), P = require("./fixtures/live-plan");

const TAGESSTAND = require("../lib/helmut/bundestag-abstimmungslisten").SOURCE_ID;
const LIZENZ = "Datenlizenz Deutschland – Namensnennung – Version 2.0";
const S = W.STOERUNGEN, [MI, DO, FR, SA, SO, MO, DI] = W.tage;
const ids = W.mandate.map(m => m.id);
const AUSFALLWEG = "rp-" + S.ausfall.id, [VERSTEHEN, LAGE] = S.modell;
const DAUERLUECKE = ["briefing-paket-unvollstaendig", "pflichtinformationen-unvollstaendig", "pflichtquellen-unvollstaendig", "radar-quellenversorgung-unvollstaendig"];

const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const klartext = html => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const sicht = t => Object.values(t.html).join(" ");
const zeile = (b, url) => b.dokumente.filter(d => d.url === url);
const proTag = pruefe => W.tage.map(pruefe).filter(Boolean).join(" · ");
const proMandat = (b, pruefe) => proTag(tag => { for (const id of ids) pruefe(b.tage[tag].gelesen[id], tag, id); });
const anzahl = (b, tag, art) => b.modellarbeit.filter(m => m.tag === tag && (!art || m.art === art)).length;
const ohneLage = (b, tag) => ids.filter(id => !b.tage[tag].gelesen[id].stand.lageBriefing?.paragraphs?.length);
// Seit #1970 zeigt der Radar fremde Presse als Hinweis: nur Überschrift, Medium, Link und Fundzeit, nie Text.
const PRESSEFELDER = ["id", "documentId", "segment", "bereich", "suche", "sourceName", "sourceUrl", "gefundenAm", "ueberschrift"];
const presseHinweise = t => t.stand.currentRadarState.presseHinweise || [];
const ohnePresseteil = html => html.replace(/<section[^>]*data-radar-presse>[\s\S]*?<\/section>/, "");
const STATISTIK = "amt-statistik-bbb-presse", REGION = ["Berlin", "Brandenburg"];
const sieht = (b, m, id) => W.tage.some(tag => sicht(b.tage[tag].gelesen[id]).includes(m.satz));
const RUHE_ALARM = "briefing-fachlich-unbrauchbar", RUHETAGE = W.tage.filter(tag => !W.dip.some(d => d.tag === tag));
const meldungen = (b, tag, name) => b.tage[tag].health.filter(h => h.befunde.includes(name)).map(h => h.zeit);

// Eine Lücke ist erwartet, wenn der Code für den Bereich keinen Weg kennt oder alle Wege des Bereichs an dem Tag gestört sind.
function luecken(b, tag, id) {
  const gestoert = new Set(tag === S.ausfall.tag ? [AUSFALLWEG] : []);
  const ist = require("../lib/helmut/morgen-abdeckung").luecken(b.tage[tag].gelesen[id].stand.currentHelmutState.versorgung).sort();
  const ohneWeg = b.geplant[id].filter(x => !x.wege.length).map(x => x.name), durchStoerung = b.geplant[id].filter(x => x.wege.length && x.wege.every(w => gestoert.has(w))).map(x => x.name);
  return { ist, ohneWeg, durchStoerung, neu: ist.filter(x => !ohneWeg.includes(x) && !durchStoerung.includes(x)) };
}

// Zeitgrenzen aus dem Betrieb: Worker 270 s (worker.js), Ausgaben 310 s und Health Watch 120 s (infra/hetzner), Abgleich 6,5 s, Datenbankanfrage 20 s.
const GRENZE_MS = { Worker: 270000, Lage: 310000, Briefing: 310000, "Health Watch": 120000, Abgleich: 6500, Kundenansicht: 20000 };

const SIMULIERT = [
  ["Laufzeiten bleiben in den Zeitgrenzen", b => {
    const { dauer, datenbank, altbestand, ende } = b.messung, { SOLL, MINDESTGROESSE_MB } = require("./lokal-umgebung/altbestand");
    assert.deepEqual(Object.keys(dauer).sort(), Object.keys(GRENZE_MS).sort(), "Nicht jeder Schritt wurde gemessen");
    assert.deepEqual(Object.entries(dauer).filter(([art, d]) => d.max >= GRENZE_MS[art]).map(([art, d]) => `${art} ${d.max} ms`), [], "Zeitgrenze überschritten");
    assert(datenbank.anfragen > 1000 && datenbank.maxMs < 20000, `Datenbankanfrage ${datenbank.pfad}: ${datenbank.maxMs} ms`);
    assert.equal(Boolean(altbestand), process.env.HELMUT_LOKAL_MENGE === "on", "Altbestand passt nicht zum Aufruf");
    if (altbestand) assert(altbestand.dokumente >= SOLL.dokumente && altbestand.vorgaenge >= SOLL.vorgaenge && altbestand.auftraege >= SOLL.auftraege && altbestand.mb >= MINDESTGROESSE_MB, `Altbestand zu klein: ${JSON.stringify(altbestand)}`);
    return `${altbestand ? "mit" : "ohne"} Altbestand, am Ende ${ende.dokumente} Dokumente, ${ende.vorgaenge} Vorgänge, ${ende.auftraege} Aufträge, ${ende.mb} MB; Mitte/Höchstwert in ms: `
      + Object.entries(dauer).map(([art, d]) => `${art} ${d.mitte}/${d.max}`).join(", ") + `; längste Datenbankanfrage ${datenbank.maxMs} (${datenbank.pfad})`;
  }],
  ["Abrufplan entsteht aus den echten Datenmigrationen", b => {
    const katalog = b.wege.filter(w => !ids.some(id => w.quelle === `${id}-news`));
    assert.equal(katalog.length, W.WEGE, `Aktive Katalogwege: ${katalog.map(w => w.id).join(", ")}`);
    assert.equal(b.wege.length, katalog.length + ids.length, "Je Mandat muss genau eine Personensuche geplant sein");
    assert(b.ruhend > 200, "Die übrigen Katalogwege müssen vorhanden und pausiert sein");
    return `${katalog.length} aktive Katalogwege, ${ids.length} Personensuchen, ${b.ruhend} ruhende Wege`;
  }],
  ["Jede Quelle wird jeden Tag abgerufen", b => {
    // Zwei Mandate mit derselben Suche teilen sich einen Abruf. Gezählt wird deshalb je Adresse.
    const adressen = [...new Set(b.suchen.map(s => s.url))], gelesen = (tag, liste) => b.tage[tag].abrufauftraege.some(j => liste.includes(j.quelle) && j.status === "erledigt" && j.ergebnis);
    const soll = [...b.wege.map(w => [w.quelle]), ...adressen.map(url => b.suchen.filter(s => s.url === url).map(s => s.id))];
    assert(ids.every(id => b.suchen.filter(s => s.mandat === id).length >= 4), "Mandatssuchen fehlen");
    return `${soll.length} Quellen; Abrufe je Tag: ` + proTag(tag => {
      const ohne = soll.filter(liste => !gelesen(tag, liste)).map(liste => liste[0]);
      assert.deepEqual(ohne, tag === S.ausfall.tag ? [S.ausfall.id] : [], `${tag}: ohne bestätigten Abruf`);
      return String(b.tage[tag].abrufauftraege.length);
    });
  }],
  ["Kein Abruf an einen gesperrten Anbieter", b => {
    assert(b.abrufe.length > 500, "Abrufe wurden nicht aufgezeichnet");
    assert.deepEqual(b.abrufe.filter(a => !a.erlaubt || /(?:^|\.)google\.com$/.test(new URL(a.url).hostname)).slice(0, 5), []);
    assert.deepEqual([...new Set(b.unbekannt)], [], "Abruf ohne simulierte Antwort");
    assert.deepEqual(b.spuren.gesperrt, [], "Inhalt eines gesperrten Anbieters gespeichert");
    return `${b.abrufe.length} Abrufe gegen die unveränderte Rechteliste geprüft`;
  }],
  ["Nur erlaubte Texte sind gespeichert und sichtbar", b => {
    const titel = [...Object.entries(P.titelquellen).filter(([feed]) => !S.kurz.some(k => k.id === "bmg-meldungen-rss" && k.url === feed)).map(([, m]) => m), [W.nurImRss.url, W.nurImRss.titel], ...W.bmg.map(m => [m.url, m.titel])];
    for (const [url, name] of titel) {
      const [d, ...weitere] = zeile(b, url);
      assert(d && !weitere.length, `Titelmeldung nicht genau einmal gespeichert: ${url}`);
      assert.deepEqual([d.titel, d.text], [name, null], `Text an reiner Titelquelle: ${url}`);
    }
    for (const d of b.dokumente.filter(d => ids.some(id => d.quelle.startsWith(`${id}-news`)))) assert.equal(d.text, null, `Text an Pressefund: ${d.url}`);
    assert.equal(b.dokumente.filter(d => d.quelle.startsWith("bt-termine-")).length, 0, "Terminquelle als Artikel gespeichert");
    assert.deepEqual(b.spuren.text, [], "Gesperrter Text gespeichert");
    const presse = Object.values(W.presse).flat(), ueberschriften = presse.map(([, name]) => name), { medium } = require("../lib/helmut/gdelt-hinweise");
    const gezeigt = new Set();
    proMandat(b, (t, tag, id) => {
      const html = sicht(t), hinweise = presseHinweise(t), radar = klartext(t.html.radar), ort = `${tag} ${id}`;
      assert(!html.includes(P.SPERRTEXT), `${ort}: gesperrter Text sichtbar`);
      for (const h of hinweise) {
        assert.deepEqual(Object.keys(h).filter(feld => !PRESSEFELDER.includes(feld)), [], `${ort}: Presse-Hinweis trägt mehr als Überschrift, Medium und Link`);
        assert(presse.some(([url, name]) => url === h.sourceUrl && name === h.ueberschrift), `${ort}: Überschrift weicht ab: ${h.sourceUrl}`);
        assert(h.sourceName && medium(h.sourceUrl), `${ort}: Presse-Hinweis ohne zugelassenes Medium: ${h.sourceUrl}`);
      }
      // Die Vorschau zeigt drei Hinweise, den Rest hinter dem vorhandenen Knopf. Jeder nennt Medium und Link.
      const sichtbar = hinweise.filter(h => radar.includes(h.ueberschrift) && radar.includes(h.sourceName) && t.html.radar.includes(h.sourceUrl));
      assert.equal(sichtbar.length, Math.min(3, hinweise.length), `${ort}: Sichtbare Presse-Hinweise`);
      sichtbar.forEach(h => gezeigt.add(h.ueberschrift));
      // Außerhalb dieses einen Radarteils bleibt jede Presseüberschrift unsichtbar, die eines gesperrten Anbieters überall.
      const sonst = klartext([t.html.lage, t.html.briefing, ohnePresseteil(t.html.radar)].join(" "));
      for (const [url, name] of presse) assert(!(medium(url) ? sonst : klartext(html)).includes(name), `${ort}: Presseüberschrift außerhalb der Presse-Hinweise: ${name}`);
    });
    assert(gezeigt.size > 0, "Der Radar zeigt keinen einzigen Presse-Hinweis");
    assert(presse.some(([url]) => !medium(url)), "Der gesperrte Anbieter fehlt im Szenario");
    assert.deepEqual(b.modellarbeit.filter(m => Object.values(W.presse).flat().some(([url]) => url === m.url)), [], "Modell hat eine Presseüberschrift ausgewertet");
    return `${titel.length} Titelmeldungen und ${ueberschriften.length} Presseüberschriften ohne Text, ${gezeigt.size} davon im Radar`;
  }],
  ["Nichts ist doppelt", b => {
    // Die Abstimmungsliste ist ein Tagesstand mit genau einem Beleg je Tag, alles andere ein einmaliger Artikel.
    const artikel = b.dokumente.filter(d => d.quelle !== TAGESSTAND).map(d => d.url), vorgaenge = b.vorgaenge.map(v => v.url).filter(Boolean);
    const doppelt = liste => [...new Set(liste.filter((x, i) => liste.indexOf(x) !== i))];
    assert.equal(b.dokumente.length - artikel.length, W.tage.length, "Abstimmungsliste nicht genau einmal je Tag");
    assert.deepEqual(doppelt(artikel), [], "Dokument doppelt gespeichert");
    assert.deepEqual(doppelt(vorgaenge), [], "Vorgang doppelt");
    assert.deepEqual(doppelt(b.modellarbeit.filter(m => m.art === "verstehen" && !m.unbrauchbar).map(m => m.url)), [], "Derselbe Artikel wurde zweimal ausgewertet");
    proTag(tag => assert.deepEqual(doppelt(b.tage[tag].abrufauftraege.map(j => `${j.quelle}|${j.mandat}`)), [], `${tag}: Quelle doppelt eingeplant`));
    assert.deepEqual(doppelt(b.briefings.map(x => x.id)), [], "Ausgabe doppelt gespeichert");
    proMandat(b, (t, tag, id) => { for (const m of W.mitteilungen) assert(t.stand.items.filter(i => i.url === m.url).length <= 1, `${tag} ${id}: Briefing nennt ${m.url} doppelt`); });
    return `${artikel.length} Artikel, ${vorgaenge.length} Vorgänge, ${b.briefings.length} Ausgaben`;
  }],
  ["Mitteilung des Tages kommt mit Text, Link und Lizenzhinweis an", b => W.mitteilungen.map(m => {
    const [d] = zeile(b, m.url), t = b.tage[m.tag].gelesen;
    assert.equal(d?.quelle, "bundesregierung-presse-govdata-rss", `Mitteilung fehlt: ${m.url}`);
    assert(d.text?.includes(m.satz), "Textauszug fehlt am Dokument");
    // Auch bei vollen zwölf Plätzen: Neues hat in der Lage reservierte Plätze (lib/helmut/lage-auswahl.js).
    for (const id of ids) {
      assert(klartext(t[id].html.lage).includes(m.satz), `${m.tag} ${id}: Aussage fehlt in der Lage`);
      assert(t[id].html.lage.includes(m.url.replace("https://www.", "")), `${m.tag} ${id}: Link zum Original fehlt in der Lage`);
      assert(klartext(t[id].html.lage + t[id].html.briefing).includes(LIZENZ), `${m.tag} ${id}: Lizenzhinweis ist für den Kunden nicht sichtbar`);
    }
    return m.tag;
  }).join(" · ")],
  ["Freie Quellen vom 01.01. kommen an, das Bundesgesetzblatt bleibt aus", b => {
    assert(!b.wege.some(w => w.quelle === "amt-bgbl-1-rss"), "Ausgeschaltete Quelle im Abrufplan");
    assert.deepEqual(b.abrufe.filter(a => /recht\.bund\.de/.test(a.url)), [], "Bundesgesetzblatt abgerufen");
    return require("./fixtures/freie-quellen").meldungen(MI).map(m => {
      const [d, ...mehr] = zeile(b, m.url);
      assert(d && !mehr.length && d.quelle === m.quelle && d.text?.includes(m.satz), `${m.quelle}: Meldung mit Auszug nicht genau einmal gespeichert`);
      // Die Meldung des Amts für Statistik betrifft nur Berlin und Brandenburg. Beide Länder müssen sie sehen, ein anderes nicht.
      if (m.quelle === STATISTIK) for (const x of W.mandate) assert.equal(sieht(b, m, x.id), REGION.includes(x.state), `${m.quelle}: für ${x.state} ${REGION.includes(x.state) ? "nicht " : ""}sichtbar`);
      return `${m.quelle}: gespeichert, sichtbar für ${W.mandate.filter(x => sieht(b, m, x.id)).map(x => x.state).join(" und ") || "kein Mandat"}`;
    }).join("; ");
  }],
  ["Lage und Briefing sind jeden Tag vorhanden und von heute", b => {
    proMandat(b, (t, tag, id) => {
      const { stand, start } = t, ort = `${tag} ${id}`, heute = zeit => typeof zeit === "string" && zeit.startsWith(tag);
      assert.equal(stand.paketStatus?.quittungGebunden, true, `${ort}: Ausgabe ohne Quittung`);
      assert(heute(stand.currentHelmutState?.generatedAt || stand.generatedAt), `${ort}: Briefing nicht von heute`);
      assert(heute(stand.lageBriefing?.generatedAt), `${ort}: Lage nicht von heute`);
      assert(gleich(start.lageBriefing.paragraphs, stand.lageBriefing.paragraphs), `${ort}: App zeigt eine andere Lage als gespeichert`);
      for (const [bereich, html] of Object.entries(t.html)) assert(!/undefined|\[object Object\]|\bNaN\b/.test(klartext(html)), `${ort}: ${bereich} enthält technische Platzhalter`);
    });
    proTag(tag => assert.deepEqual(ohneLage(b, tag), [], `${tag}: Lage ohne Text`));
    return `${W.tage.length} Tage, ${ids.length} Mandate`;
  }],
  // Ohne neue Meldung bleibt das Briefing leer und sagt das. An Tagen mit auswertbarer Neuigkeit muss es sie nennen.
  ["Tage ohne Neues zeigen einen ehrlichen Leerstand", b => proTag(tag => {
    const neuigkeit = W.dip.find(d => d.tag === tag);
    for (const { id, focusTopics } of W.mandate) {
      // Die Pflegevorlage ist nur für Mandate mit Schwerpunkt Pflege ein Tagesanlass. Die anderen sehen sie in der Lage.
      const neu = /Pflege/.test(neuigkeit?.titel) && !focusTopics.includes("Pflege") ? null : neuigkeit;
      const h = b.tage[tag].gelesen[id].stand.currentHelmutState;
      if (neu) {
        assert.equal(h.status, "fresh", `${tag} ${id}: Briefing leer trotz Neuigkeit`);
        assert(h.tagesAnlass && h.primaryItem?.title === neu.titel, `${tag} ${id}: Briefing führt mit „${h.primaryItem?.title}“`);
      } else {
        // Am Samstag gilt die Tagesordnung vom Freitag weiter. Der Termin ist ein Anlass, die Drucksache behält aber ihr älteres Datum.
        if (tag === SA && h.tagesAnlass?.termin === SA) {
          assert(h.status === "stale" && h.datenstandVonHeute === false && h.tagesAnlass.beleg.publishedAt.startsWith(FR), `${tag} ${id}: ältere Drucksache als neu ausgegeben`);
          continue;
        }
        // Mit vollständigem Paket heißt der Leerstand „stale“, sonst „empty“. Entscheidend ist, dass nichts als neu gilt.
        assert(["empty", "stale"].includes(h.status), `${tag} ${id}: Briefing meldet etwas Neues an einem Tag ohne Neuigkeit`);
        assert(!h.primaryItem && h.emptyState?.headline && h.emptyState.detail, `${tag} ${id}: Leerstand ohne Erklärung`);
        // Der Leser sieht den Hinweis auf laufende Themen oder ältere Vorgänge mit ihrem Datum, nie etwas mit dem Datum des ruhigen Tages.
        const text = klartext(b.tage[tag].gelesen[id].html.briefing), datum = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(tag));
        assert(/In der Lage laufen \d+ Themen weiter|Handlungsbedarf ist (?:daraus )?derzeit nicht belegt/.test(text) || /Ihre Vorgänge .*\d{1,2}\. \S+ 2027/.test(text), `${tag} ${id}: Leerstand ist nicht sichtbar`);
        assert(!text.includes(datum), `${tag} ${id}: Vorgang mit dem Datum des ruhigen Tages`);
      }
    }
    return `${tag}: ${neuigkeit ? "Neuigkeit" : "Leerstand"}`;
  })],
  ["Ausgefallene Quelle wird gemeldet und am nächsten Tag aufgeholt", b => {
    const { tag, id, status } = S.ausfall, folgetag = W.tage[W.tage.indexOf(tag) + 1], job = t => b.tage[t].abrufauftraege.filter(j => j.quelle === id);
    assert(b.injiziert.filter(i => i.tag === tag && i.antwort === status).length >= 2, "Ausfall kam beim Abruf nicht an");
    assert.deepEqual(job(tag).map(j => j.status), ["fehlgeschlagen"]);
    assert(b.tage[tag].abgleich.fehler.some(f => f.weg === AUSFALLWEG && f.blocker === `HTTP ${status}`), "Verwaltung nennt den Ausfall nicht");
    assert(meldungen(b, tag, "auftraege-terminal-offen").length > 0, "Health Watch meldet den Ausfall nicht");
    assert.deepEqual(job(folgetag).map(j => [j.status, j.ergebnis]), [["erledigt", "rohfassungen"]], "Am Folgetag nicht erledigt");
    const verpasst = W.destatis.find(m => m.tag === tag), [d, ...mehr] = zeile(b, verpasst.url);
    assert(d && !mehr.length && d.gespeichert.startsWith(folgetag), "Verpasste Meldung nicht genau einmal nachgeholt");
    for (const m of ids) assert(klartext(b.tage[folgetag].gelesen[m].html.lage).includes(verpasst.text), `${folgetag} ${m}: nachgeholte Meldung fehlt in der Lage`);
    return `${tag} gemeldet, ${folgetag} nachgeholt`;
  }],
  ["Kurze Störungen (429 und 500) heilen am selben Tag", b => S.kurz.map(({ tag, id, url, status }) => {
    assert.equal(b.injiziert.filter(i => i.url === url && i.tag === tag && i.antwort === status).length, 1, `Störung ${status} kam nicht genau einmal an`);
    assert.deepEqual(b.tage[tag].abrufauftraege.filter(j => j.quelle === id).map(j => [j.status, j.versuche]), [["erledigt", 2]], `${id}: nicht nach genau einer Wiederholung erledigt`);
    return `${status} nach einer Wiederholung in Ordnung`;
  }).join(" · ")],
  ["Abgebrochener Worker verliert und verdoppelt nichts", b => {
    assert.equal(b.abbruch.length, 1, "Der Worker wurde nicht genau einmal beendet");
    const [{ tag, id, versuche, push }] = b.abbruch;
    assert.deepEqual([tag, push], [S.abbruch.tag, 0]);
    assert(versuche >= 2, "Auftrag wurde nicht übernommen");
    assert.deepEqual(b.tage[tag].abrufauftraege.filter(j => j.id === id).map(j => [j.quelle, j.status]), [[S.abbruch.id, "erledigt"]]);
    const d = W.dip.find(x => x.tag === tag);
    assert.equal(b.dokumente.filter(x => x.titel === d.titel).length, 1, "Drucksache des Tages nicht genau einmal vorhanden");
    return `Auftrag im ${versuche}. Versuch erledigt, Drucksache genau einmal vorhanden`;
  }],
  ["Unbrauchbare Modellantworten erreichen keinen Kunden", b => {
    assert.deepEqual(b.modellarbeit.filter(m => m.unbrauchbar).map(m => [m.tag, m.art, m.unbrauchbar]), S.modell.map(m => [m.tag, m.art, m.fehler]));
    assert.equal(b.modellarbeit.some(m => m.art === "unbekannt"), false, "Modellanfrage ohne passende Antwort");
    // Jede unbrauchbare Antwort wird am selben Tag genau einmal wiederholt. Die zweite, gültige Antwort zählt.
    for (const u of b.modellarbeit.filter(m => m.unbrauchbar)) {
      const gleiche = b.modellarbeit.filter(m => m.tag === u.tag && m.art === u.art && (u.art === "lage" || m.url === u.url)).length;
      assert.equal(gleiche, u.art === "lage" ? ids.length + 1 : 2, `${u.tag}: ${u.art} nicht genau einmal wiederholt`);
    }
    const betroffen = W.dip.find(d => d.tag === VERSTEHEN.tag);
    for (const id of ids) assert(klartext(b.tage[VERSTEHEN.tag].gelesen[id].html.lage).includes(betroffen.satz), `${id}: Drucksache trotz zweiter Antwort nicht ausgewertet`);
    return `${S.modell.length} unbrauchbare Antworten, je einmal wiederholt`;
  }],
  ["Doppelt zugestellte Läufe wirken einmal", b => {
    const { tag } = S.doppelt;
    assert.deepEqual(b.doppelt.map(d => d.gestartet).sort(), [false, true], "Genau einer von zwei gleichzeitigen Workern darf arbeiten");
    assert.equal(anzahl(b, tag, "lage"), ids.length, "Lage doppelt erzeugt");
    assert.equal(anzahl(b, tag, "lagepruefung"), ids.length, "Lage doppelt geprüft");
    for (const id of ids) assert.equal(b.briefings.filter(x => x.mandat === id && x.slot === "lage" && x.id.endsWith(tag)).length, 1);
    return `Abgewiesener Worker: ${b.doppelt.find(d => !d.gestartet).grund}`;
  }],
  ["Mitternacht und Monatswechsel bleiben sauber", b => {
    const m = W.mitteilungen.find(x => x.tag === MO);
    assert.equal(new Date(m.zeit).toISOString().slice(0, 10), SO, "Testmeldung muss in UTC am Vortag liegen");
    for (const id of ids) {
      assert(!klartext(sicht(b.tage[SO].gelesen[id])).includes(m.satz), "Meldung vom 1. des Monats schon am Vortag sichtbar");
      assert(klartext(b.tage[MO].gelesen[id].html.lage).includes(m.satz), "Meldung kurz nach Mitternacht fehlt am neuen Tag");
    }
    assert.equal(b.tage[MO].abrufauftraege.length, b.tage[SO].abrufauftraege.length, "Abrufplan ändert sich am Monatswechsel");
    return `${SO} und ${MO} mit je ${b.tage[MO].abrufauftraege.length} Abrufaufträgen`;
  }],
  ["Keine hängenden oder wachsenden Aufträge", b => proTag(tag => {
    const offen = b.tage[tag].offen.filter(j => ["wartend", "laeuft"].includes(j.status) || j.belegt);
    assert.deepEqual(offen.map(j => [j.art, j.status, j.grund, Math.round(j.stunden)]), [], `${tag}: fällige Aufträge am Tagesende`);
    return "0";
  })],
  ["Mandate bleiben getrennt", b => {
    ids.forEach((id, i) => {
      const andere = W.mandate.filter(m => m.id !== id).flatMap(m => [m.id, m.fullName]);
      proTag(tag => {
        const t = b.tage[tag].gelesen[id];
        // Eine öffentliche Überschrift aus der eigenen Themensuche darf eine andere Person nennen. Genau diese Überschrift und
        // ihr Link zählen nicht als Spur. Funde der Personensuche gehören immer nur dem eigenen Mandat.
        const themenfunde = presseHinweise(t).filter(h => h.bereich !== "person" && Object.values(W.presse).flat().some(([url, name]) => url === h.sourceUrl && name === h.ueberschrift));
        assert(presseHinweise(t).filter(h => h.bereich === "person").every(h => h.sourceUrl === W.PERSON[i].url), `${tag} ${id}: fremder Personenfund`);
        const alles = themenfunde.flatMap(h => [h.ueberschrift, h.sourceUrl]).reduce((text, x) => text.replaceAll(x, ""), JSON.stringify(t.stand) + JSON.stringify(t.start) + sicht(t));
        assert(!andere.some(x => alles.includes(x)), `${tag} ${id}: Spur des anderen Mandats in der Ausgabe`);
      });
      const auftraege = b.mandatsauftraege.filter(j => j.mandat === id);
      assert(auftraege.length, `${id}: keine eigenen Aufträge`);
      assert(!auftraege.some(j => andere.some(x => j.inhalt.includes(x))), `${id}: fremde Kennung in eigenem Auftrag`);
      const ausgaben = b.briefings.filter(x => x.mandat === id);
      assert(ausgaben.length && ausgaben.every(x => x.id.includes(id)), `${id}: Ausgabe falsch zugeordnet`);
      const person = (b.tage[MI].gelesen[id].stand.currentRadarState.presseHinweise || []).filter(h => h.bereich === "person");
      assert.deepEqual(person.map(h => h.sourceUrl || h.url), [W.PERSON[i].url], `${id}: Personenfund fehlt oder ist fremd`);
    });
    assert.deepEqual([...new Set([...b.briefings, ...b.mandatsauftraege].map(x => x.mandat))].sort(), [...ids].sort());
    return ids.join(" und ");
  }],
  ["Modellaufrufe sind je Tag gezählt", b => proTag(tag => {
    const gezaehlt = b.zaehler.find(z => z.tag === tag && z.scope === "global")?.used;
    assert.equal(gezaehlt, anzahl(b, tag), `${tag}: Zähler und Aufrufe weichen ab`);
    assert(gezaehlt > 0 && gezaehlt <= (W.echt ? 300 : 30), `${tag}: ${gezaehlt} Modellaufrufe`);
    return String(gezaehlt);
  })],
  ["Tagespaket nennt genau die erwarteten Lücken", b => proTag(tag => ids.map(id => {
    const { vollstaendig, zustand, fehler } = b.tage[tag].gelesen[id].stand.paketStatus, l = luecken(b, tag, id);
    assert.deepEqual(l.neu, [], `${tag} ${id}: neue Lücke`);
    for (const name of l.durchStoerung) assert(l.ist.includes(name), `${tag} ${id}: gestörter Bereich nicht benannt: ${name}`);
    if (vollstaendig) assert.deepEqual([zustand, fehler, l.ist], ["gespeichert", [], []], `${tag} ${id}: vollständig trotz Lücken`);
    else assert(zustand === "teilweise" && fehler.length, `${tag} ${id}: ${zustand} ohne Grund`);
    const erlaubt = ["quellenversorgung-unvollstaendig", ...(W.dip.some(d => d.tag === tag) ? [] : ["briefing-ohne-tagesanlass"])];
    assert.deepEqual(fehler.filter(f => !erlaubt.includes(f)), [], `${tag} ${id}: unerwarteter Mangel`);
    return l.ist.length;
  }).join("/"))],
  ["Health Watch meldet nur Erklärtes", b => {
    // Je Befund: an welchen Tagen er einen Grund hat. Alles andere ist ein neuer Fehler.
    const ab = tag => W.tage.slice(W.tage.indexOf(tag)), erklaert = Object.fromEntries([...DAUERLUECKE.map(name => [name, W.tage]),
      ["auftraege-terminal-offen", ab(S.ausfall.tag)], ["warteschlange-kritisch", ab(S.ausfall.tag)], ["quellenlauf-abschluss-offen", [S.ausfall.tag, FR]],
      ["briefing-ohne-tagesmeldung", [SA, SO]], [RUHE_ALARM, RUHETAGE], ["quellenlauf-veraltet", W.tage]]);
    return proTag(tag => {
      const { health } = b.tage[tag];
      assert.equal(health.filter(h => h.morgen !== "nicht-geprueft").length, 2, `${tag}: Morgenprüfung fehlt`);
      assert.equal(health.length, 50, `${tag}: Betriebsprüfung fehlt`);
      assert.deepEqual([...new Set(health.flatMap(h => h.befunde))].filter(name => !erklaert[name]?.includes(tag)), [], `${tag}: Meldung ohne bekannten Grund`);
      return String(new Set(health.flatMap(h => h.befunde)).size);
    });
  }]
];

// Bekannte Produktbefunde mit Beleg. Jeder meldet „offen“ oder „behoben“. Ein dritter Zustand macht den Lauf rot.
const BEFUNDE = [
  ["Befund: Nach unlesbarer Modellantwort bleibt der Artikel gesperrt", b => {
    const d = W.dip.find(x => x.tag === VERSTEHEN.tag), versuche = b.modellarbeit.filter(m => m.art === "verstehen" && m.tag >= VERSTEHEN.tag && m.url === b.modellarbeit.find(x => x.unbrauchbar === VERSTEHEN.fehler).url).length;
    const gemeldet = ab => W.tage.slice(W.tage.indexOf(ab)).every(tag => meldungen(b, tag, "analyse-ausgang-ungeklaert").length > 0);
    if (versuche > 1) return "behoben";
    assert(gemeldet(VERSTEHEN.tag), "Der gesperrte Artikel wird nicht durchgehend gemeldet");
    return `offen: „${d.titel}“ wird bis ${DI} nicht erneut ausgewertet`;
  }],
  ["Befund: Erledigter Quellenausfall bleibt als Störung stehen", b => {
    const spaeter = W.tage.slice(W.tage.indexOf(S.ausfall.tag) + 1), noch = spaeter.filter(tag => b.tage[tag].abgleich.fehler.some(f => f.weg === AUSFALLWEG));
    // Am Folgetag ist der Ausfall bis zum erneuten Abruf echt offen. Danach darf ihn keine Prüfung mehr melden.
    const zuletzt = meldungen(b, spaeter[0], "auftraege-terminal-offen").at(-1), geholt = Math.min(...b.tage[spaeter[0]].abrufauftraege.filter(j => j.quelle === S.ausfall.id).map(j => Date.parse(j.fertig)));
    if (!noch.length && !(Date.parse(zuletzt) > geholt) && spaeter.slice(1).every(tag => !meldungen(b, tag, "auftraege-terminal-offen").length)) return "behoben";
    assert.deepEqual(noch, spaeter, "Die alte Störung verschwindet nur an einzelnen Tagen");
    return `offen: HTTP ${S.ausfall.status} vom ${S.ausfall.tag} steht noch am ${DI}`;
  }],
  ["Befund: Unbrauchbare Lage wird am selben Morgen nicht wiederholt", b => {
    if (!ohneLage(b, LAGE.tag).length) return "behoben";
    assert.equal(anzahl(b, LAGE.tag, "lage"), ids.length, "Wiederholung ohne Ergebnis");
    return `offen: ${ohneLage(b, LAGE.tag)[0]} hat am ${LAGE.tag} keinen Lagetext`;
  }],
  ["Befund: Geplante Ruhe gilt als veralteter Quellenlauf", b => {
    // Am Ausfalltag hält die Automatik nach dem Fehler wirklich an. Dort muss die Meldung kommen.
    assert(meldungen(b, S.ausfall.tag, "quellenlauf-veraltet").length, "Der echte Stillstand am Ausfalltag fehlt");
    const tage = W.tage.filter(tag => tag !== S.ausfall.tag && meldungen(b, tag, "quellenlauf-veraltet").length);
    if (!tage.length) return "behoben";
    assert(b.ruhe["automatik-wartet"] > 0, "Die Meldung hat eine andere Ursache als wartende Tagesaufträge");
    return `offen: an ${tage.length} von ${W.tage.length} Tagen`;
  }],
  ["Befund: Ruhiger Tag mit vollständigem Paket gilt als unbrauchbares Briefing", b => {
    const tage = RUHETAGE.filter(tag => meldungen(b, tag, RUHE_ALARM).length > 0);
    for (const tag of tage) assert(ids.some(id => b.tage[tag].gelesen[id].stand.paketStatus.vollstaendig), `${tag}: Alarm ohne vollständiges Paket`);
    return tage.length ? `offen: falscher Alarm am ${tage.join(", ")}` : "behoben";
  }]
];

const PUNKTE = Object.freeze(W.echt ? require("./live-woche-echt").punkte(SIMULIERT) : [...SIMULIERT, ...BEFUNDE]);
const NAMEN = Object.freeze(PUNKTE.map(([name]) => name));

module.exports = { PUNKTE, NAMEN, luecken };
