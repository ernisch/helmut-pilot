"use strict";

// Helmut — kleinster GEMEINSAMER, rein offline/injizierter BE+BB-Nachweis unter dem
// Landesmandatsgate (Landesversorgung, 29.09.2026, vor dem ersten gemischten 500er-Starttor).
// =============================================================================================
// Kein Netz, keine DB, keine KI, keine Production-Daten, keine Speicherung, kein Flag, keine
// Profil-/Cron-/Env-Wirkung. Geprueft wird auf EINEM gemeinsamen relationalen Plan:
//   1) ohne Landesflag UND ohne berechtigtes Landesmandat bleibt BE wie BB gesperrt
//      (fail closed, gate je Land getrennt);
//   2) allein Berlin freigegeben/bemandatiert aktiviert KEINE eigene BB-Quelle, allein BB
//      KEINE eigene Berlin-Quelle (die geteilte rbb24-Zeile bleibt davon unberuehrt, Punkt 5);
//   4) die reale, noch unvorbereitete BB-Google-News-Zeile erhaelt NICHT den Spezialtyp;
//   5) der zweilaendrige rbb24-Weg bleibt getrennt und im Plan sichtbar (mehrlaendrig).
//
// Aufruf: node scripts/landesversorgung-be-bb-gemeinsam-test.js

require("./fixtures/quellenrechte-offen")(); // Der Plan wird geprüft, nicht die Rechte einzelner Anbieter.
const assert = require("node:assert/strict");

const SM = require("../lib/helmut/quellenarchitektur/source-mode");
const RSS = require("../lib/helmut/brandenburg-landtag-presse-rss");

let bestanden = 0;
function check(name, bedingung) {
  assert.ok(bedingung, name);
  bestanden += 1;
  console.log("OK " + name);
}

// ---------------------------------------------------------------------------------------------
// 0) Gemeinsamer relationaler Plan: BE-Weg, BB-Weg, geteilter rbb24-Weg, Bundestag.
//    Paket-Bindung (package_paths) und Pakete sind rein synthetisch; die Kennungen der beiden
//    speziellen Wege und des rbb24-Weges sind die echten Kennungen aus source-mode bzw. dem Seed.
// ---------------------------------------------------------------------------------------------
const BE_WEG = {
  id: "rp-be-landesregierung", legacy_source_id: "be-landesregierung",
  publisher_id: "publisher-berlin.de", name: "Land Berlin — Landespressedienst",
  represents_type: null, method: "html", url: "https://www.berlin.de/presse/",
  status: "healthy", activation_mode: "auto", priority: 60
};
const BB_WEG_VORBEREITET = {
  id: "rp-bb-landesparlament", legacy_source_id: "bb-landesparlament",
  publisher_id: "publisher-landtag.brandenburg.de", name: "Landtag Brandenburg",
  represents_type: "parliament", method: "rss", url: RSS.ANFRAGE_URL,
  status: "healthy", activation_mode: "auto", priority: 60
};
// Reale, noch UNVORBEREITETE BB-Zeile (Production-Stand: Google-News, manual, needs_review).
const BB_WEG_REAL = {
  ...BB_WEG_VORBEREITET, method: "googlenews_search",
  url: "https://news.google.com/rss/search?q=site:landtag.brandenburg.de&hl=de&gl=DE&ceid=DE:de",
  status: "needs_review", activation_mode: "manual"
};
// Geteilter Zwei-Laender-Weg (rbb = Rundfunk Berlin-Brandenburg). Er traegt KEIN Landespraefix
// und ist allein namentlich als Landesmodul-Kennung gefuehrt.
const RBB24_WEG = {
  id: "rp-rbb24-politik", legacy_source_id: "rbb24-politik",
  publisher_id: "publisher-rbb24.de", name: "rbb24 (Rundfunk Berlin-Brandenburg)",
  represents_type: "media", method: "rss",
  url: "https://www.rbb24.de/politik/index.xml/feed=rss.xml",
  status: "healthy", activation_mode: "auto", priority: 50
};
const BUND_WEG = {
  id: "rp-bundestag", legacy_source_id: "bundestag", name: "Bundestag",
  represents_type: "parliament", method: "rss", url: "https://bund.example/rss",
  status: "healthy", activation_mode: "always_on", priority: 100
};

