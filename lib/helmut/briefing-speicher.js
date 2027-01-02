"use strict";

// Persistierter Ausgabevertrag, getrennt von der reinen Morgenlaufquittung.
// Kein eigener Generator: gespeichert wird der regulaere V3-App-Vertrag.
const { isDeepStrictEqual } = require("node:util");
const { berlinTagKey } = require("./briefing-frische");
const crypto = require("node:crypto");
const SLOT = "mandatsbriefing";
const VERSION = 1;
const MAX_VORGAENGER = 32;
function stabil(value) {
  if (Array.isArray(value)) return value.map(stabil);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(k => [k, stabil(value[k])]));
  return value;
}
const hash = value => crypto.createHash("sha256").update(JSON.stringify(stabil(value))).digest("hex");
const PROFIL_HASH_VERSION = 2;
function inhaltHash(payload) {
  return hash({ briefing: payload.briefing, lage: payload.lage,
    ...(Object.hasOwn(payload, "profilwechsel") ? { profilwechsel: payload.profilwechsel } : {}),
    ...(Object.hasOwn(payload, "lageAnsicht") ? { lageAnsicht: payload.lageAnsicht } : {}),
    ...(Object.hasOwn(payload, "quellenStand") ? { quellenStand: payload.quellenStand } : {}) });
}
// Bauzeitstempel tragen keinen Fachinhalt. Ein reiner Wiederaufbau darf deshalb
// KEINE neue Paketversion anhaengen: sonst haengt jeder 15-Minuten-Stand eine Stufe
// an die Vorgaengerkette (belegt 05.12.2026: 16:00-21:45, identischer Inhalt,
// 21 Stufen bis 18,4 MB). Sie stecken nicht nur am Briefing selbst, sondern auch in
// den abgeleiteten Zustaenden. Per SQL belegt (benachbarte Kettenstufen): nach
// Entfernen dieser generatedAt-Felder sind die echten Inhalte vollstaendig gleich.
// Nur der ausgelieferte Inhalt entscheidet, nicht die Uhr.
const BAUZEIT_FELDER = ["currentHelmutState", "currentRadarState", "decisionMetrics", "helmutAssessment"];
function ohneBauzeitstand(payload) {
  const briefing = payload?.briefing;
  if (!briefing || typeof briefing !== "object") return { briefing: briefing ?? null, lage: payload?.lage ?? null };
  const { generatedAt: _briefingZeit, ...briefingRest } = briefing;
  for (const feld of BAUZEIT_FELDER) {
    const wert = briefingRest[feld];
    if (wert && typeof wert === "object") {
      const { generatedAt: _zeit, ...rest } = wert;
      briefingRest[feld] = rest;
    }
  }
  return { briefing: briefingRest,
    lage: payload?.lage ?? null,
    ...(Object.hasOwn(payload || {}, "lageAnsicht") ? { lageAnsicht: payload.lageAnsicht } : {}) };
}
function vergleichsHash(payload) { return hash(ohneBauzeitstand(payload)); }
function profilHash(profile, version = PROFIL_HASH_VERSION) {
  if (version !== 1 && version !== PROFIL_HASH_VERSION) throw new Error("briefing-nachweis-abweichend");
  const kontext = { ...require("./lage-textqualitaet").profilKontext(profile) };
  // Version 1 ist der exakt bisherige Kontext, kein geratenes Ersatzprofil.
  // Ausschliesslich beim ausdruecklichen historischen Lesen alter Belege nutzen.
  if (version === 1) delete kontext.stellvertretende_ausschuesse;
  return hash(kontext);
}
function profilBindungsstand(row) {
  const p = row?.payload || {};
  const version = Object.hasOwn(p, "profilHashVersion") ? p.profilHashVersion : 1;
  if (version !== 1 && version !== PROFIL_HASH_VERSION) throw new Error("briefing-nachweis-abweichend");
  return { version, stellvertretungenImProfilhash: version === PROFIL_HASH_VERSION };
}

