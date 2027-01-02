#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync, spawn } = require("node:child_process");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { createInterface } = require("node:readline");
const { parseArgs } = require("node:util");
const nachlauf = require("./op01-wiederanlaufschutz");

const MAGIC = Buffer.from("HLOP01A1");
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const PREFIX_BYTES = MAGIC.length + NONCE_BYTES;
const MAX_MANIFEST = 4 * 1024 * 1024;
const DB_NAME = /^[a-zA-Z_][a-zA-Z0-9_-]{0,62}$/;
const PG_ENV = { PATH: "/usr/bin:/bin", LANG: "C", TZ: "UTC", PGCONNECT_TIMEOUT: "5" };
const PRUEFSTAND = "/Volumes/External";
const KATALOG = "select coalesce(jsonb_agg(to_jsonb(k) order by k.schema, k.name), '[]'::jsonb) from (" +
  "select n.nspname as schema, c.relname as name, c.relkind as art, c.relrowsecurity as rls, c.relforcerowsecurity as force, " +
  "pg_get_userbyid(c.relowner) as eigentuemer, (select array_agg(a::text order by a::text) " +
  "from unnest(coalesce(c.relacl,acldefault(case when c.relkind='S' then 's'::\"char\" else 'r'::\"char\" end,c.relowner))) a) as acl " +
  "from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p','v','m','S','f') " +
  "and n.nspname not in ('pg_catalog','information_schema') and n.nspname not like 'pg_toast%' and n.nspname not like 'pg_temp_%') k";
const POLICIES = "select coalesce(jsonb_agg(to_jsonb(p) order by schemaname,tablename,policyname),'[]'::jsonb) from pg_policies p";
const BESTAENDE = "select 'select coalesce(jsonb_object_agg(relation, anzahl),''{}''::jsonb) from (' || " +
  "coalesce(string_agg(format('select to_jsonb(array[%L,%L])::text as relation, count(*) as anzahl from %I.%I'," +
  "schema,name,schema,name),' union all '),'select null::text as relation, 0::bigint as anzahl where false') || ') t;' " +
  "from jsonb_to_recordset((" + KATALOG + ")) as r(schema text,name text,art text) where art in ('r','p')\n\\gexec\n";
const DIGEST = /^[a-f0-9]{64}$/;
const KENNUNG = /^[a-f0-9]{40}$/;

function sqlText(s) { return "'" + s.replaceAll("'", "''") + "'"; }
function hash(data) { return crypto.createHash("sha256").update(data).digest("hex"); }

function rollenstand() {
  return "select jsonb_build_object('rollen',(" +
    "select coalesce(jsonb_agg(to_jsonb(r) order by r.rolname),'[]'::jsonb) from (" +
    "select rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolconnlimit," +
    "rolvaliduntil, rolbypassrls from pg_roles where rolname !~ '^pg_') r" +
    "),'mitgliedschaften',(select coalesce(jsonb_agg(to_jsonb(m) order by m.rolle,m.mitglied,m.grantor),'[]'::jsonb) from (" +
    "select pg_get_userbyid(roleid) as rolle, pg_get_userbyid(member) as mitglied, pg_get_userbyid(grantor) as grantor," +
    "admin_option,inherit_option,set_option from pg_auth_members " +
    "where pg_get_userbyid(member) !~ '^pg_') m))";
}

function privaterOrdner(datei) {
  const ordner = fs.realpathSync(datei);
  const info = fs.statSync(ordner);
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077)) {
    throw Error("Eigener privater Ordner mit Modus 0700 erforderlich");
  }
  return ordner;
}

function macPlist(programm, args) {
  const optionen = { env: PG_ENV, timeout: 10000, maxBuffer: MAX_MANIFEST,
    stdio: ["pipe", "pipe", "pipe"] };
  const plist = execFileSync(programm, args, optionen);
  return JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", "--", "-"],
    { ...optionen, input: plist }));
}

