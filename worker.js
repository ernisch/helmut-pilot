"use strict";

const { setTimeout: warten } = require("node:timers/promises");
const { quellenAusfuehrungAusgelagert } = require("./lib/helmut/quellen-ausfuehrung");
const arbeitsfenster = require("./lib/helmut/quellen-arbeitsfenster");
const tagesbetrieb = require("./lib/helmut/quellen-tagesbetrieb");
const workerBetrieb = require("./lib/helmut/worker-betrieb");
const abdeckung = require("./lib/helmut/quellenarchitektur/cron-abdeckung");
const paketNachzug = require("./lib/helmut/paket-nachzug");
const { protokollBilanz, protokollGrund } = require("./lib/helmut/redact");
const { runCronUeberWarteschlange, helmutRunId } = require("./lib/helmut/quellen-warteschlangenlauf");
const { baueResponsesUrl } = require("./lib/helmut/azure-endpunkt");
const { listFullProfiles, readAuthStore, supabaseRequest, mutateAuthStore } = require("./lib/helmut/storage");
const betriebskosten = require("./lib/helmut/betriebskosten-budget");
const betriebskostenAbgleich = require("./lib/helmut/betriebskosten-abgleich");
const nutzungsring = require("./lib/helmut/nutzungsring");
const { casAktiv } = require("./lib/helmut/verstehen-vertrag");
const { sourceTelemetryEnabled } = require("./lib/helmut/source-telemetry");
const relevanzAufraeumen = require("./lib/helmut/relevanz-aufraeumen");
const retentionLauf = require("./lib/helmut/retention-lauf");
const koAbschlussLauf = require("./lib/helmut/ko-abschluss-lauf");
const wartung = require("./lib/helmut/release-wartung");

const INTERVALL_MS = 15 * 60 * 1000;
const ABSCHLUSSFRIST_MS = 290000;
const PRODUKTIONS_SUPABASE_HOST = "ddckuvvpcytqbyfmbvie.supabase.co";

function pruefeEinmalZiel(env = process.env) {
  if (quellenAusfuehrungAusgelagert(env)) throw Error("einmaltest-erfordert-standby");
  if (env.HELMUT_WORKER_SUPABASE_HOST === PRODUKTIONS_SUPABASE_HOST) {
    throw Error("einmaltest-erfordert-testdatenbank");
  }
}

async function pruefeProduktionsstand(env = process.env, leseProfile = listFullProfiles) {
  if (env.HELMUT_WORKER_SUPABASE_HOST !== PRODUKTIONS_SUPABASE_HOST) return null;
  if (!casAktiv(env)) return "verstehen-cas-erforderlich";
  if (!sourceTelemetryEnabled(env)) return "quellentelemetrie-deaktiviert";
  if (!/^[a-f0-9]{40}$/.test(env.HELMUT_COMMIT_SHA || "")) return "worker-commit-unbekannt";
  try {
    betriebskosten.pruefeProfile(betriebskosten.vertrag(env), await leseProfile(), env);
  } catch (error) {
    return error.reason === "betriebskosten-aktive-profile-abweichend"
      ? "betriebskosten-profilbindung-abweichend" : "betriebskosten-profilbindung-nicht-bestaetigt";
  }
  return null;
}

function konfigurationsfehler(env = process.env) {
  if (env.VERCEL || env.VERCEL_ENV) return "vercel-laufzeit";
  let supabase;
  try { supabase = new URL(env.SUPABASE_URL); }
  catch { return "supabase-url-fehlt-oder-ungueltig"; }
  if (supabase.protocol !== "https:" || supabase.port || supabase.username || supabase.password
      || supabase.pathname !== "/" || supabase.search || supabase.hash
      || supabase.hostname !== env.HELMUT_WORKER_SUPABASE_HOST
      || !supabase.hostname.endsWith(".supabase.co")) return "supabase-ziel-nicht-bestaetigt";
  if (env.HELMUT_STORAGE_BACKEND !== "supabase" || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return "supabase-speicher-nicht-konfiguriert";
  }
  if (!arbeitsfenster.aktiv(env) || !arbeitsfenster.grenzen(env).gueltig
      || !["off", "shadow"].includes(env.HELMUT_JOB_DISPATCH_MODE || "off")) {
    return "quellenarbeitsfenster-nicht-konfiguriert";
  }
  const azureUrl = baueResponsesUrl(env.AZURE_OPENAI_ENDPOINT);
  if (!env.AZURE_OPENAI_KEY || !env.AZURE_OPENAI_DEPLOYMENT || !azureUrl) return "azure-nicht-konfiguriert";
  try {
    const vertrag = betriebskosten.vertrag(env);
    betriebskosten.zulassung(vertrag, env);
    if (vertrag.route.model !== env.AZURE_OPENAI_DEPLOYMENT
        || vertrag.route.responsesUrl !== azureUrl) {
      return "azure-route-weicht-vom-geldvertrag-ab";
    }
  } catch { return "geldvertrag-nicht-bestaetigt"; }
  return null;
}

