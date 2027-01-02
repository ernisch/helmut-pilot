"use strict";

// Originaltexte für Karten, deren Bundestagsdrucksache bisher nur Titel oder Aktendaten
// liefert. Nur Drucksachen: amtliche Werke (§ 5 UrhG). Für Kurzmeldungen („hib“) und
// Presse sind die Textrechte nicht geklärt; dort bleibt es beim bisherigen Umfang.
//
// `nachlesen` läuft im bestehenden Quellenfenster und nutzt Beschaffer, Hostfreigabe,
// Tagesgrenze und Belegspeicher des Artikelkontexts. `ergaenze` liest beim Öffnen der App
// nur gespeicherte, quellengebundene Belege. Beide Wege lassen Dokumente, Vorgänge, Lage und
// Bewertung unverändert: Der Text liegt neben dem Kurztext und ersetzt ihn nicht, weil
// dessen Hash die Quellenbindung der Lage trägt. Kein Modellaufruf.
const K = require("./drucksachen-karte");
const Dip = require("./dip-quellfelder");
const Dedup = require("./dedup");
const Q = require("./quellen-auszug");
const { NOCH_NICHT_DA } = require("./dip-volltext");

const ABRUFE_JE_FENSTER = 3;
const WIEDERVORLAGE_MS = 6 * 60 * 60 * 1000;
const NEU_TAGE = 4;
const MAX_KANDIDATEN = 96;
const MAX_KARTEN = 12;
const ENDE = new Set(["original-tagesgrenze", "anbietergrenze", "anbietersteuerung-nicht-aktiv",
  "belegspeicher-nicht-verfuegbar", "belegstand-nicht-lesbar", "restzeit-vor-abruf"]);
const RD = /^rd-[a-f0-9]{64}$/;

const gleicheAdresse = (a, b) => Boolean(a) && Dedup.canonicalizeUrl(a) === Dedup.canonicalizeUrl(b);
const wortlaut = s => (String(s || "").normalize("NFC").toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).join(" ");
const angezeigt = item => item && (item.decision !== "Ignorieren" || item.aktuellerInformationsbeleg === true);

// Text, der bereits im Dokument steht: hinter dem DIP-Metadatenkopf.
function vorhandenerText(doc) {
  const angaben = Dip.quellenangaben(doc);
  return angaben ? Dip.auszugOhneMetadaten(doc.summary, angaben) : "";
}
const ohneVolltext = doc => Boolean(K.drucksache(doc?.url)) && Boolean(Dip.lese(doc)) && vorhandenerText(doc).length < 200;
const fehltOriginal = doc => ohneVolltext(doc) && K.lesbareArt(doc);

// Drucksachen einer Karte mit der Dokumentkennung, die der Paketbau gebunden hat.
const kartenquellen = item => (item?.sources || []).flatMap(q => {
  const beleg = q?.dipDokumentbeleg;
  return K.drucksache(q?.url) && RD.test(beleg?.documentId || "") && beleg.url === q.url ? [{ q, id: beleg.documentId }] : [];
});

function belegleser(storage, deadlineAt = Infinity, now = Date.now) {
  const speicher = storage.artikelkontextSpeicher(), S = require("./artikelkontext-belegspeicher");
  const leser = typeof speicher.leseStapel === "function" ? S.erzeugeStapelLeser(speicher, { deadlineAt, now }) : speicher;
  return doc => S.leseAktuellenArtikelstand(doc, { kontext: "einstieg" }, { speicher: leser });
}

// Der gespeicherte amtliche Text eines Dokuments oder "".
async function gelesenerText(doc, lese) {
  const { ergebnis } = await lese(doc);
  return ergebnis.ok ? ergebnis.beleg.text : fehltOriginal(doc) ? "" : vorhandenerText(doc);
}

