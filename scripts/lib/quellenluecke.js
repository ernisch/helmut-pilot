"use strict";
// Betreiberentscheidung 24.12.2026: Eine Quellenlücke bleibt im Paket und für die Verwaltung belegt; der Kunde sieht nur
// den Stand. Der Prüfstand misst beides getrennt, damit weder die Lücke noch die ruhige Ansicht verloren geht.
const { hatRueckstand, luecken } = require("../../lib/helmut/morgen-abdeckung");
const LUECKENTEXT = /mit Lücken|Teilfassung|Vorläufiger Stand|Geprüfter Stand fehlt|Pflichtquelle|nicht ausgewertet werden|Quellenlage|(?:Briefing|Lage) ist (?:nicht vollständig|unvollständig)/i;

function quellenluecke(kopf, fehler = []) {
  const v = kopf?.versorgung;
  return hatRueckstand(v) || v?.artikelLuecken > 0 || fehler.includes("quellenversorgung-unvollstaendig");
}

// Was das Briefing neben dem Stand noch über Lücken sagt, für den Prüfbericht. Der amtliche Satz „Der Verfahrensverlauf ist
// nicht vollständig belegt.“ gehört zum Vorgang und zählt nicht.
function lueckentext(html, kopf) {
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "), treffer = text.search(LUECKENTEXT);
  const stand = (text.match(/Stand: .{0,25}/) || ["kein Stand"])[0];
  return { stand, text: treffer < 0 ? null : text.slice(Math.max(0, treffer - 40), treffer + 60),
    namen: luecken(kopf?.versorgung).filter(name => html.includes(name)) };
}

function nurStandSichtbar(html, kopf) {
  const stand = /data-ui-stand[^>]*>(?:<svg[\s\S]*?<\/svg>)?\s*<span[^>]*>Stand: (?!nicht bekannt)[^<]+</.test(html);
  const rest = lueckentext(html, kopf);
  return stand && rest.text === null && rest.namen.length === 0;
}

module.exports = { quellenluecke, lueckentext, nurStandSichtbar };
