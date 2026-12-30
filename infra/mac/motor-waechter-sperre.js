"use strict";

// Technische Grenzen des unbeaufsichtigten KI-Laufs. Sie gelten unabhängig vom Auftragstext:
// kein Netz, keine Schlüssel, kein Lesen oder Schreiben außerhalb der eigenen Kopie und des eigenen Temp-Ordners, keine Connectoren.
// Einzige Ausnahme sind die wortgleichen Leseabfragen unten. Als Hook gestartet, entscheidet die Datei darüber.
const PROJEKT = "ddckuvvpcytqbyfmbvie";
const SQL_WERKZEUG = "mcp__claude_ai_Supabase__execute_sql";
const klasse = spalte => `CASE WHEN ${spalte} IS NULL THEN 'ohne' WHEN ${spalte} ~ '^[a-z0-9][a-z0-9: _-]{0,119}$' THEN ${spalte} ELSE 'anderer-text' END`;
const lesend = sql => `BEGIN READ ONLY; ${sql}; ROLLBACK;`;

// Nur Anzahlen, Statusfelder, Fehlerklassen und Zeitpunkte. Das Repository ist öffentlich.
const ABFRAGEN = {
  "Aufträge der letzten 3 Tage, die nicht erledigt sind": lesend(`SELECT job_type, status, ${klasse("last_error")} AS fehlerklasse, count(*) AS anzahl, min(updated_at) AS zuerst, max(updated_at) AS zuletzt FROM public.helmut_jobs WHERE status <> 'erledigt' AND updated_at > now() - interval '3 days' GROUP BY 1, 2, 3 ORDER BY anzahl DESC LIMIT 20`),
  "Rückstand und abgelaufene Bearbeitungen": lesend("SELECT job_type, status, count(*) AS anzahl, count(*) FILTER (WHERE lease_expires_at < now()) AS abgelaufen, min(due_at) AS faellig_seit FROM public.helmut_jobs WHERE status NOT IN ('erledigt', 'fehlgeschlagen') GROUP BY 1, 2 ORDER BY anzahl DESC LIMIT 20"),
  "Läufe der letzten 36 Stunden": lesend(`SELECT process, status, ${klasse("error_class")} AS fehlerklasse, count(*) AS anzahl, max(started_at) AS zuletzt FROM public.process_runs WHERE started_at > now() - interval '36 hours' GROUP BY 1, 2, 3 ORDER BY (status = 'success'), anzahl DESC LIMIT 20`),
  "Quellenabrufe der letzten 24 Stunden": lesend(`SELECT status, ${klasse("error_code")} AS fehlerklasse, source_category, count(*) AS anzahl, count(DISTINCT source_id) AS quellen, max(started_at) AS zuletzt FROM public.source_crawl_telemetry WHERE started_at > now() - interval '24 hours' GROUP BY 1, 2, 3 ORDER BY (status = 'ok'), anzahl DESC LIMIT 20`)
};

function hookEntscheidung(eingabe) {
  const erlaubt = eingabe?.tool_name === SQL_WERKZEUG && eingabe.tool_input?.project_id === PROJEKT
    && Object.values(ABFRAGEN).includes(eingabe.tool_input?.query);
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: erlaubt ? "allow" : "deny",
    permissionDecisionReason: erlaubt ? "Vorbereitete Leseabfrage." : "Gesperrt. Erlaubt sind nur die Leseabfragen aus dem Auftrag, wortgleich." } };
}

// dontAsk lehnt alles ab, was hier nicht steht. Fällt der Hook aus, bleibt der Connector deshalb zu.
// Den üblichen Temp-Ordner teilen sich alle Claude-Sitzungen, deshalb hat jeder Lauf seinen eigenen (CLAUDE_CODE_TMPDIR).
function einstellungen({ ordner, repo, temp, schreiben, node = process.execPath }) {
  return {
    permissions: { defaultMode: "dontAsk", allow: ["Bash", ...(schreiben ? [`Edit(/${ordner}/**)`] : [])],
      deny: ["WebFetch", "WebSearch", ...(schreiben ? [] : ["Edit", "Write"])] },
    hooks: { PreToolUse: [{ matcher: "mcp__.*", hooks: [{ type: "command", command: `"${node}" "${__filename}"`, timeout: 10 }] }] },
    sandbox: { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false,
      // Der Schlüsselbund ist zu, weil seine Dateien nicht lesbar sind.
      filesystem: { denyRead: ["/Users", "/Volumes", "/Library/Keychains", "/private/tmp", "/private/var/tmp", "/private/var/folders"],
        allowRead: [ordner, `${repo}/node_modules`, temp], allowWrite: [temp],
        denyWrite: [`/private/tmp/claude-${process.getuid()}`, "/private/tmp/claude"] },
      network: { allowedDomains: [], strictAllowlist: true } }
  };
}

module.exports = { ABFRAGEN, PROJEKT, SQL_WERKZEUG, hookEntscheidung, einstellungen };
if (require.main === module) {
  let text = "";
  process.stdin.on("data", teil => { text += teil; }).on("end", () => {
    let eingabe = null;
    try { eingabe = JSON.parse(text); } catch { /* unlesbar heißt gesperrt */ }
    console.log(JSON.stringify(hookEntscheidung(eingabe)));
  });
}
