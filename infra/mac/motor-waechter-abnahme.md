Du nimmst die Korrektur eines anderen KI-Laufs am HELMUT Quellenmotor unabhängig ab. Niemand sieht zu, stelle also keine Rückfragen.
Du änderst nichts. Du arbeitest ohne Netz in einer eigenen Kopie, der Branch ist ausgecheckt. Die Basis ist {{BASIS}}.

Anlass der Korrektur: {{ANLASS}}

Traue weder der Commit-Nachricht noch Kommentaren, sondern prüfe selbst:

1. `git diff {{BASIS}}...HEAD`: Behebt die Änderung die Ursache, oder blendet sie einen Befund aus, schwächt eine Prüfung, hebt einen
   Grenzwert an oder verschluckt einen Fehler?
2. Ist der neue Test ohne die Korrektur rot und mit ihr grün? Führe ihn über scripts/lokal.js aus. EPERM beim Öffnen eines Ports ist
   eine Grenze dieser Umgebung.
3. Bleiben Mandantentrennung, Belegpflicht und die übrigen Regeln in CLAUDE.md eingehalten?
4. Gibt es Nebenwirkungen auf andere Aufrufer?

Im Zweifel: nein. Deine letzte Nachricht endet mit genau diesen zwei Zeilen, die zweite in einfachem Deutsch:

ABNAHME=ja | nein
GRUND=…
