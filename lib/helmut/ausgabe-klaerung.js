"use strict";

const { protokollFehler } = require("./redact");

// Eine Lage- oder Briefing-Ausgabe endete ohne Bestätigung. Hier wird nachgelesen, was von ihr gespeichert ist.
// Nur aufrufen, wenn im Ausgabedienst keine Ausgabe mehr läuft: Dann ändert niemand mehr diesen Stand.
const AUSGABEN = Object.freeze({
  lage: { prozess: "briefing-lage", fenster: "lage" },
  morgen: { prozess: "briefing-morning", fenster: "briefing" }
});
const GLEICHZEITIG = 10;

// Nur ein vollständiger Beleg zählt. Ein Lesefehler wird geworfen und nie als „nicht gespeichert“ gewertet.
async function gespeichert(art, storage, mandat, tag) {
  if (art === "lage") {
    const zeile = await storage.getRenderedBriefingV3(mandat, "lage", tag, { strict: true });
    return zeile?.user_id === mandat && require("./lage-quellenbeleg").gespeicherterTextGueltig(zeile?.payload);
  }
  const L = require("./briefing-lauf"), { lauf, fehler } = await L.ladeErfolg(storage, mandat, tag, { strict: true });
  if (fehler && fehler !== "beleg-passt-nicht") throw Error("morgenquittung-nicht-lesbar");
  return lauf?.status === L.STATUS_ERFOLG;
}

async function klaere(seitMs, { storage, mandate, profil, ort = null, jetztMs = Date.now() }) {
  const B = require("./quellen-tagesbetrieb");
  // Außerhalb der Ausgabefenster beginnt der Handler keine Arbeit. Er startet einen Moment nach seinem Auslöser.
  const art = Object.keys(AUSGABEN).find(a => [0, 5000].some(spaeter => B.ausgabeFaellig(AUSGABEN[a].fenster, seitMs + spaeter)));
  if (!art) return { geklaert: true, stand: "nicht-begonnen" };
  try {
    const { tenantIds, reason } = await mandate();
    if (reason === "mandanten-liste-nicht-ladbar") throw Error(reason);
    const tag = require("./briefing-frische").berlinTagKey(seitMs);
    let vollstaendig = tenantIds.length > 0;
    for (let i = 0; vollstaendig && i < tenantIds.length; i += GLEICHZEITIG) {
      const stand = await Promise.all(tenantIds.slice(i, i + GLEICHZEITIG).map(async mandat =>
        require("./profile-validation").validateProfile(await profil(mandat)).disabled || gespeichert(art, storage, mandat, tag)));
      vollstaendig = stand.every(Boolean);
    }
    const process = AUSGABEN[art].prozess;
    // Gesucht wird nach dem Beginn, auch wenn die Sperre schon viele Läufe überdauert hat.
    const beginnAbMs = seitMs - 1000, beginnVorMs = seitMs + 5 * 60000;
    const alt = (await storage.listProcessRunsRelational({ process, beginnAbMs, beginnVorMs })).find(r => {
      const beginn = Date.parse(r.startedAt);
      return beginn >= beginnAbMs && beginn < beginnVorMs;
    });
    // Hat der alte Lauf seine Quittung noch gespeichert, bleibt sie unverändert. Trifft sie erst jetzt ein, lässt die Ablage sie gelten.
    if (!alt?.finishedAt) {
      // Dieselbe Kennung bei jeder Wiederholung: Aus einem Vorgang wird nie eine zweite Zeile.
      await storage.schliesseOffenenProcessRun({ process, startedAt: alt?.startedAt || new Date(seitMs).toISOString(), mode: "cron",
        runId: alt?.runId || `${process}-${new Date(seitMs).toISOString()}-nachgelesen`, location: ort,
        finishedAt: new Date(jetztMs).toISOString(),
        // Bei der Lage ist nur der gespeicherte Text belegt, der damalige Quellenstand nicht mehr.
        status: !vollstaendig ? "failed" : art === "morgen" ? "success" : "partial",
        reason: vollstaendig ? "ausgabe-nachgelesen-gespeichert" : "ausgabe-nachgelesen-unvollstaendig" }, { vorhanden: Boolean(alt) });
    }
    return { geklaert: true, stand: vollstaendig ? "vollstaendig" : "gescheitert", art, tag };
  } catch (error) {
    console.error("[ausgabe-klaerung] Stand nicht lesbar, Ausgaben bleiben gesperrt:", protokollFehler(error));
    return { geklaert: false, stand: "nicht-lesbar" };
  }
}

module.exports = { klaere };
