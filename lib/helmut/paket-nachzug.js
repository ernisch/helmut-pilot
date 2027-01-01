"use strict";

// Paketnachzug im bestehenden Quellenfenster. Inhaltsschnitt, geprüfter
// Lagetext und exakter Publikations-CAS bleiben auch bei Nachlieferungen bindend.
const { isDeepStrictEqual } = require("node:util");
const F = require("./briefing-frische");
const L = require("./briefing-lauf");
const A = require("./briefing-ausgabebeleg");
const M = require("./morgenversorgung");
const B = require("./briefing-speicher");
const D = require("./tagespaket-auslieferung");
const E = require("./lage-quellenbeleg");
const T = require("./lage-teilstand");
const { hatRueckstand, vollversorgungBestaetigt } = require("./morgen-abdeckung");

const versorgung = payload => payload?.briefing?.currentHelmutState?.versorgung;
function istLueckenstand(payload) {
  const h = payload?.briefing?.currentHelmutState;
  return h?.status === "empty" && ["gap", "information"].includes(h.emptyState?.kind) && !h.errorState && !h.staleState
    && !h.primaryItem && !h.primaryVorgangId && !h.tagesAnlass && Array.isArray(h.items) && h.items.length === 0;
}

// Ein Morgen ohne bestätigten Lagetext bleibt am selben Tag ergänzbar. Karten und
// fehlender Text bleiben dabei unverändert; es entsteht keine Lageaussage.
const ohneLagetext = payload => payload?.lage === null && payload.lageAnsicht?.pendingNarrative === true
  && !payload.lageAnsicht.paragraphs?.length;

const offeneVersorgung = payload => versorgung(payload)?.version === 1 && versorgung(payload).zustand === "offen";

// Der Lückenstand wechselt tagsüber laufend. Neue Meldungen warten nicht auf
// einen gleichen Stand; ihre Fassung nennt den aktuellen offenen Stand.
function informationsFortschritt(alt, neu) {
  if (!istLueckenstand(alt) || !istLueckenstand(neu) || !B.istInformationsbriefing(neu.briefing)
    || !(isDeepStrictEqual(versorgung(alt), versorgung(neu)) || (offeneVersorgung(alt) && offeneVersorgung(neu))
      || versorgungVerbessert(versorgung(alt), versorgung(neu)))) return false;
  return neueInformationskarten(alt.briefing, neu.briefing).size > 0;
}

function neueInformationskarten(alt, neu) {
  const vorhanden = new Map((alt.items || []).map(i => [i.vorgangId, i]));
  return new Map(neu.items.filter(item => {
    if (!B.istAktuelleInformationskarte(neu, item)) return false;
    const vorher = vorhanden.get(item.vorgangId);
    return !vorher || (vorher.aktuellerInformationsbeleg !== true && (!vorher.summary
      || (vorher.summary === item.summary && vorher.title === item.title && isDeepStrictEqual(vorher.primarySource, item.primarySource))));
  }).map(item => [item.vorgangId, item]));
}

function mitInformationsstand(alt, neu) {
  const karten = neueInformationskarten(alt, neu);
  const ergaenzungen = new Map([...karten.values()].map(item => [item.vorgangId, {
    ...item, recommendedAction: "", riskNote: "", opportunityNote: "", buero: null
  }]));
  const items = (alt.items || []).map(item => {
    const ersatz = ergaenzungen.get(item.vorgangId);
    ergaenzungen.delete(item.vorgangId);
    return ersatz || item;
  }).concat([...ergaenzungen.values()]);
  const bindungen = new Map((alt.tagespaketGrundlage || []).map(b => [b.id, b]));
  for (const beleg of neu.tagespaketGrundlage || []) {
    if (!karten.has(beleg.vorgang_id)) continue;
    if (bindungen.has(beleg.id)) {
      if (bindungen.get(beleg.id).vorgang_id !== beleg.vorgang_id)
        throw Error("nachzug-informationsbindung-abweichend");
      continue;
    }
    bindungen.set(beleg.id, beleg);
  }
  return { ...alt, items, tagespaketGrundlage: [...bindungen.values()].sort((a,b) => a.id.localeCompare(b.id)),
    currentHelmutState: { ...alt.currentHelmutState, emptyState: neu.currentHelmutState.emptyState,
      informationsfensterStart: neu.currentHelmutState.informationsfensterStart,
      ...(neu.currentHelmutState.versorgung ? { versorgung: neu.currentHelmutState.versorgung } : {}),
      generatedAt: neu.currentHelmutState.generatedAt } };
}

