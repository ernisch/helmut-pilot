"use strict";

const { parliamentTypeOf } = require("./config");
const { resolveProfilePackages } = require("./quellenarchitektur/profile-packages");
const { PACKAGE_DEFINITIONS } = require("./quellenarchitektur/seeds/packages");
const { FACHPAKETE } = require("./quellenarchitektur/seeds/fach-parteiquellen");
const { abrufwege, amtlicheMorgenPrioritaet } = require("./source-demand");
const termine = require("./quellen-bundestag-termine");
const irights = require("./quellen-irights-text-herkunft");
const wirtschaftsdienst = require("./quellen-wirtschaftsdienst");
const iabForum = require("./quellen-iab-forum");
const diwWochenbericht = require("./quellen-diw-wochenbericht");
const { quellenwegAktiv } = require("./dip");
const { ausschussSchluessel } = require("./dip-bezug");
const Rechte = require("./quellenrechte");
const { serienKennung, serienPfadFreigegeben, serienProfilGeeignet } = require("./landesfakten-abruf");
const { QUELLEN: berlinerTermine } = require("./berlin-sitzungskalender");
const { toCrawlerSource, istBerlinerLpdFeedPath, istBerlinerSenatsregierungPath,
  istBrandenburgLandtagspressePath, BERLIN_LPD_FEED, BERLIN_SENATSQUELLEN } = require("./quellenarchitektur/source-mode");

// Der Morgenbedarf verwendet die fachlichen Klassen des Quellenkatalogs. Ein
// Nachrichtenfeed kann keine Tagesordnung und keine amtliche Drucksache ersetzen.
const BEREICHE = {
  parlament_bund: ["Parlamentsmeldungen", "official_primary"],
  parlamentsdokumentation: ["Parlamentarische Vorgänge und Drucksachen", "official_primary"],
  plenum: ["Plenartagesordnungen", "official_primary"],
  plenarunterlagen: ["Plenarunterlagen", "official_primary"],
  plenartermine: ["Amtliche Plenartermine", "official_primary"],
  sitzungskalender: ["Sitzungskalender", "official_primary"],
  bundestagsausschuesse: ["Zuständige Ausschüsse", "official_primary"],
  landesparlament: ["Landtagsmeldungen", "official_primary"],
  ausschuesse: ["Ausschussunterlagen", "official_primary"],
  ausschusstermine: ["Ausschusstagesordnungen", "official_primary"],
  drucksachen: ["Landtagsdrucksachen", "official_primary"],
  schriftliche_anfragen: ["Schriftliche Anfragen", "official_primary"],
  gesetzgebung: ["Landesgesetzgebung", "official_primary"],
  regierung_bund: ["Mitteilungen der Bundesregierung", "official_primary"],
  landesregierung: ["Mitteilungen der Landesregierung", "official_primary"],
  ministerien: ["Mitteilungen der Landesministerien", "official_primary"],
  fachministerium: ["Mitteilungen der zuständigen Ministerien", "official_primary"],
  fachparlamentsvorgaenge: ["Fachbezogene Parlamentsvorgänge", "official_primary"],
  leitmedien_bund: ["Bundespolitische Berichterstattung", "journalistic"],
  fachmedien: ["Fachberichterstattung", "journalistic"],
  regionalpolitik: ["Regionale Berichterstattung", "journalistic"],
  wahlkreismedien: ["Berichterstattung aus dem Wahlkreis", "journalistic"]
};
// Bereiche, die mehrere Wege nur gemeinsam tragen: Jeder liefert einen anderen Teil, keiner ersetzt den anderen.
// Jeder Teil ist eine eigene Pflicht mit eigenem Namen. Ob er erlaubt ist, entscheidet allein die Rechteliste.
const TEILE = { "bund-basis": { regierung_bund: [
  { teil: "Texte der Pressemitteilungen", weg: "rp-bundesregierung-presse-govdata-rss" },
  { teil: "übrige Meldungen", weg: "rp-bundesregierung", hinweis: "Darunter alle Kabinettsthemen: Helmut kennt davon nur die Überschrift, keinen Text." }
] } };
const REGION_UNGEKLAERT = new Set(["land_offen", "wahlkreis_widerspruch", "wahlperiode_offen"]);
const REGIONALMEDIEN = ["regionale_leitmedien", "oer_landesberichterstattung"];
const SOLL = new Map(PACKAGE_DEFINITIONS.map(p => [p.key, p]));
const STANDARD = require("./quellenarchitektur/paket-vollstaendigkeit").buildCompletenessModel();
const STANDARDPFADE = new Map(STANDARD.paths.map(p => [p.id, p]));
// Der Codekatalog samt Terminquellen: Ein erlaubter Weg, der in der Datenbank fehlt, bleibt so eine Lücke.
const KATALOGPFADE = new Map([...STANDARDPFADE, ...termine.QUELLEN.map(q => [q.retrievalPathId,
  { id: q.retrievalPathId, legacy_source_id: q.id, url: q.url, method: q.crawlMethod, evidence_role: "official_primary" }])]);