// `system` ersetzt nur in Tests die Auskuenfte von macOS; die CLI uebergibt nichts.
function ssdArbeitsordner(eingabe, system = {}) {
  const { plattform = process.platform, plist = macPlist, stat = fs.statSync,
    realpath = fs.realpathSync } = system;
  if (plattform !== "darwin" || !path.isAbsolute(eingabe)) {
    throw Error("Absoluter Arbeitsordner im verschluesselten macOS-SSD-Pruefstand erforderlich");
  }
  const ordner = privaterOrdner(eingabe);
  if (!/^\/[a-zA-Z0-9._/-]+$/.test(ordner) ||
      Buffer.byteLength(path.join(ordner, "op01-XXXXXX", ".s.PGSQL.5432")) >= 104) {
    throw Error("Arbeitsordner braucht einen kurzen, PostgreSQL-tauglichen Socket-Pfad");
  }
  try {
    const ssd = plist("/usr/sbin/diskutil", ["info", "-plist", PRUEFSTAND]);
    if (ssd.MountPoint !== PRUEFSTAND || ssd.Internal !== false || ssd.BusProtocol !== "USB") {
      throw Error("SSD nicht gemountet");
    }
    const ssdGeraet = stat(PRUEFSTAND).dev;
    const zielGeraet = stat(ordner).dev;
    const { images } = plist("/usr/bin/hdiutil", ["info", "-plist"]);
    const image = images.find(eintrag => eintrag["image-encrypted"] === true &&
      eintrag["system-entities"]?.some(system => {
        const mount = system["mount-point"];
        return mount && ordner.startsWith(mount + path.sep) &&
          zielGeraet !== ssdGeraet && stat(mount).dev === zielGeraet;
      }));
    if (image) {
      const datei = realpath(image["image-path"]);
      const stand = stat(datei);
      if (datei.startsWith(PRUEFSTAND + path.sep) && stand.isFile() && stand.dev === ssdGeraet) {
        return { ordner, geraet: zielGeraet };
      }
    }
  } catch (error) {
    throw Error("Verschluesselten Arbeitsordner auf der externen SSD nicht nachweisbar", { cause: error });
  }
  throw Error("Verschluesselten Arbeitsordner auf der externen SSD nicht nachweisbar");
}

async function privateDatei(datei) {
  const handle = await fsp.open(datei, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  const info = await handle.stat();
  if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o077)) {
    await handle.close();
    throw Error("Eigene regulaere Datei mit Modus 0600/0400 erforderlich");
  }
  return { handle, info };
}

async function schluessel(datei) {
  privaterOrdner(path.dirname(datei));
  const { handle, info } = await privateDatei(datei);
  try {
    if (info.size !== 32) throw Error("Sicherungsschluessel muss genau 32 Byte enthalten");
    const bytes = await handle.readFile();
    if (bytes.length !== 32) throw Error("Sicherungsschluessel wurde waehrend des Lesens geaendert");
    try { return { key: crypto.createSecretKey(bytes), id: hash(bytes).slice(0, 16) }; }
    finally { bytes.fill(0); }
  } finally { await handle.close(); }
}

function berlinDatum(zeit) {
  const parts = new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(zeit);
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type).value).join("-");
}

function loeschdatum(zeit) {
  const [jahr, monat, tag] = berlinDatum(zeit).split("-").map(Number);
  const ende = new Date(Date.UTC(jahr, monat + 3, 0));
  ende.setUTCDate(Math.min(tag, ende.getUTCDate()));
  return ende.toISOString().slice(0, 10);
}

async function veroeffentliche(datei, schreiben) {
  const ordner = privaterOrdner(path.dirname(datei));
  const ziel = path.join(ordner, path.basename(datei));
  const staging = await fsp.mkdtemp(path.join(ordner, ".op01-"));
  const temporaer = path.join(staging, "neu");
  try {
    const ergebnis = await schreiben(temporaer);
    const handle = await fsp.open(temporaer, "r");
    try { await handle.sync(); } finally { await handle.close(); }
    await fsp.link(temporaer, ziel); // Atomar und ohne Ueberschreiben, auch bei Konkurrenz.
    const verzeichnis = await fsp.open(ordner, "r");
    try { await verzeichnis.sync(); } finally { await verzeichnis.close(); }
    return ergebnis;
  } finally { await fsp.rm(staging, { recursive: true, force: true }); }
}