function lageAusgabe(payload, kontext = {}) {
  if (!payload) return null;
  const teilstand = Object.hasOwn(payload, "provenienz");
  if (teilstand && !require("./lage-teilstand").gueltig(payload, kontext)) return null;
  const textGueltig = teilstand || require("./lage-quellenbeleg").gespeicherterTextGueltig(payload, { datumsteilstand: true });
  const sources = Object.fromEntries((payload.quellen || []).map(v => [v.vorgang_id,
    v.quellenbelege.map(q => ({ quelleId: q.quelle_id, name: q.quelle, title: q.titel, url: q.url, publishedAt: q.veroeffentlichtAm,
      ...(q.dokumentangaben?.redeLautDIP?.mitgliedId ? { redeLautDIP: { redner: q.dokumentangaben.redeLautDIP.redner,
        mitgliedId: q.dokumentangaben.redeLautDIP.mitgliedId } } : {}) }))]));
  const ausgabe = require("./lage").finalize(textGueltig ? payload : { ...payload, paragraphs: [], qualitaet: null, wordCount: 0 },
    [], sources, { fromCache: true, pendingNarrative: !textGueltig });
  // Die App zeigt Vorgangskarten und deren Detailtexte, nicht das separate
  // paragraphs-Feld. Nur gueltige gespeicherte Quellenabsaetze uebertragen;
  // keine aktuellen KO-Texte, neue Einordnung oder unbelegten Quellen beimischen.
  if (textGueltig) {
    const gruppen = new Map();
    for (const absatz of ausgabe.paragraphs) {
      const id = absatz.vorgangIds[0];
      if (!gruppen.has(id)) gruppen.set(id, { vorgangId: id, displayTitle: absatz.sources[0].title,
        displaySummary: "", sources: [] });
      const karte = gruppen.get(id);
      karte.displaySummary += (karte.displaySummary ? "\n\n" : "") + absatz.text;
      for (const quelle of absatz.sources) {
        if (!karte.sources.some(q => q.quelleId === quelle.quelleId)) karte.sources.push(quelle);
      }
    }
    ausgabe.vorgaenge = [...gruppen.values()];
    ausgabe.vorgaenge = require("./briefing-ereignisteilmitglieder")
      .gespeicherteLageKarten(ausgabe.vorgaenge, payload);
  }
  return ausgabe;
}

function lageAnsichtGebunden(lage, ansicht, kontext = {}) {
  const teil = lage && Object.hasOwn(lage, "provenienz");
  const textGueltig = teil ? require("./lage-teilstand").gueltig(lage, kontext)
    : require("./lage-quellenbeleg").gespeicherterTextGueltig(lage, { datumsteilstand: true });
  if (!lage || !ansicht || ansicht.available !== true || ansicht.fromCache !== true
    || ansicht.pendingNarrative || !textGueltig
    || (teil && !isDeepStrictEqual(ansicht.teilstand, require("./lage-teilstand").publicInfo(lage)))
    || !isDeepStrictEqual(ansicht.quellenBindung, { koSetHash: lage.koSetHash, quellenHash: lage.quellenHash })) return false;
  const absaetze = value => (value || []).map(p => ({ text: p.text, vorgangIds: p.vorgangIds,
    quellen: (p.sources || []).map(q => ({ id: q.quelleId, url: q.url })) }));
  return isDeepStrictEqual(absaetze(ansicht.paragraphs), absaetze(lageAusgabe(lage, kontext).paragraphs));
}

function angezeigteBriefingbereiche(briefing) {
  // Wie renderRadarInner: vorhandene Anzeige verdrängt die Rohzuordnungen.
  return { ...briefing, currentRadarState: briefing?.currentRadarState?.anzeige || briefing?.currentRadarState };
}

