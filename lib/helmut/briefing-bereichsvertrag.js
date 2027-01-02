"use strict";

// Gemeinsame, rein lesende Rollengrenzen. Keine Bedeutungspruefung durch
// Aehnlichkeitszahlen: Lage besitzt den Sachstand, Radar beobachtet Belege,
// Briefing braucht einen heutigen Anlass. Fachliche Paraphrasenpruefung bleibt
// ein gesondertes, exakt gebundenes Urteil (briefing-fachurteil).
const { berlinTagKey, frischeFenster } = require("./briefing-frische");
const { canonicalizeUrl, briefingArticleIdentity } = require("./dedup");
const publikationszeit = require("./quellen-auszug").publikationszeit;

function quellenGruppen(docs) {
  const groups = [];
  for (const d of Array.isArray(docs) ? docs : []) {
    const url = require("./lage-quellenbeleg").artikelUrl(d?.url || d?.canonical_url);
    if (!url) continue;
    const keys = ["url:" + canonicalizeUrl(url), briefingArticleIdentity(url), d.id && "id:" + d.id].filter(Boolean);
    const matches = groups.filter(g => keys.some(k => g.keys.has(k)));
    const group = { keys: new Set(keys), docs: [d] };
    for (const match of matches) {
      match.keys.forEach(k => group.keys.add(k)); group.docs.push(...match.docs);
      groups.splice(groups.indexOf(match), 1);
    }
    groups.push(group);
  }
  return groups;
}

function quellen(docs, now) {
  return quellenGruppen(docs).filter(g => {
    const times = g.docs.map(d => Date.parse(publikationszeit(d) || ""));
    // Auch eine undatierte/abweichend datierte Variante sperrt den Zeitbeleg.
    // Die zufaellige Reihenfolge darf keine frische Fassung erfinden.
    return times.every(t => Number.isFinite(t) && t <= new Date(now).getTime())
      && new Set(times).size === 1;
  }).map(g => [...g.docs].sort((a,b) => String(a.id).localeCompare(String(b.id)))[0])
    .sort((a, b) => Date.parse(publikationszeit(a)) - Date.parse(publikationszeit(b)));
}

// Nur der Tagesanlass nutzt den vorhandenen Artikelstand-Tagesvertrag. Radar,
// Personen- und Fristbelege behalten ihre bisherigen Zeitstempelregeln.
function neueTagesQuellen(docs, now, start, profile = null) {
  const ende = new Date(now).getTime(), einfache = new Set(), tage = [];
  if (!Number.isFinite(start) || !Number.isFinite(ende) || start > ende) return [];
  for (const gruppe of quellenGruppen(docs)) {
    let staende;
    try { staende = gruppe.docs.map(d => require("./artikelstand").leseStand(d)); }
    catch { continue; } // Ungültiger Stand erlaubt keinen Zeitstempel-Fallback.
    if (!staende.some(Boolean)) { gruppe.docs.forEach(d => einfache.add(d)); continue; }
    const erster = staende[0];
    // Ein Alias ohne denselben geprüften Stand sperrt die gesamte Artikelgruppe.
    if (!erster || !staende.every(s => s && s.name === erster.name
      && s.stand.standHash === erster.stand.standHash)) continue;
    let ganzeAbsaetze;
    try { ganzeAbsaetze = gruppe.docs.every((d, i) => Boolean(staende[i].standModul
      .standZusammenfassung(d.summary, staende[i].stand))); }
    catch { continue; }
    if (!ganzeAbsaetze || !require("./briefing-frische").berlinTagVollImFenster(
      erster.stand.publikationstag, start, ende)) continue;
    const doc = [...gruppe.docs].sort((a, b) => String(a.id).localeCompare(String(b.id)))[0];
    tage.push({ doc, tag: erster.stand.publikationstag });
  }
  const normale = quellen(docs, now).filter(d => einfache.has(d) && Date.parse(publikationszeit(d)) >= start)
    .map(doc => ({ doc, tag: berlinTagKey(new Date(publikationszeit(doc))) }));
  // DIP-Dokumente tragen nur einen Kalendertag und gelten nach ihrer Erfassung im Fenster als neu.
  const schon = new Set(normale.map(q => q.doc)), DIP = require("./dip-quellfelder");
  const dip = quellen(docs, now).filter(d => einfache.has(d) && !schon.has(d))
    .map(doc => ({ doc, ...DIP.neuErfasst(doc, start, ende, profile) })).filter(q => q.tag)
    .sort((a, b) => a.tag.localeCompare(b.tag) || String(a.doc.id).localeCompare(String(b.doc.id)));
  return dip.concat(normale, tage.sort((a, b) => a.tag.localeCompare(b.tag)
    || String(a.doc.id).localeCompare(String(b.doc.id))));
}

function fristDaten(ko, docs, now) {
  const raw = typeof ko?.deadline === "string" ? ko.deadline.trim() : "";
  // Production speichert timestamptz; Offline-/Korrektureingaben kennen auch
  // reine Kalendertage. Kein lokales Datum ohne eindeutige Zeitzone annehmen.
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(raw)) return null;
  const calendar = new Date(raw.slice(0, 10) + "T12:00:00Z");
  if (!Number.isFinite(calendar.getTime()) || calendar.toISOString().slice(0, 10) !== raw.slice(0, 10)) return null;
  const instant = raw.length === 10 ? calendar : new Date(raw);
  if (!Number.isFinite(instant.getTime())) return null;
  const day = raw.length === 10 ? raw : berlinTagKey(instant);
  return require("./briefing-fristbeleg").schlussfrist(quellen(docs, now), new Date(now), day);
}

const fristTag = (ko, docs, now) => fristDaten(ko, docs, now)?.tag ?? null;

function nenntAusschuss(wert, text, normText) {
  const name = normText(wert);
  if (!name) return false;
  const fach = name.replace(/^ausschuss (?:fuer|zur|zum|des|der) /u, "").replace(/\s*ausschuss$/u, "");
  const formen = name.includes("ausschuss") ? [name] : ["ausschuss fuer " + name];
  if (fach) formen.push(fach + "ausschuss", fach + "sausschuss");
  return formen.some(form => text.includes(` ${form} `));
}

