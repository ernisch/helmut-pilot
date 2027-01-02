"use strict";
// Presse-Hinweise aus der GDELT-Suche: Überschrift, Medium, Bezug zur eigenen Suche, Fundzeit und Link zum Original.
// HELMUT ruft die Medienseite nie ab, liest den Artikel nicht und wertet ihn nicht aus.

const { recht, ausdruecklichGesperrt } = require("./quellenrechte");
const { istGdeltQuelle, kurzeUeberschrift } = require("./gdelt-suche");

// Vom Betreiber am 01.01.2027 freigegeben: Überschrift (höchstens 160 Zeichen), Medium, Datum und Link. Kein Teaser, kein
// Bild, kein Artikeltext. Die Überschrift kommt erst beim Ausliefern dazu und geht an kein KI-Modell.
// `false` schaltet sie wieder ab, dann wird sie auch nicht gelesen.
const PRESSE_UEBERSCHRIFT_ANZEIGEN = true;

// Qualitätsliste für die ANZEIGE, kein Abrufrecht (das regelt quellenrechte.js). Unterseiten eines Hosts zählen mit.
// Ein dort ausdrücklich gesperrter Anbieter erscheint auch dann nicht, wenn er hier steht.
const MEDIEN = Object.freeze({
  // Überregional
  "zeit.de": "DIE ZEIT", "faz.net": "Frankfurter Allgemeine", "sueddeutsche.de": "Süddeutsche Zeitung", "spiegel.de": "DER SPIEGEL",
  "welt.de": "WELT", "handelsblatt.com": "Handelsblatt", "taz.de": "taz", "n-tv.de": "ntv", "wiwo.de": "WirtschaftsWoche",
  "t-online.de": "t-online", "stern.de": "stern", "focus.de": "FOCUS online", "rnd.de": "RedaktionsNetzwerk Deutschland",
  "nd-aktuell.de": "nd", "fr.de": "Frankfurter Rundschau",
  // Agenturen
  "reuters.com": "Reuters",
  // Öffentlich-rechtlich
  "zdfheute.de": "ZDFheute", "zdf.de": "ZDF", "ard.de": "ARD", "phoenix.de": "phoenix", "br.de": "Bayerischer Rundfunk",
  "hessenschau.de": "hessenschau", "mdr.de": "MDR", "ndr.de": "NDR", "butenunbinnen.de": "buten un binnen", "sr.de": "SR",
  "swr.de": "SWR", "wdr.de": "WDR",
  // Berlin und Brandenburg
  "berliner-zeitung.de": "Berliner Zeitung", "morgenpost.de": "Berliner Morgenpost", "bz-berlin.de": "B.Z.",
  "maz-online.de": "Märkische Allgemeine", "moz.de": "Märkische Oderzeitung", "lr-online.de": "Lausitzer Rundschau",
  "pnn.de": "Potsdamer Neueste Nachrichten",
  // Regionalmedien des Quellenkatalogs
  "stuttgarter-zeitung.de": "Stuttgarter Zeitung", "badische-zeitung.de": "Badische Zeitung", "augsburger-allgemeine.de": "Augsburger Allgemeine",
  "weser-kurier.de": "Weser-Kurier", "nordsee-zeitung.de": "Nordsee-Zeitung", "abendblatt.de": "Hamburger Abendblatt",
  "hna.de": "HNA", "ostsee-zeitung.de": "Ostsee-Zeitung", "nordkurier.de": "Nordkurier",
  "haz.de": "Hannoversche Allgemeine", "braunschweiger-zeitung.de": "Braunschweiger Zeitung", "noz.de": "Neue Osnabrücker Zeitung",
  "rp-online.de": "Rheinische Post", "waz.de": "WAZ", "rhein-zeitung.de": "Rhein-Zeitung", "rheinpfalz.de": "Die Rheinpfalz",
  "saarbruecker-zeitung.de": "Saarbrücker Zeitung", "saechsische.de": "Sächsische Zeitung", "lvz.de": "Leipziger Volkszeitung",
  "freiepresse.de": "Freie Presse", "mz.de": "Mitteldeutsche Zeitung", "volksstimme.de": "Volksstimme", "kn-online.de": "Kieler Nachrichten",
  "shz.de": "sh:z", "thueringer-allgemeine.de": "Thüringer Allgemeine", "otz.de": "Ostthüringer Zeitung",
  "insuedthueringen.de": "insuedthueringen.de"
});