function quellenlauf({ adminAuftrag = null, bindung = null, planbindung = null } = {}) {
  const wiederaufnahme = adminAuftrag || planbindung ? require("./lib/helmut/quellen-wiederaufnahme") : null;
  if (adminAuftrag && planbindung) throw Error("wiederaufnahme-auftrag");
  if (adminAuftrag) wiederaufnahme.pruefeBindung(adminAuftrag, bindung);
  if (planbindung) wiederaufnahme.pruefePlanbindung(planbindung);
  const betreiberauftrag = adminAuftrag || planbindung?.auftrag;
  return wartung.arbeiten("worker-quellen", () => arbeitsfenster.fuehreAus({ ganztags: true, adminAuftrag,
    vorAdminReservierung: adminAuftrag ? () => wiederaufnahme.pruefeLive(adminAuftrag, bindung) : null,
    // Die Plankorrektur nutzt denselben Slot und dieselben Grenzen wie die
    // Automatik. Die Lesefreigabe wird innerhalb der vorhandenen Lease geprüft.
    ...(planbindung ? { deps: { automatik: () => wiederaufnahme.pruefePlanLive(planbindung) } } : {}),
    arbeit: async ({ freigabe, startMs }) => {
    const runId = betreiberauftrag ? require("./lib/helmut/quellen-adminstart").laufId(betreiberauftrag) : helmutRunId("cron-crawl", startMs);
    const verarbeite = () => runCronUeberWarteschlange("crawl", {
      deadlineMs: 270000, runId, startedMs: startMs, arbeitsfenster: freigabe, planreparatur: Boolean(planbindung),
      buildV3Briefing: (...args) => require("./server").__buildV3Briefing(...args)
    });
    const reparierterLauf = planbindung ? await verarbeite() : null;
    if (planbindung && !wiederaufnahme.ausgangBestaetigt(reparierterLauf)) return reparierterLauf;
    const ergebnis = await abdeckung.runQuellenCronMitAbdeckung(
      planbindung ? () => reparierterLauf : verarbeite,
      // Nach der Queue-Arbeit nutzt die Abdeckung nur die verbleibende Slotzeit;
      // der gemeinsame Leser zieht seine Schreibreserve von dieser Restzeit ab.
      { runId, cronName: "crawl", deadlineAt: startMs + ABSCHLUSSFRIST_MS, maxReadMs: ABSCHLUSSFRIST_MS }
    );
    if (ergebnis.planung?.grund === require("./lib/helmut/quellen-planungsrest").KATALOG_503) return ergebnis;
    // Auch ein ruhiges Folgefenster kann einen unterbrochenen Nachzug abschliessen.
    // Der bestehende CAS-Pfad bindet die Fassung ohne Push und ohne Modellaufruf.
    try {
      const restMs = Math.max(0, startMs + 295000 - Date.now());
      if (freigabe.profilnachlauf) {
        ergebnis.paketNachzug = { uebersprungen: true, grund: "profilbedarf-nicht-bestaetigt" };
      } else if (restMs > 15000) {
        const zeiten = tagesbetrieb.zeiten(Date.now());
        ergebnis.paketNachzug = await paketNachzug.nachziehen({
          jetztMs: Date.now(), deadlineMs: Math.min(45000, restMs - 5000),
          quellenBis: zeiten ? zeiten.redaktionsschluss : null,
          buildBriefing: (...args) => require("./server").__buildV3Briefing(...args),
          buildLage: (...args) => require("./server").__buildLageBriefing(...args),
          kandidateneingang: mandat => require("./server").__paketKandidateneingang(mandat)
        });
      } else {
        ergebnis.paketNachzug = { uebersprungen: true,
          grund: "zeitbudget-zu-knapp" };
      }
    } catch (error) {
      ergebnis.paketNachzug = { ok: false, grund: String((error && error.message) || "fehler").slice(0, 120) };
    }
    // Restzeit des Fensters: fehlende Originaltexte für Karten nachlesen. Ein Fehler hier
    // ändert weder Quellenlauf noch Tagespaket.
    try {
      ergebnis.originaltexte = freigabe.profilnachlauf ? { uebersprungen: true, grund: "profilnachlauf" }
        : await require("./lib/helmut/originaltexte").nachlesen({ deadlineMs: startMs + 290000 });
    } catch (error) {
      ergebnis.originaltexte = { ok: false, grund: String((error && error.message) || "fehler").slice(0, 120) };
    }
    // Zuletzt, mit dem Rest der Fensterzeit: Beratungsstände aus DIP. Auch hier bleibt ein Fehler ohne Folgen.
    try {
      ergebnis.beratungsstaende = freigabe.profilnachlauf ? { uebersprungen: true, grund: "profilnachlauf" }
        : await require("./lib/helmut/dip-stand-nachlesen").nachlesen({ deadlineMs: startMs + 290000 });
    } catch (error) {
      ergebnis.beratungsstaende = { ok: false, grund: String((error && error.message) || "fehler").slice(0, 120) };
    }
    return ergebnis;
  } }).then(ergebnis => {
    if (ergebnis.lauftelemetrie?.start === true && ergebnis.lauftelemetrie.ende !== true) {
      wartung.wirkungUnklar("quellenlauf-abschluss");
    }
    return ergebnis;
  }));
}

