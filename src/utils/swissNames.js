/**
 * Personennamen aus der Namensstatistik des BFS (names/namen.js): ergänzt das KI-Modell um Namen,
 * die es übersehen hat. Seltene Namen (unter 50 Trägern) findet nur das Modell.
 *
 * Schwesterfassung in iusable_anonymization/src/utils/swissNames.js. Hier muss jede Schreibweise
 * («Besnik Krasniqi», «Krasniqi») eine eigene Entität sein: Im gerichtsüblichen Stil und ohne
 * «Teilwörter» wird nur die ganze Entität ersetzt, nicht ihre einzelnen Wörter.
 */
import { AnonymizerService } from './anonymizer.js';
import { NACHNAMEN_MEHRDEUTIG } from './names/namen.js';
import { findeNamen } from './names/personen.js';

const STORAGE_KEY = 'anonymizer_swiss_names_disabled';

/** Eingeschaltet, solange nicht abgewählt. */
export function loadNamesEnabled(storage = globalThis.localStorage) {
    try {
        return storage?.getItem(STORAGE_KEY) !== 'true';
    } catch {
        return true;
    }
}

export function saveNamesEnabled(enabled, storage = globalThis.localStorage) {
    try {
        storage?.setItem(STORAGE_KEY, String(!enabled));
    } catch { /* gilt dann nur für diese Sitzung */ }
}

// Schreibweisen, die in Rechtstexten meist etwas anderes sind (auch vermeintliche Genitive wie
// «Wallis» zu Walli): allein stehend kein Fund
const ALLEIN_KEIN_NAME = new Set(['Wallis', 'Fahrnis', 'Corte', 'Maxime']);

const splitWords = name => name.toLowerCase().split(/[\s,;-]+/).filter(Boolean);

// «Dunja Xhemi», aber nicht «gab Dunja Medikamente»: Das unbekannte Wort nach einem Vornamen wird
// im ganzen Text ersetzt, darum nur, wenn es nirgends wie ein gewöhnliches Wort gebraucht wird
function isOrdinaryWord(text, word) {
    const w = word.replace(/[^\p{L}-]/gu, '');
    return new RegExp(`(?<!\\p{L})${w.toLowerCase()}(?!\\p{L})`, 'u').test(text)
        || new RegExp(`(?<!\\p{L})(?:de[rmns]|die|das|(?:k?ein|[msd]ein|ihr|unser)(?:e[rmns]?)?|diese[rmns]?|zu[rm]|[ai]m|vo[mn]|mit|und|oder)\\s+${w}(?!\\p{L})`, 'iu').test(text);
}

/** Stellen im Text, die nach der Namensliste ein Personenname sind: [{ start, end }] */
function findNames(text) {
    const found = [];
    for (const f of findeNamen(text)) {
        if (f.titel === 'Möglicher Nachname nach Vorname') {
            if (!NACHNAMEN_MEHRDEUTIG.has(f.grundform) && isOrdinaryWord(text, f.gefunden)) continue;
            const previous = found.at(-1);
            if (previous && f.start === previous.end + 1) { // «Reto» + «Koch» → «Reto Koch»
                previous.end = f.ende;
                previous.alone = false;
                continue;
            }
        }
        found.push({ start: f.start, end: f.ende, alone: ALLEIN_KEIN_NAME.has(f.gefunden) });
    }
    return found.filter(f => !f.alone);
}

/** Wörter der Fundstellen, die bei der strengsten Einstellung (nur ganze Entitäten) stehen blieben. */
function uncoveredWords(text, names, entities) {
    // Kopien: anonymizeTracked vergibt den Entitäten sonst Buchstaben
    const { edits } = new AnonymizerService().anonymizeTracked(text, entities.map(e => ({ ...e })), { courtStyle: true });
    let next = 0;
    return names.map(({ start, end }) => {
        while (next < edits.length && edits[next].end <= start) next++;
        return [...text.slice(start, end).matchAll(/[\p{L}\p{M}\p{N}]+/gu)]
            .filter(m => m[0] !== 's') // «Müller's»
            .filter(m => {
                const from = start + m.index;
                for (let i = next; i < edits.length && edits[i].start < from + m[0].length; i++) {
                    if (edits[i].end > from) return false;
                }
                return true;
            })
            .map(m => m[0]);
    });
}

const contains = (long, short) => long.length > short.length
    && long.some((_, i) => short.every((word, j) => long[i + j] === word));

/**
 * Ersetzt wird in der Reihenfolge der Liste. Stünde «Krasniqi» vor «Besnik Krasniqi», bliebe
 * «Besnik» stehen: Der ganze Name einer Person kommt darum vor jede Entität, die ein Teil von ihm ist.
 */
function wholeNamesFirst(entities) {
    const ordered = [];
    for (const entity of entities) {
        const words = splitWords(entity.name);
        const at = entity.type === 'person' ? ordered.findIndex(e => contains(words, splitWords(e.name))) : -1;
        if (at < 0) ordered.push(entity);
        else ordered.splice(at, 0, entity);
    }
    return ordered;
}

/**
 * Ergänzt die Funde des Modells um Namen aus der Namensliste, die sonst im Text stehen blieben.
 * Die Negativliste spielt hier keine Rolle, sie wirkt wie bei den Funden des Modells erst beim Ersetzen.
 * @param {string} text
 * @param {Array<{ id: number, name: string, type: string }>} entities - Funde des Modells
 * @returns {Array<{ id: number, name: string, type: string }>} neue Liste, fortlaufend nummeriert
 */
export function addSwissNames(text, entities) {
    const names = text ? findNames(text) : [];
    if (names.length === 0) return entities;

    let result = wholeNamesFirst(entities);
    const add = newNames => {
        const known = new Set(result.filter(e => e.type === 'person').map(e => e.name.toLowerCase()));
        const added = [];
        for (const name of newNames) {
            if (known.has(name.toLowerCase())) continue;
            known.add(name.toLowerCase());
            added.push({ name, type: 'person' });
        }
        if (added.length > 0) result = wholeNamesFirst([...result, ...added]);
    };

    const open = uncoveredWords(text, names, result);
    add(names.filter((_, i) => open[i].length > 0)
        .map(({ start, end }) => text.slice(start, end).replace(/['’]s?$/, '').replace(/\s+/g, ' ')));
    // Was sich mit einem anderen Fund überschneidet und darum noch stehen bliebe, Wort für Wort
    add(uncoveredWords(text, names, result).flat());

    return result.map((entity, index) => ({ ...entity, id: index + 1 }));
}
