const wartung = require("./release-wartung");
const kommunikationsriegel = require("./kommunikationsriegel");
const crypto = require("crypto");
const {
  getPushEventByDedupeKey,
  getPushSubscriptions,
  removePushSubscription,
  recordPushSkipEvent,
  reservePushEvent,
  completePushEvent
} = require("./storage");
const { getNotificationSettings, kontenMitZugang } = require("./accounts");
const { authMode } = require("./auth");

const PUSH_TYPE_TO_CATEGORY = {
  daily_briefing_ready: "briefing",
  new_mention: "radar",
  risk_detected: "crisis",
  opportunity_detected: "opportunity",
  reaction_recommended: "statement"
};

async function shouldSendNotification(politicianId, category) {
  if (!category) return true;
  try {
    const settings = await getNotificationSettings(politicianId);
    return settings[category] !== false;
  } catch {
    return true;
  }
}

function isPushConfigured() {
  return Boolean(publicVapidKey() && privateVapidKey() && vapidSubject());
}

function publicVapidKey() {
  return String(process.env.VAPID_PUBLIC_KEY || process.env.HELMUT_VAPID_PUBLIC_KEY || "").trim();
}

function privateVapidKey() {
  return String(process.env.VAPID_PRIVATE_KEY || process.env.HELMUT_VAPID_PRIVATE_KEY || "").trim();
}

function vapidSubject() {
  return String(process.env.VAPID_SUBJECT || process.env.HELMUT_VAPID_SUBJECT || "mailto:kontakt@nohut.de").trim();
}

function pushStatus() {
  return {
    enabled: isPushConfigured(),
    publicKey: publicVapidKey(),
    subjectConfigured: Boolean(vapidSubject()),
    reason: isPushConfigured() ? "" : "VAPID_PUBLIC_KEY und VAPID_PRIVATE_KEY fehlen."
  };
}

// Klickziel eines Mandats-Pushes: relative App-Adresse mit Mandatskennung
// (und optional Ansicht). Die App prueft die Freigabe erneut gegen die
// erlaubten Profile; die Kennung ist keine Autorisierung.
function mandatsZiel(politicianId, view = null) {
  const params = new URLSearchParams();
  const id = String(politicianId || "").trim();
  if (id) params.set("politicianId", id);
  if (view) params.set("view", view);
  const query = params.toString();
  return `/${query ? `?${query}` : ""}`;
}

async function sendBriefingReadyPush(briefing, profile = {}) {
  return sendSmartBriefingPush(briefing, profile);
}

async function sendSmartBriefingPush(briefing, profile = {}) {
  const politicianId = profile.id || briefing?.politicianId || null;
  // KEIN stiller Personen-Fallback: ohne echte Mandats-/Account-id wird NIE auf ein
  // fremdes Mandat/Demo-Profil geroutet, sondern sauber uebersprungen.
  if (!politicianId || !String(politicianId).trim()) {
    return { ok: true, skipped: true, reason: "Kein gültiges Mandat/Account für Push (keine profile.id/politicianId)." };
  }
  // PRODUKTWAHRHEIT (Audit-Fix 2026-07): Der Morgen-Push behauptete auch bei
  // leerem/fehlgeschlagenem Briefing "Dein Morgenbriefing steht bereit ...
  // Prioritaeten aktualisiert". Ohne echten Inhalt wird jetzt sauber
  // uebersprungen — lieber kein Push als ein falsches Versprechen.
  const hasContent = Boolean(briefing && briefing.available !== false && (
    briefing.themeOfDay
    || (Array.isArray(briefing.personalizedRecommendations) && briefing.personalizedRecommendations.length)
    || (Array.isArray(briefing.items) && briefing.items.length)
    || (Array.isArray(briefing.situationalBriefing) && briefing.situationalBriefing.length)
  ));
  if (!hasContent) {
    return { ok: true, skipped: true, reason: `Kein inhaltliches Briefing (${(briefing && briefing.reason) || "leer"}) — Push wuerde faelschlich Aktualisierung behaupten.` };
  }
  const push = bestBriefingPush(briefing, profile);
  const category = PUSH_TYPE_TO_CATEGORY[push.type] || null;
  if (category && !await shouldSendNotification(politicianId, category)) {
    return { ok: true, skipped: true, reason: `Nutzer hat '${category}'-Benachrichtigungen deaktiviert.` };
  }
  return sendPushToPolitician(politicianId, {
    ...push,
    url: push.url || mandatsZiel(politicianId, "helmut"),
    tag: `${push.type}-${politicianId}-${berlinDateKey(new Date())}`
  }, {
    dedupeKey: `briefing-push:${politicianId}:${berlinDateKey(new Date())}:${push.type}:${stableKey(push.relatedId || push.title || push.body)}`
  });
}

