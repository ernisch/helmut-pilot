"use strict";

// Sprint "Profilreife" (2026-08-04) — Bundestags-Bereitschaftsvertrag, Prüfwerkzeug,
// Testmandate-Seed und Reparaturpaket. KEIN Netz, KEINE echte DB, deterministisch.
//
// Deckt die 21 geforderten Regressionsfälle des Auftrags ab (Phase 10) plus den
// gemeinsamen Bestandstest mit zehn Profilen (Phase 9). Synthetische Identitäten für
// die Vertragsfälle; die vier realen, DEAKTIVIERTEN Testmandate kommen aus dem
// belegten Seed (seeds/bundestag-testmandate.js), die sechs Bestandsrepräsentationen
// aus dem Reparaturpaket-Fixture (minimale politische Felder, kein Roh-Export).

const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawnSync } = require("child_process");

process.env.HELMUT_STORAGE_BACKEND = "local";
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const {
  FELDKLASSEN,
  istKlarname,
  resolveBundestagsausschuss,
  bewerteBundestagsprofil,
  bewerteProfilbestand,
  pruefeNeuaktivierung
} = require("../lib/helmut/profile-readiness");
const provisioning = require("../lib/helmut/provisioning");
const { validateProfile } = require("../lib/helmut/profile-validation");
const { TESTMANDATE, BESTANDSMANDATE_IDS, validateTestmandate } = require("../lib/helmut/quellenarchitektur/seeds/bundestag-testmandate");
const { BESTAND_IST, REPARATUREN, wendeReparaturAn } = require("./fixtures/profil-reparatur-2026-08-04");
const { zuHelmutProfil } = require("../lib/helmut/profil-import");
const { GRUND: AFD_GRUND } = require("../lib/helmut/profil-zulassung");

let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass += 1; console.log(`PASS  ${name}`); }
  else { fail += 1; console.log(`FAIL  ${name}${detail ? "  — " + detail : ""}`); }
}

// Vollständig gültiges, synthetisches Bundestagsprofil (Basis vieler Fälle).
const vollstaendig = Object.freeze({
  id: "rt-synth-eins",
  fullName: "Testperson Eins",
  party: "SPD",
  faction: "SPD",
  parliamentType: "Bundestag",
  state: "Berlin",
  constituency: "Testkreis Süd",
  committees: ["Haushalt"],
  focusTopics: ["Finanzen"],
  topicPriorities: { Finanzen: 5 },
  nameVariants: ["T. Eins"],
  regionalInterests: ["Teststadt"],
  profileActive: true
});

