"use strict";

// Nur vorhandene amtliche Belege lesen. Keine Abrufe, Auftraege, Modelle oder
// persoenlichen Termine. Eine Planung ist weder Beschluss noch Anwesenheitspflicht.
const E = require("./quellen-bundestag-termine");
const Q = require("./dip-quellfelder");
const LAENDER = require("./landesbelege-produkt");
const { committeeMatchKey } = require("./matching");
const namen = { "arbeit-soziales":"Arbeit und Soziales", "wirtschaft-energie":"Wirtschaft und Energie",
  "digitales-staatsmodernisierung":"Digitales und Staatsmodernisierung",
  "wahlpruefung-immunitaet-geschaeftsordnung":"Wahlprüfung, Immunität und Geschäftsordnung", auswaertiges:"Auswärtiges",
  "inneres-heimat":"Inneres", "sport-ehrenamt":"Sport und Ehrenamt", "recht-verbraucherschutz":"Recht und Verbraucherschutz",
  finanzen:"Finanzen", haushalt:"Haushalt", "landwirtschaft-ernaehrung-heimat":"Landwirtschaft, Ernährung und Heimat",
  verteidigung:"Verteidigung", "bildung-familie-senioren-frauen-jugend":"Bildung, Familie, Senioren, Frauen und Jugend",
  gesundheit:"Gesundheit", verkehr:"Verkehr",
  "umwelt-klimaschutz-naturschutz-nukleare-sicherheit":"Umwelt, Klimaschutz, Naturschutz und nukleare Sicherheit",
  "menschenrechte-humanitaere-hilfe":"Menschenrechte und humanitäre Hilfe",
  "forschung-technologie-raumfahrt":"Forschung, Technologie, Raumfahrt und Technikfolgenabschätzung",
  "wirtschaftliche-zusammenarbeit-entwicklung":"Wirtschaftliche Zusammenarbeit und Entwicklung",
  "europaeische-union":"Angelegenheiten der Europäischen Union", "kultur-medien":"Kultur und Medien", tourismus:"Tourismus",
  "wohnen-stadtentwicklung-bauwesen-kommunen":"Wohnen, Stadtentwicklung, Bauwesen und Kommunen" };