async function sendLageChangePush(lageCheck = {}, profile = {}) {
  const politicianId = profile.id || lageCheck.politicianId || null;
  // KEIN stiller Personen-Fallback: ohne echte Mandats-/Account-id sauber ueberspringen,
  // niemals auf ein fremdes Mandat/Demo-Profil routen.
  if (!politicianId || !String(politicianId).trim()) {
    return { ok: true, skipped: true, reason: "Kein gültiges Mandat/Account für Push (keine profile.id/politicianId)." };
  }
  if (lageCheck.status !== "changed" || !lageCheck.topChange?.title) {
    return { ok: true, skipped: true, reason: "Keine neue Lage mit Push-Relevanz." };
  }
  if (!await shouldSendNotification(politicianId, "lage")) {
    return { ok: true, skipped: true, reason: "Nutzer hat 'lage'-Benachrichtigungen deaktiviert." };
  }
  const title = "Neue Lage erkannt.";
  const body = `${lageCheck.topChange.title}: Helmut hat Ihre Priorität neu geprüft.`;
  return sendPushToPolitician(politicianId, {
    type: "reaction_recommended",
    title,
    body: truncatePushBody(body),
    url: "/",
    tag: `lage-change-${politicianId}-${stableKey(lageCheck.topChange.url || lageCheck.topChange.title)}`
  }, {
    dedupeKey: `lage-change:${politicianId}:${berlinDateKey(new Date())}:${stableKey(lageCheck.topChange.url || lageCheck.topChange.title)}`
  });
}

function bestBriefingPush(briefing = {}, profile = {}) {
  const recommendations = Array.isArray(briefing.personalizedRecommendations) ? briefing.personalizedRecommendations : [];
  const notifications = Array.isArray(briefing.notifications) ? briefing.notifications : [];
  const mentions = Array.isArray(briefing.personMentions) ? briefing.personMentions : [];
  const highReaction = recommendations.find((item) => Number(item.relevance_score || item.finalScore || 0) >= 80);
  if (highReaction) {
    return {
      type: "reaction_recommended",
      title: "Reaktion empfohlen.",
      body: truncatePushBody(`${highReaction.title}: ${highReaction.recommended_action || highReaction.summary || "Helmut empfiehlt eine kurze Linie vorzubereiten."}`),
      relatedId: highReaction.id
    };
  }

  const freshMention = mentions.find((item) => isFresh(item));
  if (freshMention) {
    return {
      type: "new_mention",
      title: "Neue Erwähnung über Sie.",
      body: truncatePushBody(`${freshMention.sourceName || "Quelle"}: ${freshMention.title || "Sie wurden erwähnt."}`),
      relatedId: freshMention.id || freshMention.url
    };
  }

  const urgentMeeting = notifications.find((item) => ["meeting_starts_soon", "meeting_prep_ready"].includes(item.type) && item.priority === "high");
  if (urgentMeeting) {
    return {
      type: urgentMeeting.type,
      title: urgentMeeting.title || "Terminvorbereitung bereit.",
      body: truncatePushBody(urgentMeeting.message || "Helmut hat Gesprächspunkte vorbereitet."),
      relatedId: urgentMeeting.id
    };
  }

  const risk = notifications.find((item) => item.type === "risk_detected" && item.priority === "high");
  if (risk) {
    return {
      type: "risk_detected",
      title: risk.title || "Risiko erkannt.",
      body: truncatePushBody(risk.message || "Helmut sieht ein politisches Risiko."),
      relatedId: risk.id
    };
  }

  const opportunity = notifications.find((item) => item.type === "opportunity_detected");
  if (opportunity) {
    return {
      type: "opportunity_detected",
      title: opportunity.title || "Chance erkannt.",
      body: truncatePushBody(opportunity.message || "Helmut sieht politischen Spielraum."),
      relatedId: opportunity.id
    };
  }

  const top = briefing.themeOfDay || recommendations[0] || briefing.items?.[0] || briefing.situationalBriefing?.[0] || null;
  return {
    type: "daily_briefing_ready",
    title: "Ihr Morgenbriefing steht bereit.",
    body: truncatePushBody(top?.title
      ? `Heute zählt: ${top.title}.`
      : "Helmut hat die Lage geprüft. Ihre Prioritäten sind aktualisiert."),
    relatedId: top?.id || top?.signalId || top?.title || profile.id
  };
}

