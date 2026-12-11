"use strict";

// Paketnachzug im bestehenden Quellenfenster. Inhaltsschnitt, geprüfter
// Lagetext und exakter Publikations-CAS bleiben auch bei Nachlieferungen bindend.
const { isDeepStrictEqual } = require("node:util");
const F = require("./briefing-frische");
const L = require("./briefing-lauf");
const A = require("./briefing-ausgabebeleg");
const M = require("./morgenversorgung");
const B = require("./briefing-speicher");

const versorgung = payload => payload?.briefing?.currentHelmutState?.versorgung;
function istLueckenstand(payload) {
  const h = payload?.briefing?.currentHelmutState;
  return h?.status === "empty" && h.emptyState?.kind === "gap" && !h.errorState && !h.staleState
    && !h.primaryItem && !h.primaryVorgangId && !h.tagesAnlass && Array.isArray(h.items) && h.items.length === 0;
}

function teilstandVerbessert(alt, neu, kontext) {
  const a = alt?.payload, b = neu?.payload;
  if (!istLueckenstand(a) || !istLueckenstand(b) || versorgung(a)?.zustand !== "offen"
    || versorgung(b)?.zustand !== "offen" || !isDeepStrictEqual(a.lage, b.lage)
    || !B.lageAnsichtGebunden(b.lage, b.lageAnsicht, kontext)) return false;
  const check = B.pruefeInhalt(b.briefing, b.lage, b.lageAnsicht);
  if (!check.fehler.includes("quellenversorgung-unvollstaendig")
    || check.fehler.some(f => !["quellenversorgung-unvollstaendig", "briefing-ohne-tagesanlass"].includes(f))) return false;
  let fortschritt = false;
  for (const feld of ["abrufabdeckung", "pflichtAbrufabdeckung"]) {
    const vorher = versorgung(a)[feld], danach = versorgung(b)[feld];
    if (!vorher || !danach || vorher.geplant !== danach.geplant
      || ![vorher, danach].every(q => Number.isSafeInteger(q.geplant) && q.geplant > 0
        && q.bestaetigt >= 0 && q.bestaetigt <= q.geliefert && q.geliefert <= q.geplant)) return false;
    for (const anzahl of ["geliefert", "bestaetigt"]) {
      if (!Number.isSafeInteger(vorher[anzahl]) || !Number.isSafeInteger(danach[anzahl])
        || danach[anzahl] < vorher[anzahl]) return false;
      if (danach[anzahl] > vorher[anzahl]) fortschritt = true;
    }
  }
  return fortschritt;
}