function postgresProzess(arbeit) {
  if (!arbeit) return { env: PG_ENV };
  return { cwd: arbeit, env: { ...PG_ENV, TMPDIR: arbeit, TMP: arbeit, TEMP: arbeit, HOME: arbeit } };
}

function werkzeug(bin, name, args, input, arbeit) {
  try {
    return execFileSync(path.join(bin, name), args, {
      ...postgresProzess(arbeit), encoding: "utf8", input, timeout: 60000, maxBuffer: MAX_MANIFEST,
      stdio: ["pipe", "pipe", "pipe"]
    }).trim();
  } catch (error) { throw Error(name + " fehlgeschlagen (" + (error.status ?? error.code) + ")"); }
}

function lokalbindung(bin, cluster, db, user, arbeit) {
  if (!DB_NAME.test(db) || !DB_NAME.test(user)) throw Error("Einfache lokale DB- und Rollennamen erforderlich");
  const ordner = privaterOrdner(cluster);
  const [, , , port, socket] = fs.readFileSync(path.join(ordner, "postmaster.pid"), "utf8").split("\n");
  if (!/^[0-9]{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535 ||
      !socket || !path.isAbsolute(socket) || /[,\s]/.test(socket)) {
    throw Error("Eigener lokaler PostgreSQL-Unix-Socket erforderlich; TCP ist gesperrt");
  }
  const socketOrdner = privaterOrdner(socket);
  if (/[,\s]/.test(socketOrdner)) throw Error("Kanonischer PostgreSQL-Socket-Pfad ist unzulaessig");
  if (arbeit && socketOrdner !== arbeit) throw Error("Restore-Socket liegt ausserhalb des SSD-Arbeitsordners");
  const listener = fs.lstatSync(path.join(socketOrdner, ".s.PGSQL." + port));
  if (!listener.isSocket() || listener.uid !== process.getuid()) throw Error("PostgreSQL-Socket passt nicht zur lokalen Instanz");
  const args = ["-h", socketOrdner, "-p", port, "-U", user, "-w"];
  const stand = sql(bin, args, db, "select current_setting('data_directory')", arbeit);
  if (fs.realpathSync(stand) !== ordner) throw Error("PostgreSQL-Clusterbindung stimmt nicht");
  return args;
}

function sql(bin, args, db, anweisung, arbeit) {
  return werkzeug(bin, "psql", [...args, "-XqAt", "-v", "ON_ERROR_STOP=1", "-d", db], anweisung, arbeit);
}

function kind(bin, name, args, arbeit) {
  const prozess = spawn(path.join(bin, name), args, { ...postgresProzess(arbeit), stdio: ["pipe", "pipe", "pipe"] });
  prozess.stdin.on("error", () => {});
  prozess.stderr.resume();
  const status = new Promise(resolve => {
    prozess.once("error", error => resolve(error.code));
    prozess.once("close", (code, signal) => resolve(signal || code));
  });
  return { prozess, status };
}

async function warte(kindprozess, name) {
  const ausgang = await kindprozess.status;
  if (ausgang !== 0) throw Error(name + " fehlgeschlagen (" + ausgang + ")");
}

async function snapshot(bin, args, db) {
  const session = kind(bin, "psql", [...args, "-XqAt", "-v", "ON_ERROR_STOP=1", "-d", db]);
  const zeilen = createInterface({ input: session.prozess.stdout });
  const erste = zeilen[Symbol.asyncIterator]();
  session.prozess.stdin.write("begin isolation level repeatable read read only;\n" +
    "select jsonb_build_object('snapshot',pg_export_snapshot(),'snapshotZeit',transaction_timestamp(),'version',current_setting('server_version')," +
    "'encoding',current_setting('server_encoding'),'lcCollate',datcollate,'lcCtype',datctype," +
    "'bootstrap',pg_get_userbyid(10),'bootstrapCreate',format('CREATE ROLE %I;',pg_get_userbyid(10))," +
    "'objekte',(" + KATALOG + "),'policies',(" + POLICIES + "),'rollenstand',(" + rollenstand() +
    ")) from pg_database where datname=current_database();\n" + BESTAENDE);
  try {
    const { value } = await erste.next();
    if (!value) {
      await warte(session, "Snapshot");
      throw Error("Snapshot lieferte kein Datenbankinventar");
    }
    const stand = JSON.parse(value);
    if (!/^[0-9a-fA-F-]+$/.test(stand.snapshot) || !DB_NAME.test(stand.bootstrap) ||
        !Array.isArray(stand.objekte) || stand.objekte.length === 0) {
      throw Error("Snapshot oder Datenbankinventar ungueltig");
    }
    const bestaende = await erste.next();
    if (!bestaende.value) {
      await warte(session, "Snapshot-Bestaende");
      throw Error("Snapshot lieferte keine Tabellenbestaende");
    }
    stand.bestaende = JSON.parse(bestaende.value);
    return { session, zeilen, stand };
  } catch (error) {
    zeilen.close();
    session.prozess.kill();
    await session.status;
    throw error;
  }
}

async function sichern(opt, key) {
  const args = lokalbindung(opt["pg-bin"], opt.cluster, opt.db, opt.user);
  const commit = execFileSync("git", ["rev-parse", "--verify", "HEAD"], { encoding: "utf8" }).trim();
  if (!KENNUNG.test(commit)) throw Error("Checkout-Commit fehlt");
  const { session, zeilen, stand } = await snapshot(opt["pg-bin"], args, opt.db);
  try {
    if (stand.bestaende['["storage", "objects"]'] > 0) {
      throw Error("Storage enthaelt Dateien; DB-Dump allein waere unvollstaendig");
    }
    const { snapshot: id, ...inventar } = stand;
    // Vermeidet Passworthashes aus dem clusterweiten Rollenexport. Die App-/GoTrue-
    // Tabellen verbleiben mit ihren Daten im verschluesselten Datenbankdump.
    const rollen = werkzeug(opt["pg-bin"], "pg_dumpall", [...args, "--roles-only", "--no-role-passwords", "-l", opt.db]);
    const aktuelleRollen = JSON.parse(sql(opt["pg-bin"], args, opt.db, rollenstand()));
    if (JSON.stringify(aktuelleRollen) !== JSON.stringify(inventar.rollenstand)) {
      throw Error("Rollen haben sich zwischen Snapshot und Rollenexport geaendert");
    }
    const jetzt = new Date();
    const meta = Buffer.from(JSON.stringify({
      version: 1, erstellt: jetzt.toISOString(), loeschdatum: loeschdatum(jetzt), commit, schluessel: key.id,
      quelle: opt.db, inventar, rollen
    }));
    if (meta.length > MAX_MANIFEST) throw Error("Sicherungsmanifest zu gross");
    const laenge = Buffer.alloc(4);
    laenge.writeUInt32BE(meta.length);
    return await veroeffentliche(opt.archiv, async datei => {
      const prefix = Buffer.concat([MAGIC, crypto.randomBytes(NONCE_BYTES)]);
      const cipher = crypto.createCipheriv("aes-256-gcm", key.key, prefix.subarray(MAGIC.length));
      cipher.setAAD(prefix);
      const dump = kind(opt["pg-bin"], "pg_dump", [...args, "-Fc", "--lock-wait-timeout=5s", "--snapshot=" + id, "-d", opt.db]);
      async function* quelle() {
        yield prefix;
        yield cipher.update(laenge);
        yield cipher.update(meta);
        for await (const chunk of dump.prozess.stdout) yield cipher.update(chunk);
        await warte(dump, "pg_dump");
        yield cipher.final();
        yield cipher.getAuthTag();
      }
      try {
        await pipeline(Readable.from(quelle()), fs.createWriteStream(datei, { flags: "wx", mode: 0o600 }));
        return (await pruefen(datei, key)).quittung;
      } finally {
        if (dump.prozess.exitCode === null) dump.prozess.kill();
        await dump.status;
      }
    });
  } finally {
    session.prozess.stdin.end("rollback;\n");
    zeilen.close();
    await warte(session, "Snapshot abschliessen");
  }
}

async function* entschluesseln(datei, key, digest) {
  const { handle, info } = await privateDatei(datei);
  try {
    if (info.size <= PREFIX_BYTES + TAG_BYTES + 4) throw Error("Sicherung ist abgeschnitten");
    const prefix = Buffer.alloc(PREFIX_BYTES);
    const tag = Buffer.alloc(TAG_BYTES);
    const ende = info.size - TAG_BYTES;
    const kopf = await handle.read(prefix, 0, prefix.length, 0);
    const fuss = await handle.read(tag, 0, tag.length, ende);
    if (kopf.bytesRead !== prefix.length || fuss.bytesRead !== tag.length ||
        !prefix.subarray(0, MAGIC.length).equals(MAGIC)) throw Error("Sicherungsformat ungueltig");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key.key, prefix.subarray(MAGIC.length));
    decipher.setAAD(prefix);
    decipher.setAuthTag(tag);
    digest?.update(prefix);
    for await (const chunk of handle.createReadStream({ start: PREFIX_BYTES, end: ende - 1, autoClose: false })) {
      digest?.update(chunk);
      yield decipher.update(chunk);
    }
    yield decipher.final();
    digest?.update(tag);
  } finally { await handle.close(); }
}