const KATALOGVERLEGER = new Map(STANDARD.publishers.map(p => [p.id, p]));
const KATALOGZUORDNUNG = [...STANDARD.packagePaths,
  ...termine.QUELLEN.map(q => ({ package_id: q.packageId, retrieval_path_id: q.retrievalPathId }))];
const LEGACY = new Map(require("./sources").v1Sources.map(q => [q.id, q]));
const FACHSOLL = new Map(FACHPAKETE.map(paket => [paket.key, paket.ausschussKey]));
// DIP liefert nur die an einen Ausschuss überwiesenen Vorlagen (dip-bezug.js). Das trägt die
// fachbezogenen Vorgänge, nicht den Ausschuss selbst: Dessen Meldungen, Anhörungen und
// Beschlussempfehlungen fehlen dort ebenso wie Tagesordnung, Kurzmeldung und Ministerium.
const DIP_FACHKLASSEN = new Set(["fachparlamentsvorgaenge"]);
const FACHSCHLUESSEL = new Map(FACHPAKETE.map(paket => [paket.key, paket.matchKey]));

function klassenAmPfad(pfad) {
  const termin = termine.QUELLEN.find(q => q.retrievalPathId === pfad.id
    && q.url === pfad.url && q.crawlMethod === pfad.method && q.id === pfad.legacy_source_id);
  if (termin && termine.nutzungsfreigabe(termin)) {
    return [{ plenum: "plenum", kalender: "sitzungskalender", ausschuss: "ausschusstermine" }[termin.art]];
  }
  const landestermin = berlinerTermine.find(q => pfad.id === "rp-" + q.sourceId && pfad.url === q.url);
  if (landestermin && serienPfadFreigegeben(pfad)) {
    return [landestermin.art === "plenum" ? "plenartermine" : "ausschusstermine"];
  }
  if (istBrandenburgLandtagspressePath(pfad)) return ["landesparlament"];
  if ((istBerlinerLpdFeedPath(pfad) && pfad.publisher_id === BERLIN_LPD_FEED.publisherId)
    || (istBerlinerSenatsregierungPath(pfad) && pfad.publisher_id === BERLIN_SENATSQUELLEN.publisherId)) {
    return ["landesregierung", "ministerien"];
  }
  const standard = STANDARDPFADE.get(pfad.id);
  const gebunden = standard && ["url", "method", "parser", "legacy_source_id"].every(feld => standard[feld] === pfad[feld]);
  return [...(pfad.coverage_classes || pfad.metadata?.coverage_classes || pfad.covers || []),
    ...(gebunden ? standard.klassen : [])];
}

const gruppen = (zeilen, schluessel, wert) => zeilen.reduce((m, z) => m.set(z[schluessel], [...(m.get(z[schluessel]) || []), z[wert]]), new Map());
const KATALOGWEGE_JE_PAKET = gruppen(KATALOGZUORDNUNG, "package_id", "retrieval_path_id");

