"use strict";
// Jedes gespeicherte Paket wird beim Lesen einmal gegen die Rechteliste geprüft. Tests, die nur den Paketablauf prüfen,
// brauchen dafür Vorgänge, deren gelesene Quelle frei ist. Die Sperre selbst prüft quellenrechte-anzeige-test.js.
const { VERKNUEPFUNG } = require("../../lib/helmut/quellenrechte-anzeige");
module.exports = async ids => ids.map(id => {
  const url = "https://example.org/" + encodeURIComponent(id);
  return { id, vorgang_id: id.replace(/^ko-/, ""), ko_version: 1, source_document_count: 1,
    [VERKNUEPFUNG]: [{ raw_document_id: "rd-" + id, raw_documents: { id: "rd-" + id, url, canonical_url: url, source_id: "test" } }] };
});