async function* teile(quelle, manifest) {
  let kopf = Buffer.alloc(0);
  let erwartet;
  for await (const chunk of quelle) {
    if (erwartet === 0) {
      if (chunk.length) yield chunk;
      continue;
    }
    kopf = Buffer.concat([kopf, chunk]);
    if (kopf.length < 4) continue;
    erwartet ??= kopf.readUInt32BE();
    if (erwartet < 2 || erwartet > MAX_MANIFEST) throw Error("Sicherungsmanifest ungueltig");
    if (kopf.length < 4 + erwartet) continue;
    manifest(JSON.parse(kopf.subarray(4, 4 + erwartet)));
    if (kopf.length > 4 + erwartet) yield kopf.subarray(4 + erwartet);
    kopf = Buffer.alloc(0);
    erwartet = 0;
  }
  if (erwartet !== 0) throw Error("Sicherungsmanifest fehlt");
}

async function pruefen(datei, key) {
  const digest = crypto.createHash("sha256");
  let meta, dumpBytes = 0;
  for await (const chunk of teile(entschluesseln(datei, key, digest), m => { meta = m; })) dumpBytes += chunk.length;
  if (!meta || meta.version !== 1 || !KENNUNG.test(meta.commit) || meta.schluessel !== key.id ||
      meta.loeschdatum !== loeschdatum(new Date(meta.erstellt)) || !Array.isArray(meta?.inventar?.objekte) ||
      !Array.isArray(meta.inventar.policies) || typeof meta.rollen !== "string" || !dumpBytes) {
    throw Error("Sicherungsmanifest passt nicht zum Archiv");
  }
  const quittung = { commit: meta.commit, erstellt: meta.erstellt, snapshotZeit: meta.inventar.snapshotZeit ?? null, loeschdatum: meta.loeschdatum,
    schluessel: key.id, postgres: meta.inventar.version, objekte: meta.inventar.objekte.length,
    tabellenPublic: meta.inventar.objekte.filter(o => o.schema === "public" && ["r", "p"].includes(o.art)).length,
    policies: meta.inventar.policies.length, dumpBytes, sha256: digest.digest("hex") };
  return { meta, quittung };
}

