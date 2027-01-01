"use strict";

// Ausschuss- und Personenbezug aus den DIP-Listen /vorgangsposition, /person und
// /aktivitaet. Rein: kein Netz, kein Speicher. Den Abruf führt dip.js.
//
// Die Überweisung steht mandatsneutral im Kopf des Auszugs (alle Ausschüsse, nie ein
// Profil). Der Personenbezug wird nur am amtlichen Text selbst wiedererkannt.
const { committeeMatchKey } = require("./matching");
const { publikationsdatum } = require("./quellen-zeitvertrag");

const JE_PROFIL = 6; // zusätzliche Drucksachen je Profil aus dem Personenbezug
// Überwiesene Drucksachen je Profil. Eine volle Sitzungswoche bringt einem Ausschuss
// 16 bis 18 Vorlagen (gemessen 01.01.2027); mit sechs blieb der Rest ungelesen.
const UEBERWEISUNGEN_JE_PROFIL = 24;
const NUMMER = /^\d{1,2}\/\d{1,7}$/;
const KOPF = "Ausschussüberweisung laut DIP";
// Der Punkt am Ende ist nötig: Ohne Satzende verwirft die Rohablage lange Angaben.
// Ältere Zeilen tragen noch keinen Tag.
const MUSTER = /(?:^| — )Ausschussüberweisung laut DIP(?: am (\d{4}-\d{2}-\d{2}))?: ([^—]*?)\.(?: — |$)/u;
const FEDERFUEHREND = " (federführend)";
const OHNE_TAG = " ohne Tagesangabe";
const ZIEL = /^(.+?)( \(federführend\))?(?: am (\d{4}-\d{2}-\d{2})| ohne Tagesangabe)?$/u;

const fachpakete = () => require("./quellenarchitektur/seeds/fach-parteiquellen");

function ausschussSchluessel(profile = {}) {
  return new Set([profile.committee, ...(profile.committees || []), ...(profile.ausschuesse || []),
    ...(profile.deputyCommittees || []), ...(profile.stellvertretende_ausschuesse || [])]
    .map(committeeMatchKey).filter(Boolean));
}

const istTag = v => /^\d{4}-\d{2}-\d{2}$/.test(v || "") && Boolean(publikationsdatum(v));

const hatAusschuss = profile => ausschussSchluessel(profile).size > 0;

const nameLesbar = v => typeof v === "string" && v.trim() && v.length <= 160 && !/[—;\u0000-\u001f]/u.test(v);

// Öffentliche DIP-Angabe fürs Protokoll, einzeilig und begrenzt.
const kurz = v => String(v ?? "keine Angabe").replace(/[\s\u0000-\u001f]+/gu, " ").trim().slice(0, 160) || "keine Angabe";

// Welche Drucksachen wurden wohin überwiesen? Die Nummer steht beim Beschluss
// („21/6133, 21/6668“) oder, bei Überweisung ohne Plenum, an der Drucksache selbst.
// Was sich nicht vollständig zuordnen lässt, bleibt benannt: `ohneNummerAn` je bekanntem
// Ausschuss, `nichtZuordenbar` als Klartext für alles, was jeden Ausschuss betreffen kann.
function ueberweisungen(positionen) {
  const bekannt = new Set(fachpakete().FACHPAKETE.map(p => p.matchKey));
  const jeNummer = new Map(), ohneNummerAn = new Set();
  const nichtZuordenbar = new Set();
  let ohneNummer = 0;
  for (const p of positionen) {
    if (p?.zuordnung !== "BT") continue;
    const beschluesse = (Array.isArray(p.beschlussfassung) ? p.beschlussfassung : [])
      .filter(b => /überweis/iu.test(b?.beschlusstenor || ""));
    if (!Array.isArray(p.ueberweisung) || !p.ueberweisung.length) {
      // Überweisung beschlossen, aber kein Ausschuss genannt.
      if (beschluesse.length || (p.ueberweisung != null && !Array.isArray(p.ueberweisung)))
        nichtZuordenbar.add("ohne Ausschuss: " + kurz(beschluesse[0]?.dokumentnummer || p.fundstelle?.dokumentnummer || p.id));
      continue;
    }
    const lesbar = u => nameLesbar(u?.ausschuss) && typeof u.federfuehrung === "boolean";
    for (const u of p.ueberweisung) if (!lesbar(u) || !bekannt.has(committeeMatchKey(u.ausschuss)))
      nichtZuordenbar.add("Ausschuss unbekannt: " + kurz(u?.ausschuss));
    const ziele = p.ueberweisung.filter(lesbar)
      .map(u => ({ ausschuss: u.ausschuss.trim(), federfuehrung: u.federfuehrung, datum: String(p.datum || "") }));
    let nummern = beschluesse.flatMap(b => String(b.dokumentnummer || "").split(/[,;]\s*/)).map(n => n.trim());
    if (!nummern.length && p.dokumentart === "Drucksache") nummern = [String(p.fundstelle?.dokumentnummer || "")];
    const gueltig = nummern.filter(n => NUMMER.test(n));
    if (!gueltig.length || gueltig.length < nummern.length) for (const z of ziele) ohneNummerAn.add(committeeMatchKey(z.ausschuss));
    if (!gueltig.length || !ziele.length) { ohneNummer++; continue; }
    for (const n of new Set(gueltig)) jeNummer.set(n, [...(jeNummer.get(n) || []), ...ziele]);
  }
  return { jeNummer, ohneNummer, ohneNummerAn, nichtZuordenbar: [...nichtZuordenbar] };
}