/** Holt fehlende Originale: zuerst für heutige Karten, dann für neue Dokumente. */
async function nachlesen({ deadlineMs, now = Date.now, env = process.env, storage = require("./storage"),
  beschaffe = require("./artikelkontext-beschaffung").beschaffeArtikelkontext, istAktiv = require("./tenant-context").isActiveMandate } = {}) {
  const auftrag = Q.inhaltsauftragAusEnv(env);
  if (!auftrag?.hosts.length) return { uebersprungen: true, grund: "originalabruf-nicht-freigegeben" };
  // Bis zum Redaktionsschluss gehören die knappen Originalabrufe dem Morgenlauf.
  const zeiten = require("./quellen-tagesbetrieb").zeiten(now());
  if (!zeiten || now() < zeiten.redaktionsschluss) return { uebersprungen: true, grund: "vor-redaktionsschluss" };
  const bilanz = { kandidaten: 0, offen: 0, abgerufen: 0, belegt: 0, gruende: {} };
  const tag = require("./briefing-frische").berlinTagKey(new Date(now()));
  const ids = new Set();
  for (const p of await storage.listFullProfiles()) {
    if (!p?.id || !istAktiv(p)) continue;
    if (deadlineMs - now() < 60000) break;
    try {
      const row = await storage.getRenderedBriefingV3(p.id, "mandatsbriefing", tag, { strict: true });
      for (const item of row?.payload?.briefing?.items || []) if (angezeigt(item)) for (const { id } of kartenquellen(item)) ids.add(id);
    } catch { bilanz.gruende["paket-nicht-lesbar"] = (bilanz.gruende["paket-nicht-lesbar"] || 0) + 1; }
  }
  const seit = encodeURIComponent(new Date(now() - NEU_TAGE * 86400000).toISOString());
  const rows = await storage.supabaseRequest(`/rest/v1/raw_documents?created_at=gte.${seit}`
    + `&url=like.${encodeURIComponent("https://dserver.bundestag.de/btd/*")}&select=id&order=created_at.desc&limit=80`);
  if (!Array.isArray(rows)) throw Error("originaltexte-leseantwort");
  for (const row of rows) if (RD.test(row?.id || "")) ids.add(row.id);
  const rang = new Map([...ids].slice(0, MAX_KANDIDATEN).map((id, i) => [id, i]));
  const docs = (await storage.getRawDocumentsByIds([...rang.keys()], { requireArray: true }))
    // Auch die Themenpruefung wartet auf diesen Text (pruefeDipThemen). Ohne Abruf wartete eine
    // Dokumentart ohne Kartentext, z. B. eine Petitionsuebersicht, fuer immer. Karten bleiben zuerst.
    .filter(d => ohneVolltext(d) && auftrag.hosts.includes(new URL(d.url).hostname))
    .sort((a, b) => Number(fehltOriginal(b)) - Number(fehltOriginal(a)) || rang.get(a.id) - rang.get(b.id));
  bilanz.kandidaten = docs.length;
  const lese = belegleser(storage, deadlineMs, now);
  const offen = (await Promise.all(docs.map(async doc => ({ doc, stand: await lese(doc) })))).filter(({ stand }) =>
    stand.ergebnis.reason === "beleg-fehlt" || (stand.ergebnis.reason === NOCH_NICHT_DA
      && now() - Date.parse(stand.stand?.abgeschlossenAm || "") >= WIEDERVORLAGE_MS));
  bilanz.offen = offen.length;
  const reserve = 25000 + 6 * require("./verstehen-restzeit").speicherTimeoutMs(env);
  for (const { doc, stand } of offen) {
    if (bilanz.abgerufen >= ABRUFE_JE_FENSTER) break;
    if (deadlineMs - now() < reserve) { bilanz.gruende["restzeit-vor-abruf"] = 1; break; }
    if (stand.ergebnis.reason === NOCH_NICHT_DA) await storage.artikelkontextSpeicher().wiedervorlage(stand.key, stand.stand);
    bilanz.abgerufen += 1;
    const ergebnis = await beschaffe(doc, { versuch: true, kontext: "einstieg" },
      { env, deadlineMs, now: () => new Date(now()), speicher: storage.artikelkontextSpeicher() });
    if (ergebnis.ok) { bilanz.belegt += 1; continue; }
    bilanz.gruende[ergebnis.reason] = (bilanz.gruende[ergebnis.reason] || 0) + 1;
    if (ENDE.has(ergebnis.reason)) break;
  }
  return bilanz;
}

function mitKartentext(item, gelesen, profile) {
  for (const { q, doc, text } of gelesen) {
    const eigeneQuelle = gleicheAdresse(item.primarySource?.url || item.url, q.url);
    // Ein belegter Text oder Verfahrensstand aus einer anderen Quelle bleibt stehen.
    if (!eigeneQuelle && (item.summary || item.verfahrenshinweis)) continue;
    const karte = K.lies({ dokument: doc, text, profile, staende: q.dipBeratungsstaende });
    if (!karte || karte.absaetze.join(" ").length <= String(item.summary || "").length) continue;
    return { ...item, originaltext: karte.absaetze, summary: karte.absaetze.join(" "),
      whyItMatters: [karte.eigen, item.whyItMatters].filter(Boolean).join(" "),
      ...(eigeneQuelle ? {} : { title: q.title, displayTitle: q.title, sources: [q, ...item.sources.filter(s => s !== q)],
        primarySource: q, url: q.url, linkType: q.linkType || item.linkType }) };
  }
  return item;
}

/** Legt gespeicherte Originaltexte an die Karten. Jede Lücke lässt die Karte unverändert. */
async function ergaenze(briefing, profile, { storage = require("./storage") } = {}) {
  if (briefing?.sachbelegVersion !== 1 || !Array.isArray(briefing.items)) return briefing;
  const karten = briefing.items.map((item, index) => ({ item, index, quellen: angezeigt(item) ? kartenquellen(item) : [] }))
    .filter(k => k.quellen.length).slice(0, MAX_KARTEN);
  const ids = [...new Set(karten.flatMap(k => k.quellen.map(x => x.id)))];
  if (!ids.length) return briefing;
  const docs = new Map((await storage.getRawDocumentsByIds(ids, { requireArray: true })).map(d => [d.id, d]));
  const lese = belegleser(storage), texte = new Map();
  await Promise.all([...docs.values()].map(async doc => {
    const text = await gelesenerText(doc, lese);
    if (text) texte.set(doc.id, text);
  }));
  const items = [...briefing.items];
  for (const { item, index, quellen } of karten) {
    const gelesen = quellen.map(({ q, id }) => ({ q, doc: docs.get(id), text: texte.get(id) })).filter(({ q, doc, text }) => text
      && gleicheAdresse(doc.url, q.url) && wortlaut(doc.title) === wortlaut(q.title)
      && Dip.lese(doc)?.hash === q.dipDokumentbeleg.quellfelderHash);
    items[index] = mitKartentext(item, gelesen, profile);
  }
  return { ...briefing, items };
}

module.exports = { nachlesen, ergaenze, fehltOriginal, belegleser, gelesenerText, ABRUFE_JE_FENSTER, WIEDERVORLAGE_MS };
