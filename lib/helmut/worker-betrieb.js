"use strict";

// Helmut — WORKERBETRIEB: Start, Grenzen, Zustand (OP-30, finaler Abnahmesprint, Phase 6).
// =============================================================================================
// WAS DAS IST: der kleinste vollständige Workerbetrieb, den es braucht, damit die
// Warteschlange überhaupt abgearbeitet werden kann — begrenzte Parallelität, sauberes
// Herunterfahren, Health- und Readiness-Auskunft.
//
// WAS DAS AUSDRÜCKLICH NICHT IST: kein neuer Dienst, keine externe Infrastruktur, keine
// Konfiguration eines Hosters. Der Betrieb ist portabel: derselbe Code läuft als
// langlaufender Prozess (lokal, Container) UND als begrenzter Durchlauf innerhalb eines
// Zeitfensters (Serverless-Cron). Welche der beiden Formen der Betreiber wählt, ist eine
// Betreiberentscheidung — siehe `docs/betrieb/workerbetrieb.md`.
//
// ZWEI HARTE RIEGEL, beide fail closed:
//   1. Ohne `HELMUT_SCALABLE_PIPELINE` startet hier NICHTS.
//   2. Bei `HELMUT_SOURCE_MODE=off` findet KEIN externer Abruf statt — der Worker läuft
//      dann bewusst nur mit den Aufgabentypen, die ohne Netz auskommen, und sagt das.

const scalable = require("./scalable-pipeline");
const { betriebstag } = require("./quellen-tagesbetrieb");

// Aufgabentypen, die einen EXTERNEN Abruf auslösen. Bei abgeschaltetem Quellenmodus
// werden genau diese nicht angefasst — nicht „übersprungen", sondern gar nicht erst geholt.
const TYPEN_MIT_ABRUF = Object.freeze(["source_fetch"]);
// `tenant_narrative` (fuenfter Auftragstyp, E1 2026-08-09) loest keinen QUELLEN-Abruf aus —
// sein Modellaufruf laeuft durch die unveraenderten Gates der Bestandsfunktion
// (`lage.buildLageBriefing`) und ist bei ausgeschaltetem Narrativflag ein No-Op im Handler.
const ALLE_TYPEN = Object.freeze([
  "source_fetch", "document_understanding", "mandate_projection", "briefing_materialization",
  "tenant_narrative"
]);

function quellenmodusAus(env = process.env) {
  return String((env && env.HELMUT_SOURCE_MODE) || "").trim().toLowerCase() === "off";
}

// Umgebungsname -> Name der Aufrufer-Ueberschreibung. Eine Tabelle statt vier `if`s, damit
// die beiden Wege nicht auseinanderlaufen koennen.
const SCHLUESSEL = Object.freeze({
  HELMUT_WORKER_PARALLEL: "parallel",
  HELMUT_WORKER_BUDGET_MS: "budgetMs",
  HELMUT_WORKER_LEASE_MS: "leaseMs",
  HELMUT_WORKER_STAPEL: "stapel",
  HELMUT_WORKER_LEERLAUF_MS: "leerlaufWarteMs"
});

// Grenzen aus der Umgebung — und, seit der Verdrahtung (Befund O2), optional aus dem
// AUFRUFER. Der Cron kennt seine Restzeit im Slot; die Umgebung kennt sie nicht. Ein
// ausdruecklich uebergebener Wert hat deshalb Vorrang, wird aber in DIESELBEN harten
// Bereiche geklemmt wie ein Umgebungswert — ein Aufrufer kann keine unbegrenzte Lease,
// keine unbegrenzte Parallelitaet und keinen unbegrenzten Stapel erzwingen.
function grenzenAusEnv(env = process.env, ueberschreibungen = {}) {
  const zahl = (name, standard, min, max) => {
    const vorgabe = ueberschreibungen && ueberschreibungen[SCHLUESSEL[name]];
    const roh = vorgabe != null && vorgabe !== ""
      ? Number(vorgabe)
      : Number(String((env && env[name]) || "").trim());
    if (!Number.isFinite(roh) || roh <= 0) return standard;
    return Math.max(min, Math.min(max, Math.floor(roh)));
  };
  // Wie `zahl`, aber 0 ist ein gueltiger Wert (= Funktion aus) statt "nimm den Standard".
  const zahlAbNull = (name, standard, min, max) => {
    const vorgabe = ueberschreibungen && ueberschreibungen[SCHLUESSEL[name]];
    const roh = vorgabe != null && vorgabe !== ""
      ? Number(vorgabe)
      : Number(String((env && env[name]) || "").trim());
    if (!Number.isFinite(roh) || roh < 0) return standard;
    return Math.max(min, Math.min(max, Math.floor(roh)));
  };
  return {
    // Parallelität ist bewusst klein und hart gedeckelt. Der Engpass ist nicht die
    // Warteschlange (gemessen 2026-08-08: ein Worker 1.064,6 Auftraege/s, acht Worker
    // 4.093,1 — scripts/jobqueue-lasttest.js), sondern die Google-Drosselung — mehr Worker
    // helfen dort nicht, sie schaden.
    parallel: zahl("HELMUT_WORKER_PARALLEL", 2, 1, 8),
    // 290000 statt 240000 (03.12.2026): Der Warteschlangen-Verstehensauftrag beschafft
    // zuerst den Artikeltext (Restzeitreserve 85 s) und ruft danach das Modell auf
    // (Vor-Modellstart-Reserve 55 s) = 140 s. Zusammen mit dem Quellenabruf (bis 90 s)
    // und den Mandatspflichten (bis 45 s) ueberstiegen diese die bisherigen 240 s, sodass
    // die Artikeltextbeschaffung im Restbudget ausblieb (restzeit-vor-abruf).
    // 290 s liegen innerhalb des 300-s-Quellenfensters (10 s Abschlussreserve).
    budgetMs: zahl("HELMUT_WORKER_BUDGET_MS", 290000, 5000, 900000),
    // 300000 statt 120000 (03.12.2026): Die halbe Lease ist die harte Obergrenze
    // des Auftrags (150 s = 85 s Textbeschaffung + 55 s Modellreserve + Puffer).
    // Mit 120 s Lease blieben nur 60 s Auftragsbudget; das Beschaffungs-Gate
    // (85 s) war damit im Cron-Pfad nie zu oeffnen, waehrend der Queue-Verbraucher
    // bereits 300 s nutzt. 300 s entsprechen der dokumentierten 5-Minuten-Lease;
    // die Doppelverarbeitung bleibt durch die Halb-Lease-Regel ausgeschlossen.
    leaseMs: zahl("HELMUT_WORKER_LEASE_MS", 300000, 10000, 900000),
    stapel: zahl("HELMUT_WORKER_STAPEL", 10, 1, 200),
    // Leerlaufwarten: Default 0 = aus (unveraendertes Verhalten). Nach oben hart auf 30 s
    // geklemmt — ein Aufrufer kann daraus keinen Dauerlauf machen.
    leerlaufWarteMs: zahlAbNull("HELMUT_WORKER_LEERLAUF_MS", 0, 0, 30000)
  };
}

