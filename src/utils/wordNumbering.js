/**
 * Formatvorlagen und automatische Nummern einer Word-Datei.
 *
 * Automatische Nummern («4.2.1.») stehen in Word nicht im Text. Sie werden hier wie in Word
 * mitgezählt. Übernommen aus dem Word-Import von krg-praejudizen.
 */
import { attribute, child, elements } from './wordDocument.js';

const childrenOf = (el, name) => (el ? elements(el).filter(n => n.localName === name) : []);
export const path = (el, ...names) => names.reduce((node, name) => (node ? child(node, name) : undefined), el);
export const value = (el, name = 'val') => (el ? attribute(el, name)?.value || null : null);
const number = (el, name) => {
    const raw = value(el, name);
    return raw === null || Number.isNaN(Number(raw)) ? null : Number(raw);
};
/** Ein/Aus-Eigenschaft: true, false oder undefined (nicht gesetzt) */
export const toggle = el => (el ? !['0', 'false', 'off', 'none'].includes(value(el) ?? '1') : undefined);

/** @returns {(id: string|null) => { name, bold, outline, indent, num }} aufgelöste Absatz- oder Zeichenvorlage */
export function readStyles(doc) {
    const raw = new Map();
    let standard = null;
    for (const style of childrenOf(doc?.documentElement, 'style')) {
        raw.set(value(style, 'styleId'), style);
        if (value(style, 'type') === 'paragraph' && ['1', 'true', 'on'].includes(value(style, 'default'))) standard = value(style, 'styleId');
    }
    const done = new Map();
    const resolve = (id, depth = 0) => {
        if (done.has(id)) return done.get(id);
        const style = raw.get(id);
        if (!style || depth > 20) return { name: '' };
        const parent = value(path(style, 'basedOn'));
        const base = parent ? resolve(parent, depth + 1) : {};
        const pPr = path(style, 'pPr');
        const numPr = path(pPr, 'numPr');
        const resolved = {
            name: value(path(style, 'name')) ?? '',
            bold: toggle(path(style, 'rPr', 'b')) ?? base.bold,
            outline: number(path(pPr, 'outlineLvl'), 'val') ?? base.outline,
            indent: path(pPr, 'ind') ?? base.indent,
            // Ebene: ausdrücklich oder über die Nummerierung, die auf diese Vorlage verweist
            num: numPr ? { id: value(path(numPr, 'numId')) ?? base.num?.id, level: number(path(numPr, 'ilvl'), 'val'), style: id } : base.num,
        };
        done.set(id, resolved);
        return resolved;
    };
    return id => resolve(id ?? standard);
}

const ROMAN = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
const roman = n => ROMAN.reduce((out, [size, sign]) => {
    while (n >= size) {
        out += sign;
        n -= size;
    }
    return out;
}, '');
const letter = n => (n > 0 ? String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.ceil(n / 26)) : ''); // Word: a…z, aa, bb
const FORMATS = {
    lowerLetter: letter,
    upperLetter: n => letter(n).toUpperCase(),
    lowerRoman: roman,
    upperRoman: n => roman(n).toUpperCase(),
    decimalZero: n => String(n).padStart(2, '0'),
    none: () => '',
};

/** Zählt mit: next({ id, level, style }) → { text, bullet, definition } oder null. In Dokumentreihenfolge aufrufen. */
export function createNumbering(doc) {
    const root = doc?.documentElement;
    const levels = el => new Map(childrenOf(el, 'lvl').map(lvl => [number(lvl, 'ilvl'), {
        start: number(path(lvl, 'start'), 'val') ?? 0, // so der Standard, wenn die Angabe fehlt
        restart: number(path(lvl, 'lvlRestart'), 'val'),
        format: value(path(lvl, 'numFmt')) ?? 'decimal',
        text: value(path(lvl, 'lvlText')) ?? '',
        legal: toggle(path(lvl, 'isLgl')) ?? false,
        style: value(path(lvl, 'pStyle')),
        suffix: value(path(lvl, 'suff')) ?? 'tab',
        indent: path(lvl, 'pPr', 'ind'),
        rPr: path(lvl, 'rPr'),
    }]));
    const abstracts = new Map(childrenOf(root, 'abstractNum').map(a => [value(a, 'abstractNumId'), {
        levels: levels(a),
        link: value(path(a, 'numStyleLink')),
        name: value(path(a, 'styleLink')),
    }]));
    for (const a of abstracts.values()) {
        if (a.link && a.levels.size === 0) a.levels = [...abstracts.values()].find(other => other.name === a.link)?.levels ?? a.levels;
    }
    const lists = new Map(childrenOf(root, 'num').map(num => [value(num, 'numId'), {
        abstractId: value(path(num, 'abstractNumId')),
        overrides: new Map(childrenOf(num, 'lvlOverride').map(o => {
            const level = number(o, 'ilvl');
            return [level, { start: number(path(o, 'startOverride'), 'val'), definition: levels(o).get(level) }];
        })),
        started: new Set(),
    }]));

    const counters = new Map();
    return ({ id, level, style }) => {
        const list = lists.get(id);
        const abstract = abstracts.get(list?.abstractId);
        if (!abstract) return null;
        level ??= [...abstract.levels].find(([, l]) => l.style && l.style === style)?.[0] ?? 0;
        const definitionOf = k => list.overrides.get(k)?.definition ?? abstract.levels.get(k);
        const definition = definitionOf(level);
        if (!definition) return null;
        if (definition.format === 'bullet') return { text: '–', bullet: true, definition };

        if (!counters.has(list.abstractId)) counters.set(list.abstractId, []);
        const counter = counters.get(list.abstractId);
        const start = list.overrides.get(level)?.start ?? null;
        if (start !== null && !list.started.has(level)) counter[level] = start;
        else counter[level] = counter[level] === undefined ? definition.start : counter[level] + 1;
        list.started.add(level);
        // Tiefere Ebenen beginnen neu, ausser die Liste sagt es anders (lvlRestart)
        for (let k = level + 1; k < counter.length; k++) {
            if (level + 1 <= (definitionOf(k)?.restart ?? k)) counter[k] = undefined;
        }
        for (let k = 0; k < level; k++) counter[k] ??= definitionOf(k)?.start ?? 1;

        const text = definition.text.replace(/%(\d)/g, (_, k) => {
            const format = definitionOf(k - 1)?.format;
            const count = counter[k - 1] ?? 1;
            return definition.legal ? String(count) : (FORMATS[format] ?? String)(count);
        }).trim();
        return text ? { text, bullet: false, definition } : null;
    };
}