async function sendPushToPolitician(politicianId, payload, options = {}) {
  // KOMMUNIKATIONSRIEGEL ZUERST — vor der Konfigurationspruefung (s. o.).
  const riegel = kommunikationsriegel.pruefe(
    { kanal: "push", kennung: politicianId },
    options.env || process.env
  );
  if (!riegel.erlaubt) {
    return { ok: false, skipped: true, gesperrt: true, reason: riegel.grund, riegel };
  }
  if (!isPushConfigured()) {
    return { ok: false, skipped: true, reason: "Push ist nicht konfiguriert." };
  }
  let existing = null;
  if (options.dedupeKey) {
    existing = await getPushEventByDedupeKey(politicianId, options.dedupeKey);
    if (existing) {
      // Eine versuchte, aber nicht bestaetigte Sendung ist kein Erfolg. Der
      // Dedupe-Schluessel verhindert weiterhin einen zweiten Sendeversuch;
      // die Antwort darf ihn aber nicht als "versendet" ausweisen.
      const delivered = Number(existing.delivered) > 0;
      if (delivered || Number(existing.failed) > 0 || existing.skipped !== true) {
        return { ok: delivered, skipped: true,
          reason: delivered ? "Push wurde bereits versendet."
            : "Push-Versand wurde bereits versucht, aber nicht bestaetigt.", event: existing };
      }
    }
  }
  const abos = await getPushSubscriptions(politicianId);
  // Ein Gerät bekommt nur Nachrichten, solange sein Konto das Mandat sehen darf. Ohne Kontokennung ist das
  // nicht prüfbar: Solche älteren Abos ruhen, bis das Gerät die Mitteilungen erneut einschaltet.
  const mitKonten = authMode();
  const berechtigt = mitKonten && abos.length ? await kontenMitZugang(politicianId) : null;
  const subscriptions = mitKonten ? abos.filter((abo) => abo.userId && berechtigt.has(abo.userId)) : abos;
  const ohneAbo = abos.some((abo) => !abo.userId) && mitKonten
    ? "Mitteilungen bitte auf dem Gerät erneut einschalten." : "Keine Push-Abonnements vorhanden.";
  if (!subscriptions.length) {
    let skipBeleg;
    try {
      skipBeleg = await recordPushSkipEvent({
        politicianId,
        dedupeKey: options.dedupeKey || "",
        type: payload.type || "push",
        title: payload.title,
        body: payload.body,
        reason: ohneAbo
      });
    } catch (error) {
      return { ok: false, skipped: true, reason: "push-skip-nicht-persistiert",
        grund: error?.code || "persistenzfehler" };
    }
    const event = skipBeleg.event;
    const delivered = Number(event?.delivered) > 0;
    if (delivered || Number(event?.failed) > 0 || event?.skipped !== true)
      return { ok: delivered, skipped: true,
        reason: delivered ? "Push wurde bereits versendet."
          : "Push-Versand wurde bereits versucht, aber nicht bestaetigt.", event };
    return { ok: true, skipped: true, reason: event.reason || ohneAbo, event };
  }

  // Den Versuch VOR dem Netzaufruf atomar und dauerhaft reservieren. Damit
  // kann ein spaeterer Aufruf (auch nach Neustart oder Teilfehler) dieselbe
  // Nachricht nicht erneut senden. Ein bestehender reiner Skip ohne Abo wird
  // dabei in denselben Versuchsbeleg ueberfuehrt.
  let reservierung;
  try {
    reservierung = await reservePushEvent({
      politicianId,
      dedupeKey: options.dedupeKey || "",
      type: payload.type || "push",
      title: payload.title,
      body: payload.body
    });
  } catch (error) {
    return { ok: false, skipped: true, reason: "push-versuch-nicht-reserviert",
      grund: error?.code || "persistenzfehler" };
  }
  if (!reservierung.ok) {
    const vorhanden = reservierung.event;
    const delivered = Number(vorhanden?.delivered) > 0;
    return { ok: delivered, skipped: true,
      reason: delivered ? "Push wurde bereits versendet."
        : "Push-Versand wurde bereits versucht, aber nicht bestaetigt.", event: vorhanden };
  }
  const versuchsbeleg = reservierung.event;

  const results = [];
  for (const subscriptionEntry of subscriptions) {
    const result = await sendPush(subscriptionEntry.subscription, payload, {
      kennung: politicianId,
      env: options.env || process.env
    }).catch((error) => ({
      ok: false,
      status: 0,
      error: error.message
    }));
    let cleanupError = "";
    if ([404, 410].includes(result.status)) {
      // Ein Bereinigungsfehler (z. B. CAS-Konflikt durch paralleles
      // Abo-Update) darf die uebrigen Abos nicht abbrechen. Er wird am
      // Ergebnis des betroffenen Abos festgehalten; der Versuch wird danach
      // mit den tatsaechlichen Transportergebnissen abgeschlossen.
      try {
        await removePushSubscription(politicianId, subscriptionEntry.endpoint);
      } catch (error) {
        cleanupError = error?.code || error?.message || "abo-nicht-entfernt";
      }
    }
    results.push({
      endpoint: subscriptionEntry.endpoint,
      ...result,
      ...(cleanupError ? { cleanupError } : {})
    });
  }

  let event;
  try {
    event = await completePushEvent(politicianId, versuchsbeleg.id, {
      delivered: results.filter((result) => result.ok).length,
      failed: results.filter((result) => !result.ok).length,
      skipped: false,
      reserved: false,
      reason: "",
      results: results.map((result) => ({
        ok: result.ok,
        status: result.status,
        error: result.error || "",
        ...(result.cleanupError ? { cleanupError: result.cleanupError } : {})
      }))
    });
  } catch (error) {
    // Der Versand kann angenommen sein, die Zustellquittung ist aber nicht
    // persistiert. Kein Erfolg aus dem Speicher behaupten: der Versuchsbeleg
    // bleibt stehen und blockiert einen erneuten Netzaufruf.
    return { ok: false, skipped: false, reason: "push-quittung-nicht-persistiert",
      grund: error?.code || "persistenzfehler", transportOk: results.some((result) => result.ok),
      event: versuchsbeleg, results };
  }

  return {
    ok: results.some((result) => result.ok),
    event,
    results
  };
}

