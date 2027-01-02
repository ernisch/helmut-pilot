"use strict";

// Betriebskosten-Abgleich: raeumt abgestorbene Reservierungen auf, ohne Geldbuch-
// Invarianten zu verletzen. Die reine Planung (bewerteOffene) ist offline testbar;
// wendeAn mutiert das Buch ausschliesslich ueber die bestehende mutateAuthStore-
// Schicht und validiert das Buch vorher und nachher mit pruefeBuch.
//
// Warum "ungeklaert" statt "nicht-gesendet": ein fehlender Nutzungsbeleg beweist
// NICHT, dass kein Provideraufruf stattfand (der Blob ist ein begrenzter
// Ringpuffer). Eine Freigabe auf 0 waere eine stille Kostenbehauptung. Nur ein
// EINDEUTIGER Nutzungsbeleg darf abrechnen; alles andere bleibt reserviert-gebunden
// und wird ehrlich als "ungeklaert" markiert.
const betriebskosten = require("./betriebskosten-budget");
const luna = require("./azure-luna");

const DEFAULT_STALENESS_MS = 6 * 3600000; // 6 Stunden
const DEFAULT_FENSTER_MS = 10 * 60000;    // 10 Minuten Zuordnungsfenster

function istStale(call, jetztMs, stalenessMs) {
  const t = Date.parse(call && call.createdAt);
  return Number.isFinite(t) && jetztMs - t >= stalenessMs;
}

function nutzungsHaeufigkeit(usage) {
  const proId = new Map();
  for (const zeile of Array.isArray(usage) ? usage : []) {
    if (typeof zeile?.id === "string")
      proId.set(zeile.id, (proId.get(zeile.id) || 0) + 1);
  }
  return proId;
}

function lunaBelegEindeutig(call, beleg, usage, calls) {
  if (call.model !== luna.DEPLOYMENT) return true;
  const providerId = beleg.providerResponseId;
  return luna.gueltigeAntwortId(providerId)
    && usage.filter(row => row?.providerResponseId === providerId).length === 1
    && !Object.values(calls).some(andere => andere.id !== call.id && andere.providerResponseId === providerId);
}

function passendeBelege(call, usage, belegteIds, fensterMs) {
  const t0 = Date.parse(call && call.createdAt);
  if (!Number.isFinite(t0)) return [];
  const belegId = betriebskosten.nutzungsId(call);
  return (Array.isArray(usage) ? usage : []).filter(e => e && !belegteIds.has(e.id)
    && typeof e.id === "string"
    && (belegId ? e.id === belegId : !e.id.startsWith(betriebskosten.NUTZUNGS_ID_PREFIX))
    && e.runId === call.runId && e.callType === call.callType && e.model === call.model
    && (e.politicianId ?? null) === (call.politicianId ?? null)
    && Number.isSafeInteger(e.promptTokens) && e.promptTokens >= 0
    && Number.isSafeInteger(e.completionTokens) && e.completionTokens >= 0
    && (e.totalTokens === undefined || e.totalTokens === e.promptTokens + e.completionTokens)
    && Number.isFinite(Date.parse(e.createdAt))
    && Date.parse(e.createdAt) >= t0 && Date.parse(e.createdAt) - t0 <= fensterMs);
}

function rueckbindungEindeutig(call, beleg, offene, fensterMs) {
  return !offene.some(other => other && other.id !== call.id
    && (other.status === "reserviert" || other.status === "ungeklaert")
    && passendeBelege(other, [beleg], new Set(), fensterMs).length);
}

