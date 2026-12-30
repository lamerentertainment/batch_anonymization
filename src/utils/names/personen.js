// Kopie aus krg-praejudizen/src/pruefung/personen.js: Änderungen dort machen und übernehmen.
// Was nur diese App betrifft, steht in ../swissNames.js.
// Erkennt Personennamen anhand der Namensstatistik des BFS (Namen mit mindestens 50 Trägern in der Schweiz),
// auch im Genitiv (Retos, Müller's, Hans'), als Doppelname (Müller-Meier) und als ganzer Name (Reto von Allmen).
import { NACHNAMEN, NACHNAMEN_MEHRDEUTIG, VORNAMEN, VORNAMEN_MEHRDEUTIG } from "./namen.js";

// Wort mit grossem Anfangsbuchstaben; nicht in Kürzeln (A.________), Autorengespannen (Meier/Müller), Adressen
const WORT = /(?<![\p{L}\p{N}_./@’'-])(?:(?:von|van|de|da|do|dos|del|della|di)[ \u00a0](?:der[ \u00a0])?|(?:Von|Van|De|Da|Dos|Del|Della|Di)[ \u00a0](?=\p{Lu}))?\p{Lu}\p{L}+(?:-\p{Lu}\p{L}+)*(?:['’]s?(?!\p{L}))?(?![\p{L}\p{N}_/@-]|\.\p{L})/gu;
const PARTIKEL = /^(?:von|van|de|da|do|dos|del|della|di)[ \u00a0](?:der[ \u00a0])?/i;
// «Schmid, in: …», «Boog, Basler Kommentar»: zitierte Literatur
const ZITAT = /^(?:[ \u00a0]\p{Lu}[\p{L}.-]+)?(?:[ \u00a0]?[([]Hrsg|,[ \u00a0](?:in[ :]|a\.[ \u00a0]?a\.[ \u00a0]?O|[\p{L}.]+[ \u00a0]Komm|[\p{L}-]*[Kk]ommentar|BSK|OFK|StGB|StPO|Art\.|N[ \u00a0]\d|S\.[ \u00a0]\d)|[ \u00a0](?:N|Rz\.?)[ \u00a0]\d)/u;
const ZITAT_DAVOR = /\/\p{Lu}[\p{L}-]+[ \u00a0]$/u; // zweites Wort in «Trechsel/Pauen Borer»
// Typische Endungen gewöhnlicher Wörter: nach einem Vornamen kein Nachname
const NOMEN = /(?:ung|ungen|heit|heiten|keit|keiten|schaft|schaften|tion|tionen|ität|nis|tum|ment|geld|zeit|recht)s?$/;

const klar = (w) => (VORNAMEN.has(w) ? "vorname" : NACHNAMEN.has(w) ? "nachname" : null);
const moeglich = (w) => (VORNAMEN_MEHRDEUTIG.has(w) || NACHNAMEN_MEHRDEUTIG.has(w) ? "mehrdeutig" : null);

function artOhneGenitiv(w) {
  const mitPartikel = PARTIKEL.exec(w);
  if (mitPartikel) {
    const rest = w.slice(mitPartikel[0].length);
    const name = w.replace(/\u00a0/g, " ");
    if (NACHNAMEN.has(name) || NACHNAMEN.has(name[0].toLowerCase() + name.slice(1))) return "nachname";
    return artOhneGenitiv(rest) && "partikel";
  }
  // MÜLLER → Müller; kurze Wörter in Grossbuchstaben sind meist Abkürzungen
  if (w.length > 4 && w === w.toUpperCase()) w = w.replace(/\p{L}+/gu, (x) => x[0] + x.slice(1).toLowerCase());
  const ganz = klar(w) ?? moeglich(w);
  if (ganz || !w.includes("-")) return ganz;
  const teile = w.split("-").map((x) => klar(x) ?? moeglich(x));
  if (teile.includes(null) || teile.every((x) => x === "mehrdeutig")) return null;
  return teile.every((x) => x === "vorname") ? "vorname" : "nachname";
}

/** { art, grundform } eines Wortes; art: vorname, nachname, mehrdeutig, partikel oder null */
function bestimme(w) {
  const apostroph = /['’]s?$/.exec(w);
  if (apostroph) {
    const grundform = w.slice(0, apostroph.index);
    return { art: artOhneGenitiv(grundform), grundform };
  }
  const art = artOhneGenitiv(w);
  if (art || !/[^s]s$/.test(w)) return { art, grundform: w };
  const grundform = w.slice(0, -1);
  const g = artOhneGenitiv(grundform);
  return g ? { art: g, grundform } : { art: null, grundform: w };
}

const TITEL = { vorname: "Vorname", nachname: "Nachname" };

/** Personennamen im Text: [{ regel, titel, start, ende, gefunden, grundform }] */
export function findeNamen(text) {
  const woerter = [];
  for (const m of text.matchAll(WORT)) {
    let [w] = m;
    let start = m.index;
    let b = bestimme(w);
    const p = PARTIKEL.exec(w);
    // «von Müller», «di Reto»: Präposition oder unbekannte Verbindung; nur nach einem Vornamen Teil des Namens
    if (p && b.art !== "nachname") {
      const vor = woerter.at(-1);
      if (!(vor?.art === "vorname" && start === vor.ende + 1)) {
        start += p[0].length;
        w = w.slice(p[0].length);
        b = bestimme(w);
      }
    }
    woerter.push({ ...b, wort: w, start, ende: start + w.length });
  }

  const zitiert = (a, z) => ZITAT.test(text.slice(z.ende, z.ende + 60)) || ZITAT_DAVOR.test(text.slice(Math.max(0, a.start - 40), a.start));
  const out = [];
  const melde = (regel, titel, a, z, grundform) => {
    const gefunden = text.slice(a.start, z.ende);
    out.push({ regel, titel, start: a.start, ende: z.ende, gefunden, grundform: grundform ?? gefunden });
  };
  for (let i = 0; i < woerter.length; i++) {
    const a = woerter[i];
    const genitiv = (x) => x.grundform !== x.wort; // «Retos Auto»: danach kommt kein Nachname
    const folgt = (j) => woerter[j + 1] && !genitiv(woerter[j]) && /^[ \u00a0]$/.test(text.slice(woerter[j].ende, woerter[j + 1].start)) && woerter[j + 1];
    const nach = folgt(i);
    if (a.art === "vorname" || (a.art === "mehrdeutig" && VORNAMEN_MEHRDEUTIG.has(a.grundform) && nach && NACHNAMEN.has(nach.grundform))) {
      let j = i;
      if (a.art === "mehrdeutig") j++; // «Mai Nguyen»
      while (folgt(j)?.art === "vorname") j++;
      const n = folgt(j);
      if (n && (n.art === "nachname" || n.art === "partikel")) j++;
      if (zitiert(a, woerter[j])) { i = j; continue; }
      if (j > i) melde("name", "Vor- und Nachname", a, woerter[j]);
      else melde("vorname", TITEL.vorname, a, a, a.grundform);
      // «Dunja Xhemi», «Reto Koch»: seltener oder mehrdeutiger Nachname, einzeln gemeldet
      if (n && n !== woerter[j] && n.wort.length > 2 && !NOMEN.test(n.wort) && woerter[j].art === "vorname") {
        melde("nachname", "Möglicher Nachname nach Vorname", n, n, n.grundform);
        j++;
      }
      i = j;
    } else if (a.art === "nachname" && !zitiert(a, a)) melde("nachname", TITEL.nachname, a, a, a.grundform);
  }
  return out;
}
