"use strict";

// Ausschuss- und Personenbezug aus den DIP-Listen /vorgangsposition, /person und
// /aktivitaet. Rein: kein Netz, kein Speicher. Den Abruf führt dip.js.
//
// Die Überweisung steht mandatsneutral im Kopf des Auszugs (alle Ausschüsse, nie ein
// Profil). Der Personenbezug wird nur am amtlichen Text selbst wiedererkannt.
const { committeeMatchKey } = require("./matching");

const JE_PROFIL = 6; // zusätzliche Drucksachen je Profil und Bezugsart
const NUMMER = /^\d{1,2}\/\d{1,7}$/;
const KOPF = "Ausschussüberweisung laut DIP: ";
// Der Punkt am Ende ist nötig: Ohne Satzende verwirft die Rohablage lange Angaben.
const MUSTER = /(?:^| — )Ausschussüberweisung laut DIP: ([^—]*?)\.(?: — |$)/u;
const FEDERFUEHREND = " (federführend)";

const fachpakete = () => require("./quellenarchitektur/seeds/fach-parteiquellen");

// Eigene Ausschüsse zuerst, danach die Ausschüsse der Fachbereiche, die das Profil als
// Schwerpunkt nennt. Derselbe Fachbedarf bestimmt den Morgenbedarf (morgen-abdeckung.js).
function ausschussSchluessel(profile = {}) {
  const eigene = [profile.committee, ...(profile.committees || []), ...(profile.ausschuesse || []),
    ...(profile.deputyCommittees || []), ...(profile.stellvertretende_ausschuesse || [])].map(committeeMatchKey).filter(Boolean);
  const { FACHPAKETE, resolveFachpakete } = fachpakete();
  const bedarf = new Set(resolveFachpakete(profile));
  return new Set([...eigene, ...FACHPAKETE.filter(p => bedarf.has(p.key)).map(p => p.matchKey)]);
}

const hatAusschuss = profile => ausschussSchluessel(profile).size > 0;

const nameLesbar = v => typeof v === "string" && v.trim() && v.length <= 160 && !/[—;\u0000-\u001f]/u.test(v);

// Welche Drucksachen wurden wohin überwiesen? Die Nummer steht beim Beschluss
// („21/6133, 21/6668“) oder, bei Überweisung ohne Plenum, an der Drucksache selbst.
// Was sich nicht vollständig zuordnen lässt, bleibt benannt: `ohneNummerAn` je bekanntem
// Ausschuss, `nichtZuordenbar` als Zahl der Fälle, die jeden Ausschuss betreffen können.
function ueberweisungen(positionen) {
  const bekannt = new Set(fachpakete().FACHPAKETE.map(p => p.matchKey));
  const jeNummer = new Map(), ohneNummerAn = new Set();
  let ohneNummer = 0, nichtZuordenbar = 0;
  for (const p of positionen) {
    if (p?.zuordnung !== "BT") continue;
    const beschluesse = (Array.isArray(p.beschlussfassung) ? p.beschlussfassung : [])
      .filter(b => /überweis/iu.test(b?.beschlusstenor || ""));
    if (!Array.isArray(p.ueberweisung) || !p.ueberweisung.length) {
      // Überweisung beschlossen, aber kein Ausschuss genannt.
      if (beschluesse.length || (p.ueberweisung != null && !Array.isArray(p.ueberweisung))) nichtZuordenbar++;
      continue;
    }
    const lesbar = u => nameLesbar(u?.ausschuss) && typeof u.federfuehrung === "boolean";
    if (!p.ueberweisung.every(u => lesbar(u) && bekannt.has(committeeMatchKey(u.ausschuss)))) nichtZuordenbar++;
    const ziele = p.ueberweisung.filter(lesbar)
      .map(u => ({ ausschuss: u.ausschuss.trim(), federfuehrung: u.federfuehrung, datum: String(p.datum || "") }));
    let nummern = beschluesse.flatMap(b => String(b.dokumentnummer || "").split(/[,;]\s*/)).map(n => n.trim());
    if (!nummern.length && p.dokumentart === "Drucksache") nummern = [String(p.fundstelle?.dokumentnummer || "")];
    const gueltig = nummern.filter(n => NUMMER.test(n));
    if (!gueltig.length || gueltig.length < nummern.length) for (const z of ziele) ohneNummerAn.add(committeeMatchKey(z.ausschuss));
    if (!gueltig.length || !ziele.length) { ohneNummer++; continue; }
    for (const n of new Set(gueltig)) jeNummer.set(n, [...(jeNummer.get(n) || []), ...ziele]);
  }
  return { jeNummer, ohneNummer, ohneNummerAn, nichtZuordenbar };
}