const RPC_QUELLEN = 5;
const list = v => Array.isArray(v) ? v : typeof v === "string" && v.trim() ? [v] : [];
function rolle(profile, q) {
  if (!/^bundestag$/i.test(String(profile?.parliamentType || profile?.politische_ebene || profile?.politicalLevel || ""))) return null;
  if (q.art !== "ausschuss") return "Bundestagsmandat";
  const key = committeeMatchKey(namen[q.key]);
  if (list(profile.committees || profile.ausschuesse || profile.committee).some(v => committeeMatchKey(v) === key)) return "Hauptausschuss";
  return list(profile.deputyCommittees || profile.stellvertretende_ausschuesse).some(v => committeeMatchKey(v) === key) ? "Stellvertretung" : null;
}
const nutzbar = q => E.nutzungsfreigabe(q);
function tag(now) { return require("./briefing-frische").berlinTagKey(new Date(now)); }
function pruefeProjektion(b) {
  if (!b || typeof b !== "object") return false;
  const { projektionsHash,rolle,aktuell,...basis } = b;
  return /^[a-f0-9]{64}$/.test(projektionsHash || "") && E.hash(basis) === projektionsHash
    && b.belegHash === E.hash([b.standHash,b.gelesenAm]) && Number.isFinite(Date.parse(b.gelesenAm));
}
function quellenAusgabebelege(kontext, profile, jetztMs) {
  return (kontext?.belege || []).filter(b => {
    const q = E.QUELLEN.find(q => q.id === b?.sourceId);
    const bezug = q && rolle(profile, q);
    const alter = jetztMs - Date.parse(b?.gelesenAm);
    return bezug && bezug === b.rolle && b.aktuell === true && nutzbar(q)
      && b.sourceUrl === q.url && alter >= 0 && alter <= 24 * 3600000 && pruefeProjektion(b);
  }).map(({ sourceId, belegHash, standHash, rolle }) => ({ sourceId, belegHash, standHash, rolle, aktuell: true }));
}
function drucksache(doc) {
  const q = Q.lese(doc);
  if (!q || q.dokumentart !== "Drucksache" || !q.vorgangsbezug?.length) return null;
  return drucksacheAusUrl(q.bindung.url);
}
function drucksacheAusUrl(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const m = /^\/btd\/(\d{2})\/(\d{3})\/(\d+)\.pdf$/.exec(u.pathname);
  if (!m || u.origin !== "https://dserver.bundestag.de" || u.username || u.password
      || u.search || u.hash || !m[3].startsWith(m[1])) return null;
  const nr = m[3].slice(m[1].length);
  return /^\d{5,7}$/.test(nr) && nr.startsWith(m[2]) && Number(nr) > 0 ? `${Number(m[1])}/${Number(nr)}` : null;
}
async function leseTerminKatalog(request, quellen) {
  const pfade = quellen.map(q => q.retrievalPathId);
  const select = "id,url,method,status,legacy_source_id,publisher_id,activation_mode,package_paths(package_id,source_packages(id,status))";
  const rows = await request(`/rest/v1/retrieval_paths?id=in.(${pfade.join(",")})&select=${select}`);
  if (!Array.isArray(rows) || rows.length > pfade.length) throw Error("termin-katalog-antwort");
  const packages = [], packagePaths = [];
  for (const row of rows) {
    if (!pfade.includes(row?.id) || !Array.isArray(row.package_paths)) throw Error("termin-katalog-antwort");
    for (const { package_id, source_packages: paket } of row.package_paths) {
      if (paket?.id !== package_id) continue;
      packages.push(paket);
      packagePaths.push({ package_id, retrieval_path_id: row.id });
    }
  }
  return { retrievalPaths: rows, packages, packagePaths };
}
async function leseStaende(deps = {}) {
  const now = deps.now?.() ?? Date.now();
  const qs = E.QUELLEN.filter(nutzbar);
  if (!qs.length) return [];
  const S = require("./storage"), request = deps.request || S.supabaseRequest;
  const storeId = deps.storeId || process.env.HELMUT_SUPABASE_STORE_ID || "main";
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(storeId) || storeId.includes("-p-")) return [];
  const leer = () => qs.map(q => ({ q, stand:null }));
  if (!deps.katalog && request === S.supabaseRequest && S.getStorageStatus().backend !== "supabase") return leer();
  let jeQuelle;
  try {
    const katalog = await (deps.katalog ? deps.katalog() : leseTerminKatalog(request, qs));
    const erlaubt = qs.filter(q => E.freigabe(q, katalog));
    if (!erlaubt.length) return leer();
    jeQuelle = new Map(erlaubt.map(q => [q.id, []]));
    // Die Datenbankfunktion nimmt höchstens fünf Quellen an und liefert sonst nichts, auch kein Plenum.
    const gruppen = [];
    for (let i = 0; i < erlaubt.length; i += RPC_QUELLEN) gruppen.push(erlaubt.slice(i, i + RPC_QUELLEN));
    const rows = (await Promise.all(gruppen.map(async gruppe => {
      const query = new URLSearchParams({ p_store_id: storeId, p_quellen: `{${gruppe.map(q => q.id).join(",")}}` });
      const teil = await request(`/rest/v1/rpc/helmut_bt_juengste_terminstaende?${query}`);
      if (!Array.isArray(teil) || teil.length > gruppe.length * 2
        || teil.some(row => !gruppe.some(q => q.id === row?.source_id))) throw Error("termin-antwort");
      return teil;
    }))).flat();
    for (const row of rows) {
      const gruppe = jeQuelle.get(row?.source_id);
      if (!gruppe) throw Error("termin-antwort");
      gruppe.push(row);
    }
  } catch { deps.meldeLeseluecke?.(); return leer(); }
  return qs.map(q => {
    try {
      const rows = (jeQuelle.get(q.id) || []).sort((a,b) => a.rang - b.rang);
      if (rows.length > 2 || rows.some((row, i) => row.rang !== i + 1)) throw Error("antwort");
      const checked = rows.map(r => {
        if (Buffer.byteLength(JSON.stringify(r.data)) > 512*1024) throw Error("groesse");
        const s = E.leseStand(r.data);
        if (s.sourceId !== q.id || r.id !== `${storeId}-bt-terminstand-${s.belegHash}`
          || Date.parse(s.retrievedAt) > now || s.documents.some(d =>
            d.publishedDay && d.publishedDay > tag(now) || d.versionDay && d.versionDay > tag(now))) throw Error("bindung");
        return s;
      });
      if (checked.length === 2 && (checked[0].retrievedAt < checked[1].retrievedAt
        || checked[0].retrievedAt === checked[1].retrievedAt && checked[0].standHash !== checked[1].standHash)) throw Error("zeitkonflikt");
      return { q, stand:checked[0] || null };
    } catch { return { q, stand:null }; }
  });
}
function plenarTermine(stand, nummer) {
  const dokumente = stand.documents || [];
  return dokumente.filter(d => E.plenarEinzeltagesordnung(d.url) && !d.conflicts.length
    && d.meetings.length === 1 && d.references.includes(nummer)).flatMap(d => {
    const [sitzung] = d.meetings;
    // Eine spätere Fassung oder eine Verlegung zur selben Sitzungsnummer
    // nimmt dem alten Original die Aussagekraft. Gleichrangige Einzelfassungen
    // dürfen einander ebenfalls nicht widersprechen.
    const andere = dokumente.filter(o => o !== d && (o.listedMeeting === sitzung.number
      || o.meetings.some(m => m.number === sitzung.number)));
    if (andere.some(o => !o.versionDay || o.versionDay > d.versionDay
      || (o.versionDay === d.versionDay && (E.plenarEinzeltagesordnung(o.url)
        || !o.references.includes(nummer) || o.conflicts.length))
      || o.meetings.some(m => m.number === sitzung.number && (m.day !== sitzung.day || m.startsAt !== sitzung.startsAt)))) return [];
    return [{ nummer: sitzung.number, beginn: sitzung.startsAt, url: d.url, hash: d.byteHash }];
  });
}
// Eine Anhörung nennt ihre Drucksachen teils ohne Tagesordnungspunkte. Eindeutig ist das nur, wenn die Sitzung genau eine
// unveränderte Fassung hat und keine andere Fassung oder Sitzung dieselbe Sitzungsnummer trägt.
function sitzungenOhneTop(s, nummer) {
  return s.documents.flatMap(d => {
    const [sitzung] = d.meetings || [];
    if (d.tops?.length || d.beginnLautListe || d.meetings?.length !== 1 || d.conflicts.length || d.revision !== 0 || d.changeKind !== "grundfassung"
      || !d.publishedDay || !d.references.includes(nummer)) return [];
    const gleiche = s.meetings.filter(m => m.key.startsWith(`${sitzung.number}|`));
    if (gleiche.length !== 1 || gleiche[0].state !== "geplant" || gleiche[0].documents.length !== 1
      || s.documents.some(o => o !== d && (o.listedMeeting === sitzung.number || o.meetings.some(m => m.number === sitzung.number)))) return [];
    return [{ nummer: sitzung.number, beginn: sitzung.startsAt, url: d.url, hash: d.byteHash }];
  });
}
// Die Uhrzeit einer Sitzung gilt nur, wenn jede Abweichung zwischen ihren Fassungen ausdrücklich erklärt ist: Der Satz zum neuen Beginn
// schließt genau an die vorige Fassung an. Auch eine abweichende Uhrzeit in der amtlichen Liste muss am Ende dieselbe sein.
function beginnGeklaert(s, m) {
  const fassungen = m.documents.map(d => s.documents.find(o => o.url === d.url && o.byteHash === d.byteHash));
  const beginn = fassungen.map(d => d.meetings.find(x => x.day === m.key.split("|")[1])?.startsAt);
  return fassungen.every((d, i) => (i ? (d.beginnVorher || beginn[i]) === beginn[i - 1] : !d.beginnVorher)
    && (!d.beginnLautListe || d.beginnLautListe === beginn.at(-1)));
}
// Die amtliche Liste nennt für eine Komplettdatei mehrere Sitzungen („110. - 112. Sitzung“), der gespeicherte Stand führt ihre Tage deshalb
// alle unter der letzten Nummer. Hier zählt je Tag die Nummer aus dem Dokument selbst. Ist sie nicht eindeutig, bleibt die Sitzung ungeklärt.
// Der Speicherstand bleibt unverändert, damit ältere und neuere Fassungen der App ihn lesen können.
function plenarsitzungen(s) {
  const jeTag = new Map(), ohneTag = [];
  for (const m of s.meetings) {
    const [, tagDerSitzung] = /^\d+\|(\d{4}-\d{2}-\d{2})$/.exec(m.key) || [];
    if (!tagDerSitzung) { ohneTag.push(m); continue; }
    const gelesen = m.documents.flatMap(d => {
      const original = s.documents.find(o => o.url === d.url && o.byteHash === d.byteHash);
      // Nennt die Liste eine Sitzung, die im Dokument gar nicht vorkommt, ist die Zuordnung offen.
      const passt = !original?.listedMeeting || original.meetings.some(x => x.number === original.listedMeeting);
      return (original?.meetings || []).filter(x => x.day === tagDerSitzung).map(x => passt ? x.number : null);
    });
    if (!jeTag.has(tagDerSitzung)) jeTag.set(tagDerSitzung, []);
    jeTag.get(tagDerSitzung).push({ m, nummern: gelesen });
  }
  return ohneTag.concat([...jeTag].map(([tagDerSitzung, zeilen]) => {
    const nummern = [...new Set(zeilen.flatMap(z => z.nummern))];
    const beginn = new Set(zeilen.map(z => z.m.startsAt)), eindeutig = nummern.length === 1 && nummern[0] !== null;
    const konflikte = [...new Set([...zeilen.flatMap(z => z.m.conflicts), ...(eindeutig ? [] : ["sitzungsnummer-widerspruch"]),
      ...(beginn.size > 1 ? ["sitzungszeit-widerspruch"] : [])])];
    return { ...zeilen[0].m, key: `${eindeutig ? nummern[0] : "offen"}|${tagDerSitzung}`, documents: zeilen.flatMap(z => z.m.documents), conflicts: konflikte,
      tops: konflikte.length ? [] : zeilen.flatMap(z => z.m.tops), topVersions: zeilen.flatMap(z => z.m.topVersions),
      startsAt: konflikte.length ? null : zeilen[0].m.startsAt, state: konflikte.length ? "ungeklaert" : zeilen[0].m.state,
      visibility: new Set(zeilen.map(z => z.m.visibility)).size === 1 ? zeilen[0].m.visibility : "unbekannt" };
  }));
}
function projektion(q, s, now, nummer = null) {
  const aktuell = now - Date.parse(s.retrievedAt) >= 0 && now - Date.parse(s.retrievedAt) <= 24*3600000;
  const datum = tag(now), original = s.documents.filter(d => !nummer || d.references?.includes(nummer));
  if (nummer && !original.length) return null;
  const termine = q.art === "kalender" ? s.documents.flatMap(d => d.events)
    .filter(e => e.endDayExclusive > datum).sort((a,b) => a.startDay.localeCompare(b.startDay)).slice(0,3)
    .map(e => ({ von:e.startDay,bisExklusiv:e.endDayExclusive,status:e.status,ganztags:true })) : [];
  const meetings = (q.art === "plenum" ? plenarsitzungen(s) : s.meetings).filter(m => !nummer || m.topVersions.some(t => t.references.includes(nummer))
    || q.art === "plenum" && m.documents.some(d => original.some(o => o.url === d.url && o.byteHash === d.byteHash)));
  const sitzungen = meetings.slice(0,12).map(m => {
    // Eine Verlegung kann in einer Fassung ohne die bisherige Drucksache stehen.
    const [, sitzungsnummer] = /^(\d+)\|/.exec(m.key) || [];
    const letzter = m.documents.at(-1);
    const letzteFassung = s.documents.find(d => d.url === letzter.url && d.byteHash === letzter.byteHash);
    const tagKonflikt = q.art === "ausschuss" && sitzungsnummer && (
      s.meetings.some(andere => andere.key !== m.key && andere.key.startsWith(`${sitzungsnummer}|`))
      || s.documents.some(d => d.conflicts.includes("sitzung-nicht-eindeutig-gelesen")
        && (d.listedMeeting === sitzungsnummer || d.meetings.some(sitzung => sitzung.number === sitzungsnummer))
        && (d.conflicts.includes("fassungsnummer-widerspruch") || d.revision >= letzter.revision
          || !d.publishedDay || !letzteFassung?.publishedDay
          || d.publishedDay > letzteFassung.publishedDay
          || !d.versionDay || !letzteFassung?.versionDay || d.versionDay > letzteFassung.versionDay)));
    const zeitKonflikt = q.art === "ausschuss" && !beginnGeklaert(s, m);
    const ungeklaert = tagKonflikt || zeitKonflikt;
    // Nennt eine spätere Fassung denselben Tagesordnungspunkt ohne diese Drucksache, gilt die frühere Angabe nicht mehr.
    const ersetzt = t => nummer && t.references.length && m.tops.some(n => n.number === t.number && n.revision > t.revision && !n.references.includes(nummer));
    // Ein geänderter Beginn steht nur in der neuesten Fassung. Sie belegt die Uhrzeit, die Tagesordnung den Punkt.
    const neuerBeginn = q.art === "ausschuss" && nummer && !ungeklaert && m.startsAt && letzteFassung?.publishedDay
      && letzteFassung.meetings.some(x => `${x.number}|${x.day}` === m.key && x.startsAt === m.startsAt)
      && m.tops.some(t => t.references.includes(nummer) && s.documents.find(d => d.url === t.sourceUrl && d.byteHash === t.byteHash)
        ?.meetings.every(x => x.startsAt !== m.startsAt));
    return { kennung:m.key,stand:ungeklaert ? "ungeklaert" : m.state,
      beginn:ungeklaert ? null : m.startsAt,oeffentlichkeit:m.visibility,
      konflikte:[...new Set([...m.conflicts,...(tagKonflikt ? ["sitzungstag-widerspruch"] : []),...(zeitKonflikt ? ["sitzungszeit-widerspruch"] : [])])],
      tops:(ungeklaert ? [] : m.tops).filter(t => !nummer || t.references.includes(nummer) && !ersetzt(t)).slice(0,8).map(t => ({ nummer:t.number,
        originalUrl:t.sourceUrl,byteHash:t.byteHash,fristen:(!nummer || t.references.length === 1 ? t.deadlines : []).map(f => ({ art:f.kind,tag:f.day,
          zeitpunkt:f.at,zeitzone:f.timezone,status:f.day < datum ? "abgelaufen" : !aktuell ? "unbestaetigt" : "geplant" })) })),
      ...(neuerBeginn ? { beginnOriginal:{ url:letzteFassung.url,hash:letzteFassung.byteHash } } : {}) };
  });
  const ohneTop = q.art === "ausschuss" && nummer ? sitzungenOhneTop(s, nummer) : [];
  const base = { version:1,sourceId:q.id,name:namen[q.key] || (q.art === "plenum" ? "Plenum" : "Sitzungswochen"),
    art:q.art,sourceUrl:q.url,standHash:s.standHash,belegHash:s.belegHash,gelesenAm:s.retrievedAt,
    aktuell,coverage:"partial",dokumentnummer:nummer,
    sitzungszuordnung:q.art === "ausschuss" ? "amtlicher Ausschussstand" : q.art === "plenum" ? "unbekannt" : "sitzungswochen",
    originale:original.map(d => ({ url:d.url,hash:d.byteHash,veroeffentlicht:d.publishedDay, fassungsdatum:d.versionDay || null,
      sitzungen:(d.meetings || []).map(m => ({ nummer:m.number,tag:m.day,beginn:m.startsAt })) })),
    sitzungen,termine,folgestand:"unbekannt",anwesenheitspflicht:false,beschluss:false,
    ...(q.art === "plenum" && nummer ? { plenarTermine: plenarTermine(s, nummer) } : {}),
    ...(ohneTop.length ? { sitzungenOhneTop: ohneTop } : {}) };
  const { aktuell:_,...basis } = base;
  return { ...base,projektionsHash:E.hash(basis) };
}
async function mitGespeichertenStaenden(docs, deps = {}) {
  if (!Array.isArray(docs) || !docs.some(drucksache)) return docs;
  const staende = await (deps.leseParlamentsStaende?.() || leseStaende(deps)), now = deps.now?.() ?? Date.now();
  if (!staende.length) return docs;
  return docs.map(d => {
    const nr = drucksache(d);
    if (!nr) return d;
    return { ...d,parlamentsOriginalbelege:staende.filter(r => r.stand && r.q.art !== "kalender")
      .map(r => projektion(r.q,r.stand,now,nr)).filter(Boolean) };
  });
}
// Nur unveränderte Belege genau dieser Drucksache, aus Gremien dieses Mandats.
function mandatsbelege(belege, nr, profile, now) {
  return (Array.isArray(belege) ? belege : []).flatMap(b => {
    const q = E.QUELLEN.find(q => q.id === b.sourceId), r = q && rolle(profile,q);
    if (!r || !nutzbar(q) || !pruefeProjektion(b) || !nr || nr !== b.dokumentnummer || b.sourceUrl !== q.url
      || Date.parse(b.gelesenAm) > new Date(now).getTime()) return [];
    const aktuell = new Date(now).getTime()-Date.parse(b.gelesenAm) <= 24*3600000;
    const next = { ...b,rolle:r,aktuell,sitzungen:b.sitzungen.map(m => ({ ...m,tops:m.tops.map(t => ({ ...t,
      fristen:t.fristen.map(f => ({ ...f,status:f.tag < tag(now) ? "abgelaufen" : aktuell ? "geplant" : "unbestaetigt" })) })) })) };
    const { projektionsHash,rolle:profilRolle,aktuell:_,...basis } = next;
    next.projektionsHash = E.hash(basis);
    return [next];
  });
}
// Belege einer Drucksache direkt aus den gespeicherten Terminständen.
const standbelege = (staende, nr, profile, now) => mandatsbelege((staende || []).filter(r => r.stand && r.q.art !== "kalender")
  .map(r => projektion(r.q,r.stand,new Date(now).getTime(),nr)).filter(Boolean), nr, profile, now);