// Nur was die Tagesauswahl noch lesen würde, zählt als Bedarf und Lieferung. Die Liste reicht
// weiter zurück (21 Tage); eine ältere Überweisung käme an und bliebe trotzdem ungelesen.
// Ohne gültigen Tag bleibt die Position im Bedarf.
function auswertbar(positionen, jetztMs) {
  const von = jetztMs - require("./artikel-tagesrelevanz").TAGE_AMTLICH * 86400000;
  const { berlinZeitpunkt } = require("./briefing-frische");
  return positionen.filter(p => !istTag(p?.datum) || berlinZeitpunkt(p.datum, 0, 0).getTime() >= von);
}

// Passende Nummern eines Profils, jüngste Überweisung zuerst, am selben Tag federführende zuerst.
function nummernFuerProfil(jeNummer, profile) {
  const eigene = ausschussSchluessel(profile);
  return [...jeNummer].map(([nummer, ziele]) => {
    const passend = ziele.filter(z => eigene.has(committeeMatchKey(z.ausschuss)));
    return { nummer, datum: passend.map(z => z.datum).sort().pop(), feder: passend.some(z => z.federfuehrung) };
  }).filter(e => e.datum !== undefined)
    .sort((a, b) => b.datum.localeCompare(a.datum) || Number(b.feder) - Number(a.feder) || b.nummer.localeCompare(a.nummer))
    .map(e => e.nummer);
}

// Wie viele der überwiesenen Drucksachen liegen je verlangtem Ausschuss im Ergebnis? Belegt ist
// ein Ausschuss nur bei geliefert === ueberwiesen (auch 0 von 0). Eine Sammelvorlage zählt als
// eine Drucksache. Ohne vollständig gelesene, ganz zuordenbare Liste gibt es keine Zahl.
// Mandatsneutral: Ausschusskennungen, nie ein Profil.
function ausschussstand(profile, { jeNummer, ohneNummerAn, nichtZuordenbar }, vollstaendig, geliefert) {
  if (!vollstaendig || nichtZuordenbar.length) return [];
  const bedarf = new Set(profile.flatMap(p => [...ausschussSchluessel(p)]));
  return fachpakete().FACHPAKETE.filter(p => bedarf.has(p.matchKey) && !ohneNummerAn.has(p.matchKey)).map(p => {
    const nummern = [...jeNummer].filter(([, ziele]) => ziele.some(z => committeeMatchKey(z.ausschuss) === p.matchKey)).map(([n]) => n);
    return { ausschuss: p.ausschussKey, geliefert: nummern.filter(n => geliefert.has(n)).length, ueberwiesen: nummern.length };
  });
}

