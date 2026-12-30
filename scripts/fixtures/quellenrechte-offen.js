"use strict";
// Nur für Tests, die Abrufablauf und Quellenplan prüfen, nicht die Rechte. Der echte Netzabruf (`pruefeAbruf`) bleibt gesperrt.
// Rückgabe stellt die echte Rechteliste wieder her.
module.exports = function quellenrechteOffen() {
  const Q = require("../../lib/helmut/quellenrechte"), { recht, quelleGesperrt } = Q;
  Q.recht = () => ({ nutzung: "frei", grund: "Testfall", schluessel: "test" });
  Q.quelleGesperrt = () => null;
  return () => Object.assign(Q, { recht, quelleGesperrt });
};
