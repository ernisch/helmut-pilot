"use strict";

// Sendet eine fest hinterlegte Meldung des Motor-Wächters über den Alarmkanal des Health Watch.
// Aufruf nur durch helmut-waechter-meldung@<art>[-<PR-Nummer>].service. Kein freier Text, keine Inhalte.
const TEXTE = {
  "bereit": nr => `🔧 Reparatur liegt bereit (Nr. ${nr})\n\nHelmut hat ein Problem gefunden. Die Korrektur ist geschrieben und von einer zweiten KI geprüft. Sie ist noch nicht live.\n\nWas tun?\nSchreib deiner KI: „Bitte Reparatur ${nr} prüfen und live stellen.“`,
  "braucht-dich": () => "🔴 Helmut braucht dich\n\nEin Problem im Quellenmotor konnte nicht automatisch gelöst werden.\n\nWas tun?\nSchreib deiner KI: „Bitte den letzten Lauf des Motor-Wächters ansehen.“",
  "pruefung-gestoert": () => "🟡 Automatische Reparatur pausiert\n\nDer Zustand des Quellenmotors ist gerade nicht sicher lesbar. Solange repariert die KI nichts.\n\nWas tun?\nSchreib deiner KI: „Der Motor-Wächter kann den Stand nicht lesen. Bitte prüfen.“",
  "ki-nicht-gestartet": () => "🟡 Die Reparatur-KI konnte nicht starten\n\nMeist ist Claude auf dem Mac abgemeldet oder GitHub nicht erreichbar.\n\nWas tun?\nSchreib deiner KI: „Der Motor-Wächter konnte nicht starten. Bitte prüfen.“"
};

function text(instanz) {
  const [, art, nr] = /^([a-z-]+?)(?:-([1-9]\d{0,5}))?$/.exec(instanz || "") || [];
  return Object.hasOwn(TEXTE, art || "") && (art === "bereit") === Boolean(nr) ? TEXTE[art](nr) : null;
}

async function sende(instanz, deps = {}) {
  const nachricht = text(instanz);
  if (!nachricht) return false;
  const { deliverMonitoringWebhook } = require("../lib/helmut/monitoring-webhook");
  const ergebnis = await deliverMonitoringWebhook({ ok: false, state: "motor-waechter", severity: "hinweis",
    ereignis: new Date().toISOString(), text: nachricht }, deps);
  return ergebnis?.sent === true;
}

module.exports = { text, sende };
if (require.main === module) {
  // Während eines Release schlägt die Meldung fehl, der Wächter versucht sie beim nächsten Lauf erneut.
  require("../lib/helmut/release-wartung").arbeiten("waechter-meldung", () => sende(process.argv[2]))
    .then(ok => { console.log(ok ? "zugestellt" : "nicht zugestellt"); process.exit(ok ? 0 : 1); })
    .catch(() => { console.error("nicht zugestellt"); process.exit(1); });
}