// ── Zustandsauskunft ────────────────────────────────────────────────────────────────────
// `health` = läuft der Prozess? `readiness` = darf und kann er arbeiten?
// Die Trennung ist wichtig: ein Worker, der läuft, aber wegen fehlender Migration nichts
// tun kann, ist gesund und NICHT bereit. Wer beides vermischt, sieht den Unterschied nie.
function health({ gestartetMs = null, now = () => Date.now() } = {}) {
  return {
    zustand: "laeuft",
    laufzeitS: gestartetMs ? Math.round((now() - gestartetMs) / 1000) : 0,
    zeitpunkt: new Date(now()).toISOString()
  };
}

async function readiness({ env = process.env, deps = {}, queueStatus } = {}) {
  const flagAn = scalable.skalierbarerPfadAktiv(env);
  const grenzen = grenzenAusEnv(env);
  const abrufErlaubt = !quellenmodusAus(env);

  const gruende = [];
  if (!flagAn) gruende.push("flag-aus");
  const klassenBereit = Boolean(deps.klassen) || scalable.klassenGrenzenAktiv(env);
  if (flagAn && !klassenBereit) gruende.push("verteilte-klassengrenzen-erforderlich");
  if (!abrufErlaubt) gruende.push("quellenmodus-aus");

  let tageskern = { verfuegbar: false, grund: "nicht-geprueft" };
  if (flagAn && klassenBereit) {
    try { tageskern = await (deps.tageskernBereit || require("./storage").jobQueueTageskernBereit)(); }
    catch { tageskern = { verfuegbar: false, grund: "tageskern-vorflug-nicht-verfuegbar" }; }
    if (tageskern?.verfuegbar !== true) gruende.push(tageskern?.grund || "tageskern-nicht-bestaetigt");
  }
  let warteschlange = { verfuegbar: false, grund: "nicht-geprueft" };
  if (flagAn && klassenBereit && tageskern?.verfuegbar === true) {
    try {
      const status = queueStatus ?? await scalable.betriebsstatus({ env, deps });
      warteschlange = status && status.verfuegbar
        ? { verfuegbar: true, zustand: status.zustand, kennzahlen: status.kennzahlen }
        : { verfuegbar: false, grund: (status && status.grund) || "unbekannt" };
      if (!warteschlange.verfuegbar) gruende.push(`warteschlange:${warteschlange.grund}`);
    } catch (error) {
      warteschlange = { verfuegbar: false, grund: String((error && error.message) || "fehler").slice(0, 120) };
      gruende.push(`warteschlange:${warteschlange.grund}`);
    }
  }

  return {
    bereit: flagAn && klassenBereit && tageskern?.verfuegbar === true && warteschlange.verfuegbar === true,
    // EHRLICH: warum NICHT bereit — nie ein blosses false.
    gruende,
    flag: flagAn,
    abrufErlaubt,
    grenzen,
    warteschlange,
    tageskern,
    // Welche Aufgabentypen wuerde dieser Worker anfassen?
    typen: abrufErlaubt ? ALLE_TYPEN : ALLE_TYPEN.filter((t) => !TYPEN_MIT_ABRUF.includes(t))
  };
}