async function kopieren(archiv, ziel, key, geprueft = null) {
  const quelle = geprueft || await pruefen(archiv, key);
  const aufAnderemDateisystem = (await fsp.stat(path.dirname(archiv))).dev !== (await fsp.stat(path.dirname(ziel))).dev;
  return veroeffentliche(ziel, async datei => {
    const { handle } = await privateDatei(archiv);
    try {
      await pipeline(handle.createReadStream({ autoClose: false }), fs.createWriteStream(datei, { flags: "wx", mode: 0o600 }));
    } finally { await handle.close(); }
    const { quittung } = await pruefen(datei, key);
    if (quittung.sha256 !== quelle.quittung.sha256) throw Error("Kopie stimmt nicht mit gepruefter Quelle ueberein");
    return { ...quittung, anderesDateisystem: aufAnderemDateisystem };
  });
}

async function nachlaufDatei(datei, limit) {
  privaterOrdner(path.dirname(datei));
  const { handle, info } = await privateDatei(datei);
  try {
    if (info.size > limit) throw Error("Nachlaufdatei zu gross");
    const bytes = await handle.readFile();
    if (bytes.length !== info.size) throw Error("Nachlaufdatei waehrend des Lesens geaendert");
    return bytes;
  } finally { await handle.close(); }
}