// Alle Wege, die laut Rechteliste ein Paket versorgen dürfen, gleich ob sie gerade laufen. Abruf und Planer fragen dieselbe Liste.
// Ausgeschaltete, defekte und in der Datenbank fehlende Wege zählen mit: Ihr Ausfall ist eine Lücke, keine fehlende Erlaubnis.
function erlaubteWege(paketIds, katalog) {
  const ids = new Set(paketIds.filter(Boolean));
  const live = new Map((katalog?.retrievalPaths || []).map(p => [p.id, p]));
  const verleger = new Map((katalog?.publishers || []).map(p => [p.id, p]));
  const wege = [
    ...(katalog?.packagePaths || []).filter(l => ids.has(l.package_id)).map(l => [live.get(l.retrieval_path_id), verleger]),
    ...[...ids].flatMap(id => KATALOGWEGE_JE_PAKET.get(id) || []).map(id => [KATALOGPFADE.get(id), KATALOGVERLEGER])
  ];
  return wege.filter(([pfad]) => pfad && Rechte.darfLiefern(quelleAmPfad(pfad)))
    .map(([pfad, herausgeber]) => ({ pfad, rolle: rolleAmPfad(pfad, herausgeber), klassen: klassenAmPfad(pfad) }));
}

const quelleAmPfad = pfad => toCrawlerSource(pfad, LEGACY) || pfad;
const rolleAmPfad = (pfad, verleger) => pfad.evidence_role || pfad.metadata?.evidence_role || verleger.get(pfad.publisher_id)?.evidence_role;
const traegtKlasse = (klassen, klasse) => klassen.some(klass => klasse === "regionalpolitik" ? REGIONALMEDIEN.includes(klass)
  : klass === klasse || (klasse === "plenarunterlagen" && klass === "plenum"));