async function fuehreQuellenfensterAus(lauf, log) {
  const ergebnis = await lauf();
  const grund = ergebnis.grund || ergebnis.reason || ergebnis.lauftelemetrie?.fehlerklasse;
  log(JSON.stringify({ dienst: "quellenworker", ereignis: "quellenfenster",
    gestartet: Boolean(ergebnis.arbeitsfenster), ok: ergebnis.ok === true,
    laufId: ergebnis.lauf?.laufId, status: ergebnis.lauftelemetrie?.status,
    quittungGespeichert: ergebnis.lauftelemetrie?.ende,
    grund: grund ? protokollGrund(grund) : undefined,
    erledigt: ergebnis.verarbeitung?.erledigt,
    paketNachzug: protokollBilanz(ergebnis.paketNachzug), originaltexte: protokollBilanz(ergebnis.originaltexte),
    beratungsstaende: protokollBilanz(ergebnis.beratungsstaende) }));
  return ergebnis;
}

// Aufraeumen abgelaufener Verstehensauftraege: nur im echten Betrieb (Supabase gesetzt).
// Lokale Pruefungen und Tests laufen ohne diese Variablen und bleiben unberuehrt.
let artikelRueckstandCursor = null, artikelRechteCursor = null;
async function raeumeAuf(log) {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  try {
    // Profilkennungen fuer die Google-News-Themenseiten (`<profil>-news...`). Sie stehen
    // nicht im statischen Katalog und waeren sonst 14 Tage "amtlich". Fehlt die Liste,
    // bleibt es bei der konservativen Regel — geschlossen wird dann nichts vorzeitig.
    let profilIds = [];
    try {
      const profile = await listFullProfiles();
      profilIds = (Array.isArray(profile) ? profile : [])
        .map(p => p && p.id).filter(id => typeof id === "string" && id);
    } catch { /* konservative 14-Tage-Regel gilt weiter */ }
    // Zuerst Aufträge abschließen, deren Quelle die Rechteliste inzwischen sperrt. So startet für sie kein Modell mehr.
    try {
      const { cursor, ...rechte } = await require("./lib/helmut/artikel-warteschlange")
        .schliesseOhneTextrecht({ cursor: artikelRechteCursor });
      artikelRechteCursor = cursor || null;
      if (rechte.gesperrt || rechte.nurTitel || rechte.unklar || rechte.konflikte)
        log(JSON.stringify({ dienst: "quellenworker", ereignis: "artikel-ohne-textrecht", ...protokollBilanz(rechte) }));
    } catch (error) {
      log(JSON.stringify({ dienst: "quellenworker", ereignis: "artikel-ohne-textrecht-nicht-bestaetigt", fehlerklasse: error?.name || "unbekannt" }));
    }
    // Eingangsfehler schließen, deren Fassung das Archiv nachweislich trägt. Alle anderen bleiben offen und alarmieren.
    try {
      const eingang = await require("./lib/helmut/artikel-warteschlange").schliesseBelegteEingangsfehler();
      if (eingang.belegt || eingang.konflikte)
        log(JSON.stringify({ dienst: "quellenworker", ereignis: "artikel-eingangsfehler-belegt", ...protokollBilanz(eingang) }));
    } catch (error) {
      log(JSON.stringify({ dienst: "quellenworker", ereignis: "artikel-eingangsfehler-nicht-pruefbar", fehlerklasse: error?.name || "unbekannt" }));
    }
    // Rechte- und Textlücken aus dem aktiven Bestand lösen, bevor die
    // bestehende Relevanz- und Kapazitätsgrenze greift.
    try {
      const { cursor, ...artikel } = await require("./lib/helmut/artikel-warteschlange")
        .beruhigeAltbestand({ cursor: artikelRueckstandCursor });
      artikelRueckstandCursor = cursor || null;
      if (artikel.geprueft || artikel.reaktiviert)
        log(JSON.stringify({ dienst: "quellenworker", ereignis: "artikel-rueckstand", ...protokollBilanz(artikel) }));
    } catch (error) {
      log(JSON.stringify({ dienst: "quellenworker", ereignis: "artikel-rueckstand-nicht-bestaetigt", fehlerklasse: error?.name || "unbekannt" }));
    }
    const ergebnis = await relevanzAufraeumen.lauf({ request: supabaseRequest, limit: 200, profilIds });
    if (ergebnis.geschlossen > 0 || ergebnis.obergrenzeGeschlossen > 0) {
      log(JSON.stringify({ dienst: "quellenworker", ereignis: "relevanz-aufraeumen",
        geprueft: ergebnis.geprueft, geschlossen: ergebnis.geschlossen,
        wartend: ergebnis.wartend, obergrenzeGeschlossen: ergebnis.obergrenzeGeschlossen }));
    }
  } catch (error) {
    log(JSON.stringify({ dienst: "quellenworker", ereignis: "relevanz-aufraeumen-fehler",
      fehlerklasse: error?.name || "unbekannt" }));
  }
}

