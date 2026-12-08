#!/usr/bin/python3 -I -B
"""Eng begrenzter Betriebszugang fuer den Benutzer `codex` (per sudo, ohne Passwort).

Erlaubt nur: status, logs, restart-worker, set-zulassung. Kein Shell-Zugriff, keine
freien Pfade, keine anderen Env-Schluessel. Jede Aenderung legt eine Sicherung an.
"""
import json
import re
import shutil
import subprocess
import sys
import time

ENV_FILE = "/etc/helmut/worker.env"
PROJECT_DIR = "/root/helmut-pilot"
KEY = "HELMUT_BETRIEBSZULASSUNG_JSON"
VERTRAG_KEY = "HELMUT_BETRIEBSKOSTENVERTRAG_JSON"
ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,119}$")


def env_lines(text):
    return text.splitlines()


def vertrag_hash_aus_env(text):
    """Der Vertragshash ist nicht in der Env; er steht im Zulassungswert und muss unveraendert bleiben."""
    for line in env_lines(text):
        if line.startswith(KEY + "="):
            return json.loads(line[len(KEY) + 1:]).get("budgetContractHash")
    return None


def pruefe_zulassung(value, alter_hash):
    a = json.loads(value)
    if set(a) != {"version", "budgetContractHash", "profileIds"} or a["version"] != 1:
        raise ValueError("zulassung-ungueltig: Schluessel/Version")
    ids = a["profileIds"]
    if not isinstance(ids, list) or not 0 < len(ids) <= 100 or len(set(ids)) != len(ids):
        raise ValueError("zulassung-ungueltig: profileIds")
    if not all(isinstance(i, str) and ID_RE.match(i) for i in ids) or ids != sorted(ids):
        raise ValueError("zulassung-ungueltig: Kennungen/Sortierung")
    if alter_hash is None or a["budgetContractHash"] != alter_hash:
        raise ValueError("zulassung-ungueltig: Vertragshash weicht vom bestehenden ab")
    return json.dumps(a, separators=(",", ":"))


def set_zulassung(value, text, stamp):
    neu = pruefe_zulassung(value, vertrag_hash_aus_env(text))
    zeilen, ersetzt = [], 0
    for line in env_lines(text):
        if line.startswith(KEY + "="):
            zeilen.append(KEY + "=" + neu)
            ersetzt += 1
        else:
            zeilen.append(line)
    if ersetzt != 1:
        raise ValueError("zulassung-zeile: genau eine bestehende Zeile erforderlich")
    return "\n".join(zeilen) + "\n", neu


def compose(*args):
    return subprocess.run(["docker", "compose", *args], cwd=PROJECT_DIR, check=False)


def main(argv):
    cmd = argv[1] if len(argv) > 1 else ""
    if cmd == "status":
        return compose("ps").returncode
    if cmd == "logs":
        return compose("logs", "--tail", "40", "worker").returncode
    if cmd == "restart-worker":
        return compose("up", "-d", "--force-recreate", "worker").returncode
    if cmd == "set-zulassung" and len(argv) == 3:
        with open(ENV_FILE, encoding="utf-8") as f:
            text = f.read()
        neu_text, neu = set_zulassung(argv[2], text, None)
        shutil.copy2(ENV_FILE, f"{ENV_FILE}.bak-{time.strftime('%Y%m%d%H%M%S')}")
        with open(ENV_FILE, "w", encoding="utf-8") as f:
            f.write(neu_text)
        print("gesetzt:", neu)
        return 0
    print("erlaubt: status | logs | restart-worker | set-zulassung '<json>'", file=sys.stderr)
    return 2


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv))
    except (ValueError, TypeError, KeyError) as e:
        print(str(e), file=sys.stderr)
        sys.exit(1)
