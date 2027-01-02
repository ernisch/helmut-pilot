"use strict";

const { protokollFehler } = require("./redact");

// Persistierte Paket-, Ausgabe- und Quittungszeilen eines Mandats.
// Transport, Auth-Kontext und Mandantenprüfung bleiben beim Storage-Aufrufer.
function bindeAusgabeLesen({
  v3StoreReady,
  tenantRequest,
  assertTenant,
  assertTenantRows,
  darfKurzzeilenLesen,
  briefingProfilkontextKennung
}) {
  // Lage-Briefing-Cache lesen (Gegenstueck zu saveRenderedBriefingV3). Deterministische
  // id = bf-<userId>-<slot>-<day>, damit ein bereits erzeugtes Briefing pro Tag/Slot
  // wiederverwendet wird (kein KI-Call bei jedem Laden). Inert ohne Store (null).
  // Feste Paketfelder der Tageszeile (belegt per Schluesselabfrage 08.12.2026); `vorherigerStand` ist bewusst nicht dabei.
  const PAKET_FELDER = Object.freeze(["version", "mandat", "tag", "profilHash", "profilHashVersion", "profilwechsel", "briefing", "lage",
    "lageAnsicht", "pruefung", "erzeugtAm", "quellenStand", "inhaltHash"]);
  const BRIEFING_ZEILENFELDER = "id,user_id,slot,generated_at,created_at";

  function briefingProjektion(felder) {
    return BRIEFING_ZEILENFELDER + "," + felder.map(f => `${f}:payload->${f}`).join(",");
  }

  async function leseBriefingProjektion(filter, userId, felder, options) {
    // Die Kurzzeilen-View ist ausschließlich für die Dienstrolle freigegeben.
    if (darfKurzzeilenLesen()) {
      try {
        const rows = await tenantRequest(`/rest/v1/helmut_briefing_kurzzeilen?${filter}`
          + `&select=${BRIEFING_ZEILENFELDER},payload`, userId, options);
        return { rows, kurz: true };
      } catch (error) {
        const meldung = error?.message || "";
        if (!meldung.startsWith("Supabase storage failed (404):") || !/"code"\s*:\s*"(?:42P01|PGRST205)"/.test(meldung)
          || !meldung.includes("public.helmut_briefing_kurzzeilen")) throw error;
      }
    }
    const rows = await tenantRequest(`/rest/v1/briefings?${filter}&select=${briefingProjektion(felder)}`, userId, options);
    return { rows, kurz: false };
  }

  function projizierteBriefingZeile(zeile, felder, { paket = false, kurz = false } = {}) {
    const { id, user_id, slot, generated_at, created_at } = zeile;
    const payload = {};
    const werte = kurz ? zeile.payload : zeile;
    for (const f of felder) {
      // Bei der Projektion sind JSON-null und fehlendes Feld nicht unterscheidbar.
      // Lage ist Pflichtfeld; null ist in der Hashpruefung ein legitimer Teilstand.
      const wert = kurz ? werte?.[f] ?? null : werte[f];
      if (f === "lage" || (wert !== null && wert !== undefined)) payload[f] = wert;
    }
    // Eine skalare oder fehlende Quittung projiziert nur Nullwerte. Ohne
    // Quittungsfelder darf sie nicht als Objekt mit ableitbarem Tag erscheinen.
    const row = { id, user_id, slot, generated_at, created_at,
      payload: paket || Object.keys(payload).length ? payload : null };
    if (paket) Object.defineProperty(row, "ohneKette", { value: true, enumerable: false });
    return row;
  }

  // Ein SQL-Snapshot fuer Zeiger und Paket. Die schwere Vorgaengerkette wird
  // weiterhin erst geladen, wenn die vorhandene exakte Quittung sie benoetigt.
  async function getTagespaketZeilen(userId, day) {
    userId = assertTenant(userId, "getTagespaketZeilen");
    if (!v3StoreReady()) throw new Error("briefing-speicher-nicht-bereit");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day || "")) throw new Error("briefing-tag-ungueltig");
    const L = require("./briefing-lauf");
    const paketSlot = require("./briefing-speicher").SLOT;
    const slots = [paketSlot, L.SLOT_ERFOLG, L.SLOT_FEHLER];
    const erwartet = new Map(slots.map(slot => [`bf-${userId}-${slot}-${day}`, slot]));
    const felder = [...new Set([...PAKET_FELDER, ...L.QUITTUNGSFELDER])];
    const ids = [...erwartet.keys()].map(encodeURIComponent).join(",");
    const filter = `id=in.(${ids})&user_id=eq.${encodeURIComponent(userId)}&limit=4`;
    const { rows, kurz } = await leseBriefingProjektion(filter, userId, felder);
    if (!Array.isArray(rows) || rows.length > slots.length) throw new Error("briefing-lesequittung-ungueltig");
    assertTenantRows(rows, "getTagespaketZeilen", userId);
    const bySlot = new Map();
    for (const row of rows) {
      if (!erwartet.has(row.id) || erwartet.get(row.id) !== row.slot || bySlot.has(row.slot))
        throw new Error("briefing-lesequittung-abweichend");
      const paket = row.slot === paketSlot;
      const zeilenfelder = paket ? PAKET_FELDER : L.QUITTUNGSFELDER;
      bySlot.set(row.slot, projizierteBriefingZeile(row, zeilenfelder, { paket, kurz }));
    }
    return { paket: bySlot.get(paketSlot) || null, erfolg: bySlot.get(L.SLOT_ERFOLG) || null, fehler: bySlot.get(L.SLOT_FEHLER) || null };
  }

  async function getRenderedBriefingV3(userId, slot, day, opts = {}) {
    if (!v3StoreReady()) {
      if (opts.strict) throw new Error("briefing-speicher-nicht-bereit");
      return null;
    }
    if (!userId || !slot || !day) return null;
    try {
      userId = assertTenant(userId, "getRenderedBriefingV3");
      const id = opts.profilHash === undefined ? `bf-${userId}-${slot}-${day}`
        : briefingProfilkontextKennung(userId, day, opts.profilHash);
      if (opts.profilHash !== undefined && slot !== "mandatsbriefing") throw new Error("briefing-lesequittung-ungueltig");
      const ohneKette = opts.ohneKette === true && opts.profilHash === undefined;
      const filter = `id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(userId)}`;
      const options = { timeoutMs: opts.timeoutMs };
      // Für den Versionsnachlauf bleibt die vollständige Zeile gezielt abrufbar.
      const { rows, kurz } = ohneKette
        ? await leseBriefingProjektion(`${filter}&limit=2`, userId, PAKET_FELDER, options)
        : { rows: await tenantRequest(`/rest/v1/briefings?${filter}&select=*&limit=2`, userId, options) };
      if (!Array.isArray(rows) || rows.length > 1) throw new Error("briefing-lesequittung-ungueltig");
      assertTenantRows(rows, "getRenderedBriefingV3", userId);
      if (rows[0] && rows[0].id !== id) throw new Error("briefing-lesequittung-abweichend");
      if (!rows.length) return null;
      return ohneKette ? projizierteBriefingZeile(rows[0], PAKET_FELDER, { paket: true, kurz }) : rows[0];
    } catch (error) {
      if (opts.strict) throw error;
      console.error("[v3Store] getRenderedBriefingV3 fehlgeschlagen:", protokollFehler(error));
      return null;
    }
  }

  // Nur die hashgebundene Briefingausgabe fuer einen Fenstercheckpoint. Eine
  // JSONB-Projektion: keine mehrfach dekomprimierte History/Lage/private Reviews.
  async function getBriefingFenstergrundlage(userId, day, deps = {}) {
    userId = assertTenant(userId, "getBriefingFenstergrundlage");
    if (!(deps.bereit === undefined ? v3StoreReady() : deps.bereit === true)
      || !/^\d{4}-\d{2}-\d{2}$/.test(day || "")) throw Error("briefing-fenster-speicher-nicht-bereit");
    const id = `bf-${userId}-mandatsbriefing-${day}`;
    const request = deps.request || ((url, opts) => tenantRequest(url, userId, opts));
    const rows = await request(`/rest/v1/briefings?id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(userId)}`
      + "&slot=eq.mandatsbriefing&select=id,user_id,slot,generated_at,briefing:payload->briefing,"
      + "inhaltHash:payload->>inhaltHash,erzeugtAm:payload->>erzeugtAm,profilHash:payload->>profilHash&limit=2");
    if (!Array.isArray(rows) || rows.length > 1) throw Error("briefing-fenster-leseantwort");
    assertTenantRows(rows, "getBriefingFenstergrundlage", userId);
    if (rows[0] && (rows[0].id !== id || rows[0].slot !== "mandatsbriefing")) throw Error("briefing-fenster-bindung");
    return rows[0] || null;
  }

  // EIN begrenzter Zeilenlesevorgang fuer die Fensterkette. Der eingebettete
  // Kettenstand (payload.vorherigerStand) wird genau einmal detoastet und danach
  // im Speicher abgelaufen. Die fruehere Fassung navigierte je Stufe mit einem
  // weiteren jsonb-`->`; jede Tiefe kopierte dabei einen kompletten Teilbaum, was
  // bei tiefen Ketten (mehrere MB je Stufe, kumulativ ueber 100 MB je Abfrage) den
  // Instanzspeicher sprengte und PostgreSQL am 07.12.2026 waehrend der
  // Morgenbriefingerzeugung hart beendete. Gelesen wird ausschliesslich die EIGENE
  // Zeile des Mandats (id + user_id + slot gebunden, assertTenantRows). Das Payload
  // enthaelt bewusst den eingebetteten Vorstand samt eigener `lage`/`pruefung`;
  // diese sind mandanteneigen und koennen ohne die teure DB-Tiefennavigation nicht
  // umgangen werden. Der Transfer ist gegenueber dem frueheren kumulativen
  // DB-Kopieren (~100 MB) auf eine Zeile je Aufruf begrenzt.
  async function leseBriefingFensterZeile(userId, day, funktion, deps = {}) {
    userId = assertTenant(userId, funktion);
    const id = `bf-${userId}-mandatsbriefing-${day}`;
    const request = deps.request || ((url, opts) => tenantRequest(url, userId, opts));
    const rows = await request(`/rest/v1/briefings?id=eq.${encodeURIComponent(id)}&user_id=eq.${encodeURIComponent(userId)}`
      + "&slot=eq.mandatsbriefing&select=id,user_id,slot,payload&limit=2");
    if (!Array.isArray(rows) || rows.length > 1) throw Error("briefing-fenster-leseantwort");
    assertTenantRows(rows, funktion, userId);
    if (rows[0] && (rows[0].id !== id || rows[0].slot !== "mandatsbriefing")) throw Error("briefing-fenster-bindung");
    return rows[0] || null;
  }

  // Nur ein benoetigter Vorwert der bestehenden CAS-Kette, niemals mandantenfremde
  // Daten. Welche Stufe gebunden ist, klaert vorher `getBriefingFensterKette`.
  //
  // `deps.zeile` ist die von `getBriefingFensterKette` bereits gelesene Zeile. Sie wird
  // erneut gegen Mandat, Tag und Slot geprueft — eine falsche Zeile ist ein Fehler, keine
  // stille Ausweichlesung. Ohne `deps.zeile` bleibt der alte Weg (eine Zeile lesen).
  async function getBriefingFensterVorgaenger(userId, day, tiefe, deps = {}) {
    userId = assertTenant(userId, "getBriefingFensterVorgaenger");
    const { MAX_VORGAENGER } = require("./briefing-speicher");
    if (!(deps.bereit === undefined ? v3StoreReady() : deps.bereit === true)
      || !/^\d{4}-\d{2}-\d{2}$/.test(day || "") || !Number.isSafeInteger(tiefe) || tiefe < 1
      || tiefe > MAX_VORGAENGER)
      throw Error("briefing-fenster-speicher-nicht-bereit");
    let zeile = deps.zeile;
    if (zeile === undefined || zeile === null) {
      zeile = await leseBriefingFensterZeile(userId, day, "getBriefingFensterVorgaenger", deps);
    } else {
      const erwarteteId = `bf-${userId}-mandatsbriefing-${day}`;
      if (typeof zeile !== "object" || zeile.id !== erwarteteId
        || zeile.user_id !== userId || zeile.slot !== "mandatsbriefing")
        throw Error("briefing-fenster-bindung");
    }
    if (!zeile) return null;
    // Stufe N liegt unter `.payload.vorherigerStand` der Stufe N-1; erst eine
    // Ebene absteigen, dann je Schritt in den eingebetteten Kettenstand.
    let stand = zeile;
    for (let d = 0; d < tiefe && stand && typeof stand === "object"; d++) stand = stand.payload?.vorherigerStand ?? null;
    if (!stand || typeof stand !== "object") return null;
    const p = stand.payload && typeof stand.payload === "object" ? stand.payload : {};
    return {
      id: stand.id ?? null, user_id: stand.user_id ?? null, slot: stand.slot ?? null,
      generated_at: stand.generated_at ?? null, briefing: p.briefing, paketVersion: p.version,
      mandat: p.mandat, tag: p.tag, profilHash: p.profilHash, erzeugtAm: p.erzeugtAm,
      inhaltHash: p.inhaltHash, profilHashVersion: p.profilHashVersion,
      gespeicherterBriefingHash: p.quellenStand?.briefingHash
    };
  }

  // Ein Tag kann durch Nachzugstaende viele Versionen in seiner CAS-Kette tragen.
  // Dann reicht ein einzelner Vorwert nicht. Diese Abtastung liest die Zeile EINMAL
  // und laeuft die Kette im Speicher ab — keine wiederholte Tiefennavigation in der
  // Datenbank. Die gebundene Fassung wird ueber `getBriefingFensterVorgaenger`
  // gelesen und strikt gegen die Quittung geprueft.
  //
  // Die bereits gelesene Zeile liegt nicht-zufaellend auf dem Rueckgabearray
  // (`kette.zeile`). Der Aufrufer gibt sie an `getBriefingFensterVorgaenger` weiter
  // und spart damit einen ZWEITEN Volltransfer derselben Zeile (bei den groessten
  // Briefings mehrere MB je Mandat). Nicht aufzaehlbar, damit Iteration, Vergleich
  // und JSON-Ausgabe des Arrays unveraendert bleiben.
  async function getBriefingFensterKette(userId, day, opts = {}) {
    userId = assertTenant(userId, "getBriefingFensterKette");
    if (!(opts.bereit === undefined ? v3StoreReady() : opts.bereit === true)
      || !/^\d{4}-\d{2}-\d{2}$/.test(day || "")) throw Error("briefing-fenster-speicher-nicht-bereit");
    const { MAX_VORGAENGER } = require("./briefing-speicher");
    const grenze = Number.isSafeInteger(opts.tiefe) && opts.tiefe > 0
      ? Math.min(opts.tiefe, MAX_VORGAENGER) : MAX_VORGAENGER;
    const zeile = await leseBriefingFensterZeile(userId, day, "getBriefingFensterKette", opts);
    if (!zeile) return [];
    const stufen = [];
    let stand = zeile.payload && typeof zeile.payload === "object" ? zeile.payload.vorherigerStand : null;
    while (stand && typeof stand === "object" && stufen.length < grenze) {
      const erzeugtAm = stand.payload?.erzeugtAm ?? null;
      const generatedAt = stand.generated_at ?? null;
      if (erzeugtAm === null && generatedAt === null) break;
      stufen.push({ tiefe: stufen.length + 1, erzeugtAm, generatedAt });
      stand = stand.payload?.vorherigerStand ?? null;
    }
    Object.defineProperty(stufen, "zeile", { value: zeile, enumerable: false });
    return stufen;
  }

  return {
    getRenderedBriefingV3,
    getTagespaketZeilen,
    getBriefingFenstergrundlage,
    getBriefingFensterVorgaenger,
    getBriefingFensterKette
  };
}

module.exports = { bindeAusgabeLesen };