function mitVersorgung(briefing, stand) {
  return { ...briefing, currentHelmutState: { ...briefing.currentHelmutState, versorgung: stand } };
}

// Ein erholter Versorgungsstand kann den Grund des Leerstands veraendern
// (etwa von offener Quellenabdeckung zu fachlicher Einordnung). Der neue
// Leerzustand wird deshalb uebernommen; bereits publizierte Texte und Radar
// bleiben unveraendert.
function mitErholtemVersorgungsstand(briefing, neuBriefing, stand) {
  const basis = mitVersorgung(briefing, stand);
  const leer = neuBriefing?.currentHelmutState?.emptyState;
  // Ein Informationskopf wird nur ueber mitInformationsstand samt belegter Karte
  // und Fensterbindung uebernommen, nie allein in ein altes Briefing kopiert.
  return leer && leer.kind !== "information"
    ? { ...basis, currentHelmutState: { ...basis.currentHelmutState, emptyState: leer } }
    : basis;
}

function offeneBeleglage(stand) {
  if (Array.isArray(stand?.informationsluecken) && stand.informationsluecken.length > 0) return true;
  if (Number.isSafeInteger(stand?.artikelLuecken) && stand.artikelLuecken > 0) return true;
  return [stand?.abrufabdeckung, stand?.pflichtAbrufabdeckung].some(a =>
    a && typeof a === "object"
    && Number.isSafeInteger(a.geplant) && a.geplant > 0
    && Number.isSafeInteger(a.bestaetigt) && a.bestaetigt >= 0 && a.bestaetigt <= a.geplant
    && (a.geliefert === undefined || (Number.isSafeInteger(a.geliefert)
      && a.geliefert >= a.bestaetigt && a.geliefert <= a.geplant)));
}

function versorgungVerbessert(alt, neu) {
  if (alt?.version !== 1 || neu?.version !== 1) return false;
  const altZustand = alt.zustand, neuZustand = neu.zustand;
  if (altZustand === "kein-bekannter-rueckstand") return false;
  // Erholte Versorgung zaehlt nur mit der vorhandenen Vollbestaetigungsformel.
  if (neuZustand === "kein-bekannter-rueckstand")
    return ["offen", "unbekannt"].includes(altZustand) && vollversorgungBestaetigt(neu);
  if (altZustand === "unbekannt")
    return neuZustand === "offen" && offeneBeleglage(neu);
  if (altZustand !== "offen" || neuZustand !== "offen") return false;
  if (Array.isArray(alt.informationsluecken) || Array.isArray(neu.informationsluecken)) {
    if (!Array.isArray(alt.informationsluecken) || !Array.isArray(neu.informationsluecken)) return false;
    if (!neu.informationsluecken.every(bereich => alt.informationsluecken.includes(bereich))) return false;
    // Gleiche Bereiche, aber ein vorher gesperrter Artikel ist inzwischen ausgewertet.
    return neu.informationsluecken.length < alt.informationsluecken.length
      || (neu.informationsluecken.length === alt.informationsluecken.length
        && (neu.artikelLuecken || 0) < (alt.artikelLuecken || 0));
  }
  let fortschritt = false;
  for (const feld of ["abrufabdeckung", "pflichtAbrufabdeckung"]) {
    const vorher = alt[feld], danach = neu[feld];
    if (!vorher || !danach || vorher.geplant !== danach.geplant
      || ![vorher, danach].every(q => Number.isSafeInteger(q.geplant) && q.geplant > 0
        && q.bestaetigt >= 0 && q.bestaetigt <= q.geliefert && q.geliefert <= q.geplant)) return false;
    for (const anzahl of ["geliefert", "bestaetigt"]) {
      if (!Number.isSafeInteger(vorher[anzahl]) || !Number.isSafeInteger(danach[anzahl])
        || danach[anzahl] < vorher[anzahl]) return false;
      if (danach[anzahl] > vorher[anzahl]) fortschritt = true;
    }
  }
  return fortschritt;
}

function mitRadar(briefing, neu, radar = neu.currentRadarState) {
  const vorgaenge = D.vorgangIds(radar);
  const gesamt = D.vorgangIds({ ...briefing, currentRadarState: radar });
  const alteBindung = (briefing.tagespaketGrundlage || []).filter(b => gesamt.has(b.vorgang_id));
  const belege = (neu.tagespaketGrundlage || []).filter(b => vorgaenge.has(b.vorgang_id));
  const grundlage = new Map(alteBindung.map(b => [b.id, b]));
  for (const beleg of belege) {
    if (grundlage.has(beleg.id) && grundlage.get(beleg.id).vorgang_id !== beleg.vorgang_id)
      throw Error("nachzug-radar-bindung-abweichend");
    grundlage.set(beleg.id, beleg);
  }
  return { ...briefing, currentRadarState: radar,
    tagespaketGrundlage: [...grundlage.values()].sort((a,b) => a.id.localeCompare(b.id)) };
}

