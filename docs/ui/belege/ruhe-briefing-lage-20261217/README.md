# Beruhigung Briefing und Lage (Handy zuerst) — Belege

Stand: 17.12.2026. Nur Darstellung (`styles.css`). Kein Text, keine Zahl, kein Status und kein Beleg wird entfernt oder ausgeblendet.
Alle Bilder: **links vorher** (Stand Commit `46357756`), **rechts nachher**. Alle Daten sind synthetische Fixture-Daten (`scripts/fixtures/ui-preview.js`), keine Produktion.

## Was geändert wurde

Neue Schicht „Beruhigung 17.12.2026“ am Ende von `styles.css` (Regeln 12 bis 15):

| Bereich | Vorher | Nachher |
| --- | --- | --- |
| Hilfszeilen (Quellenstand, Hinweise, Zusatzzeilen) | uneinheitlich (u. a. 13 px), teils heller | 12,5 px, gedämpft (`--hl-dim`) |
| Briefing, aufgeklappter Bereich | unterschiedliche Abstände | einheitlich 14 px Abstand |
| Briefing, Karten | großer Innenabstand, mehrzeilige Überschriften | 18 px Innenabstand, kleine Überschrift einzeilig und gedämpft |
| Lage, Abstand unter der Mandatszeile | groß | kleiner (`.ui-lage-page-heading`) |
| Lage, Vorgangszeile | Zusammenfassung und Quelle gleich laut | Zusammenfassung 14 px / 1,45; Quelle und Meta 13 px gedämpft |

Briefing mit 3 Vorgängen, Handy, aufgeklappt: Inhalt etwa 90 px kürzer (aus dem Bild abgelesen, nicht per Skript gemessen).

## Bilder (Handy 390 px, falls nicht anders genannt)

- **Pflicht-Bild:** `handy-briefing-3-aufgeklappt-dunkel.png` (Briefing, 3 Vorgänge, dunkel)
- `handy-briefing-3-aufgeklappt-hell.png`, `handy-briefing-3-zu-dunkel.png`, `handy-briefing-3-zu-hell.png`
- `handy-briefing-teilstand-dunkel.png` (Briefing mit nur einem Vorgang)
- `handy-lage-dunkel.png`, `handy-lage-hell.png`
- `handy-radar-dunkel.png`, `handy-buero-dunkel.png`
- Breiten: `handy360-briefing-3-aufgeklappt-dunkel.png`, `handy360-lage-hell.png` (360 px), `handy430-briefing-3-aufgeklappt-hell.png` (430 px)

## Prüfungen (echte Ergebnisse)

- Sichtbarer Text (`innerText`, alle Aufklapper offen) vorher gegen nachher, Handy 390 px, dunkel, Ansichten Briefing (3 und 1 Vorgang), Lage, Radar, Büro: **identisch**. Einziger Unterschied sind die Fixture-Uhrzeiten (beim Bau der Vorschau gesetzt, 00:47 gegen 00:50); keine Zeile fehlt, keine ist neu.
- Sichtprüfung Handy 390 px dunkel und hell, 360 px und 430 px sowie Desktop 1440 px (Briefing): keine Verschlechterung erkennbar. Das Pfeilsymbol bei „Weniger anzeigen“ wechselt zwischen den Aufnahmen, weil es animiert ist; keine Regel dieser Schicht berührt es.
- `node scripts/lokal.js -- node scripts/run-offline-tests.js --bereich ui`: **136/136 Suiten grün**.
- Diff des Branches gegen seine Basis (`git merge-base HEAD origin/main`): nur `styles.css` und `docs/ui/belege/**`.

## Nicht geprüft

- **Browser-Smoke** (`scripts/browser-smoke-test.js`): lokal **nicht lauffähig** (Playwright nicht installiert, Test meldet SKIP). Läuft in der Pflicht-CI (Chromium).
- Desktop 1440 px: nur Briefing (aufgeklappt, dunkel) angesehen; Lage, Radar, Büro und der helle Desktop nicht einzeln.
- Echte Geräte (iPhone/Android), Safari und Firefox. Bilder stammen aus Chrome headless.
- Echte Produktionsdaten (z. B. lange Titel, viele Vorgänge, Fehler- und Versorgungshinweise): nur über synthetische Fixture-Daten gesehen. Die Textgleichheit gilt für diese Fixture.
- Branch liegt 4 Commits hinter `main` (kein Rebase, kein Force-Push).

## Motor-Anforderungen

Keine.

## Rückweg

Commit zurücknehmen (`git revert`); die Schicht „Beruhigung 17.12.2026“ am Ende von `styles.css` ist in sich abgeschlossen.