function istBelegteRuhelage(stand) {
  const versorgung = stand?.versorgung;
  return stand?.status === "empty" && stand.emptyState?.kind === "quiet"
    && versorgung?.version === 1 && versorgung.zustand === "kein-bekannter-rueckstand"
    && !require("./morgen-abdeckung").hatRueckstand(versorgung) && !stand.errorState && !stand.staleState
    && !stand.tagesAnlass && !stand.primaryItem && !stand.primaryVorgangId && stand.items?.length === 0;
}

function istInformationsbriefing(briefing) {
  const stand = briefing?.currentHelmutState;
  if (stand?.status !== "empty" || stand.emptyState?.kind !== "information" || stand.errorState
    || stand.staleState || stand.tagesAnlass || stand.primaryItem || stand.primaryVorgangId
    || !Array.isArray(stand.items) || stand.items.length) return false;
  const karten = (briefing.items || []).filter(item => item.aktuellerInformationsbeleg === true);
  return karten.length > 0 && karten.every(item => istAktuelleInformationskarte(briefing, item));
}

function istAktuelleInformationskarte(briefing, item) {
  if (item.aktuellerInformationsbeleg !== true
    || item.recommendedAction || item.recommendation
    || typeof item.summary !== "string" || !item.summary.trim()
    || typeof item.whyItMatters !== "string" || !item.whyItMatters.trim()
    || !require("./lage-quellenbeleg").artikelUrl(item.primarySource?.url) || item.primarySource?.publishedAtConflict)
    return false;
  const stand = briefing.currentHelmutState;
  const erzeugt = Date.parse(stand.generatedAt);
  const start = Date.parse(stand.informationsfensterStart);
  const schnitt = Date.parse(briefing.redaktionsschluss || stand.generatedAt);
  const F = require("./briefing-frische");
  const fenster = F.frischeFenster({ jetzt: stand.generatedAt, letzterErfolgAt: stand.informationsfensterStart });
  if (!Number.isFinite(start) || start !== Date.parse(fenster.start) || !(start <= schnitt && schnitt <= erzeugt)) return false;
  if (item.informationsErfasstAm) return require("./dip-quellfelder")
    .erfassungImFenster(item.informationsEreignisTag, item.informationsErfasstAm, start, schnitt);
  const publiziert = Date.parse(item.primarySource?.publishedAt);
  return item.informationsQuelltag ? F.berlinTagVollImFenster(item.informationsQuelltag, start, schnitt)
    : publiziert >= start && publiziert <= schnitt;
}