function belegteLageVorhanden(lage, kontext) {
  return E.gespeicherterTextGueltig(lage, { datumsteilstand: true }) || T.gueltig(lage, kontext);
}

function lageVollstaendigVerbessert(alt, neu, kontext) {
  if (!alt || !neu || E.gespeicherterTextGueltig(alt.lage)) return false;
  if (!neu.lage || !E.gespeicherterTextGueltig(neu.lage)) return false;
  const zeit = Date.parse(neu.lage.generatedAt);
  return Number.isFinite(zeit) && F.berlinTagKey(neu.lage.generatedAt) === kontext.tag
    && zeit <= new Date(kontext.now).getTime()
    && B.lageAnsichtGebunden(neu.lage, neu.lageAnsicht, kontext);
}

const kartenId = k => k.anzeigeId || k.vorgangId || k.id;

function ergaenzteLageAnsicht(bestand, cache, lage, kontext) {
  const alt = bestand.lageAnsicht;
  const bestaetigt = B.lageAusgabe(lage, kontext);
  const quellschluessel = q => `${q.quelleId}\0${q.url}`;
  const absatzQuellen = new Map(cache.paragraphs.flatMap(p => p.sources.map(q => [quellschluessel(q), q])));
  const karten = new Map((alt?.vorgaenge || []).map(k => [kartenId(k), k]));
  for (const karte of bestaetigt.vorgaenge) {
    // Der Kundenleser zeigt geprüfte Absätze und Lizenzhinweise an den Karten.
    karten.set(kartenId(karte), { ...karte, sources: karte.sources.map(q => absatzQuellen.get(quellschluessel(q))) });
  }
  const vorgaenge = D.vorgangIds({ lage, karten: [...karten.values()] });
  const grundlage = new Map();
  for (const beleg of [...(alt?.tagespaketGrundlage || []), ...(cache.tagespaketGrundlage || [])]) {
    if (grundlage.has(beleg.id) && grundlage.get(beleg.id).vorgang_id !== beleg.vorgang_id)
      throw Error("nachzug-lage-bindung-abweichend");
    if (vorgaenge.has(beleg.vorgang_id)) grundlage.set(beleg.id, beleg);
  }
  return JSON.parse(JSON.stringify({ ...bestaetigt, vorgaenge: [...karten.values()],
    ...(alt?.parlamentsKontext ? { parlamentsKontext: alt.parlamentsKontext } : {}),
    ...(grundlage.size ? { tagespaketGrundlage: [...grundlage.values()] } : {}) }));
}

// Die Nachlieferung übernimmt ausschließlich geprüfte Lageabsätze. Ein zurückgehaltener
// Absatz bleibt gekennzeichnet, das Paket damit unvollständig.
// Die quittierte Priorität, Radar und die offenen Pflichtbereiche bleiben am selben Briefing gebunden.
function belegteLageErgaenzt(alt, neu, kontext) {
  if (!alt || !neu || versorgung(alt)?.version !== 1 || versorgung(alt).zustand !== "offen"
    || !isDeepStrictEqual(alt.briefing, neu.briefing) || belegteLageVorhanden(alt.lage, kontext)
    || !E.gespeicherterTextGueltig(neu.lage, { datumsteilstand: true }) || F.berlinTagKey(neu.lage.generatedAt) !== kontext.tag
    || Date.parse(neu.lage.generatedAt) > kontext.now.getTime()
    || !B.lageAnsichtGebunden(neu.lage, neu.lageAnsicht, kontext)) return false;
  const { fehler } = B.pruefeInhalt(neu.briefing, neu.lage, neu.lageAnsicht);
  if (!fehler.includes("quellenversorgung-unvollstaendig")
    || !fehler.every(f => ["quellenversorgung-unvollstaendig", "briefing-ohne-tagesanlass"].includes(f)
      || (f === "briefing-ohne-fachinhalt" && istLueckenstand(alt))
      || (f === "lage-teilstand" && E.zurueckhaltung(neu.lage.qualitaet).length))) return false;
  const leser = structuredClone(neu.lageAnsicht);
  D.bindeLageMandatsbezug(leser, neu.lage, kontext.profile, true, kontext.now);
  return leser.paragraphs.every(p => p.relevanz?.satz && leser.vorgaenge.some(k => kartenId(k) === p.vorgangIds[0]
    && p.sources.every(q => k.sources?.some(s => s.quelleId === q.quelleId && s.url === q.url))));
}