// Anzeigename des Mediums oder null. Nur https und nur ein echter Artikelpfad. Eine Adresse mit eigenem Port oder
// Zugangsdaten ist nicht die öffentliche Website, auf die sich Liste und Sperren beziehen.
function medium(url) {
  let ziel;
  try { ziel = new URL(require("./radarState").oeffnendeArtikelUrl(url)); } catch { return null; }
  if (ziel.port || ziel.username || ziel.password) return null;
  const host = ziel.hostname.toLowerCase();
  const eintrag = Object.keys(MEDIEN).find(h => host === h || host.endsWith("." + h));
  return eintrag && !ausdruecklichGesperrt(url) ? MEDIEN[eintrag] : null;
}

// Ist der Herausgeber NICHT freigegeben? Allein das entscheidet, egal ob PDF, Transkript oder http-Link. Auf einem
// freigegebenen Host bleibt jeder ungelesene Artikel eine Lücke. Fehlt die Hostliste, zählt nur die Rechteliste.
// Ein unlesbarer Eintrag ist kein Beleg und bleibt ein normaler Artikel.
function nichtLesbar(dokument, env = process.env) {
  if (dokument?.link_type !== "direct") return false;
  let ziel;
  try { ziel = new URL(dokument.url); } catch { return false; }
  const hosts = require("./quellen-auszug").inhaltsauftragAusEnv(env)?.hosts || [];
  return recht(ziel.href).nutzung !== "frei" || (hosts.length > 0 && !hosts.includes(ziel.hostname));
}

const FENSTER_MS = 72 * 3600000, BELEGE_JE_SUCHE = 3, SCHLUESSEL_JE_ABRUF = 64, DOKUMENTE_JE_ABRUF = 60, ABRUFE = 2, JE_BEREICH = 12;
const BEREICHE = { profil: "person", regional: "region", partei_fraktion: "fraktion", medien: "thema" };
const RANG = Object.values(BEREICHE);
const inFilter = werte => `in.(${werte.map(w => '"' + String(w).replace(/["\\]/g, "\\$&") + '"').join(",")})`;

// Worauf bezog sich die Suche? Nur Angaben aus dem eigenen Profil.
function suchname(quelle, bereich) {
  if (bereich === "person") return "Ihr Name";
  if (bereich === "fraktion") return "Partei und Fraktion";
  return quelle.name.startsWith("Presse: ") ? quelle.name.slice(8) : "Ihre Region";
}

// null = für dieses Profil wird nicht gesucht. Die Suchen dieses Mandats entstehen hier neu aus seinem eigenen Profil, nicht aus Kennungen fremder Mandate.
function eigeneSuchen(profile) {
  const { mandateNewsSources, profilQuellenErlaubt } = require("./scheduler");
  if (require("./profil-zulassung").istAusgeschlossen(profile) || require("./config").profileCompleteness(profile).empty
    || !profilQuellenErlaubt(profile)) return null;
  return mandateNewsSources(profile).filter(q => istGdeltQuelle(q) && BEREICHE[q.category])
    .map(q => ({ quelle: q, bereich: BEREICHE[q.category], suche: suchname(q, BEREICHE[q.category]) }));
}

// Gleiche Suchen verschiedener Mandate sind EIN Abruf ohne Mandat. Sein Schlüssel hängt nur an der Suchadresse,
// dem Zeitfenster und dem Plantag. Ein Abruf je Suche und Tag, also drei Tage für drei Belege. So findet jedes Mandat mit dieser Suche den Abruf, und kein anderes.
function geteilteSchluessel(suchen, jetztMs, env) {
  const D = require("./source-demand");
  return new Map(suchen.flatMap(s => D.geteilteTagesplanSchluessel(D.abrufwege(s.quelle), { jetztMs, tage: BELEGE_JE_SUCHE, env })
    .map(key => [key, s])));
}

