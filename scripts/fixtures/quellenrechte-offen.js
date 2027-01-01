"use strict";
// Nur für Tests, die Abrufablauf und Quellenplan prüfen, nicht die Rechte. Der echte Netzabruf (`pruefeAbruf`) bleibt gesperrt.
// Rückgabe stellt die echte Rechteliste wieder her.
// `simuliertesNetz` öffnet auch den Abruf und die Feedtexte. Das ist nur dem Quellenprüfstand erlaubt: Dort beantwortet ein
// lokaler Ersatz jede Anfrage, und die Netzsperre des Betriebssystems lässt nichts nach außen.
// `darfLiefern` bleibt immer echt: Pflichtbereiche bestimmt auch im Prüfstand die wirkliche Rechteliste.
module.exports = function quellenrechteOffen({ simuliertesNetz = false } = {}) {
  const Q = require("../../lib/helmut/quellenrechte"), { recht, quelleGesperrt, pruefeAbruf, nurTitel } = Q;
  if (simuliertesNetz) {
    if (process.env.HELMUT_LOKALER_SCHUTZ !== "aktiv") throw new Error("Simuliertes Netz nur unter scripts/lokal.js");
    Q.pruefeAbruf = () => Q.recht();
    Q.nurTitel = () => false;
  }
  Q.recht = () => ({ nutzung: "frei", grund: "Testfall", schluessel: "test" });
  Q.quelleGesperrt = () => null;
  return () => Object.assign(Q, { recht, quelleGesperrt, pruefeAbruf, nurTitel });
};