// Passende Nummern eines Profils: zuerst je Ausschuss die jüngste Überweisung, damit ein
// stark beschäftigter Ausschuss keinen anderen verdrängt, danach alle übrigen nach Datum.
function nummernFuerProfil(jeNummer, profile) {
  const eigene = ausschussSchluessel(profile);
  const alle = [...jeNummer].map(([nummer, ziele]) => {
    const passend = ziele.filter(z => eigene.has(committeeMatchKey(z.ausschuss)));
    return { nummer, datum: passend.map(z => z.datum).sort().pop(), an: new Set(passend.map(z => committeeMatchKey(z.ausschuss))) };
  }).filter(e => e.datum !== undefined)
    .sort((a, b) => b.datum.localeCompare(a.datum) || b.nummer.localeCompare(a.nummer));
  const vorn = [];
  for (const key of eigene) {
    if (vorn.some(e => e.an.has(key))) continue;
    const juengste = alle.find(e => e.an.has(key));
    if (juengste) vorn.push(juengste);
  }
  return [...new Set([...vorn, ...alle])].map(e => e.nummer);
}

// Wie viele der überwiesenen Drucksachen liegen je verlangtem Ausschuss im Ergebnis? Belegt ist
// ein Ausschuss nur bei geliefert === ueberwiesen (auch 0 von 0). Eine Sammelvorlage zählt als
// eine Drucksache. Ohne vollständig gelesene, ganz zuordenbare Liste gibt es keine Zahl.
// Mandatsneutral: Ausschusskennungen, nie ein Profil.
function ausschussstand(profile, { jeNummer, ohneNummerAn, nichtZuordenbar }, vollstaendig, geliefert) {
  if (!vollstaendig || nichtZuordenbar) return [];
  const bedarf = new Set(profile.flatMap(p => [...ausschussSchluessel(p)]));
  return fachpakete().FACHPAKETE.filter(p => bedarf.has(p.matchKey) && !ohneNummerAn.has(p.matchKey)).map(p => {
    const nummern = [...jeNummer].filter(([, ziele]) => ziele.some(z => committeeMatchKey(z.ausschuss) === p.matchKey)).map(([n]) => n);
    return { ausschuss: p.ausschussKey, geliefert: nummern.filter(n => geliefert.has(n)).length, ueberwiesen: nummern.length };
  });
}

function ueberweisungstext(ziele) {
  const jeName = new Map();
  for (const z of ziele || []) jeName.set(z.ausschuss, Boolean(jeName.get(z.ausschuss)) || z.federfuehrung);
  if (!jeName.size) return "";
  return KOPF + [...jeName].sort((a, b) => Number(b[1]) - Number(a[1]) || a[0].localeCompare(b[0], "de"))
    .map(([name, feder]) => name + (feder ? FEDERFUEHREND : "")).join("; ") + ".";
}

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
    if (kopf[1].split("; ").some(a => eigene.has(committeeMatchKey(a.replace(FEDERFUEHREND, "").trim())))) return true;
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

module.exports = { JE_PROFIL, hatAusschuss, ueberweisungen, nummernFuerProfil, ausschussstand, ueberweisungstext, ohneUeberweisungstext,
  auszugPasst, namensschluessel, suchbegriff, personenIds, aktivitaetsNummern };
