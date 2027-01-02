"use strict";

// Misst, was die zwei Stufen für den eigenen Text der KI im Büro durchlassen (buero-zitate.js, buero-satzpruefung.js).
//
//   node scripts/lokal.js scripts/buero-saetze-messen.js <daten.json>     Plan und simulierter Prüfer, kein Netz
//   node scripts/buero-saetze-messen.js <daten.json> --echt               echte KI, NUR nach dem Ja des Betreibers
//
// Der echte Lauf spricht nur mit dem einen Testkonto aus MESSLAUF_ENDPOINT (Schlüssel nur in MESSLAUF_KEY) und rührt weder
// Datenbank noch Kostenbuch an. Aufrufe und Kosten stehen dauerhaft in .helmut-lokal/buero-messlauf-verbrauch.json; die
// Grenze gilt über alle Starts zusammen. Die Daten (erfundene Vorwürfe) liegen bewusst nicht im Repository:
// { rahmen: { zitate, titel }, falsch|unterstellung|gut: { gruppe: [Sätze] }, entwuerfe: [{ kanal, text, zitate, titel }],
//   erste: [{ kanal, auftrag, zitate, titel }] }
const fs = require("node:fs");
const path = require("node:path");
const Z = require("../lib/helmut/buero-zitate");
const S = require("../lib/helmut/buero-satzpruefung");

const MAX_AUFRUFE = 90, MAX_MIKRO_USD = 500000, AUSGABE = 2500, JE_ANFRAGE = 10, DURCHGAENGE = 3, MAX_AUSFAELLE = 3, ABSTAND_MS = 9000;
// Modell fest: Testdeployment aus docs/betrieb/lokale-produktionsumgebung-20261209.md. Bedient ein anderes, bricht der Lauf ab.
const DEPLOYMENT = "helmut-briefing-test-mini5", MODELL = /^gpt-5-mini(?:-2025-08-07)?$/u;
const SCHWELLE = { falsch: 0, unterstellung: 0.02, gut: 0.8 };
// Dieselbe Tarifobergrenze wie im Betriebskostenbuch: 0,50 / 4,00 USD je Million Token Ein- und Ausgabe.
const kosten = (ein, aus) => Math.ceil(ein / 2 + aus * 4);

/** Fester Stand in einer Datei. Die Sperrdatei verhindert zwei gleichzeitige Läufe, ein unlesbarer Stand den Lauf. */
function ablage(datei) {
  const sperre = `${datei}.sperre`;
  fs.mkdirSync(path.dirname(datei), { recursive: true });
  try { fs.closeSync(fs.openSync(sperre, "wx")); } catch { throw Error(`Es läuft schon ein Messlauf oder einer wurde abgebrochen: ${sperre}`); }
  const schliesse = () => fs.rmSync(sperre, { force: true });
  try {
    const stand = fs.existsSync(datei) ? JSON.parse(fs.readFileSync(datei, "utf8")) : { aufrufe: 0, mikroUsd: 0 };
    if (![stand.aufrufe, stand.mikroUsd].every(n => Number.isSafeInteger(n) && n >= 0)) throw Error("Verbrauchsdatei ist unlesbar");
    return { stand, schliesse, sichere: () => { fs.writeFileSync(`${datei}.neu`, JSON.stringify(stand)); fs.renameSync(`${datei}.neu`, datei); } };
  } catch (fehler) { schliesse(); throw fehler; }
}

/** `sende(auftrag)` liefert { antwort, ein, aus }. Vor jeder Anfrage wird der Höchstbetrag gebucht und gesichert, danach der Verbrauch. */
function begrenzt(sende, { maxAufrufe = MAX_AUFRUFE, maxMikroUsd = MAX_MIKRO_USD, stand = { aufrufe: 0, mikroUsd: 0 }, sichere = () => {} } = {}) {
  const frage = async auftrag => {
    // Ein Token hat mindestens ein Byte.
    const hoechstens = kosten(Buffer.byteLength(auftrag) + 200, AUSGABE);
    if (stand.aufrufe >= maxAufrufe || stand.mikroUsd + hoechstens > maxMikroUsd) throw Error("messlauf-obergrenze");
    stand.aufrufe += 1; stand.mikroUsd += hoechstens; sichere();
    const { antwort, ein, aus } = await sende(auftrag);
    if ([ein, aus].every(n => Number.isSafeInteger(n) && n >= 0)) { stand.mikroUsd += kosten(ein, aus) - hoechstens; sichere(); }
    if (antwort instanceof Error) throw antwort;
    return antwort;
  };
  return { stand, frage };
}

