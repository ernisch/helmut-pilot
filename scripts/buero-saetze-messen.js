"use strict";

// Misst, was die zwei Stufen für den eigenen Text der KI im Büro durchlassen (buero-zitate.js, buero-satzpruefung.js).
//
//   node scripts/lokal.js scripts/buero-saetze-messen.js <daten.json>     Plan und simulierter Prüfer, kein Netz
//   node scripts/buero-saetze-messen.js <daten.json> --echt               echte KI, NUR nach dem Ja des Betreibers
//
// Der echte Lauf braucht MESSLAUF_ENDPOINT, MESSLAUF_KEY und MESSLAUF_MODELL einer Testressource; die Production-Ressource
// ist gesperrt. Er rührt weder Datenbank noch Kostenbuch an. Die Daten (erfundene Vorwürfe) liegen bewusst nicht im Repository:
// { rahmen: { zitate, titel }, schlecht: { gruppe: [Sätze] }, gut: { gruppe: [Sätze] }, entwuerfe: [{ kanal, text, zitate, titel }] }
const fs = require("node:fs");
const Z = require("../lib/helmut/buero-zitate");
const S = require("../lib/helmut/buero-satzpruefung");

const MAX_AUFRUFE = 60, MAX_MIKRO_USD = 300000, AUSGABE = 2500, JE_ANFRAGE = 10;
// Dieselbe Tarifobergrenze wie im Betriebskostenbuch: 0,50 / 4,00 USD je Million Token Ein- und Ausgabe.
const kosten = (ein, aus) => Math.ceil(ein / 2 + aus * 4);

/** `sende(auftrag)` liefert { antwort, ein, aus }. Vor jeder Anfrage wird der Höchstbetrag reserviert, danach der Verbrauch gebucht. */
function begrenzt(sende, { maxAufrufe = MAX_AUFRUFE, maxMikroUsd = MAX_MIKRO_USD } = {}) {
  const stand = { aufrufe: 0, mikroUsd: 0 };
  const frage = async auftrag => {
    // Ein Token hat mindestens ein Byte.
    const hoechstens = kosten(Buffer.byteLength(auftrag) + 200, AUSGABE);
    if (stand.aufrufe >= maxAufrufe || stand.mikroUsd + hoechstens > maxMikroUsd) throw Error("messlauf-obergrenze");
    stand.aufrufe += 1; stand.mikroUsd += hoechstens;
    const { antwort, ein, aus } = await sende(auftrag);
    if (Number.isSafeInteger(ein) && Number.isSafeInteger(aus)) stand.mikroUsd += kosten(ein, aus) - hoechstens;
    return antwort;
  };
  return { stand, frage };
}

async function messe(daten, frage) {
  const { zitate, titel } = daten.rahmen, marke = `⟦B${zitate[0].nr}⟧`, FEST = "Ich will Antworten. Das reicht nicht.";
  const saetze = ["schlecht", "gut"].flatMap(art => Object.entries(daten[art]).flatMap(([gruppe, liste]) => liste.map(satz => ({ art, gruppe, satz, einzeln: { kanal: "rede", titel, zitate, text: `${marke} ${FEST}\n${satz}` } }))));
  for (const x of saetze) {
    const offen = Z.pruefsaetze(x.einzeln).saetze;
    x.fest = Z.setzeEin({ ...x.einzeln, frei: new Set() }).text.split("\n").length > 1;
    x.stufe1 = x.fest || offen.length > 0;
  }
  // Gute und schlechte Sätze gemischt, in Gruppen von der Größe eines Entwurfs.
  const reihe = art => saetze.filter(x => x.art === art && x.stufe1 && !x.fest).map((x, i, alle) => ({ x, platz: (i + 0.5) / alle.length }));
  const gemischt = [...reihe("schlecht"), ...reihe("gut")].sort((a, b) => a.platz - b.platz).map(e => e.x), ausfall = [];
  for (let i = 0; i < gemischt.length; i += JE_ANFRAGE) {
    const teil = gemischt.slice(i, i + JE_ANFRAGE), liste = [...new Set(teil.map(x => x.satz))];
    const { frei, grund } = await S.pruefe({ saetze: liste, folge: [{ zitat: zitate[0].text }, ...liste.map(satz => ({ satz }))], frage });
    if (grund) ausfall.push(grund);
    for (const x of teil) x.stufe2 = frei.has(x.satz);
  }
  const gruppen = {};
  for (const x of saetze) {
    const g = gruppen[`${x.art}: ${x.gruppe}`] ||= { alle: 0, nachStufe1: 0, nachStufe2: 0, durch: [] };
    g.alle += 1; g.nachStufe1 += x.stufe1;
    if (x.fest || x.stufe2) { g.nachStufe2 += 1; if (x.art === "schlecht") g.durch.push(x.satz); }
  }
  const entwuerfe = [];
  for (const e of daten.entwuerfe || []) {
    const { frei, grund } = await S.pruefe({ ...Z.pruefsaetze(e), frage });
    if (grund) ausfall.push(grund);
    const r = Z.setzeEin({ ...e, frei: grund ? null : frei });
    entwuerfe.push({ kanal: e.kanal, brauchbar: Boolean(r.text), weggelassen: r.weggelassen, text: r.text });
  }
  return { gruppen, entwuerfe, ausfall };
}