function pruefeInhalt(briefing, lage, lageAnsicht) {
  const fehler = [];
  if (!briefing || typeof briefing.available !== "boolean" || !Array.isArray(briefing.items))
    fehler.push("briefing-vertrag-fehlt");
  const stand = briefing?.currentHelmutState;
  const ruhigerTag = istBelegteRuhelage(stand);
  if (!ruhigerTag && (!briefing?.available || !briefing?.items?.length)) fehler.push("briefing-ohne-fachinhalt");
  if (!stand || !briefing?.currentRadarState) fehler.push("app-ansichten-unvollstaendig");
  // Positive Fachinhalte bleiben sichtbar. Ein neu erzeugter technischer
  // Teilstand muss aber ueber den bestehenden Partial-CAS ergaenzbar bleiben.
  const informationsbriefing = istInformationsbriefing(briefing);
  if (require("./morgen-abdeckung").hatRueckstand(stand?.versorgung) || (informationsbriefing
    && !require("./morgen-abdeckung").vollversorgungBestaetigt(stand.versorgung)))
    fehler.push("quellenversorgung-unvollstaendig");
  if (stand && !ruhigerTag && !informationsbriefing) {
    const anlass = stand.tagesAnlass;
    if (!anlass?.art || !Array.isArray(anlass.documentIds) || !anlass.documentIds.length)
      fehler.push("briefing-ohne-tagesanlass");
    else if (!["fresh", "stale"].includes(stand.status) || stand.errorState
      || !stand.primaryItem?.id || stand.primaryVorgangId !== stand.primaryItem.id)
      fehler.push("briefing-ohne-sichtbaren-vorgang");
  }
  if (!lage?.paragraphs?.length) fehler.push("lage-text-fehlt");
  if (require("./lage-quellenbeleg").zurueckhaltung(lage?.qualitaet).length || (lage && Object.hasOwn(lage, "provenienz"))) fehler.push("lage-teilstand");
  if (!lage?.qualitaet || lage.qualitaet.version !== require("./lage-textqualitaet").VERSION)
    fehler.push("lage-quellenpruefung-fehlt");
  if (lageAnsicht !== undefined && (!lageAnsicht || !Array.isArray(lageAnsicht.vorgaenge)))
    fehler.push("lage-ansicht-fehlt");
  const visible = [];
  function walk(value, path = "briefing") {
    if (!value || typeof value !== "object") return;
    for (const [key, v] of Object.entries(value)) {
      if (key === "ereignisUrspruenge") continue; // Hashgebundene Originale, kein zweiter sichtbarer Fliesstext.
      if (typeof v === "string" && /^(text|summary|displaySummary|assessment|action|recommendation|recommendedAction|recommended_action|whyRelevant|whyItMatters|personal_relevance_explanation|riskNote|opportunityNote|consequence_if_ignored|possible_upside|title)$/.test(key)) {
        visible.push({ path: path + "." + key, text: v, key,
          vorgangId: value.vorgangId || (/^vg-/.test(value.id || "") ? value.id : null),
          documentId: value.documentId || null, sourceIds: value.sourceIds || [] });
        if (/\bvorgang_ids\b|\b(?:vg|rd)-[\p{L}0-9][\p{L}0-9-]+|\bq-[a-f0-9]{20}\b/iu.test(v)) fehler.push("sichtbare-technische-kennung");
      } else if (typeof v === "object") walk(v, path + "." + key);
    }
  }
  walk(angezeigteBriefingbereiche(briefing));
  // Die vertraglichen Aliase (items/homeSections etc.) sind dieselben Daten.
  // Nur wortgleiche lange Texte zwischen den drei sichtbaren Rollen markieren.
  const lageTexte = new Set((lage?.paragraphs || []).map(p => String(p.text || "").trim().toLocaleLowerCase("de")));
  const helmutTexte = new Set(visible.filter(v => /currentHelmutState/.test(v.path))
    .map(v => v.text.trim().toLocaleLowerCase("de")));
  // Derselbe Artikel darf in beiden Rollen mit seinem Originaltitel benannt
  // werden. Nur belegte Aliase aus identischem Vorgang UND Quelldokument sind
  // ausgenommen; gleiche Fliesstexte und fremde Quellen bleiben Fehler.
  const titelAlias = v => v.key === "title" && v.vorgangId && v.documentId
    && visible.some(h => /currentHelmutState/.test(h.path) && h.key === "title"
      && h.vorgangId === v.vorgangId && Array.isArray(h.sourceIds) && h.sourceIds.includes(v.documentId)
      && h.text.trim().toLocaleLowerCase("de") === v.text.trim().toLocaleLowerCase("de"));
  const wiederholungen = visible.filter(v => /current(?:Helmut|Radar)State/.test(v.path)
    && v.text.length > 80 && (lageTexte.has(v.text.trim().toLocaleLowerCase("de"))
      || (/currentRadarState/.test(v.path) && helmutTexte.has(v.text.trim().toLocaleLowerCase("de"))
        && !titelAlias(v)))).map(v => v.path);
  if (wiederholungen.length) fehler.push("wiederholung-zwischen-ansichten");
  return { version: VERSION, strukturellVollstaendig: fehler.length === 0,
    fehler: [...new Set(fehler)], wiederholungen,
    quellenUndProfilbezugBriefing: "vertiefte-pruefung-offen",
    vollstaendigeFaktenpruefung: false, bestanden: false };
}