const PAKETE = [
  { id: "pk-be", key: "berlin-basis", status: "active" },
  { id: "pk-bb", key: "brandenburg-basis", status: "active" },
  { id: "pk-bund", key: "bund-basis", status: "active" }
];
const PAKET_WEGE = [
  { package_id: "pk-be", retrieval_path_id: "rp-be-landesregierung" },
  { package_id: "pk-bb", retrieval_path_id: "rp-bb-landesparlament" },
  { package_id: "pk-be", retrieval_path_id: "rp-rbb24-politik" },
  { package_id: "pk-bb", retrieval_path_id: "rp-rbb24-politik" },
  { package_id: "pk-bund", retrieval_path_id: "rp-bundestag" }
];

// Synthetische, aktivierungsberechtigte Landtagsmandate (Berlin / Brandenburg). Bewusst KEINE
// Profile ausserhalb dieser beiden Laender; die Partei ist frei gewaehlt und fuer die Aktivierung
// unerheblich (das Landespaket ist neutral).
const BASIS = { aktiv: true, profileActive: true, ausschuesse: ["Innenausschuss"] };
const P_BE = { ...BASIS, id: "t-be", name: "Testprofil Berlin", fullName: "Testprofil Berlin",
  politische_ebene: "landtag", partei: "CDU", party: "CDU", state: "Berlin",
  bundesland: "Berlin", wahlkreis: "Berlin-Mitte" };
const P_BB = { ...BASIS, id: "t-bb", name: "Testprofil Brandenburg", fullName: "Testprofil Brandenburg",
  politische_ebene: "landtag", partei: "SPD", party: "SPD", state: "Brandenburg",
  bundesland: "Brandenburg", wahlkreis: "Potsdam" };

const bauPlan = ({ flag, profiles, bbWeg = BB_WEG_VORBEREITET }) => SM.buildRelationalCrawlPlan({
  retrievalPaths: [BE_WEG, bbWeg, RBB24_WEG, BUND_WEG],
  packages: PAKETE, packagePaths: PAKET_WEGE, profiles, legacySources: [],
  env: flag === undefined ? {} : { HELMUT_LANDESMODULE: flag }
});
const aktivIds = (p) => p.aktiv.map((a) => a.id).sort();
const grundVon = (p, id) => (p.ausgeschlossen.find((a) => a.id === id) || {}).grund || null;
const quelleVon = (p, id) => (p.aktiv.find((a) => a.id === id) || {}).source || null;
const sperrGrund = (p, id) => /landesmodul-gesperrt/.test(grundVon(p, id) || "");

