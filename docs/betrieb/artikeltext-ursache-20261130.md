# Artikeltext: warum 0 von 16 Originalabrufen (Befund, 30.11.2026)

**Status:** rein lesender Befund. Keine Produktions-, Env-, Code- oder Kostenänderung.
Alle Zahlen sind belegt; die entscheidende Umgebung (Hetzner-Worker) war von diesem
Arbeitsbereich nicht lesbar — das steht ausdrücklich in §5.

## 1 · Kurzbild

| Beleg | Wert | Quelle |
|---|---|---|
| Originalabrufe am 29.11. | **0 von 16** | [Inhaltsqualität](inhaltsqualitaet-20261130.md) |
| Originalabrufe am 24.11. | **0** | [Quellenstatus](quellen-status-20261124.md) |
| Originalabrufe am 17.11. | 2 von 16 | [Quellenabnahme](quellen-abnahme-20261117.md) |
| Dokumente ohne jeden Text (7 Tage) | 3.123 von 3.455 (90 %) | [Inhaltsqualität](inhaltsqualitaet-20261130.md) |
| Teilnehmer mit `verstehen-cas-erforderlich` am 23.11. | **2.155 von 2.156** | [Hetzner live](hetzner-live-20261123.md) |

## 2 · Wo die Arbeit tatsächlich läuft

Quellenabruf, PDF-Verarbeitung und die zugehörigen Azure-Modellaufrufe laufen im
**Hetzner-Worker**, nicht in Vercel ([README](../../README.md), Stand 23.11.;
[Worker](hetzner-quellenworker.md)). Im Hetzner-Modus beantwortet Vercel die
Quellen-Cronrouten nur mit `quellenlauf-auf-hetzner` (`server.js:167-176`).

**Wichtig:** `HELMUT_ARTIKELKONTEXT=on` ist in **Vercel** gesetzt: am 30.11.2026 per
Vercel-CLI (`env ls production`) gelesen; der Wert ist dort ohne Secret-Maskierung als
`on` sichtbar, gesetzt vor rund drei Wochen (09.11.). Dieser Wert steuert den Worker
nicht. Die Aussage „der Artikeltext-Pfad ist aus“ im Plan vom 29.11. ist damit
mindestens unpräzise: entscheidend ist die Worker-Umgebung.

## 3 · Die Kette — jede Stufe ist ein eigener Riegel

1. **Auswahl:** Der globale Pfad verlangt `link_type === "direct"`
   (`lib/helmut/quellen-inhaltsversorgung.js:59`). Der ältere Fallback verlangt
   zusätzlich `source_type === "media"` (`lib/helmut/artikelkontext-lauf.js:44-46`).
   146 von 163 Wegen laufen über Google-News-Suchen; dort sind Links häufig nicht
   „direct“.
2. **Anbietersteuerung:** muss exakt `on` sein, sonst endet jeder Versuch mit
   `anbietersteuerung-nicht-aktiv` (`lib/helmut/artikelkontext-beschaffung.js:42`;
   Default AUS, `lib/helmut/anbieter-steuerung.js:52-54`).
3. **Hostfreigabe:** `HELMUT_SUCHWEGAUSZUEGE_HOSTS` ist die Weißliste; ohne Eintrag
   scheitert jeder Abruf mit `herausgeber-nicht-freigegeben`
   (`lib/helmut/quellen-inhaltsversorgung.js:92`). Dokumentiert sind 18 vorbereitete
   Hosts, aktiver Stand am 09.11. aber nur `www.dgb.de,www.radio-hannover.de`.
4. **Restzeit:** global rund 85 s, im Fallback rund 140 s
   (`lib/helmut/quellen-inhaltsversorgung.js`, `lib/helmut/artikelkontext-lauf.js`).
   Ein Warteschlangen-Verstehen hat standardmäßig 60 s — es kann den Kontext daher
   nicht beschaffen und vertagt.
5. **CAS:** Ohne `HELMUT_VERSTEHEN_CAS=on` liefert `baueVertrag()` `null`
   (`lib/helmut/verstehen-vertrag.js:36-48,116`). Der Verstehensaufruf reicht dann
   `cas: false` weiter (`lib/helmut/understanding.js:228`), und der Artikelkontext endet
   mit `cas-erforderlich` (`lib/helmut/artikelkontext-lauf.js:47-48`). Am 23.11.
   scheiterten daran 2.155 von 2.156 Analysen.
6. **Tageskontingent:** `HELMUT_ORIGINALABRUFE_TAG` gilt nur bei aktivem
   Quellenarbeitsfenster (`lib/helmut/artikelkontext-beschaffung.js:56-62`). Vor dem
   Redaktionsschluss sind außerdem nur **ein Viertel** der Grenze frei
   (`lib/helmut/quellen-arbeitsfenster.js:114-116`).

## 4 · Was das für 16 → 50 heißt

**Nicht der Hebel.** Der Betreiber hat am 30.11.2026 im Auftrag **16 → 50 freigegeben**;
umgesetzt wurde nichts. Es gibt keinen Verbrauch zu erhöhen (0 von 16), und vor dem
Redaktionsschluss wirkt die Erhöhung nur zu einem Viertel (16 → 4, 50 → 12). Zuerst
müssen die Stufen 1–5 im Worker stimmen; erst dann ist die Tagesgrenze überhaupt
erreichbar.

## 5 · Nicht verifiziert

Die aktuellen Werte der Worker-Umgebung (`/etc/helmut/worker.env`) sind hier **nicht**
geprüft. Der Zugang gelang aus diesem Arbeitsbereich nicht: der dokumentierte
SSH-Zugang wurde mit `Permission denied (publickey)` abgelehnt; ein älterer,
dokumentierter Host hat einen geänderten Hostkey. Eine Umgehung der Hostprüfung wurde
nicht versucht.

## 6 · Genau ein nächster Schritt

Im Worker lesend prüfen: `HELMUT_ARTIKELKONTEXT`, `HELMUT_SUCHWEGAUSZUEGE_HOSTS`,
`HELMUT_ANBIETER_STEUERUNG`, `HELMUT_VERSTEHEN_CAS`, `HELMUT_QUELLEN_ARBEITSFENSTER`
und die drei Zahlen. Erst danach ist die Ursache belegt und die kleinste Änderung
bestimmbar. Keine dieser Änderungen ist hier freigegeben.

Fertige Lese-Befehle und Auswertung: [Worker-Prüfung](worker-artikeltext-pruefung-20261130.md).