const PUSH_PERSISTENZ_FEHLER = new Set([
  "push-quittung-nicht-persistiert",
  "push-versuch-nicht-reserviert",
  "push-skip-nicht-persistiert"
]);

// Neue Speicher-/Persistenzfehler des Push-Versands sind kein stiller Skip:
// Aufrufer (Morgen-Cron, Test-Push) muessen sie als Fehlschlag ausweisen.
function istPushPersistenzfehler(result) {
  return Boolean(result && result.ok === false && PUSH_PERSISTENZ_FEHLER.has(result.reason));
}

// KORREKTUR 02.09. (adversarialer Review): die zweite Lage prueft jetzt MIT der
// Mandatskennung. Vorher fragte sie nur nach dem Endpunkt — ein echter
// FCM-/Mozilla-Endpunkt traegt aber kein Synthetik-Signal, ergab also
// BEFUND_REAL und war im Standardmodus erlaubt. Damit war die Zusage des
// Kommentars ("auch ein Aufrufer, der sendPushToPolitician umgeht, kommt hier
// nicht am Riegel vorbei") fuer genau den Fall falsch, fuer den sie gedacht war:
// ein synthetisches Profil mit einem echten Push-Abo.
//
// FAIL CLOSED, ABER NICHT RUECKWIRKEND STRENGER: fehlt die Kennung, bleibt es
// bei der Endpunktpruefung von bisher — ein direkter Aufrufer ohne Kennung
// verhaelt sich unveraendert. Der produktive Weg (sendPushToPolitician) reicht
// die Kennung seit diesem Sprint durch und wird damit strikt geprueft.
async function sendPush(subscription, payload, opts = {}) {
  const endpoint = String(subscription?.endpoint || "");
  if (!endpoint) throw new Error("Push endpoint missing");
  const riegelEndpunkt = kommunikationsriegel.pruefe(
    { kanal: "push", ziel: endpoint, ...(opts.kennung ? { kennung: opts.kennung } : {}) },
    opts.env || process.env
  );
  if (!riegelEndpunkt.erlaubt) {
    return { ok: false, gesperrt: true, status: 0, reason: riegelEndpunkt.grund, riegel: riegelEndpunkt };
  }
  const encrypted = encryptPayload(subscription, JSON.stringify({
    title: payload.title || "Helmut",
    body: payload.body || "",
    url: payload.url || "/",
    tag: payload.tag || payload.type || "helmut-update",
    type: payload.type || "update"
  }));
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: vapidAuthorization(endpoint),
      TTL: String(payload.ttl || 60 * 60 * 6),
      Urgency: payload.urgency || "normal",
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream"
    },
    body: encrypted
  }).catch(error => {
    wartung.wirkungUnklar("push-antwort");
    throw error;
  });
  if (response.status >= 500 || response.status === 408) wartung.wirkungUnklar("push-antwort");
  return {
    ok: response.ok,
    status: response.status,
    error: response.ok ? "" : await response.text().catch(() => response.statusText)
  };
}