function briefingMandatsbezug(ko, quelle, profile) {
  const P = require("./lage-profilbezug"), M = require("./matching");
  const mandat = M.profileZustaendigkeit(profile);
  let fachprofil = profile;
  const ausschussrollen = [profile.committees || profile.ausschuesse || profile.committee,
    profile.deputyCommittees || profile.stellvertretende_ausschuesse];
  if (mandat.ebene && ausschussrollen.some(rolle => Array.isArray(rolle) ? rolle.length : Boolean(rolle))) {
    const K = require("./quellenarchitektur/classification");
    const aussage = { was_ist_passiert: quelle.summary.replace(/\b(Bundestag|Landtag|Abgeordnetenhaus)(?:es|s)\b/giu, "$1") };
    const text = ` ${K.normText(aussage.was_ist_passiert).replace(/ausschusses\b/gu, "ausschuss")} `;
    const original = M.knowledgeObjectZustaendigkeit({ decision_level: K.deriveDecisionLevel(aussage).level,
      affected_geographies: K.geografienAusText(aussage) });
    const bundesweit = mandat.ebene === "bund";
    const parlament = bundesweit ? /\bbundestag\b/u : /\b(?:landtag|abgeordnetenhaus)\b/u;
    const raumPasst = parlament.test(text) && mandat.ebene === original.ebene
      && (bundesweit || (mandat.land && original.laender.length === 1)) && M.ausschussBelegZulaessig(mandat, original);
    const amtlicheNamen = raumPasst && bundesweit ? require("./quellenarchitektur/seeds/bundestag-ausschuesse").AUSSCHUSS_NAMEN : [];
    // Ausschussname und Institution müssen aus demselben Originalsatz stammen.
    const filter = rollen => (raumPasst ? (Array.isArray(rollen) ? rollen : [rollen]) : []).filter(rolle => {
      if (!rolle) return false;
      const schluessel = M.committeeMatchKey(rolle);
      return nenntAusschuss(rolle, text, K.normText) || amtlicheNamen.some(name =>
        M.committeeMatchKey(name) === schluessel && nenntAusschuss(name, text, K.normText));
    });
    fachprofil = { ...profile, committees: filter(ausschussrollen[0]), deputyCommittees: filter(ausschussrollen[1]) };
  }
  return P.mitQuellenbezug([ko], fachprofil, { [ko.vorgang_id]: [quelle] })[0]?.relevanz_erklaerung;
}

// Ein niedriger Vorauswahlwert beruht nur auf der Vorgangsüberschrift. Belegt eine
// neue Originalquelle selbst den Fachbezug, ist sie eine Information für das Mandat.
// Orts- und Stellvertretungstreffer genügen dafür nicht; keine Priorität.
const DIREKTER_BEZUG = new Set(["haupt", "aufgabe", "fachgebiet", "thema"]);
// Fachwörter wie Rente oder Pflege stehen auch in unpolitischen Meldungen. Die
// übernommene Originalstelle muss deshalb selbst Politik oder Gesetzgebung nennen.
// Mehrdeutige Wörter (Minister, Kabinett, Koalition, Fraktion) zählen nur mit Zusatz,
// Regierungsämter anderer Staaten nicht.
const POLITISCHER_ANKER = (() => {
  const partei = "(?:spd|cdu|csu|union\\w*|(?:buendnis 90\\W+)?(?:die )?gruenen?|(?:die )?linken?|fdp|afd|bsw)";
  // Adjektiv vor dem Amt („japanische“) oder Staat im Genitiv („Frankreichs“).
  const ausland = "(?<!\\b(?:franzoes|italien|span|poln|oesterreich|brit|ir|japan|chines|russ|ukrain|tuerk|amerikan|kanad|israel|griech"
    + "|daen|schwed|belg|luxemburg|ungar|tschech|slowak|slowen|kroat|serb|rumaen|bulgar|norweg|finn|portugies|ind|iran|syr|aegypt"
    + "|austral|brasilian|mexikan|estn|lett|litau|niederlaend)ische[nrms]? )(?<!\\b(?:schweizer|us) )"
    + "(?<!\\b(?:frankreich|italien|spanien|polen|oesterreich|grossbritannien|irland|japan|china|russland|israel|griechenland"
    + "|daenemark|schweden|belgien|luxemburg|ungarn|tschechien|norwegen|finnland|portugal|kanada|rumaenien|bulgarien|kroatien)s )";
  const ressort = "(?:arbeits|sozial|gesundheits|pflege|familien|finanz|wirtschafts|innen|justiz|bildungs|kultus|verkehrs|umwelt|landes)";
  return new RegExp("\\b(?:bundestag|bundesrat|bundesregierung|bundeskanzler|(?:bundes|landes)kabinett"
    + "|kabinett (?:hat|will|plant|(?:beschliess|billig|beraet|verabschiede|stimm)\\w*|beschloss)\\b|passiert\\w* das kabinett\\b"
    + "|landtag|landesregierung|abgeordnetenhaus|europaeische[nrs]? (?:kommission|parlament|union)"
    + `|bundes\\w*minister|${ausland}(?:ministerpraesident|${ressort}minister|\\w*ministeri(?:um|ums|en)\\b)`
    + `|(?:bundestags|landtags|unions|links|regierungs|koalitions)fraktion|${partei}\\W+fraktion|fraktion(?:en)? (?:(?:der|von) )?${partei}\\b`
    + "|koalitions(?:vertrag|ausschuss|partner|spitze)|regierungskoalition|(?:schwarz|rot|gross)(?:e[nr]?)?(?: (?:rote?[nr]?|gruene?[nr]?|gelbe?[nr]?))? koalition\\b(?! de[rs]\\b)"
    + `|koalition (?:aus|von) ${partei}\\b|koalition (?:einigt?e?n?|streitet|plant|beschliesst)\\b`
    + "|(?:die|der) koalition\\b(?! (?:der|des|von|fuer|gegen|in (?:israel|frankreich|italien|spanien|polen|oesterreich|den niederlanden|belgien))\\b)"
    + "|bundes\\w*gericht|mindestlohnkommission|gesetzentwurf|gesetzgebung|rechtsverordnung|(?:kleine|grosse)n? anfrage"
    + "|(?<!ungeschriebene[sn]? )(?<!murphys )(?!naturgesetz)\\w*gesetz(?:e|es|en)?\\b(?! (?:der serie|des staerkeren)))", "u");
})();
// Meldungen dieser Bundesorgane sind selbst amtliche Politik („Der gesetzliche Mindestlohn
// steigt“), auch ohne Politikwort im Auszug. Nur der exakte Host der übernommenen
// Originalstelle zählt; nachgeordnete Behörden und Medien brauchen weiter den Textanker.
const POLITISCHE_HERAUSGEBER = new Set(["bundesregierung.de", "bundeskanzler.de", "bundestag.de", "bundesrat.de",
  "auswaertiges-amt.de", "bmas.de", "bundesgesundheitsministerium.de", "bundesfinanzministerium.de", "bmi.bund.de",
  "bmvg.de", "bmz.de", "bmwsb.bund.de", "bmds.bund.de",
  // Heutige und frühere Adresse desselben Hauses.
  "bundeswirtschaftsministerium.de", "bmwk.de", "bundesumweltministerium.de", "bmuv.de", "bmbfsfj.bund.de", "bmfsfj.de",
  "bmftr.bund.de", "bmbf.de", "bmv.de", "bmdv.bund.de", "bmjv.de", "bmj.de", "bmleh.de", "bmel.de"]);
