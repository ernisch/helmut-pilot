"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFileSync, statSync } = require("node:fs");
const https = require("node:https");
const { EventEmitter } = require("node:events");
const Destatis = require("../../lib/helmut/quellen-destatis-rss-stand");
const { ZUSAETZLICHE_QUELLEN } = require("../../lib/helmut/quellenarchitektur/seeds/fach-parteiquellen");
const { canonicalizeUrl, toRawDocumentRow } = require("../../lib/helmut/dedup");
const { buildSources } = require("../../lib/helmut/briefingContract");
const B = require("../../lib/helmut/briefing-speicher");
const { berlinTagKey } = require("../../lib/helmut/briefing-frische");

const literal = value => "'" + String(value).replaceAll("'", "''") + "'";

async function bueroPruefdokument(now) {
  const source = ZUSAETZLICHE_QUELLEN.find(q => q.id === Destatis.SOURCE_ID);
  const datei = process.env.HELMUT_TEST_OP03_DESTATIS_XML;
  if (datei) {
    const stat = statSync(datei);
    assert(stat.isFile() && stat.size <= 512 * 1024);
    const original = readFileSync(datei);
    const hash = createHash("sha256").update(original).digest("hex");
    assert.equal(hash, process.env.HELMUT_TEST_OP03_DESTATIS_SHA256);
    const { crawlSource } = require("../../lib/helmut/crawler");
    const items = await crawlSource(source, { fetchUrl: async url => {
      assert.equal(url, Destatis.FEED_URL);
      return { body: original.toString("utf8") };
    } });
    const doc = items.map(toRawDocumentRow).find(row => row?.summary && Destatis.read(row)
      && Date.parse(row.published_at) <= stat.mtimeMs);
    assert(doc, "Erfasster Destatis-Feed enthält kein zulässiges datiertes Original");
    return { doc: { ...doc, retrieved_at: stat.mtime.toISOString() }, feedHash: hash };
  }
  const publishedAt = new Date(now.getTime() - 3_600_000).toISOString();
  const text = "Die fiktive Erhebung beschreibt, wie Beschäftigte ihre Arbeitszeit im Modellversuch über mehrere Wochen verteilt haben.";
  const title = "Fiktiver Modellversuch zur Arbeitszeit";
  const url = "https://www.destatis.de/DE/Presse/Pressemitteilungen/2026/12/PD26_HELMUT_TEST.html";
  const proof = Destatis.build(source, { title, url, publishedAt, content: text });
  assert(proof);
  return { doc: {
    id: "rd-" + proof.standHash, url, canonical_url: canonicalizeUrl(url), content_hash: proof.standHash,
    source_id: Destatis.SOURCE_ID, source_name: Destatis.NAME, source_type: "official", link_type: "direct",
    title, summary: text, published_at: publishedAt, retrieved_at: now.toISOString(),
    raw: { parlamentsdatenHerkunft: proof }
  } };
}