async function einmal({ signal, jetzt = Date.now, lauf = quellenlauf, log = console.log }) {
  return wartung.arbeiten("worker-einmal", async () => {
    if (signal.aborted) throw Error("einmaltest-abgebrochen");
    if (!tagesbetrieb.quellenslot(jetzt())) throw Error("ausserhalb-quellenarbeitsfenster");
    await raeumeAuf(log);
    const ergebnis = await fuehreQuellenfensterAus(lauf, log);
    return Boolean(ergebnis.arbeitsfenster && ergebnis.ok === true && ergebnis.lauf?.laufId
      && ergebnis.lauftelemetrie?.ende === true && ergebnis.lauftelemetrie?.status === "success"
      && ergebnis.verarbeitung?.erledigt > 0);
  });
}

async function betreibe({ signal, jetzt = Date.now, lauf = quellenlauf, log = console.log,
  pause = ms => warten(ms, undefined, { signal }), retention = retentionLauf.autoLauf,
  koAbschluss = koAbschlussLauf.autoLauf, vorlauf = null,
  speichereQuellenstatus = args => require("./lib/helmut/quellen-leerlauf").schreibe(args) }) {
  let letzterTermin = null;
  let letzterRetentionTag = null;
  let letzterAbschlussTag = null;
  const arbeitsschritt = async () => {
    if (vorlauf) {
      await vorlauf();
      vorlauf = null;
    }
    const zeit = jetzt();
    const termin = Math.floor(zeit / INTERVALL_MS);
    if (termin !== letzterTermin && tagesbetrieb.quellenslot(zeit)) {
      letzterTermin = termin;
      let ergebnis;
      try {
        await raeumeAuf(log);
        ergebnis = await fuehreQuellenfensterAus(lauf, log);
      } catch (error) {
        const fehlerklasse = ["ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"]
          .includes(error?.code) ? error.code
          : ["Error", "AbortError", "TimeoutError", "TypeError", "RangeError"].includes(error?.name)
            ? error.name : "unbekannt";
        log(JSON.stringify({ dienst: "quellenworker", ereignis: "quellenfenster-fehler", fehlerklasse }));
      }
      if (!signal.aborted) {
        const status = await Promise.resolve().then(() => speichereQuellenstatus({ startMs: zeit, jetztMs: jetzt(), ergebnis }))
          .catch(() => false);
        if (status === false) log(JSON.stringify({ dienst: "quellenworker", ereignis: "quellenstatus-nicht-gespeichert" }));
      }
    }
    // Automatische Speicherbereinigung: default AUS (HELMUT_RETENTION_AUTO +
    // HELMUT_RETENTION_EXECUTE), nur im Nachtfenster, nie während eines
    // Quellen-Slots. Ein Lauf darf höchstens 60 s arbeiten und setzt im
    // nächsten Tick idempotent fort; erst fertige oder fehlgeschlagene Tage
    // gelten als erledigt.
    const jetztRetention = jetzt();
    const retentionFenster = require("./lib/helmut/retention").retentionFenster(jetztRetention, process.env);
    if (!signal.aborted && retentionFenster.aktiv && retentionFenster.tag !== letzterRetentionTag
        && !tagesbetrieb.quellenslot(jetztRetention)) {
      try {
        // Zeitbudget endet am frühsten von: 60 s, Nachtfensterende (04:00 Berlin)
        // und nächstem Quellen-Slot (15-Minuten-Raster) mit 1 s Sicherheitsabstand.
        const slotMs = 15 * 60 * 1000;
        const naechsterSlot = (Math.floor(jetztRetention / slotMs) + 1) * slotMs;
        const slotEnde = naechsterSlot - 1000;
        const fensterEnde = Number.isFinite(retentionFenster.endeMs)
          ? retentionFenster.endeMs : Infinity;
        const deadlineMs = Math.min(jetztRetention + 60000, fensterEnde, slotEnde);
        if (deadlineMs > jetztRetention) {
          const r = await retention({
            jetztMs: jetztRetention,
            deadlineMs,
            log
          });
          if (r?.versucht === true && r.tag) {
            if (r.ok === false || r.ergebnis?.fertig === true) letzterRetentionTag = r.tag;
          }
        }
      } catch (error) {
        log(JSON.stringify({ dienst: "quellenworker", ereignis: "speicher-retention-fehler",
          fehlerklasse: error?.name || "unbekannt" }));
      }
    }
    // Automatischer belegter KO-Abschluss: default AUS (HELMUT_KO_ABSCHLUSS_AUTO),
    // nur im Nachtfenster, nie waehrend eines Quellen-Slots, maximal 60 s je Tick.
    const jetztAbschluss = jetzt();
    const abschlussFenster = koAbschlussLauf.fenster(jetztAbschluss, process.env);
    if (!signal.aborted && abschlussFenster.aktiv && abschlussFenster.tag !== letzterAbschlussTag
        && !tagesbetrieb.quellenslot(jetztAbschluss)) {
      try {
        const slotMs = 15 * 60 * 1000;
        const naechsterSlot = (Math.floor(jetztAbschluss / slotMs) + 1) * slotMs;
        const slotEnde = naechsterSlot - 1000;
        const fensterEnde = Number.isFinite(abschlussFenster.endeMs)
          ? abschlussFenster.endeMs : Infinity;
        const deadlineMs = Math.min(jetztAbschluss + 60000, fensterEnde, slotEnde);
        if (deadlineMs > jetztAbschluss) {
          const r = await koAbschluss({ jetztMs: jetztAbschluss, deadlineMs, log });
          if (r?.versucht === true && r.tag) {
            if (r.ok === false || r.ergebnis?.fertig === true) letzterAbschlussTag = r.tag;
          }
        }
      } catch (error) {
        log(JSON.stringify({ dienst: "quellenworker", ereignis: "ko-abschluss-fehler",
          fehlerklasse: error?.name || "unbekannt" }));
      }
    }
  };
  while (!signal.aborted) {
    try { await wartung.arbeiten("worker-tick", arbeitsschritt); }
    catch (error) { if (!(error instanceof wartung.Gesperrt)) throw error; }
    if (signal.aborted) break;
    const bisNaechsterTermin = INTERVALL_MS - jetzt() % INTERVALL_MS;
    try { await pause(Math.min(30000, bisNaechsterTermin)); }
    catch (error) { if (!signal.aborted) throw error; }
  }
}

