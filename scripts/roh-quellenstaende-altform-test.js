"use strict";

// Helmut — Alte und neue Stand-Hash-Form muessen beim LESEN beide gelten.
// =============================================================================================
// BELEGTER ANLASS (02.12.2026, Production): F9 aenderte `standHash` so, dass nur noch
// inhaltliche Felder eingehen. Bestehende Archivzeilen behalten aber ihren alten
// Schluessel (volle `raw`-Projektion). Danach scheiterten 486 Artikel in 18 Minuten mit
// `quellenstand-bindung`, obwohl Inhalt und Schluessel unveraendert waren.
//
// Diese Suite prueft die reine Archivlogik mit einer In-Memory-Attrappe: keine Datenbank,
// kein Netz, keine Modellaufrufe.
const A = require("node:assert/strict");
const crypto = require("node:crypto");
const R = require("../lib/helmut/roh-quellenstaende");

const ID = "rd-" + "a".repeat(64);
const STORE = "main";
const key = (id, hash) => `${STORE}-rohstand-${id.slice(3)}-${hash}`;

function dokument() {
  return {
    id: ID, url: "https://example.invalid/artikel", canonical_url: "https://example.invalid/artikel",
    title: "Synthetischer Titel", summary: "Synthetischer Inhalt ohne Personenbezug.",
    published_at: "2026-12-02T00:00:00.000Z", source_name: "Beispielamt",
    // Kein inhaltliches raw-Feld: genau der Fall, an dem F9/F14 kippten.
    raw: { sourcePriority: 95, retrievalPathId: "weg-7" }
  };
}

// EHRLICHE POSTGREST-ATTRAPPE (04.12.2026). Die fruehere Attrappe lieferte immer
// `{id,data}` — auch wenn der Code `?select=id` anfragte. Damit blieb ein kaputter Fix
// gruen (`return=representation` lieferte in Wahrheit nur `id`). Die Attrappe bildet die
// Spaltenprojektion jetzt nach: `select=id` -> nur `{id}`, `select=id,data` -> beides.
function spalten(pfad) {
  const m = /[?&]select=([^&]+)/.exec(pfad);
  return m ? m[1].split(",").map(decodeURIComponent) : ["*"];
}
function projiziere(row, cols) {
  if (cols.includes("*")) return { ...row };
  const out = {};
  for (const c of cols) if (Object.hasOwn(row, c)) out[c] = row[c];
  return out;
}
function attrappe({ gegenlesenLeer = false } = {}) {
  const zeilen = new Map();
  const geschrieben = [];
  const request = async (pfad, optionen = {}) => {
    const cols = spalten(pfad);
    if (optionen.method === "POST") {
      geschrieben.push(pfad);
      const { id, data } = JSON.parse(optionen.body);
      if (zeilen.has(id)) { const e = Error("duplicate key"); e.status = 409; throw e; }
      zeilen.set(id, data);
      if (/return=representation/i.test(optionen.headers?.Prefer || "")) return [projiziere({ id, data }, cols)];
      return null;
    }
    if (gegenlesenLeer) return []; // Gegenlesen sah die eigene Zeile nicht (Production 04.12.)
    const mi = /[?&]id=in\.\(([^)]*)\)/.exec(pfad);
    if (mi) {
      const ids = mi[1].split(",").map(decodeURIComponent);
      return ids.filter(id => zeilen.has(id)).map(id => projiziere({ id, data: zeilen.get(id) }, cols));
    }
    const m = /[?&]id=eq\.([^&]+)/.exec(pfad);
    const id = m && decodeURIComponent(m[1]);
    if (!id) throw Error("attrappe-pfad");
    return zeilen.has(id) ? [projiziere({ id, data: zeilen.get(id) }, cols)] : [];
  };
  return { zeilen, geschrieben, request };
}

// Unabhaengige Nachbildung der Formel VOR F9: volles raw, rekursiv sortiert.
const kanonisch = (value) => Array.isArray(value) ? value.map(kanonisch)
  : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, kanonisch(value[k])])) : value;