async function nachlaufSiegeln(opt, key) {
  getrennterJournalordner(opt);
  const { quittung } = await pruefen(opt.archiv, key);
  const protokoll = await nachlaufDatei(opt.protokoll, nachlauf.MAX_JOURNAL);
  let eingabe;
  try { eingabe = JSON.parse(protokoll.toString("utf8")); }
  catch { throw Error("Nachlaufprotokoll ist kein gueltiges JSON"); }
  finally { protokoll.fill(0); }
  const bytes = nachlauf.siegeln(eingabe, quittung, key);
  return veroeffentliche(opt.journal, async datei => {
    await fsp.writeFile(datei, bytes, { flag: "wx", mode: 0o600 });
    const sha256 = hash(await nachlaufDatei(datei, nachlauf.MAX_JOURNAL + 36));
    if (sha256 !== hash(bytes)) throw Error("Nachlaufjournal stimmt nach Ruecklesen nicht");
    return { archivSha256: quittung.sha256, journalSha256: sha256, bis: eingabe.bis };
  });
}

function getrennterJournalordner(opt) {
  const journal = privaterOrdner(path.dirname(opt.journal));
  const archiv = privaterOrdner(path.dirname(opt.archiv));
  if (journal === archiv || journal.startsWith(archiv + path.sep) || archiv.startsWith(journal + path.sep)) {
    throw Error("Nachlaufjournal braucht eine getrennte Ablage ausserhalb des Archivordners");
  }
}

