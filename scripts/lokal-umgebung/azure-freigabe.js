"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { pruefeEndpunkt } = require("../../lib/helmut/azure-endpunkt");

// Beleg des produktiven Deploymentstandes. Bei Modellwechsel zuerst die
// Betriebsbelege und die lokale Freigabe gemeinsam erneuern.
const PRODUKTION = Object.freeze({ konto: "helmut-resource", modell: "gpt-5-mini",
  deployment: "gpt-5-mini-eu", version: "2025-08-07", region: "swedencentral", sku: "DataZoneStandard" });
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const ISO_MIT_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const ACCOUNT = /^\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[a-z0-9_.()-]+\/providers\/Microsoft\.CognitiveServices\/accounts\/([a-z0-9-]+)$/i;
const exakt = (o, keys) => o && typeof o === "object" && !Array.isArray(o)
  && Object.keys(o).sort().join() === [...keys].sort().join();
function fordere(ok, grund) { if (!ok) throw Error("azure-lokal-" + grund); }

function pruefeDeployment(d) {
  fordere(exakt(d, ["resourceId", "endpoint", "deploymentId", "model", "modelVersion", "location", "sku",
    "versionUpgradeOption", "provisioningState"]), "deploymentbeleg-fehlt");
  const konto = ACCOUNT.exec(d.resourceId || "")?.[1]?.toLowerCase();
  const deployment = typeof d.deploymentId === "string" && d.deploymentId.slice(d.resourceId?.length + "/deployments/".length);
  const endpoint = typeof d.endpoint === "string" ? d.endpoint.replace(/\/$/, "") : "";
  fordere(konto && ID.test(d.resourceId.split("/")[2].toLowerCase()) && /^[a-z0-9-]+$/.test(deployment)
    && d.deploymentId.toLowerCase() === `${d.resourceId}/deployments/${deployment}`.toLowerCase()
    && [`https://${konto}.openai.azure.com`, `https://${konto}.services.ai.azure.com`].includes(endpoint)
    && pruefeEndpunkt(endpoint).gueltig,
  "ressourcenbindung-ungueltig");
  fordere(d.model === PRODUKTION.modell && d.modelVersion === PRODUKTION.version
    && d.location === PRODUKTION.region && d.sku === PRODUKTION.sku
    && ["NoAutoUpgrade", "OnceNewDefaultVersionAvailable", "OnceCurrentVersionExpired"].includes(d.versionUpgradeOption)
    && d.provisioningState === "Succeeded", "modellstand-weicht-ab");
  return { konto, endpoint, deployment };
}

function pruefeFreigabe(f, { commit, arbeitsbereich, jetzt = Date.now() }) {
  fordere(exakt(f, ["version", "id", "commit", "arbeitsbereich", "zweck", "von", "bis", "abgeglichenAm",
    "maxAufrufe", "budgetMicroUsd", "produktion", "test"]) && f.version === 1 && ID.test(f.id)
    && f.zweck === "synthetischer-morgen" && /^[0-9a-f]{40}$/.test(f.commit) && f.commit === commit
    && f.arbeitsbereich === arbeitsbereich && path.isAbsolute(arbeitsbereich), "freigabe-ungueltig");
  const von = Date.parse(f.von), bis = Date.parse(f.bis);
  fordere(ISO_MIT_ZONE.test(f.von) && ISO_MIT_ZONE.test(f.bis) && Number.isFinite(von) && Number.isFinite(bis) && von <= jetzt && jetzt < bis
    && bis - von <= 2 * 60 * 60 * 1000, "freigabezeit-ungueltig");
  const abgeglichen = Date.parse(f.abgeglichenAm);
  fordere(ISO_MIT_ZONE.test(f.abgeglichenAm) && abgeglichen <= jetzt && abgeglichen >= jetzt - 15 * 60 * 1000,
    "azure-bestand-nicht-aktuell");
  fordere(Number.isSafeInteger(f.maxAufrufe) && f.maxAufrufe > 0 && f.maxAufrufe <= 12
    && Number.isSafeInteger(f.budgetMicroUsd) && f.budgetMicroUsd > 0 && f.budgetMicroUsd <= 2_000_000
    && Number.isSafeInteger(f.budgetMicroUsd / 1e6 * 1e6),
  "budget-ungueltig");
  const produktion = pruefeDeployment(f.produktion);
  const test = pruefeDeployment(f.test);
  fordere(produktion.konto === PRODUKTION.konto && produktion.deployment === PRODUKTION.deployment
    && f.produktion.versionUpgradeOption === "NoAutoUpgrade",
    "produktionsbeleg-weicht-ab");
  fordere(test.konto !== produktion.konto && test.konto !== "helmut-fixture"
    && f.test.resourceId.toLowerCase() !== f.produktion.resourceId.toLowerCase(), "testressource-nicht-getrennt");
  return { id: f.id, commit, testEndpoint: test.endpoint, model: produktion.deployment, bis,
    testDeployment: test.deployment, replyModel: `${PRODUKTION.modell}-${PRODUKTION.version}`,
    maxAufrufe: f.maxAufrufe, budgetMicroUsd: f.budgetMicroUsd };
}

function leseFreigabe(datei, bindung) {
  fordere(typeof datei === "string" && path.isAbsolute(datei)
    && fs.realpathSync(datei) === datei
    && !datei.startsWith(bindung.arbeitsbereich + path.sep), "freigabedatei-ungueltig");
  const fd = fs.openSync(datei, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const stat = fs.fstatSync(fd);
    fordere(stat.isFile() && stat.uid === process.getuid() && (stat.mode & 0o077) === 0 && stat.nlink === 1
      && stat.size <= 16_384, "freigabedatei-nicht-privat");
    const raw = fs.readFileSync(fd, "utf8");
    let daten;
    try { daten = JSON.parse(raw); } catch { throw Error("azure-lokal-freigabe-ungueltig"); }
    const freigabe = pruefeFreigabe(daten, bindung);
    return { ...freigabe, hash: createHash("sha256").update(raw).digest("hex"),
      journal: path.join(bindung.arbeitsbereich, ".helmut-lokal", "azure-freigaben", `${freigabe.id}.jsonl`) };
  } finally { fs.closeSync(fd); }
}

module.exports = { PRODUKTION, pruefeFreigabe, leseFreigabe };
