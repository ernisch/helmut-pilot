"use strict";
// Frühere Form einer Personenquelle: zwei Suchfeeds, aktuell und Dreimonatsarchiv.
// Nur für Tests alter Warteschlangeneinträge. Neue Pläne enthalten diese Adressen nicht mehr.
module.exports = function altesPersonenarchiv(id, fullName) {
  const feed = fenster => `https://news.google.com/rss/search?q=${encodeURIComponent(`"${fullName}" when:${fenster}`)}&hl=de&gl=DE&ceid=DE:de`;
  return { id: `${id}-news`, name: "Öffentliche Personennennungen", type: "person", category: "profil",
    url: `https://news.google.com/search?q=${encodeURIComponent(`"${fullName}" when:7d`)}`,
    rssUrl: feed("7d"), rssUrls: [feed("7d"), feed("3m")], crawlMethod: "rss", priority: 100 };
};
