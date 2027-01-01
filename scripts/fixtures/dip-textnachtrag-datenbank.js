"use strict";

// Nachgelieferter DIP-Text gegen echtes PostgreSQL und PostgREST: echter Speicherpfad, echte Funktion helmut_raw_document_cas.
// Keine eigene Datenbank: Der Pflichtnachweis auth-quellen-kern-datenbank-test.js stellt sie. Alle Inhalte sind erfunden.
const assert = require("node:assert/strict");
const TEXT = "Kleine Anfrage der Abgeordneten Mara Beispiel. Die Förderung der Beispielregionen läuft zum Jahresende aus. Wie viele Vorhaben sind betroffen?";

async function pruefe({ psql, base }) {
  assert.equal(new URL(base).hostname, "127.0.0.1");
  const alt = Object.fromEntries(["HELMUT_V3_STORE", "HELMUT_QUELLEN_ARBEITSFENSTER", "HELMUT_STORE_CACHE_MS"].map(k => [k, process.env[k]]));
  Object.assign(process.env, { HELMUT_V3_STORE: "1", HELMUT_QUELLEN_ARBEITSFENSTER: "on", HELMUT_STORE_CACHE_MS: "0" });
  try {
    const S = require("../../lib/helmut/storage"), DIP = require("../../lib/helmut/dip"), R = require("../../lib/helmut/roh-quellenstaende");
    const { dipDocToRawItem } = require("../../lib/helmut/scheduler");
    const item = (nr, text) => {
      const d = DIP.normalizeDrucksache({ id: String(290000 + nr), titel: `Beispielregionen: "Förderung, Umfang" & Dauer ${nr}`, datum: "2026-12-28", drucksachetyp: "Kleine Anfrage",
        dokumentart: "Drucksache", wahlperiode: 21, urheber: [{ titel: "Fraktion Beispiel", bezeichnung: "Beispiel", einbringer: false, rolle: null }],
        fundstelle: { pdf_url: `https://dserver.bundestag.de/btd/21/0${String(nr).slice(0, 2)}/210${nr}.pdf` }, vorgangsbezug: [{ id: String(340000 + nr), titel: "Beispielregionen", vorgangstyp: "Kleine Anfrage" }] });
      return { ...dipDocToRawItem({ ...d, ...(text ? { volltext: { auszug: text, zeichen: text.length, hash: "c".repeat(64) } } : {}) }), retrievalPathId: "rp-dip" };
    };
    const speichere = i => S.persistiereRohdokumenteWarteschlange([i], { tagesauswahl: true });
    const zeile = id => JSON.parse(psql(`select to_jsonb(r) from public.raw_documents r where id='${id}'`));
    const archiv = id => Number(psql(`select count(*) from public.helmut_store where id like '%-rohstand-${id.slice(3)}-%'`));

    const erste = await speichere(item(9896)), [id] = erste.neuIds, vorher = zeile(id);
    assert.equal(vorher.summary, "Fraktion Beispiel");
    const zweite = await speichere(item(9896, TEXT)), nachher = zeile(id);
    assert.ok(nachher.summary.includes(TEXT)); assert.ok(Date.parse(nachher.retrieved_at) > Date.parse(vorher.retrieved_at));
    assert.deepEqual({ ...nachher, summary: 0, retrieved_at: 0 }, { ...vorher, summary: 0, retrieved_at: 0 });
    assert.equal(zweite.artikelFehler.length, 0); assert.equal(zweite.quellenstaende[id], R.standHash(nachher));
    assert.equal(psql(`select count(*) from public.raw_documents where url='${vorher.url}'`), "1"); assert.equal(archiv(id), 2);
    assert.ok((await S.ladeRohdokumentStaende([id], zweite.quellenstaende))[0].summary.includes(TEXT));
    await assert.rejects(S.ladeRohdokumentStaende([id], erste.quellenstaende), e => e.message === "quellenstand-metadatenabweichung");
    await speichere(item(9896, TEXT)); await speichere(item(9896));
    assert.deepEqual(zeile(id), nachher); assert.equal(archiv(id), 2);
    console.log("PASS DIP-Text nachgeliefert: eine Dokumentzeile trägt ihn, Wiederholung und Lesung ohne Text ändern nichts");

    // Die Zeile wird zwischen Lesen und Schreiben geleert: Der Auslöser stellt den zweiten Schreiber im selben Augenblick nach.
    const offen = await speichere(item(9897)), [id2] = offen.neuIds;
    const echt = global.fetch; let geleert = 0;
    global.fetch = async (url, opts) => {
      if (String(url).includes("/rpc/helmut_raw_document_cas") && !geleert++) psql(`update public.raw_documents set summary=null where id='${id2}'`);
      return echt(url, opts);
    };
    let konflikt;
    try { konflikt = await speichere(item(9897, TEXT)); } finally { global.fetch = echt; }
    assert.equal(geleert, 1); assert.equal(zeile(id2).summary, null); assert.deepEqual(konflikt.artikelFehler.map(f => f.id), [id2]);
    console.log("PASS DIP-Text nachgeliefert: zwischenzeitlich geänderte Zeile bleibt unangetastet und wird gemeldet");
  } finally { for (const [k, v] of Object.entries(alt)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}
module.exports = { pruefe };
