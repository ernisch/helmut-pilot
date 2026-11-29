"use strict";

// EINMALIGE ANHEBUNG DES BESTEHENDEN GELDVERTRAGS (Betreiberentscheidung 29.11.2026).
//
// Warum es dieses Modul gibt: Das Geldbuch ist mit dem Vertragshash versiegelt. Aendern
// sich die beiden Deckel, aendert sich der Hash — und jedes bestehende Buch waere fuer
// jede Umgebung unlesbar (fail closed). Diese Revision schreibt deshalb AUSSCHLIESSLICH
// den Vertragskopf neu und laesst jede einzelne Buchung unangetastet:
//
//   * Profil, Startzeitpunkt und Route bleiben identisch — nur die zwei Deckel steigen.
//   * Keine Buchung wird umgeschrieben, geloescht oder neu bewertet; `bound` bleibt gleich.
//   * Die Revision ist nur zulaessig, solange KEINE Reservierung in Flug ist. Eine laufende
//     Reservierung traegt den alten Hash im Ticket und wuerde nach der Revision scheitern.
//   * Das Ergebnis wird vor der Rueckgabe mit dem bestehenden `pruefeBuch` geprueft.
//   * Herabsetzen ist ausgeschlossen. Ein kleinerer Deckel waere keine Erhoehung, sondern
//     eine neue Betriebsentscheidung mit eigener Buchfuehrung.
//
// Diese Datei ist bewusst frei von Speicher- und Netzzugriffen: sie ist reine Buchlogik
// und damit ohne Datenbank pruefbar.

const B = require("./betriebskosten-budget");

function fehler(reason, extra = {}) {
  return Object.assign(new Error(reason), { code: "BETRIEBSKOSTEN_REVISION", reason }, extra);
}

function fordere(ok, reason, extra) {
  if (!ok) throw fehler(`betriebskosten-revision-${reason}`, extra);
}

// Baut den neuen Vertrag aus dem ALTEN: nur die zwei Grenzen aendern sich. Damit kann
// keine versehentliche Aenderung an Profil, Startzeitpunkt oder Route mitrutschen.
function vertragMitDeckeln(alterVertrag, { dailyLimitUsd, totalLimitUsd } = {}) {
  fordere(alterVertrag && typeof alterVertrag === "object", "alter-vertrag-fehlt");
  fordere(Number.isFinite(dailyLimitUsd) && Number.isFinite(totalLimitUsd), "neue-grenzen-fehlen");
  const roh = {
    version: alterVertrag.version,
    profileId: alterVertrag.profileId,
    startsAt: alterVertrag.startsAt,
    dailyLimitUsd,
    totalLimitUsd,
    route: {
      provider: alterVertrag.route?.provider,
      responsesUrl: alterVertrag.route?.responsesUrl,
      model: alterVertrag.route?.model
    }
  };
  return B.vertrag({ [B.ENV]: JSON.stringify(roh) });
}

function offeneReservierungen(book) {
  return Object.values(book?.calls || {}).filter(call => call?.status === "reserviert").length;
}

// Reine Revision: gibt das neue Buch zurueck, schreibt nichts.
function revisioniere(book, neuerVertrag) {
  fordere(book && typeof book === "object" && !Array.isArray(book), "buch-fehlt");
  fordere(neuerVertrag && typeof neuerVertrag === "object", "neuer-vertrag-fehlt");
  // Das alte Buch muss unter SEINEM eigenen Vertrag gueltig sein. Sonst wird nichts
  // umgeschrieben — eine kaputte Ausgangslage wird nicht durch eine Revision verdeckt.
  const alterVertrag = book.contract;
  fordere(alterVertrag && typeof alterVertrag === "object", "alter-vertrag-fehlt");
  B.pruefeBuch(book, alterVertrag);

  fordere(neuerVertrag.profileId === alterVertrag.profileId, "profil-geaendert");
  fordere(neuerVertrag.startsAt === alterVertrag.startsAt, "startzeitpunkt-geaendert");
  fordere(neuerVertrag.route?.provider === alterVertrag.route?.provider
    && neuerVertrag.route?.responsesUrl === alterVertrag.route?.responsesUrl
    && neuerVertrag.route?.model === alterVertrag.route?.model, "route-geaendert");
  fordere(neuerVertrag.version === alterVertrag.version, "vertragsversion-geaendert");

  fordere(neuerVertrag.dailyLimitUsd >= alterVertrag.dailyLimitUsd, "tagesdeckel-waere-kleiner");
  fordere(neuerVertrag.totalLimitUsd >= alterVertrag.totalLimitUsd, "gesamtdeckel-waere-kleiner");
  fordere(neuerVertrag.dailyLimitUsd > alterVertrag.dailyLimitUsd
    || neuerVertrag.totalLimitUsd > alterVertrag.totalLimitUsd, "keine-erhoehung");

  const offen = offeneReservierungen(book);
  fordere(offen === 0, "reservierung-in-flug", { offen });

  const neu = { ...book, contract: neuerVertrag, contractHash: neuerVertrag.contractHash };
  // Unveraenderlich: keine Buchung, keine Bindung.
  fordere(Object.keys(neu.calls || {}).length === Object.keys(book.calls || {}).length
    && neu.bound === book.bound, "buchungen-waeren-veraendert");
  B.pruefeBuch(neu, neuerVertrag);

  return {
    book: neu,
    bericht: {
      alterVertragshash: alterVertrag.contractHash,
      neuerVertragshash: neuerVertrag.contractHash,
      alterTagesdeckel: alterVertrag.dailyLimitUsd,
      neuerTagesdeckel: neuerVertrag.dailyLimitUsd,
      alterGesamtdeckel: alterVertrag.totalLimitUsd,
      neuerGesamtdeckel: neuerVertrag.totalLimitUsd,
      buchungen: Object.keys(neu.calls || {}).length,
      gebundenMicroUsd: neu.bound
    }
  };
}

module.exports = { vertragMitDeckeln, revisioniere, offeneReservierungen, DAILY_LIMIT_MAX_USD: B.DAILY_LIMIT_MAX_USD,
  TOTAL_LIMIT_MAX_USD: B.TOTAL_LIMIT_MAX_USD };