function encryptPayload(subscription, payloadText) {
  const userPublicKey = base64UrlToBuffer(subscription.keys?.p256dh);
  const authSecret = base64UrlToBuffer(subscription.keys?.auth);
  if (!userPublicKey.length || !authSecret.length) throw new Error("Push subscription keys missing");

  const local = crypto.createECDH("prime256v1");
  local.generateKeys();
  const localPublicKey = local.getPublicKey();
  const sharedSecret = local.computeSecret(userPublicKey);
  const salt = crypto.randomBytes(16);
  const context = Buffer.concat([
    Buffer.from("WebPush: info\0"),
    userPublicKey,
    localPublicKey
  ]);
  const ikm = hkdfExpand(hkdfExtract(authSecret, sharedSecret), context, 32);
  const prk = hkdfExtract(salt, ikm);
  const cek = hkdfExpand(prk, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdfExpand(prk, Buffer.from("Content-Encoding: nonce\0"), 12);
  const plaintext = Buffer.concat([Buffer.from(payloadText), Buffer.from([2])]);
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(localPublicKey.length, 20);
  return Buffer.concat([header, localPublicKey, ciphertext]);
}

function vapidAuthorization(endpoint) {
  const audience = new URL(endpoint).origin;
  const jwt = vapidJwt(audience);
  return `vapid t=${jwt}, k=${publicVapidKey()}`;
}

function vapidJwt(audience) {
  const header = base64UrlJson({ typ: "JWT", alg: "ES256" });
  const payload = base64UrlJson({
    aud: audience,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
    sub: vapidSubject()
  });
  const input = `${header}.${payload}`;
  const signature = crypto.sign("sha256", Buffer.from(input), {
    key: vapidPrivateKeyObject(),
    dsaEncoding: "ieee-p1363"
  });
  return `${input}.${base64Url(signature)}`;
}

function vapidPrivateKeyObject() {
  const privateKey = privateVapidKey();
  if (privateKey.startsWith("-----BEGIN")) return crypto.createPrivateKey(privateKey);
  const publicKey = base64UrlToBuffer(publicVapidKey());
  if (publicKey.length !== 65 || publicKey[0] !== 4) throw new Error("VAPID_PUBLIC_KEY muss ein unkomprimierter P-256 Public Key sein.");
  return crypto.createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: base64Url(publicKey.subarray(1, 33)),
      y: base64Url(publicKey.subarray(33, 65)),
      d: privateKey
    },
    format: "jwk"
  });
}

function hkdfExtract(salt, ikm) {
  return crypto.createHmac("sha256", salt).update(ikm).digest();
}

function hkdfExpand(prk, info, length) {
  const blocks = [];
  let previous = Buffer.alloc(0);
  let counter = 1;
  while (Buffer.concat(blocks).length < length) {
    previous = crypto.createHmac("sha256", prk)
      .update(previous)
      .update(info)
      .update(Buffer.from([counter]))
      .digest();
    blocks.push(previous);
    counter += 1;
  }
  return Buffer.concat(blocks).subarray(0, length);
}

function base64UrlJson(value) {
  return base64Url(Buffer.from(JSON.stringify(value)));
}

function base64Url(buffer) {
  return Buffer.from(buffer).toString("base64url");
}

function base64UrlToBuffer(value) {
  if (!value) return Buffer.alloc(0);
  return Buffer.from(String(value), "base64url");
}

function berlinDateKey(date) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

function isFresh(item = {}, hours = 24) {
  const date = new Date(item.retrievedAt || item.createdAt || item.created_at || item.updatedAt || item.updated_at || item.publishedAt || "");
  if (Number.isNaN(date.getTime())) return false;
  return Date.now() - date.getTime() <= hours * 60 * 60 * 1000;
}

function truncatePushBody(value, maxLength = 145) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).replace(/\s+\S*$/, "")}.`;
}

function stableKey(value) {
  return crypto.createHash("sha1").update(String(value || "push")).digest("hex").slice(0, 16);
}

module.exports = {
  isPushConfigured,
  pushStatus,
  publicVapidKey,
  shouldSendNotification,
  sendBriefingReadyPush,
  sendSmartBriefingPush,
  sendLageChangePush,
  sendPushToPolitician,
  istPushPersistenzfehler,
  // Exportiert, damit der Riegel an der Netzgrenze selbst pruefbar ist
  // (scripts/kommunikationsriegel-test.js §F2). Intern unveraendert genutzt.
  sendPush
};