function fuerMandat(sources, profile, now = new Date()) {
  return Object.fromEntries(Object.entries(sources || {}).map(([id,docs]) => [id,(Array.isArray(docs) ? docs : []).map(d => {
    if (!d || typeof d !== "object") return d;
    const { parlamentsBelege,parlamentsDokumentUrl,...clean } = d;
    const nr = drucksache(d);
    const belege = mandatsbelege(d.parlamentsOriginalbelege, nr, profile, now);
    return belege.length ? { ...clean,parlamentsBelege:belege,parlamentsDokumentUrl:Q.lese(d).bindung.url } : clean;
  })]));
}
function anzeige(doc, url) {
  const aktivitaet = Q.fraktionsaktivitaet(doc, url);
  const nr = drucksache(doc);
  const belege = (Array.isArray(doc?.parlamentsBelege) ? doc.parlamentsBelege : []).filter(b => {
    const q = E.QUELLEN.find(q => q.id === b.sourceId);
    return q && nutzbar(q) && pruefeProjektion(b) && b.dokumentnummer === nr
      && ["Hauptausschuss","Stellvertretung","Bundestagsmandat"].includes(b.rolle);
  });
  return {
    ...(aktivitaet ? { dipFraktionsaktivitaet: aktivitaet } : {}),
    ...(nr && url === doc.parlamentsDokumentUrl && belege.length ? { parlamentsBelege:belege,parlamentsDokumentUrl:url } : {})
  };
}
// Künftige Sitzungen, in denen die Drucksache in genau einem gültigen Tagesordnungspunkt steht.
function ausschussSitzungen(b, jetzt) {
  return b.sitzungen.flatMap(s => {
    if (s.stand !== "geplant" || s.konflikte.length || !(Date.parse(s.beginn) > jetzt) || s.tops.length !== 1) return [];
    const [top] = s.tops;
    const original = b.originale.find(o => o.url === top.originalUrl && o.hash === top.byteHash
      && o.veroeffentlicht && o.sitzungen.some(m => (m.beginn === s.beginn || s.beginnOriginal) && `${m.nummer}|${m.tag}` === s.kennung));
    return original ? [{ sitzung: s, top, original }] : [];
  });
}
// Dasselbe für Plenum und Sitzungen ohne Tagesordnungspunkte: Beginn und Original müssen zusammengehören.
function sitzungenMitOriginal(b, liste, jetzt) {
  return (liste || []).filter(s => Date.parse(s.beginn) > jetzt && b.originale.some(o => o.url === s.url && o.hash === s.hash
    && o.sitzungen.some(m => m.nummer === s.nummer && m.beginn === s.beginn)));
}
function terminAnlaesse(doc, profile, now) {
  if (!doc?.parlamentsOriginalbelege?.length) return [];
  const dip = Q.lese(doc), jetzt = new Date(now).getTime();
  if (dip?.vorgangsbezug?.length !== 1 || !doc.id || !Number.isFinite(jetzt)) return [];
  const heute = tag(jetzt), horizont = Date.parse(heute) + 7 * 864e5;
  const imFenster = t => t >= heute && Date.parse(t) <= horizont;
  const datumsanzeige = new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Berlin" });
  const { v: [gebunden] } = fuerMandat({ v: [doc] }, profile, now);
  const belege = (gebunden.parlamentsBelege || []).filter(b => b.aktuell);
  const ausschuss = belege.filter(b => b.art === "ausschuss").flatMap(b =>
    ausschussSitzungen(b, jetzt).filter(x => !x.sitzung.beginnOriginal).flatMap(({ sitzung: s, top, original }) => {
      const beginn = Date.parse(s.beginn);
      if (!imFenster(tag(beginn)) || top.fristen.length > 1) return [];
      const f = top.fristen[0], schluss = Date.parse(f?.zeitpunkt);
      const offen = f && f.status === "geplant" && imFenster(f.tag) && f.tag <= tag(beginn)
        && (f.zeitpunkt ? schluss > jetzt && schluss <= beginn && tag(schluss) === f.tag : f.tag > heute);
      const frist = offen ? f : null;
      const termin = frist?.tag || tag(beginn), zeitpunkt = frist ? frist.zeitpunkt : s.beginn;
      const art = frist ? (termin === heute ? "heutige-frist" : "kommende-frist") : "bevorstehender-schritt";
      const fristart = frist?.art === "Stellungnahmen bis:" ? "Stellungnahmefrist" : "Votenfrist";
      const zeit = zeitpunkt ? datumsanzeige.format(new Date(zeitpunkt)) + " Uhr" : termin.split("-").reverse().join(".");
      const text = `${b.name}, ${top.nummer === "einzig" ? "einziger TOP" : `TOP ${top.nummer}`}, Drucksache ${b.dokumentnummer}. `
        + `${frist ? fristart : "Geplanter Sitzungsbeginn"} am ${zeit}.`;
      const satz = b.rolle === "Hauptausschuss" ? `Der TOP betrifft Ihren Hauptausschuss ${b.name}.`
        : `Der TOP betrifft Ihre Stellvertretung im Ausschuss ${b.name}.`;
      return [{ art, termin, documentIds: [doc.id], text: `${satz} ${text}`,
        recommendation: "Prüfen Sie die Drucksache und halten Sie die offenen Fragen für die Ausschussvorbereitung fest.",
        beleg: { documentId: doc.id, url: dip.bindung.url, publishedAt: doc.published_at, text,
          terminOriginal: { url: original.url, byteHash: original.hash, standHash: b.standHash,
            dipVorgangId: dip.vorgangsbezug[0].id, zeitpunkt } },
        profilbezug: { satz, belege: [{ art: b.rolle === "Hauptausschuss" ? "haupt" : "stellvertretung", text: satz }] } }];
    }));
  const P = require("./lage-profilbezug");
  const bezug = P.ausBelegen(P.bewerte({ headline: dip.originaltitel, best_source_url: dip.bindung.url }, profile).belege.filter(b =>
    ["haupt", "stellvertretung", "aufgabe", "fachgebiet", "thema"].includes(b.art)), profile).erklaerung;
  const plenum = bezug ? belege.filter(b => b.art === "plenum").flatMap(b => sitzungenMitOriginal(b, b.plenarTermine, jetzt).flatMap(s => {
    const termin = tag(Date.parse(s.beginn));
    if (!imFenster(termin)) return [];
    const text = `Die amtliche Tagesordnung der ${s.nummer}. Sitzung führt die Drucksache ${b.dokumentnummer}.`;
    return [{ art: "bevorstehender-schritt", termin, documentIds: [doc.id], text: `${bezug.satz} ${text}`,
      recommendation: "Prüfen Sie die Vorlage vor der Plenarsitzung und halten Sie die offenen Fragen für Ihre parlamentarische Arbeit fest.",
      beleg: { documentId: doc.id, url: dip.bindung.url, publishedAt: doc.published_at, text,
        terminOriginal: { url: s.url, byteHash: s.hash, standHash: b.standHash,
          dipVorgangId: dip.vorgangsbezug[0].id, zeitpunkt: s.beginn } }, profilbezug: bezug }];
  })) : [];
  return [...ausschuss, ...plenum].sort((a, b) => a.termin.localeCompare(b.termin)
    || (Date.parse(a.beleg.terminOriginal.zeitpunkt) || Infinity) - (Date.parse(b.beleg.terminOriginal.zeitpunkt) || Infinity));
}
const brauchtStaende = profile => E.QUELLEN.some(q => rolle(profile,q) && nutzbar(q));
async function leseKontext(profile, deps = {}) {
  if (!brauchtStaende(profile)) return null;
  const now = deps.now?.() ?? Date.now(), staende = await (deps.leseParlamentsStaende?.() || leseStaende(deps));
  const belege = staende.flatMap(({q,stand}) => {
    const r = rolle(profile,q);
    return r ? [{ ...(stand ? projektion(q,stand,now) : { sourceId:q.id,name:namen[q.key]||q.art,
      art:q.art,sourceUrl:q.url,aktuell:false,sitzungen:[],termine:[],originale:[],gelesenAm:null }),rolle:r }] : [];
  });
  return { version:1,coverage:"partial",belege,hinweis:"Planungsangaben; Durchführung, Beschlüsse und spätere Änderungen sind nicht bestätigt. Kein persönlicher Anwesenheits- oder Handlungsauftrag." };
}
async function leseHavelStaende(politicianId, storage) {
  const tenantId = require("./storage").assertTenant(politicianId, "leseHavelStaende");
  if (typeof storage.supabaseRequest !== "function") return [];
  const session = require("./op03-runtime").currentSession();
  if (session) {
    if (!session.mandates.includes(tenantId)) return [];
    return storage.supabaseRequest("/rest/v1/rpc/op03_havel_amtsblattstaende", {
      method: "POST", body: JSON.stringify({ p_mandate_id: tenantId })
    });
  }
  const select = "id,url,canonical_url,source_id,source_type,content_hash,landes_havel_amtsblatt:raw->helmutBrandenburgHavelAmtsblatt";
  return storage.supabaseRequest("/rest/v1/raw_documents?source_id=eq.bb-havel-amtsblatt"
    + "&select=" + select + "&order=retrieved_at.desc.nullslast,id.asc&limit=2");
}