async function teilstandVerbessert(alt, neu, kontext, storage) {
  const a = alt?.payload, b = neu?.payload;
  if (!a || !b) return false;
  const lageVerbessert = lageVollstaendigVerbessert(a, b, kontext);
  if ((!lageVerbessert && (!isDeepStrictEqual(a.lage, b.lage) || !isDeepStrictEqual(a.lageAnsicht, b.lageAnsicht)))
    || !(ohneLagetext(b) || B.lageAnsichtGebunden(b.lage, b.lageAnsicht, kontext))) return false;
  const altVersorgung = versorgung(a), neuVersorgung = versorgung(b);
  const versorgungFortschritt = istLueckenstand(a) && istLueckenstand(b) && versorgungVerbessert(altVersorgung, neuVersorgung);
  const neuerInformationsstand = informationsFortschritt(a, b);
  const { fehler, strukturellVollstaendig } = B.pruefeInhalt(b.briefing, b.lage, b.lageAnsicht);
  if (strukturellVollstaendig || !fehler.length
    || !fehler.every(f => ["quellenversorgung-unvollstaendig", "briefing-ohne-tagesanlass", "lage-teilstand"].includes(f)
      || (ohneLagetext(b) && ["lage-text-fehlt", "lage-quellenpruefung-fehlt"].includes(f)))) return false;
  // Eine erholte Versorgung darf auch ohne Tagesanlass als ehrliche
  // Teilfassung sichtbar werden; die Vollbestaetigung bleibt streng.
  if (!fehler.includes("quellenversorgung-unvollstaendig") && !vollversorgungBestaetigt(neuVersorgung)) return false;
  const fachinhalt = neuerInformationsstand ? mitInformationsstand(a.briefing, b.briefing)
    : versorgungFortschritt ? mitErholtemVersorgungsstand(a.briefing, b.briefing, neuVersorgung) : a.briefing;
  if ((versorgungFortschritt || neuerInformationsstand || lageVerbessert)
    && isDeepStrictEqual(fachinhalt, b.briefing)) return true;
  const radar = await D.radarNachlieferung(a, b, { ...kontext, storage });
  return radar !== null && isDeepStrictEqual(mitRadar(fachinhalt, b.briefing, radar), b.briefing);
}

