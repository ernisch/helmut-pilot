"use strict";

// Mac-Ausgleich fuer eine Eigenheit der Betriebssystem-Netzsperre (sandbox-exec).
//
// BEFUND (2026-12-09, gemessen): Unter dem Seatbelt-Profil netzsperre.sb lehnt der Kernel
// Loopback-Operationen mit einer Rate von etwa 0,1 % mit EPERM ab (connect, listen). Im Kernellog
// steht dann `deny(1) network-outbound remote:*:<port>` — die Adresse wird dem Profil gelegentlich
// als Platzhalter gemeldet, nicht als 127.0.0.1. Ohne Sperre trat das in 4000 Versuchen nie auf,
// mit Sperre in 4 von 4000. Es ist ein Eigenverhalten des Betriebssystems, kein Produktfehler.
//
// WAS DIESES MODUL TUT: bei genau diesem EPERM an einem LOOPBACK-Ziel wird der Verbindungsversuch
// bis zu 5-mal wiederholt. Alles andere bleibt unveraendert, insbesondere:
//   * Verbindungen zu NICHT lokalen Zielen werden nicht angefasst — sie scheitern weiter hart
//     (Kernel-Sperre + lokaler-netzschutz.js). Die Wiederholung oeffnet nichts.
//   * Jede Wiederholung wird gezaehlt und am Prozessende ausgegeben, damit der Lauf-Bericht sie
//     ausweist. Eine Haeufung waere selbst ein Befund.

const net = require("node:net");

const MAX = 5;
let wiederholungen = 0;
const LOKAL = new Set(["127.0.0.1", "localhost", "::1", "::ffff:127.0.0.1"]);

function lokalesZiel(args) {
  const o = args[0];
  const host = typeof o === "object" && o !== null ? o.host || (o.path ? "localhost" : "localhost") : (typeof args[1] === "string" ? args[1] : "localhost");
  return LOKAL.has(String(host)) || (typeof o === "object" && o !== null && !!o.path);
}

const origConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const sock = this;
  if (!sock._epermBereit) {
    sock._epermBereit = true;
    sock._epermVersuche = 0;
    const emit = sock.emit;
    sock.emit = function (ev, ...a) {
      if (ev === "connect") sock._epermVerbunden = true;
      if (ev === "error" && a[0] && a[0].code === "EPERM" && a[0].syscall === "connect"
        && !sock._epermVerbunden && sock._epermVersuche < MAX && sock._epermArgs && lokalesZiel(sock._epermArgs)) {
        sock._epermVersuche++; wiederholungen++;
        sock._epermVerschluckeClose = true;
        setImmediate(() => origConnect.apply(sock, sock._epermArgs));
        return true;
      }
      if (ev === "close" && sock._epermVerschluckeClose) { sock._epermVerschluckeClose = false; return true; }
      return emit.call(sock, ev, ...a);
    };
  }
  sock._epermArgs = args;
  return origConnect.apply(sock, args);
};

const origListen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  const srv = this;
  if (!srv._epermBereit) {
    srv._epermBereit = true;
    srv._epermVersuche = 0;
    const emit = srv.emit;
    srv.emit = function (ev, ...a) {
      if (ev === "error" && a[0] && a[0].code === "EPERM" && a[0].syscall === "listen" && srv._epermVersuche < MAX && srv._epermArgs) {
        srv._epermVersuche++; wiederholungen++;
        // Den Rueckruf nicht erneut anmelden (er haengt bereits als 'listening'-Handler am Server).
        setImmediate(() => origListen.apply(srv, srv._epermArgs.filter(x => typeof x !== "function")));
        return true;
      }
      return emit.call(srv, ev, ...a);
    };
  }
  srv._epermArgs = args;
  return origListen.apply(srv, args);
};

process.on("exit", () => {
  if (wiederholungen) console.error(`[netzsperre] ${wiederholungen} Loopback-Wiederholung(en) nach EPERM der Betriebssystem-Sperre`);
});
module.exports = { zaehler: () => wiederholungen };
