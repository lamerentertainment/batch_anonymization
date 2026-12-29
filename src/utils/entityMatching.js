/**
 * Bezeichnen zwei gefundene Entitäten wahrscheinlich dasselbe?
 *
 * Massgebend sind ganze Wörter: Alle Wörter des kürzeren Namens müssen im längeren vorkommen
 * («Meier» / «Hans Meier» / «H. Meier»). Gemeinsame Buchstabenfolgen («Meier» / «Geier»), ein
 * gemeinsamer Vorname oder Wörter der Negativliste («Zeuge», «AG») genügen nicht.
 */

const INITIAL = /^\p{L}\.?$/u;

const tokenize = (name, excluded) => name.toLowerCase()
    .split(/[\s,;-]+/)
    .filter(word => /[\p{L}\p{N}]/u.test(word))
    .filter(word => INITIAL.test(word) || !excluded.has(word));

const stripGenitive = (word) => word.replace(/['’]s?$/u, '').replace(/(?<=\p{L}{3})s$/u, '');
const sameWord = (a, b) => a === b || stripGenitive(a) === stripGenitive(b);
const sameInitial = (a, b) => (INITIAL.test(a) || INITIAL.test(b)) && a[0] === b[0];

/**
 * @param {string} a
 * @param {string} b
 * @param {string[]} exclusionList - Wörter ohne Aussagekraft
 */
export function isLikelySameEntity(a, b, exclusionList = []) {
    const excluded = new Set(exclusionList.map(word => word.toLowerCase()));
    const [short, long] = [tokenize(a, excluded), tokenize(b, excluded)].sort((x, y) => x.length - y.length);
    if (short.length === 0) return false;

    const rest = [...long];
    const take = (word, matches) => {
        const index = rest.findIndex(other => matches(word, other));
        if (index < 0) return false;
        rest.splice(index, 1);
        return true;
    };

    // Zuerst ganze Wörter, damit eine Initiale keinem ganzen Wort den Partner wegnimmt
    const unmatched = short.filter(word => !take(word, sameWord));
    const matchedName = short.some(word => !unmatched.includes(word) && /\p{L}{2}/u.test(word));
    if (unmatched.length === 0 && short.length === long.length) return true;
    return matchedName && unmatched.every(word => take(word, sameInitial));
}
