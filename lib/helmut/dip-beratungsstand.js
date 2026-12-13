"use strict";

// Oeffentliche, unveraenderliche DIP-Belege. Keine Kunden-/Modellinhalte.
// Schreibzugriff nur aus dem regulaeren DIP-Quellenauftrag; Produktzugriff nur GET.
const F = require("./dip-vorgangsfakten");
const Q = require("./dip-quellfelder");
const { isDeepStrictEqual:same } = require("node:util");
const { hash } = require("./briefing-speicher");

function trenneVerkuendungen(stand) {
  const { verkuendungen, ...vorgang } = stand.vorgang;
  if (!verkuendungen) return { basis: stand, zusatz: null };
  const { hash: _, ...daten } = stand;
  const core = { ...daten, vorgang };
  const basis = { ...core, hash: hash(core) };
  const meta = { version: 1, basisHash: basis.hash, verkuendungen };
  return { basis, zusatz: { ...meta, hash: hash(meta) } };
}

function bindeVerkuendungen(basis, zusatz) {
  if (!basis || !zusatz || typeof zusatz !== "object" || Object.keys(zusatz).length !== 4
      || zusatz.version !== 1 || zusatz.basisHash !== basis.hash) return basis;
  const { hash: bezeichner, ...meta } = zusatz;
  const verkuendungen = F.pruefeVerkuendungen({ ...basis.vorgang, verkuendungen: meta.verkuendungen }, basis.gelesenAm);
  if (!verkuendungen || bezeichner !== hash(meta)) return basis;
  const { hash: _, ...daten } = basis;
  const core = { ...daten, vorgang: { ...basis.vorgang, verkuendungen } };
  return F.pruefeVorgangsstand({ ...core, hash: hash(core) });
}
const fail = () => { throw new Error("dip-beratungsstand-speicher"); };
function speicher({ request, storeId, now=Date.now, deadlineMs=Infinity, pruefeAuftrag }) {
  if (typeof request !== "function" || !/^[a-zA-Z0-9_-]{1,100}$/.test(storeId||"") || storeId.includes("-p-")) fail();
  const check=()=>{ pruefeAuftrag?.(); if (now()>=deadlineMs) fail(); };
  const prefix=id=> { if (!/^[1-9]\d{0,11}$/.test(id||"")) fail(); return `${storeId}-dipstand-${id}-`; };
  function pruefe(rows,id) {
    if (!Array.isArray(rows) || rows.length>1) fail();
    if (!rows.length) return null;
    const s=F.pruefeVorgangsstand(rows[0].data);
    if (s.vorgang.id!==id || rows[0].id!==prefix(id)+s.hash) fail();
    return s;
  }
  const zusatzId = basis => `${storeId}-dipverkuendung-${basis.vorgang.id}-${basis.hash}`;
  const sortierung = "&select=id,data&order=data-%3E%3EgelesenAm.desc,id.desc";
  async function lesen(id) {
    check();
    const rows = await request(`/rest/v1/helmut_store?id=like.${prefix(id)}*` + sortierung + "&limit=1");
    check();
    return pruefe(rows, id);
  }
  return {
    lesen,
    async leseMehrere(ids) {
      if (!Array.isArray(ids) || ids.length > 12) fail();
      const byId = new Map(), praefixe = new Map(ids.map(id => [id, prefix(id)]));
      if (praefixe.size > 1) {
        try {
          check();
          const filter = [...praefixe.values()].map(p => `id.like.${p}*`).join(",");
          const rows = await request(`/rest/v1/helmut_store?or=(${filter})` + sortierung + `&limit=${praefixe.size}`);
          check();
          if (!Array.isArray(rows) || rows.length > praefixe.size) fail();
          const zugeordnet = rows.map(row => {
            const id = [...praefixe].find(([, p]) => typeof row?.id === "string" && row.id.startsWith(p))?.[0];
            if (!id) fail();
            return { id, row };
          });
          for (const { id, row } of zugeordnet) {
            // Globale Reihenfolge entspricht je Kennung dem Einzelleser.
            // Ein defekter neuester Stand darf nicht durch einen alten ersetzt werden.
            if (byId.has(id)) continue;
            try { byId.set(id, pruefe([row], id)); } catch { byId.set(id, null); }
          }
        } catch { /* Ohne bestaetigte Sammelantwort greifen die Einzelleser. */ }
      }
      for (const id of ids) {
        if (byId.has(id)) continue;
        // Aeltere oder fehlende Vorgangsstaende koennen aus dem globalen Limit fallen.
        try { byId.set(id, await lesen(id)); } catch { byId.set(id, null); }
      }
      const passende = new Map([...byId.values()].filter(basis => basis && basis.vorgang.wahlperiode === 21
        && basis.vorgang.vorgangstyp === "Gesetzgebung").map(basis => [zusatzId(basis), basis]));
      if (passende.size) {
        try {
          check();
          const rows = await request(`/rest/v1/helmut_store?id=in.(${[...passende.keys()].join(",")})&select=id,data`);
          check();
          if (Array.isArray(rows) && rows.length <= passende.size && new Set(rows.map(r => r?.id)).size === rows.length) {
            for (const row of rows) {
              const basis = passende.get(row?.id);
              if (basis) byId.set(basis.vorgang.id, bindeVerkuendungen(basis, row.data));
            }
          }
        } catch { /* Optionaler Beleg fehlt. Der bestaetigte Beratungsstand bleibt lesbar. */ }
      }
      return byId;
    },
    async speichern(value) {
      const s = F.pruefeVorgangsstand(value);
      // Eigener Namensraum: beim App-Rueckweg kann der alte Leser den
      // unveraenderten Basisstand lesen. Beide Zeilen entstehen atomar.
      const { basis, zusatz } = trenneVerkuendungen(s);
      const id = prefix(basis.vorgang.id) + basis.hash;
      const zeile = { id, data: basis };
      const zusatzZeile = zusatz && { id: zusatzId(basis), data: zusatz };
      check();
      // Insert-only. Selbst eine verlorene Antwort wird nur durch exaktes Ruecklesen bestaetigt.
      try { await request("/rest/v1/helmut_store?on_conflict=id",{ method:"POST",
        headers:{ Prefer:"resolution=ignore-duplicates,return=representation" },body:JSON.stringify(zusatzZeile ? [zeile, zusatzZeile] : zeile) }); }
      catch { /* Unbekannter Schreibausgang: kein erneuter Schreibversuch. */ }
      check();
      const filter = zusatzZeile ? `in.(${id},${zusatzZeile.id})` : `eq.${id}`;
      const rows = await request(`/rest/v1/helmut_store?id=${filter}&select=id,data`);
      check();
      if (!Array.isArray(rows) || rows.length !== (zusatzZeile ? 2 : 1)) fail();
      const gelesen = pruefe(rows.filter(row => row?.id === id), s.vorgang.id);
      if (!same(gelesen, basis)) fail();
      const read = zusatzZeile ? bindeVerkuendungen(gelesen, rows.find(row => row?.id === zusatzZeile.id)?.data) : gelesen;
      if (!same(read, s)) fail();
      return read;
    }
  };
}
function standardSpeicher(options={}) {
  const S=require("./storage");
  return speicher({ ...options,request:S.supabaseRequest,storeId:process.env.HELMUT_SUPABASE_STORE_ID||"main" });
}
function bezuege(doc) { return Q.lese(doc)?.vorgangsbezug || []; }
async function aktualisiere(documents,deps={}) {
  const now=deps.now||Date.now;
  const check=()=>{ deps.pruefeAuftrag?.(); if(now()>=deps.deadlineMs) fail(); };
  const store=deps.speicher||standardSpeicher({now,deadlineMs:deps.deadlineMs,pruefeAuftrag:check}), gelesen=[];
  const ids=[...new Set(documents.flatMap(d=>bezuege({ ...d,sourceId:"dip",publishedAt:d.date,documentType:d.type }).map(v=>v.id)))].slice(0,12);
  let versucht=0;
  for (const id of ids) {
    if (versucht>=2 || !Number.isFinite(deps.deadlineMs) || deps.deadlineMs-now()<25000) break;
    try {
      check();
      const old=await store.lesen(id);
      if (old && now()-Date.parse(old.gelesenAm)>=0 && now()-Date.parse(old.gelesenAm)<30*60000) continue;
      versucht++;
      const s=await F.lese({ vorgangId:id,tag:new Date(now()).toISOString().slice(0,10) },deps);
      check();
      await store.speichern(s); gelesen.push(id);
    } catch {
      // Gesunder Dokumentinhalt bleibt erhalten; fehlender Stand wird nie rekonstruiert.
      // Kein Nachladen durch Produktleser und keine Wiederholung in diesem Auftrag.
    }
  }
  return gelesen;
}
async function mitGespeichertenStaenden(documents,deps={}) {
  if (!Array.isArray(documents) || !documents.some(d=>bezuege(d).length)) return documents;
  const store=deps.speicher||standardSpeicher();
  const ids = [...new Set(documents.flatMap(d => bezuege(d).map(v => v.id)))].slice(0, 12);
  const byId = store.leseMehrere ? await store.leseMehrere(ids) : new Map();
  if (!store.leseMehrere) for (const id of ids) {
    try { byId.set(id, await store.lesen(id)); } catch { byId.set(id, null); }
  }
  return documents.map(d=>bezuege(d).length ? { ...d,dipBeratungsstaende:bezuege(d).map(v=>byId.get(v.id)||null) } : d);
}
function unbekannterStand(vorgangId, titel, artikelUrl) {
  return { version:1,vorgangId,titel,artikelUrl,
    originalUrl:`https://dip.bundestag.de/vorgang/-/${vorgangId}`,stand:"unbekannt",
    folgestand:"unbekannt",dokumentdatum:null,aktualisiert:null,gelesenAm:null,positionenVollstaendig:false,schritte:[] };
}
function anzeigeAusProjektion(doc, url) {
  const refs = doc?.dip_beratungsstaende;
  if (doc?.source_id !== "dip" || doc.url !== url || (doc.canonical_url && doc.canonical_url !== url)
    || !/^[a-f0-9]{64}$/.test(doc.dip_hash || "") || !Array.isArray(refs) || refs.length > 20
    || refs.some(ref => !/^[1-9][0-9]{0,11}$/.test(ref?.vorgangId || "") || typeof ref?.titel !== "string")) return null;
  return refs.map(({ vorgangId, titel, stand }) => {
    const basis = unbekannterStand(vorgangId, titel, url);
    if (!stand || typeof stand.titel !== "string" || typeof stand.stand !== "string"
      || !Array.isArray(stand.schritte) || stand.schritte.length > 12
      || !Number.isFinite(Date.parse(stand.gelesenAm)) || Date.parse(stand.gelesenAm) > Date.now()) return basis;
    const verkuendungen = F.pruefeVerkuendungen({ wahlperiode:21, vorgangstyp:"Gesetzgebung",
      verkuendungen:stand.verkuendungen }, stand.gelesenAm);
    return { ...basis, ...(verkuendungen ? { verkuendungen } : {}),
      titel:stand.titel, stand:stand.stand, dokumentdatum:stand.dokumentdatum,
      aktualisiert:stand.aktualisiert, gelesenAm:stand.gelesenAm,
      positionenVollstaendig:stand.positionenVollstaendig, schritte:stand.schritte };
  });
}
function anzeige(doc,displayedUrl) {
  const q=Q.lese(doc);
  if (!q) {
    // Echter Altbestand hat teilweise noch keinen Quellfelderbeleg. Daraus
    // werden keine Vorgangsangaben, aber eine ausdruecklich fehlende Zuordnung.
    if ((doc?.sourceId ?? doc?.source_id)!=="dip") return null;
    const original=doc.url || doc.canonical_url;
    if (displayedUrl && displayedUrl!==original || doc.canonical_url && doc.canonical_url!==original) return null;
    try {
      const u=new URL(original);
      return u.protocol==="https:" && u.hostname==="dserver.bundestag.de"
        && !u.username && !u.password && !u.port && !u.search
        && /^\/(?:bt[dp]|br[dp])\/\d{2}\/[^?]+\.pdf$/.test(u.pathname) ? [] : null;
    } catch { return null; }
  }
  if (displayedUrl && displayedUrl!==q.bindung.url) return null;
  if (!q.vorgangsbezug?.length) return [];
  return q.vorgangsbezug.map((ref,i)=> {
    const unknown=unbekannterStand(ref.id,ref.titel,q.bindung.url);
    try {
      const s=F.pruefeVorgangsstand(doc.dipBeratungsstaende?.[i]);
      if (s.vorgang.id!==ref.id || s.vorgang.vorgangstyp!==ref.vorgangstyp
        || Date.parse(s.gelesenAm)>Date.now()) return unknown;
      return { ...unknown, ...(s.vorgang.verkuendungen ? { verkuendungen:s.vorgang.verkuendungen } : {}),
        titel:s.vorgang.titel,stand:s.vorgang.beratungsstand||"unbekannt",
        dokumentdatum:s.vorgang.dokumentdatum,aktualisiert:s.vorgang.aktualisiert,gelesenAm:s.gelesenAm,
        positionenVollstaendig:s.positionenVollstaendig,
        schritte:s.positionen.map(p=>({ id:p.id,datum:p.dokumentdatum,phase:p.vorgangsposition,
          zuordnung:p.zuordnung,dokumentart:p.dokumentart,fortsetzung:p.fortsetzung,nachtrag:p.nachtrag,
          originalUrl:p.fundstelle.pdf_url,dokumentnummer:p.fundstelle.dokumentnummer,
          beschluesse:p.beschluesse,ueberweisungen:p.ueberweisungen })) };
    } catch { return unknown; }
  });
}
module.exports={ speicher,aktualisiere,mitGespeichertenStaenden,anzeige,anzeigeAusProjektion };