const altFormel = (row) => crypto.createHash("sha256").update(JSON.stringify([
  row.id, row.url, row.canonical_url, row.title, row.summary ?? null,
  row.published_at && Number.isFinite(Date.parse(row.published_at)) ? new Date(row.published_at).toISOString() : row.published_at ?? null,
  row.source_name ?? null, kanonisch(row.raw ?? null)
])).digest("hex");

async function main() {
  const d = dokument();
  const neu = R.standHash(d);
  const alt = altFormel(d);
  // Regression 02.12.2026: F15 serialisierte raw OHNE `kanonisch`. Damit war die
  // Altformel bei mehreren raw-Schluesseln nicht reproduzierbar -> 89 Artikel.
  A.equal(R.standHashMitRaw(d), alt, "Altformel muss raw rekursiv sortiert hashen (wie vor F9)");
  A.notEqual(neu, alt, "Die beiden Formen sind fuer dieses Dokument verschieden (sonst prueft der Test nichts)");
  const verschachtelt = { ...d, raw: { retrievalPathId: "weg-7", meta: { z: 1, a: { y: 2, b: 3 } } } };
  A.equal(R.standHashMitRaw(verschachtelt), altFormel(verschachtelt), "Auch verschachtelte raw-Schluessel werden sortiert");

  // ── 1 · Alte Zeile unter ihrem alten Schluessel bleibt lesbar ──────────────────────────
  {
    const { zeilen, request } = attrappe();
    zeilen.set(key(ID, alt), { version: 1, quellenHash: alt, dokument: d });
    const archiv = R.erzeuge({ request, storeId: STORE });
    const gelesen = await archiv.lesen(ID, alt);
    A.deepEqual(gelesen, d, "Altform (volles raw) muss gelesen werden");
    A.equal(await archiv.lesen(ID, neu), null, "Unter dem neuen Schluessel liegt nichts");
  }

  // ── 2 · Neue Zeile wird mit dem neuen Hash geschrieben und gelesen ────────────────────
  {
    const { request } = attrappe();
    const archiv = R.erzeuge({ request, storeId: STORE });
    const hash = await archiv.sichern(d);
    A.equal(hash, neu, "Geschrieben wird die neue inhaltliche Form");
    A.deepEqual(await archiv.lesen(ID, neu), d);
  }

  {
    const regal = attrappe();
    let lesungen = 0;
    const request = (url, opts) => {
      if (!opts?.method) lesungen++;
      return regal.request(url, opts);
    };
    const archiv = R.erzeuge({ request, storeId: STORE, pflegeauftrag: true });
    A.equal(await archiv.sichern(d), neu);
    A.equal(await archiv.sichern({ ...d, retrieved_at: "2026-12-03T08:00:00Z" }), neu);
    A.equal(lesungen, 1, "dieselbe bestätigte Originalfassung liest der Auftrag einmal");
    await A.rejects(archiv.sichern({ ...d, raw: { transport: "x".repeat(9 * 1024 * 1024) } }), /quellenstand-zu-gross/);
    const andererAuftrag = R.erzeuge({ request, storeId: STORE, pflegeauftrag: true });
    A.equal(await andererAuftrag.sichern(d), neu);
    A.equal(lesungen, 2, "ein neuer Auftrag prüft die Originalfassung erneut");
    A.equal(regal.geschrieben.length, 1);
  }

  // ── 3 · Ein echter Widerspruch bleibt gesperrt ────────────────────────────────────────
  {
    const { zeilen, request } = attrappe();
    const manipuliert = { ...d, summary: "Anderer Text" };
    zeilen.set(key(ID, alt), { version: 1, quellenHash: alt, dokument: manipuliert });
    const archiv = R.erzeuge({ request, storeId: STORE });
    await A.rejects(() => archiv.lesen(ID, alt), /quellenstand-bindung/,
      "Inhalt passt zu keinem der beiden Hashes -> weiterhin fail-closed");
  }

  // ── 4 · Der gespeicherte Quellenhash muss zum Schluessel passen ───────────────────────
  {
    const { zeilen, request } = attrappe();
    zeilen.set(key(ID, alt), { version: 1, quellenHash: "c".repeat(64), dokument: d });
    const archiv = R.erzeuge({ request, storeId: STORE });
    await A.rejects(() => archiv.lesen(ID, alt), /quellenstand-bindung/,
      "Zeile mit fremdem quellenHash wird nicht akzeptiert");
  }

  // ── 5 · Stapellesen nutzt dieselbe Pruefung ───────────────────────────────────────────
  {
    const { zeilen, request } = attrappe();
    zeilen.set(key(ID, alt), { version: 1, quellenHash: alt, dokument: d });
    const archiv = R.erzeuge({ request, storeId: STORE });
    const st = await archiv.leseStapel([{ rohId: ID, stand: alt }]);
    A.equal(st.length, 1); A.equal(st[0].rohId, ID); A.deepEqual(st[0].dokument, d);
  }

  // ── 6 · Production 04.12.2026: Schreibantwort belegt, Gegenlesen bleibt blind ─────────
  // Der Gegenlesevorgang sah die gerade geschriebene Zeile nicht; 174 Artikel wurden
  // dadurch gesperrt, obwohl ihre Zeilen im Store lagen. Die Schreibantwort ist der Beleg.
  // Die Attrappe liefert bei `select=id` NUR `id` — der Fix MUSS `select=id,data` senden.
  {
    const { zeilen, geschrieben, request } = attrappe({ gegenlesenLeer: true });
    const archiv = R.erzeuge({ request, storeId: STORE });
    A.equal(await archiv.sichern(d), neu, "Schreibantwort bestaetigt die Zeile ohne Gegenlesen");
    A.equal(zeilen.size, 1, "Es wurde genau eine Zeile geschrieben");
    A.equal(geschrieben.length, 1, "Genau ein POST");
    A.match(geschrieben[0], /[?&]select=id,data(?:&|$)/,
      "POST muss `select=id,data` anfragen, sonst liefert return=representation kein data");
  }

  // ── 7 · Ohne Schreibantwort und ohne Gegenlesen bleibt es fail-closed ─────────────────
  {
    const request = async (pfad, optionen = {}) => (optionen.method === "POST" ? null : []);
    const archiv = R.erzeuge({ request, storeId: STORE });
    await A.rejects(() => archiv.sichern(d), /quellenstand-nicht-bestaetigt/,
      "Ohne jeden Beleg bleibt der Stand unbestätigt, keine kuenstliche Vollstaendigkeit");
  }

  // ── 8 · Doppelter Schluessel (409) + leerer Readback bleibt fail-closed ───────────────
  {
    const { zeilen, request } = attrappe({ gegenlesenLeer: true });
    zeilen.set(key(ID, neu), { version: 1, quellenHash: neu, dokument: d });
    const archiv = R.erzeuge({ request, storeId: STORE });
    await A.rejects(() => archiv.sichern(d), /quellenstand-nicht-bestaetigt/,
      "409 ohne sichtbaren Readback ist kein Beleg");
  }

  // ── 9 · Transportfehler + leerer Readback wird durchgereicht (nicht verschluckt) ─────
  {
    const request = async (pfad, optionen = {}) => {
      if (optionen.method === "POST") throw Error("Supabase storage failed (503): unavailable");
      return [];
    };
    const archiv = R.erzeuge({ request, storeId: STORE });
    await A.rejects(() => archiv.sichern(d), /failed \(503\)/,
      "Transportfehler bleibt als Transportfehler erkennbar");
  }

  // ── 10 · Antwort mit fremdem quellenHash wird nicht als Beleg akzeptiert ─────────────
  {
    const request = async (pfad, optionen = {}) => {
      if (optionen.method === "POST") {
        const { id } = JSON.parse(optionen.body);
        return [{ id, data: { version: 1, quellenHash: "c".repeat(64), dokument: d } }];
      }
      return [];
    };
    const archiv = R.erzeuge({ request, storeId: STORE });
    await A.rejects(() => archiv.sichern(d), /quellenstand-nicht-bestaetigt/,
      "Schreibantwort mit fremdem Hash bestaetigt die Zeile nicht");
  }

  console.log("PASS 10 Archivfaelle: Altform lesbar, neue Form schreibbar, Schreibquittung belegt, Widerspruch/409/Transport/fremder Hash bleiben gesperrt");
}

main().catch((e) => { console.error(e); process.exit(1); });