// `pflicht`: Bereiche mit mindestens einer erlaubten Quelle. `nichtAbgedeckt`: Bereiche, für die keine Erlaubnis vorliegt.
// `nurUeberschriften`: Alle erlaubten Wege des Bereichs dürfen nur Überschriften liefern. Mehr als der Abruf ist dort nicht erreichbar.
// Kommt eine Erlaubnis samt Weg dazu, wird der Bereich ohne weitere Änderung wieder Pflicht.
function bedarfFuerMandat(profil, katalog) {
  const ebene = parliamentTypeOf(profil);
  if (!["Bundestag", "Landtag"].includes(ebene) || !katalog
    || !["packages", "packagePaths", "retrievalPaths", "publishers"].every(k => Array.isArray(katalog[k]))
    || !katalog.packages.length || !katalog.retrievalPaths.length) return null;
  const bedarf = resolveProfilePackages(profil);
  const pakete = new Map(katalog.packages.map(p => [p.key, p]));
  const pfade = new Map(katalog.retrievalPaths.map(p => [p.id, p]));
  const verleger = new Map(katalog.publishers.map(p => [p.id, p]));
  const bereiche = [], nichtAbgedeckt = [];
  const ohneErlaubnis = name => nichtAbgedeckt.push(name);
  // Der eine globale DIP-Abruf hängt an Bund Basis, nicht am Fachpaket.
  const bundBasis = pakete.get("bund-basis");
  const dipPfad = bundBasis?.status === "active" && quellenwegAktiv(katalog) && Rechte.darfLiefern(pfade.get("rp-dip"))
    && katalog.packagePaths.some(link => link.package_id === bundBasis.id && link.retrieval_path_id === "rp-dip")
    ? pfade.get("rp-dip") : null;
  // DIP liefert den Fachbereich nur für Ausschussmitglieder. Die Quelle ist erlaubt, ohne Mitgliedschaft bleibt der Bereich offen.
  const erlaubteFuer = (paket, klasse) => erlaubteWege([paket.id, pakete.get(paket.key)?.id], katalog)
    .filter(weg => weg.rolle === BEREICHE[klasse][1] && traegtKlasse(weg.klassen, klasse)).map(weg => weg.pfad);
  const dipErlaubt = klasse => DIP_FACHKLASSEN.has(klasse) && Rechte.darfLiefern(KATALOGPFADE.get("rp-dip"));
  const lieferbar = (paket, klasse) => dipErlaubt(klasse) || erlaubteFuer(paket, klasse).length > 0;
  const fuegeHinzu = (paket, klasse, pfadIds) => {
    const [label, rolle] = BEREICHE[klasse];
    const name = `${label} (${paket.name})`;
    const erlaubt = erlaubteFuer(paket, klasse);
    if (!erlaubt.length && !dipErlaubt(klasse)) return ohneErlaubnis(name);
    const passend = pfadIds.map(id => pfade.get(id)).filter(p => p
      && serienProfilGeeignet(p.id, profil)
      && (!(serienKennung(p.id) || serienKennung(p.legacy_source_id)) || serienPfadFreigegeben(p))
      && (["healthy", "degraded"].includes(p.status) || (p.status === "needs_review"
        && (termine.freigabe(toCrawlerSource(p), katalog) || amtlicheMorgenPrioritaet(toCrawlerSource(p)) === 50
          || (klasse === "fachmedien" && [wirtschaftsdienst, iabForum, diwWochenbericht].some(q => q.katalogFreigegeben(p, paket.key)))
          || (paket.key === "fach-digitales-staatsmodernisierung" && klasse === "fachmedien" && irights.katalogFreigegeben(p)))))
      && !["dev_only", "manual"].includes(p.activation_mode)
      && !p.rights_review_required && !p.metadata?.rights_review_required
      && Rechte.darfLiefern(quelleAmPfad(p))
      && rolleAmPfad(p, verleger) === rolle
      && p.url?.startsWith("https://")
      && traegtKlasse(klassenAmPfad(p), klasse));
    // Zählt nur, wenn der Abruf alle Überweisungen an genau diesen Ausschuss geliefert hat (quellen-versorgungsstand.js).
    // Überwiesene Vorlagen erreichen nur Mitglieder des Ausschusses. Ein Schwerpunkt allein genügt nicht,
    // auch wenn der gemeinsame Abruf den Ausschuss für ein anderes Mandat belegt.
    const dipAusschuss = dipPfad && DIP_FACHKLASSEN.has(klasse) && ausschussSchluessel(profil).has(FACHSCHLUESSEL.get(paket.key))
      ? FACHSOLL.get(paket.key) : null;
    for (const { teil, weg, hinweis } of TEILE[paket.key]?.[klasse] || [{}]) {
      const eigene = weg ? erlaubt.filter(p => p.id === weg) : erlaubt;
      const teilname = teil ? `${name}: ${teil}` : name;
      if (weg && !eigene.length) { ohneErlaubnis(teilname); continue; }
      // Überschriften ersetzen keinen Text: Gibt es einen erlaubten Weg mit Text, zählt nur er, auch wenn er gerade ausfällt.
      const mitText = eigene.filter(p => !Rechte.nurTitel(quelleAmPfad(p)));
      const nurUeberschriften = !mitText.length && !dipErlaubt(klasse);
      const zaehlend = new Set((nurUeberschriften ? eigene : mitText).map(p => p.id));
      const wege = passend.filter(p => zaehlend.has(p.id));
      bereiche.push({ name: teilname + (nurUeberschriften ? ", nur Überschriften" : ""),
        pfade: dipAusschuss ? [...wege, dipPfad] : wege,
        ...(dipAusschuss ? { dipAusschuss } : {}), ...(nurUeberschriften ? { nurUeberschriften, ...(hinweis ? { hinweis } : {}) } : {}) });
    }
  };
  for (const key of bedarf.all) {
    const soll = SOLL.get(key);
    const regional = key.startsWith("regional-");
    const fach = ebene === "Bundestag" && FACHSOLL.has(key);
    const hauptebene = bedarf.required.includes(key) && (key === "bund-basis") === (ebene === "Bundestag");
    if (!regional && !fach && !hauptebene) continue;
    const live = pakete.get(key);
    const paket = soll || live;
    if (!paket) return null;
    const verknuepft = live ? katalog.packagePaths.filter(link => link.package_id === live.id)
      .map(link => link.retrieval_path_id) : [];
    const ids = live?.status === "active" ? verknuepft : [];
    // Ein bereits global geplanter, exakt gebundener Bundestagsfeed kann seinen
    // Ausschuss versorgen, während dessen übriges Fachpaket vorbereitet bleibt.
    const geteilteAusschuesse = fach && live?.status === "prepared" ? verknuepft.filter(id => {
      const pfad = pfade.get(id);
      const quelleId = `bt-fach-${FACHSOLL.get(key)}-rss`;
      return id === `rp-${quelleId}` && pfad?.legacy_source_id === quelleId && pfad.activation_mode === "always_on"
        && amtlicheMorgenPrioritaet(toCrawlerSource(pfad)) === 50;
    }) : [];
    const klassen = new Set((paket.required_classes || []).filter(klass => Object.hasOwn(BEREICHE, klass)));
    if (regional) {
      klassen.clear();
      klassen.add(bedarf.diagnostics.regional.listenmandat && !bedarf.diagnostics.regional.regionen.length
        ? "regionalpolitik" : "wahlkreismedien");
    }
    if (!regional && paket.required_classes?.some(klass => REGIONALMEDIEN.includes(klass))) klassen.add("regionalpolitik");
    if (key === "bund-basis") {
      klassen.delete("bundestagsausschuesse"); // Ausschüsse nur für den passenden Fachbedarf.
      klassen.add("plenum");
      klassen.add("sitzungskalender");
    }
    if (hauptebene && ebene === "Landtag") {
      if (klassen.delete("plenum")) {
        klassen.add("plenarunterlagen");
        klassen.add("plenartermine");
      }
      if (klassen.has("ausschuesse")) klassen.add("ausschusstermine");
    }
    if (fach && termine.QUELLEN.some(q => q.art === "ausschuss" && q.packageId === paket.id)) {
      klassen.add("ausschusstermine");
    }
    // Weitere Ausschüsse haben für ihre Tagesordnungen ein eigenes Paket, das nur Mitglieder und Stellvertretungen brauchen.
    // Gibt es das Paket in der Datenbank noch nicht, ist der Bereich nicht abgedeckt. Erst danach ist ein fehlender Weg ein Ausfall.
    const eigenes = fach && termine.QUELLEN.find(q => q.key === FACHSOLL.get(key) && bedarf.all.includes(q.id));
    const terminpaket = eigenes && pakete.get(eigenes.id);
    if (eigenes && !terminpaket) ohneErlaubnis(`${BEREICHE.ausschusstermine[0]} (${paket.name})`);
    if (terminpaket) {
      fuegeHinzu({ id: terminpaket.id, key: eigenes.id, name: paket.name }, "ausschusstermine", terminpaket.status === "active"
        ? katalog.packagePaths.filter(link => link.package_id === terminpaket.id).map(link => link.retrieval_path_id) : []);
    }
    for (const klasse of klassen) {
      fuegeHinzu(paket, klasse, klasse === "bundestagsausschuesse" ? [...ids, ...geteilteAusschuesse] : ids);
    }
  }
  for (const luecke of bedarf.requiredMissing) {
    if (luecke.startsWith("landespaket:")) bereiche.push({ name: "Amtliche Landesquellen und regionale Berichterstattung", pfade: [] });
  }
  const regional = bedarf.diagnostics.regional;
  if (regional?.status !== "kein_regionalbezug" && !regional?.paket) {
    if (!regional.listenmandat || regional.regionen.length || !regional.land) {
      const name = regional.listenmandat ? "Berichterstattung aus der Zuständigkeitsregion" : "Berichterstattung aus dem Wahlkreis";
      // Ist die Region nur wegen unklarer Profildaten offen, bleibt sie Pflicht, sobald irgendein Regionalpaket erlaubte Medien hat.
      const offen = REGION_UNGEKLAERT.has(regional.status) && PACKAGE_DEFINITIONS
        .some(p => p.key.startsWith("regional-") && lieferbar(p, "wahlkreismedien"));
      if (offen) bereiche.push({ name, pfade: [] });
      else ohneErlaubnis(name);
    } else if (ebene === "Bundestag") {
      const landesbasis = PACKAGE_DEFINITIONS.find(paket => paket.key === `${regional.land}-basis`);
      const live = pakete.get(landesbasis?.key);
      const ids = live?.status === "active"
        ? katalog.packagePaths.filter(link => link.package_id === live.id).map(link => link.retrieval_path_id) : [];
      if (landesbasis) fuegeHinzu(landesbasis, "regionalpolitik", ids);
    }
  }
  return { pflicht: bereiche, nichtAbgedeckt: [...new Set(nichtAbgedeckt)] };
}