async function wiederherstellen(opt, key) {
  const { ordner, geraet } = ssdArbeitsordner(opt.arbeitsordner);
  const arbeit = fs.mkdtempSync(path.join(ordner, "op01-"));
  const cluster = path.join(arbeit, "pg");
  const bin = opt["pg-bin"];
  const db = "op01_wiederherstellung";
  let gestartet = false;
  try {
    if (fs.statSync(arbeit).dev !== geraet) throw Error("SSD-Arbeitsordner hat das Dateisystem gewechselt");
    const archiv = path.join(arbeit, "sicherung");
    const geprueft = await pruefen(opt.archiv, key);
    await kopieren(opt.archiv, archiv, key, geprueft);
    await fsp.chmod(archiv, 0o400);
    const { meta, quittung } = geprueft;
    if (opt.journal) getrennterJournalordner(opt);
    const journal = opt.journal ? nachlauf.oeffnen(
      await nachlaufDatei(opt.journal, nachlauf.MAX_JOURNAL + 36), quittung, key,
      opt["journal-sha256"], opt.stichtag
    ) : null;
    // OID 10 ist in PostgreSQL die Bootstrap-Rolle. Der gleiche Name erhaelt
    // die Semantik von GRANTED BY bei der Wiederherstellung von Mitgliedschaften.
    const rolle = meta.inventar.bootstrap;
    const rollenSql = meta.rollen.split("\n");
    const boot = rollenSql.indexOf(meta.inventar.bootstrapCreate);
    if (!DB_NAME.test(rolle) || boot < 0 || boot !== rollenSql.lastIndexOf(meta.inventar.bootstrapCreate)) {
      throw Error("Bootstrap-Rolle nicht eindeutig im Rollenexport vorhanden");
    }
    rollenSql.splice(boot, 1);
    werkzeug(bin, "initdb", ["-D", cluster, "-U", rolle, "-A", "trust", "-E", meta.inventar.encoding,
      "--locale=C"], undefined, arbeit);
    werkzeug(bin, "pg_ctl", ["-D", cluster, "-l", path.join(arbeit, "pg.log"), "-o",
      "-c listen_addresses= -c unix_socket_directories=" + arbeit, "-w", "start"], undefined, arbeit);
    gestartet = true;
    const args = lokalbindung(bin, cluster, "postgres", rolle, arbeit);
    sql(bin, args, "postgres", rollenSql.join("\n"), arbeit);
    sql(bin, args, "postgres", "create database " + db + " template template0 encoding " +
      sqlText(meta.inventar.encoding) + " lc_collate " + sqlText(meta.inventar.lcCollate) +
      " lc_ctype " + sqlText(meta.inventar.lcCtype), arbeit);
    const restore = kind(bin, "pg_restore", [...args, "--exit-on-error", "--single-transaction",
      "--no-tablespaces", "-d", db], arbeit);
    restore.prozess.stdout.resume();
    try {
      await pipeline(Readable.from(teile(entschluesseln(archiv, key), () => {})), restore.prozess.stdin);
      await warte(restore, "pg_restore");
    } finally {
      if (restore.prozess.exitCode === null) restore.prozess.kill();
      await restore.status;
    }
    const ist = sql(bin, args, db, "begin isolation level repeatable read read only;\n" +
      "select jsonb_build_object('objekte',(" + KATALOG +
      "),'policies',(" + POLICIES + "),'rollenstand',(" + rollenstand() +
      "));\n" + BESTAENDE + "rollback;\n", arbeit);
    const [stand, zaehlung] = ist.split("\n");
    const { objekte, policies, rollenstand: zielRollen } = JSON.parse(stand);
    const bestaende = JSON.parse(zaehlung);
    const abgleich = { objekte, policies, rollenstand: zielRollen, bestaende };
    const abweichungen = Object.keys(abgleich).filter(name =>
      JSON.stringify(abgleich[name]) !== JSON.stringify(meta.inventar[name]));
    if (abweichungen.length) throw Error("Restore weicht vom Snapshot ab: " + abweichungen.join(", "));
    const schutz = journal && JSON.parse(sql(bin, args, db, nachlauf.nachlaufSql(journal), arbeit));
    return { ...quittung, tabellenGeprueft: Object.keys(bestaende).length, wiederhergestellt: true,
      nachlauf: schutz && { ...schutz, journalSha256: journal.sha256, bis: journal.bis },
      wiederfreigabe: false,
      ziel: "verschluesselte SSD, isolierter Unix-Socket, danach entfernt" };
  } finally {
    if (gestartet || fs.existsSync(path.join(cluster, "postmaster.pid"))) {
      // Bei einem nicht bestaetigten Stopp bleiben Cluster und Fehlerbeleg erhalten.
      try { werkzeug(bin, "pg_ctl", ["-D", cluster, "-m", "fast", "-w", "stop"], undefined, arbeit); }
      catch (error) { throw Error("Lokaler Clusterstopp offen, Verzeichnis erhalten: " + arbeit, { cause: error }); }
    }
    await fsp.rm(arbeit, { recursive: true, force: true });
  }
}

