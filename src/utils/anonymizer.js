/**
 * Anonymizer Utility
 * Handles entity detection with Gliner and text anonymization
 */


import { TrackedText } from './trackedText.js';

// Wortgrenzen für alle Buchstaben. «\b» kennt nur a–z: «Özdemir» und «André» wurden damit nie ersetzt.
const WORD = '[\\p{L}\\p{M}\\p{N}_]';
const WORD_START = `(?<!${WORD})`;
const WORD_END = `(?!${WORD})`;
const HAS_WORD_CHAR = /[\p{L}\p{N}]/u;
const WORD_AT_BOTH_ENDS = /^[\p{L}\p{N}_](?:.*[\p{L}\p{M}\p{N}_])?$/su;

/**
 * Available entity labels for detection
 */
export const AVAILABLE_LABELS = [
    "person",
    "location",
    "street",
    "organization",
    "date",
    "time",
    "phone number",
    "mobile phone number",
    "landline phone number",
    "fax number",
    "email",
    "email address",
    "address",
    "postal code",
    "iban",
    "bank account number",
    "credit card number",
    "credit card expiration date",
    "credit card brand",
    "social security number",
    "tax identification number",
    "health insurance number",
    "health insurance id number",
    "national health insurance number",
    "insurance number",
    "insurance company",
    "passport number",
    "passport_number",
    "passport expiration date",
    "identity card number",
    "identity document number",
    "national id number",
    "driver's license number",
    "vehicle registration number",
    "license plate number",
    "registration number",
    "date of birth",
    "blood type",
    "medical condition",
    "medication",
    "ip address",
    "username",
    "digital signature",
    "social media handle",
    "student id number",
    "flight number",
    "train ticket number",
    "reservation number",
    "transaction number",
    "serial number",
    "visa number",
    "birth certificate number",
    "car brand",
    "car model",
    "colour"
];

/**
 * Default selected labels (common PII)
 */
export const DEFAULT_SELECTED_LABELS = [
    "person",
    "location",
    "street",
    "organization",
    "phone number",
    "email",
    "address",
    "iban",
    "credit card number",
];

const COURT_LETTER_TYPES = ['person', 'organization', 'organisation'];

/** 0 → «A.________», 26 → «AA.________» */
const getCourtIdentifier = (index) => {
    let res = '';
    for (let n = index; n >= 0; n = Math.floor(n / 26) - 1) {
        res = String.fromCharCode(65 + (n % 26)) + res;
    }
    return res + '.________';
};

/** «A.________» → 1, «AA.________» → 27, ohne Buchstaben 0 */
const getCourtIndex = (courtId) => {
    const letters = courtId?.match(/^([A-Z]+)\./)?.[1] ?? '';
    return [...letters].reduce((val, letter) => val * 26 + letter.charCodeAt(0) - 64, 0);
};

/** Folgt dem Zusammenlegen bis zur Zielentität. */
export const getCanonicalName = (name, mappings) => {
    let current = name;
    const visited = new Set();
    while (mappings[current] && !visited.has(current)) {
        visited.add(current);
        current = mappings[current];
    }
    return current;
};

/**
 * Ersetzt erkannte Entitäten durch Platzhalter. Die Erkennung selbst läuft im GLiNER-iframe
 * (src/worker/worker.js, aufgerufen über iframeAnonymizer.js).
 */
class AnonymizerService {
    /**
     * Gibt Personen und Organisationen ihren Buchstaben («A.________»).
     *
     * ownCourtId gehört der Entität und hängt nicht vom Zusammenlegen ab: Sonst rückten beim
     * Zusammenlegen die übrigen Buchstaben nach und träfen auf bereits getauschte Platzhalter.
     * courtId ist der angezeigte Buchstabe, bei zusammengelegten Entitäten jener der Zielentität.
     */
    assignCourtIds(entities, courtEntityMappings = {}) {
        const lettered = entities.filter(e => COURT_LETTER_TYPES.includes(e.type?.toLowerCase()));

        let counter = Math.max(0, ...lettered.map(e => getCourtIndex(e.ownCourtId)));
        const groupIds = new Map();
        lettered.forEach(entity => {
            entity.ownCourtId ??= getCourtIdentifier(counter++);
            const canonical = getCanonicalName(entity.name, courtEntityMappings);
            if (entity.name === canonical || !groupIds.has(canonical)) {
                groupIds.set(canonical, entity.ownCourtId);
            }
        });
        lettered.forEach(entity => {
            entity.courtId = groupIds.get(getCanonicalName(entity.name, courtEntityMappings));
        });
    }

