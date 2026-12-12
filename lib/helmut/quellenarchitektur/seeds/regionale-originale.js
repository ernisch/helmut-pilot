"use strict";

const BUND_EINTEILUNG = "https://bundeswahlleiterin.de/bundestagswahlen/2025/wahlkreiseinteilung";
const BERLIN_EINTEILUNG = "https://www.berlin.de/wahlen/wahlen/berliner-wahlen-2026/wahlgebietseinteilung/artikel.1600253.php";
const BERLIN_DATENSATZ = "https://daten.berlin.de/datensaetze/geometrien-der-wahlkreise-fur-die-wahl-zum-20-abgeordnetenhaus-von-berlin-2026";
const BERLIN_WAHLERGEBNISSE = "https://www.wahlen-berlin.de/wahlen/BE2026/Afspraes/AGH";
const BRANDENBURG_EINTEILUNG = "https://wahlen.brandenburg.de/wahlen/de/landtagswahl/aktuelle-informationen/~mais2redc846681de";
const BRANDENBURG_WAHLERGEBNISSE = "https://wahlergebnisse.brandenburg.de/12/500/20240922/landtagswahl_land";

// Die amtlichen Länderkennungen der Wahlkreis-Originale sind nicht die Reihenfolge
// der Wahlkreisnummern. Nur Nummern innerhalb des betreffenden Landes sind bindbar.
const BUND_LAENDER = Object.freeze({
  "schleswig-holstein": [1, 1, 11], "mecklenburg-vorpommern": [13, 12, 17],
  hamburg: [2, 18, 23], niedersachsen: [3, 24, 53], bremen: [4, 54, 55],
  brandenburg: [12, 56, 65], "sachsen-anhalt": [15, 66, 73], berlin: [11, 74, 85],
  "nordrhein-westfalen": [5, 86, 149], sachsen: [14, 150, 165], hessen: [6, 166, 187],
  thueringen: [16, 188, 195], "rheinland-pfalz": [7, 196, 210], bayern: [9, 211, 257],
  "baden-wuerttemberg": [8, 258, 295], saarland: [10, 296, 299]
});

const BUND_WAHLKREISNAMEN = Object.freeze({
  7: "Pinneberg", 37: "Lüchow-Dannenberg – Lüneburg", 49: "Salzgitter – Wolfenbüttel",
  56: "Prignitz – Ostprignitz-Ruppin – Havelland I", 57: "Uckermark – Barnim I",
  58: "Oberhavel – Havelland II", 59: "Märkisch-Oderland – Barnim II",
  60: "Brandenburg an der Havel – Potsdam-Mittelmark I – Havelland III – Teltow-Fläming I",
  61: "Potsdam – Potsdam-Mittelmark II – Teltow-Fläming II", 62: "Dahme-Spreewald – Teltow-Fläming III",
  63: "Frankfurt (Oder) – Oder-Spree", 64: "Cottbus – Spree-Neiße", 65: "Elbe-Elster – Oberspreewald-Lausitz",
  74: "Berlin-Mitte", 75: "Berlin-Pankow", 76: "Berlin-Reinickendorf",
  77: "Berlin-Spandau – Charlottenburg Nord", 78: "Berlin-Steglitz-Zehlendorf",
  79: "Berlin-Charlottenburg-Wilmersdorf", 80: "Berlin-Tempelhof-Schöneberg", 81: "Berlin-Neukölln",
  82: "Berlin-Friedrichshain-Kreuzberg – Prenzlauer Berg Ost", 83: "Berlin-Treptow-Köpenick",
  84: "Berlin-Marzahn-Hellersdorf", 85: "Berlin-Lichtenberg", 151: "Leipzig I", 152: "Leipzig II",
  246: "Aschaffenburg"
});

// Amtliche Bezirksreihenfolge und je Bezirk zugeteilte Abgeordnetenhauswahlkreise WP20.
const BERLIN_BEZIRKE = Object.freeze([
  ["Mitte", 7], ["Friedrichshain-Kreuzberg", 5], ["Pankow", 9], ["Charlottenburg-Wilmersdorf", 7],
  ["Spandau", 5], ["Steglitz-Zehlendorf", 7], ["Tempelhof-Schöneberg", 7], ["Neukölln", 6],
  ["Treptow-Köpenick", 7], ["Marzahn-Hellersdorf", 6], ["Lichtenberg", 6], ["Reinickendorf", 6]
]);