async function abgelaufenLoeschen(opt, key) {
  const ordner = privaterOrdner(path.dirname(opt.archiv));
  const archiv = path.join(ordner, path.basename(opt.archiv));
  const davor = await fsp.lstat(archiv);
  const { quittung } = await pruefen(archiv, key);
  if (!DIGEST.test(opt.sha256 || "") || quittung.sha256 !== opt.sha256) throw Error("Pruefsumme zur Loeschfreigabe passt nicht");
  if (berlinDatum(new Date()) < quittung.loeschdatum) throw Error("Loeschdatum noch nicht erreicht");
  const jetzt = await fsp.lstat(archiv);
  if (davor.dev !== jetzt.dev || davor.ino !== jetzt.ino || davor.ctimeMs !== jetzt.ctimeMs) throw Error("Archiv hat sich geaendert");
  await fsp.unlink(archiv);
  const handle = await fsp.open(ordner, "r");
  try { await handle.sync(); } finally { await handle.close(); }
  return { ...quittung, geloescht: true };
}

const BEFEHLE = {
  schluessel: ["schluessel"],
  sichern: ["cluster", "db", "user", "pg-bin", "archiv", "schluessel"],
  pruefen: ["archiv", "schluessel"],
  kopieren: ["archiv", "ziel", "schluessel"],
  wiederherstellen: ["archiv", "pg-bin", "schluessel", "arbeitsordner"],
  "nachlauf-siegeln": ["archiv", "schluessel", "protokoll", "journal"],
  "nachlauf-pruefen": ["archiv", "pg-bin", "schluessel", "arbeitsordner", "journal", "journal-sha256", "stichtag"],
  loeschen: ["archiv", "sha256", "schluessel"]
};

async function main() {
  const [befehl, ...args] = process.argv.slice(2);
  if (!befehl || befehl === "--help") {
    for (const [name, opts] of Object.entries(BEFEHLE)) console.log(name, opts.map(opt => "--" + opt + " <Wert>").join(" "));
    return;
  }
  if (!Object.hasOwn(BEFEHLE, befehl)) throw Error("Unbekannter Befehl");
  const opts = BEFEHLE[befehl];
  const { values } = parseArgs({ args, options: Object.fromEntries(opts.map(opt => [opt, { type: "string" }])) });
  for (const opt of opts) if (!values[opt]) throw Error("--" + opt + " fehlt");
  if (values["pg-bin"] && !path.isAbsolute(values["pg-bin"])) throw Error("--pg-bin muss absolut sein");
  if (befehl === "schluessel") {
    const bytes = crypto.randomBytes(32);
    try {
      const id = hash(bytes).slice(0, 16);
      await veroeffentliche(values.schluessel, datei => fsp.writeFile(datei, bytes, { flag: "wx", mode: 0o600 }));
      console.log(JSON.stringify({ schluessel: id }));
    } finally { bytes.fill(0); }
    return;
  }
  const key = await schluessel(values.schluessel);
  let quittung;
  if (befehl === "sichern") quittung = await sichern(values, key);
  if (befehl === "pruefen") quittung = (await pruefen(values.archiv, key)).quittung;
  if (befehl === "kopieren") quittung = await kopieren(values.archiv, values.ziel, key);
  if (befehl === "nachlauf-siegeln") quittung = await nachlaufSiegeln(values, key);
  if (befehl === "wiederherstellen" || befehl === "nachlauf-pruefen") quittung = await wiederherstellen(values, key);
  if (befehl === "loeschen") quittung = await abgelaufenLoeschen(values, key);
  console.log(JSON.stringify(quittung));
}

if (require.main === module) main().catch(error => {
  console.error("OP 01: " + error.message);
  process.exitCode = 1;
});

module.exports = { loeschdatum, ssdArbeitsordner };