// Ohne einen einzigen Pflichtbereich gibt es keinen Plan: Der Stand bleibt „unbekannt“ und wird nie „vollständig“.
function planFuerMandat(profil, katalog) {
  const pflicht = bedarfFuerMandat(profil, katalog)?.pflicht;
  return pflicht?.length ? pflicht : null;
}

function passtZumPfad(job, pfad) {
  const quelle = job.payload?.quelle;
  if (job.tenantId != null || !quelle) return false;
  if (pfad.id === "rp-dip") return quelle.retrievalPathId === pfad.id && quelle.id === "dip"
    && quelle.crawlMethod === "dip" && quelle.url === pfad.url;
  const wege = abrufwege(quelle);
  const erwarteteQuelle = toCrawlerSource(pfad);
  if (!erwarteteQuelle || quelle.retrievalPathId !== erwarteteQuelle.retrievalPathId
    || quelle.id !== erwarteteQuelle.id || quelle.crawlMethod !== erwarteteQuelle.crawlMethod
    || !wege.includes(pfad.url)) return false;
  if (wege.length === 1) return true;
  // Der bestehende Plan kann einen Katalogweg als vollständiges Legacy-Bündel
  // quittieren, etwa HIB und Pressemitteilungen für den Bundestag. Ein einzelner
  // bekannter Feed genügt nicht, um zusätzliche, ungebundene URLs anzuerkennen.
  const legacy = require("./sources").v1Sources.find(q => q.id === pfad.legacy_source_id);
  const katalogWege = abrufwege(legacy);
  return legacy?.crawlMethod === quelle.crawlMethod && wege.length === katalogWege.length
    && wege.every((weg, i) => weg === katalogWege[i]);
}