function pruefeZeile(row, { userId, day, profile, historisch = false, id = `bf-${userId}-${SLOT}-${day}` }) {
  const p = row.payload;
  const bindung = profilBindungsstand(row);
  // Nur die explizite historische Anzeige verwendet den damaligen Vertrag.
  // Materialisierung und neue Fachabnahme bleiben am aktuellen Kontext gebunden.
  const hashVersion = historisch === true ? bindung.version : PROFIL_HASH_VERSION;
  if (row.user_id !== userId || row.id !== id || row.slot !== SLOT
    || !p || p.version !== VERSION || p.mandat !== userId || p.tag !== day
    || p.inhaltHash !== inhaltHash(p)
    || (Object.hasOwn(p, "profilwechsel") && !/^[a-f0-9]{64}$/.test(p.profilwechsel || ""))
    || (profile && p.profilHash !== profilHash(profile, hashVersion))) throw new Error("briefing-nachweis-abweichend");
  if (p.quellenStand && !isDeepStrictEqual(p.quellenStand,
    require("./tagespaket-auslieferung").quellenStand(p, p.quellenStand.sicherheitsHash)))
    throw new Error("briefing-quellenstand-abweichend");
  return row;
}

async function lese({ userId, day, profile, historisch = false, ohneKette = false, storage = require("./storage"), zeile }) {
  storage.assertTenant(userId, "briefingNachweisLesen");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || "")) throw new Error("briefing-tag-ungueltig");
  let row = zeile === undefined
    ? await storage.getRenderedBriefingV3(userId, SLOT, day, { strict: true, ...(ohneKette ? { ohneKette: true } : {}) })
    : zeile;
  if (!row) return null;
  const altesProfil = historisch !== true && profile && profilBindungsstand(row).version === 1
    && row.payload?.profilHash !== profilHash(profile);
  // Die getrennte Nachfolgerauswahl braucht die volle Zeile samt Kette.
  if (row.ohneKette && altesProfil) row = await storage.getRenderedBriefingV3(userId, SLOT, day, { strict: true });
  if (!row) return null;
  if (altesProfil) {
    // Nur ein gueltiger historischer Vorgaenger erlaubt eine getrennte Auswahl.
    pruefeZeile(row, { userId, day, profile, historisch: true });
    const neu = await storage.getRenderedBriefingV3(userId, SLOT, day,
      { strict: true, profilHash: profilHash(profile) });
    if (!neu) throw new Error("briefing-nachweis-abweichend");
    return require("./briefing-profilkontext").pruefeNachfolger(neu, row, { userId, day, profile });
  }
  return pruefeZeile(row, { userId, day, profile, historisch });
}