(async () => {
  // ── (1) vollständig gültiges Bundestagsprofil ─────────────────────────────
  const e1 = bewerteBundestagsprofil(vollstaendig);
  check("1. vollständiges Profil: bereit, keine Blocker/Warnungen", e1.zutreffend && e1.bereit && e1.warnungen.length === 0 && e1.fehlend.length === 0 && e1.ungueltig.length === 0);

  // ── (2) fehlende technische Pflichtangabe (id) ────────────────────────────
  const e2 = bewerteBundestagsprofil({ ...vollstaendig, id: "" });
  check("2. fehlende id: nicht bereit, Klasse technisch_zwingend", !e2.bereit && e2.fehlend.some((f) => f.feld === "id" && f.klasse === FELDKLASSEN.TECHNISCH));

  // ── (3) fehlende fachliche Pflichtangabe (Partei) ─────────────────────────
  const e3 = bewerteBundestagsprofil({ ...vollstaendig, party: "", faction: "" });
  check("3. fehlende Partei: nicht bereit, Klasse fachlich_zwingend", !e3.bereit && e3.fehlend.some((f) => f.feld === "partei_oder_fraktionslos" && f.klasse === FELDKLASSEN.FACHLICH));

  // ── (4) optionale Qualitätswarnung (Bundesland fehlt, Region über Wahlkreis) ─
  const e4 = bewerteBundestagsprofil({ ...vollstaendig, state: "" });
  check("4. fehlendes Bundesland: bereit, aber Warnung", e4.bereit && e4.warnungen.some((w) => w.feld === "state"));

  // ── (5) leerer Text und reine Leerzeichen ─────────────────────────────────
  const e5 = bewerteBundestagsprofil({ ...vollstaendig, party: "   ", faction: "\t", committees: ["   "], focusTopics: [" "], topicPriorities: {} });
  check("5. Leerzeichen-Werte werden als fehlend erkannt", !e5.bereit
    && e5.fehlend.some((f) => f.feld === "partei_oder_fraktionslos")
    && e5.fehlend.some((f) => f.feld === "schwerpunkt_oder_ausschuss"));

  // ── (6) leere und doppelte Listen ─────────────────────────────────────────
  const e6 = bewerteBundestagsprofil({ ...vollstaendig, committees: ["Haushalt", "haushalt "], focusTopics: ["Finanzen", "Finanzen"] });
  check("6. doppelte Listeneinträge werden gemeldet", e6.duplikate.some((d) => d.feld === "committees") && e6.duplikate.some((d) => d.feld === "focusTopics"));

  // ── (7) ungültige politische Ebene ────────────────────────────────────────
  const e7 = bewerteBundestagsprofil({ ...vollstaendig, parliamentType: "Kreistag", politicalLevel: "" });
  check("7. ungültige Ebene: nicht zutreffend + mandatsebene als fehlend", !e7.zutreffend && e7.fehlend.some((f) => f.feld === "mandatsebene"));

  // ── (8) fehlendes Bundesland — Landtag wird NICHT vermischt ───────────────
  const landtagsprofil = { ...vollstaendig, id: "rt-synth-lt", parliamentType: "Landtag", state: "" };
  const e8 = bewerteBundestagsprofil(landtagsprofil);
  const v8 = validateProfile(landtagsprofil);
  check("8. Landtagsprofil: Bundestagsprüfung nicht zuständig, validateProfile meldet bundesland", !e8.zutreffend && v8.missingRequired.includes("bundesland"));

  // ── (9) ungültige Ausschusszuordnung (WP-20-Bezeichnung) ──────────────────
  const e9 = bewerteBundestagsprofil({ ...vollstaendig, committees: ["Bildung, Forschung und Technikfolgenabschätzung"] });
  check("9. WP-20-Ausschuss: ungültig mit Produktfolge", !e9.bereit && e9.ungueltig.some((u) => u.feld === "committees" && u.grund.includes("Zustaendigkeitsbelege")));
  check("9b. Kurzformen der WP-21-Ausschüsse lösen auf", resolveBundestagsausschuss("Europäische Union").ok && resolveBundestagsausschuss("Innenausschuss").key === "inneres-heimat");

  // ── (10) doppelte persönliche Quelle ──────────────────────────────────────
  const b10 = bewerteProfilbestand([vollstaendig], {
    personalSources: [
      { profileId: "rt-synth-eins", id: "rt-synth-eins-news", query: '"Testperson Eins"' },
      { profileId: "rt-synth-eins", id: "rp-rt-synth-eins-news", query: '"Testperson Eins"' }
    ]
  });
  check("10. doppelte eigene Quelle (gleiche Query) wird gemeldet", b10.probleme.some((p) => p.art === "quelle_doppelt"));

  // ── (11) zulässige geteilte amtliche Quelle ist KEIN Duplikat ─────────────
  const zwei = { ...vollstaendig, id: "rt-synth-zwei", fullName: "Testperson Zwei" };
  const b11 = bewerteProfilbestand([vollstaendig, zwei], { personalSources: [] });
  check("11. geteilte Quellen erzeugen keine Duplikat-Meldung", b11.ok === true && b11.probleme.length === 0);

  // ── (12) falsche Mandatszuordnung einer persönlichen Quelle ───────────────
  const b12 = bewerteProfilbestand([vollstaendig, zwei], {
    personalSources: [{ profileId: "rt-synth-eins", id: "rt-synth-eins-fremd", query: '"Testperson Zwei" when:3m' }]
  });
  check("12. eigene Quelle mit fremdem Klarnamen wird als Fehlzuordnung gemeldet", b12.probleme.some((p) => p.art === "quelle_falsch_zugeordnet" && p.profil === "rt-synth-eins"));

  // ── (13) mögliche Mandantenvermischung (gleicher Klarname, zwei aktive Mandate) ─
  const b13 = bewerteProfilbestand([vollstaendig, { ...zwei, fullName: "Testperson Eins" }]);
  check("13. gleicher Klarname auf zwei aktiven Mandaten ist ein Problem", b13.probleme.some((p) => p.art === "personenname_doppelt"));
  const b13b = bewerteProfilbestand([vollstaendig, { ...zwei, fullName: "Testperson Eins", profileActive: false }]);
  check("13b. dasselbe mit deaktiviertem Zweitmandat ist nur Warnung", b13b.probleme.every((p) => p.art !== "personenname_doppelt") && b13b.warnungen.some((w) => w.art === "personenname_doppelt"));

  // ── (14) Profil ohne Benutzerkonto ist datenmotorfähig ────────────────────
  const e14 = bewerteBundestagsprofil(vollstaendig); // kein email/password/Konto-Feld vorhanden
  check("14. Profil ohne Konto-Felder: bereit (Konto ist nicht Teil des Vertrags)", e14.bereit === true);

  // ── (15) Aktivierungsversuch eines unvollständigen Profils wird abgewiesen ─
  // Residuen-Schutz: .helmut-data wird von allen Suiten geteilt; ein frueherer Lauf
  // (z. B. eine Basislinie OHNE Sperre) kann die synthetische id bereits provisioniert
  // haben — dann greift der fail-closed-Bestandsschutz statt der Sperre. Deshalb
  // vorab strikt auf die synthetische id gescopet aufraeumen.
  const accounts = require("../lib/helmut/accounts");
  await accounts.deleteAuthDataForPolitician("rt-prov-unvoll").catch(() => {});
  const specUnvollstaendig = {
    id: "rt-prov-unvoll", email: "rt-unvoll@synthetic.test", name: "rt-prov-unvoll",
    password: "test-pass-123", party: "SPD", parliamentType: "Bundestag",
    state: "Berlin", constituency: "Testkreis", committees: ["Bildung, Forschung und Technikfolgenabschätzung"], focusTopics: ["Netz"]
  };
  const r15 = await provisioning.provisionTenant(specUnvollstaendig, {}, { neuAktiv: true });
  check("15. provisionTenant weist unvollständiges BT-Profil ab (Slug-Name + WP-20-Ausschuss)",
    r15.ok === false && r15.reason === "bundestagsprofil-nicht-bereit" && Array.isArray(r15.errors) && r15.errors.length >= 2,
    JSON.stringify(r15.reason));
  check("15b. Abweisung nennt die konkreten Angaben", (r15.errors || []).some((e) => e.includes("fullName")) && (r15.errors || []).some((e) => e.includes("committees")));
  check("15c. Abweisung erfolgt VOR jedem Write (kein Nutzer angelegt)", r15.log.every((l) => l.step !== "auth-nutzer" && l.step !== "profil"));

  // ── (16) Aktivierungsversuch eines vollständigen Profils funktioniert ─────
  const dataDir = path.join(__dirname, "..", ".helmut-data");
  const guarded = ["store.json", "auth.json", "p-rt-prov-voll.json"].map((f) => path.join(dataDir, f));
  const backups = guarded.map((f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null));
  const specVoll = {
    id: "rt-prov-voll", email: "rt-voll@synthetic.test", name: "Test Abgeordnete Voll",
    password: "test-pass-456", party: "SPD", parliamentType: "Bundestag",
    state: "Berlin", constituency: "Testkreis", committees: ["Haushalt"], focusTopics: ["Finanzen"]
  };
  let r16;
  try {
    await accounts.deleteAuthDataForPolitician("rt-prov-voll").catch(() => {}); // Residuen-Schutz wie in (15)
    r16 = await provisioning.provisionTenant(specVoll, {}, { neuAktiv: true });
    check("16. provisionTenant lässt vollständiges BT-Profil durch", r16 && r16.ok === true, JSON.stringify(r16 && (r16.reason || r16.errors)));
    check("16b. Protokoll enthält bestandenen Bundestagsreife-Schritt", (r16.log || []).some((l) => l.step === "bundestagsreife" && l.status === "ok"));
    await provisioning.teardownTenant("rt-prov-voll");
  } finally {
    guarded.forEach((f, i) => {
      if (backups[i] === null) { try { fs.unlinkSync(f); } catch (_) {} }
      else fs.writeFileSync(f, backups[i]);
    });
  }

  // ── (17) unverändertes Verhalten für bereits aktive Profile ───────────────
  // Ein Bestandsprofil mit Mangel bleibt in der laufenden Verarbeitung nutzbar:
  // validateProfile (die einzige Gate-Logik der Jobs) ändert sich nicht, und die
  // Bereitschafts-Bewertung deaktiviert nichts (reine Funktion ohne Writes).
  const bestandMitMangel = BESTAND_IST.find((p) => p.id === "ottilie-paola-klein-2");
  const v17 = validateProfile(bestandMitMangel);
  const e17 = bewerteBundestagsprofil(bestandMitMangel);
  check("17. Bestandsprofil mit Mangel: weiter nutzbar (usable) und aktiv, nur Bereitschafts-Befund", v17.usable === true && !v17.disabled && e17.aktiv === true && e17.bereit === false);
  check("17b. Bewertung verändert das Profil nicht (kein Write, kein Mutieren)", bestandMitMangel.committees.length === 3 && bestandMitMangel.profileActive === true);

  // ── (18) vier neue Testmandate: Seed-Vertrag + Vollständigkeit ────────────
  const seedCheck = validateTestmandate();
  check("18. Seed-Selbstschutz (Kennungen, deaktiviert, markiert, belegt, ohne Konto-Felder)", seedCheck.ok, seedCheck.fehler.join("; "));
  check("18b. genau vier Testmandate, vier zulaessige Fraktionen ohne AfD",
    TESTMANDATE.length === 4 && new Set(TESTMANDATE.map((t) => t.faction)).size === 4);
  check("18c. vier verschiedene Bundesländer", new Set(TESTMANDATE.map((t) => t.state)).size === 4);
  for (const t of TESTMANDATE) {
    const et = bewerteBundestagsprofil(t);
    check(`18d. ${t.id}: besteht den Vollständigkeitsvertrag (deaktiviert, inhaltlich bereit)`,
      et.zutreffend && et.bereit && et.aktiv === false,
      JSON.stringify({ fehlend: et.fehlend, ungueltig: et.ungueltig, widersprueche: et.widersprueche }));
  }
  check("18e. Testmandate sind per validateProfile 'deaktiviert' (keine Referenzzählung/Verarbeitung)",
    TESTMANDATE.every((t) => validateProfile(t).state === "deaktiviert"));

  // ── (18f) UNABHÄNGIGE amtliche Soll-Werte je Testmandat (Korrektur 3. Durchgang) ──
  // Diese Erwartungen sind BEWUSST hart kodiert und NICHT aus TESTMANDATE abgeleitet:
  // 18d beweist nur technische Bereitschaft, nicht die personenspezifische Richtigkeit.
  // Quelle je Person: amtliches Bundestagsprofil (Stand siehe `stand`). EHRLICHE GRENZE:
  // dieser Offline-Test sichert die interne Konsistenz zwischen Soll-Tabelle und Seed —
  // ob BEIDE der amtlichen Wahrheit entsprechen, muss weiterhin ein Mensch gegen die
  // amtliche Quelle prüfen (Abrufgrenze der Umgebung, HTTP 403).
  const { AUSSCHUSS_NAMEN } = require("../lib/helmut/quellenarchitektur/seeds/bundestag-ausschuesse");
  const AMTLICHE_SOLL_TESTMANDATE = {
    "test-mdb-andrea-lindholz": {
      committees: [], deputyCommittees: ["Innenausschuss", "Ausschuss für Recht und Verbraucherschutz"],
      funktionEnthaelt: ["Vizepräsidentin"], quelle: "lindholz_andrea-1045830", stand: "2026-08-04",
      nieInAusschussfeldern: ["Gemeinsamer Ausschuss"]
    },
    "test-mdb-ralf-stegner": {
      committees: ["Auswärtiger Ausschuss", "Ausschuss für Menschenrechte und humanitäre Hilfe"],
      deputyCommittees: ["Ausschuss für die Angelegenheiten der Europäischen Union", "Innenausschuss"],
      funktionEnthaelt: ["Vorsitzender des Unterausschusses"], quelle: "stegner_ralf-1047542", stand: "03.08.2026",
      nieInAusschussfeldern: ["OSZE", "Unterausschuss"]
    },
    "test-mdb-julia-verlinden": {
      committees: [], deputyCommittees: ["Ausschuss für Wirtschaft und Energie", "Verkehrsausschuss"],
      funktionEnthaelt: ["Stellvertretende Fraktionsvorsitzende"], quelle: "verlinden_julia-1047856", stand: "29.07.2026",
      nieInAusschussfeldern: ["Wahlprüfung", "Gemeinsamer Ausschuss"]
    },
    "test-mdb-soeren-pellmann": {
      committees: ["Petitionsausschuss"], deputyCommittees: ["Ausschuss für Arbeit und Soziales"],
      funktionEnthaelt: ["Fraktionsvorsitzender", "Obmann im Petitionsausschuss"], quelle: "pellmann_soeren-1046508", stand: "01.08.2026",
      nieInAusschussfeldern: ["Wahlprüfungsausschuss", "Wahlpruefungsausschuss", "Gemeinsamer Ausschuss"]
    }
  };
  const sortiert = (a) => [...(a || [])].sort((x, y) => x.localeCompare(y, "de"));
  check("18f. Soll-Tabelle deckt exakt die vier Kennungen ab", JSON.stringify(Object.keys(AMTLICHE_SOLL_TESTMANDATE).sort()) === JSON.stringify(TESTMANDATE.map((t) => t.id).sort()));
  for (const [id, soll] of Object.entries(AMTLICHE_SOLL_TESTMANDATE)) {
    const t = TESTMANDATE.find((x) => x.id === id);
    if (!t) { check(`18f. ${id}: im Seed vorhanden`, false); continue; }
    // Exakte Mengen: ein falscher, fehlender ODER zusätzlicher Ausschuss macht rot.
    check(`18f. ${id}: committees exakt amtlich`,
      JSON.stringify(sortiert(t.committees)) === JSON.stringify(sortiert(soll.committees)),
      JSON.stringify({ ist: t.committees, soll: soll.committees }));
    check(`18f. ${id}: deputyCommittees exakt amtlich`,
      JSON.stringify(sortiert(t.deputyCommittees)) === JSON.stringify(sortiert(soll.deputyCommittees)),
      JSON.stringify({ ist: t.deputyCommittees || [], soll: soll.deputyCommittees }));
    check(`18f. ${id}: Funktion(en) in function/role abgebildet`,
      soll.funktionEnthaelt.every((f) => String(t.function || "").includes(f) && String(t.role || "").includes(f)),
      JSON.stringify({ function: t.function }));
    // Kanonische Namen: jeder Soll-/Ist-Ausschuss ist eine amtliche WP-21-Bezeichnung.
    const alleAusschuesse = [...(t.committees || []), ...(t.deputyCommittees || []), ...soll.committees, ...soll.deputyCommittees];
    check(`18f. ${id}: alle Ausschusswerte kanonisch (Sollmenge WP 21)`,
      alleAusschuesse.every((a) => AUSSCHUSS_NAMEN.includes(a)),
      alleAusschuesse.filter((a) => !AUSSCHUSS_NAMEN.includes(a)).join("; "));
    // Sonstige Gremien (Unterausschüsse, OSZE, Ältestenrat, Gemeinsamer/Wahlprüfungs-
    // Ausschuss) dürfen in KEINEM Ausschussfeld stehen — nur dokumentiert in herkunft.
    const felderText = JSON.stringify([t.committees, t.deputyCommittees]);
    check(`18f. ${id}: sonstige Gremien nicht in Ausschussfeldern`,
      soll.nieInAusschussfeldern.every((g) => !felderText.includes(g)));
    // Amtliche Profilquelle + Prüfdatum sind je Person festgehalten.
    const belegText = (t.herkunft.belege || []).join(" ");
    check(`18f. ${id}: amtliche Profilquelle + Prüfdatum dokumentiert`,
      belegText.includes(soll.quelle) && String(t.herkunft.abrufdatum || "").includes("2026-08-04")
      && (soll.stand === "2026-08-04" || String(t.herkunft.abrufdatum).includes(soll.stand) || belegText.includes(soll.stand)),
      JSON.stringify({ abrufdatum: t.herkunft.abrufdatum }));
  }

  // ── (19) gemeinsamer Bestand von zehn Profilen ─────────────────────────────
  const elf = [...BESTAND_IST, ...TESTMANDATE];
  check("19. zehn Profile mit eindeutigen Kennungen", new Set(elf.map((p) => p.id)).size === 10);
  const b19 = bewerteProfilbestand(elf);
  check("19b. alle zehn als Bundestag klassifiziert, keine Ebenen-Vermischung", b19.bundestag.length === 10 && b19.landtag.length === 0 && b19.ohneEbene.length === 0);
  check("19c. Testmandate kollidieren nicht mit Bestand (ids + keine neuen Namensduplikate)",
    TESTMANDATE.every((t) => !BESTANDSMANDATE_IDS.includes(t.id))
    && b19.probleme.filter((p) => p.art === "personenname_doppelt").length === 1);
  check("19d. das einzige Namensduplikat ist der belegte Bestandsbefund (Demo-Mandat)",
    b19.probleme.some((p) => p.art === "personenname_doppelt" && p.profil.includes("max-mustermann") && p.profil.includes("ottilie-paola-klein-2")));
  // Reparaturvorlage: jedes nicht-bereite Bestandsprofil hat belegte Einträge, und die
  // Anwendung der belegten Vorschläge macht die Datenfehler-Fälle bereit.
  for (const p of BESTAND_IST) {
    const e = bewerteBundestagsprofil(p);
    if (e.bereit) continue;
    const rep = REPARATUREN.find((r) => r.id === p.id);
    check(`19e. ${p.id}: nicht bereit -> Reparaturvorlage vorhanden und belegt`,
      Boolean(rep) && rep.felder.every((f) => f.quelle && f.abrufdatum && f.grund));
  }
  const kloseRepariert = bewerteBundestagsprofil(wendeReparaturAn(BESTAND_IST.find((p) => p.id === "annika-klose"), REPARATUREN.find((r) => r.id === "annika-klose")));
  const kleinRepariert = bewerteBundestagsprofil(wendeReparaturAn(BESTAND_IST.find((p) => p.id === "ottilie-paola-klein-2"), REPARATUREN.find((r) => r.id === "ottilie-paola-klein-2")));
  check("19f. belegte Reparaturen machen annika-klose und ottilie-paola-klein-2 bereit", kloseRepariert.bereit && kleinRepariert.bereit,
    JSON.stringify({ klose: kloseRepariert.hinweise, klein: kleinRepariert.hinweise }));
  check("19g. Reparaturanwendung ist idempotent", JSON.stringify(wendeReparaturAn(wendeReparaturAn(BESTAND_IST[0], REPARATUREN[0]), REPARATUREN[0])) === JSON.stringify(wendeReparaturAn(BESTAND_IST[0], REPARATUREN[0])));

  // ── (22) Korrekturauftrag 2026-08-04/2: Trennung ordentlich/stellvertretend,
  //         deputyCommittees-Validierung, kanonische Namen, Modellluecke ──────
  // (AUSSCHUSS_NAMEN ist oben in Block 18f geladen.)
  // (22a) Ein veralteter stellvertretender Ausschuss macht das Profil NICHT bereit.
  const e22a = bewerteBundestagsprofil({ ...vollstaendig, deputyCommittees: ["Ausschuss für Bildung, Forschung und Technikfolgenabschätzung"] });
  check("22a. veralteter deputyCommittees-Eintrag (WP 20) wird abgelehnt", !e22a.bereit && e22a.ungueltig.some((u) => u.feld === "deputyCommittees"));
  const e22a2 = bewerteBundestagsprofil({ ...vollstaendig, deputyCommittees: ["Zukunftsrat"] });
  check("22a2. unbekannter deputyCommittees-Eintrag wird abgelehnt", !e22a2.bereit && e22a2.ungueltig.some((u) => u.feld === "deputyCommittees" && u.wert === "Zukunftsrat"));
  check("22a3. gültiger deputyCommittees-Eintrag bleibt bereit", bewerteBundestagsprofil({ ...vollstaendig, deputyCommittees: ["Finanzausschuss"] }).bereit === true);
  // (22b) Amtliche Korrekturen: ordentlich und stellvertretend strikt getrennt.
  const repKlose = wendeReparaturAn(BESTAND_IST.find((p) => p.id === "annika-klose"), REPARATUREN.find((r) => r.id === "annika-klose"));
  const repKlein = wendeReparaturAn(BESTAND_IST.find((p) => p.id === "ottilie-paola-klein-2"), REPARATUREN.find((r) => r.id === "ottilie-paola-klein-2"));
  const repStuewe = wendeReparaturAn(BESTAND_IST.find((p) => p.id === "ruppert-st-we"), REPARATUREN.find((r) => r.id === "ruppert-st-we"));
  check("22b. Klose repariert: ordentlich NUR Arbeit und Soziales, stv. Finanzausschuss, Funktion Obfrau",
    JSON.stringify(repKlose.committees) === JSON.stringify(["Ausschuss für Arbeit und Soziales"])
    && JSON.stringify(repKlose.deputyCommittees) === JSON.stringify(["Finanzausschuss"])
    && repKlose.function === "Obfrau im Ausschuss für Arbeit und Soziales"
    && !repKlose.committees.includes("Petitionsausschuss"));
  check("22b2. Klein repariert: ordentlich Kultur/Medien + Arbeit/Soziales, stv. EU + Finanzen",
    JSON.stringify(repKlein.committees) === JSON.stringify(["Ausschuss für Kultur und Medien", "Ausschuss für Arbeit und Soziales"])
    && JSON.stringify(repKlein.deputyCommittees) === JSON.stringify(["Ausschuss für die Angelegenheiten der Europäischen Union", "Finanzausschuss"]));
  check("22b3. Stüwe repariert: ordentlich NUR Petitionsausschuss, stv. Forschung/Haushalt/Wohnen, Funktion Schriftführer",
    JSON.stringify(repStuewe.committees) === JSON.stringify(["Petitionsausschuss"])
    && repStuewe.deputyCommittees.length === 3 && repStuewe.deputyCommittees.includes("Haushaltsausschuss")
    && repStuewe.function === "Schriftführer des Deutschen Bundestages");
  for (const [name, rep] of [["klose", repKlose], ["klein", repKlein], ["stuewe", repStuewe]]) {
    const e = bewerteBundestagsprofil(rep);
    const ueberlappung = (rep.committees || []).filter((a) => (rep.deputyCommittees || []).map((x) => x.toLowerCase()).includes(a.toLowerCase()));
    check(`22c. ${name}: repariert bereit, keine Überlappung ordentlich/stellvertretend`,
      e.bereit && ueberlappung.length === 0, JSON.stringify({ hinweise: e.hinweise, ueberlappung }));
  }
  // (22d) Kanonische Namen: jeder BELEGTE Ausschuss-Vorschlag ist exakt eine amtliche
  // WP-21-Bezeichnung aus der Sollmenge (keine Kurzformen, keine Altnamen).
  const nichtKanonisch = [];
  for (const rep of REPARATUREN) {
    for (const f of rep.felder) {
      if (f.status !== "belegt" || !["committees", "deputyCommittees"].includes(f.feld)) continue;
      for (const wert of f.vorschlag) if (!AUSSCHUSS_NAMEN.includes(wert)) nichtKanonisch.push(`${rep.id}:${wert}`);
    }
  }
  check("22d. alle belegten Ausschuss-Vorschläge tragen kanonische WP-21-Namen", nichtKanonisch.length === 0, nichtKanonisch.join("; "));
  // (22e) Modellluecke Rechnungspruefungsausschuss: dokumentiert, aber NIE angewendet
  // (er gehoert nicht zur Sollmenge der 24 staendigen Ausschuesse).
  const stueweRep = REPARATUREN.find((r) => r.id === "ruppert-st-we");
  const luecke = stueweRep.felder.find((f) => f.feld.includes("Rechnungsprüfungsausschuss"));
  check("22e. Rechnungsprüfungsausschuss ist dokumentierte Modelllücke (status entscheidung), landet in keinem Ausschussfeld",
    Boolean(luecke) && luecke.status === "entscheidung"
    && !repStuewe.committees.includes("Rechnungsprüfungsausschuss")
    && !(repStuewe.deputyCommittees || []).includes("Rechnungsprüfungsausschuss")
    && !AUSSCHUSS_NAMEN.includes("Rechnungsprüfungsausschuss"));

  // ── (23) Ausdrueckliche Fraktionslosigkeit ist KEIN Partei/Fraktions-Widerspruch ──
  // Befund 27.09.2026: SSW (Stefan Seidler, fraktionslos) wurde faelschlich als
  // Partei/Fraktionswiderspruch gewertet. Fraktionslosigkeit schliesst eine
  // Parteimitgliedschaft nicht aus. Der Fix ist allgemein (keine SSW-Sonderregel)
  // und erkennt NUR die ausdrueckliche Angabe — kein Teilstring-Treffer.
  const e23a = bewerteBundestagsprofil({ ...vollstaendig, party: "SSW", faction: "Fraktionslos", fraktionslos: true });
  check("23a. SSW + ausdruecklich fraktionslos: bereit, KEIN Partei/Fraktionswiderspruch",
    e23a.bereit === true && e23a.widersprueche.length === 0,
    JSON.stringify({ widersprueche: e23a.widersprueche, fehlend: e23a.fehlend }));
  // Kanonische Importabbildung: zuHelmutProfil setzt faction = "Fraktionslos" + Flag.
  const kanonisch = zuHelmutProfil({
    mandatsId: "bt-ssw-muster", vollname: "Muster Fraktionslos", parlament: "bundestag",
    bundesland: "Schleswig-Holstein", partei: "SSW", fraktionslos: true, aktiv: false,
    offizielleQuellen: [], ausschuesse: ["Haushalt"], themen: ["Finanzen"]
  });
  const e23b = bewerteBundestagsprofil(kanonisch);
  check("23b. kanonische Importabbildung (faction=Fraktionslos + Flag) wird bereit und ohne Widerspruch",
    kanonisch.faction === "Fraktionslos" && kanonisch.fraktionslos === true
    && e23b.bereit === true && e23b.widersprueche.length === 0,
    JSON.stringify({ faction: kanonisch.faction, widersprueche: e23b.widersprueche }));
  // Auch OHNE Flag, aber mit exakter Fraktionsangabe „Fraktionslos", kein Widerspruch.
  const e23c = bewerteBundestagsprofil({ ...vollstaendig, party: "CDU", faction: "Fraktionslos" });
  check("23c. exakte Fraktionsangabe „Fraktionslos“ allein genuegt (Partei bleibt erhalten)",
    e23c.bereit === true && e23c.widersprueche.length === 0);
  // Echter Widerspruch bleibt blockiert.
  const e23d = bewerteBundestagsprofil({ ...vollstaendig, party: "CDU", faction: "SPD" });
  check("23d. echter Widerspruch CDU/SPD bleibt blockiert",
    e23d.bereit === false && e23d.widersprueche.some((w) => w.feld === "party/faction"));
  // Unionsfraktion bleibt gueltig (kein Widerspruch).
  const e23e = bewerteBundestagsprofil({ ...vollstaendig, party: "CSU", faction: "CDU/CSU" });
  check("23e. Unionsfraktion (CSU / CDU/CSU) bleibt gueltig",
    e23e.bereit === true && e23e.widersprueche.length === 0);
  // Kein lockerer Teilstring: gemischte Angabe „Fraktionslos (parteilos)" ist NICHT
  // die exakte ausdrueckliche Fraktionslosigkeit und bleibt ein Widerspruch.
  const e23f = bewerteBundestagsprofil({ ...vollstaendig, party: "SSW", faction: "Fraktionslos (parteilos)" });
  check("23f. gemischte Angabe „Fraktionslos (parteilos)“ wird NICHT als ausdruecklich fraktionslos gewertet",
    e23f.widersprueche.some((w) => w.feld === "party/faction"),
    JSON.stringify({ widersprueche: e23f.widersprueche }));
  // AfD-Sperre bleibt unveraendert: Partei-AfD mit fraktionslos UND AfD-Fraktion.
  const e23g = bewerteBundestagsprofil({ ...vollstaendig, party: "AfD", faction: "Fraktionslos", fraktionslos: true });
  check("23g. AfD-Partei bleibt trotz fraktionslos ueber die Zulassung gesperrt",
    e23g.bereit === false && e23g.ungueltig.some((u) => u.grund === AFD_GRUND));
  const e23h = bewerteBundestagsprofil({ ...vollstaendig, party: "CDU", faction: "AfD-Fraktion" });
  check("23h. AfD-Fraktion bleibt ueber die Zulassung gesperrt",
    e23h.bereit === false && e23h.ungueltig.some((u) => u.grund === AFD_GRUND));

  const e23i = bewerteBundestagsprofil({ ...vollstaendig, party: "CDU", faction: "SPD", fraktionslos: true });
  check("23i. fraktionslos-Flag verdeckt keinen expliziten CDU/SPD-Widerspruch",
    e23i.bereit === false && e23i.widersprueche.some((w) => w.feld === "party/faction"));
  const e23j = bewerteBundestagsprofil({ ...vollstaendig, party: "SSW", faction: "Fraktionslos (parteilos)", fraktionslos: true });
  check("23j. fraktionslos-Flag erlaubt keine gemischte Fraktionsangabe",
    e23j.widersprueche.some((w) => w.feld === "party/faction"));
  check("23k. Import erhaelt SSW-Mitgliedschaft neben Fraktionslosigkeit",
    kanonisch.party === "SSW" && kanonisch.faction === "Fraktionslos");

  const spdLang = "Sozialdemokratische Partei Deutschlands";
  const cduLang = "Christlich Demokratische Union Deutschlands";
  const csuLang = "Christlich-Soziale Union in Bayern";
  const periode = " (Bundestag 2025 - 2029)";
  const gemeinsam = "CDU/CSU";
  const widerspruch = "Widerspruch: party/faction";
  const zuordnungen = [
    ["SPD Kurzform", "SPD", "SPD"],
    ["SPD Langform", spdLang, "SPD"],
    ["SPD Kurzform mit Fraktionszeitraum", "SPD", `SPD${periode}`],
    ["SPD Langform mit Fraktionszeitraum", spdLang, `SPD${periode}`],
    ["CDU Kurzform und gemeinsame Fraktion", "CDU", gemeinsam],
    ["CDU Langform und gemeinsame Fraktion", cduLang, gemeinsam],
    ["CDU Langform und gemeinsame Fraktion mit Zeitraum", cduLang, `${gemeinsam}${periode}`],
    ["CSU Kurzform und gemeinsame Fraktion", "CSU", gemeinsam],
    ["CSU Langform und gemeinsame Fraktion", csuLang, gemeinsam],
    ["CSU Langform und gemeinsame Fraktion mit Zeitraum", csuLang, `${gemeinsam}${periode}`],
    ["CDU widerspricht einer CSU-Einzelfraktion", cduLang, "CSU", widerspruch],
    ["CSU widerspricht einer CDU-Einzelfraktion", csuLang, "CDU", widerspruch],
    ["SPD widerspricht der gemeinsamen Fraktion", spdLang, `${gemeinsam}${periode}`, widerspruch],
    ["CDU widerspricht der SPD-Fraktion", cduLang, `SPD${periode}`, widerspruch],
    ["Keine neue Fraktion bei offener Angabe", spdLang, ""],
    ["Fehlende Partei und Fraktion sperren Reife", "", "", "Pflichtangabe fehlt: partei_oder_fraktionslos"],
    ["Ausgeschlossene Fraktion mit Zeitraum", spdLang, `AfD${periode}`, AFD_GRUND],
    ["Fraktionslosigkeit bleibt ein bestätigter eigener Status", "SSW", "Fraktionslos"]
  ];
  for (const [name, party, faction, blocker] of zuordnungen) {
    const profil = Object.freeze({ ...vollstaendig, party, faction, profileActive: false });
    const reife = pruefeNeuaktivierung(profil);
    check(`24. ${name}`, reife.zutreffend && (blocker
      ? !reife.zulaessig && reife.fehler.some(fehler => fehler.startsWith(blocker))
      : reife.zulaessig && reife.fehler.length === 0), JSON.stringify(reife.fehler));
  }

  // ── (20) deterministische und stabile Fehlerausgabe ───────────────────────
  const chaotisch = { ...vollstaendig, committees: ["Zukunftsrat", "Bildung, Forschung und Technikfolgenabschätzung"], focusTopics: [], topicPriorities: {}, state: "", nameVariants: [], regionalInterests: [] };
  const l1 = JSON.stringify(bewerteBundestagsprofil(chaotisch));
  const l2 = JSON.stringify(bewerteBundestagsprofil({ ...chaotisch }));
  check("20. gleiche Eingabe -> identische Ausgabe (deterministisch)", l1 === l2);
  const u = bewerteBundestagsprofil(chaotisch).ungueltig.map((x) => x.wert);
  check("20b. Listen stabil sortiert", JSON.stringify(u) === JSON.stringify([...u].sort((a, b) => a.localeCompare(b, "de"))));

  // ── (21) keine Production-Abhängigkeit + Prüfwerkzeug über Fixtures ───────
  const fixtureDatei = path.join(os.tmpdir(), `profil-bereitschaft-fixture-${process.pid}.json`);
  fs.writeFileSync(fixtureDatei, JSON.stringify({ profiles: elf, personalSources: [] }));
  try {
    const umgebung = { ...process.env, HELMUT_STORAGE_BACKEND: "local" };
    delete umgebung.SUPABASE_URL; delete umgebung.SUPABASE_SERVICE_ROLE_KEY;
    const lauf = spawnSync(process.execPath, [path.join(__dirname, "profil-bereitschaft.js"), "--fixtures", fixtureDatei, "--json"], { encoding: "utf8", env: umgebung });
    check("21. Werkzeug läuft offline über Fixtures (Exit 2 wegen belegter Bestandsbefunde)", lauf.status === 2, `exit=${lauf.status} stderr=${(lauf.stderr || "").slice(0, 120)}`);
    const befund = JSON.parse(lauf.stdout);
    check("21b. JSON-Ausgabe: 10 Profile, Bestandsblock vorhanden, keine Secrets-Felder", befund.profile.length === 10 && befund.bestand && !JSON.stringify(befund).includes("SUPABASE"));
    const lauf2 = spawnSync(process.execPath, [path.join(__dirname, "profil-bereitschaft.js"), "--fixtures", fixtureDatei, "--json"], { encoding: "utf8", env: umgebung });
    check("21c. Werkzeug-Ausgabe ist deterministisch (zwei Läufe byte-identisch)", lauf.stdout === lauf2.stdout);
    const nurFuenf = path.join(os.tmpdir(), `profil-bereitschaft-fixture5-${process.pid}.json`);
    fs.writeFileSync(nurFuenf, JSON.stringify({ profiles: TESTMANDATE, personalSources: [] }));
    const lauf3 = spawnSync(process.execPath, [path.join(__dirname, "profil-bereitschaft.js"), "--fixtures", nurFuenf], { encoding: "utf8", env: umgebung });
    check("21d. vier Testmandate allein: Exit 0 (bereit, keine Blocker)", lauf3.status === 0, `exit=${lauf3.status}`);
    fs.unlinkSync(nurFuenf);
    const laufFehler = spawnSync(process.execPath, [path.join(__dirname, "profil-bereitschaft.js"), "--fixtures", "/nicht/vorhanden.json"], { encoding: "utf8", env: umgebung });
    check("21e. Ladefehler -> Exit 3", laufFehler.status === 3);
  } finally {
    try { fs.unlinkSync(fixtureDatei); } catch (_) {}
  }

  // ── Zusatz: Klarnamen-Helfer + Landtag/Bundestag-Nichtvermischung im Gate ──
  check("Z1. istKlarname erkennt Slug/Einzelwort/leer", !istKlarname({ id: "a-b", fullName: "a-b" }) && !istKlarname({ fullName: "Einwort" }) && istKlarname({ fullName: "Zwei Worte" }));
  const gateLandtag = pruefeNeuaktivierung({ ...landtagsprofil, state: "Berlin" });
  check("Z2. Neuaktivierungs-Gate greift für Landtag NICHT (Altregel bleibt)", gateLandtag.zutreffend === false && gateLandtag.zulaessig === true);

  // ── VERALTETE AUSSCHUSSBEZEICHNUNGEN (Befund und Verschaerfung 03.09.) ─────
  // Die Sollmenge fuehrt VERALTETE_AUSSCHUSSNAMEN ausdruecklich als
  // Negativkontrolle. Angewandt wurde sie aber nur auf den KATALOG, nie auf ein
  // PROFIL: `resolveBundestagsausschuss` las `veralteteBezeichnung` allein im
  // Fehlerzweig und konnte deshalb nie feuern. Gemessen wurden DREI der vier
  // dokumentierten WP-20-Namen als GUELTIG akzeptiert — ein Profil mit dem
  // Ausschussnamen einer frueheren Wahlperiode galt als reif.
  console.log("\n== Veraltete Ausschussbezeichnungen werden abgewiesen (Regression) ==");
  {
    const { VERALTETE_AUSSCHUSSNAMEN, AUSSCHUSS_NAMEN, STAENDIGE_AUSSCHUESSE, WAHLPERIODE } =
      require("../lib/helmut/quellenarchitektur/seeds/bundestag-ausschuesse");

    for (const v of VERALTETE_AUSSCHUSSNAMEN) {
      const r = resolveBundestagsausschuss(v.name);
      check(`R1-${v.wahlperiode} „${v.name}" (WP ${v.wahlperiode}) wird NICHT aufgeloest`,
        r.ok === false && /veraltet/.test(r.grund), `grund=${r.grund}${r.key ? " key=" + r.key : ""}`);
    }
    check(`R2 Alle ${STAENDIGE_AUSSCHUESSE.length} gueltigen Bezeichnungen der WP ${WAHLPERIODE} bleiben aufloesbar`,
      AUSSCHUSS_NAMEN.every((n) => resolveBundestagsausschuss(n).ok === true));
    check("R3 Gebraeuchliche Kurzformen bleiben aufloesbar (die Verschaerfung ist kein Rundumschlag)",
      ["Gesundheit", "Kultur und Medien", "Finanzen", "Innenausschuss", "Haushalt"]
        .every((n) => resolveBundestagsausschuss(n).ok === true));
    check("R4 Ein PROFIL mit veraltetem Ausschuss ist nicht mehr reif (ordentliche Mitgliedschaft)",
      VERALTETE_AUSSCHUSSNAMEN.every((v) =>
        pruefeNeuaktivierung({ ...vollstaendig, committees: [v.name] }).zulaessig === false));
    check("R5 Dasselbe fuer die STELLVERTRETENDE Mitgliedschaft",
      VERALTETE_AUSSCHUSSNAMEN.every((v) =>
        pruefeNeuaktivierung({ ...vollstaendig, deputyCommittees: [v.name] }).zulaessig === false));
    check("R6 Das Referenzprofil mit gueltigen Ausschuessen bleibt reif (keine Ueberabweisung)",
      pruefeNeuaktivierung(vollstaendig).zulaessig === true);

    // R7/R8 ERGAENZT 03.09. nach einem Reviewbefund: die erste Fassung der
    // Verschaerfung verglich die veraltete Bezeichnung BYTEGENAU. Damit war sie
    // durch Kleinschreibung, doppelte Leerzeichen, einen Punkt am Ende oder
    // Bindestriche zu umgehen — der Tokenabgleich darunter normalisiert ja. Der
    // Abgleich laeuft jetzt ueber dieselbe Faltung; R7 haelt das fest.
    const veraltetVarianten = [];
    for (const v of VERALTETE_AUSSCHUSSNAMEN) {
      veraltetVarianten.push(
        v.name,
        v.name.toLowerCase(),
        v.name.toUpperCase(),
        v.name.replace(/ü/g, "ue").replace(/ä/g, "ae").replace(/ö/g, "oe"),
        v.name.replace(/ /g, "  "),
        `${v.name}.`,
        `  ${v.name}  `,
        v.name.replace(/ /g, "\t"),
        v.name.replace(/ /g, "-")
      );
    }
    const ausschussBeanstandet = (bezeichnung) => (bewerteBundestagsprofil({
      ...vollstaendig, committees: [bezeichnung]
    }).ungueltig || []).some((u) => /committee/i.test(String(u.feld || "")));
    check(`R7 Schreibvarianten einer veralteten Bezeichnung werden ebenfalls abgewiesen (${veraltetVarianten.length} Formen)`,
      veraltetVarianten.every((b) => ausschussBeanstandet(b)));
    // Die Kehrseite derselben Normalisierung, bewusst gepinnt: sie darf KEINE
    // gueltige Kurzform treffen. Besonders `inneres-heimat` — die stabile Kennung
    // des heutigen "Innenausschuss" traegt genau die Woerter der veralteten
    // Bezeichnung "Ausschuss fuer Inneres und Heimat". Ein Abgleich ueber eine
    // Wortmenge statt der Wortfolge wuerde sie faelschlich abweisen.
    check("R8 Gueltige Namen und Kurzformen bleiben unbeanstandet — auch `Inneres und Heimat` und `inneres-heimat`",
      [...AUSSCHUSS_NAMEN, "Gesundheit", "Kultur und Medien", "Finanzen", "Innenausschuss",
        "Haushalt", "Inneres und Heimat", "inneres-heimat", "Digitales"]
        .every((b) => !ausschussBeanstandet(b)));
    // R9 haelt eine ASYMMETRIE fest, die aus der Sollmenge folgt und kein
    // Versehen ist: "Ausschuss fuer Digitales" ist der belegte AMTLICHE Name der
    // 20. Wahlperiode und wird deshalb abgewiesen, waehrend die blosse Kurzform
    // "Digitales" auf den heutigen "Ausschuss fuer Digitales und
    // Staatsmodernisierung" aufloest. Wer die volle fruehere Bezeichnung
    // hinschreibt, meint erkennbar den alten Zuschnitt — genau davor schuetzt die
    // Negativkontrolle. Faellt der Name eines Tages aus VERALTETE_AUSSCHUSSNAMEN
    // heraus, kippt dieser Test und die Entscheidung wird neu getroffen.
    check("R9 Asymmetrie gepinnt: die volle WP-20-Bezeichnung wird abgewiesen, die Kurzform loest auf",
      ausschussBeanstandet("Ausschuss für Digitales") && !ausschussBeanstandet("Digitales"));
  }

  console.log(`\n${pass} PASS, ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})().catch((err) => {
  console.error("Testlauf abgebrochen:", err);
  process.exit(1);
});