async function leseBerlinerHauptausschuss(politicianId, storage) {
  const tenantId = require("./storage").assertTenant(politicianId, "leseBerlinerHauptausschuss");
  if (typeof storage.supabaseRequest !== "function") return [];
  const session = require("./op03-runtime").currentSession();
  if (session) {
    if (!session.mandates.includes(tenantId)) return [];
    return storage.supabaseRequest("/rest/v1/rpc/op03_berlin_hauptausschuss_verlaeufe", {
      method: "POST", body: JSON.stringify({ p_mandate_id: tenantId })
    });
  }
  const { SOURCE_ID, URL, ROHFELD } = require("./berlin-hauptausschuss-verlauf");
  const select = "id,url,canonical_url,source_id,source_name,source_type,document_type,link_type,title,wahlperiode,published_at,retrieved_at,content_hash,stand:raw->" + ROHFELD;
  const rows = await storage.supabaseRequest("/rest/v1/raw_documents?source_id=eq." + SOURCE_ID
    + "&url=eq." + encodeURIComponent(URL) + "&select=" + select + "&order=retrieved_at.desc.nullslast,id.asc&limit=2");
  if (!Array.isArray(rows) || rows.length > 2) return [];
  return rows.map(({ stand, ...row }) => ({ ...row, raw: { [ROHFELD]: stand } }));
}