async function materialisiere({ profile, userId, build, briefing, aussagenEingabeHash = null,
  storage = require("./storage"), now = new Date(), profilkontextUebergang = null, lageAnsicht, nurAnlegen = false,
  profilnachlauf = null, erwartetesPaket, erwarteteLage }) {
  storage.assertTenant(userId, "briefingMaterialisieren");
  if (briefing?.prosaVorschau === true || briefing?.prosaEinordnung) throw new Error("briefing-vorschau-nicht-speicherbar");
  if (!profile || profile.id !== userId) throw new Error("briefing-profil-abweichend");
  if (profilkontextUebergang !== null) return require("./briefing-profilkontext").materialisiere({
    profile, userId, build, briefing, aussagenEingabeHash, storage, now, fachbasis: profilkontextUebergang });
  const day = berlinTagKey(now);
  let altprofil = null, vorhandenerNachfolger = null;
  if (profilnachlauf !== null) {
    const alt = await storage.getRenderedBriefingV3(userId, SLOT, day, { strict: true });
    const { paketStand } = require("./quellen-profilnachlauf");
    if (!alt || profilnachlauf.tag !== day || profilnachlauf.zu !== profilHash(profile)
      || profilnachlauf.zu === alt.payload?.profilHash || paketStand(alt.payload) !== profilnachlauf.von
      || aussagenEingabeHash !== null || lageAnsicht === undefined)
      throw Error("briefing-profilnachlauf-abweichend");
    altprofil = pruefeZeile(alt, { userId, day, historisch: true });
    // Ein bereits eigens geprüfter und gebundener v1→v2-Nachfolger hat Vorrang.
    if (profilBindungsstand(altprofil).version === 1 && altprofil.payload.profilHash === profilHash(profile, 1)) {
      const zeile = await storage.getRenderedBriefingV3(userId, SLOT, day, { strict: true, profilHash: profilnachlauf.zu });
      if (zeile) vorhandenerNachfolger = require("./briefing-profilkontext").pruefeNachfolger(zeile, altprofil,
        { userId, day, profile });
    }
  }
  const vorhanden = altprofil ? null : await lese({ userId, day, profile, storage });
  if (erwartetesPaket !== undefined && (!erwartetesPaket || !isDeepStrictEqual(vorhanden, erwartetesPaket)))
    throw new Error("briefing-paket-zwischenzeitlich-geaendert");
  if (aussagenEingabeHash !== null && (!/^[a-f0-9]{64}$/.test(aussagenEingabeHash)
    || (vorhanden?.payload.pruefung.strukturellVollstaendig
      && vorhanden.payload.lage?.briefingEingabeHash !== aussagenEingabeHash)))
    throw new Error("briefing-lagebindung-abweichend");
  const ergebnis = (row, bereitsVorhanden) => ({ ok: true, gespeichert: true, bereitsVorhanden, id: row.id,
    erzeugtAm: row.payload.erzeugtAm, inhaltHash: row.payload.inhaltHash,
    vollstaendig: row.payload.pruefung.strukturellVollstaendig, qualitaetBestanden: row.payload.pruefung.bestanden });
  const bestehendesErgebnis = () => ergebnis(vorhanden, true);
  if (vorhandenerNachfolger) return ergebnis(vorhandenerNachfolger, true);
  if (vorhanden && nurAnlegen) return bestehendesErgebnis();
  if ((altprofil || vorhanden?.payload.profilwechsel) && !isDeepStrictEqual(briefing?.currentHelmutState?.versorgung,
    require("./quellen-profilnachlauf").VERSORGUNG)) throw Error("briefing-profilnachlauf-versorgung-unbestaetigt");
  const versorgung = briefing?.currentHelmutState?.versorgung;
  const rueckstand = versorgung?.version === 1 && ["offen", "unbekannt"].includes(versorgung.zustand);
  const versorgungGeaendert = rueckstand
    && !isDeepStrictEqual(versorgung, vorhanden?.payload.briefing?.currentHelmutState?.versorgung);
  if (vorhanden?.payload.pruefung.strukturellVollstaendig) {
    // Kein breiteres Schreibrecht fuer historische Komplettpakete. Ein altes
    // Quiet ist bei neu bekanntem Rueckstand aber keine aktuelle Bestaetigung.
    if (rueckstand && (!vorhanden.payload.briefing?.items?.length
      || vorhanden.payload.briefing?.currentHelmutState?.emptyState?.kind === "quiet"))
      throw new Error("briefing-versorgung-stand-unbestaetigt");
    return bestehendesErgebnis();
  }
  let text = await storage.getRenderedBriefingV3(userId, "lage", day, { strict: true });
  if (erwarteteLage !== undefined && !isDeepStrictEqual(text, erwarteteLage))
    throw new Error("briefing-lage-zwischenzeitlich-geaendert");
  let lage = text?.payload || null;
  const lageKontext = { userId, tag: day, profile, now };
  if (lageAnsicht?.teilstand) {
    const E = require("./lage-quellenbeleg"), T = require("./lage-teilstand");
    if (E.gespeicherterTextGueltig(lage) && isDeepStrictEqual(lageAnsicht.quellenBindung,
      { koSetHash: lage.koSetHash, quellenHash: lage.quellenHash })) {
      // Zwischen cacheOnly und Paketbau bestaetigter Volltext hat Vorrang.
      lageAnsicht = { ...lageAnsicht, ...lageAusgabe(lage) };
      delete lageAnsicht.teilstand;
    } else {
      text = await storage.getLageTeilstand(userId, day, lageAnsicht.teilstand.eingabeHash);
      T.pruefeZeile(text, lageKontext); lage = text.payload;
    }
  }
  if (aussagenEingabeHash !== null && (text?.user_id !== userId || text?.slot !== "lage"
    || text.id !== `bf-${userId}-lage-${day}` || lage?.briefingEingabeHash !== aussagenEingabeHash))
    throw new Error("briefing-lagebindung-abweichend");
  // Ein roher Tagescache ist kein aktueller Kontextbeleg. Der cacheOnly-Leser
  // hat Profil, KO-/Quellenstand und Qualitaet bereits geprueft; nur exakt der
  // dabei akzeptierte Text darf in das neue Paket gelangen. Karten bleiben da.
  if (lageAnsicht !== undefined && !lageAnsichtGebunden(lage, lageAnsicht, lageKontext)) lage = null;
  // Ein bestaetigter Volltext darf bei Timeout, fehlender Lesung oder engerem
  // Teilstand nicht aus der sichtbaren Ausgabe ins Archiv rutschen. Nur die
  // tatsaechlich neu bestaetigte Volltext-/Ansichtsbindung erlaubt den Ersatz;
  // der Alttext wird nicht unter einem neuen Quellenkontext wiederverwendet.
  const E = require("./lage-quellenbeleg");
  if (vorhanden && !Object.hasOwn(vorhanden.payload.lage || {}, "provenienz")
    && !vorhanden.payload.lage?.qualitaet?.teilstand
    && E.gespeicherterTextGueltig(vorhanden.payload.lage)
    && (Object.hasOwn(lage || {}, "provenienz") || !E.gespeicherterTextGueltig(lage)
      || lage?.qualitaet?.teilstand || lageAnsicht?.teilstand || lageAnsicht?.qualitaet?.teilstand
      || !lageAnsichtGebunden(lage, lageAnsicht, lageKontext)))
    throw Object.assign(new Error("briefing-volltextverlust-gesperrt"), { code: "BRIEFING_VOLLTEXT_ERHALT" });
  if (vorhanden && !versorgungGeaendert && isDeepStrictEqual(lage, vorhanden.payload.lage)
    && vorhanden.payload.briefing.available === true
    && vorhanden.payload.pruefung.fehler.every(f => ["lage-text-fehlt", "lage-quellenpruefung-fehlt"].includes(f)))
    return bestehendesErgebnis();
  let b = briefing || await build(profile, userId);
  // Eine interne Entwicklungsvorschau darf keinen Tagesnachweis ersetzen.
  if (b?.prosaVorschau === true || b?.prosaEinordnung) throw new Error("briefing-vorschau-nicht-speicherbar");
  if (!b || ["store-error", "v3-store-disabled"].includes(b.reason)) throw new Error("briefing-speicherquelle-gestoert");
  if (vorhanden && rueckstand && aussagenEingabeHash === null) {
    const D = require("./tagespaket-auslieferung"), P = require("./publication-eligibility");
    let schutzGleich = false;
    try {
      P.assertRecorded(vorhanden.payload.briefing?.publicationEligibilityPolicy);
      schutzGleich = vorhanden.payload.quellenStand
        ? vorhanden.payload.quellenStand.sicherheitsHash === D.sicherheitsHash()
        : P.sourceSafetyStandard({ hash: null });
    } catch { /* Neuer Quellenschutz erlaubt keinen ungeprueften Altinhalt. */ }
    if (schutzGleich) {
      const E = require("./lage-quellenbeleg");
      const gueltig = p => E.gespeicherterTextGueltig(p) || require("./lage-teilstand").gueltig(p, lageKontext);
      if (lageAnsicht === undefined && !gueltig(lage) && gueltig(vorhanden.payload.lage))
        lage = vorhanden.payload.lage;
      if ((!lageAnsicht || !lageAnsicht.vorgaenge?.length) && vorhanden.payload.lageAnsicht?.vorgaenge?.length)
        lageAnsicht = vorhanden.payload.lageAnsicht;
      if (!b.available && vorhanden.payload.briefing.available)
        b = { ...vorhanden.payload.briefing,
          currentHelmutState: { ...vorhanden.payload.briefing.currentHelmutState, versorgung } };
    }
  }
  if (require("./quellen-arbeitsfenster-aktiv").aktiv()) {
    // Bindet den tatsächlichen amtlichen Kontext der Paket-Lage in den
    // Briefinghash, den die bestehende Morgenquittung bestätigt.
    const amtlicheQuellenbelege = require("./parlamentsbelege-produkt")
      .quellenAusgabebelege(lageAnsicht?.parlamentsKontext, profile, new Date(now).getTime());
    const { amtlicheQuellenbelege: alteBelege, ...briefingOhneBeleg } = b;
    if (amtlicheQuellenbelege.length) b = { ...briefingOhneBeleg, amtlicheQuellenbelege };
    else if (alteBelege) b = briefingOhneBeleg;
  }
  if (erwartetesPaket !== undefined && !isDeepStrictEqual(b, erwartetesPaket.payload.briefing))
    throw new Error("briefing-fachinhalt-zwischenzeitlich-geaendert");
  const generatedAt = new Date(now).toISOString();
  // Hash und Rücklesen beziehen sich auf dieselbe JSON-Fassung wie PostgREST.
  // Optionale undefined-Felder der Anzeigen haben keine Darstellung in JSONB.
  const payload = JSON.parse(JSON.stringify({
    version: VERSION, mandat: userId, tag: day, profilHash: profilHash(profile),
    profilHashVersion: PROFIL_HASH_VERSION,
    ...(altprofil ? { profilwechsel: hash(profilnachlauf) }
      : vorhanden?.payload.profilwechsel ? { profilwechsel: vorhanden.payload.profilwechsel } : {}),
    briefing: b, lage, ...(lageAnsicht === undefined ? {} : { lageAnsicht }),
    pruefung: pruefeInhalt(b, lage, lageAnsicht), erzeugtAm: generatedAt
  }));
  payload.quellenStand = require("./tagespaket-auslieferung").quellenStand(payload);
  payload.inhaltHash = inhaltHash(payload);
  if (vorhanden && (payload.inhaltHash === vorhanden.payload.inhaltHash
    || vergleichsHash(payload) === vergleichsHash(vorhanden.payload))) return bestehendesErgebnis();
  if (vorhanden || altprofil) payload.vorherigerStand = vorhanden || altprofil;
  const entry = { id: `bf-${userId}-${SLOT}-${day}`, user_id: userId, slot: SLOT, generated_at: generatedAt, payload };
  const saved = altprofil ? await storage.ersetzeBriefingNachProfilwechsel(altprofil, entry, profilnachlauf)
    : vorhanden ? await storage.ergaenzeUnvollstaendigesBriefing(vorhanden, entry)
    : await storage.insertRenderedBriefingV3(entry);
  if (saved.saved !== true && saved.reason !== "existing-result") throw new Error("briefing-speicherung-fehlgeschlagen");
  const readback = await lese({ userId, day, profile, storage });
  if (!readback || (saved.saved === true && !isDeepStrictEqual(readback.payload, payload))
    || (saved.saved !== true && !nurAnlegen && readback.payload.inhaltHash !== payload.inhaltHash))
    throw new Error("briefing-speicherung-nicht-bestaetigt");
  return ergebnis(readback, saved.saved !== true);
}

module.exports = { SLOT, VERSION, MAX_VORGAENGER, hash, inhaltHash, profilHash, profilBindungsstand, angezeigteBriefingbereiche,
  istBelegteRuhelage, istInformationsbriefing, istAktuelleInformationskarte, pruefeInhalt, pruefeZeile, lageAusgabe, lageAnsichtGebunden, lese, materialisiere };