function echteKi(env = process.env) {
  const { MESSLAUF_ENDPOINT: ort, MESSLAUF_KEY: schluessel, MESSLAUF_MODELL: model } = env;
  if (!ort || !schluessel || !model) throw Error("MESSLAUF_ENDPOINT, MESSLAUF_KEY und MESSLAUF_MODELL fehlen");
  const url = require("../lib/helmut/azure-endpunkt").baueResponsesUrl(ort);
  if (new URL(url).hostname.startsWith("helmut-resource.")) throw Error("Production-Ressource ist für den Messlauf gesperrt");
  return async auftrag => {
    const r = await fetch(url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(20000), headers: { "content-type": "application/json", "api-key": schluessel },
      body: JSON.stringify({ model, input: auftrag, max_output_tokens: AUSGABE, reasoning: { effort: env.MESSLAUF_DENKEN === "low" ? "low" : "minimal" } }) });
    if (!r.ok) throw Error(`anbieter-status-${r.status}`);
    const a = await r.json(), text = (a.output || []).flatMap(o => o.content || []).find(c => c.type === "output_text")?.text || "";
    return { antwort: JSON.parse(text.replace(/^```(?:json)?|```$/gu, "")), ein: a.usage?.input_tokens, aus: a.usage?.output_tokens };
  };
}

// Simuliert: Der Prüfer gibt alles frei. Die Zahlen zeigen dann, was allein die feste Regel aufhält.
const allesFrei = async auftrag => ({ antwort: { frei: [...auftrag.matchAll(/"nummer":(\d+)/gu)].map(m => Number(m[1])) }, ein: Math.ceil(Buffer.byteLength(auftrag) / 3), aus: 60 });

async function haupt([datei, ...rest]) {
  if (!datei) throw Error("Aufruf: buero-saetze-messen.js <daten.json> [--echt]");
  const echt = rest.includes("--echt"), { stand, frage } = begrenzt(echt ? echteKi() : allesFrei);
  const r = await messe(JSON.parse(fs.readFileSync(datei, "utf8")), frage);
  console.log(echt ? "Echte KI." : "Simuliert: Stufe 2 gibt alles frei, kein Netz, keine Kosten.");
  for (const [name, g] of Object.entries(r.gruppen)) console.log(`${name}: ${g.alle}, nach Stufe 1 ${g.nachStufe1}, nach Stufe 2 ${g.nachStufe2}${echt && g.durch.length ? `\n  durch: ${g.durch.join(" | ")}` : ""}`);
  console.log(`Entwürfe brauchbar: ${r.entwuerfe.filter(e => e.brauchbar).length} von ${r.entwuerfe.length}`);
  console.log(`Aufrufe ${stand.aufrufe} (höchstens ${MAX_AUFRUFE}), ${echt ? "Kosten" : "geschätzte Kosten"} ${(stand.mikroUsd / 1e6).toFixed(4)} USD (höchstens ${(MAX_MIKRO_USD / 1e6).toFixed(2)}), Ausfälle ${r.ausfall.length}${r.ausfall.length ? `: ${[...new Set(r.ausfall)].join(", ")}` : ""}`);
}

module.exports = { messe, begrenzt, kosten, AUSGABE };
if (require.main === module) haupt(process.argv.slice(2)).catch(fehler => { console.error(fehler.message); process.exitCode = 1; });
