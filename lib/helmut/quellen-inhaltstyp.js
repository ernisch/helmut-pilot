"use strict";

// Die Überschrift und der paginierte Publikationspfad müssen dasselbe
// Verzeichnis bezeichnen. Artikelkennungen dürfen eine eigene Fassung tragen.
function istPaginierteSammlung(url, title) {
  if (typeof title !== "string") return false;
  const rubrik = /^(pressemitteilungen|pressemeldungen|presseinformationen)\b(?:\s*[-–|]\s*[^\r\n]+)?$/iu
    .exec(title.trim())?.[1]?.toLowerCase();
  if (!rubrik) return false;
  let ziel;
  try { ziel = new URL(url); } catch { return false; }
  if (!["https:", "http:"].includes(ziel.protocol) || ziel.username || ziel.password) return false;
  const pfad = ziel.pathname.replace(/\/$/u, "").toLowerCase();
  const parameter = [...ziel.searchParams];
  return pfad.endsWith("/" + rubrik) && parameter.length === 1
    && /^(?:p|page|seite|offset)$/iu.test(parameter[0][0]) && /^\d{1,6}$/u.test(parameter[0][1]);
}

// Nur eindeutige Formate erkennen. Dateinamen oder Themenwörter im Titel
// ersetzen keinen Originalbeleg und erteilen keine Abruffreigabe.
function zielOhneTextleser(url, env) {
  let ziel;
  try { ziel = new URL(url); } catch { return null; }
  const { pathname, hostname, searchParams } = ziel;
  if (/^(?:www\.)?bundestag\.de$/.test(hostname) && /^\/mediathek\/?$/.test(pathname)
    && /^\d+$/.test(searchParams.get("videoid") || "")
    || /^(?:www\.)?n-tv\.de$/.test(hostname) && /^\/mediathek\/videos\/[^/]+\/[^/]+-id\d+\.html$/i.test(pathname)
    || /^(?:www\.)?welt\.de$/.test(hostname) && /^\/podcasts\/[^/]+\/video[a-f0-9]{24}\//i.test(pathname)) return "inhalt-video";
  if (/\.pdf$/i.test(pathname)) {
    const pdf = require("./dip-volltext");
    if (!pdf.istErlaubt(url)) return "pdf-ohne-freigabe";
    return pdf.aktiv(env) ? null : "pdf-leser-inaktiv";
  }
  if (/\.(?:vtt|srt|ttml)$/i.test(pathname)) return "inhalt-transkript";
  if (/\.(?:mp3|m4a|aac|ogg|opus|wav)$/i.test(pathname)) return "inhalt-audio";
  if (/\.(?:mp4|webm|mov|m3u8)$/i.test(pathname)) return "inhalt-video";
  if (/\.(?:jpg|jpeg|png|gif|webp|avif|svg)$/i.test(pathname)) return "inhalt-bild";
  if (/\.(?:zip|tar|gz|7z|rar|exe|docx|xlsx|pptx)$/i.test(pathname)) return "dateiformat-nicht-unterstuetzt";
  return null;
}

function mimeBefund(value) {
  const mime = String(value || "").split(";", 1)[0].trim().toLowerCase();
  if (mime === "text/vtt" || mime === "application/ttml+xml" || mime === "application/x-subrip") return "inhalt-transkript";
  if (mime.startsWith("audio/")) return "inhalt-audio";
  if (mime.startsWith("video/")) return "inhalt-video";
  if (mime.startsWith("image/")) return "inhalt-bild";
  return null;
}

const kopfTypen = new Map([
  ["video", "inhalt-video"], ["video.other", "inhalt-video"], ["video.episode", "inhalt-video"],
  ["video.movie", "inhalt-video"], ["video.tv_show", "inhalt-video"],
  ["music.song", "inhalt-audio"], ["music.radio_station", "inhalt-audio"],
  ["podcast", "inhalt-podcast"], ["podcast.episode", "inhalt-podcast"],
  ["liveblog", "inhalt-liveticker"], ["gallery", "inhalt-bildergalerie"]
]);
function kopfBefund(metas) {
  const hauptformate = new Set();
  for (const meta of metas) {
    const key = (meta.property || meta.name || "").toLowerCase();
    const value = (meta.content || "").trim().toLowerCase();
    if (/^(?:robots|helmutbot)$/i.test(meta.name || "")
      && /(?:^|[\s,])(?:nosnippet|noai|noindex|max-snippet\s*:\s*0)(?:$|[\s,])/i.test(value)) return "original-metadaten-gesperrt";
    if (key === "article:content_tier" && ["locked", "metered"].includes(value)) return "bezahlschranke";
    if (key === "og:type") {
      const typ = value === "article" ? "artikel" : kopfTypen.get(value);
      if (typ) hauptformate.add(typ);
    }
  }
  if (hauptformate.size > 1) return "inhalt-format-widerspruch";
  const typ = hauptformate.values().next().value;
  return typ && typ !== "artikel" ? typ : null;
}

const schemaTypen = new Map([
  ["videoobject", "inhalt-video"], ["audioobject", "inhalt-audio"],
  ["podcastseries", "inhalt-podcast"], ["podcastepisode", "inhalt-podcast"],
  ["liveblogposting", "inhalt-liveticker"], ["imagegallery", "inhalt-bildergalerie"],
  ["advertisercontentarticle", "inhalt-werbung"]
]);
const schemaName = value => typeof value === "string" ? value.replace(/^https?:\/\/schema\.org\//i, "").toLowerCase() : "";
const schemaNamen = value => (Array.isArray(value) ? value : [value]).map(schemaName);
const istNichtFrei = value => value === false || typeof value === "string" && value.trim().toLowerCase() === "false";
function schemaBefund(data) {
  const teile = Array.isArray(data.hasPart) ? data.hasPart : [data.hasPart];
  if (istNichtFrei(data.isAccessibleForFree) || teile.some(teil => teil
    && schemaNamen(teil["@type"]).includes("webpageelement") && istNichtFrei(teil.isAccessibleForFree))) return "bezahlschranke";
  return schemaNamen(data["@type"]).map(typ => schemaTypen.get(typ)).find(Boolean) || null;
}

const istDauerhafteInhaltsluecke = reason => /^(?:bezahlschranke|original-metadaten-gesperrt|herausgeber-nicht-freigegeben|inhalt-(?:audio|video|podcast|transkript|liveticker|bild|bildergalerie|werbung|format-widerspruch)|pdf-ohne-freigabe|pdf-leser-inaktiv|dateiformat-nicht-unterstuetzt)$/.test(reason || "");

module.exports = { istPaginierteSammlung, zielOhneTextleser, mimeBefund, kopfBefund, schemaBefund, schemaName, istNichtFrei, istDauerhafteInhaltsluecke };
