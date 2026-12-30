import { describe, expect, it } from 'vitest';
import anonymizer from '../src/utils/anonymizer.js';
import { addSwissNames, loadNamesEnabled, saveNamesEnabled } from '../src/utils/swissNames.js';

const ai = (...names) => names.map((name, i) => ({ id: i + 1, name, type: 'person' }));
const names = (text, entities = []) => addSwissNames(text, entities).map(e => e.name);
const court = (text, entities = []) => anonymizer.anonymizeText(text, addSwissNames(text, entities), { courtStyle: true });

describe('Namensliste', () => {
    it('ergänzt übersehene Namen, auch im Genitiv', () => {
        expect(addSwissNames('Besnik Krasniqi traf Dunja Meier. Häfliger verteidigte Meiers Bruder.', ai('Besnik Krasniqi'))).toEqual([
            { id: 1, name: 'Besnik Krasniqi', type: 'person' },
            { id: 2, name: 'Dunja Meier', type: 'person' },
            { id: 3, name: 'Häfliger', type: 'person' },
            { id: 4, name: 'Meiers', type: 'person' },
        ]);
    });

    it('lässt die Funde des Modells unverändert, wenn nichts fehlt', () => {
        const entities = [...ai('Besnik Krasniqi', 'Krasniqi'), { id: 3, name: 'Luzern', type: 'location' }];
        expect(addSwissNames('Besnik Krasniqi kam nach Luzern. Krasniqi ging.', entities)).toEqual(entities);
        expect(addSwissNames('Kein Name hier.', entities)).toBe(entities);
        expect(addSwissNames('', [])).toEqual([]);
    });

    it('erfasst den alleinstehenden Nachnamen, den der gerichtsübliche Stil sonst stehen liesse', () => {
        const text = 'Besnik Krasniqi kam. Krasniqi ging.';
        expect(names(text, ai('Besnik Krasniqi'))).toEqual(['Besnik Krasniqi', 'Krasniqi']);
        expect(court(text, ai('Besnik Krasniqi'))).toBe('A.________ kam. B.________ ging.');
    });

    it('stellt den ganzen Namen vor seine Teile, damit der Vorname nicht stehen bleibt', () => {
        const text = 'Krasniqi kam. Später ging Besnik Krasniqi.';
        for (const entities of [[], ai('Krasniqi'), ai('Krasniqi', 'Besnik Krasniqi'), [{ id: 1, name: 'Krasniqi', type: 'organization' }]]) {
            expect(names(text, entities)).toEqual(['Besnik Krasniqi', 'Krasniqi']);
            expect(court(text, entities)).toBe('B.________ kam. Später ging A.________.');
        }
    });

    it('ersetzt auch Reste neben sich überschneidenden Funden', () => {
        const text = 'Es kam Zeuge Besnik Krasniqi.';
        expect(court(text, ai('Zeuge Besnik'))).not.toMatch(/Besnik|Krasniqi/);
    });

    it('fügt mehrdeutige und seltene Nachnamen dem Vornamen an', () => {
        expect(names('Reto Koch schlief. Dunja Xhemilova ging.')).toEqual(['Reto Koch', 'Dunja Xhemilova']);
        expect(names('Er gab Dunja Medikamente. Die Medikamente wirkten.')).toEqual(['Dunja']);
    });

    it('lässt Rechtsbegriffe, Zitate und Platzhalter stehen', () => {
        for (const text of ['Der Kanton Wallis und die Fahrnis; diese Maxime gilt.', 'Donatsch, in: Kommentar StPO', 'A.________ sagte aus']) {
            expect(names(text)).toEqual([]);
        }
    });

    it('beachtet die Negativliste beim Ersetzen', () => {
        const text = 'Häfliger und Dunja';
        expect(anonymizer.anonymizeText(text, addSwissNames(text, []), { exclusionList: ['häfliger'] })).toBe('Häfliger und [2_person]');
    });

    it('lässt in keinem Stil einen gefundenen Namen stehen', () => {
        const text = "Reto von Allmen traf Anna-Lena Müller. Müllers Hund ging, von Allmen kam zurück. Müller's Auto. MÜLLER schwieg.";
        const entities = addSwissNames(text, ai('Müller'));
        for (const options of [{}, { courtStyle: true }, { anonymizePartialWords: false }]) {
            expect(anonymizer.anonymizeText(text, entities.map(e => ({ ...e })), options)).not.toMatch(/Reto|Allmen|Anna|Lena|Müller/i);
        }
    });
});

it('Einstellung: ohne Eintrag eingeschaltet, Abwahl bleibt gespeichert', () => {
    const data = {};
    const storage = { getItem: k => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
    expect(loadNamesEnabled(storage)).toBe(true);
    saveNamesEnabled(false, storage);
    expect(loadNamesEnabled(storage)).toBe(false);
});