// ── Der Betrieb ─────────────────────────────────────────────────────────────────────────
// EIN Durchlauf mit begrenzter Parallelität. Das ist die portable Einheit: lokal ruft eine
// Schleife sie wiederholt auf, im Serverless-Cron ruft der Cron sie einmal je Fenster auf.
// Ein Phasenausgang ist nur bestaetigt, wenn die Reservation vollstaendig in
// Abschluesse aufgeht. `gewolltGeschlossen` (Relevanzfenster, Warteschlangen-
// Obergrenze, entfallener Quellenbedarf) ist ein vollwertiger Abschluss — aber
// kein Fehler. Fehlt das Feld (aeltere Phase), zaehlt es als 0.
function phasenAusgangBestaetigt(phase) {
  const gewollt = phase?.gewolltGeschlossen ?? 0;
  const abseits = phase?.abseitsGeschlossen ?? 0;
  const nurTitel = phase?.nurTitelGeschlossen ?? 0;
  return Boolean(phase && phase.verfuegbar === true
    && ["leaseVerloren", "nichtUebernommen", "zurueckstellungNichtVerfuegbar",
      "stapelrestNichtZurueckgegeben"].every(k => phase[k] === 0)
    && ["reserviert", "erledigt", "wiederholt", "endgueltigFehlgeschlagen", "zurueckgestellt", "stapelrestZurueckgegeben"]
      .every(k => Number.isSafeInteger(phase[k]) && phase[k] >= 0)
    && Number.isSafeInteger(gewollt) && gewollt >= 0
    && Number.isSafeInteger(abseits) && abseits >= 0
    && Number.isSafeInteger(nurTitel) && nurTitel >= 0
    && phase.reserviert === phase.erledigt + phase.wiederholt + phase.endgueltigFehlgeschlagen
      + gewollt + abseits + nurTitel + phase.zurueckgestellt + phase.stapelrestZurueckgegeben);
}

