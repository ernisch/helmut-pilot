"use strict";

// Ausschliesslich die Auswahl neuer Tagesarbeit. Ein Abrufdatum macht einen
// Archivartikel nicht aktuell; Originale und ihre Verarbeitungsurteile bleiben.
const F = require("./briefing-frische"), Z = require("./quellen-zeitvertrag");
const ENTFERNTE_AMTLICHE_FEEDS = /^(?:bt-fach-[a-z-]+-rss|bundestag|bmas|fach-rki-rss|fach-swp-rss)$/;
// Exakt die im Katalog vorhandenen amtlichen/oeffentlichen RSS-Feeds. Nur fuer
// diese darf die belegte Ersterfassung den fehlenden Publikationstermin tragen;
// ein Datum wird dadurch nicht erfunden und published_at bleibt leer.
function istAmtlicheFeedQuelle(doc) {
  const id = doc?.sourceId ?? doc?.source_id ?? null;
  if (typeof id !== "string" || !id) return false;
  if (id === "dip") return true;
  // Diese amtlichen Feeds stehen nicht mehr im Katalog (Abbauplan Schritt E). Ihre gespeicherten Beiträge behalten
  // das amtliche Zeitfenster. Entfällt erst nach Schritt H.
  if (ENTFERNTE_AMTLICHE_FEEDS.test(id)) return true;
  try {
    const seed = require("./quellenarchitektur/seeds/fach-parteiquellen").ZUSAETZLICHE_QUELLEN
      .find(q => q && q.id === id);
    if (seed && ["official_primary", "data_source"].includes(seed.evidenceRole)) return true;
  } catch { /* unbekannte Quelle bleibt Tagesnachricht */ }
  try {
    const original = require("./sources").v1Sources.find(s => s.id === id);
    if (original && require("./source-demand").amtlicheMorgenPrioritaet(original) != null) return true;
  } catch { /* unbekannte Quelle bleibt Tagesnachricht */ }
  return false;
}
function ersterfassungVon(doc) {
  return Z.publikationsdatum(String(doc?.createdAt || doc?.created_at || doc?.retrievedAt || doc?.retrieved_at || ""));
}
function zeitbefund(doc, { jetztMs = Date.now(), env = process.env, tage: tageArg = null } = {}) {
  const tage = tageArg === null || tageArg === undefined ? F.relevanzTage(env) : Number(tageArg);
  const von = jetztMs - tage * 86400000;
  if (!Number.isFinite(jetztMs) || !Number.isFinite(von) || !Number.isFinite(tage) || tage <= 0)
    throw Error("artikel-tagesrelevanz-zeitfenster-ungueltig");
  const result = (geeignet, grund, abgelaufen = false) => ({ geeignet, grund, abgelaufen });
  // Ein Kalendertag ist erst abgelaufen, wenn auch sein spätestmöglicher
  // Zeitpunkt vor dem Fenster liegt. Am unteren Rand bleibt er offen.
  const tagAbgelaufen = tag => {
    const grenzTag = F.berlinTagKey(von);
    return Boolean(grenzTag && tag < grenzTag);
  };
  let treffer;
  try { treffer = require("./artikelstand").leseStand(doc); }
  catch { return result(false, "artikelstand-nicht-bestaetigt"); }
  if (treffer) {
    // Derselbe ganze Berliner Publikationstag wie im bestehenden Lagevertrag.
    // Keine kuenstliche Mitternacht und kein Rueckfall auf andere Metadaten.
    return result(F.berlinTagVollImFenster(treffer.stand.publikationstag, von, jetztMs), "artikelstand-tagesfenster");
  }
  if (doc?.sourceId === "dip" || doc?.source_id === "dip") {
    const DIP = require("./dip-quellfelder"), beleg = DIP.lese(doc);
    if (!beleg) return result(false, "dip-quellfelder-nicht-bestaetigt");
    const geeignet = DIP.publikationsfenster(doc, von, jetztMs, beleg);
    if (geeignet !== null) return result(geeignet, "dip-publikationstag-fenster", tagAbgelaufen(DIP.ereignistag(doc, beleg)));
  }
  const werte = [doc?.publishedAt, doc?.published_at].filter(v => v !== undefined && v !== null);
  const daten = werte.map(Z.publikationsdatum);
  if (!daten.length) {
    // Der belegte öffentliche Bekanntmachungstag bestimmt die Tagesauswahl.
    // Das unbekannte Veröffentlichungsdatum des Berichts bleibt unverändert.
    const fach = require("./quellen-fachpublikationen");
    if (fach.beansprucht(doc)) {
      const bekannt = fach.belegt(doc)?.nachweis.bekanntAm;
      return bekannt ? result(F.berlinTagVollImFenster(bekannt, von, jetztMs),
        "fachpublikation-bekanntgabe-fenster", tagAbgelaufen(bekannt)) : result(false, "publikationsdatum-nicht-bestaetigt");
    }
    // Amtliche RSS-Feeds (u. a. die 24 Bundestags-Ausschuesse) liefern kein
    // Publikationsdatum. Die belegte Ersterfassung ist dann der einzige
    // Zeitbezug; der Grund weist das aus, statt ein Datum zu behaupten.
    const ersterfassung = ersterfassungVon(doc);
    if (ersterfassung && istAmtlicheFeedQuelle(doc)) {
      const ms = Date.parse(ersterfassung.iso);
      return result(ms >= von && ms <= jetztMs, "amtlich-ersterfassung-fenster");
    }
  }
  if (!daten.length || daten.some(d => !d) || new Set(daten.map(d => d.iso)).size !== 1)
    return result(false, "publikationsdatum-nicht-bestaetigt");
  const tag = daten.find(d => d.original.length === 10)?.original;
  if (tag) {
    return result(F.berlinTagVollImFenster(tag, von, jetztMs), "publikationstag-fenster", tagAbgelaufen(tag));
  }
  const ms = Date.parse(daten[0].iso);
  return result(ms >= von && ms <= jetztMs, "publikationszeit-fenster", ms < von);
}
function pruefe(doc, optionen) {
  const { geeignet, grund } = zeitbefund(doc, optionen);
  return { geeignet, grund };
}
function istBestaetigtAbgelaufen(doc, optionen) {
  return zeitbefund(doc, optionen).abgelaufen;
}
// RELEVANZFENSTER JE AUFTRAGSKLASSE (Betreiberentscheidung 29.11.2026):
// Amtliche/Termin-Arbeit (Prioritaet 35-50, inkl. Morgen-Pflichtphase) bleibt 14 Tage
// zulaessig; alles andere ist Tagesnachricht und endet nach 72 Stunden. Die Klasse
// steht bereits in der Auftragsprioritaet — dafuer ist keine neue Angabe noetig.
const TAGE_TAGESNACHRICHT = 3;
const TAGE_AMTLICH = 14;
function fensterTage(prioritaet) {
  const p = Number(prioritaet);
  return Number.isFinite(p) && p >= 35 && p <= 50 ? TAGE_AMTLICH : TAGE_TAGESNACHRICHT;
}
// Dieselbe Klasse fuer BESTEHENDE Auftraege: die Prioritaet reicht nur, wenn sie die
// Klasse wirklich traegt. Legacy-Buendel tragen 80/100 auch fuer amtliche Quellen;
// dort entscheidet die belegte Quelle des Dokuments. Unbekannte Quelle = Tagesnachricht.
function fensterTageFuerDokument(dokument, prioritaet) {
  const p = Number(prioritaet);
  if (Number.isFinite(p) && p >= 35 && p <= 50) return TAGE_AMTLICH;
  if (istAmtlicheFeedQuelle(dokument)) return TAGE_AMTLICH;
  return TAGE_TAGESNACHRICHT;
}
function istAbgelaufeneErsterfassung(doc, { jetztMs, tage }) {
  const befund = pruefe(doc, { jetztMs, tage });
  return !befund.geeignet && befund.grund === "amtlich-ersterfassung-fenster"
    && Date.parse(ersterfassungVon(doc).iso) < jetztMs;
}
function gleicheFassung({ item, row }, gespeichert) {
  if (!require("./quellenstand-bindung").gleicherStand(row, gespeichert)) return false;
  const Q = require("./quellen-auszug");
  // Die vorhandene Persistenz erhaelt langen gelieferten RSS-Text sowie bereits
  // bestaetigten Originalinhalt bei einer erneuten reinen Titelbeobachtung.
  // Weder andere Metadaten noch ein anderer gelieferter Originaltext heilen ihn.
  return !Q.hatOriginalinhalt(row) || [row.summary, item.summary, item.content, item.excerpt]
    .some(text => Q.plain(text) && Q.plain(text) === Q.plain(gespeichert.summary));
}
function versionPasst(kandidat, gespeichert, args) {
  return pruefe(gespeichert, args).geeignet && gleicheFassung(kandidat, gespeichert);
}
module.exports = { pruefe, istBestaetigtAbgelaufen, versionPasst, gleicheFassung, istAbgelaufeneErsterfassung,
  fensterTage, fensterTageFuerDokument, istAmtlicheFeedQuelle, TAGE_TAGESNACHRICHT, TAGE_AMTLICH };