async function leseAbrufe(profile, suchen, { jetztMs, env, request }) {
  const { assertTenant } = require("./storage");
  const mandat = assertTenant(profile.id, "presse-hinweise");
  const schluessel = geteilteSchluessel(suchen, jetztMs, env);
  const basis = { job_type: "eq.source_fetch", status: "eq.erledigt", order: "first_due_at.desc,id.asc" };
  const lies = filter => request("/rest/v1/helmut_jobs?" + new URLSearchParams({ ...basis, ...filter }));
  const keys = [...schluessel.keys()];
  const [person, ...teile] = await Promise.all([
    // Die Namenssuche gehört genau einem Mandat und trägt dessen Kennung.
    lies({ select: "id,tenant_id,quelle:payload->quelle", tenant_id: "eq." + mandat, "payload->>art": "eq.person-aktuell",
      first_due_at: "gte." + new Date(jetztMs - FENSTER_MS).toISOString(), limit: String(BELEGE_JE_SUCHE) }),
    // Teilmengen halten die Abfrageadresse kurz.
    ...Array.from({ length: Math.ceil(keys.length / SCHLUESSEL_JE_ABRUF) }, (_, i) => {
      const teil = keys.slice(i * SCHLUESSEL_JE_ABRUF, (i + 1) * SCHLUESSEL_JE_ABRUF);
      return lies({ select: "id,idempotency_key,first_due_at,quelleId:payload->quelle->>id", tenant_id: "is.null",
        idempotency_key: inFilter(teil), limit: String(teil.length) });
    })
  ]);
  if (![person, ...teile].every(Array.isArray)) throw new Error("presse-hinweise-leseantwort");
  const geteilt = teile.flat().sort((a, b) => Date.parse(b.first_due_at) - Date.parse(a.first_due_at));
  const jeSuche = new Map();
  const abrufe = [
    ...person.filter(j => j.tenant_id === mandat && j.quelle?.id === `${mandat}-news` && istGdeltQuelle(j.quelle))
      .map(j => ({ id: j.id, quelleId: j.quelle.id, bereich: "person", suche: suchname(null, "person") })),
    ...geteilt.filter(j => schluessel.has(j.idempotency_key))
      .map(j => ({ id: j.id, quelleId: j.quelleId, bereich: schluessel.get(j.idempotency_key).bereich,
        suche: schluessel.get(j.idempotency_key).suche }))
  ].filter(a => {
    const name = a.bereich + "|" + a.suche, bisher = jeSuche.get(name) || 0;
    jeSuche.set(name, bisher + 1);
    return bisher < BELEGE_JE_SUCHE;
  });
  return abrufe;
}

// Der Abrufbeleg nennt die gefundenen Dokumente. Reihum aus allen Suchen, damit keine die anderen verdrängt.
async function leseFunde(abrufe, { jetztMs, env, request }) {
  const belege = require("./quellen-faelligkeit").speicher({ request, storeId: env.HELMUT_SUPABASE_STORE_ID || "main" });
  const jeZeile = new Map(abrufe.map(a => [belege.id(a.id), a]));
  const zeilen = await request("/rest/v1/helmut_store?" + new URLSearchParams({ id: inFilter([...jeZeile.keys()]),
    select: "id,rohIds:data->ergebnis->rohIds,bestaetigtAm:data->>bestaetigtAm", limit: String(jeZeile.size) }));
  if (!Array.isArray(zeilen)) throw new Error("presse-hinweise-leseantwort");
  const listen = zeilen.flatMap(z => {
    const abruf = jeZeile.get(z?.id), zeit = Date.parse(z?.bestaetigtAm);
    return abruf && zeit <= jetztMs && Array.isArray(z.rohIds)
      ? [{ abruf, zeit, ids: z.rohIds.filter(id => /^rd-[a-f0-9]{64}$/.test(id)) }] : [];
  }).sort((a, b) => RANG.indexOf(a.abruf.bereich) - RANG.indexOf(b.abruf.bereich) || b.zeit - a.zeit);
  const funde = new Map(), laengste = Math.max(0, ...listen.map(l => l.ids.length));
  for (let i = 0; i < laengste; i++) for (const { abruf, zeit, ids } of listen) {
    if (!ids[i]) continue;
    const fund = funde.get(ids[i]);
    if (!fund) funde.set(ids[i], { abruf, zeit });
    // Mehrere eigene Suchen fanden denselben Artikel: Die persönlichste zählt, dazu die früheste belegte Fundzeit.
    else funde.set(ids[i], { zeit: Math.min(fund.zeit, zeit),
      abruf: RANG.indexOf(abruf.bereich) < RANG.indexOf(fund.abruf.bereich) ? abruf : fund.abruf });
  }
  return funde;
}