async function durchlauf({
  env = process.env, deps = {}, kennung = null,
  // VERDRAHTUNG (Befund O2): der Cron kennt seine Restzeit, die Umgebung nicht. Diese vier
  // Werte durchlaufen dieselbe Klemmung wie die Umgebungswerte.
  grenzen = null,
  // OP-30/O1: der Tagesplan des Schedulers, damit die Budgetschicht echte Bereichsdeckel
  // bekommt statt `scopeMax: null`.
  tagesplan = null,
  // FUENFTER AUFTRAGSTYP (E1): ein Aufrufer darf die Typmenge EINSCHRAENKEN — der Cron
  // `lage-briefing` arbeitet in seinem Slot ausschliesslich `tenant_narrative` ab. Die
  // Vorgabe kann die Menge nur VERKLEINERN, nie erweitern: unbekannte Typen und (bei
  // abgeschaltetem Quellenmodus) Abruftypen bleiben ausgeschlossen.
  typen: typenVorgabe = null,
  arbeitsfenster = null
} = {}) {
  if (!scalable.skalierbarerPfadAktiv(env)) {
    return { gestartet: false, grund: "flag-aus", worker: 0, erledigt: 0 };
  }
  const fenster = require("./quellen-arbeitsfenster");
  const nurNarrative = Array.isArray(typenVorgabe) && typenVorgabe.length > 0
    && typenVorgabe.every((typ) => typ === "tenant_narrative");
  if (fenster.aktiv(env) && !nurNarrative
      && !fenster.freigabeGueltig(arbeitsfenster, typeof deps.now === "function" ? deps.now() : Date.now())) {
    return { gestartet: false, grund: "arbeitsfenster-nicht-reserviert", worker: 0, erledigt: 0 };
  }
  const g = grenzenAusEnv(env, grenzen || {});
  if (fenster.aktiv(env) && !nurNarrative) {
    g.parallel = 1;
    g.stapel = 1;
    g.budgetMs = Math.min(g.budgetMs, arbeitsfenster.endeMs
      - (typeof deps.now === "function" ? deps.now() : Date.now()) - 10000);
    if (g.budgetMs < 5000) return { gestartet: false, grund: "arbeitsfenster-zeit-erschoepft", worker: 0, erledigt: 0 };
  }
  const basisTypen = quellenmodusAus(env) ? ALLE_TYPEN.filter((t) => !TYPEN_MIT_ABRUF.includes(t)) : null;
  let typen = basisTypen;
  if (Array.isArray(typenVorgabe) && typenVorgabe.length) {
    const erlaubt = new Set(basisTypen || ALLE_TYPEN);
    typen = typenVorgabe.map(String).filter((t) => erlaubt.has(t));
    if (!typen.length) {
      // EHRLICH: eine Vorgabe, die nur auf Unerlaubtes zeigt, startet nichts — und sagt warum.
      return { gestartet: false, grund: "keine-erlaubten-typen", worker: 0, erledigt: 0 };
    }
  }

  // ── BLOB-LESESPIEGEL, HOECHSTENS EINMAL JE SLOT (OP-30 Option B, Reparatursprint
  // 2026-08-19) ────────────────────────────────────────────────────────────────────────────
  // `handleSourceFetch` persistiert kanonisch relational und sammelt seine Rohitems nur noch
  // HIER. Nach dem Ende ALLER Worker zieht EIN einziger `saveRawItems`-Aufruf den zentralen
  // Blob (`main`) nach — er versorgt weiterhin Lage-Check (`getRawItemsSince`) und
  // Admin-Zaehler. Belegter Anlass: der Blob-Write JE AUFTRAG (Row-Lock-Konvoi auf 1,29 MB
  // unter Parallelitaet 4) hat den Aktivierungslauf 18.08. auf 0 Abschluesse gedrueckt
  // (Runbook op30-aktivierung-5-mandate.md §27). Ein Spiegel-Fehler bricht den Slot NICHT
  // (die kanonische Ablage traegt bereits alles), wird aber ehrlich ausgewiesen.
  const SPIEGEL_MAX = 5000; // Speicherleitplanke; Ueberlauf wird gezaehlt, nie still verworfen.
  const spiegel = { items: [], verworfen: 0 };
  const loeschschutz = require("./mandatsloeschung");
  const mandatsSpiegel = new Map();
  // Nur ein reservierter Lauf teilt bereits bestätigte öffentliche Weiterleitungen.
  const googleOriginale = fenster.aktiv(env) && !nurNarrative ? new Map() : undefined;
  const blobSpiegel = {
    sammle(liste, mandat = null) {
      for (const item of Array.isArray(liste) ? liste : []) {
        if (spiegel.items.length >= SPIEGEL_MAX) { spiegel.verworfen += 1; continue; }
        spiegel.items.push(item);
        if (mandat) mandatsSpiegel.set(item, mandat);
      }
    }
  };
  const quellplaene = new Map();
  const ganztags = arbeitsfenster?.ganztags === true;
  const laufDeps = { ...deps, blobSpiegel, googleOriginale, ganztags,
    leseHeutigenQuellenplan: deps.leseHeutigenQuellenplan || (tag => {
      if (!quellplaene.has(tag)) {
        const journal = require("./quellen-planungsrest").erzeugePlanungsrest({
          request: require("./storage").supabaseRequest, storeId: env.HELMUT_SUPABASE_STORE_ID || "main"
        });
        quellplaene.set(tag, journal.lesen(tag));
      }
      return quellplaene.get(tag);
    }) };

  const jetzt = typeof deps.now === "function" ? deps.now : Date.now;
  const startMs = jetzt();
  const endeMs = startMs + g.budgetMs;
  // Der Tagesplan trägt als Beobachtungstag das UTC-Fensterdatum seines
  // Erstellungszeitpunkts (bei Berliner Mitternacht der Vortags-UTC-Tag).
  // Ohne Tagesplan bleiben der Starttag und das Berliner Tagesfenster zulässig.
  const tagesplanTag = typeof tagesplan?.tag === "string" && /^\d{4}-\d{2}-\d{2}$/.test(tagesplan.tag)
    ? tagesplan.tag : null;
  const startTag = new Date(startMs).toISOString().slice(0, 10);
  const beobachtungsTage = new Set(tagesplanTag ? [tagesplanTag] : [startTag]);
  const istBeobachtungstag = tag => typeof tag === "string" && beobachtungsTage.has(tag);
  const tagVon = ms => betriebstag(ms, ganztags)?.tag;
  const betriebHeute = tagVon(startMs);
  const morgenplanTag = ganztags && (tagesplanTag ?? startTag) !== betriebHeute ? betriebHeute : null;
  const mandatsTypen = ["mandate_projection", "briefing_materialization"]
    .filter(typ => (typen || ALLE_TYPEN).includes(typ));
  // KI-freie Tagesausgaben duerfen hinter Abrufprioritaet100 nicht verhungern.
  // Nur dieselbe reservierte Einzelworker-Freigabe; mindestens80% bleiben fuer
  // Quellen-/Verstehensarbeit, ohne einen neuen Zeitbudgetstart.
  const mandatsBudgetMs = fenster.aktiv(env) && !nurNarrative && mandatsTypen.length
    ? Math.min(45000, Math.floor(g.budgetMs / 5)) : 0;
  const bilanzen = [];
  let fortsetzbar = true, fortsetzungsGrund = null;
  if (mandatsBudgetMs >= 5000) {
    bilanzen.push(await scalable.arbeite({
      env, deps: laufDeps, tagesplan,
      owner: `${kennung || "worker"}-0`, budgetMs: mandatsBudgetMs,
      leaseMs: g.leaseMs, stapel: g.stapel, leerlaufWarteMs: g.leerlaufWarteMs,
      types: mandatsTypen
    }));
    fortsetzbar = phasenAusgangBestaetigt(bilanzen.at(-1));
    if (!fortsetzbar) fortsetzungsGrund = "mandatsphase-ausgang-nicht-bestaetigt";
  }
  // VERSTEHEN VOR ABRUF (03.12.2026). Die Artikeltextbeschaffung eines
  // Verstehensauftrags oeffnet ihr Netz-Gate nur mit 140 s Restzeit: 6 Storage-Fristen
  // (60 s) + Netzfrist (20 s) + Puffer (5 s) = 85 s Beschaffung, plus
  // Vor-Modellstart-Reserve 55 s (verstehen-restzeit.js, dort belegt). Der
  // Hetzner-Cron uebergibt sein Budget als `verbleibend() - 10 s` (worker.js:
  // deadlineMs 270 s) und ueberschreibt damit den Env-Default. Nach Mandatsphase
  // (bis 45 s) und der alten Abrufregel (bis 90 s) blieben davon nur ~125 s, das
  // Gate blieb dauerhaft zu (belegt 03.12.2026: 48 zurueckgestellte Auftraege um
  // 19:16 UTC ohne einen einzigen neuen Beleg oder Lueckeneintrag). Der Abruf
  // deckelt sich deshalb zusaetzlich so, dass dem Verstehen 155 s bleiben (140 s
  // Gate + 15 s Puffer). Nur Budgets ab 200 s lassen ein vollstaendiges
  // Verstehensfenster ueberhaupt zu; kleinere behalten die bisherige Aufteilung.
  // Zwei vorhandene Slots ziehen nach den fälligen Morgenpflichten jeweils
  // eine Altaufgabe vor die übrige Tagesarbeit.
  const VERSTEHEN_GATE_MS = 140000;
  const VERSTEHEN_MINDESTREST_MS = VERSTEHEN_GATE_MS + 15000;
  const verstehenReserveMs = g.budgetMs >= 200000 ? VERSTEHEN_MINDESTREST_MS : 0;
  const abrufBudgetMs = fenster.aktiv(env) && !nurNarrative
    && (typen || ALLE_TYPEN).includes("source_fetch")
    ? Math.min(90000, Math.floor(g.budgetMs / 3),
      Math.max(0, endeMs - jetzt() - verstehenReserveMs)) : 0;
  if (fortsetzbar && abrufBudgetMs >= 5000) {
    const claim = deps.claim || (args => require("./storage").jobQueueClaim(args));
    const claimFaelligkeit = deps.claimQuellenfaelligkeit
      || (!deps.claim && require("./storage").jobQueueClaimQuellenfaelligkeit);
    const zurueckstellen = deps.zurueckstellen || ((args, auftrag) => require("./storage").jobQueueDefer(args, auftrag));
    const handler = deps.handler || scalable.HANDLER;
    let phaseBeendet = false, abrufId = null, optionalerHtmlAuftrag = null, unbekannteClaims = 0, aktiveAbrufe = 0;
    let fairerClaim = Boolean(claimFaelligkeit);
    const morgenpflichtfenster = arbeitsfenster.pflicht === true;
    let altVorrang = !morgenpflichtfenster && fenster.altarbeitSlot(arbeitsfenster.slot, arbeitsfenster.ganztags);
    const abrufDeps = { ...laufDeps,
      claim: async args => {
        if (aktiveAbrufe > 0)
          return { verfuegbar: false, grund: "abrufphase-ausgang-offen", auftraege: [] };
        if (phaseBeendet) return { verfuegbar: true, auftraege: [] };
        let r;
        if (fairerClaim) {
          r = await claimFaelligkeit({ ...args, altVorrang });
          if (r?.verfuegbar === false && r.grund === "migration-fehlt"
            && Array.isArray(r.auftraege) && r.auftraege.length === 0 && !morgenpflichtfenster) fairerClaim = false;
        }
        if (!fairerClaim && morgenpflichtfenster) return { verfuegbar: false, auftraege: [] };
        if (!fairerClaim) r = await claim(args);
        if (r?.verfuegbar !== true || !Array.isArray(r.auftraege) || r.auftraege.length > 1) {
          if (Array.isArray(r?.auftraege)) unbekannteClaims += r.auftraege.length;
          return { verfuegbar: false, grund: "abrufphase-claim-nicht-bestaetigt", auftraege: [] };
        }
        if (!r.auftraege.length) return r;
        const a = r.auftraege[0], window = a?.last_seen_window ?? a?.freshness_window;
        const ms = typeof window === "string" && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3])Z$/.test(window)
          ? Date.parse(window.slice(0, -1) + ":00:00Z") : NaN;
        // Nur die originale Claimzeile traegt last_seen_window. Kein Rueckfall
        // auf Payload, Publikationsdatum oder eine unbewiesene Zaehlerprobe.
        if (a?.job_type !== "source_fetch" || typeof a.id !== "string" || !a.id
          || !Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 13) + "Z" !== window) {
          unbekannteClaims++;
          return { verfuegbar: false, grund: "abrufphase-fenster-nicht-bestaetigt", auftraege: [] };
        }
        const jetztMs = jetzt();
        const heute = tagVon(jetztMs);
        if (fairerClaim) {
          const urspruenglich = Date.parse(a.first_due_at);
          if (!Number.isFinite(urspruenglich) || urspruenglich > jetzt() || ms > jetzt()) {
            unbekannteClaims++;
            return { verfuegbar: false, grund: "abrufphase-faelligkeit-nicht-bestaetigt", auftraege: [] };
          }
          if (tagVon(urspruenglich) < heute) altVorrang = false;
        }
        const heuteFaellig = tagVon(Date.parse(a.first_due_at)) === heute;
        const pflicht = heuteFaellig && a.priority >= 35 && a.priority <= 50;
        // Der Faelligkeits-Claim zieht amtliche Morgenpflichten bei JEDEM Claim zuerst.
        // Danach darf das verbleibende Abrufbudget bereits faellige aktuelle Feeds
        // verarbeiten. Originalreserve, Anbietergrenzen und Analysephase bleiben getrennt.
        const aktuellerFeed = heuteFaellig && a.payload?.quelle?.crawlMethod === "rss"
          && ["geteilt", "person-aktuell"].includes(a.payload.art);
        abrufId = ms <= jetzt() && (fairerClaim || istBeobachtungstag(window.slice(0, 10)))
          && (!morgenpflichtfenster || pflicht || aktuellerFeed) ? a.id : null;
        if (!abrufId) {
          phaseBeendet = true;
          const quelle = a.payload?.quelle;
          if (fairerClaim && morgenpflichtfenster && heuteFaellig && a.payload?.art === "geteilt"
            && quelle?.crawlMethod === "html" && typeof quelle.id === "string" && quelle.id) optionalerHtmlAuftrag = a.id;
        }
        return r;
      },
      zurueckstellen: async (args, auftrag) => {
        let r;
        try { r = await zurueckstellen(args, auftrag); } catch { /* Keine bestaetigte Rueckgabe. */ }
        if (r?.verfuegbar !== true || r.uebernommen !== true)
          return { verfuegbar: false, grund: "abrufphase-rueckgabe-nicht-bestaetigt" };
        // Ein nur für den Tagesbetrieb zugelassener HTML-Auftrag darf
        // fällige RSS-Arbeit nicht verdecken. Erst seine bestätigte spätere
        // Fälligkeit öffnet den nächsten Claim im vorhandenen Abrufbudget.
        if (args.id === optionalerHtmlAuftrag && args.grund === "abrufanteil-morgenpflicht"
          && Date.parse(r.neueFaelligkeit) > jetzt()) {
          optionalerHtmlAuftrag = null;
          phaseBeendet = false;
        }
        return r;
      },
      handler: { ...handler, source_fetch: async (auftrag, d, kontext) => {
        if (abrufId !== auftrag.id)
          return { zurueckgestellt: true, grund: morgenpflichtfenster ? "abrufanteil-morgenpflicht" : "abrufanteil-nur-heutige-arbeit" };
        aktiveAbrufe++;
        try { return await handler.source_fetch(auftrag, d, kontext); }
        finally { aktiveAbrufe--; }
      } }
    };
    const abruf = await scalable.arbeite({ env, deps: abrufDeps, tagesplan,
      owner: `${kennung || "worker"}-0`, budgetMs: abrufBudgetMs,
      leaseMs: g.leaseMs, stapel: 1, warteAufGoogleNews: true, types: ["source_fetch"] });
    if (unbekannteClaims && abruf) {
      // Auch eine mangelhafte Claimantwort hat bereits eine Lease erzeugt.
      // Diese bleibt unbestaetigt; kein Handler und kein blindes Weitermachen.
      abruf.reserviert += unbekannteClaims; abruf.nichtUebernommen += unbekannteClaims;
    }
    if (aktiveAbrufe > 0 && abruf) {
      // Promise.race beendet den echten Handler nicht. Auch eine ausgeglichene
      // Retrybilanz erlaubt dann keine weitere Arbeit im selben Einzelworker.
      abruf.verfuegbar = false; abruf.grund = "abrufphase-ausgang-offen";
    }
    bilanzen.push(abruf);
    fortsetzbar = phasenAusgangBestaetigt(abruf);
    if (!fortsetzbar) fortsetzungsGrund = "abrufphase-ausgang-nicht-bestaetigt";
  }
  const hatVorphase = bilanzen.length > 0;
  const restMs = hatVorphase ? Math.max(0, endeMs - jetzt()) : g.budgetMs;
  const laeufe = [];
  const restTypen = arbeitsfenster?.pflicht ? (typen || ALLE_TYPEN).filter(typ => typ !== "source_fetch") : typen;
  let pflichtanalyseEnde = false;
  const planClaim = deps.claimPlanfenster || (!deps.claim && tagesplanTag
    ? require("./storage").jobQueueClaimPlanfenster : null);
  const restDeps = arbeitsfenster?.nurPflichtanalyse ? { ...laufDeps, pflichtanalyse: true,
    claim: args => {
      // Das Ende der Analysephase beendet keine im Restfenster erlaubten Abrufe.
      const types = pflichtanalyseEnde || (morgenplanTag && !tagesplanTag)
        ? (args.types || ALLE_TYPEN).filter(typ => typ !== "document_understanding") : args.types;
      if (Array.isArray(types) && types.length === 0) return { verfuegbar: true, auftraege: [] };
      if (!planClaim || !tagesplanTag)
        return (deps.claim || require("./storage").jobQueueClaim)({ ...args, types });
      const alleTypen = types == null;
      const typen = alleTypen ? ALLE_TYPEN : types;
      if (typen.includes("document_understanding")) {
        // Ein bestätigter Auftrag geht sofort an den Handler. Die Claim-Frist
        // lässt die reguläre Modellstart- und Abschlussreserve frei.
        return planClaim({ ...args, limit: 1, types: ["document_understanding"], fensterTag: tagesplanTag,
          morgenplanTag, deadlineMs: args.analyseClaimDeadlineMs, now: jetzt })
          .then(docClaim => {
            if (!docClaim || docClaim.verfuegbar === false || docClaim.auftraege?.length) return docClaim;
            const rest = typen.filter(typ => typ !== "document_understanding");
            return rest.length ? (deps.claim || require("./storage").jobQueueClaim)({ ...args, types: rest })
              : { verfuegbar: true, auftraege: [] };
          });
      }
      const rest = typen.filter(typ => typ !== "document_understanding");
      return rest.length === 0 ? { verfuegbar: true, auftraege: [] }
        : (deps.claim || require("./storage").jobQueueClaim)({ ...args, types: rest });
    },
    handler: { ...(deps.handler || scalable.HANDLER), document_understanding: (auftrag, d, ctx) => {
      const fenster = auftrag.lastSeenWindow ?? auftrag.freshnessWindow;
      const planBestaetigt = !morgenplanTag || auftrag.payload?.morgenplanTag === morgenplanTag;
      const heuteBeobachtet = planBestaetigt && typeof fenster === "string" && istBeobachtungstag(fenster.slice(0, 10))
        && /^T(?:[01]\d|2[0-3])Z$/.test(fenster.slice(10));
      const prioritaetTag = auftrag.quellenPrioritaetTag ?? auftrag.freshnessWindow?.slice(0, 10);
      const morgenPrioritaet = (auftrag.priority >= 35 && auftrag.priority <= 50)
        || auftrag.priority === scalable.MORGENBERICHT_PRIORITAET;
      if (!morgenPrioritaet || !heuteBeobachtet || prioritaetTag !== fenster.slice(0, 10)) {
        // Nur eine heute beobachtete, nicht-morgenpriorisierte Analyse beendet die
        // Pflichtanalysephase. Alte Reste (heuteBeobachtet=false) duerfen sie nicht
        // beenden, sonst verdrängen sie die eigentlichen Morgenjobs.
        // Auch eine wartende Plenarrede beendet sie nicht: Später eintreffende Pflichtanalysen sollen noch laufen.
        if (heuteBeobachtet && auftrag.priority > scalable.MORGENBERICHT_PRIORITAET
          && auftrag.priority !== require("./reden-plaetze").PRIORITAET) pflichtanalyseEnde = true;
        return { zurueckgestellt: true, grund: "analyse-wartet-auf-tagesbetrieb" };
      }
      return (deps.handler || scalable.HANDLER).document_understanding(auftrag, d, ctx);
    } }
  } : laufDeps;
  for (let i = 0; i < g.parallel && restMs >= 5000 && (!restTypen || restTypen.length)
      && fortsetzbar; i += 1) {
    laeufe.push(scalable.arbeite({
      env, deps: restDeps, tagesplan,
      owner: `${kennung || "worker"}-${i}`,
      budgetMs: restMs, leaseMs: g.leaseMs, stapel: g.stapel,
      leerlaufWarteMs: g.leerlaufWarteMs,
      types: restTypen
    }));
  }
  bilanzen.push(...await Promise.all(laeufe));
  if (hatVorphase) {
    // Weiterhin EIN Worker: some(verfuegbar) im bestehenden Cron darf einen
    // Fehler der zweiten Phase nicht durch den ersten Erfolg verdecken.
    const phasen = bilanzen.splice(0), alleBestaetigt = phasen.every(phasenAusgangBestaetigt);
    const gesamt = { ...phasen[0], phasen,
      verfuegbar: fortsetzbar && alleBestaetigt,
      grund: phasen.find(b => b?.grund)?.grund || fortsetzungsGrund
        || (!alleBestaetigt ? "workerphase-ausgang-nicht-bestaetigt" : null),
      nachTyp: {}, zurueckstellGruende: {} };
    for (const k of ["reserviert", "erledigt", "wiederholt", "endgueltigFehlgeschlagen", "gewolltGeschlossen", "abseitsGeschlossen", "nurTitelGeschlossen", "leaseVerloren",
      "nichtUebernommen", "zurueckgestellt", "kurzZurueckgestellt", "zurueckstellungNichtVerfuegbar",
      "stapelrestZurueckgegeben", "stapelrestNichtZurueckgegeben", "claimAusgangUnbestaetigt", "leerlaufWarten", "dauerMs", "verarbeitet"])
      gesamt[k] = phasen.reduce((n, b) => n + (Number(b?.[k]) || 0), 0);
    for (const b of phasen) {
      for (const [typ, zahlen] of Object.entries(b?.nachTyp || {})) {
        const ziel = gesamt.nachTyp[typ] ||= { erledigt: 0, fehler: 0, gewolltGeschlossen: 0, abseitsGeschlossen: 0, nurTitelGeschlossen: 0 };
        ziel.erledigt += Number(zahlen.erledigt) || 0; ziel.fehler += Number(zahlen.fehler) || 0;
        ziel.gewolltGeschlossen += Number(zahlen.gewolltGeschlossen) || 0;
        ziel.abseitsGeschlossen += Number(zahlen.abseitsGeschlossen) || 0;
        ziel.nurTitelGeschlossen += Number(zahlen.nurTitelGeschlossen) || 0;
      }
      for (const [grund, n] of Object.entries(b?.zurueckstellGruende || {}))
        gesamt.zurueckstellGruende[grund] = (gesamt.zurueckstellGruende[grund] || 0) + (Number(n) || 0);
    }
    bilanzen.push(gesamt);
  }

  if (spiegel.verworfen > 0) {
    // Die kanonische relationale Ablage traegt weiterhin ALLE Items; unvollstaendig ist nur
    // der abgeleitete Blob-Lesespiegel. Der Zaehler darf trotzdem nicht im Sammler enden:
    // server.js uebernimmt ihn in die relationale Slot-Quittung und der Motor meldet ihn.
    console.warn(`[worker-betrieb] Blob-Lesespiegel an Speichergrenze: ${spiegel.verworfen}`
      + ` von ${spiegel.items.length + spiegel.verworfen} Items nicht gespiegelt`
      + " (kanonische relationale Ablage vollstaendig).");
  }

  // Der EINE Spiegel-Write des Slots. `saveRawItems` dedupliziert selbst gegen den
  // Blob-Bestand und uebernimmt bessere Links — exakt die Semantik, die vorher je Auftrag
  // lief, jetzt einmal fuer alle. Leerer Sammler = 0 Blob-Zugriffe in diesem Slot.
  let spiegelBilanz = {
    gesehen: 0, gesammelt: 0, geschrieben: null, neuImBlob: null,
    verworfen: 0, vollstaendig: true, fehler: null
  };
  if (spiegel.items.length) {
    const speichereBlob = typeof deps.saveRawItems === "function"
      ? deps.saveRawItems
      : (items) => require("./storage").saveRawItems(items);
    try {
      let items = spiegel.items;
      let ausgelassen = 0;
      if (mandatsSpiegel.size && loeschschutz.aktiv(env)) {
        const rpc = deps.mandatsloeschungRpc || require("./storage").mandatsloeschungRpc;
        const mandate = [...new Set(mandatsSpiegel.values())];
        const gesperrt = await loeschschutz.gesperrte(mandate, rpc).catch(() => new Set(mandate));
        items = items.filter(item => !gesperrt.has(mandatsSpiegel.get(item)));
        ausgelassen = spiegel.items.length - items.length;
      }
      const neu = items.length ? await speichereBlob(items) : [];
      spiegelBilanz = {
        gesehen: spiegel.items.length + spiegel.verworfen,
        gesammelt: items.length, geschrieben: items.length ? true : null,
        neuImBlob: Array.isArray(neu) ? neu.length : null,
        verworfen: spiegel.verworfen + ausgelassen, vollstaendig: spiegel.verworfen + ausgelassen === 0, fehler: null
      };
    } catch (error) {
      console.error(`[worker-betrieb] Blob-Lesespiegel fehlgeschlagen (${spiegel.items.length} Items,`
        + " kanonische Ablage unberuehrt):", error && error.message);
      spiegelBilanz = {
        gesehen: spiegel.items.length + spiegel.verworfen,
        gesammelt: spiegel.items.length, geschrieben: false, neuImBlob: null,
        verworfen: spiegel.verworfen, vollstaendig: false,
        fehler: String((error && error.message) || "spiegel-fehler").slice(0, 120)
      };
    }
  }

  const summe = (feld) => bilanzen.reduce((s, b) => s + (Number(b && b[feld]) || 0), 0);
  return {
    gestartet: true,
    worker: g.parallel,
    grenzen: g,
    quellenmodusAus: quellenmodusAus(env),
    typen: typen || "alle",
    reserviert: summe("reserviert"),
    erledigt: summe("erledigt"),
    wiederholt: summe("wiederholt"),
    zurueckgestellt: summe("zurueckgestellt"),
    zurueckstellungNichtVerfuegbar: summe("zurueckstellungNichtVerfuegbar"),
    stapelrestZurueckgegeben: summe("stapelrestZurueckgegeben"),
    claimAusgangUnbestaetigt: summe("claimAusgangUnbestaetigt"),
    endgueltigFehlgeschlagen: summe("endgueltigFehlgeschlagen"),
    gewolltGeschlossen: summe("gewolltGeschlossen"),
    abseitsGeschlossen: summe("abseitsGeschlossen"),
    nurTitelGeschlossen: summe("nurTitelGeschlossen"),
    leaseVerloren: summe("leaseVerloren"),
    leerlaufWarten: summe("leerlaufWarten"),
    blobSpiegel: spiegelBilanz,
    bilanzen
  };
}