function vomPolitischenHerausgeber(url) {
  try { return POLITISCHE_HERAUSGEBER.has(new URL(url).hostname.toLowerCase().replace(/^www\./u, "")); }
  catch { return false; }
}
// Kam im Fenster eine Überweisung an einen ordentlichen Ausschuss dieses Mandats an?
// Stellvertretung genügt wie oben nicht.
function neueAusschussarbeit(docs, now, fenster, profile) {
  const start = Date.parse((fenster || frischeFenster({ jetzt: now })).start);
  return neueTagesQuellen(docs, now, start, profile).some(q => q.ueberwiesen?.ordentlich);
}
function neueInformationTrotzVorauswahl(ko, docs, profile, now, fenster) {
  const start = Date.parse((fenster || frischeFenster({ jetzt: now })).start);
  if (!neueTagesQuellen(docs, now, start, profile).length) return null;
  const info = briefingInformationsbeleg(ko, docs, profile, now, fenster);
  if (!info.neu || !info.bezug) return null;
  // Eine amtliche Überweisung an einen eigenen Ausschuss ist selbst der direkte Bezug.
  if (info.ausschussarbeit) return info;
  const arten = briefingMandatsbezug(ko, { title: info.beleg.titel, summary: info.beleg.text }, profile)?.belege || [];
  const { normText } = require("./quellenarchitektur/classification");
  return arten.some(b => DIREKTER_BEZUG.has(b.art))
    && (vomPolitischenHerausgeber(info.beleg.url)
      || POLITISCHER_ANKER.test(normText(`${info.beleg.titel} ${info.beleg.text}`))) ? info : null;
}

function briefingInformationsbeleg(ko, docs, profile, now, fenster) {
  const { artikelUrl } = require("./lage-quellenbeleg");
  const { original } = require("./briefing-sachbelege");
  const passtSachtext = (titel, text) => briefingMandatsbezug(ko, { title: titel, summary: text }, profile)?.satz;
  const start = Date.parse((fenster || frischeFenster({ jetzt: now })).start);
  for (const { doc, tag, erfasstAm, ueberwiesen } of neueTagesQuellen(docs, now, start, profile).reverse()) {
    const url = artikelUrl(doc.url || doc.canonical_url);
    if (!url || doc.publishedAtConflict) continue;
    const beleg = original(docs, ko, now, { quellUrl: url, passtSachtext });
    // Die Überweisung an den eigenen Ausschuss trägt den Mandatsbezug auch ohne Themenwort im Text.
    const bezug = beleg.text && [passtSachtext(beleg.titel, beleg.text), ueberwiesen?.satz].filter(Boolean).join(" ");
    if (bezug) return { beleg, bezug, neu: true, ...(ueberwiesen?.ordentlich ? { ausschussarbeit: true } : {}),
      ...(erfasstAm ? { ereignisTag: tag, erfasstAm } : {}),
      quelltag: require("./artikelstand").leseStand(doc)?.stand.publikationstag };
  }
  const beleg = original(docs, ko, now, { passtSachtext });
  return { beleg, bezug: beleg.text && passtSachtext(beleg.titel, beleg.text) };
}

function fristEmpfehlung(text) {
  // Ein Fristdatum belegt weder die Handlung noch, wer einreichen darf.
  if (/\b(?:Stellungnahmen?|Stellungnahmefrist)\b/iu.test(text)) {
    return "Klären Sie intern, welche Punkte aus Ihrem Fachgebiet bei der Beratung zur Stellungnahme berücksichtigt werden sollten.";
  }
  if (/(?<!\p{L})(?:Änderungsantrag|Änderungsanträge|Änderungsantragsfrist)(?!\p{L})/iu.test(text)) {
    return "Halten Sie intern fest, welche Änderungen am Entwurf aus Sicht Ihres Mandats zu prüfen sind.";
  }
  if (/\b(?:Votenfrist|Ausschussvotum)\b/iu.test(text)) {
    return "Halten Sie intern fest, welche fachlichen Fragen vor dem Ausschussvotum zu klären sind.";
  }
  if (/\bUnterlagen\b.{0,140}\b(?:einzureichen|abzugeben)\b/iu.test(text)) {
    return "Prüfen Sie intern, welche der genannten Unterlagen für die Beratung in Ihrem Fachgebiet relevant sind.";
  }
  return null;
}