// Katalogeintrag und direkt ausgewiesener OParl-Systemkopf des jeweiligen Bezirks.
// Nur Nachweis/Originalverweis: die Artikelebene der Sitzungsdienste ist separat zu prüfen.
const BERLIN_BVV_ORIGINALE = Object.freeze({
  Mitte: ["schnittstelle-zum-informationssystem-der-bvv-berlin-mitte", "mitte"],
  "Friedrichshain-Kreuzberg": ["schnittstelle-zum-informationssystem-der-bvv-friedrichshain-kreuzberg", "friedrichshain-kreuzberg"],
  Pankow: ["schnittstelle-zum-informationssystem-der-bvv-pankow-von-berlin", "pankow"],
  "Charlottenburg-Wilmersdorf": ["bvv-charlottenburg-wilmersdorf", "charlottenburg-wilmersdorf"],
  "Steglitz-Zehlendorf": ["schnittstelle-zum-informationssystem-der-bvv-steglitz-zehlendorf", "steglitz-zehlendorf"],
  "Tempelhof-Schöneberg": ["schnittstelle-zum-informationssystem-der-bvv-tempelhof-schoneberg", "tempelhof-schoeneberg"],
  "Neukölln": ["schnittstelle-zum-informationssystem-der-bvv-neukolln", "neukoelln"],
  "Treptow-Köpenick": ["schnittstelle-zum-informationssystem-der-bvv-treptow-kopenick", "treptow-koepenick"],
  Lichtenberg: ["schnittstelle-zum-informationssystem-der-bvv-lichtenberg-von-berlin", "lichtenberg"],
  Reinickendorf: ["schnittstelle-zum-informationssystem-der-bvv-reinickendorf", "reinickendorf"]
});

// Amtliche Wahlkreiseinteilung für die 8. Wahlperiode (BRANDENBURG_EINTEILUNG).
const BRANDENBURG_WAHLKREISNAMEN = Object.freeze({
  1: "Prignitz I", 2: "Prignitz II / Ostprignitz-Ruppin II", 3: "Ostprignitz-Ruppin I",
  4: "Ostprignitz-Ruppin III / Havelland III", 5: "Havelland I", 6: "Havelland II",
  7: "Oberhavel I", 8: "Oberhavel II", 9: "Oberhavel III",
  10: "Uckermark III / Oberhavel IV", 11: "Uckermark I", 12: "Uckermark II",
  13: "Barnim I", 14: "Barnim II", 15: "Barnim III",
  16: "Brandenburg an der Havel I / Potsdam-Mittelmark I", 17: "Brandenburg an der Havel II",
  18: "Potsdam-Mittelmark II", 19: "Potsdam-Mittelmark III / Potsdam III", 20: "Potsdam-Mittelmark IV",
  21: "Potsdam I", 22: "Potsdam II",
  23: "Teltow-Fläming I", 24: "Teltow-Fläming II", 25: "Teltow-Fläming III",
  26: "Dahme-Spreewald I", 27: "Dahme-Spreewald II / Oder-Spree I", 28: "Dahme-Spreewald III",
  29: "Oder-Spree II", 30: "Oder-Spree III",
  31: "Märkisch-Oderland I / Oder-Spree IV", 32: "Märkisch-Oderland II",
  33: "Märkisch-Oderland III", 34: "Märkisch-Oderland IV", 35: "Frankfurt (Oder)",
  36: "Elbe-Elster I", 37: "Elbe-Elster II", 38: "Oberspreewald-Lausitz I",
  39: "Oberspreewald-Lausitz II / Spree-Neiße IV", 40: "Oberspreewald-Lausitz III / Spree-Neiße III",
  41: "Spree-Neiße I", 42: "Spree-Neiße II",
  43: "Cottbus I", 44: "Cottbus II"
});

module.exports = {
  BUND_EINTEILUNG, BUND_LAENDER, BUND_WAHLKREISNAMEN,
  BERLIN_EINTEILUNG, BERLIN_DATENSATZ, BERLIN_WAHLERGEBNISSE, BERLIN_BEZIRKE, BERLIN_BVV_ORIGINALE,
  BRANDENBURG_EINTEILUNG, BRANDENBURG_WAHLERGEBNISSE, BRANDENBURG_WAHLKREISNAMEN
};