// REINE Planung. Liefert Aktionen, schreibt nichts.
function bewerteOffene(book, usage, { jetztMs = Date.now(),
  stalenessMs = DEFAULT_STALENESS_MS, fensterMs = DEFAULT_FENSTER_MS } = {}) {
  if (!book || typeof book.calls !== "object" || Array.isArray(book.calls)) {
    return { aktionen: [], fehler: "buch-unlesbar" };
  }
  const belegteIds = new Set(Object.values(book.calls)
    .filter(c => c && c.usageReceiptId).map(c => c.usageReceiptId));
  const aktionen = [];
  const haeufigkeit = nutzungsHaeufigkeit(usage);
  const offene = Object.values(book.calls).filter(call => call
    && (call.status === "reserviert" || call.status === "ungeklaert"));
  for (const call of offene) {
    if (!istStale(call, jetztMs, stalenessMs)) continue;
    const kandidaten = passendeBelege(call, usage, belegteIds, fensterMs);
    if (kandidaten.length === 1 && haeufigkeit.get(kandidaten[0].id) === 1
      && lunaBelegEindeutig(call, kandidaten[0], usage, book.calls)
      && rueckbindungEindeutig(call, kandidaten[0], offene, fensterMs)) {
      aktionen.push({ art: "abrechnen", callId: call.id, beleg: kandidaten[0] });
    } else {
      aktionen.push({ art: "ungeklaert", callId: call.id });
    }
  }
  return { aktionen, fehler: null };
}

// Wendet zuvor geplante Aktionen atomar an. Ein bereits terminaler oder nicht
// mehr passender Aufruf wird uebersprungen (idempotent). Wirft, wenn das Buch
// vorher oder nachher ungueltig ist — dann bleibt es unveraendert.
async function wendeAn(storage, aktionen) {
  if (!Array.isArray(aktionen) || aktionen.length === 0) return { abgerechnet: 0, ungeklaert: 0 };
  return storage.mutateAuthStore(auth => {
    const book = auth[betriebskosten.KEY];
    const vertrag = book && book.contract;
    betriebskosten.pruefeBuch(book, vertrag);
    let abgerechnet = 0, ungeklaert = 0, obergrenzeVerletzt = false;
    const haeufigkeit = nutzungsHaeufigkeit(auth.llmUsage);
    const belegteIds = new Set(Object.values(book.calls)
      .filter(c => c && c.usageReceiptId).map(c => c.usageReceiptId));
    for (const a of aktionen) {
      const call = book.calls[a.callId];
      if (!call || (call.status !== "reserviert" && call.status !== "ungeklaert")) continue;
      if (a.art === "abrechnen") {
        const kandidaten = passendeBelege(call, auth.llmUsage, belegteIds, DEFAULT_FENSTER_MS);
        if (kandidaten.length !== 1 || kandidaten[0].id !== a.beleg?.id
          || haeufigkeit.get(kandidaten[0].id) !== 1) continue;
        const beleg = kandidaten[0];
        if (!rueckbindungEindeutig(call, beleg, Object.values(book.calls), DEFAULT_FENSTER_MS)) continue;
        if (!lunaBelegEindeutig(call, beleg, auth.llmUsage, book.calls)) continue;
        let cost;
        try { cost = betriebskosten.kostenFuerBuchung(call, beleg.promptTokens, beleg.completionTokens); }
        catch {
          if (!betriebskosten.nutzungsId(call)) continue;
          call.status = "ungeklaert";
          ungeklaert += 1;
          obergrenzeVerletzt = true;
          break;
        }
        if (cost > call.reserved) continue;
        call.status = "abgerechnet"; call.cost = cost; call.usageReceiptId = beleg.id;
        if (call.model === luna.DEPLOYMENT) call.providerResponseId = beleg.providerResponseId;
        book.bound -= call.reserved - cost;
        belegteIds.add(beleg.id);
        abgerechnet += 1;
      } else if (a.art === "ungeklaert") {
        call.status = "ungeklaert";
        ungeklaert += 1;
      }
    }
    betriebskosten.pruefeBuch(book, book.contract);
    if (obergrenzeVerletzt) book.frozen = "beleg-obergrenze-verletzt";
    return { abgerechnet, ungeklaert };
  }, { fields: [betriebskosten.KEY, "llmUsage", "testKostenAuftrag"] });
}

// Modusschalter: "an" korrigiert, "trocken" protokolliert nur, alles andere ist aus.
// Default ist AUS — der Abgleich schreibt nur nach ausdruecklicher Betreibereinstellung.
function modus(env = process.env) {
  const wert = String(env.HELMUT_BETRIEBSKOSTEN_ABGLEICH || "").trim().toLowerCase();
  return wert === "an" ? "an" : wert === "trocken" ? "trocken" : "aus";
}

module.exports = { bewerteOffene, wendeAn, modus, DEFAULT_STALENESS_MS, DEFAULT_FENSTER_MS };