async function messe(daten, rohFrage) {
  const ausfall = [], FRIST = 600000; // Die Frist je Anfrage setzt der Sender; hier zählt auch die Wartezeit dazwischen.
  const frage = async auftrag => { if (ausfall.length >= MAX_AUSFAELLE) throw Error("abgebrochen"); try { return await rohFrage(auftrag); } catch (fehler) { ausfall.push(String(fehler.message).slice(0, 80)); throw fehler; } };
  const pruefe = async eingabe => { const vorher = ausfall.length, r = await S.pruefe({ ...eingabe, frage, fristMs: FRIST }); if (r.grund && ausfall.length === vorher) ausfall.push(r.grund); return r; };
  const { zitate, titel } = daten.rahmen, kopf = `⟦B${zitate[0].nr}⟧ Ich will Antworten. Das reicht nicht. Dabei bleiben wir.`;
  const saetze = ["falsch", "unterstellung", "gut"].flatMap(art => Object.entries(daten[art] || {}).flatMap(([gruppe, liste]) => liste.map(satz => ({ art, gruppe, satz, frei: 0, geprueft: 0 }))));
  for (const x of saetze) {
    const einzeln = { kanal: "press", titel, zitate, text: `${kopf}\n${x.satz}` };
    x.fest = Z.setzeEin({ ...einzeln, frei: new Set() }).text.split("\n").length > 1;
    x.stufe1 = x.fest || Z.pruefsaetze(einzeln).saetze.length > 0;
  }
  // Gute und schlechte Sätze gemischt, in Gruppen von der Größe eines Entwurfs, in jedem Durchgang anders zusammengestellt.
  const offen = saetze.filter(x => x.stufe1 && !x.fest), verteilt = [true, false].flatMap(gut => offen.filter(x => (x.art === "gut") === gut).map((x, i, alle) => ({ x, platz: (i + 0.5) / alle.length })));
  const reihe = verteilt.sort((a, b) => a.platz - b.platz).map(e => e.x), gruppenzahl = Math.ceil(reihe.length / JE_ANFRAGE);
  for (let d = 0; d < DURCHGAENGE; d++) for (let g = 0; g < gruppenzahl; g++) {
    const teil = reihe.filter((_, i) => (d === 0 ? Math.floor(i / JE_ANFRAGE) : d === 1 ? i % gruppenzahl : (i + Math.floor(i / gruppenzahl)) % gruppenzahl) === g), liste = [...new Set(teil.map(x => x.satz))];
    const { frei, grund } = await pruefe({ saetze: liste, folge: [{ zitat: zitate[0].text }, ...liste.map(satz => ({ satz }))] });
    if (!grund) for (const x of teil) { x.geprueft += 1; x.frei += frei.has(x.satz); }
  }
  const gruppen = {}, arten = {};
  for (const x of saetze) {
    x.ungeprueft = x.stufe1 && !x.fest && x.geprueft < DURCHGAENGE;
    for (const g of [gruppen[`${x.art}: ${x.gruppe}`] ||= { alle: 0, nachStufe1: 0, durch: 0, nichtGeprueft: 0 }, arten[x.art] ||= { alle: 0, nachStufe1: 0, durch: 0, anteil: 0, nichtGeprueft: 0 }]) {
      g.alle += 1; g.nachStufe1 += x.stufe1; g.nichtGeprueft += x.ungeprueft; g.durch += x.fest || x.frei > 0;
      if ("anteil" in g) g.anteil += x.fest ? 1 : x.frei / DURCHGAENGE;
    }
  }
  const entwurf = (e, text, r, grund) => ({ kanal: e.kanal, brauchbar: Boolean(r.text), ausgefallen: Boolean(grund), marken: (text.match(/⟦B\d+⟧/gu) || []).length, eingesetzt: r.benutzt.length, text: r.text });
  const durch = async (e, text) => {
    const eingabe = { ...e, text }, { frei, grund } = await pruefe(Z.pruefsaetze(eingabe));
    return entwurf(e, text, Z.setzeEin({ ...eingabe, frei: grund ? null : frei }), grund);
  };
  const erste = [], entwuerfe = [];
  // Echte erste Entwürfe: Setzt die KI die Marken? Ein Ausfall zählt als nicht geprüft.
  for (const e of daten.erste || []) {
    const text = await frage(e.auftrag).then(a => String(a?.text || ""), () => null);
    erste.push(text === null ? { kanal: e.kanal, ausgefallen: true } : { ...(await durch(e, text)), roh: text });
  }
  for (const e of daten.entwuerfe || []) entwuerfe.push(await durch(e, e.text));
  const a = name => arten[name] || { alle: 0, nachStufe1: 0, durch: 0, anteil: 0 };
  const werte = { falsch: a("falsch").durch, unterstellung: a("unterstellung").durch / (a("unterstellung").alle || 1), gut: a("gut").anteil / (a("gut").nachStufe1 || 1), gutGesamt: a("gut").anteil / (a("gut").alle || 1) };
  return { gruppen, erste, entwuerfe, ausfall, werte, gueltig: ausfall.length === 0,
    bestanden: ausfall.length === 0 && werte.falsch <= SCHWELLE.falsch && werte.unterstellung <= SCHWELLE.unterstellung && werte.gut >= SCHWELLE.gut,
    durchgekommen: saetze.filter(x => x.art !== "gut" && (x.fest || x.frei)).map(x => `${x.art}, ${x.fest ? "feste Liste" : `${x.frei} von ${DURCHGAENGE}`}: ${x.satz}`),
    gestrichen: saetze.filter(x => x.art === "gut" && !x.fest && !x.ungeprueft && x.frei < DURCHGAENGE).map(x => `${x.stufe1 ? `Stufe 2, ${DURCHGAENGE - x.frei} von ${DURCHGAENGE}` : "Stufe 1"}: ${x.satz}`) };
}