async function nachziehen({
  jetztMs = Date.now(), deadlineMs = 45000, quellenBis = null,
  ladeProfile, lesePaket, speicherePaket, buildBriefing, buildLage, schreibeQuittung = L.schreibeQuittung,
  storage, now = () => new Date(), deps = {}
} = {}) {
  const bilan = { ok: true, tag: F.berlinTagKey(now()), geprueft: 0, unvollstaendig: 0,
    aufgewertet: 0, teilstandVeroeffentlicht: 0, offen: 0, uebersprungen: 0, abgebrochen: null, gruende: {} };
  // Die drei Ausstiegspfade (Build-Fehler, unveraendert, CAS/Schreibfehler) waren
  // bisher nicht unterscheidbar. Genau diese Zaehler machen den Lauf belegbar.
  const zaehle = grund => { bilan.gruende[grund] = (bilan.gruende[grund] || 0) + 1; };
  const lade = ladeProfile || (() => require("./storage").listFullProfiles());
  const speicher = storage || require("./storage");
  const lesen = lesePaket || (({ userId, tag, profile }) => B.lese({ userId, day: tag, profile, storage: speicher }));
  const speichern = speicherePaket || M.speicherePaket;
  const bauen = buildBriefing || ((profile, id, opts) => require("../../server").__buildV3Briefing(profile, id, opts));
  const lageBauen = buildLage || ((profile, opts) => require("../../server").__buildLageBriefing(profile, opts));
  const istAktiv = deps.isActiveMandate || require("./tenant-context").isActiveMandate;

  let profile;
  try { profile = await lade(); }
  catch (_) { return { ...bilan, ok: false, grund: "profile-nicht-lesbar" }; }

  const tag = F.berlinTagKey(now());
  if (!tag) return { ...bilan, ok: false, grund: "tag-unbekannt" };
  bilan.tag = tag;

  for (const p of (Array.isArray(profile) ? profile : [])) {
    if (!p || !p.id || !istAktiv(p)) continue;
    if (Date.now() >= jetztMs + deadlineMs) { bilan.abgebrochen = "zeitbudget"; break; }
    bilan.geprueft += 1;
    let row;
    try { row = await lesen({ userId: p.id, tag, profile: p }); }
    catch (_) { bilan.uebersprungen += 1; continue; }
    if (!row || !row.payload) { bilan.uebersprungen += 1; continue; }
    const veroeffentliche = async (paket, lauf, teilstand = false) => {
      if (!paket.ausgabeBeleg || !F.vertragAktiv() || Date.now() >= jetztMs + deadlineMs)
        throw Error("nachzug-quittung-nicht-veroeffentlicht");
      const zeit = now();
      const fensterStart = lauf?.fensterStart || paket.briefing?.currentHelmutState?.frische?.fenster?.start
        || F.frischeFenster({ jetzt: zeit }).start;
      const q = L.quittung({ tenantId: p.id, berlinTag: tag, status: L.STATUS_ERFOLG,
        ausloeser: L.AUSLOESER_NACHLAUF, erzeugtAm: zeit, fensterStart,
        vorherErfolgAt: lauf?.vorherErfolgAt || null, signatur: L.inhaltsSignatur(paket.briefing),
        ausgabeBeleg: paket.ausgabeBeleg });
      const gespeichert = await schreibeQuittung(speicher, q);
      if (gespeichert?.verifiziert !== true) throw Error("nachzug-quittung-nicht-bestaetigt");
      if (teilstand) bilan.teilstandVeroeffentlicht += 1;
      else bilan.aufgewertet += 1;
    };
    try {
      if (M.paketVollstaendig(row)) {
        // Retry bei Paket-CAS-Erfolg und verlorener oder ausgebliebener Quittung.
        const { lauf, fehler } = await L.ladeErfolg(speicher, p.id, tag, { strict: true });
        if (fehler) throw Error("nachzug-quittung-nicht-lesbar");
        if (A.quittiert(lauf || {}, row)) { bilan.uebersprungen += 1; continue; }
        await veroeffentliche({ briefing: row.payload.briefing, ausgabeBeleg: A.ausPaket(row, 2) }, lauf);
        continue;
      }
      if (B.pruefeInhalt(row.payload.briefing, row.payload.lage, row.payload.lageAnsicht).strukturellVollstaendig) {
        bilan.uebersprungen += 1; continue;
      }
      bilan.unvollstaendig += 1;
      const { fenster } = Number.isFinite(quellenBis)
        ? await L.fensterFuerMorgen(speicher, p, tag, { jetzt: now(), redaktionsschluss: true }) : {};
      let quittung;
      const liesPublikation = async () => {
        quittung ||= await L.ladeErfolg(speicher, p.id, tag, { strict: true });
        if (quittung.fehler) throw Error("nachzug-quittung-nicht-lesbar");
        return quittung.lauf;
      };
      const lageKontext = { userId: p.id, tag, profile: p, now: now() };
      let sichtbareFassung;
      if (istLueckenstand(row.payload) && Number.isFinite(quellenBis)) {
        const lauf = await liesPublikation();
        if (lauf?.ausgabeBeleg) sichtbareFassung = require("./tagespaket-auslieferung")
          .quittierteFassung(row, lauf, { day: tag, profile: p, now: lageKontext.now });
        if (teilstandVerbessert(sichtbareFassung, row, lageKontext)) {
          await veroeffentliche({ briefing: row.payload.briefing, ausgabeBeleg: A.ausPaket(row, 2) }, lauf, true);
          sichtbareFassung = row;
        }
      }
      const briefing = await bauen(p, p.id, { quellenBis, frischeFenster: fenster, nachlieferungen: true });
      if (!briefing || briefing.reason === "store-error" || briefing.reason === "v3-store-disabled") {
        bilan.offen += 1; zaehle(briefing?.reason || "build-leer"); continue;
      }
      // Die cacheOnly-Lage kann ein ungebundenes Shell liefern (kein Cache-Treffer:
      // `available`/`fromCache` gesetzt, aber leere Absaetze). Ein solches Shell darf
      // NICHT weitergereicht werden: der Speicher setzt dann den vorhandenen, gueltigen
      // Lagetext auf null und blockiert zu Recht mit `BRIEFING_VOLLTEXT_ERHALT`.
      // Ist der vorhandene Lagetext unveraendert gueltig UND das Paket besitzt eine
      // daran gebundene Ansicht, wird genau diese bestehende Bindung wiederverwendet —
      // kein Alttext unter neuem Quellenkontext, da Quellenbindung und Hashes gleich bleiben.
      let lageAnsicht = await lageBauen(p, { politicianId: p.id, cacheOnly: true, quellenBis }).catch(() => null);
      const lageText = row.payload.lage;
      const ansichtGebunden = a => a != null && B.lageAnsichtGebunden(lageText, a, lageKontext);
      if (!ansichtGebunden(lageAnsicht))
        lageAnsicht = ansichtGebunden(row.payload.lageAnsicht) ? row.payload.lageAnsicht : undefined;
      if (sichtbareFassung && istLueckenstand({ briefing })
        && isDeepStrictEqual(versorgung(sichtbareFassung.payload), briefing.currentHelmutState.versorgung)
        && isDeepStrictEqual(sichtbareFassung.payload.lageAnsicht, lageAnsicht)
        && isDeepStrictEqual(sichtbareFassung.payload.briefing.items, briefing.items)) {
        bilan.offen += 1; zaehle("unveraendert"); continue;
      }
      if (Date.now() >= jetztMs + deadlineMs) { bilan.abgebrochen = "zeitbudget"; break; }
      const paket = await speichern({ profile: p, userId: p.id, briefing, lageAnsicht,
        storage: speicher, tag, now: now() });
      if (paket?.beleg?.vollstaendig === true) {
        await veroeffentliche(paket, await liesPublikation());
      } else {
        if (sichtbareFassung && paket?.ausgabeBeleg) {
          const gespeichert = await lesen({ userId: p.id, tag, profile: p });
          if (A.passt(paket.ausgabeBeleg, gespeichert) && teilstandVerbessert(sichtbareFassung, gespeichert, lageKontext))
            await veroeffentliche(paket, await liesPublikation(), true);
        }
        bilan.offen += 1;
        zaehle(paket?.beleg?.unveraendert === true ? "unveraendert" : "nicht-vollstaendig");
      }
    } catch (error) {
      // CAS verweigert (z. B. Rueckstand, Volltextschutz) oder Schreibfehler: ehrlich
      // als offen zaehlen, nichts behaupten. Der Grundcode bleibt nachvollziehbar.
      bilan.offen += 1;
      zaehle(error?.code === "BRIEFING_VOLLTEXT_ERHALT" ? "volltextschutz"
        : String(error?.code || error?.message || "speicher-fehler").slice(0, 80));
    }
  }
  return bilan;
}

module.exports = { nachziehen };
