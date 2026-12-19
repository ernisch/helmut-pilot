"use strict";

// HELMUT — automatischer Paketnachzug (05.12.2026)
// =============================================================================
// Belegt die Grenzen des Nachzugs, ohne Datenbank und ohne Modell. Geprueft wird
// genau das, was im Betrieb teuer oder falsch waere:
//   * nur aktive Mandate, nur ein vorhandenes Tagespaket;
//   * ein bereits strukturell vollstaendiges Paket wird NIE ueberschrieben;
//   * nur strukturell unvollstaendige Pakete werden per CAS aufgewertet;
//   * der Nachzug reicht kein `null` als Lageansicht weiter (Volltextschutz);
//   * CAS-Verweigerung / Schreibfehler zaehlen ehrlich als `offen`, nie als Erfolg;
//   * Tagbindung: gespeichert wird nur unter dem aktuellen Berliner Tag;
//   * harte Zeitgrenze bricht sauber ab.
//
// `pruefeInhalt` wird fuer die Auswahl gestubbt, damit strukturell vollstaendig
// und unvollstaendig deterministisch getrennt sind; die echte Formel bleibt in
// `morgenversorgung.paketVollstaendig` und wird dort separat geprueft.

const assert = require("node:assert/strict");
const { test } = require("node:test");
const nachzug = require("../lib/helmut/paket-nachzug");
const B = require("../lib/helmut/briefing-speicher");

const JETZT = Date.parse("2026-12-05T10:00:00Z"); // Berlin-Tag 2026-12-05
const now = () => new Date(JETZT);
const LAUF_MS = Date.now(); // reale Basis fuer die harte Zeitgrenze

function aktivesProfil(id) { return { id, name: id }; }

// Ein vorhandenes Paket mit beliebigem Inhalt; ob es vollstaendig ist, entscheidet
// der gestubbte `pruefeInhalt`.
function paket(id) {
  return { userId: id, tag: "2026-12-05", payload: { briefing: {}, lage: {}, lageAnsicht: {} } };
}

function mitPruefung(wert, fn) {
  const alt = B.pruefeInhalt;
  B.pruefeInhalt = () => ({ strukturellVollstaendig: wert });
  return Promise.resolve(fn()).finally(() => { B.pruefeInhalt = alt; });
}

test("Nur aktive Mandate mit vorhandenem Paket werden geprueft", async () => {
  const gelesen = [];
  const bilan = await nachzug.nachziehen({
    jetztMs: LAUF_MS, now, quellenBis: "2026-12-05T06:00:00Z",
    deps: { isActiveMandate: (p) => p.aktiv !== false },
    ladeProfile: async () => [aktivesProfil("u1"), { id: "u2", aktiv: false }, null, { zweck: "ohne-id" }],
    lesePaket: async ({ userId }) => { gelesen.push(userId); return null; },
    speicherePaket: async () => { throw new Error("darf nicht speichern"); }
  });
  assert.deepEqual(gelesen, ["u1"]);
  assert.equal(bilan.geprueft, 1);
  assert.equal(bilan.uebersprungen, 1, "fehlendes Paket wird ehrlich uebersprungen");
  assert.equal(bilan.ok, true);
});

test("Ein Lesefehler bleibt für das nächste Fenster offen, ein fehlendes Paket wird übersprungen", async () => {
  const bilan = await nachzug.nachziehen({
    now, ladeProfile: async () => [aktivesProfil("nicht-lesbar"), aktivesProfil("fehlt")],
    deps: { isActiveMandate: () => true },
    lesePaket: async ({ userId }) => {
      if (userId === "nicht-lesbar") throw Error("isolierter Speicherfehler");
      return null;
    },
    buildBriefing: () => assert.fail("Kein Bau bei fehlendem oder unbestätigtem Paket"),
    speicherePaket: () => assert.fail("Kein Schreiben bei fehlendem oder unbestätigtem Paket")
  });
  assert.equal(bilan.geprueft, 2);
  assert.equal(bilan.offen, 1);
  assert.equal(bilan.uebersprungen, 1);
  assert.deepEqual(bilan.gruende, { "paket-nicht-lesbar": 1 });
});

test("Ein strukturell vollstaendiges Paket wird NIE ueberschrieben", async () => {
  await mitPruefung(true, async () => {
    let gespeichert = 0;
    const bilan = await nachzug.nachziehen({
      jetztMs: LAUF_MS, now,
      deps: { isActiveMandate: () => true },
      ladeProfile: async () => [aktivesProfil("u1")],
      lesePaket: async () => paket("u1"),
      buildBriefing: async () => ({ available: true, items: [{}] }),
      buildLage: async () => ({}),
      speicherePaket: async () => { gespeichert += 1; return { beleg: { vollstaendig: true } }; }
    });
    assert.equal(gespeichert, 0, "vollstaendiges Paket darf nicht erneut gespeichert werden");
    assert.equal(bilan.unvollstaendig, 0);
    assert.equal(bilan.aufgewertet, 0);
    assert.equal(bilan.uebersprungen, 1);
  });
});