async function lesePardokStaende(politicianId, storage) {
  const tenantId = require("./storage").assertTenant(politicianId, "lesePardokStaende");
  if (typeof storage.supabaseRequest !== "function") return [];
  const session = require("./op03-runtime").currentSession();
  if (session) {
    if (!session.mandates.includes(tenantId)) return [];
    return storage.supabaseRequest("/rest/v1/rpc/op03_berlin_pardok_serienstaende", {
      method: "POST", body: JSON.stringify({ p_mandate_id: tenantId })
    });
  }
  const { QUELLEN, ROHFELD } = require("./berlin-pardok-serienstand");
  const select = "id,url,canonical_url,source_id,source_name,source_type,document_type,link_type,title,wahlperiode,published_at,retrieved_at,content_hash,stand:raw->" + ROHFELD;
  const zeilen = await Promise.all(QUELLEN.map(q => storage.supabaseRequest("/rest/v1/raw_documents?source_id=eq." + q.id
    + "&url=eq." + encodeURIComponent(q.url) + "&select=" + select
    + "&order=retrieved_at.desc.nullslast,id.asc&limit=2")));
  if (zeilen.some(gruppe => !Array.isArray(gruppe) || gruppe.length > 2)) return [];
  return zeilen.flat().map(({ stand, ...zeile }) => ({ ...zeile, raw: { [ROHFELD]: stand } }));
}