    /**
     * Anonymize text by replacing entities with placeholders
     * @param {string} text - Original text
     * @param {Array<{id: number, name: string, type: string}>} entities - Entities to anonymize
     * @param {Object} options - Anonymization options
     * @param {boolean} options.anonymizePartialWords - Whether to anonymize individual words of multi-word entities (default: true)
     * @param {number} options.minCharacterThreshold - Minimum character length for entities to be anonymized (default: 0)
     * @param {Array<string>} options.exclusionList - List of words that should never be anonymized (default: [])
     * @returns {string} - Anonymized text
     */
    anonymizeText(text, entities, options = {}) {
        return this.anonymizeTracked(text, entities, options).text;
    }

    /**
     * Wie anonymizeText, dazu die Stelle jeder Ersetzung im Original und was dort stand.
     * @returns {{ text: string, edits: Array<{ start: number, end: number, text: string }>,
     *             replaced: Array<{ text: string, type: string }> }}
     */
    anonymizeTracked(text, entities, options = {}) {
        if (!entities || entities.length === 0) {
            return { text, edits: [], replaced: [] };
        }

        // Default options
        const {
            anonymizePartialWords = true,
            minCharacterThreshold = 0,
            exclusionList = [],
            courtStyle = false,
            courtEntityMappings = {}, // User-defined entity merging mappings
            customPlaceholders = {},
            testPreviewMode = false
        } = options;

        // Normalize exclusion list to lowercase for case-insensitive comparison
        const normalizedExclusionList = exclusionList.map(word => word.toLowerCase());

        const tracked = new TrackedText(text);
        const replaced = [];
        const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

        /** Ersetzt jedes Vorkommen der Wortfolge als Ganzes. */
        const replaceWhole = (words, replacement, type) => {
            const joined = words.map(escapeRegex).join('[\\s,;-]+');
            tracked.replace(new RegExp(WORD_START + joined + WORD_END, 'giu'), match => {
                replaced.push({ text: match[0], type });
                return [{ from: 0, to: match[0].length, text: replacement }];
            });
        };

        /**
         * Ersetzt jedes Vorkommen der Wortfolge Wort für Wort. replaceWord(i, Wort wie im Text) liefert den Ersatz,
         * null (Wort bleibt stehen) oder '' (Wort und Trennzeichen davor fallen weg).
         */
        const replaceWords = (words, replaceWord, type) => {
            const joined = words.map(w => `(${escapeRegex(w)})`).join('([\\s,;-]+)');
            tracked.replace(new RegExp(WORD_START + joined + WORD_END, 'giu'), match => {
                const pieces = [];
                let pos = 0;
                for (let i = 0; i < words.length; i++) {
                    const separator = i > 0 ? match[2 * i].length : 0;
                    const from = pos + separator;
                    const to = from + match[2 * i + 1].length;
                    const replacement = replaceWord(i, match[2 * i + 1]);
                    if (replacement !== null) {
                        pieces.push({ from: replacement === '' ? pos : from, to, text: replacement });
                    }
                    pos = to;
                }
                if (pieces.length > 0) replaced.push({ text: match[0], type });
                return pieces;
            });
        };
        const letters = 'abcdefghijklmnopqrstuvwxyz';

        const isExcluded = (word) => {
            return normalizedExclusionList.includes(word.toLowerCase());
        };

        /**
         * Ein Platzhalter für die ganze Entität. Wörter der Negativliste bleiben stehen: Das erste
         * andere Wort trägt den Platzhalter, die übrigen fallen weg.
         */
        const replaceKeepingExcluded = (words, replacement, entity) => {
            const keep = (word) => !entity.isManual && isExcluded(word);
            if (words.length === 1) {
                if (!keep(words[0])) replaceWhole(words, replacement, entity.type);
                return;
            }
            const carrier = words.findIndex(w => !keep(w));
            replaceWords(words, (i, found) => {
                if (keep(words[i])) return testPreviewMode ? `[[excl:${found}]]` : null;
                return i === carrier ? replacement : '';
            }, entity.type);
        };

        /** Ersetzt die einzelnen Wörter eines mehrteiligen Namens, wo sie allein vorkommen. */
        const replacePartialWords = (words, getReplacement, entity) => {
            words.forEach((w, idx) => {
                // Abkürzungen und Satzzeichen («Dr.», «M.», «&») kommen auch ohne Bezug vor
                if (!WORD_AT_BOTH_ENDS.test(w)) return;

                // Manual entities bypass min length and exclusion list
                if (!entity.isManual) {
                    if (minCharacterThreshold > 0 && w.length < minCharacterThreshold) return;
                    if (isExcluded(w)) return;
                }
                replaceWhole([w], getReplacement(idx), entity.type);
            });
        };

        if (courtStyle) this.assignCourtIds(entities, courtEntityMappings);

        entities.forEach(entity => {
            if (!entity.name || !HAS_WORD_CHAR.test(entity.name)) return;

            // Split entity name into words, excluding punctuation like commas
            const words = entity.name.split(/[\s,;-]+/).filter(w => w && w.trim().length > 0);

            const canonicalName = getCanonicalName(entity.name, courtEntityMappings);
            let customPlaceholder = customPlaceholders[canonicalName] || null;

            // Skip entire entity only if the FULL name matches an excluded term
            // Manual entities bypass the exclusion list
            if (!entity.isManual && isExcluded(entity.name)) {
                return;
            }

            if (customPlaceholder) {
                if (testPreviewMode) {
                    customPlaceholder = `[${entity.id}_${entity.type}_custom_${customPlaceholder}]`;
                }

                replaceKeepingExcluded(words, customPlaceholder, entity);
                if (!courtStyle && anonymizePartialWords && words.length > 1) {
                    // Kommt ein Wort im Platzhalter selbst vor, würde dieser nochmals ersetzt
                    const placeholderWords = customPlaceholders[canonicalName].toLowerCase().split(/[^\p{L}\p{M}\p{N}_]+/u);
                    const partial = words.filter(w => !placeholderWords.includes(w.toLowerCase()));
                    replacePartialWords(partial, () => customPlaceholder, entity);
                }
                return;
            }

            if (courtStyle) {
                let courtReplacement = "________";
                const type = entity.type ? entity.type.toLowerCase() : '';

                if (type === 'person' || type === 'organization' || type === 'organisation') {
                    const courtId = entity.courtId || "________";
                    let suffixStr = '';
                    if (type === 'organization' || type === 'organisation') {
                        const suffixes = ['AG', 'GmbH', 'SA', 'Genossenschaft', 'Kollektivgesellschaft', 'Kommanditgesellschaft', 'Verein', 'Stiftung', 'Inc', 'Corp', 'LLC', 'Ltd', 'SE'];
                        const lastWord = words[words.length - 1];
                        if (lastWord && suffixes.some(s => s.toLowerCase() === lastWord.toLowerCase())) {
                            if (!entity.isManual && isExcluded(lastWord)) {
                                // Excluded, will be dynamically kept as a separate word, so no suffix needed here
                                suffixStr = '';
                            } else {
                                suffixStr = ' ' + lastWord;
                            }
                        }
                    }
                    courtReplacement = courtId + suffixStr;
                }

                if (options.testPreviewMode) {
                    courtReplacement = `[${entity.id}_${entity.type}_court_${courtReplacement}]`;
                }

                replaceKeepingExcluded(words, courtReplacement, entity);
                return;
            }

            if (words.length > 1) {
                // Multi-word entity: replace full match with sequence of placeholders
                // (separators such as commas and hyphens stay as they are)
                replaceWords(words, (i, found) => {
                    // Manual entities bypass the exclusion list
                    if (!entity.isManual && isExcluded(words[i])) {
                        return testPreviewMode ? `[[excl:${found}]]` : null;
                    }
                    return `[${entity.id}_${entity.type}_${letters[i] || String(i + 1)}]`;
                }, entity.type);
            } else if (words.length === 1) {
                // Single word entity: Check exclusion and min length before replacing
                // Manual entities bypass these checks
                if (!entity.isManual) {
                    if (isExcluded(words[0])) return;
                    if (minCharacterThreshold > 0 && words[0].length < minCharacterThreshold) {
                        return;
                    }
                }

                replaceWhole(words, `[${entity.id}_${entity.type}]`, entity.type);
            }

            // Replace remaining individual words (only if anonymizePartialWords is true)
            if (anonymizePartialWords) {
                replacePartialWords(words, idx => `[${entity.id}_${entity.type}_${letters[idx] || String(idx + 1)}]`, entity);
            }
        });

        return { text: tracked.text, edits: tracked.edits, replaced };
    }
}

// Singleton instance
const anonymizerService = new AnonymizerService();

export default anonymizerService;
export { AnonymizerService };