function ueberweisungstext(ziele) {
  const jeName = new Map();
  for (const z of ziele || []) {
    const bisher = jeName.get(z.ausschuss) || { feder: false, tag: "" };
    jeName.set(z.ausschuss, { feder: bisher.feder || z.federfuehrung, tag: [bisher.tag, istTag(z.datum) ? z.datum : ""].sort().pop() });
  }
  if (!jeName.size) return "";
  // Der jüngste belegte Überweisungstag. Ohne gültigen Tag bleibt er weg.
  const tag = ziele.map(z => z.datum).filter(istTag).sort().pop();
  // Ein Ausschuss mit anderem Tag trägt ihn selbst: Kommt einer später hinzu, gilt dessen Tag nicht für alle.
  return KOPF + (tag ? " am " + tag : "") + ": " + [...jeName].sort((a, b) => Number(b[1].feder) - Number(a[1].feder) || a[0].localeCompare(b[0], "de"))
    .map(([name, z]) => name + (z.feder ? FEDERFUEHREND : "") + (z.tag === (tag || "") ? "" : z.tag ? " am " + z.tag : OHNE_TAG)).join("; ") + ".";
}

// Die Überweisung ist ein eigenes, datiertes Ereignis im Bundestag. Sie ändert das
// Datum der Drucksache nicht, macht eine ältere Vorlage aber heute zur Ausschussarbeit.
function ueberweisung(text) {
  const kopf = MUSTER.exec(String(text || "").replace(/\s+/g, " "));
  return kopf && istTag(kopf[1]) ? { datum: kopf[1], ausschuesse: kopf[2].split("; ") } : null;
}

// Die jüngste Überweisung an einen Ausschuss dieses Bundestagsmandats, mit dem Tag genau dieses
// Ausschusses. `ordentlich` heißt: nicht nur in Stellvertretung. Ein gleichnamiger
// Landtagsausschuss zählt nicht. `beleg` ist der Auszug oder der daraus gelesene Kopf.
// `jetzt` ist die Uhr des Lesers: Ein Tag nach seinem Berliner Kalendertag ist noch nicht
// geschehen und zählt nicht. Ohne Uhr gibt es keine Aussage, nie die Systemzeit.
function eigeneUeberweisung(beleg, profile, jetzt) {
  const kopf = typeof beleg === "string" ? ueberweisung(beleg) : beleg;
  const heute = jetzt == null ? null : require("./briefing-frische").berlinTagKey(jetzt);
  if (!kopf || !heute || require("./matching").profileZustaendigkeit(profile).ebene !== "bund") return null;
  const eigene = ausschussSchluessel(profile);
  const haupt = ausschussSchluessel({ committee: profile.committee, committees: profile.committees, ausschuesse: profile.ausschuesse });
  const ziel = kopf.ausschuesse.map(a => {
    const t = ZIEL.exec(a.trim()), key = t && committeeMatchKey(t[1]);
    return t && eigene.has(key) && !a.endsWith(OHNE_TAG) && istTag(t[3] || kopf.datum)
      ? { datum: t[3] || kopf.datum, ausschuss: t[1], ordentlich: haupt.has(key) } : null;
  }).filter(z => z && z.datum <= heute).sort((a, b) => b.datum.localeCompare(a.datum) || Number(b.ordentlich) - Number(a.ordentlich))[0];
  return ziel ? { ...ziel, satz: ueberweisungssatz(ziel.datum.split("-").reverse().join("."), ziel.ausschuss) } : null;
}
const ueberweisungssatz = (tag, ausschuss) => `Laut Bundestag wurde die Vorlage am ${tag} an den ${ausschuss} überwiesen.`;
// Ein gespeicherter Grund ohne den angehängten Überweisungssatz.
const ANGEHAENGT = new RegExp(" " + ueberweisungssatz("\\d{2}\\.\\d{2}\\.\\d{4}", ".+") + "$", "u");
const ohneUeberweisungssatz = grund => String(grund || "").replace(ANGEHAENGT, "");

function ohneUeberweisungstext(text) {
  return String(text || "").replace(MUSTER, (treffer) => treffer.startsWith(" — ") && treffer.endsWith(" — ") ? " — " : "");
}