async function leseWp8Staende(politicianId, storage) {
  const tenantId = require("./storage").assertTenant(politicianId, "leseWp8Staende");
  if (typeof storage.supabaseRequest !== "function") return [];
  const session = require("./op03-runtime").currentSession();
  if (session) {
    if (!session.mandates.includes(tenantId)) return [];
    return storage.supabaseRequest("/rest/v1/rpc/op03_brandenburg_wp8_serienstaende", {
      method: "POST", body: JSON.stringify({ p_mandate_id: tenantId })
    });
  }
  const { SOURCE_ID, URL, ROHFELD } = require("./brandenburg-wp8-serienstand");
  const select = "id,url,canonical_url,source_id,source_name,source_type,document_type,link_type,title,wahlperiode,published_at,retrieved_at,content_hash,stand:raw->" + ROHFELD;
  const zeilen = await storage.supabaseRequest("/rest/v1/raw_documents?source_id=eq." + SOURCE_ID
    + "&url=eq." + encodeURIComponent(URL) + "&select=" + select + "&order=retrieved_at.desc.nullslast,id.asc&limit=2");
  return Array.isArray(zeilen) ? zeilen.map(({ stand, ...zeile }) => ({ ...zeile, raw: { [ROHFELD]: stand } })) : [];
}

async function leseAbstimmungsstaende(politicianId, now, storage) {
  const tenantId = require("./storage").assertTenant(politicianId, "leseAbstimmungsstaende");
  if (typeof storage.supabaseRequest !== "function") return [];
  const A = require("./bundestag-abstimmungslisten");
  const session = require("./op03-runtime").currentSession();
  let zeilen;
  if (session) {
    if (!session.mandates.includes(tenantId)) return [];
    zeilen = await storage.supabaseRequest("/rest/v1/rpc/op03_bundestag_abstimmungsstaende", {
      method: "POST", body: JSON.stringify({ p_mandate_id: tenantId })
    });
  } else {
    const select = "id,url,canonical_url,source_id,source_name,source_type,document_type,link_type,title,wahlperiode,published_at,retrieved_at,content_hash,stand:raw->" + A.ROHFELD;
    const rows = await storage.supabaseRequest("/rest/v1/raw_documents?source_id=eq." + A.SOURCE_ID
      + "&url=eq." + encodeURIComponent(A.LISTEN_URL) + "&select=" + select + "&order=retrieved_at.desc.nullslast,id.asc&limit=2");
    if (!Array.isArray(rows)) return [];
    zeilen = rows.map(({ stand, ...zeile }) => ({ ...zeile, raw: { [A.ROHFELD]: stand } }));
  }
  if (!Array.isArray(zeilen) || zeilen.length > 2) return [];
  const staende = zeilen.map(A.leseAbstimmungsstand);
  if (staende.some(s => !s || Date.parse(s.abgerufenAm) > now)) return [];
  staende.sort((a, b) => b.abgerufenAm.localeCompare(a.abgerufenAm));
  const [stand, vorher] = staende;
  if (!stand || now - Date.parse(stand.abgerufenAm) > 48 * 3600000
      || (vorher && stand.abgerufenAm === vorher.abgerufenAm && stand.belegHash !== vorher.belegHash)) return [];
  return stand.abstimmungen;
}

