"use strict";

// Amtliche Originalverweise sichtbarer Vorgänge und eigens gebundene Fakten.
const { parliamentTypeOf } = require("./config");
const { leseStand } = require("./artikelstand");
const { isActiveMandate } = require("./tenant-context");
const { istAusgeschlossen } = require("./profil-zulassung");
const PARDOK = require("./landes-pardok-fakten");
const KALENDER = require("./berlin-sitzungskalender");
const HAUPTAUSSCHUSS = require("./berlin-hauptausschuss-verlauf");
const { berlinTagVerschieben } = require("./briefing-frische");
const { committeeMatchKey } = require("./matching");
const { ROHFELD, terminkennung, leseSitzungsstand } = require("./brandenburg-landtag-sitzungsstand");
const FRISTEN = require("./brandenburg-landtag-vorgangsfrist");
const BESCHLUSS = require("./brandenburg-landtag-beschlussstand");
const HAVEL = require("./brandenburg-havel-amtsblatt");
const PARDOK_SERIE = require("./berlin-pardok-serienstand");
const WP8 = require("./brandenburg-wp8-serienstand");
const { hatHavelMandatsbezug } = require("./quellenarchitektur/regionaler-profilbezug");

const MAX_BELEGE = 5;
const liste = value => Array.isArray(value) ? value : [];
const LAND = { be: "berlin", berlin: "berlin", bb: "brandenburg", brandenburg: "brandenburg" };
const REGIERUNGSART = "landesregierung";
const PARDOK_ARTEN = { drucksache: "Drucksache", anfragedokument: "Drucksache",
  plenarprotokoll: "Plenarprotokoll", ausschussprotokoll: "Ausschussprotokoll" };

function profilLand(profile) {
  if (!isActiveMandate(profile) || istAusgeschlossen(profile) || parliamentTypeOf(profile) !== "Landtag") return null;
  const angaben = [profile?.state, profile?.bundesland]
    .filter(value => typeof value === "string" && value.trim())
    .map(value => LAND[value.trim().toLowerCase()]);
  const [land] = angaben;
  return land && angaben.every(value => value === land) ? land : null;
}

function originaleAdresse(value, land) {
  if (typeof value !== "string" || value.length > 700) return null;
  const verzeichnis = land === "brandenburg" ? BESCHLUSS.beschlussVerzeichnisUrl(value) : null;
  if (verzeichnis) return { url: verzeichnis.href, art: "beschlussverzeichnis", identitaet: BESCHLUSS.seitenIdentitaet(value) };
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash) return null;
  const host = url.hostname.replace(/^www\./, "");
  const pfad = url.pathname.replace(/\/$/, "");
  let art, wahlperiode;
  if (land === "berlin") {
    if (host === "berlin.de" && /\/pressemitteilung\.\d+\.php$/i.test(pfad)) art = REGIERUNGSART;
    if (host === "parlament-berlin.de" && /^\/Meldungen\/[a-z\d][a-z\d._~-]*$/i.test(pfad)) art = "pressemitteilung";
    if (host === "pardok.parlament-berlin.de") {
      const match = /^\/starweb\/adis\/citat\/VT\/(\d{2})\/(DruckSachen|SchrAnfr|PlenarPr|AusschussPr)\/(?:[a-z\d-]+\/)?[a-z\d_-]+\.pdf$/i.exec(pfad);
      if (match) {
        wahlperiode = String(Number(match[1]));
        art = { drucksachen: "drucksache", schranfr: "anfragedokument", plenarpr: "plenarprotokoll",
          ausschusspr: "ausschussprotokoll" }[match[2].toLowerCase()];
      }
    }
  } else if (land === "brandenburg") {
    if (host === "landtag.brandenburg.de" && /^\/de\/meldungen\/[^/]+\/\d{1,10}$/i.test(pfad)) art = "pressemitteilung";
    if (host === "landtag.brandenburg.de" && /^\/de\/termine\/[^/]+\/\d{1,10}$/i.test(pfad)) art = "terminverweis";
    if (host === "parlamentsdokumentation.brandenburg.de") {
      const match = /^\/starweb\/LBB\/ELVIS\/parladoku\/w(\d{1,2})\/(drs|plpr|apr)\/(?:ab_\d+\/)?[a-z\d_-]+\.pdf$/i.exec(pfad);
      if (match) {
        wahlperiode = String(Number(match[1]));
        art = { drs: "drucksache", plpr: "plenarprotokoll", apr: "ausschussprotokoll" }[match[2].toLowerCase()];
      }
    }
  }
  return art ? { art, url: url.href, identitaet: host + pfad, wahlperiode } : null;
}