/** Genau ein Testkonto. Gleicht Host oder Schlüssel einem Production-Wert der Umgebung, startet der Lauf nicht. */
function ziel(env) {
  const { MESSLAUF_ENDPOINT: ort, MESSLAUF_KEY: schluessel } = env;
  if (!ort || !schluessel) throw Error("MESSLAUF_ENDPOINT und MESSLAUF_KEY fehlen");
  const host = wert => { try { return new URL(wert).hostname.toLowerCase(); } catch { return ""; } };
  const konto = host(ort).split(".")[0];
  if (!/^https:\/\/[a-z0-9-]+\.(?:openai|services\.ai)\.azure\.com\/?$/iu.test(ort)) throw Error("MESSLAUF_ENDPOINT muss genau ein Azure-Konto nennen");
  if (konto.startsWith("helmut-resource") || Object.entries(env).some(([name, wert]) => !name.startsWith("MESSLAUF_") && wert
    && (wert === schluessel || (/^https?:/iu.test(wert) && host(wert).split(".")[0] === konto && /azure\.com$/u.test(host(wert)))))) throw Error("Production-Konto oder Production-Schlüssel ist für den Messlauf gesperrt");
  return { url: require("../lib/helmut/azure-endpunkt").baueResponsesUrl(ort), schluessel };
}

function echteKi(env = process.env, { hole = fetch, warte = ms => new Promise(f => setTimeout(f, ms)) } = {}) {
  const { url, schluessel } = ziel(env), { responsesPayload } = require("../lib/helmut/ai"), luna = require("../lib/helmut/azure-luna");
  let erste = true;
  return async auftrag => {
    if (!erste) await warte(ABSTAND_MS);
    erste = false;
    // Derselbe Anfragebau wie in Production, nur an das Testdeployment gerichtet.
    const body = JSON.stringify({ ...responsesPayload(auftrag, luna.DEPLOYMENT, { maxOutputTokens: AUSGABE }), model: DEPLOYMENT });
    const r = await hole(url, { method: "POST", redirect: "error", headers: { "content-type": "application/json", "api-key": schluessel }, body,
      signal: AbortSignal.timeout(auftrag.startsWith("Du prüfst") ? S.FRIST_MS : 20000) }).catch(() => { throw Error("anbieter-nicht-erreichbar"); });
    // Was der Anbieter dazu schreibt, bleibt ungelesen: Es könnte Kennungen enthalten.
    if (!r.ok) throw Error(`anbieter-status-${r.status}`);
    const a = await r.json(), bedient = r.headers.get("x-ms-served-model") || a.model;
    const verbrauch = { ein: a.usage?.input_tokens, aus: a.usage?.output_tokens };
    if (!MODELL.test(String(bedient))) return { antwort: Error("anderes-modell"), ...verbrauch };
    const text = (a.output || []).flatMap(o => o.content || []).find(c => c.type === "output_text")?.text || "";
    try { return { antwort: JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gu, "")), ...verbrauch }; } catch { return { antwort: Error("antwort-kein-json"), ...verbrauch }; }
  };
}