test("Unvollstaendiges Paket wird per CAS aufgewertet — Lageansicht nie null", async () => {
  await mitPruefung(false, async () => {
    const aufrufe = [], kandidatLesungen = [];
    const leseKandidaten = async () => ({ alle: [], verstanden: [] });
    const bilan = await nachzug.nachziehen({
      jetztMs: LAUF_MS, now, quellenBis: "2026-12-05T06:00:00Z",
      deps: { isActiveMandate: () => true },
      ladeProfile: async () => [aktivesProfil("u1")],
      lesePaket: async () => paket("u1"),
      kandidateneingang: mandat => {
        kandidatLesungen.push(mandat);
        return { leseKandidaten };
      },
      buildBriefing: async (profil, id, opts) => {
        assert.equal(opts.leseKandidaten, leseKandidaten);
        return { available: true, items: [{}], opts };
      },
      // Fehlende Lageansicht -> null; der Nachzug muss daraus `undefined` machen.
      buildLage: async (_profil, opts) => {
        assert.equal(opts.leseKandidaten, leseKandidaten);
        return null;
      },
      storage: { getRenderedBriefingV3: async () => null },
      schreibeQuittung: async () => ({ verifiziert: true }),
      speicherePaket: async (args) => {
        aufrufe.push(args);
        return { zeile: { payload: { briefing: args.briefing } }, ausgabeBeleg: { version: 2 }, beleg: { vollstaendig: true } };
      }
    });
    assert.equal(aufrufe.length, 1);
    const a = aufrufe[0];
    assert.deepEqual(kandidatLesungen, ["u1"], "ein gemeinsamer Lesekontext für das Mandat");
    assert.equal(a.tag, "2026-12-05", "nur der aktuelle Berliner Tag");
    assert.equal(a.lageAnsicht, undefined, "null wuerde den vorhandenen Lagetext ueberschreiben");
    assert.ok(!Object.hasOwn(a, "push") && !Object.hasOwn(a, "ausliefern"), "kein Push im Nachzug");
    assert.equal(bilan.aufgewertet, 1);
    assert.equal(bilan.offen, 0);
  });
});

test("Ungebundenes Shell ersetzt keine gebundene Bestandsansicht — Lagetext bleibt erhalten", async () => {
  await mitPruefung(false, async () => {
    // Produktionsbefund 05.12.2026: buildLage(cacheOnly) liefert ohne Cache-Treffer ein
    // Shell (available/fromCache true, aber leere Absaetze). Dieses Shell darf den
    // gueltigen Lagetext nicht nullen; stattdessen bleibt die bestehende, an genau
    // diesen Text gebundene Ansicht erhalten.
    const F = require("./fixtures/profilhash-integration");
    const lage = F.fixture().text.payload;
    const ansicht = B.lageAusgabe(lage);
    assert.equal(B.lageAnsichtGebunden(lage, ansicht), true, "Fixture-Ansicht ist gebunden");
    const aufrufe = [];
    const bilan = await nachzug.nachziehen({
      jetztMs: LAUF_MS, now,
      deps: { isActiveMandate: () => true },
      ladeProfile: async () => [aktivesProfil("u1")],
      lesePaket: async () => ({ userId: "u1", tag: "2026-12-05",
        payload: { briefing: {}, lage, lageAnsicht: ansicht } }),
      buildBriefing: async () => ({ available: true, items: [{}] }),
      buildLage: async () => ({ available: true, fromCache: true, pendingNarrative: false,
        paragraphs: [], vorgaenge: [] }),
      storage: { getRenderedBriefingV3: async () => null },
      schreibeQuittung: async () => ({ verifiziert: true }),
      speicherePaket: async (args) => {
        aufrufe.push(args);
        return { zeile: { payload: { briefing: args.briefing } }, ausgabeBeleg: { version: 2 }, beleg: { vollstaendig: true } };
      }
    });
    assert.equal(aufrufe.length, 1);
    assert.equal(aufrufe[0].lageAnsicht, ansicht,
      "gebundene Bestandsansicht wird weitergegeben, kein ungebundenes Shell");
    assert.equal(bilan.aufgewertet, 1);
  });
});