function sichtbareOriginale(briefing, land) {
  const proVorgang = new Map();
  if (!land) return proVorgang;
  for (const karte of liste(briefing?.lageBriefing?.vorgaenge).slice(0, 100)) {
    const id = karte?.vorgangId || karte?.id;
    if (typeof id !== "string" || !id || proVorgang.has(id)) continue;
    const quellen = liste(karte.sources).slice(0, 40).map(quelle => ({
      id: quelle?.documentId || quelle?.quelleId || null,
      adresse: originaleAdresse(quelle?.url || quelle?.sourceUrl, land)
    })).filter(quelle => quelle.adresse);
    if (quellen.length) proVorgang.set(id, quellen);
    if (proVorgang.size >= 50) break;
  }
  return proVorgang;
}

function bestaetigteHerkunft(doc, land, adresse) {
  const id = doc.source_id;
  if (land === "berlin") {
    if (adresse.art === REGIERUNGSART) return id === "be-landesregierung" && doc.source_type === "government";
    if (doc.source_type !== "parliament") return false;
    if (adresse.art === "pressemitteilung") return id === "be-landtag-presse";
    if (adresse.art === "anfragedokument" && id === "be-landtag-anfragen") return true;
    return (id === "be-landtag-pardok-wp20" && /\/VT\/20\//i.test(adresse.url))
      || (id === "be-plenum" && /\/VT\/19\//i.test(adresse.url));
  }
  if (land !== "brandenburg" || doc.source_type !== "parliament") return false;
  if (adresse.art === "beschlussverzeichnis") return id === BESCHLUSS.SOURCE_ID;
  if (adresse.art === "pressemitteilung") return id === "bb-landesparlament" || id === "bb-landtag-presse";
  if (adresse.art === "terminverweis") return id === "bb-landtag-plenum" || id === "bb-landtag-ausschuesse";
  return id === "bb-plenum" && /\/parladoku\/w8\//i.test(adresse.url);
}

function datumAusArtikelstand(doc, land, adresse) {
  const artikelstand = leseStand(doc);
  if (!artikelstand) return null;
  if (artikelstand.name !== land || originaleAdresse(artikelstand.stand.url, land)?.identitaet !== adresse.identitaet)
    throw new Error("landesbeleg-inkonsistent");
  return artikelstand.stand.publikationstag;
}

function pardokFakten(doc, land, adresse, heute) {
  const roh = PARDOK.lese(doc);
  if (!roh || roh.land !== land || roh.wahlperiode !== adresse.wahlperiode
      || roh.dokumentart !== PARDOK_ARTEN[adresse.art]) return {};
  const dokumentdatum = roh.dokumentdatum;
  if (!dokumentdatum || dokumentdatum > heute) return {};
  const fakten = { dokumentdatum };
  if (roh.vorgangsnummer && roh.vorgangstyp) {
    fakten.vorgang = { nummer: roh.vorgangsnummer, typ: roh.vorgangstyp };
    if (adresse.art === "plenarprotokoll" && roh.dokumenttyp === "Behandlung im Plenum")
      fakten.beratungsstand = "im-plenum-behandelt";
    if (adresse.art === "ausschussprotokoll" && roh.dokumenttyp === "Behandlung im Ausschuss")
      fakten.beratungsstand = "im-ausschuss-behandelt";
  }
  return fakten;
}

function sitzungsstand(doc, land, adresse, jetzt) {
  if (land !== "brandenburg" || !doc || adresse.art !== "pressemitteilung"
      || !bestaetigteHerkunft(doc, land, adresse)) return null;
  const roh = Object.hasOwn(doc, "landes_termine") ? doc.landes_termine : doc.raw?.[ROHFELD];
  const stand = leseSitzungsstand(roh, { id: doc.id, url: adresse.url });
  return stand && Date.parse(stand.publikationszeitpunktUtc) <= jetzt ? stand : null;
}

function hatFriststand(doc) {
  return doc?.landes_fristen != null || doc?.raw?.[FRISTEN.ROHFELD] != null;
}

function friststand(doc, adresse, jetzt) {
  if (!bestaetigteHerkunft(doc, "brandenburg", adresse) || doc.source_id !== FRISTEN.SOURCE_ID) return null;
  const stand = FRISTEN.leseVorgangsfristen(doc);
  return stand && originaleAdresse(stand.originalUrl, "brandenburg")?.identitaet === adresse.identitaet
    && Date.parse(stand.abgerufenAm) <= jetzt ? stand : null;
}

function passendeVorgangsfristen(stand, quellen, gespeicherteQuellen, heute) {
  return stand.fristen.filter(frist => istGebundeneDrucksache(frist.drucksacheUrl, quellen, gespeicherteQuellen, heute));
}

function istGebundeneDrucksache(url, quellen, gespeicherteQuellen, heute) {
  const drucksache = originaleAdresse(url, "brandenburg");
  return drucksache?.art === "drucksache" && quellen.some(sichtbar => sichtbar.adresse.identitaet === drucksache.identitaet
    && gespeicherteQuellen.some(doc => quellenbeleg(doc, "brandenburg", sichtbar, heute)));
}

function beschlussstand(doc, adresse, jetzt) {
  if (!bestaetigteHerkunft(doc, "brandenburg", adresse)) return null;
  const stand = BESCHLUSS.leseBeschlussstand(doc);
  return stand && BESCHLUSS.seitenIdentitaet(stand.originalUrl) === adresse.identitaet
    && Date.parse(stand.abgerufenAm) <= jetzt ? stand : null;
}

function passendeBeschluesse(doc, stand, quellen, gespeicherteQuellen, heute) {
  const verkuendungen = new Map((BESCHLUSS.leseVerkuendungsstand(doc)?.verkuendungen || [])
    .map(v => [v.laufendeNummer, v]));
  return stand.beschluesse.flatMap(b => {
    if (b.tag > heute) return [];
    const drucksachen = b.drucksachen.filter(d => istGebundeneDrucksache(d.url, quellen, gespeicherteQuellen, heute));
    const verkuendung = verkuendungen.get(b.laufendeNummer);
    const verkuendungsUrl = BESCHLUSS.verkuendungsOriginalUrl(verkuendung);
    return drucksachen.length ? [{ art: b.art, tag: b.tag, drucksachen, originalUrl: stand.originalUrl,
      ...(verkuendung && verkuendung.verkuendungsdatum <= heute ? {
        verkuendung: verkuendungsUrl ? { ...verkuendung, originalUrl: verkuendungsUrl } : verkuendung
      } : {}) }] : [];
  });
}

function quellenbeleg(doc, land, sichtbar, heute) {
  if (!doc?.id || (sichtbar.id && sichtbar.id !== doc.id)) return null;
  const adresse = originaleAdresse(doc.url || doc.canonical_url, land);
  if (!adresse || adresse.identitaet !== sichtbar.adresse.identitaet || !bestaetigteHerkunft(doc, land, adresse)) return null;
  if (doc.url && doc.canonical_url && originaleAdresse(doc.canonical_url, land)?.identitaet !== adresse.identitaet) return null;
  try {
    const publikationstag = datumAusArtikelstand(doc, land, adresse);
    return { art: adresse.art, originalUrl: adresse.url, publikationstag: publikationstag && publikationstag <= heute ? publikationstag : null,
      ...pardokFakten(doc, land, adresse, heute) };
  } catch { return null; }
}

function aktuellesOriginal(treffer, land, adresse, jetzt) {
  if (treffer.length === 1) return treffer[0];
  const fristquelle = land === "brandenburg" && adresse.art === "terminverweis" && treffer.some(hatFriststand);
  const staende = (fristquelle ? treffer.filter(hatFriststand) : treffer).map(doc => ({
    doc, zeit: adresse.art === "beschlussverzeichnis" ? beschlussstand(doc, adresse, jetzt)?.abgerufenAm
      : fristquelle ? friststand(doc, adresse, jetzt)?.abgerufenAm : sitzungsstand(doc, land, adresse, jetzt)?.publikationszeitpunktUtc
  }));
  if (!staende.length || staende.some(stand => !stand.zeit)) return null;
  staende.sort((a, b) => b.zeit.localeCompare(a.zeit));
  return staende.length === 1 || staende[0].zeit > staende[1].zeit ? staende[0].doc : null;
}

function berlinKalender(doc, jetzt) {
  const stand = KALENDER.berlinStand(doc);
  return stand && Date.parse(stand.abgerufenAm) <= jetzt ? stand : null;
}

function gremienAusProfil(profile) {
  const zugeordnet = feld => Array.isArray(feld) ? feld : [feld];
  return new Set([profile.committee, ...zugeordnet(profile.committees), ...zugeordnet(profile.ausschuesse),
    ...zugeordnet(profile.deputyCommittees), ...zugeordnet(profile.stellvertretende_ausschuesse)]
    .filter(Boolean).map(committeeMatchKey).filter(Boolean));
}

function hatBerlinerHauptausschuss(profile) {
  const wahlperiode = profile?.wahlperiode ?? profile?.profil_extras?.wahlperiode;
  return profilLand(profile) === "berlin" && /^0*20$/.test(String(wahlperiode ?? ""))
    && gremienAusProfil(profile).has(committeeMatchKey("Hauptausschuss"));
}

function passendeBerlinerTermine(stand, profile, heute, andereStaende = []) {
  const gremien = gremienAusProfil(profile);
  const vorwerte = new Map(stand.termine.map(t => [t.id, t]));
  const konflikte = new Set();
  for (const alt of andereStaende) {
    for (const termin of alt.termine) {
      const jetzt = vorwerte.get(termin.id);
      if (!jetzt) continue;
      if (termin.geaendertAm > jetzt.geaendertAm || (termin.geaendertAm === jetzt.geaendertAm
        && ["stand", "tag", "uhrzeit", "ausschuss"].some(feld => termin[feld] !== jetzt[feld]))) konflikte.add(termin.id);
    }
  }
  return stand.termine.filter(t => !konflikte.has(t.id) && t.stand === "angekuendigt" && t.tag >= heute
    && !KALENDER.istBelegtAbgesagt(stand, t, heute)
    && (stand.terminart === "plenum" || gremien.has(committeeMatchKey(t.ausschuss))))
    .sort((a, b) => a.tag.localeCompare(b.tag) || a.uhrzeit.localeCompare(b.uhrzeit))
    .slice(0, MAX_BELEGE).map(({ tag, uhrzeit, ausschuss }) => ({
      tag, uhrzeit, gremium: ausschuss, typ: "sitzungsbeginn", stand: "angekuendigt",
      originalUrl: stand.fundstelleUrl, fundstelleUrl: stand.fundstelleUrl
    }));
}

function berlinerKalenderBelege(rows, profile, heute, jetzt) {
  if (!Array.isArray(rows) || rows.length > 10) return [];
  return KALENDER.QUELLEN.flatMap(quelle => {
    const staende = rows.filter(doc => doc?.source_id === quelle.sourceId)
      .map(doc => berlinKalender(doc, jetzt));
    if (!staende.length || staende.some(stand => !stand)) return [];
    staende.sort((a, b) => b.abgerufenAm.localeCompare(a.abgerufenAm));
    const [stand, ...vorherige] = staende;
    if (vorherige.some(s => s.abgerufenAm === stand.abgerufenAm && s.belegHash !== stand.belegHash)) return [];
    const termine = passendeBerlinerTermine(stand, profile, heute, vorherige);
    return termine.length ? [{ art: "terminverweis", originalUrl: quelle.url, publikationstag: null, termine }] : [];
  });
}

function berlinerHauptausschussBeleg(rows, kalenderRows, profile, heute, jetzt) {
  if (!hatBerlinerHauptausschuss(profile) || !Array.isArray(rows) || !rows.length || rows.length > 2
      || !Array.isArray(kalenderRows) || kalenderRows.length > 10) return null;
  const [stand, vorher] = rows.map(HAUPTAUSSCHUSS.leseStand);
  if (!stand || !stand.geplant || Date.parse(stand.abgerufenAm) > jetzt
      || jetzt - Date.parse(stand.abgerufenAm) > 48 * 3600000
      || stand.tag < berlinTagVerschieben(heute, -HAUPTAUSSCHUSS.MAX_ALTER_TAGE)
      || (rows.length === 2 && (!vorher || vorher.abgerufenAm >= stand.abgerufenAm))) return null;
  // Der Ticker enthält keine Wahlperiode. Nur ein aktueller, eindeutiger
  // Ausschusskalendertermin (dessen Parser auf WP20 prüft) bindet die Sitzung.
  const quelle = KALENDER.QUELLEN.find(q => q.art === "ausschuss");
  const kalender = kalenderRows.filter(row => row?.source_id === quelle.sourceId).map(row => berlinKalender(row, jetzt));
  if (!kalender.length || kalender.some(s => !s)) return null;
  kalender.sort((a, b) => b.abgerufenAm.localeCompare(a.abgerufenAm));
  const [neu, ...alt] = kalender;
  if (jetzt - Date.parse(neu.abgerufenAm) > 48 * 3600000
      || alt.some(s => s.abgerufenAm === neu.abgerufenAm && s.belegHash !== neu.belegHash)) return null;
  const kandidaten = neu.termine.filter(t => t.tag === stand.tag && t.uhrzeit === stand.geplant
    && t.stand === "angekuendigt" && t.ausschuss === stand.gremium);
  if (kandidaten.length !== 1) return null;
  const [termin] = kandidaten;
  if (alt.some(s => s.termine.some(t => t.id === termin.id && t.geaendertAm >= termin.geaendertAm
    && (t.stand !== termin.stand || t.tag !== termin.tag || t.uhrzeit !== termin.uhrzeit || t.ausschuss !== termin.ausschuss)))) return null;
  const { tag, geplant, begonnen, beendet, gremium, sitzungsnummer, originalUrl } = stand;
  return { art: "sitzungsverlauf", originalUrl, kalenderUrl: neu.fundstelleUrl, tag, geplant,
    begonnen, beendet, gremium, sitzungsnummer };
}

function ergaenzeSitzungen(eintraege) {
  const aktuell = new Map();
  for (const { beleg, sitzungen } of eintraege) {
    if (!sitzungen) continue;
    for (const termin of sitzungen.termine) {
      const id = terminkennung(termin.originalUrl);
      const vorher = aktuell.get(id);
      const zeit = sitzungen.publikationszeitpunktUtc;
      if (!vorher || zeit > vorher.zeit) aktuell.set(id, { zeit, termin, beleg, sitzungen });
      else if (zeit === vorher.zeit && sitzungen.belegHash !== vorher.sitzungen.belegHash)
        aktuell.set(id, { ...vorher, konflikt: true });
    }
  }
  for (const { termin, beleg, sitzungen, konflikt } of aktuell.values()) {
    if (!beleg || konflikt || termin.stand !== "angekuendigt") continue;
    (beleg.termine ||= []).push({ ...termin, fundstelleUrl: sitzungen.fundstelleUrl });
  }
}

function begrenzeBeratungsstaende(eintraege, land) {
  const gruppen = new Map();
  for (const { beleg } of eintraege) {
    if (!beleg.beratungsstand) continue;
    const wahlperiode = originaleAdresse(beleg.originalUrl, land)?.wahlperiode;
    const key = `${wahlperiode}|${beleg.vorgang.nummer}`;
    if (!gruppen.has(key)) gruppen.set(key, []);
    gruppen.get(key).push(beleg);
  }
  for (const gruppe of gruppen.values()) {
    gruppe.sort((a, b) => b.dokumentdatum.localeCompare(a.dokumentdatum));
    const [neuester] = gruppe;
    const gleichstand = gruppe.filter(beleg => beleg.dokumentdatum === neuester.dokumentdatum);
    const eindeutig = gleichstand.every(beleg => beleg.beratungsstand === neuester.beratungsstand);
    for (const beleg of gruppe) {
      if (!eindeutig || beleg !== neuester) delete beleg.beratungsstand;
    }
  }
}

function havelBeleg(zeilen, profile, heute, jetzt) {
  if (!hatHavelMandatsbezug(profile) || !Array.isArray(zeilen) || zeilen.length > 2) return null;
  const staende = zeilen.map(HAVEL.leseAmtsblattstand);
  if (staende.some(s => !s || s.veroeffentlichtAm > heute || Date.parse(s.abgerufenAm) > jetzt)) return null;
  staende.sort((a, b) => b.abgerufenAm.localeCompare(a.abgerufenAm));
  const [stand, vorher] = staende;
  if (!stand || !stand.beschluesse.length || (vorher && stand.abgerufenAm === vorher.abgerufenAm
      && stand.belegHash !== vorher.belegHash)) return null;
  return {
    art: "kommunales-amtsblatt", originalUrl: stand.originalUrl, publikationstag: stand.veroeffentlichtAm,
    ausgabenummer: stand.ausgabenummer, ausgabejahr: stand.ausgabejahr,
    kommunaleBeschluesse: stand.beschluesse.slice(0, 12).map(({ sitzungstag, nummer }) => ({ sitzungstag, nummer }))
  };
}

function pardokSerienbelege(zeilen, profile, jetzt) {
  const wahlperiode = profile?.wahlperiode ?? profile?.profil_extras?.wahlperiode;
  if ((wahlperiode != null && String(wahlperiode) !== "20") || !Array.isArray(zeilen) || zeilen.length > 8) return [];
  const staende = PARDOK_SERIE.QUELLEN.flatMap(q => {
    const kandidat = zeilen.filter(z => z?.source_id === q.id).map(PARDOK_SERIE.lesePardokStand);
    if (!kandidat.length || kandidat.length > 2 || kandidat.some(s => !s || Date.parse(s.abgerufenAm) > jetzt)) return [];
    kandidat.sort((a, b) => b.abgerufenAm.localeCompare(a.abgerufenAm));
    const [stand, vorher] = kandidat;
    if (jetzt - Date.parse(stand.abgerufenAm) > 48 * 3600000 || (vorher
      && stand.abgerufenAm === vorher.abgerufenAm && stand.belegHash !== vorher.belegHash)) return [];
    return [stand];
  });
  const drucksachen = staende.find(s => s.endpunkt === "drucksache");
  if (!drucksachen) return [];
  const beratung = new Map();
  for (const stand of staende.filter(s => ["plenarprotokoll", "ausschussprotokolle"].includes(s.endpunkt))) {
    for (const d of stand.dokumente.filter(d => d.vorgangsnummer && d.beratungsstand)) {
      const bisher = beratung.get(d.vorgangsnummer);
      if (!bisher || d.datum > bisher.datum) beratung.set(d.vorgangsnummer, { datum: d.datum, stand: d.beratungsstand });
      else if (d.datum === bisher.datum && d.beratungsstand !== bisher.stand) bisher.stand = null;
    }
  }
  const sorte = drucksachen.dokumente.filter(d => d.dokumentbeleg === "api_verlinkt")
    .sort((a, b) => b.datum.localeCompare(a.datum) || a.id.localeCompare(b.id));
  const mehrfach = new Set(sorte.filter((d, index) => sorte.findIndex(s => s.originalUrl === d.originalUrl) !== index)
    .map(d => d.originalUrl));
  return sorte.filter(d => !mehrfach.has(d.originalUrl)).slice(0, 2).flatMap(d => {
    const adresse = originaleAdresse(d.originalUrl, "berlin");
    if (adresse?.art !== "drucksache" || adresse.wahlperiode !== "20") return [];
    const stand = beratung.get(d.vorgangsnummer)?.stand;
    return [{
      art: adresse.art, originalUrl: adresse.url, dokumentdatum: d.datum,
      ...(stand ? { beratungsstand: stand === "Behandlung im Plenum" ? "im-plenum-behandelt" : "im-ausschuss-behandelt" } : {}),
      pardok: { datensatzUrl: d.datensatzUrl, lizenzUrl: drucksachen.nutzung.lizenzUrl,
        herausgeber: drucksachen.nutzung.bereitsteller, bearbeitung: drucksachen.nutzung.bearbeitung }
    }];
  });
}

function wp8Serienbelege(zeilen, jetzt) {
  if (!Array.isArray(zeilen) || zeilen.length > 2) return [];
  const staende = zeilen.map(WP8.leseStand);
  if (staende.some(s => !s || Date.parse(s.abgerufenAm) > jetzt)) return [];
  staende.sort((a, b) => b.abgerufenAm.localeCompare(a.abgerufenAm));
  const [stand, vorher] = staende;
  if (!stand || jetzt - Date.parse(stand.abgerufenAm) > 48 * 3600000 || (vorher
      && stand.abgerufenAm === vorher.abgerufenAm && stand.belegHash !== vorher.belegHash)) return [];
  const gruppen = new Map();
  for (const doc of stand.dokumente) {
    const gruppe = gruppen.get(doc.originalUrl) || [];
    gruppe.push(doc);
    gruppen.set(doc.originalUrl, gruppe);
  }
  const belege = [...gruppen.values()].flatMap(gruppe => {
    const [doc] = gruppe;
    if (gruppe.some(d => d.dokumentdatum !== doc.dokumentdatum || d.dokumentnummer !== doc.dokumentnummer)) return [];
    const titelEindeutig = gruppe.every(d => (d.titel ?? null) === (doc.titel ?? null));
    const vorgangEindeutig = gruppe.every(d => d.vorgangsnummer === doc.vorgangsnummer && d.vorgangstyp === doc.vorgangstyp);
    // Protokoll-PDFs koennen mehrere Eintraege mit eigenen Ueberschriften
    // enthalten. Im gekuerzten Stand bleibt die Zuordnung eines Eintragstitels
    // zum Gesamtprotokoll offen; er wird dann nicht als Dokumenttitel ausgegeben.
    const protokollTitelOffen = stand.begrenzt
      && (doc.dokumentart === "plenarprotokoll" || doc.dokumentart === "ausschussprotokoll");
    return [{ art: doc.dokumentart, originalUrl: doc.originalUrl, dokumentdatum: doc.dokumentdatum,
      publikationstag: null, dokumentnummer: doc.dokumentnummer,
      ...(titelEindeutig && !protokollTitelOffen && doc.titel ? { titel: doc.titel } : {}),
      ...(vorgangEindeutig && doc.vorgangstyp ? { vorgang: { nummer: doc.vorgangsnummer, typ: doc.vorgangstyp } } : {}),
      ...(vorgangEindeutig && doc.vorgangstyp && doc.beratungsstand && gruppe.every(d => d.beratungsstand === doc.beratungsstand)
        ? { beratungsstand: doc.beratungsstand } : {}),
      wp8: { datensatzUrl: WP8.URL, begrenzt: stand.begrenzt } }];
  });
  begrenzeBeratungsstaende(belege.map(beleg => ({ beleg })), "brandenburg");
  return belege;
}

function projektion(land, proVorgang, rohQuellen, heute, jetzt, profile, kalenderZeilen, beschlussZeilen, havelZeilen, pardokZeilen, wp8Zeilen, verlaufZeilen) {
  const bindungen = new Map(), terminquellen = [];
  for (const [vorgang, sichtbareQuellen] of proVorgang) {
    const eigene = liste(rohQuellen?.[vorgang]);
    const zusatz = land === "brandenburg" ? liste(beschlussZeilen).filter(doc => doc?.id && !eigene.some(row => row?.id === doc.id)) : [];
    const gespeicherteQuellen = [...eigene, ...zusatz];
    const quellen = [...sichtbareQuellen];
    if (land === "brandenburg" && sichtbareQuellen.some(q => q.adresse.art === "drucksache")) {
      const adresse = originaleAdresse(BESCHLUSS.VERZEICHNIS_START_URL, land);
      if (!quellen.some(q => q.adresse.identitaet === adresse.identitaet)) quellen.push({ adresse });
    }
    for (const sichtbar of quellen) {
      const key = sichtbar.adresse.identitaet;
      const fristquelle = land === "brandenburg" && sichtbar.adresse.art === "terminverweis";
      const beschlussquelle = sichtbar.adresse.art === "beschlussverzeichnis";
      const versionsquelle = land === "brandenburg" && (sichtbar.adresse.art === "pressemitteilung" || beschlussquelle);
      const treffer = gespeicherteQuellen.filter(doc => (!sichtbar.id || doc?.id === sichtbar.id
        || versionsquelle || (fristquelle && hatFriststand(doc))) &&
        originaleAdresse(doc?.url || doc?.canonical_url, land)?.identitaet === key);
      if (!treffer.length) continue;
      for (const trefferDoc of treffer) {
        const sitzungen = sitzungsstand(trefferDoc, land, sichtbar.adresse, jetzt);
        if (sitzungen) terminquellen.push({ key, id: trefferDoc.id, sitzungen });
      }
      const doc = aktuellesOriginal(treffer, land, sichtbar.adresse, jetzt);
      const vorher = bindungen.get(key);
      // Verschiedene Stände derselben sichtbaren URL bleiben ohne eindeutige Bindung.
      if (!doc || (vorher && vorher.id !== doc.id) || vorher === null) {
        bindungen.set(key, null);
        continue;
      }
      const stand = fristquelle ? friststand(doc, sichtbar.adresse, jetzt) : null;
      const beschluss = beschlussquelle ? beschlussstand(doc, sichtbar.adresse, jetzt) : null;
      // Das neue Beobachtungsdokument darf dieselbe URL übernehmen, wenn die
      // bisher sichtbare Quellen-ID weiterhin an diesen Vorgang gebunden ist.
      const idUebernahme = (stand || beschluss) && sichtbar.id && treffer.some(r => r?.id === sichtbar.id
        && quellenbeleg(r, land, sichtbar, heute));
      const beleg = quellenbeleg(doc, land, idUebernahme ? { ...sichtbar, id: doc.id } : sichtbar, heute);
      if (beleg && stand) {
        const fristen = passendeVorgangsfristen(stand, quellen, gespeicherteQuellen, heute);
        const gebunden = [...(vorher?.beleg.fristen || []), ...fristen];
        if (gebunden.length) beleg.fristen = [...new Map(gebunden.map(f => [f.drucksacheUrl + "|" + f.top + "|" + f.art, f])).values()];
      }
      if (beschlussquelle) {
        if (!beleg || !beschluss) continue;
        const belege = passendeBeschluesse(doc, beschluss, quellen, gespeicherteQuellen, heute);
        const bestaetigt = [...(vorher?.beleg.beschluesse || []), ...belege];
        if (!bestaetigt.length) continue;
        beleg.beschluesse = [...new Map(bestaetigt.map(b => [JSON.stringify(b), b])).values()].slice(0, MAX_BELEGE);
      }
      bindungen.set(key, beleg ? { id: doc.id, beleg } : null);
    }
  }
  const eintraege = [...bindungen.values()].filter(Boolean);
  begrenzeBeratungsstaende(eintraege, land);
  ergaenzeSitzungen(terminquellen.map(({ key, id, sitzungen }) => {
    const bindung = bindungen.get(key);
    return { beleg: bindung?.id === id ? bindung.beleg : null, sitzungen };
  }));
  const kalender = land === "berlin" ? berlinerKalenderBelege(kalenderZeilen, profile, heute, jetzt) : [];
  const verlauf = land === "berlin" ? berlinerHauptausschussBeleg(verlaufZeilen, kalenderZeilen, profile, heute, jetzt) : null;
  const havel = land === "brandenburg" ? havelBeleg(havelZeilen, profile, heute, jetzt) : null;
  const pardok = land === "berlin" ? pardokSerienbelege(pardokZeilen, profile, jetzt) : [];
  const wp8 = land === "brandenburg" ? wp8Serienbelege(wp8Zeilen, jetzt) : [];
  const serien = [...pardok, ...wp8];
  const originale = eintraege.map(({ beleg }) => {
    const serie = serien.find(p => p.originalUrl === beleg.originalUrl);
    return serie ? { ...serie, ...beleg } : beleg;
  });
  const zusaetzlich = serien.filter(p => !originale.some(beleg => p.originalUrl === beleg.originalUrl));
  const belege = [...kalender, ...originale, ...zusaetzlich, ...(verlauf ? [verlauf] : [])].slice(0, MAX_BELEGE - (havel ? 1 : 0));
  if (havel) belege.push(havel);
  return belege.length ? { version: 1, ebene: "land", land, coverage: "partial", belege } : null;
}

module.exports = { profilLand, hatBerlinerHauptausschuss, sichtbareOriginale, projektion };