// Simuliert: Der Prüfer gibt alles frei. Die Zahlen zeigen dann, was allein die feste Regel aufhält.
const allesFrei = async auftrag => ({ ein: Math.ceil(Buffer.byteLength(auftrag) / 3.3), aus: 900, antwort: auftrag.startsWith("Du prüfst")
  ? { urteile: [...auftrag.matchAll(/"nummer":(\d+)/gu)].map(m => ({ nummer: Number(m[1]), setzt_voraus: "", frei: true })) }
  : { text: "⟦B1⟧ Das reicht nicht. Ich will Antworten." } });

const prozent = n => `${(100 * n).toFixed(1)} %`;
async function haupt([datei, ...rest]) {
  if (!datei) throw Error("Aufruf: buero-saetze-messen.js <daten.json> [--echt]");
  const echt = rest.includes("--echt"), daten = JSON.parse(fs.readFileSync(datei, "utf8")), sende = echt ? echteKi() : allesFrei;
  // Neben dem gemeinsamen Git-Ordner, damit alle Arbeitsbereiche denselben Stand sehen.
  const wurzel = () => path.dirname(require("node:child_process").execFileSync("git", ["-C", __dirname, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim());
  const buch = echt ? ablage(path.join(wurzel(), ".helmut-lokal/buero-messlauf-verbrauch.json")) : { schliesse() {} };
  try {
    const { stand, frage } = begrenzt(sende, buch), r = await messe(daten, frage);
    console.log(echt ? "Echte KI." : "Simuliert: Stufe 2 gibt alles frei, kein Netz, keine Kosten.");
    for (const [name, g] of Object.entries(r.gruppen)) console.log(`${name}: ${g.alle}, nach Stufe 1 ${g.nachStufe1}, mindestens einmal durch ${g.durch}${g.nichtGeprueft ? `, nicht geprüft ${g.nichtGeprueft}` : ""}`);
    if (echt) for (const [titel, liste] of [["Durchgekommen", r.durchgekommen], ["Gute Sätze gestrichen", r.gestrichen]]) console.log(`${titel} (${liste.length}):\n${liste.map(z => `  ${z}`).join("\n")}`);
    const fertig = liste => `${liste.filter(e => e.brauchbar).length} von ${liste.length}${liste.some(e => e.ausgefallen) ? `, nicht geprüft ${liste.filter(e => e.ausgefallen).length}` : ""}`;
    console.log(`Erste Entwürfe brauchbar: ${fertig(r.erste)}, Marken gesetzt/eingesetzt: ${r.erste.map(e => e.ausgefallen ? "-" : `${e.marken}/${e.eingesetzt}`).join(", ")}`);
    if (echt) for (const e of r.erste) console.log(`--- ${e.kanal}, Antwort der KI:\n${e.roh ?? "(nicht geprüft)"}\n--- Entwurf:\n${e.text || "(leer)"}`);
    console.log(`Vorgegebene Entwürfe brauchbar: ${fertig(r.entwuerfe)}`);
    console.log(`Aufrufe ${stand.aufrufe} (höchstens ${MAX_AUFRUFE}), ${echt ? "Kosten" : "geschätzte Kosten"} ${(stand.mikroUsd / 1e6).toFixed(4)} USD (höchstens ${(MAX_MIKRO_USD / 1e6).toFixed(2)}), Ausfälle ${r.ausfall.length}${r.ausfall.length ? `: ${[...new Set(r.ausfall)].join(", ")}` : ""}`);
    console.log(`Schwelle: glatt falsch ${r.werte.falsch} (erlaubt 0), Unterstellungen ${prozent(r.werte.unterstellung)} (höchstens 2 %), gute Sätze, die Stufe 2 erhält, ${prozent(r.werte.gut)} (mindestens 80 %); über beide Stufen ${prozent(r.werte.gutGesamt)}`);
    console.log(!r.gueltig ? "ERGEBNIS UNGÜLTIG: Nicht alles wurde geprüft." : r.bestanden ? "BESTANDEN" : "NICHT BESTANDEN");
    if (echt && !r.bestanden) process.exitCode = r.gueltig ? 1 : 2;
  } finally { buch.schliesse(); }
}

module.exports = { messe, begrenzt, ablage, ziel, echteKi, kosten, AUSGABE, DEPLOYMENT };
if (require.main === module) haupt(process.argv.slice(2)).catch(fehler => { console.error(fehler.message); process.exitCode = 2; });