// Ein Abrufweg darf nur die genau zugeordneten Informationsbereiche tragen.
// Die jüngste fällige Prüfung zählt je Weg, keine Abstimmung nach Quellenzahl.
function faelligeWege(bereiche, jobs, schnitt, seit) {
  const jobsJePfad = new Map();
  for (const job of jobs) {
    const quelle = job.payload?.quelle;
    const id = quelle?.retrievalPathId || (quelle?.id ? `rp-${quelle.id}` : null);
    const faellig = Date.parse(job.dueAt);
    if (job.jobType !== "source_fetch" || !id || !(faellig >= seit && faellig <= schnitt)) continue;
    if (!jobsJePfad.has(id)) jobsJePfad.set(id, []);
    jobsJePfad.get(id).push(job);
  }
  return bereiche.map(({ name, pfade, dipAusschuss, nurUeberschriften }) => ({ name, ...(dipAusschuss ? { dipAusschuss } : {}),
    ...(nurUeberschriften ? { nurUeberschriften } : {}), wege: pfade.flatMap(pfad => {
    const jobs = (jobsJePfad.get(pfad.id) || []).filter(job => job.tenantId == null);
    if (!jobs.length) return [];
    const letzteFaelligkeit = Math.max(...jobs.map(job => Date.parse(job.dueAt)));
    return jobs.filter(job => Date.parse(job.dueAt) === letzteFaelligkeit && passtZumPfad(job, pfad))
      .map(job => job.idempotencyKey);
  }) }));
}

function luecken(stand) {
  if (!Array.isArray(stand?.informationsluecken)) return [];
  return [...new Set(stand.informationsluecken.filter(name => typeof name === "string" && name.length > 0 && name.length <= 180))];
}

function hatRueckstand(stand) {
  return (stand?.version === 1 && ["offen", "unbekannt"].includes(stand.zustand))
    || luecken(stand).length > 0;
}

function vollversorgungBestaetigt(stand) {
  return stand?.version === 1 && stand.zustand === "kein-bekannter-rueckstand"
    && Array.isArray(stand.informationsluecken) && stand.informationsluecken.length === 0
    && !stand.artikelLuecken;
}

module.exports = { BEREICHE, TEILE, bedarfFuerMandat, erlaubteWege, planFuerMandat, faelligeWege, luecken, hatRueckstand, vollversorgungBestaetigt };