const TITEL = /^(?:dr|prof|h|c|med|jur|phil|rer|nat|pol|habil|ing|dipl)$/;
const woerter = v => String(v || "").normalize("NFC").toLowerCase()
  .replace(/(\p{Ll}) ?- (?!und |oder |bzw)(?=\p{Ll})/gu, "$1").match(/[\p{L}\p{N}]+/gu) || [];
function namensschluessel(name) {
  const teile = woerter(name);
  while (teile.length > 2 && TITEL.test(teile[0])) teile.shift();
  return teile.length >= 2 ? teile.join(" ") : "";
}

// Steht dieses Dokument für das Mandat amtlich in Bezug: überwiesen an einen eigenen
// Ausschuss, oder die Person ist im Text der Drucksache genannt?
function auszugPasst(auszug, profile) {
  const text = String(auszug || "").replace(/\s+/g, " ");
  const kopf = MUSTER.exec(text);
  if (kopf) {
    const eigene = ausschussSchluessel(profile);
    if (kopf[2].split("; ").some(a => eigene.has(committeeMatchKey(a.replace(FEDERFUEHREND, "").trim())))) return true;
  }
  const name = namensschluessel(profile?.fullName);
  return Boolean(name) && (" " + woerter(text).join(" ") + " ").includes(" " + name + " ");
}

// DIP sucht Phrasen als „Nachname Vorname“. Bei mehrteiligen Namen ist die Grenze
// unbekannt, dann nur nach dem letzten Wort suchen und den vollen Namen hier prüfen.
function suchbegriff(name) {
  const teile = String(name).trim().split(/\s+/);
  while (teile.length > 2 && /\.$/.test(teile[0])) teile.shift();
  return teile.length === 2 ? `${teile[1]} ${teile[0]}` : teile[teile.length - 1];
}

// Name -> Personen-ID nur bei genau einem Mitglied des Bundestags dieser Wahlperiode.
function personenIds(namen, antwort, wahlperiode) {
  const ids = new Map(), wp = Number(wahlperiode);
  const vollstaendig = Number.isSafeInteger(antwort?.numFound) && antwort.numFound <= antwort.documents.length;
  if (!vollstaendig) return ids;
  const formen = p => [p, ...(Array.isArray(p.person_roles) ? p.person_roles : [])]
    .map(r => namensschluessel([r?.vorname, r?.namenszusatz, r?.nachname].filter(Boolean).join(" ")));
  const istMdb = p => p.funktion === "MdB" && (p.wahlperiode || []).includes(wp)
    || (Array.isArray(p.person_roles) ? p.person_roles : []).some(r => r?.funktion === "MdB" && (r.wahlperiode_nummer || []).includes(wp));
  for (const name of namen) {
    const key = namensschluessel(name);
    const treffer = key ? antwort.documents.filter(p => p && formen(p).includes(key)) : [];
    if (treffer.length === 1 && /^\d+$/.test(String(treffer[0].id)) && istMdb(treffer[0])) ids.set(name, String(treffer[0].id));
  }
  return ids;
}

// Personen-ID -> Drucksachennummern, jüngste zuerst. Wortmeldungen im Plenum verarbeitet dip-reden.js.
function aktivitaetsNummern(aktivitaeten, ids) {
  const erlaubt = new Set(ids), jePerson = new Map();
  for (const a of [...aktivitaeten].sort((x, y) => String(y?.datum).localeCompare(String(x?.datum)))) {
    const id = String(a?.person_id || "");
    if (!erlaubt.has(id)) continue;
    if (a.dokumentart !== "Drucksache") continue;
    const nummer = String(a.fundstelle?.dokumentnummer || "");
    if (!NUMMER.test(nummer)) continue;
    if (!jePerson.has(id)) jePerson.set(id, new Set());
    jePerson.get(id).add(nummer);
  }
  return jePerson;
}

module.exports = { ohneUeberweisungssatz, JE_PROFIL, UEBERWEISUNGEN_JE_PROFIL, KOPF, ausschussSchluessel, hatAusschuss, ueberweisungen, auswertbar, nummernFuerProfil, ausschussstand, ueberweisungstext, ueberweisung, eigeneUeberweisung, ohneUeberweisungstext,
  auszugPasst, namensschluessel, suchbegriff, personenIds, aktivitaetsNummern };