test("CAS-Verweigerung oder Schreibfehler zaehlt ehrlich als offen, nie als Erfolg", async () => {
  await mitPruefung(false, async () => {
    const bilan = await nachzug.nachziehen({
      jetztMs: LAUF_MS, now,
      deps: { isActiveMandate: () => true },
      ladeProfile: async () => [aktivesProfil("u1")],
      lesePaket: async () => paket("u1"),
      buildBriefing: async () => ({ available: true, items: [{}] }),
      buildLage: async () => ({}),
      speicherePaket: async () => { throw new Error("briefing-volltextverlust-gesperrt"); }
    });
    assert.equal(bilan.aufgewertet, 0);
    assert.equal(bilan.offen, 1);
    assert.equal(bilan.ok, true);
  });

  await mitPruefung(false, async () => {
    const bilan = await nachzug.nachziehen({
      jetztMs: LAUF_MS, now,
      deps: { isActiveMandate: () => true },
      ladeProfile: async () => [aktivesProfil("u1")],
      lesePaket: async () => paket("u1"),
      buildBriefing: async () => ({ available: true, items: [{}] }),
      buildLage: async () => ({}),
      speicherePaket: async () => ({ beleg: { vollstaendig: false } })
    });
    assert.equal(bilan.aufgewertet, 0);
    assert.equal(bilan.offen, 1, "nicht bestaetigte Vollstaendigkeit ist kein Erfolg");
  });
});

test("Ein Briefing-Store-Fehler wird nicht gespeichert und bleibt offen", async () => {
  await mitPruefung(false, async () => {
    let gespeichert = 0;
    const bilan = await nachzug.nachziehen({
      jetztMs: LAUF_MS, now,
      deps: { isActiveMandate: () => true },
      ladeProfile: async () => [aktivesProfil("u1")],
      lesePaket: async () => paket("u1"),
      buildBriefing: async () => ({ reason: "store-error" }),
      buildLage: async () => ({}),
      speicherePaket: async () => { gespeichert += 1; return { beleg: { vollstaendig: true } }; }
    });
    assert.equal(gespeichert, 0);
    assert.equal(bilan.aufgewertet, 0);
    assert.equal(bilan.offen, 1);
  });
});

test("Die harte Zeitgrenze bricht sauber ab, ohne Teilzustand zu behaupten", async () => {
  await mitPruefung(false, async () => {
    const bilan = await nachzug.nachziehen({
      jetztMs: Date.now() - 100000, deadlineMs: 1000, now,
      deps: { isActiveMandate: () => true },
      ladeProfile: async () => [aktivesProfil("u1"), aktivesProfil("u2")],
      lesePaket: async () => paket("u1"),
      buildBriefing: async () => ({ available: true, items: [{}] }),
      buildLage: async () => ({}),
      speicherePaket: async () => ({ beleg: { vollstaendig: true } })
    });
    assert.equal(bilan.abgebrochen, "zeitbudget");
    assert.equal(bilan.geprueft, 0);
    assert.equal(bilan.aufgewertet, 0);
  });
});

test("Gruende fuer offen sind unterscheidbar (Build, unveraendert, Schutz, Verweigerung)", async () => {
  const basis = extra => ({
    jetztMs: LAUF_MS, now,
    deps: { isActiveMandate: () => true },
    ladeProfile: async () => [aktivesProfil("u1")],
    lesePaket: async () => paket("u1"),
    buildBriefing: async () => ({ available: true, items: [{}] }),
    buildLage: async () => ({}),
    ...extra
  });
  await mitPruefung(false, async () => {
    const bilan = await nachzug.nachziehen(basis({
      buildBriefing: async () => ({ reason: "store-error" }),
      speicherePaket: async () => { throw new Error("darf nicht speichern"); }
    }));
    assert.equal(bilan.gruende["store-error"], 1);
  });
  await mitPruefung(false, async () => {
    const bilan = await nachzug.nachziehen(basis({
      speicherePaket: async () => ({ beleg: { vollstaendig: false, unveraendert: true } })
    }));
    assert.equal(bilan.gruende.unveraendert, 1, "unveraenderter Inhalt ist kein Fehlschlag");
    assert.equal(bilan.offen, 1);
  });
  await mitPruefung(false, async () => {
    const bilan = await nachzug.nachziehen(basis({
      speicherePaket: async () => {
        throw Object.assign(new Error("briefing-volltextverlust-gesperrt"), { code: "BRIEFING_VOLLTEXT_ERHALT" });
      }
    }));
    assert.equal(bilan.gruende.volltextschutz, 1);
  });
  await mitPruefung(false, async () => {
    const bilan = await nachzug.nachziehen(basis({
      speicherePaket: async () => ({ beleg: { vollstaendig: false, unveraendert: false } })
    }));
    assert.equal(bilan.gruende["nicht-vollstaendig"], 1);
  });
});

test("Nicht lesbare Profile brechen ehrlich ab statt falsches Gruen zu liefern", async () => {
  const bilan = await nachzug.nachziehen({
    jetztMs: LAUF_MS, now,
    ladeProfile: async () => { throw new Error("db-weg"); }
  });
  assert.equal(bilan.ok, false);
  assert.equal(bilan.grund, "profile-nicht-lesbar");
});
