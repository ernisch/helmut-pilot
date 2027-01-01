"use strict";
// Regionalpakete Berlin und Brandenburg: Werte der Migration, Zuordnung der Mandate und Wirkung auf Pflichtbereiche und Abrufe.
// Das SQL selbst läuft in quellenrechte-sperre-datenbank-test.js. Aufruf: node scripts/lokal.js -- node scripts/quellen-regionalpakete-test.js
const A = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const M = require("../lib/helmut/quellenarchitektur/source-mode"), { planFuerMandat, bedarfFuerMandat } = require("../lib/helmut/morgen-abdeckung");
const { buildFullModel } = require("../lib/helmut/quellenarchitektur"), { v1Sources } = require("../lib/helmut/sources");
const { resolveProfilePackages } = require("../lib/helmut/quellenarchitektur/profile-packages");
const { recht } = require("../lib/helmut/quellenrechte"), { STAT } = require("../lib/helmut/quellen-amtlich");
const NAME = "20270101130000_regionalpakete_be_bb.sql", lies = name => fs.readFileSync(path.join(__dirname, "../supabase/migrations", name), "utf8");
const IDS = ["pkg-regional-berlin", "pkg-regional-brandenburg"], HAVEL = "rp-bb-havel-amtsblatt", modell = buildFullModel();
let n = 0;
const test = (name, fn) => { fn(); n++; console.log("  PASS  " + name); };

// Katalog wie in Production: ohne das Havel-Amtsblatt. status null = Pakete fehlen; statistik = Weg aus 20261231200000 vorhanden.
const katalog = (status, statistik) => {
  const weg = id => id !== HAVEL && (statistik || id !== STAT.PATH_ID);
  return { ...modell,
    packages: modell.packages.filter(p => status || !IDS.includes(p.id)).map(p => IDS.includes(p.id) ? { ...p, status } : p),
    retrievalPaths: modell.retrievalPaths.filter(p => weg(p.id)).map(p => p.id === STAT.PATH_ID ? { ...p, status: "needs_review", activation_mode: "auto" } : p),
    packagePaths: modell.packagePaths.filter(l => weg(l.retrieval_path_id) && (status || !IDS.includes(l.package_id))) };
};
const profil = (id, ebene, land, mehr) => ({ id, fullName: "Synthetische Person " + id, party: "SPD", profileActive: true, politische_ebene: ebene,
  bundesland: land, state: land, focusTopics: ["Arbeit und Soziales"], ...mehr });
const wk = wert => ({ wahlkreis: wert, constituency: wert }), liste = { listenmandat: true };
const MANDATE = [
  [profil("a", "bundestag", "Berlin", wk("80")), "regional-berlin"], [profil("b", "bundestag", "Berlin", liste), "regional-berlin"],
  [profil("c", "bundestag", "Brandenburg", wk("60")), "regional-brandenburg"],
  [profil("d", "bundestag", "Brandenburg", { ...liste, regionalInterests: ["Uckermark"] }), "regional-brandenburg"],
  [profil("e", "landtag", "Berlin", wk("Pankow 3")), "regional-berlin"], [profil("f", "landtag", "Brandenburg", liste), "regional-brandenburg"],
  [profil("g", "bundestag", "Berlin", wk("200")), null], // Wahlkreis passt nicht zum Land
  [profil("h", "bundestag", "Niedersachsen", wk("49")), "regional-niedersachsen"], [profil("i", "bundestag", "Bayern", liste), null]
];
const stand = (p, k) => {
  const plan = M.buildRelationalCrawlPlan({ ...k, legacySources: v1Sources, env: {}, profiles: [p] });
  return { bereiche: planFuerMandat(p, k).map(b => [b.name, b.pfade.map(w => w.id)]), abruf: plan.aktiv.map(w => w.id).sort(),
    ohne: bedarfFuerMandat(p, k).nichtAbgedeckt, mandat: M.planQuellenFuerProfil(plan, p).map(q => q.id).sort() };
};
const dazu = (vor, nach) => { A.deepEqual(vor.filter(id => !nach.includes(id)), []); return nach.filter(id => !vor.includes(id)); };

test("Migration: Beide Pakete tragen die Werte des Seeds, nur aktiv; der Rückweg kennt dieselben Werte", () => {
  for (const id of IDS) {
    const p = modell.packages.find(x => x.id === id);
    A.deepEqual([p.status, p.is_base, p.political_level], ["prepared", false, "land"]);
    for (const sql of [lies(NAME), lies("rollback_" + NAME)]) {
      A(sql.includes(`('${p.id}', '${p.key}', '${p.name}', '${p.geography_id}')`), id);
      A(sql.includes(`array[${p.required_classes.map(k => `'${k}'`).join(",")}]::text[]`), id);
    }
    A(lies(NAME).includes(`'${p.purpose}',\n  'active', false, 'land'`), id);
  }
});
test("Migration: Der einzige Weg ist frei nutzbar; kein Weg wird angelegt, geändert oder eingeschaltet", () => {
  const sql = lies(NAME).replace(/^--.*$/gm, "");
  A.deepEqual([...new Set(sql.match(/'rp-[a-z0-9-]+'/g))], [`'${STAT.PATH_ID}'`]);
  A(sql.includes(`'${STAT.URL}'`)); A.equal(recht(STAT.URL).nutzung, "frei");
  A(!/(?:insert into|update|delete from) public\.(?:retrieval_paths|publishers)/.test(sql + lies("rollback_" + NAME)));
});
test("Zuordnung: Nur Mandate mit gültigem Bezug zu Berlin oder Brandenburg bekommen das Paket ihres Landes", () => {
  for (const [p, paket] of MANDATE) A.deepEqual(resolveProfilePackages(p).all.filter(k => k.startsWith("regional-")), paket ? [paket] : [], p.id);
});
test("Pflichtbereiche: Kein Mandat bekommt einen neuen, keiner gilt durch das Paket als versorgt", () => {
  for (const [p, paket] of MANDATE) {
    const vorher = stand(p, katalog(null, true)), nachher = stand(p, katalog("active", true));
    A.deepEqual([nachher.bereiche, nachher.ohne], [vorher.bereiche, vorher.ohne], p.id);
    if (!/berlin|brandenburg/.test(paket)) continue;
    const name = modell.packages.find(x => x.key === paket).name, dieRegion = b => b.includes(`(${name})`);
    // Für regionale Medien gibt es keine Erlaubnis. Statistik ersetzt keine Berichterstattung: Der Bereich steht als nicht abgedeckt da.
    A.equal(nachher.ohne.filter(dieRegion).length, 1, p.id); A(!nachher.bereiche.some(([b]) => dieRegion(b)), p.id);
  }
});
test("Abrufe: Erst Paket und Weg zusammen ergeben einen neuen Abruf, und nur für Berlin und Brandenburg", () => {
  for (const [p, paket] of MANDATE) {
    const heute = stand(p, katalog(null, false)), betroffen = /berlin|brandenburg/.test(paket);
    for (const [status, weg] of [[null, true], ["active", false], ["prepared", true]]) {
      const s = stand(p, katalog(status, weg));
      A.deepEqual([dazu(heute.abruf, s.abruf), dazu(heute.mandat, s.mandat)], [[], []], `${p.id} ${status} ${weg}`);
    }
    const s = stand(p, katalog("active", true));
    A.deepEqual(dazu(heute.abruf, s.abruf), betroffen ? [STAT.PATH_ID] : [], p.id); A.deepEqual(dazu(heute.mandat, s.mandat), betroffen ? [STAT.ID] : [], p.id);
  }
});
console.log(`${n}/${n} bestanden`);