async function nachziehen({
  jetztMs = Date.now(), deadlineMs = 45000, quellenBis = null,
  ladeProfile, lesePaket, speicherePaket, buildBriefing, buildLage, kandidateneingang = () => ({}),
  schreibeQuittung = L.schreibeQuittung,
  storage, now = () => new Date(), deps = {}
} = {}) {
  const bilan = { ok: true, tag: F.berlinTagKey(now()), geprueft: 0, unvollstaendig: 0,
    aufgewertet: 0, teilstandVeroeffentlicht: 0, offen: 0, uebersprungen: 0, abgebrochen: null, gruende: {} };
  // Die drei Ausstiegspfade (Build-Fehler, unveraendert, CAS/Schreibfehler) waren
  // bisher nicht unterscheidbar. Genau diese Zaehler machen den Lauf belegbar.
  const zaehle = grund => { bilan.gruende[grund] = (bilan.gruende[grund] || 0) + 1; };
  const lade = ladeProfile || (() => require("./storage").listFullProfiles());
  const speicher = storage || require("./storage");
  const lesen = lesePaket || (({ userId, tag, profile }) => B.lese({ userId, day: tag, profile, storage: speicher }));
  const speichern = speicherePaket || M.speicherePaket;
  const bauen = buildBriefing || ((profile, id, opts) => require("../../server").__buildV3Briefing(profile, id, opts));
  const lageBauen = buildLage || ((profile, opts) => require("../../server").__buildLageBriefing(profile, opts));
  const istAktiv = deps.isActiveMandate || require("./tenant-context").isActiveMandate;
  const leseVersorgung = deps.leseVersorgung || require("./quellen-versorgungsstand").lese;

  let profile;
  try { profile = await lade(); }
  catch (_) { return { ...bilan, ok: false, grund: "profile-nicht-lesbar" }; }

  const tag = F.berlinTagKey(now());
  if (!tag) return { ...bilan, ok: false, grund: "tag-unbekannt" };
  bilan.tag = tag;

  for (const p of (Array.isArray(profile) ? profile : [])) {
    if (!p || !p.id || !istAktiv(p)) continue;
    if (Date.now() >= jetztMs + deadlineMs) { bilan.abgebrochen = "zeitbudget"; break; }
    bilan.geprueft += 1;
    let row;
    try { row = await lesen({ userId: p.id, tag, profile: p }); }
    catch {
      bilan.offen += 1;
      zaehle("paket-nicht-lesbar");
      continue;
    }
    if (!row || !row.payload) { bilan.uebersprungen += 1; continue; }
    // Der Quellen-Nachzug hat nur die Belege des ursprünglichen Tagesplans.
    if (row.payload.profilwechsel) { bilan.offen += 1; zaehle("profilbedarf-nicht-bestaetigt"); continue; }
    const veroeffentliche = async (zeile, ausgabeBeleg, lauf, { teilstand = false, aktuelleVersorgung } = {}) => {
      if (!zeile?.payload || !ausgabeBeleg || !F.vertragAktiv() || Date.now() >= jetztMs + deadlineMs)
        throw Error("nachzug-quittung-nicht-veroeffentlicht");
      await D.pruefeSperren(zeile.payload, speicher);
      if (Date.now() >= jetztMs + deadlineMs)
        throw Error("nachzug-quittung-nicht-veroeffentlicht");
      const zeit = now();
      const briefing = zeile.payload.briefing;
      const fensterStart = lauf?.fensterStart || briefing?.currentHelmutState?.informationsfensterStart
        || briefing?.currentHelmutState?.frische?.fenster?.start
        || F.frischeFenster({ jetzt: zeit }).start;
      const vorher = lauf?.ausgabeBeleg
        && D.quittierteFassung(zeile, lauf, { day: tag, profile: p, now: zeit });
      const erstveroeffentlichtAm = vorher && (lauf.erstveroeffentlichtAm
        || (lauf.ausloeser !== L.AUSLOESER_NACHLAUF ? lauf.erzeugtAm : undefined));
      const q = L.quittung({ tenantId: p.id, berlinTag: tag, status: teilstand ? L.STATUS_INCOMPLETE : L.STATUS_ERFOLG,
        grund: teilstand ? "morgenpaket-unvollstaendig" : null,
        ausloeser: L.AUSLOESER_NACHLAUF, erzeugtAm: zeit, fensterStart, erstveroeffentlichtAm,
        vorherErfolgAt: lauf?.vorherErfolgAt || null, signatur: L.inhaltsSignatur(briefing), ausgabeBeleg });
      const gespeichert = await schreibeQuittung(speicher, q, { erwarteteMorgenquittung: lauf ?? null, aktuelleVersorgung });
      if (gespeichert?.verifiziert !== true) throw Error("nachzug-quittung-nicht-bestaetigt");
      if (teilstand) bilan.teilstandVeroeffentlicht += 1;
      else bilan.aufgewertet += 1;
    };
    try {
      if (M.paketVollstaendig(row)) {
        // Retry bei Paket-CAS-Erfolg und verlorener oder ausgebliebener Quittung.
        const { lauf, fehler } = await L.ladeErfolg(speicher, p.id, tag, { strict: true });
        if (fehler) throw Error("nachzug-quittung-nicht-lesbar");
        const gebunden = A.quittiert(lauf || {}, row);
        if (gebunden && lauf.status === L.STATUS_ERFOLG) { bilan.uebersprungen += 1; continue; }
        const mitRedaktionsschluss = Number.isFinite(quellenBis);
        const aktuelleVersorgung = mitRedaktionsschluss ? await leseVersorgung({ mandat: p.id,
          profil: p, jetztMs: now().getTime(), quellenBis, nachlieferungen: true }) : null;
        if ((gebunden || mitRedaktionsschluss) && !vollversorgungBestaetigt(aktuelleVersorgung)) {
          if (!gebunden && hatRueckstand(aktuelleVersorgung))
            await veroeffentliche(row, A.ausPaket(row, 2), lauf, { teilstand: true, aktuelleVersorgung });
          bilan.offen += 1; zaehle("quellenversorgung-nicht-bestaetigt"); continue;
        }
        await veroeffentliche(row, A.ausPaket(row, 2), lauf, { aktuelleVersorgung });
        continue;
      }
      if (B.pruefeInhalt(row.payload.briefing, row.payload.lage, row.payload.lageAnsicht).strukturellVollstaendig) {
        bilan.uebersprungen += 1; continue;
      }
      bilan.unvollstaendig += 1;
      const { fenster } = Number.isFinite(quellenBis)
        ? await L.fensterFuerMorgen(speicher, p, tag, { jetzt: now(), redaktionsschluss: true }) : {};
      let quittung;
      const liesPublikation = async () => {
        quittung ||= await L.ladeErfolg(speicher, p.id, tag, { strict: true });
        if (quittung.fehler) throw Error("nachzug-quittung-nicht-lesbar");
        return quittung.lauf;
      };
      const lageKontext = { userId: p.id, tag, profile: p, now: now() };
      let sichtbareFassung;
      if (Number.isFinite(quellenBis) && versorgung(row.payload)?.version === 1) {
        const lauf = await liesPublikation();
        if (lauf?.ausgabeBeleg) sichtbareFassung = D.quittierteFassung(row, lauf, { day: tag, profile: p, now: lageKontext.now });
        if (await teilstandVerbessert(sichtbareFassung, row, lageKontext, speicher)) {
          await veroeffentliche(row, A.ausPaket(row, 2), lauf, { teilstand: true });
          bilan.offen += 1; zaehle("nicht-vollstaendig");
          continue;
        }
      }
      const korrigiereAltbeleg = async () => {
        // Hat der Nachzug keine neuere Fassung belegt, kann er den falsch
        // quittierten Teilstand am bestehenden Paketanker berichtigen.
        const lauf = quittung?.lauf;
        if (lauf?.status === L.STATUS_ERFOLG && A.quittiert(lauf, row))
          await veroeffentliche(row, A.ausPaket(row, 2), lauf, { teilstand: true });
      };
      const eingang = kandidateneingang(p.id);
      let lageLesung;
      const leseLage = () => lageLesung ??= lageBauen(p, {
        politicianId: p.id, cacheOnly: true, quellenBis, ...eingang
      }).catch(() => null);
      const bestand = sichtbareFassung?.payload;
      if (versorgung(bestand)?.zustand === "offen" && !belegteLageVorhanden(bestand.lage, lageKontext)) {
        let ausCache = await leseLage();
        if (ausCache?.pendingNarrative && !ausCache.paragraphs?.length) {
          // Nach einer Korrektur dürfen bestätigter Entwurf und Prüfung von heute
          // neu ausgewertet werden. Dieser Weg endet vor Budget und Modellaufruf.
          const neu = await lageBauen(p, { politicianId: p.id, quellenBis, regulaererMorgenlauf: true,
            nurBestaetigtePhasen: true, narrativFristMs: jetztMs + deadlineMs, ...eingang }).catch(() => null);
          if (neu?.paragraphs?.length) {
            // Der Text entstand nach dem Beginn dieses Laufs und ist nicht aus der Zukunft.
            lageKontext.now = now(); lageLesung = undefined; ausCache = await leseLage();
          }
        }
        if (ausCache?.fromCache === true && !ausCache.pendingNarrative && ausCache.paragraphs?.length) {
          const text = await speicher.getRenderedBriefingV3(p.id, "lage", tag, { strict: true });
          if (text?.user_id === p.id && text.slot === "lage" && text.id === `bf-${p.id}-lage-${tag}`
            && Date.parse(text.generated_at) === Date.parse(text.payload?.generatedAt)
            && E.gespeicherterTextGueltig(text.payload, { datumsteilstand: true }) && B.lageAnsichtGebunden(text.payload, ausCache, lageKontext)) {
            const lageAnsicht = ergaenzteLageAnsicht(bestand, ausCache, text.payload, lageKontext);
            const kandidat = { briefing: bestand.briefing, lage: text.payload, lageAnsicht };
            const wiederaufnahme = row !== sichtbareFassung && belegteLageErgaenzt(bestand, row.payload, lageKontext)
              && isDeepStrictEqual(row.payload.lage, text.payload) && isDeepStrictEqual(row.payload.lageAnsicht, lageAnsicht);
            if ((row === sichtbareFassung || wiederaufnahme) && belegteLageErgaenzt(bestand, kandidat, lageKontext)) {
              await D.pruefeSperren(bestand, speicher);
              if (row === sichtbareFassung) {
                kandidat.quellenStand = D.quellenStand(kandidat);
                await D.pruefeSperren(kandidat, speicher);
                if (Date.now() >= jetztMs + deadlineMs) { bilan.abgebrochen = "zeitbudget"; break; }
                const paket = await speichern({ profile: p, userId: p.id, briefing: bestand.briefing, lageAnsicht,
                  storage: speicher, tag, now: now(), erwartetesPaket: sichtbareFassung, erwarteteLage: text });
                if (!paket?.beleg?.verifiziert || !paket.ausgabeBeleg
                  || !belegteLageErgaenzt(bestand, paket.zeile?.payload, lageKontext)
                  || !isDeepStrictEqual(paket.zeile.payload.lage, text.payload)
                  || !isDeepStrictEqual(paket.zeile.payload.lageAnsicht, lageAnsicht))
                  throw Error("nachzug-fachinhalt-nicht-bestaetigt");
                await veroeffentliche(paket.zeile, paket.ausgabeBeleg, await liesPublikation(), { teilstand: true });
              } else {
                await veroeffentliche(row, A.ausPaket(row, 2), await liesPublikation(), { teilstand: true });
              }
              bilan.offen += 1; zaehle("nicht-vollstaendig");
              continue;
            }
          }
        }
      }
      let briefing = await bauen(p, p.id, { quellenBis, frischeFenster: fenster, nachlieferungen: true, ...eingang });
      if (!briefing || briefing.reason === "store-error" || briefing.reason === "v3-store-disabled") {
        await korrigiereAltbeleg();
        bilan.offen += 1; zaehle(briefing?.reason || "build-leer"); continue;
      }
      // Die cacheOnly-Lage kann ein ungebundenes Shell liefern (kein Cache-Treffer:
      // `available`/`fromCache` gesetzt, aber leere Absaetze). Ein solches Shell darf
      // NICHT weitergereicht werden: der Speicher setzt dann den vorhandenen, gueltigen
      // Lagetext auf null und blockiert zu Recht mit `BRIEFING_VOLLTEXT_ERHALT`.
      // Ist der vorhandene Lagetext unveraendert gueltig UND das Paket besitzt eine
      // daran gebundene Ansicht, wird genau diese bestehende Bindung wiederverwendet —
      // kein Alttext unter neuem Quellenkontext, da Quellenbindung und Hashes gleich bleiben.
      let lageAnsicht = await leseLage();
      const lageText = row.payload.lage;
      const neueLageVollstaendig = lageAnsicht && lageAnsicht.available === true
        && lageAnsicht.fromCache === true && !lageAnsicht.pendingNarrative && !lageAnsicht.teilstand
        && Array.isArray(lageAnsicht.paragraphs) && lageAnsicht.paragraphs.length >= 2
        && !E.zurueckhaltung(lageAnsicht.qualitaet).length;
      let gebundeneNeueLage = null;
      if (Boolean(bestand) && !E.gespeicherterTextGueltig(bestand.lage) && neueLageVollstaendig
        && typeof speicher.getRenderedBriefingV3 === "function") {
        try { gebundeneNeueLage = await speicher.getRenderedBriefingV3(p.id, "lage", tag, { strict: true }); }
        catch { gebundeneNeueLage = null; }
      }
      const neueLageBindung = gebundeneNeueLage?.user_id === p.id && gebundeneNeueLage.slot === "lage"
        && gebundeneNeueLage.id === `bf-${p.id}-lage-${tag}`
        && Date.parse(gebundeneNeueLage.generated_at) === Date.parse(gebundeneNeueLage.payload?.generatedAt)
        && E.gespeicherterTextGueltig(gebundeneNeueLage.payload)
        && B.lageAnsichtGebunden(gebundeneNeueLage.payload, lageAnsicht, lageKontext);
      const neueLage = neueLageBindung ? gebundeneNeueLage : null;
      const lageVerbesserung = Boolean(neueLage);
      const ansichtGebunden = a => a != null && B.lageAnsichtGebunden(lageText, a, lageKontext);
      if (!lageVerbesserung && !ansichtGebunden(lageAnsicht))
        lageAnsicht = ansichtGebunden(row.payload.lageAnsicht) ? row.payload.lageAnsicht : undefined;
      const neueVersorgung = versorgung({ briefing });
      const pruefLage = neueLage ? neueLage.payload : bestand?.lage;
      const pruefAnsicht = neueLage ? lageAnsicht : bestand?.lageAnsicht;
      let erwarteteLage = neueLage || undefined;
      // Solange die frische Ausgabe unvollstaendig bleibt, haelt der
      // Teilnachzug die publizierte Lage und Handlungsprioritaet fest und
      // uebernimmt den verbesserten Versorgungsstand (auch offen/unbekannt ->
      // bestaetigt). Die Vollbestaetigung selbst prueft der Erfolgszweig oben.
      if (bestand && neueVersorgung?.version === 1
        && (neueVersorgung.zustand === "offen"
          || (istLueckenstand(bestand)
            && (versorgungVerbessert(versorgung(bestand), neueVersorgung) || lageVerbesserung)
            && !B.pruefeInhalt(briefing, pruefLage, pruefAnsicht).strukturellVollstaendig))) {
        const neu = neueVersorgung;
        const lueckenstand = istLueckenstand(bestand) && istLueckenstand({ briefing });
        const fortschritt = lueckenstand && versorgungVerbessert(versorgung(bestand), neu);
        const neuerInformationsstand = informationsFortschritt(bestand, { briefing });
        const lageVerbessert = lageVerbesserung && istLueckenstand(bestand);
        const fachinhalt = neuerInformationsstand ? mitInformationsstand(bestand.briefing, briefing)
          : fortschritt ? mitErholtemVersorgungsstand(bestand.briefing, briefing, neu) : bestand.briefing;
        const radar = mitRadar(fachinhalt, briefing);
        const kandidat = { briefing: radar, lage: bestand.lage, lageAnsicht: bestand.lageAnsicht,
          erzeugtAm: lageKontext.now.toISOString() };
        kandidat.quellenStand = D.quellenStand(kandidat);
        const radarNeu = await D.radarNachlieferung(bestand, kandidat, { ...lageKontext, storage: speicher });
        if (lueckenstand && !fortschritt && !neuerInformationsstand && !lageVerbessert && !radarNeu) {
          await korrigiereAltbeleg();
          bilan.offen += 1; zaehle("unveraendert"); continue;
        }
        if (lueckenstand || lageVerbessert || radarNeu) {
          // Ein Teilnachzug hält die bereits publizierte Lage und Handlungspriorität fest.
          await D.pruefeSperren(bestand, speicher);
          if (!(ohneLagetext(bestand) || lageVerbessert || ansichtGebunden(bestand.lageAnsicht))
            || (!lageVerbessert && !isDeepStrictEqual(bestand.lage, lageText)))
            throw Error("nachzug-fachinhalt-nicht-bestaetigt");
          briefing = radarNeu ? mitRadar(fachinhalt, radar, radarNeu) : fachinhalt;
          if (!lageVerbessert) { lageAnsicht = bestand.lageAnsicht; erwarteteLage = undefined; }
        } else {
          // Ein noch nicht belegtes neues Signal darf die gültige Radaransicht
          // auch dann nicht verdrängen, wenn sich das Teilbriefing verändert hat.
          briefing = mitRadar(briefing, bestand.briefing);
        }
      }
      if (Date.now() >= jetztMs + deadlineMs) { bilan.abgebrochen = "zeitbudget"; break; }
      // Ohne eigenen Lagetext darf ein zwischenzeitlich gespeichertes Paket nicht ersetzt werden.
      if (ohneLagetext(row.payload) && !isDeepStrictEqual(await lesen({ userId: p.id, tag, profile: p }), row))
        throw Error("nachzug-paket-zwischenzeitlich-geaendert");
      const paket = await speichern({ profile: p, userId: p.id, briefing, lageAnsicht,
        storage: speicher, tag, now: now(), ...(erwarteteLage ? { erwarteteLage } : {}) });
      if (paket?.beleg?.vollstaendig === true) {
        await veroeffentliche(paket.zeile, paket.ausgabeBeleg, await liesPublikation());
      } else {
        if (paket?.ausgabeBeleg && await teilstandVerbessert(sichtbareFassung, paket.zeile, lageKontext, speicher)) {
          await veroeffentliche(paket.zeile, paket.ausgabeBeleg, await liesPublikation(), { teilstand: true });
        } else {
          await korrigiereAltbeleg();
        }
        bilan.offen += 1;
        zaehle(paket?.beleg?.unveraendert === true ? "unveraendert" : "nicht-vollstaendig");
      }
    } catch (error) {
      // CAS verweigert (z. B. Rueckstand, Volltextschutz) oder Schreibfehler: ehrlich
      // als offen zaehlen, nichts behaupten. Der Grundcode bleibt nachvollziehbar.
      bilan.offen += 1;
      zaehle(error?.code === "BRIEFING_VOLLTEXT_ERHALT" ? "volltextschutz"
        : String(error?.code || error?.message || "speicher-fehler").slice(0, 80));
    }
  }
  return bilan;
}

module.exports = { nachziehen };