function tagesAnlass(docs, now, fenster = null, ko = {}, profile = {}) {
  const parlamentsAnlass = () => ko.status !== "pending"
    && !require("./ko-sichtbarkeit").istAusgeschlossen(ko) && ko.understanding_status === "complete"
    && quellen(docs, now).filter(d => !d.publishedAtConflict)
      .flatMap(d => require("./parlamentsbelege-produkt").terminAnlaesse(d, profile, now))
      .sort((a, b) => a.termin.localeCompare(b.termin))[0];
  const frist = fristDaten(ko, docs, now);
  if (frist?.tag === berlinTagKey(now)) {
    if (frist.ms !== null && frist.ms <= new Date(now).getTime()) return parlamentsAnlass() || null;
    const Q = require("./quellen-auszug");
    const schluss = require("./briefing-fristbeleg").fristAnzeige(frist);
    const satzgrenze = { kalenderdatumAmSatzende: true };
    for (const d of quellen(docs, now).map(Q.geleseneQuelle)) {
      const auszug = Q.plain(d.summary);
      if (!d.id || !Q.hatOriginalinhalt(d, satzgrenze) || Q.satzpraefix(auszug, 12000, satzgrenze) !== auszug) continue;
      for (const text of auszug.split(/(?<=[.!?])\s+(?=[A-ZÄÖÜ])/u)) {
        const quelle = { ...d, title: "", summary: text };
        const recommendation = fristEmpfehlung(text);
        if (!recommendation) continue;
        const bezug = briefingMandatsbezug(ko, quelle, profile)
          || (personenQuellen([quelle], now, profile).length ? {
            satz: "Die Quelle nennt Sie persönlich im Zusammenhang mit der belegten Frist.",
            belege: [{ art: "persoenlich", text: "Persönliche Nennung im selben Originalsatz wie die Frist." }]
          } : null);
        const ausSatz = bezug && fristDaten(ko, [quelle], now);
        if (!ausSatz || ausSatz.tag !== frist.tag || ausSatz.ms !== frist.ms) continue;
        return { art: "heutige-frist", documentIds: [d.id], termin: frist.tag,
          text: `${bezug.satz} Die quellenbelegte Frist endet heute am ${schluss}.`,
          recommendation,
          beleg: { documentId: d.id, text, url: d.url || d.canonical_url, publishedAt: publikationszeit(d) }, profilbezug: bezug };
      }
    }
    // Der bereits bestehende reine Zeitnachweis bleibt fuer andere Leser
    // erhalten. Ohne Originalsatz und Profilbezug ist er kein Tagesauftrag.
    return parlamentsAnlass() || { art: "heutige-frist", documentIds: quellen(docs, now).map(d => d.id).filter(Boolean),
      text: `Quellenbelegte Frist am ${schluss}; ein persönlicher Handlungsauftrag ist damit noch nicht bestätigt.` };
  }
  const orientierung = require("./briefing-orientierung").belege(ko, docs, now, profile);
  if (!orientierung?.termin) {
    const termin = parlamentsAnlass();
    if (termin) return termin;
  }
  if (orientierung) return orientierung;
  const start = Date.parse((fenster || frischeFenster({ jetzt: now })).start);
  const neu = neueTagesQuellen(docs, now, start, profile);
  if (!neu.length) return null;
  const letzterTag = neu.map(q => q.tag).sort().at(-1);
  // Ein nur erfasstes DIP-Dokument ohne Überweisung an einen ordentlichen Ausschuss ist Information.
  // Es lässt allein keine Mandatszuordnung offen; sonst gäbe es an keinem Sitzungstag Ruhe.
  const nurErfasst = neu.every(q => q.erfasstAm && !q.ueberwiesen?.ordentlich);
  return { art: "neue-quelle", ...(nurErfasst ? { nurErfasst } : {}), documentIds: neu.map(q => q.doc.id).filter(Boolean),
    text: `Quellenstand: ${letzterTag}. Eine neue Veröffentlichung allein bestätigt keinen persönlichen Handlungsauftrag.` };
}

// Frische ist eine Zeitangabe, kein persoenlicher Auftrag. Die bestehenden
// Optionen (auch ohne Frist) brauchen denselben Original- und Mandatsbeleg.
function istTagesauftrag(anlass) {
  return Boolean(anlass && ["heutige-frist", "kommende-frist", "angekuendigter-schritt", "bevorstehender-schritt"].includes(anlass.art)
    && typeof anlass.recommendation === "string" && anlass.recommendation.trim()
    && typeof anlass.profilbezug?.satz === "string" && anlass.profilbezug.satz.trim()
    && anlass.profilbezug.belege?.length && anlass.beleg?.documentId
    && anlass.documentIds?.includes(anlass.beleg.documentId));
}

// Nur die bereits gespeicherte Quellenstelle des eigenen Items erneut pruefen.
// Keine fremden Quellen, kein Korpuslesen und kein Persistenz-/Hashwechsel.
function gespeicherterTagesauftrag(item, anlass, profile, now, docs) {
  if (!item || !istTagesauftrag(anlass) || !Array.isArray(item.sourceIds)
    || !item.sourceIds.includes(anlass.beleg.documentId)) return null;
  const b = anlass.beleg, url = require("./lage-quellenbeleg").artikelUrl;
  if (!url(b.url) || !url(item.sourceUrl) || canonicalizeUrl(url(b.url)) !== canonicalizeUrl(url(item.sourceUrl))
    || typeof b.text !== "string" || !b.text.trim() || !Number.isFinite(Date.parse(b.publishedAt))
    || Date.parse(b.publishedAt) > new Date(now).getTime()
    || (item.meldungAt && Date.parse(item.meldungAt) !== Date.parse(b.publishedAt))) return null;
  if (b.terminOriginal) {
    const P = require("./parlamentsbelege-produkt");
    const { isDeepStrictEqual } = require("node:util");
    const aktuell = quellen(docs, now).filter(d => !d.publishedAtConflict && d.id === b.documentId)
      .flatMap(d => P.terminAnlaesse(d, profile, now));
    return aktuell.find(a => {
      const erwartet = anlass.art === "kommende-frist" && a.art === "heutige-frist"
        ? { ...anlass, art: "heutige-frist" } : anlass;
      return isDeepStrictEqual(a, erwartet);
    }) || null;
  }
  const doc = { id: b.documentId, title: "", summary: b.text, url: b.url, published_at: b.publishedAt };
  const ko = { vorgang_id: item.id, headline: item.title || item.displayTitle || "", was_ist_passiert: b.text,
    status: "neu", understanding_status: "complete",
    ...(["heutige-frist", "kommende-frist"].includes(anlass.art) && anlass.termin ? { deadline: anlass.termin } : {}) };
  const aktuell = tagesAnlass([doc], now, null, ko, profile);
  return istTagesauftrag(aktuell) && aktuell.art === anlass.art
    && aktuell.beleg.documentId === b.documentId && aktuell.beleg.text === b.text ? aktuell : null;
}