// ---------------------------------------------------------------------------------------------
// 1) + 2) Gate: ohne Flag/Profil beides gesperrt; Laender wirken getrennt (kein Uebersprung).
// ---------------------------------------------------------------------------------------------
function gatePruefungen() {
  {
    const p = bauPlan({ flag: undefined, profiles: [] });
    check("Gate: ohne Flag UND ohne Profil bleiben BE und BB gesperrt (fail closed)",
      sperrGrund(p, "rp-be-landesregierung") && sperrGrund(p, "rp-bb-landesparlament")
        && !aktivIds(p).includes("rp-be-landesregierung")
        && !aktivIds(p).includes("rp-bb-landesparlament"));
    check("Gate: der geteilte rbb24-Weg ist ohne jedes Landesmandat ebenfalls gesperrt",
      sperrGrund(p, "rp-rbb24-politik"));
    check("Gate: der Bundesweg bleibt unabhaengig davon unberuehrt",
      aktivIds(p).includes("rp-bundestag") && !quelleVon(p, "rp-bundestag").crawlMethod.includes("kette"));
  }

  {
    // Allein Berlin: nur der Berliner Weg (plus der geteilte rbb24-Weg) laeuft.
    const p = bauPlan({ flag: "berlin", profiles: [P_BE] });
    check("Allein Berlin: der exakte Berliner Weg wird zum speziellen Quellentyp",
      quelleVon(p, "rp-be-landesregierung")?.crawlMethod === SM.BERLIN_SENATSQUELLEN.crawlMethod
        && quelleVon(p, "rp-be-landesregierung")?.id === "be-landesregierung"
        && quelleVon(p, "rp-be-landesregierung")?.type === "government"
        && quelleVon(p, "rp-be-landesregierung")?.url === BE_WEG.url);
    check("Allein Berlin: KEINE eigene Brandenburg-Quelle wird aktiviert",
      !aktivIds(p).includes("rp-bb-landesparlament") && sperrGrund(p, "rp-bb-landesparlament"));
    check("Allein Berlin: die einzige Brandenburg beruehrende aktive Zeile ist der geteilte rbb24-Weg",
      p.landesmodule.aktiveWegeJeLand.brandenburg.length === 1
        && p.landesmodule.aktiveWegeJeLand.brandenburg[0] === "rp-rbb24-politik");
  }

  {
    // Allein Brandenburg: nur der Brandenburger Weg (plus der geteilte rbb24-Weg) laeuft.
    const p = bauPlan({ flag: "brandenburg", profiles: [P_BB] });
    check("Allein BB: der exakte amtliche Landtagspresseweg wird zum speziellen Quellentyp",
      quelleVon(p, "rp-bb-landesparlament")?.crawlMethod === SM.BRANDENBURG_LANDTAG_PRESSE.crawlMethod
        && quelleVon(p, "rp-bb-landesparlament")?.id === "bb-landesparlament"
        && quelleVon(p, "rp-bb-landesparlament")?.type === "parliament"
        && quelleVon(p, "rp-bb-landesparlament")?.url === RSS.ANFRAGE_URL);
    check("Allein BB: KEINE eigene Berlin-Quelle wird aktiviert",
      !aktivIds(p).includes("rp-be-landesregierung") && sperrGrund(p, "rp-be-landesregierung"));
    check("Allein BB: die einzige Berlin beruehrende aktive Zeile ist der geteilte rbb24-Weg",
      p.landesmodule.aktiveWegeJeLand.berlin.length === 1
        && p.landesmodule.aktiveWegeJeLand.berlin[0] === "rp-rbb24-politik");
  }

  {
    // Beide Laender zusammen: beide exakten Wege laufen, die Landesmodule sind ehrlich getrennt.
    const p = bauPlan({ flag: "berlin,brandenburg", profiles: [P_BE, P_BB] });
    check("Beide Laender: BE- und BB-Weg laufen zugleich (jeder mit seinem eigenen Spezialtyp)",
      quelleVon(p, "rp-be-landesregierung")?.crawlMethod === SM.BERLIN_SENATSQUELLEN.crawlMethod
        && quelleVon(p, "rp-bb-landesparlament")?.crawlMethod === SM.BRANDENBURG_LANDTAG_PRESSE.crawlMethod);
    check("Beide Laender: keine Fremdtypisierung — Berlin bleibt government, BB parliament",
      quelleVon(p, "rp-be-landesregierung")?.type === "government"
        && quelleVon(p, "rp-bb-landesparlament")?.type === "parliament");
  }

  {
    // Nur Berlin freigegeben, aber KEIN berechtigtes Berliner Landesmandat (nur Brandenburg).
    const p = bauPlan({ flag: "berlin", profiles: [P_BB] });
    check("Gate: Berlin-Flag ohne berechtigtes Berliner Mandat sperrt den Berliner Weg",
      sperrGrund(p, "rp-be-landesregierung")
        && /kein berechtigtes Landesmandat/.test(grundVon(p, "rp-be-landesregierung") || ""));
  }
}