async function betreibeKostenabgleich(env = process.env) {
  const modus = betriebskostenAbgleich.modus(env);
  if (modus === "aus") return null;
  try {
    const auth = await readAuthStore({ strict: true, fields: [betriebskosten.KEY, "llmUsage"] });
    const book = auth[betriebskosten.KEY];
    if (!book) return null;
    const { aktionen, fehler } = betriebskostenAbgleich.bewerteOffene(book, auth.llmUsage || []);
    if (fehler) {
      console.log(JSON.stringify({ dienst: "quellenworker", ereignis: "kostenabgleich-fehler", grund: "buch-unlesbar" }));
      return null;
    }
    if (modus === "trocken") {
      console.log(JSON.stringify({ dienst: "quellenworker", ereignis: "kostenabgleich-trocken",
        aktionen: aktionen.length, abrechnen: aktionen.filter(a => a.art === "abrechnen").length,
        ungeklaert: aktionen.filter(a => a.art === "ungeklaert").length }));
      return null;
    }
    if (aktionen.length === 0) return null;
    const ergebnis = await betriebskostenAbgleich.wendeAn({ mutateAuthStore }, aktionen);
    console.log(JSON.stringify({ dienst: "quellenworker", ereignis: "kostenabgleich",
      abrechnen: ergebnis.abgerechnet, ungeklaert: ergebnis.ungeklaert }));
    return ergebnis;
  } catch (error) {
    console.log(JSON.stringify({ dienst: "quellenworker", ereignis: "kostenabgleich-fehler",
      fehlerklasse: ["ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "EAI_AGAIN"].includes(error?.code) ? error.code : "unbekannt" }));
    return null;
  }
}

// Nur Zahlen und feste Gründe ins Protokoll. Ein Fehler hält den Quellenabruf nicht auf.
async function betreibeNutzungsring(env = process.env) {
  const modus = nutzungsring.modus(env);
  if (modus === "aus") return null;
  try {
    const storage = require("./lib/helmut/storage");
    const ergebnis = modus === "an" ? await nutzungsring.kuerze(storage)
      : nutzungsring.plane(await readAuthStore({ strict: true, fields: nutzungsring.FELDER }),
        { ringMax: storage.LLM_USAGE_RING_MAX });
    console.log(JSON.stringify({ dienst: "quellenworker", ereignis: modus === "an" ? "nutzungsring" : "nutzungsring-trocken",
      entfernt: ergebnis.entfernt, verbleibend: ergebnis.verbleibend ?? ergebnis.liste.length,
      grund: ergebnis.grund ? protokollGrund(ergebnis.grund) : undefined }));
    return modus === "an" ? ergebnis : null;
  } catch {
    console.log(JSON.stringify({ dienst: "quellenworker", ereignis: "nutzungsring-fehler" }));
    return null;
  }
}

async function startarbeiten() {
  await betreibeKostenabgleich();
  await betreibeNutzungsring();
}

async function main() {
  const [argument, ...weitere] = process.argv.slice(2);
  if (weitere.length || (argument && !["--check", "--once"].includes(argument))) throw Error("aufruf-ungueltig");
  const pruefen = argument === "--check";
  const einmalig = argument === "--once";
  const protokoll = wartung.pruefe();
  if (process.env.HELMUT_WORKER_SUPABASE_HOST === PRODUKTIONS_SUPABASE_HOST && !protokoll) {
    throw Error("release-wartung-protokoll-fehlt");
  }
  const kontrolliert = new AbortController();
  const stop = () => kontrolliert.abort();
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  try {
    if (pruefen || einmalig || quellenAusfuehrungAusgelagert()) {
      const fehler = konfigurationsfehler();
      if (fehler) throw Error(fehler);
      if (einmalig) pruefeEinmalZiel();
      const abweichung = await pruefeProduktionsstand();
      if (pruefen && abweichung) throw Error(abweichung);
      const status = await workerBetrieb.readiness();
      if (!status.bereit || !status.abrufErlaubt) {
        console.error(JSON.stringify({ dienst: "quellenworker", ereignis: "nicht-bereit",
          gruende: status.gruende.map(grund => /^[a-z0-9:-]{1,100}$/.test(grund) ? grund : "unbekannt") }));
        process.exitCode = 1;
        return;
      }
      try { await supabaseRequest("/rest/v1/helmut_quellen_dlq?select=job_id&limit=0"); }
      catch { throw Error("quellen-dlq-nicht-bestaetigt"); }
      try {
        const frischerTestErlaubt = (einmalig || pruefen)
          && process.env.HELMUT_WORKER_SUPABASE_HOST !== PRODUKTIONS_SUPABASE_HOST
          && !quellenAusfuehrungAusgelagert();
        const fields = frischerTestErlaubt ? [betriebskosten.KEY, "llmUsage"] : [betriebskosten.KEY];
        const auth = await readAuthStore({ strict: true, fields });
        const vertrag = betriebskosten.vertrag();
        // Auf einer frischen Testdatenbank legt nur die echte Modellreservierung das Buch an.
        if (auth[betriebskosten.KEY] || !frischerTestErlaubt
            || auth.llmUsage.some(r => r.createdAt >= vertrag.startsAt && r.keinAufruf !== true)) {
          betriebskosten.pruefeBuch(auth[betriebskosten.KEY], vertrag);
        }
      } catch { throw Error("bestehendes-kostenbuch-nicht-bestaetigt"); }
      let vorlauf = !pruefen ? startarbeiten : null;
      if (vorlauf) {
        try {
          await wartung.arbeiten("worker-kostenabgleich", vorlauf);
          vorlauf = null;
        } catch (error) { if (!(error instanceof wartung.Gesperrt)) throw error; }
      }
      // Eine unvollständige Betriebskonfiguration bleibt beim Start sichtbar.
      // Bereits zulässige Quellenabrufe laufen auch bei fehlender Telemetrie weiter.
      console.log(JSON.stringify({ dienst: "quellenworker", ereignis: abweichung ? "eingeschraenkt" : "bereit",
        ...(abweichung ? { grund: abweichung } : {}),
        ort: process.env.HELMUT_EXEC_LOCATION || "lokal", commit: process.env.HELMUT_COMMIT_SHA,
        ...(protokoll ? { wartungsprotokoll: wartung.PROTOKOLL } : {}) }));
      if (einmalig) {
        if (!await einmal({ signal: kontrolliert.signal })) process.exitCode = 2;
      } else if (!pruefen) {
        await betreibe({ signal: kontrolliert.signal, vorlauf });
      }
    } else {
      console.log(JSON.stringify({ dienst: "quellenworker", ereignis: "standby" }));
      while (!kontrolliert.signal.aborted) {
        await warten(60000, undefined, { signal: kontrolliert.signal }).catch(() => {});
      }
    }
  } finally {
    process.removeListener("SIGTERM", stop);
    process.removeListener("SIGINT", stop);
  }
}

if (require.main === module) {
  main().catch(error => {
    const grund = error?.message;
    console.error(JSON.stringify({ dienst: "quellenworker", ereignis: "start-fehler",
      grund: typeof grund === "string" && /^[a-z0-9-]{1,70}$/.test(grund) ? grund : "unbekannt" }));
    process.exitCode = 1;
  });
}

module.exports = { betreibe, einmal, quellenlauf, betreibeKostenabgleich, betreibeNutzungsring, konfigurationsfehler, pruefeEinmalZiel, pruefeProduktionsstand };