// Ohne Treffer eine leere Liste, bei einem Lesefehler ein Fehler: Der Aufrufer meldet die Lücke.
async function lese(profile, { now, storage, fristen, env = process.env, ueberschrift = PRESSE_UEBERSCHRIFT_ANZEIGEN }) {
  const Schutz = require("./publication-eligibility"), { trustForSource } = require("./sourceSafety");
  const { oeffnendeArtikelUrl } = require("./radarState");
  const jetztMs = now.getTime(), policy = Schutz.current();
  const request = url => storage.supabaseRequest(url, { timeoutMs: fristen.abrufMs });
  const suchen = eigeneSuchen(profile);
  if (!suchen) return [];
  const abrufe = await leseAbrufe(profile, suchen, { jetztMs, env, request });
  if (!abrufe.length) return [];
  const funde = await leseFunde(abrufe, { jetztMs, env, request });
  const ids = [...funde.keys()].slice(0, DOKUMENTE_JE_ABRUF * ABRUFE);
  const teile = Array.from({ length: Math.ceil(ids.length / DOKUMENTE_JE_ABRUF) },
    (_, i) => ids.slice(i * DOKUMENTE_JE_ABRUF, (i + 1) * DOKUMENTE_JE_ABRUF));
  const antworten = await Promise.all(teile.map(teil => request("/rest/v1/raw_documents?" + new URLSearchParams({
    select: "id,url,canonical_url,link_type,source_id,published_at" + (ueberschrift ? ",title" : "")
      + ",ko_document_links(knowledge_object_id)",
    id: inFilter(teil), link_type: "eq.direct", limit: String(teil.length) }))));
  if (antworten.some(a => !Array.isArray(a))) throw new Error("presse-hinweise-leseantwort");
  Schutz.assertSame(policy);
  const eigeneFunde = new Set(abrufe.map(a => a.quelleId));
  const hinweise = antworten.flat().flatMap(doc => {
    const fund = funde.get(doc?.id), name = medium(doc?.url);
    if (!fund || !name || doc.link_type !== "direct" || trustForSource({ url: doc.url }) === "blockiert"
      // Der Hinweis nennt nur Überschrift, Medium, Fundzeit und Link. Ausdruecklich gesperrte Anbieter hat `medium` schon entfernt.
      || Schutz.zurueckgestellt(null, [doc], policy)
      // Ein ausgewerteter Artikel steht als Vorgang im Radar und wäre kein ungelesener Hinweis.
      || !Array.isArray(doc.ko_document_links) || doc.ko_document_links.length) return [];
    // `published_at` ist nur bei einem Fund dieser Suchen die Fundzeit von GDELT. Sonst zählt die Zeit des Abrufs.
    const gdeltZeit = eigeneFunde.has(doc.source_id) ? Date.parse(doc.published_at) : NaN;
    const zeit = Number.isFinite(gdeltZeit) ? gdeltZeit : fund.zeit;
    if (!(zeit <= jetztMs && zeit >= jetztMs - FENSTER_MS)) return [];
    const titel = ueberschrift && typeof doc.title === "string" ? kurzeUeberschrift(doc.title) : "";
    return [{ id: "radar-presse-" + doc.id, documentId: doc.id, segment: "presse", bereich: fund.abruf.bereich,
      suche: fund.abruf.suche, sourceName: name, sourceUrl: oeffnendeArtikelUrl(doc.url),
      gefundenAm: new Date(zeit).toISOString(), ...(titel ? { ueberschrift: titel } : {}) }];
  }).sort((a, b) => RANG.indexOf(a.bereich) - RANG.indexOf(b.bereich)
    || Date.parse(b.gefundenAm) - Date.parse(a.gefundenAm) || a.id.localeCompare(b.id));
  const jeBereich = {};
  return hinweise.filter(h => (jeBereich[h.bereich] = (jeBereich[h.bereich] || 0) + 1) <= JE_BEREICH);
}

module.exports = { PRESSE_UEBERSCHRIFT_ANZEIGEN, MEDIEN, medium, nichtLesbar, lese };