function abstimmungenZuDrucksache(doc, url, abstimmungen, dipMandatsgebunden) {
  if (!abstimmungen.length) return [];
  const diptagesbeleg = dipMandatsgebunden
    ? doc.source_id === "dip" && doc.url === url && (!doc.canonical_url || doc.canonical_url === url)
      && /^[a-f0-9]{64}$/.test(doc.dip_hash || "") && /^\d{4}-\d{2}-\d{2}$/.test(doc.dip_tag || "") && doc.dip_tag
    : Q.lese(doc)?.datum;
  const nummer = diptagesbeleg && (dipMandatsgebunden ? drucksacheAusUrl(url) : drucksache(doc));
  if (!nummer) return [];
  return abstimmungen.flatMap(a => {
    if (a.datum < diptagesbeleg) return [];
    const drs = a.drucksachen.find(d => d.nummer === nummer);
    if (!drs) return [];
    return [{ dokumentUrl: url, dokumentnummer: nummer, buchstabe: drs.buchstabe || null, datum: a.datum,
      originalUrl: a.originalUrl, abstimmungsnummer: a.abstimmungsnummer, sitzung: a.sitzung, stimmen: a.stimmen }];
  }).slice(0, 3);
}

async function ergaenzeAusgabe(briefing, profile, deps = {}) {
  if (!briefing || typeof briefing !== "object") return briefing;
  const kartenbeleg = require("./lage-kartenbeleg");
  const land = LAENDER.profilLand(profile);
  const sichtbareLandesOriginale = LAENDER.sichtbareOriginale(briefing, land);
  const hatDipQuelle = value => value && typeof value === "object" && (
    (value.parlamentsKontext && value.parlamentsKontext.ebene !== "land") || value.parlamentsBelege || value.dipFraktionsaktivitaet
    || value.dipBeratungsstaende || value.dipAbstimmungen ||
    (value.name || value.sourceName) && /^https:\/\/dserver\.bundestag\.de\//.test(value.sourceUrl || value.url || "")
    || Object.values(value).some(v => v && typeof v === "object" && hatDipQuelle(v)));
  const bundesbeleg = hatDipQuelle(briefing) || E.QUELLEN.some(q => rolle(profile,q) && nutzbar(q))
    || (briefing.lageBriefing?.vorgaenge || []).some(kartenbeleg.hatGroessenordnung);
  const storage = deps.storage || require("./storage");
  let berlinerKalender = [];
  if (land === "berlin" && briefing.lageBriefing && typeof storage.getBerlinSitzungsstaende === "function") {
    try { berlinerKalender = await storage.getBerlinSitzungsstaende(profile.id); } catch { /* Kein belegter Kalenderstand. */ }
  }
  let verlaufZeilen = [];
  if (berlinerKalender?.length && LAENDER.hatBerlinerHauptausschuss(profile)) {
    try { verlaufZeilen = await leseBerlinerHauptausschuss(profile.id, storage); } catch { /* Kein belegter Sitzungsverlauf. */ }
  }
  let pardokZeilen = [];
  if (land === "berlin" && briefing.lageBriefing) {
    try { pardokZeilen = await lesePardokStaende(profile.id, storage); } catch { /* Kein belegter PARDOK-Serienstand. */ }
  }
  let wp8Zeilen = [];
  if (land === "brandenburg" && briefing.lageBriefing
      && require("./landesfakten-abruf").serienProfilGeeignet("bb-plenum", profile)) {
    try { wp8Zeilen = await leseWp8Staende(profile.id, storage); } catch { /* Kein belegter WP8-Serienstand. */ }
  }
  let havelZeilen = [];
  if (land === "brandenburg" && briefing.lageBriefing
      && require("./quellenarchitektur/regionaler-profilbezug").hatHavelMandatsbezug(profile)) {
    try { havelZeilen = await leseHavelStaende(profile.id, storage); } catch { /* Kein belegter Amtsblattstand. */ }
  }
  if (!bundesbeleg && !sichtbareLandesOriginale.size && !berlinerKalender?.length && !havelZeilen?.length && !pardokZeilen?.length && !wp8Zeilen?.length && !verlaufZeilen?.length
      && briefing.lageBriefing?.parlamentsKontext?.ebene !== "land") return briefing;
  const out = structuredClone(briefing), now = new Date(deps.now?.() ?? Date.now());
  if (out.lageBriefing) delete out.lageBriefing.parlamentsKontext;
  let staende;
  const leseStaendeEinmal = () => staende ??= deps.leseParlamentsStaende?.() || leseStaende(deps);
  const kontext = await leseKontext(profile,{ ...deps,leseParlamentsStaende:leseStaendeEinmal });
  await require("./briefing-amtlicher-termin").aktualisiere(out, profile, now, leseStaendeEinmal);
  if (kontext) out.lageBriefing = { ...(out.lageBriefing || {}),parlamentsKontext:kontext };
  const state = briefing.currentHelmutState || {}, radar = briefing.currentRadarState || {};
  const idsSet = require("./tagespaket-auslieferung").vorgangIds({ lage:briefing.lageBriefing,
    briefing:state,radar:radar.anzeige || radar });
  // Helmut-Items tragen die interne Kennung auch als id. Verdeckte globale
  // Altitems/Paketabhaengigkeiten sind keine sichtbare Quellenanfrage.
  for (const item of [state.primaryItem,...(state.relatedItems || []),...(state.items || [])])
    if (typeof item?.id === "string") idsSet.add(item.id);
  let landesquellen = null;
  if (sichtbareLandesOriginale.size && typeof storage.getLandesOriginalverweise === "function") {
    try {
      landesquellen = await storage.getLandesOriginalverweise(profile.id, [...sichtbareLandesOriginale.keys()]);
    } catch { landesquellen = {}; }
  }
  // Nur null erlaubt den bisherigen Leser für die Landesprojektion.
  const landesdaten = landesquellen === null && sichtbareLandesOriginale.size > 0;
  let brandenburgerBeschluesse = [];
  if (landesdaten && land === "brandenburg" && typeof storage.getBrandenburgBeschlussstaende === "function") {
    try { brandenburgerBeschluesse = await storage.getBrandenburgBeschlussstaende(profile.id, now.toISOString()); }
    catch { /* Kein belegter Beschlussstand. */ }
  }
  const landesIds = landesdaten ? sichtbareLandesOriginale.keys() : [];
  const ids = [...new Set([...landesIds, ...(bundesbeleg ? idsSet : [])])]
    .filter(id => /^[\p{L}\p{N}_-]{1,200}$/u.test(id)).slice(0,50);
  let sources = {};
  let dipMandatsgebunden = Boolean(require("./op03-runtime").currentSession());
  try {
    if (ids.length) {
      const dip = bundesbeleg && require("./config").parliamentTypeOf(profile) === "Bundestag"
        ? await storage.getDipOriginalverweise?.(profile.id, ids) : null;
      dipMandatsgebunden = dipMandatsgebunden || dip != null;
      sources = dip ?? (dipMandatsgebunden ? {} : await storage.getPruefSourcesByVorgaenge(
        ids.map(vorgang_id => ({ id:`ko-${vorgang_id}`,vorgang_id })), deps.leseParlamentsStaende,
        landesdaten ? { landesdaten:true } : undefined));
    }
  } catch { /* Keine neue Metadatenbestaetigung. */ }
  const landeskontext = LAENDER.projektion(land, sichtbareLandesOriginale,
    landesquellen === null ? sources : landesquellen, tag(now), now.getTime(), profile, berlinerKalender,
    brandenburgerBeschluesse, havelZeilen, pardokZeilen, wp8Zeilen, verlaufZeilen);
  if (landeskontext) out.lageBriefing.parlamentsKontext = landeskontext;
  if (!bundesbeleg) return out;
  sources = fuerMandat(sources,profile,now);
  let abstimmungen = [];
  if (require("./landesfakten-abruf").serienProfilGeeignet(require("./bundestag-abstimmungslisten").SOURCE_ID, profile)
      && Object.values(sources).some(docs => docs.some(doc => doc?.source_id === "dip"))) {
    try { abstimmungen = await leseAbstimmungsstaende(profile.id, now.getTime(), storage); } catch { /* Kein bestätigtes Ergebnis. */ }
  }
  if (Array.isArray(out.lageBriefing?.vorgaenge)) out.lageBriefing.vorgaenge = out.lageBriefing.vorgaenge.map(card => {
    if (!kartenbeleg.hatGroessenordnung(card)) return card;
    const docs = (sources[card.vorgangId || card.id] || []).filter(d => (card.sources || [])
      .some(s => s.url && (s.url === d.url || s.url === d.canonical_url)));
    return kartenbeleg.begrenzeEinordnung(card,docs);
  });
  const docs = [...new Map(Object.values(sources).flat().filter(d => Q.lese(d)).map(d => [d.id,d])).values()];
  const sichtbareIds = new Set(ids);
  const walk = (value, vorgangId = null) => {
    if (!value || typeof value !== "object") return;
    delete value.dipFraktionsaktivitaet;
    delete value.dipAbstimmungen;
    if (dipMandatsgebunden) {
      delete value.dipBeratungsstaende;
      delete value.dipDokumentUrl;
    }
    // Nur bereits ausgegebene Quellen bzw. quellgebundene Anzeigeobjekte;
    // keine Belegsaetze, Originaltexte, Hash-/Quittungsobjekte veraendern.
    const url = value.sourceUrl || value.url;
    const eigeneId = value.vorgangId || value.vorgang_id || value.id;
    const einzelneRadarquelle = typeof value.vorgangId === "string" && typeof value.documentId === "string"
      && typeof value.sourceUrl === "string" && typeof value.sourceName === "string";
    if (!vorgangId && sichtbareIds.has(eigeneId)
        && (Array.isArray(value.sources) || value.primarySource || einzelneRadarquelle)) vorgangId = eigeneId;
    if (typeof url === "string" && (value.name || value.sourceName)) {
      const id = value.documentId || value.quelleId;
      const vorgangsDokumente = vorgangId ? sources[vorgangId] || [] : [];
      const matches = (dipMandatsgebunden ? vorgangsDokumente : docs).filter(d => (d.url === url || d.canonical_url === url)
        && (id ? d.id === id : Array.isArray(value.sourceIds) ? value.sourceIds.includes(d.id)
          : value.title === d.title && value.publishedAt && Date.parse(value.publishedAt) === Date.parse(d.published_at)));
      delete value.parlamentsBelege;delete value.parlamentsDokumentUrl;
      if (matches.length === 1) {
        const d = matches[0];
        const sichtbeleg = value.dipDokumentbeleg;
        const quellfelderHash = dipMandatsgebunden ? d.dip_hash : Q.lese(d)?.hash;
        const richtigerStand = !Object.hasOwn(value, "dipDokumentbeleg") || (sichtbeleg?.documentId === d.id
          && sichtbeleg.url === url && sichtbeleg.quellfelderHash === quellfelderHash);
        if (richtigerStand && vorgangsDokumente.some(quelle => quelle.id === d.id && quelle.url === url)) {
          const belege = abstimmungenZuDrucksache(d, url, abstimmungen, dipMandatsgebunden);
          if (belege.length) value.dipAbstimmungen = belege;
        }
        if (dipMandatsgebunden) {
          const beleg = Q.fraktionsaktivitaetAusProjektion(d, url);
          if (beleg) value.dipFraktionsaktivitaet = beleg;
          const dip = require("./dip-beratungsstand").anzeigeAusProjektion(d,url);
          if (dip) Object.assign(value,{ dipBeratungsstaende:dip,dipDokumentUrl:url });
        } else {
          const dip = require("./dip-beratungsstand").anzeige(d,url);
          if (dip) Object.assign(value,{ dipBeratungsstaende:dip,dipDokumentUrl:url });
          const { dipFraktionsaktivitaet, ...termine } = anzeige(d,url);
          Object.assign(value, termine);
          if (dipFraktionsaktivitaet && vorgangsDokumente.some(quelle => quelle.id === d.id && Q.lese(quelle)?.hash === dipFraktionsaktivitaet.quellfelderHash)) {
            value.dipFraktionsaktivitaet = dipFraktionsaktivitaet;
          }
        }
      }
    }
    for (const [key,v] of Object.entries(value)) {
      if (["gespeicherterNachweis","paketStatus","tagespaketGrundlage","vorherigerStand","parlamentsKontext",
        "parlamentsBelege","dipBeratungsstaende","dipFraktionsaktivitaet","dipAbstimmungen"].includes(key)) continue;
      if (v && typeof v === "object") walk(v, vorgangId);
    }
  };
  walk(out);
  return out;
}
module.exports = { rolle,drucksache,drucksacheAusUrl,brauchtStaende,leseStaende,mitGespeichertenStaenden,fuerMandat,standbelege,ausschussSitzungen,sitzungenMitOriginal,anzeige,terminAnlaesse,leseKontext,ergaenzeAusgabe,quellenAusgabebelege };
