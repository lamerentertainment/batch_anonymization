import { describe, expect, it } from 'vitest';
import anonymizer from '../src/utils/anonymizer.js';

const person = (name, id = 1) => ({ id, name, type: 'person' });

describe('Ersetzung im Text', () => {
    it.each(['Müller', 'Özdemir', 'André', 'Élodie', 'Zoé'])('ersetzt «%s», auch mit Umlaut oder Akzent am Rand', name => {
        const text = `Gemäss ${name}, so ${name}.`;
        expect(anonymizer.anonymizeText(text, [person(name)])).toBe('Gemäss [1_person], so [1_person].');
        expect(anonymizer.anonymizeText(text, [person(name)], { courtStyle: true })).toBe('Gemäss A.________, so A.________.');
    });

    it('ersetzt den alleinstehenden Nachnamen mit Umlaut am Anfang', () => {
        expect(anonymizer.anonymizeText('Hans Özdemir kam. Özdemir ging.', [person('Hans Özdemir')]))
            .toBe('[1_person_a] [1_person_b] kam. [1_person_b] ging.');
    });

    it('trifft keine Wortteile neben Umlauten', () => {
        expect(anonymizer.anonymizeText('Müller und Ler', [person('Ler')])).toBe('Müller und [1_person]');
    });

    it('ersetzt Telefonnummern mit Pluszeichen ganz', () => {
        expect(anonymizer.anonymizeText('Tel. +41 79 123', [{ id: 1, name: '+41 79 123', type: 'phone' }], { courtStyle: true }))
            .toBe('Tel. ________');
    });

    it('lässt alleinstehende Abkürzungen und Zeichen stehen', () => {
        expect(anonymizer.anonymizeText('Dr. Meier & Co. sagt, z. B. & Dr. X', [person('Dr. Meier & Co.')]))
            .toBe('[1_person_a] [1_person_b] [1_person_c] [1_person_d] sagt, z. B. & Dr. X');
    });

    it('meldet zu jeder Ersetzung die Stelle im Original', () => {
        const text = 'Kanton Muster: Hans Muster, Bern';
        const options = { exclusionList: ['Kanton'], courtStyle: true };
        const { text: result, edits } = anonymizer.anonymizeTracked(text, [person('Hans Muster'), person('Kanton Muster', 2), person('Hans', 3)], options);
        let rebuilt = '';
        let pos = 0;
        for (const { start, end, text: replacement } of edits) {
            rebuilt += text.slice(pos, start) + replacement;
            pos = end;
        }
        expect(rebuilt + text.slice(pos)).toBe(result);
        expect(result).toBe('Kanton B.________: A.________, Bern');
    });

    it('ersetzt mit eigenem Platzhalter auch den alleinstehenden Nachnamen', () => {
        const customPlaceholders = { 'Hans Meier': 'Hans Muster' };
        expect(anonymizer.anonymizeText('Hans Meier kam. Meier ging.', [person('Hans Meier')], { customPlaceholders }))
            .toBe('Hans Muster kam. Hans Muster ging.');
    });

    describe('Gross- und Kleinschreibung der Negativliste', () => {
        const text = 'Der Beschuldigte Meier kam. Dann ging der Beschuldigte Meier.';
        const entity = [person('der Beschuldigte Meier')];
        const exclusionList = ['der', 'beschuldigte'];

        it.each([
            ['gerichtsüblich', { courtStyle: true }],
            ['Standard', {}],
            ['eigener Platzhalter', { customPlaceholders: { 'der Beschuldigte Meier': 'X' } }]
        ])('bleibt wie im Original (%s), auch in der Vorschau', (_, options) => {
            const output = anonymizer.anonymizeText(text, entity, { exclusionList, ...options });
            expect(output).toMatch(/^Der Beschuldigte \S+ kam\. Dann ging der Beschuldigte \S+\.$/);
            const preview = anonymizer.anonymizeText(text, entity, { exclusionList, ...options, testPreviewMode: true });
            expect(preview.replace(/\[\[excl:([^\]]+)\]\]/g, '$1')).toMatch(/^Der Beschuldigte \S+ kam\. Dann ging der Beschuldigte \S+\.$/);
        });
    });
});
