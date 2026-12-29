import { describe, expect, it } from 'vitest';
import { isLikelySameEntity } from '../src/utils/entityMatching.js';

const EXCLUDED = ['Zeuge', 'Beschuldigter', 'AG', 'Herr', 'H', 'Kanton'];

describe('Vorschläge zum Zusammenlegen', () => {
    it.each([
        ['Hans Meier', 'Meier'],
        ['Hans Meier', 'Meier Hans'],
        ['Hans Meier', 'H. Meier'],
        ['Hans Meier', 'Beschuldigter Meier'],
        ['Hans Meier', 'Hans Peter Meier-Huber'],
        ['Meier', 'Meiers'],
        ['HANS MEIER', 'Hans Meier'],
        ['Muster AG', 'Muster Holding AG']
    ])('«%s» passt zu «%s»', (a, b) => {
        expect(isLikelySameEntity(a, b, EXCLUDED)).toBe(true);
        expect(isLikelySameEntity(b, a, EXCLUDED)).toBe(true);
    });

    it.each([
        ['Meier', 'Geier'],
        ['Hans Meier', 'Hans Keller'],
        ['Hans Meier', 'Peter Meier'],
        ['H. Meier', 'Peter Meier'],
        ['Zeuge Meier', 'Zeuge Keller'],
        ['Muster AG', 'Beispiel AG'],
        ['Ott', 'Lottmann'],
        ['H.', 'Hans Meier'],
        ['Zeuge', 'Zeuge Meier']
    ])('«%s» passt nicht zu «%s»', (a, b) => {
        expect(isLikelySameEntity(a, b, EXCLUDED)).toBe(false);
        expect(isLikelySameEntity(b, a, EXCLUDED)).toBe(false);
    });
});