async function pruefeOp03Buero({ psql, appBase, headers, accessToken, restBase, publishableKey }) {
  const mandate = "op03-bestand-a";
  const vorgang = "op03-arbeitszeit";
  const koId = "ko-" + vorgang;
  const now = new Date();
  const { doc, feedHash } = await bueroPruefdokument(now);
  const { title, url, summary: text } = doc;
  psql(`insert into public.raw_documents
      select * from jsonb_populate_record(null::public.raw_documents,
        ${literal(JSON.stringify({ ...doc, finding_count: 1 }))}::jsonb);
    insert into public.knowledge_objects values (${literal(koId)}, ${literal(vorgang)}, 'complete');
    insert into public.ko_document_links values (${literal(koId)}, ${literal(doc.id)});
    insert into public.decisions (id, user_id, knowledge_object_id, vorgang_id, decision) values
      ('op03-buero-a', 'op03-bestand-a', ${literal(koId)}, ${literal(vorgang)}, 'Beobachten');`);
  const fassungen = require("../../lib/helmut/ko-quellenfassung");
  const rohstaende = require("../../lib/helmut/roh-quellenstaende");
  const quellenHash = rohstaende.standHashMitRaw(doc);
  const fassung = fassungen.link(koId, fassungen.bindeArchiv(doc, "main", quellenHash));
  const archiv = { version: 1, quellenHash, dokument: doc };
  psql(`insert into public.helmut_store(id, data) values
      (${literal(fassung.raw_source_version_id)}, ${literal(JSON.stringify(archiv))}::jsonb);
    insert into public.helmut_ko_quellenfassungen (knowledge_object_id,ko_version,raw_document_id,
      raw_source_version_id,raw_source_version_sha256,quellen_count,manifest_sha256)
    values (${literal(koId)}, 1, ${literal(doc.id)}, ${literal(fassung.raw_source_version_id)},
      ${literal(fassung.raw_source_version_sha256)}, 1, ${literal(fassungen.digest(fassungen.manifest([fassung])))});`);
  const profileReply = await fetch(appBase + "/api/profile/current", { headers });
  assert.equal(profileReply.status, 200);
  const profile = await profileReply.json();
  const readProof = (politicianId) => fetch(restBase + "/rpc/op03_office_original_proof", {
    method: "POST",
    headers: { apikey: publishableKey, Authorization: "Bearer " + accessToken, "Content-Type": "application/json" },
    body: JSON.stringify({ p_mandate_id: politicianId, p_vorgang_id: vorgang, p_document_id: doc.id, p_original_url: url,
      p_profile_update: profile.updatedAt })
  });
  const reply = await readProof(mandate);
  const read = await reply.json();
  if (!reply.ok) console.error("OP03-Büro-Belegdiagnose", {
    status: reply.status, code: read?.code,
    diagnose: /^[a-z0-9 -]{1,120}$/i.test(read?.message || "") ? read.message : undefined
  });
  assert.equal(reply.status, 200);
  assert.equal(read?.id, doc.id);
  assert.equal(Object.hasOwn(read, "summary"), false);
  assert.equal((await readProof("op03-bestand-b")).status, 403);

  const sources = buildSources({}, [doc]);
  assert.equal(sources[0].documentId, doc.id);
  const briefing = { engine: "v3", sachbelegVersion: 1, available: true, generatedAt: now.toISOString(),
    items: [{ id: "op03-buero-a", vorgangId: vorgang, knowledgeObjectId: koId, title, displayTitle: title,
      decision: "Beobachten", finalScore: 80, sources,
      buero: { version: 2, url, text, ausschuesse: [], grund: "Lokaler OP-03-Prüffall",
        rang: null, gewicht: 1, profilRevision: profile.updatedAt } }] };
  const day = berlinTagKey(now);
  const payload = { version: B.VERSION, profilHashVersion: 2, mandat: mandate, tag: day,
    profilHash: B.profilHash(profile), briefing, lage: null, erzeugtAm: now.toISOString(),
    pruefung: B.pruefeInhalt(briefing, null) };
  payload.inhaltHash = B.inhaltHash(payload);
  psql(`insert into public.briefings (id, user_id, slot, generated_at, payload) values
    (${literal("bf-" + mandate + "-" + B.SLOT + "-" + day)}, ${literal(mandate)},
     ${literal(B.SLOT)}, ${literal(now.toISOString())}, ${literal(JSON.stringify(payload))}::jsonb);`);

  const available = await fetch(appBase + "/api/briefing/latest", { headers });
  assert.equal(available.status, 200);
  const published = await available.json();
  assert.equal(published?.gespeicherterNachweis?.profilHash, payload.profilHash);
  const selected = published.officeTopics?.[0];
  assert.equal(selected?.primarySource?.documentId, doc.id);
  const send = async (explicit) => {
    const response = await fetch(appBase + "/api/communication/generate", {
      method: "POST", headers, body: JSON.stringify({ office: true, userInitiated: explicit, channel: "press",
        decision: { vorgangId: vorgang, knowledgeObjectId: koId, bueroQuellenbindung: selected.bueroQuellenbindung } })
    });
    assert.equal(response.status, 200);
    return response.json();
  };

  let calls = 0, request;
  const nativeRequest = https.request;
  https.request = (target, _options, callback) => {
    assert.equal(new URL(target).origin, "https://api.openai.com", "Der isolierte Transport sendet nie ins Netz");
    calls += 1;
    const outgoing = new EventEmitter();
    outgoing.write = value => { request = JSON.parse(String(value)); };
    outgoing.destroy = () => {};
    outgoing.end = () => {
      const incoming = new EventEmitter();
      incoming.statusCode = 200;
      incoming.setEncoding = () => {};
      setImmediate(() => {
        callback(incoming);
        incoming.emit("data", JSON.stringify({ status: "completed",
          output_text: JSON.stringify({ text: "Fiktiver Büroentwurf aus dem nachgewiesenen Original.", rationale: "Offline" }),
          usage: { input_tokens: 10, output_tokens: 10 } }));
        incoming.emit("end");
      });
    };
    return outgoing;
  };
  const priorKey = process.env.OPENAI_API_KEY;
  const priorRate = process.env.HELMUT_ANBIETER_STEUERUNG;
  process.env.OPENAI_API_KEY = "op03-offline-transport-fixture";
  process.env.HELMUT_ANBIETER_STEUERUNG = "on";
  try {
    assert.equal((await send(false)).fallbackReason, "entwurf-nicht-beauftragt");
    assert.equal(calls, 0);
    const success = await send(true);
    if (!success.aiEnabled) console.error("OP03-Büro-Prüfzustand", {
      grund: success.fallbackReason, budget: success.budgetReason, simulierteAufrufe: calls,
      globaleBuchungen: psql("select used from public.llm_budget_counters where scope='global'")
    });
    assert.equal(success.aiEnabled, true, success.fallbackReason);
    assert.equal(success.bueroQuellenbindung, selected.bueroQuellenbindung);
    assert.equal(calls, 1);
    assert.match(request.input, /Statistisches Bundesamt/);
    assert(request.input.includes(text));
    const currentCost = () => psql("select used from public.llm_budget_counters where scope='global'");
    assert.equal(currentCost(), "1");
    assert.equal(psql("select used from public.llm_budget_counters where scope='tenant:op03-bestand-a'"), "1");
    assert.equal(psql("select count(*) from public.helmut_anbieter_fenster where schluessel like 'openai%|ki'"), "1");
    psql(`update public.raw_documents set summary='Ein veränderter fiktiver Korpusstand.' where id=${literal(doc.id)};`);
    assert.equal((await send(true)).fallbackReason, "anlass-nicht-verfuegbar");
    psql(`update public.raw_documents set summary=${literal(text)} where id=${literal(doc.id)};
      insert into public.raw_documents (id,url,canonical_url,source_id,retrieved_at)
      values ('neuere-fassung', ${literal(url)}, ${literal(doc.canonical_url)}, ${literal(doc.source_id)}, now());`);
    assert.equal((await send(true)).fallbackReason, "anlass-nicht-verfuegbar");
    psql("delete from public.raw_documents where id='neuere-fassung';");
    psql("update public.knowledge_objects set ko_version=2 where id='ko-op03-arbeitszeit';");
    assert.equal((await send(true)).fallbackReason, "anlass-nicht-verfuegbar");
    psql("update public.knowledge_objects set ko_version=1 where id='ko-op03-arbeitszeit';");
    psql("update public.decisions set decision='Ignorieren' where id='op03-buero-a';");
    assert.equal((await send(true)).fallbackReason, "anlass-nicht-verfuegbar");
    assert.equal(currentCost(), "1");
    assert.equal(psql("select used from public.llm_budget_counters where scope='tenant:op03-bestand-a'"), "1");
    assert.equal(calls, 1);

    // Wechsel nach den echten atomaren Reservierungen, vor dem Transport.
    psql("update public.decisions set decision='Beobachten' where id='op03-buero-a';");
    const storage = require("../../lib/helmut/storage");
    const originalReserve = storage.reserveLlmCall;
    storage.reserveLlmCall = async (args) => {
      const result = await originalReserve(args);
      if (result.allowed && args.politicianId === mandate) psql(
        "update public.mandate_profiles set regionale_interessen=array['Geänderte Prüffassung'], updated_at=clock_timestamp()"
        + " where user_id='op03-bestand-a';");
      return result;
    };
    try {
      assert.equal((await send(true)).fallbackReason, "anlass-nicht-verfuegbar");
      assert.equal(calls, 1);
      assert.equal(currentCost(), "2");
    } finally { storage.reserveLlmCall = originalReserve; }
  } finally {
    https.request = nativeRequest;
    if (priorKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = priorKey;
    if (priorRate === undefined) delete process.env.HELMUT_ANBIETER_STEUERUNG;
    else process.env.HELMUT_ANBIETER_STEUERUNG = priorRate;
  }
  if (feedHash) console.log("PASS OP 03 Destatis-Original:", url, doc.published_at, "RSS-SHA256", feedHash);
  console.log("PASS OP 03: regulärer Büroentwurf aus dem bestätigten Original, atomare Reservierung und Sperren vor dem Modelltransport einschließlich Profilwechsel nach Reservierung.");
}

module.exports = { pruefeOp03Buero };
