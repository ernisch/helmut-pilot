"use strict";
// Betreiberentscheidung 24.12.2026: Eine Quellenlücke bleibt im Paket und für die Verwaltung belegt; der Kunde sieht nur
// den Stand. Der Prüfstand misst beides getrennt, damit weder die Lücke noch die ruhige Ansicht verloren geht.
const { hatRueckstand, luecken } = require("../../lib/helmut/morgen-abdeckung");
const LUECKENTEXT = /mit Lücken|Teilfassung|Vorläufiger Stand|Geprüfter Stand fehlt|Pflichtquelle|nicht ausgewertet werden|Quellenlage|nicht vollständig/i;

function quellenluecke(kopf, fehler = []) {
  const v = kopf?.versorgung;
  return hatRueckstand(v) || v?.artikelLuecken > 0 || fehler.includes("quellenversorgung-unvollstaendig");
}

function nurStandSichtbar(html, kopf) {
  const stand = /data-ui-stand[^>]*>(?:<svg[\s\S]*?<\/svg>)?\s*<span[^>]*>Stand: (?!nicht bekannt)[^<]+</.test(html);
  return stand && !LUECKENTEXT.test(html.replace(/<[^>]+>/g, " ")) && luecken(kopf?.versorgung).every(name => !html.includes(name));
}

module.exports = { quellenluecke, nurStandSichtbar };