const VERFAHRENSSTAND = [
  /\b(?:beschluss|beschlossen(?:e[nmrs]?)?|verabschiedet|gebilligt|angenommen|genehmigt|stimmte\b.{0,80}\bzu)\b/u,
  /\b(?:ablehnung|abgelehnt|verworfen)\b/u,
  /\b(?:überweisung|überwiesen|zugewiesen)\b/u,
  /\b(?:eingebracht|eingereicht|vorgelegt)\b/u,
  /\b(?:abgesetzt|abgesagt)\b/u,
  /\b(?:verlegt|verschoben)\b/u,
  /\b(?:aufgehoben|zurückgezogen)\b/u,
  /\b(?:tritt\b.{0,80}\bin kraft|in kraft getreten)\b/u,
  /\b(?:ernannt|gewählt)\b/u,
  /\b(?:zurückgetreten|rücktritt)\b/u
];
function radarWerte(satz) {
  const werte = [];
  for (const m of satz.matchAll(/\b(?:(\d{1,2})\.(\d{1,2})\.(\d{4})|(\d{4})-(\d{2})-(\d{2}))\b/gu)) {
    werte.push({ art: "datum", wert: m[4] ? m[0] : `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` });
  }
  for (const m of satz.matchAll(/\b(\d{1,2})(?:[:.](\d{2}))?\s*uhr\b/gu)) {
    werte.push({ art: "uhr", wert: `${m[1].padStart(2, "0")}:${m[2] || "00"}` });
  }
  for (const m of satz.matchAll(/\b(\d{1,3}(?:[. ]\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)\s*(prozent|%|euro|millionen|milliarden)(?!\p{L})/gu)) {
    const zahl = /^\d{1,3}(?:[. ]\d{3})+(?:,\d+)?$/u.test(m[1]) ? m[1].replace(/[. ]/gu, "") : m[1];
    werte.push({ art: m[2] === "%" ? "prozent" : m[2], wert: Number(zahl.replace(",", ".")) });
  }
  return werte;
}
function radarFakten(doc) {
  const Q = require("./quellen-auszug");
  if (!Q.hatOriginalinhalt(doc)) return [];
  const text = Q.plain(Q.geleseneQuelle(doc).summary);
  const ganz = Q.satzpraefix(text, text.length);
  return ganz.normalize("NFKC").toLocaleLowerCase("de")
    .split(/(?<=[.!?])\s+/u).flatMap(satz => {
      if (/\b(?:nicht|kein\p{L}*|womöglich|möglicherweise|könnte|würde|soll(?:e|en)?|voraussichtlich|geplant|unklar|ungeklärt|ungewiss|fraglich|offen|unbekannt|unbestätigt|angeblich)\b/u.test(satz)) return [];
      const stand = VERFAHRENSSTAND.flatMap((muster, i) => muster.test(satz) ? [i] : []);
      const werte = radarWerte(satz);
      const inhalt = (satz.match(/[\p{L}\p{N}]+/gu) || []).join(" ");
      return stand.length || werte.length ? [{ inhalt, stand, werte }] : [];
    });
}

// Verschiedene URLs, Herausgeber oder Publikationstage belegen noch keine
// Entwicklung. Der verlinkte Originalabschnitt muss eine konkret vergleichbare
// Änderung tragen. Unklare Paraphrasen bleiben bei der Lage.
function beobachtung(docs, now, item = null) {
  const list = quellen(docs, now).filter(d => !d.publishedAtConflict);
  const neu = item
    ? list.find(d => Date.parse(publikationszeit(d)) === Date.parse(item.publishedAt || item.lastUpdatedAt)
      && (canonicalizeUrl(d.url || d.canonical_url) === canonicalizeUrl(item.sourceUrl)
        || (briefingArticleIdentity(item.sourceUrl) && briefingArticleIdentity(d.url || d.canonical_url) === briefingArticleIdentity(item.sourceUrl))))
    : list.at(-1);
  if (!neu || new Date(now).getTime() - Date.parse(publikationszeit(neu)) > 7 * 864e5) return null;
  const zuvor = list.filter(d => Date.parse(publikationszeit(d)) < Date.parse(publikationszeit(neu))
    && require("./quellen-auszug").hatOriginalinhalt(d));
  if (!zuvor.length) return null;
  const bestand = zuvor.flatMap(radarFakten);
  const alteWerte = bestand.flatMap(fakt => fakt.werte);
  if (!radarFakten(neu).some(fakt => !bestand.some(alt => alt.inhalt === fakt.inhalt)
    && (fakt.stand.some(stand => !bestand.some(alt => alt.stand.includes(stand)))
      || fakt.werte.some(neu => alteWerte.some(alt => alt.art === neu.art)
        && !alteWerte.some(alt => alt.art === neu.art && alt.wert === neu.wert))))) return null;
  const tag = berlinTagKey(new Date(publikationszeit(neu)));
  return { art: "weitere-berichte", documentIds: [...zuvor, neu].map(d => d.id).filter(Boolean),
    sourceCount: zuvor.length + 1, publishedAt: publikationszeit(neu),
    text: `Die Originalquelle vom ${tag} belegt einen neuen Sachstand. Daraus folgt noch kein politischer Trend.` };
}

function zeitnahePersonenQuellen(docs, now) {
  return quellen(docs, now).filter(d => d.id
    && new Date(now).getTime() - Date.parse(publikationszeit(d)) <= 7 * 864e5);
}

function quelleNenntPerson(doc, terms) {
  const { detectPersonMention } = require("./radarState");
  return [require("./herausgeber").titelRumpf(doc), doc.summary].some(text =>
    typeof text === "string" && detectPersonMention({ display_title: text }, terms));
}

function personenQuellen(docs, now, profile) {
  const terms = require("./radarState").profileTerms(profile);
  return zeitnahePersonenQuellen(docs, now).filter(doc => quelleNenntPerson(doc, terms));
}

function namenssucheOhneTreffer(quellengruppen, now, profile) {
  const terms = require("./radarState").profileTerms(profile);
  if (!terms.hasFullName) return false;
  const { hatOriginalinhalt } = require("./quellen-auszug");
  let originalAusgewertet = false;
  for (const gruppe of quellengruppen) {
    for (const doc of zeitnahePersonenQuellen(gruppe, now)) {
      if (quelleNenntPerson(doc, terms)) return false;
      if (!originalAusgewertet && hatOriginalinhalt(doc)) originalAusgewertet = true;
    }
  }
  return originalAusgewertet;
}

// Eine Vorgangsueberschrift ist kein Artikeltitel. Nur die eindeutig an Link
// UND exakten Publikationszeitpunkt gebundene Quelle darf die Anzeige benennen.
// Unterstuetzt rohe Producerquellen und bereits oeffentliche Paketquellen;
// fehlende Dokumentkennungen werden dabei niemals erfunden.
function radarArtikelbindung(item, docs, now) {
  const artikelUrl = require("./lage-quellenbeleg").artikelUrl;
  const url = artikelUrl(item?.sourceUrl), time = Date.parse(item?.publishedAt || item?.lastUpdatedAt || ""),
    nowMs = new Date(now).getTime();
  if (!item?.vorgangId || !url || !Number.isFinite(time) || !Number.isFinite(nowMs) || time > nowMs) return null;
  if (item.publishedAt && item.lastUpdatedAt && Date.parse(item.publishedAt) !== Date.parse(item.lastUpdatedAt)) return null;
  const gleich = value => {
    const target = artikelUrl(value);
    return target && (canonicalizeUrl(target) === canonicalizeUrl(url)
      || (briefingArticleIdentity(url) && briefingArticleIdentity(url) === briefingArticleIdentity(target)));
  };
  if (item.ursprungsBeleg?.url && !gleich(item.ursprungsBeleg.url)) return null;
  const ids = [item.documentId, item.ursprungsBeleg?.documentId].filter(Boolean);
  if (new Set(ids).size > 1) return null;
  const matches = (Array.isArray(docs) ? docs : []).filter(d => gleich(d?.canonical_url || d?.url));
  if (!matches.length) return null;
  const titles = new Set();
  for (const d of matches) {
    const title = typeof d.title === "string" ? d.title.trim() : "", date = publikationszeit(d) || d.publishedAt,
      id = d.id || d.documentId;
    if (!title || Date.parse(date || "") !== time
      || (d.published_at && d.publishedAt && Date.parse(d.published_at) !== Date.parse(d.publishedAt))
      || (ids.length && id && id !== ids[0])
      || ((d.vorgangId || d.vorgang_id) && (d.vorgangId || d.vorgang_id) !== item.vorgangId)) return null;
    titles.add(title);
  }
  return titles.size === 1 ? { ...item, title: [...titles][0] } : null;
}

// Dieselbe Artikelpruefung fuer neue und gespeicherte Radarprojektionen.
// Unbelegte Parteichips verschwinden auch an einer sonst gueltigen Dynamik;
// deren fachlicher Beobachtungsgrund wird dadurch nicht entfernt.
const radarParteiLabel = value => /^(?:Betrifft (?:deine|Ihre|die) Partei|Partei:|Fraktion:)/i.test(String(value || ""));
function radarHatParteibezug(item = {}) {
  return ["party", "faction"].includes(item.relationType)
    || (Array.isArray(item.relationTypes) && item.relationTypes.some(t => ["party", "faction"].includes(t)))
    || radarParteiLabel(item.relationLabel)
    || (Array.isArray(item.zusatzSignale) && item.zusatzSignale.some(radarParteiLabel));
}
function radarParteiZuordnung(item, profile = {}, parteiSegment = false) {
  if (!item) return null;
  const parteiTyp = value => value === "party" || value === "faction";
  const label = radarParteiLabel;
  const types = Array.isArray(item.relationTypes) ? item.relationTypes : [];
  const signale = Array.isArray(item.zusatzSignale) ? item.zusatzSignale : [];
  const hatPartei = parteiSegment || radarHatParteibezug(item);
  if (!hatPartei && !signale.some(label)) return item;
  const R = require("./radarState"), terms = R.radarProfileTerms(profile),
    doc = { title: item.title, url: item.sourceUrl, source_name: item.sourceName },
    belegt = R.radarParteiArtikelbeleg(doc, terms.parties);
  if (parteiSegment && !belegt) return null;
  const out = { ...item };
  if (Object.hasOwn(item, "relationTypes")) out.relationTypes = types.filter(t => !parteiTyp(t) || belegt);
  if (!belegt) {
    if (parteiTyp(item.relationType) || label(item.relationLabel)) {
      if (parteiTyp(item.relationType)) delete out.relationType;
      delete out.relationLabel; delete out.relevanceEvidence;
    }
    if (!item.relationType && types.length && types.every(parteiTyp)) delete out.relevanceEvidence;
    if (parteiTyp(item.ursprungsBeleg?.relationType)) {
      const { relationType, publisherName, publisherId, ...bindung } = item.ursprungsBeleg;
      out.ursprungsBeleg = bindung;
    }
    if (Object.hasOwn(item, "zusatzSignale")) out.zusatzSignale = signale.filter(s => !label(s));
  } else if (parteiSegment || parteiTyp(item.relationType) || label(item.relationLabel)) {
    const ursprung = R.radarParteiQuellenursprung(doc, terms.parties);
    out.relationType = ursprung?.relationType || "party";
    out.relationLabel = ursprung ? `${ursprung.relationType === "faction" ? "Fraktion" : "Partei"}: ${ursprung.publisherName}` : R.RELATION_LABELS.party;
  }
  return out;
}

const EIGENERWAEHNUNGSBELEG = "Die Quelle nennt deinen Namen. Eine Bewertung des Tons oder der Resonanz liegt nicht vor.";

function radarAnzeige(roh, sourcesByVorgang, now, kos = [], profile = {}) {
  const out = { mentions: [], environment: { party: [], constituency: [], committees: [] }, dynamics: [], articles: [] };
  const gesehen = new Set();
  const artikelGesehen = new Set();
  const uebernehme = (i, target, persoenlich = false, parteiSegment = false, dynamik = false, verfahrenssignal = null) => {
    if (!i?.vorgangId || gesehen.has(i.vorgangId)) return;
    const docs = sourcesByVorgang[i.vorgangId] || [];
    if (persoenlich) {
      // Die KO-weite Erwaehnung ist nur ein Kandidat. Der verlinkte Artikel
      // selbst muss den vollen Profilnamen tragen; ein neuer anderer Artikel
      // desselben Clusters darf die Erwaehnung nicht uebernehmen.
      const R = require("./radarState");
      const src = R.pickPrimarySource({}, personenQuellen(docs, now, profile));
      if (!src?.documentId) return;
      // Titel, Adresse, Medium und Datum stammen aus EINEM belegten Artikel.
      // Kein KO-Titel und kein best_source_url-Fallback fuer "Ueber dich".
      i = { ...i, documentId: src.documentId, title: src.title,
        sourceUrl: src.url, sourceName: src.sourceName, publishedAt: src.publishedAt,
        sourceCategoryType: src.sourceType, sourceCategory: R.sourceCategoryLabel(src.sourceType), linkType: src.linkType,
        dipBeratungsstaende: src.dipBeratungsstaende, dipDokumentUrl: src.dipDokumentUrl,
        parlamentsBelege: src.parlamentsBelege, parlamentsDokumentUrl: src.parlamentsDokumentUrl };
    } else {
      i = radarArtikelbindung(i, docs, now);
      if (!i) return;
    }
    i = radarParteiZuordnung(i, profile, parteiSegment);
    if (!i) return;
    const belegteQuellen = quellen(docs, now);
    const frist = verfahrenssignal ? null : fristTag(kos.find(k => k.vorgang_id === i.vorgangId), docs, now);
    let signal = verfahrenssignal;
    let dynamikBeleg = Boolean(verfahrenssignal);
    if (frist && frist > berlinTagKey(now)) {
      signal = { art: "kommende-frist", documentIds: belegteQuellen.map(d => d.id).filter(Boolean),
        text: `Quellenbelegte Frist am ${frist}. Den Vorgang bis dahin im Blick behalten; die Tagespriorisierung steht im Briefing.` };
    } else if (!signal) {
      signal = beobachtung(docs, now, i);
      // Eine bereits belegte Dynamik ist selbst der Beobachtungsgrund. Sie
      // wurde aus mindestens zwei unabhaengigen Quellen gebaut; ein zweiter
      // "neuer Fakt" ist fuer "Breiter Widerhall"/"Offiziell aufgegriffen"
      // nicht Voraussetzung. Ohne diesen Zweig wurden alle belegten
      // Dynamiken in der Kundenanzeige verworfen.
      // Kein blosser Quellenzaehler: sichtbare Anzahl und Evidenztext stammen
      // ausschliesslich aus den tatsaechlich gelesenen, gueltig datierten
      // Quellen. Ein gespeicherter source_document_count (z. B. 200) darf die
      // Kundenanzeige nie als "200 Quellen" ausgeben. Fuer "Mehr Quellen"
      // braucht es weiterhin die bestehende Mindestzahl echter Quellen.
      if (!signal && dynamik && belegteQuellen.length >= 2
        && i.signalType && i.signalLabel && i.evidence) {
        if (i.signalType === "rising") {
          if (belegteQuellen.length >= require("./radarState").RISING_MIN_SOURCES) {
            signal = { art: "rising", documentIds: [i.documentId].filter(Boolean),
              text: `${belegteQuellen.length} Quellen berichten über diesen Vorgang.`,
              sourceCount: belegteQuellen.length };
            dynamikBeleg = true;
          }
        } else {
          signal = { art: i.signalType, documentIds: [i.documentId].filter(Boolean),
            text: i.evidence, sourceCount: belegteQuellen.length };
          dynamikBeleg = true;
        }
      }
    }
    // Eine frische Eigenerwaehnung hat eine eigene Beobachtungsfunktion. Die
    // schon gepruefte Relation wird benannt, ihr politischer Inhalt nicht kopiert.
    const frisch = persoenlich && quellen(docs, now).some(d =>
      (d.id === i.documentId || canonicalizeUrl(d.url || d.canonical_url) === canonicalizeUrl(i.sourceUrl))
      && new Date(now).getTime() - Date.parse(publikationszeit(d)) <= 7 * 864e5);
    if (!signal && !frisch) return;
    // Die Personenquelle kann gegenueber der Rohzuordnung gewechselt haben.
    // Deshalb Artikelidentitaet auf der tatsaechlichen Anzeige erneut pruefen.
    const artikelKeys = [i.documentId && "id:" + i.documentId,
      i.sourceUrl && "url:" + canonicalizeUrl(i.sourceUrl), briefingArticleIdentity(i.sourceUrl)].filter(Boolean);
    if (artikelKeys.some(k => artikelGesehen.has(k))) return;
    artikelKeys.forEach(k => artikelGesehen.add(k));
    gesehen.add(i.vorgangId);
    const copy = { ...i, summary: "", shortSummary: "", zusatzSignale: [],
      evidence: signal?.text || EIGENERWAEHNUNGSBELEG,
      beobachtungsBeleg: signal || { art: "eigenerwaehnung", documentIds: [i.documentId].filter(Boolean) } };
    // Die sichtbare Quellenzahl kommt aus dem Signal, nicht aus einem rohen
    // gespeicherten Zaehler. Ohne Signal bleibt der vorhandene Wert unberuehrt.
    if (signal && Number.isFinite(Number(signal.sourceCount))) copy.sourceCount = Number(signal.sourceCount);
    // Ton/Initiative aus KO-Prosa sind keine belegte Entwicklung.
    if (persoenlich) Object.assign(copy, { mentionType: "directName", mentionLabel: "Name in der Quelle", mentionTone: "unknown", confidence: "unknown" });
    if (copy.signalType && signal && !dynamikBeleg) Object.assign(copy, { signalType: signal.art === "kommende-frist" ? "deadline" : "rising",
      signalLabel: signal.art === "kommende-frist" ? "Kommende Frist" : "Belegte Aktualisierung", sourceCount: signal.sourceCount || quellen(docs, now).length });
    target.push(copy);
  };
  for (const i of roh.mentions || []) uebernehme(i, out.mentions, true);
  for (const key of Object.keys(out.environment))
    for (const i of roh.environment?.[key] || []) uebernehme(i, out.environment[key], false, key === "party");
  const kontext = require("./briefing-parlamentarischer-kontext"), reden = require("./reden-plaetze");
  const R = require("./radarState");
  const verfahren = kos.flatMap(ko => {
    const beleg = kontext.belege(ko, sourcesByVorgang[ko?.vorgang_id] || [], profile, now).at(-1);
    return beleg ? [{ ko, beleg }] : [];
  }).sort((a, b) => Date.parse(b.beleg.datum) - Date.parse(a.beleg.datum));
  const angezeigt = [];
  for (const { ko, beleg } of verfahren) {
    const doc = beleg.dokument;
    if (angezeigt.some(alt => kontext.selbeEntwicklung(alt, beleg))) continue;
    const src = R.pickPrimarySource({}, [doc]);
    if (!src?.documentId) continue;
    const signalLabel = kontext.label(beleg);
    const vorher = out.dynamics.length;
    uebernehme({
      id: `radar-parlament-${ko.vorgang_id}`, vorgangId: ko.vorgang_id,
      documentId: src.documentId, title: src.title, sourceUrl: src.url, sourceName: src.sourceName,
      sourceCategoryType: src.sourceType, sourceCategory: R.sourceCategoryLabel(src.sourceType),
      publishedAt: beleg.datum, lastUpdatedAt: beleg.datum, linkType: src.linkType,
      signalType: "officialAttention", signalLabel
    }, out.dynamics, false, false, true, {
      art: "parlamentarischer-schritt", documentIds: [src.documentId], publishedAt: beleg.datum,
      text: beleg.satz, sourceCount: 1, schritt: kontext.signalSchritt(beleg)
    });
    if (out.dynamics.length > vorher) angezeigt.push(beleg);
  }
  for (const i of roh.dynamics || []) uebernehme(i, out.dynamics, false, false, true);
  // Eine frische Veröffentlichung der eigenen Partei oder Fraktion ist für das
  // Mandat selbst die Beobachtung. Belegt werden nur Urheber und Tag, kein Trend.
  // Erst nach den Entwicklungen: ein stärker belegter Vorgang behält seinen Platz.
  const parteien = R.radarProfileTerms(profile).parties;
  for (const i of roh.environment?.party || []) {
    const ursprung = R.radarParteiQuellenursprung({ url: i?.sourceUrl }, parteien), zeit = Date.parse(i?.publishedAt);
    const alter = new Date(now).getTime() - zeit;
    if (!ursprung || !i.documentId || !(alter >= 0 && alter <= 7 * 864e5)) continue;
    uebernehme(i, out.environment.party, false, true, false, { art: "eigene-partei", documentIds: [i.documentId],
      publishedAt: i.publishedAt, sourceCount: 1,
      text: `${ursprung.publisherName} hat dies am ${berlinTagKey(new Date(zeit)).split("-").reverse().join(".")} veröffentlicht. Eine Resonanz ist nicht belegt.` });
  }
  // Reden zu Profilthemen stehen nur hier, hinter jeder anderen Beobachtung (reden-plaetze.js).
  for (const { ko, beleg } of kos.map(ko => ({ ko, beleg: reden.radarBeleg(sourcesByVorgang[ko?.vorgang_id], profile, now) }))
    .filter(x => x.beleg).sort((a, b) => b.beleg.datum.localeCompare(a.beleg.datum))) {
    const src = R.pickPrimarySource({}, [beleg.dokument]);
    if (src?.documentId) uebernehme({ id: `radar-rede-${ko.vorgang_id}`, vorgangId: ko.vorgang_id,
      documentId: src.documentId, title: src.title, sourceUrl: src.url, sourceName: src.sourceName,
      sourceCategoryType: src.sourceType, sourceCategory: R.sourceCategoryLabel(src.sourceType),
      publishedAt: src.publishedAt, lastUpdatedAt: src.publishedAt, linkType: src.linkType,
      signalType: "officialAttention", signalLabel: "Rede im Bundestag"
    }, out.dynamics, false, false, true, { art: "parlamentsrede", documentIds: [src.documentId], publishedAt: src.publishedAt,
      text: beleg.satz, sourceCount: 1 });
  }
  // Keine zweite Artikelliste: ohne Beobachtungsfunktion bleibt der Sachstand
  // ausschliesslich in Lage. Rohzuordnungen bleiben fuer Diagnose erhalten.
  return out;
}

module.exports = { neueAusschussarbeit, quellen, fristTag, fristDaten, tagesAnlass, istTagesauftrag, gespeicherterTagesauftrag,
  briefingMandatsbezug, briefingInformationsbeleg, neueInformationTrotzVorauswahl, fristEmpfehlung,
  beobachtung, personenQuellen, namenssucheOhneTreffer, radarArtikelbindung, radarHatParteibezug, radarParteiZuordnung, radarAnzeige,
  EIGENERWAEHNUNGSBELEG };