// Langlaufender Betrieb mit SAUBEREM Herunterfahren. `stopSignal()` wird zwischen zwei
// Durchläufen geprüft — ein laufender Durchlauf wird nie mittendrin abgebrochen, weil genau
// das Aufträge in der Schwebe liesse (die Lease müsste dann erst ablaufen).
async function betreibe({
  env = process.env, deps = {}, kennung = null,
  stopSignal = () => false, maxDurchlaeufe = Infinity,
  pauseMs = 0, now = () => Date.now(), grenzen = null, tagesplan = null
} = {}) {
  const start = now();
  const bilanz = { durchlaeufe: 0, erledigt: 0, zurueckgestellt: 0, gestoppt: false, grund: null };
  if (!scalable.skalierbarerPfadAktiv(env)) {
    return { ...bilanz, gestartet: false, grund: "flag-aus" };
  }
  while (bilanz.durchlaeufe < maxDurchlaeufe) {
    if (stopSignal()) { bilanz.gestoppt = true; bilanz.grund = "stopsignal"; break; }
    const d = await durchlauf({ env, deps, kennung, grenzen, tagesplan });
    bilanz.durchlaeufe += 1;
    bilanz.erledigt += d.erledigt || 0;
    bilanz.zurueckgestellt += d.zurueckgestellt || 0;
    // Nichts mehr zu tun -> sauberes Ende statt Leerlauf.
    if ((d.reserviert || 0) === 0) { bilanz.grund = "warteschlange-leer"; break; }
    if (pauseMs > 0 && !stopSignal()) await new Promise((r) => setTimeout(r, pauseMs));
  }
  return { ...bilanz, gestartet: true, laufzeitMs: now() - start };
}

module.exports = {
  ALLE_TYPEN, TYPEN_MIT_ABRUF, SCHLUESSEL,
  quellenmodusAus, grenzenAusEnv, phasenAusgangBestaetigt,
  health, readiness, durchlauf, betreibe
};