// ---------------------------------------------------------------------------------------------
// 4) Reale, noch unvorbereitete BB-Zeile: KEIN Spezialtyp (kein Kettendispatch).
// ---------------------------------------------------------------------------------------------
function unvorbereitetPruefung() {
  const typ = SM.toCrawlerSource(BB_WEG_REAL, new Map());
  check("Reale BB-Zeile: Google-News/manual/needs_review erhaelt NICHT den Landtagspresse-Spezialtyp",
    typ.crawlMethod === "rss"
      && typ.crawlMethod !== SM.BRANDENBURG_LANDTAG_PRESSE.crawlMethod
      && typ.rssUrl === BB_WEG_REAL.url);
  const p = bauPlan({ flag: "brandenburg", profiles: [P_BB], bbWeg: BB_WEG_REAL });
  check("Reale BB-Zeile: bleibt trotz Brandenburg-Freigabe und Mandat manuell gesperrt",
    !aktivIds(p).includes("rp-bb-landesparlament")
      && /manuell-gesperrt/.test(grundVon(p, "rp-bb-landesparlament") || ""));
}

// ---------------------------------------------------------------------------------------------
// 5) Geteilter rbb24-Weg: getrennt und transparent (mehrlaendrig), kein stiller Landeswechsel.
// ---------------------------------------------------------------------------------------------
function mehrlaendrigPruefung() {
  const nurBe = bauPlan({ flag: "berlin", profiles: [P_BE] });
  const mBe = (nurBe.landesmodule.mehrlaendrig.find((m) => m.id === "rp-rbb24-politik") || {});
  check("rbb24 bei nur Berlin: sichtbar als mehrlaendrig mit Fremdland Brandenburg",
    nichtLeer(mBe) && JSON.stringify(mBe.landesmodule.sort()) === JSON.stringify(["berlin", "brandenburg"])
      && JSON.stringify(mBe.fremdlaender) === JSON.stringify(["brandenburg"]));
  check("rbb24 bei nur Berlin: bleibt ein eigener, geteilter Quelleintrag (kein BE-/BB-Spezialtyp)",
    quelleVon(nurBe, "rp-rbb24-politik")?.crawlMethod === "rss"
      && quelleVon(nurBe, "rp-rbb24-politik")?.url === RBB24_WEG.url);

  const nurBb = bauPlan({ flag: "brandenburg", profiles: [P_BB] });
  const mBb = (nurBb.landesmodule.mehrlaendrig.find((m) => m.id === "rp-rbb24-politik") || {});
  check("rbb24 bei nur BB: sichtbar als mehrlaendrig mit Fremdland Berlin",
    nichtLeer(mBb) && JSON.stringify(mBb.fremdlaender) === JSON.stringify(["berlin"]));

  const beide = bauPlan({ flag: "berlin,brandenburg", profiles: [P_BE, P_BB] });
  check("rbb24 bei beiden Laendern: nicht mehr als mehrlaendrig markiert (beide wirksam)",
    !beide.landesmodule.mehrlaendrig.some((m) => m.id === "rp-rbb24-politik")
      && beide.landesmodule.wirksam.sort().join(",") === "berlin,brandenburg");
}
const nichtLeer = (o) => Boolean(o && Object.keys(o).length);

(async () => {
  check("Kopplung: die beiden Dispatch-Kennungen sind exakt die source-mode-Kennungen",
    SM.BERLIN_SENATSQUELLEN.crawlMethod === "berlin_senatsquellen_kette"
      && SM.BRANDENBURG_LANDTAG_PRESSE.crawlMethod === "brandenburg_landtag_presse_kette");
  gatePruefungen();
  unvorbereitetPruefung();
  mehrlaendrigPruefung();
  console.log(`PASS landesversorgung-be-bb-gemeinsam-test: ${bestanden} Pruefungen erfolgreich`);
})().catch((error) => { console.error("FAIL " + ((error && error.stack) || error)); process.exitCode = 1; });
