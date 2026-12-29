/**
 * Abschnitte einer Word-Datei zur Auswahl vor dem Anonymisieren, und die Datei auf die gewählten
 * Abschnitte kürzen. Die gekürzte Datei durchläuft danach dieselben Schritte wie jede andere.
 *
 * Gliederung wie beim Word-Import von krg-praejudizen: Ein Abschnitt beginnt mit einer Nummer
 * («4.2.1.»), einer Überschrift oder einem kurzen, ganz fetten Zwischentitel («Erwägungen»).
 */
import { all, attribute, child, cleanPackage, elements, freezeFields, isWord, openPackage, relsPathOf, remove, resolveTarget, savePackage, unwrap } from './wordDocument.js';
import { createNumbering, path, readStyles, toggle, value } from './wordNumbering.js';

// ---------------------------------------------------------------- Nummern im Text

const MONTH = 'Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember';
const NUMBER = /^\s*(?:E\.\s*)?(\d{1,3}(?:\.\d{1,2})*)(\.?)([\s\u00a0]+|$)/;
const UNIT = /^(%|Prozent|Promille|Gramm|Franken|Jahre|Monate|Tage|Stunden|kg|g|km|m)(?!\p{L})/u;
const LETTER = /^\s*([a-z])(\1?)\.([\s\u00a0]+|$)/;

/** Nummer am Absatzanfang. Daten und Mengen («3. April», «1.5 Prozent») zählen nicht. */
function leadingNumber(text) {
    const match = NUMBER.exec(text);
    if (!match) return null;
    const multilevel = match[1].includes('.');
    const tab = match[3].includes('\t');
    if (!multilevel && !match[2] && !tab) return null;
    const rest = text.slice(match[0].length);
    if (!tab && new RegExp(`^(${MONTH})\\b`).test(rest)) return null;
    if (!tab && multilevel && !match[2] && UNIT.test(rest)) return null;
    if (match[1].split('.').some(part => /^0+$/.test(part))) return null;
    return { number: match[1], label: match[1], length: match[0].length };
}

const successor = letters => String.fromCharCode(letters.charCodeAt(0) + 1).repeat(letters.length);

/**
 * Liest Nummern der Reihe nach und hängt Buchstabenebenen (a., aa.) an die letzte Ziffernnummer.
 * Ein Buchstabe zählt nur in richtiger Folge (a, b, c …), damit «z. B.» oder «a. M.» Text bleiben.
 */
function createNumberReader() {
    let base = null;
    let single = null;
    let double = null;
    return text => {
        const found = leadingNumber(text);
        if (found) {
            [base, single, double] = [found.number, null, null];
            return found;
        }
        const match = base ? LETTER.exec(text) : null;
        if (!match) return null;
        if (!match[3].includes('\t') && /^(?:M\.|[a-z]\.|B\.)/.test(text.slice(match[0].length))) return null;
        const letters = match[1] + match[2];
        const previous = match[2] ? double : single;
        if (match[1] !== 'a' && !(previous && letters === successor(previous))) return null;
        if (match[2]) double = letters;
        else [single, double] = [letters, null];
        return { number: [base, single, double].filter(Boolean).join('.'), label: `${letters}.`, length: match[0].length };
    };
}

// ---------------------------------------------------------------- Dokument lesen

const SKIPPED = /^(p|Fallback|instrText|.*Pr)$/;
const inTextBox = node => {
    for (let n = node.parentNode; n; n = n.parentNode) if (n.localName === 'txbxContent') return true;
    return false;
};

/** Text eines Absatzes und ob er ganz fett ist */
function readParagraph(p, style, styles) {
    let text = '';
    let bold = true;
    const add = (part, isBold) => {
        text += part;
        if (part.trim() && !isBold) bold = false;
    };
    const walk = (node, isBold) => {
        for (const el of elements(node)) {
            const name = el.localName;
            if (name === 't') add(el.textContent, isBold);
            else if (name === 'tab') add('\t', isBold);
            else if (name === 'br' || name === 'cr') add(' ', isBold);
            else if (name === 'r') {
                const rPr = child(el, 'rPr');
                const runStyle = value(path(rPr, 'rStyle'));
                walk(el, toggle(path(rPr, 'b')) ?? (runStyle ? styles(runStyle).bold : undefined) ?? style.bold);
            } else if (!SKIPPED.test(name)) walk(el, isBold);
        }
    };
    walk(p, style.bold);
    return { text: text.trim(), bold };
}

/** Öffnet die Datei und löst auf, was über mehrere Absätze reicht und beim Kürzen zerrissen würde. */
async function openForSelection(data) {
    const pkg = await openPackage(data);
    cleanPackage(pkg);
    const [mainPath, doc] = [...pkg.xml].find(([p, d]) => p.startsWith('word/') && d.documentElement.localName === 'document');
    const body = child(doc.documentElement, 'body');
    if (!body) throw new Error('Die Word-Datei enthält keinen Text.');

    freezeFields(body, () => true); // Verweise und Inhaltsverzeichnis: zuletzt gezeigter Text
    for (const name of ['bookmarkStart', 'bookmarkEnd']) all(body, name).forEach(remove);
    for (let wrapper; (wrapper = elements(body).find(el => ['sdt', 'customXml', 'smartTag'].includes(el.localName)));) {
        if (wrapper.localName === 'sdt') {
            const content = child(wrapper, 'sdtContent');
            if (content) {
                body.insertBefore(content, wrapper);
                unwrap(content);
            }
            remove(wrapper);
        } else unwrap(wrapper);
    }

    const partNamed = name => [...pkg.xml].find(([p, d]) => p.startsWith('word/') && !/^word\/glossary\//.test(p) && d.documentElement.localName === name)?.[1];
    const styles = readStyles(partNamed('styles'));
    const next = createNumbering(partNamed('numbering'));

    const blocks = elements(body).filter(el => el.localName !== 'sectPr').map(element => {
        const paragraphs = (element.localName === 'p' ? [element] : all(element, 'p')).filter(p => isWord(p) && !inTextBox(p)).map(p => {
            const pPr = child(p, 'pPr');
            const style = styles(value(path(pPr, 'pStyle')));
            const own = path(pPr, 'numPr');
            const ownId = value(path(own, 'numId'));
            const ownLevel = value(path(own, 'ilvl'));
            const num = own
                ? { id: ownId ?? style.num?.id, level: ownLevel === null ? (ownId ? 0 : null) : Number(ownLevel), style: style.num?.style }
                : style.num;
            return { p, style, ownList: !!ownId, numbering: num?.id && num.id !== '0' ? next(num) : null, ...readParagraph(p, style, styles) };
        });
        const isTable = element.localName === 'tbl';
        return { element, isTable, paragraphs, isContents: !isTable && /^(toc|verzeichnis) ?\d/i.test(paragraphs[0]?.style.name ?? '') };
    });
    return { pkg, mainPath, doc, body, blocks };
}

const isShortTitle = rest => rest.length > 0 && rest.length <= 160 && !/[.;:!?]$/.test(rest.replace(/_+\.?$/, ''));

function findSections(blocks) {
    const read = createNumberReader();
    const sections = [];
    blocks.forEach((block, index) => {
        if (block.isContents) return;
        const [first] = block.paragraphs;
        const text = block.paragraphs.map(({ text }) => text).filter(Boolean).join(' | ');
        let start = null;
        if (text && !block.isTable) {
            const auto = first.numbering && !first.numbering.bullet ? first.numbering.text : '';
            const full = auto ? `${auto}\t${first.text}` : first.text;
            const found = first.numbering?.bullet ? null : read(full);
            const outline = first.style.outline ?? 9;
            if (found) {
                const rest = full.slice(found.length).trim();
                start = { label: found.label, level: found.number.split('.').length, isTitle: isShortTitle(rest) || (first.bold && rest.length <= 300), text: rest };
            } else if (outline < 9) {
                start = { label: auto, level: outline, isTitle: true, text: first.text };
            } else if (first.bold && first.text.length <= 60) {
                start = { label: auto, level: 0, isTitle: true, text: first.text };
            }
        }
        if (!start && text && sections.length === 0) start = { label: '', level: 0, isTitle: false, text };
        if (start) sections.push({ ...start, text: start.text.replace(/\s+/g, ' ').slice(0, 200), from: index });
        if (sections.length > 0) sections.at(-1).to = index + 1;
    });
    return sections;
}

/**
 * @returns {Promise<Array<{ label: string, level: number, isTitle: boolean, text: string, from: number, to: number }>>}
 *          from/to: Absätze bzw. Tabellen des Dokuments, to ist nicht mehr dabei
 */
export async function readWordSections(data) {
    return findSections((await openForSelection(data)).blocks);
}

// ---------------------------------------------------------------- Kürzen

// Elemente, die in den Absatzeigenschaften vor der Nummerierung stehen müssen
const BEFORE_NUMBERING = ['pStyle', 'keepNext', 'keepLines', 'pageBreakBefore', 'framePr', 'widowControl'];

/** Schreibt die automatische Nummer in den Text, sonst begänne die Zählung in der gekürzten Datei neu. */
function writeNumber(doc, { p, style, ownList, numbering }) {
    const { namespaceURI, prefix } = p;
    const make = name => doc.createElementNS(namespaceURI, prefix ? `${prefix}:${name}` : name);
    const { definition } = numbering;

    let pPr = child(p, 'pPr');
    if (!pPr) {
        pPr = make('pPr');
        p.insertBefore(pPr, p.firstChild);
    }
    const oldNumPr = child(pPr, 'numPr');
    if (oldNumPr) remove(oldNumPr);
    const numPr = make('numPr');
    const numId = make('numId');
    numId.setAttributeNS(namespaceURI, prefix ? `${prefix}:val` : 'val', '0');
    numPr.appendChild(numId);
    pPr.insertBefore(numPr, elements(pPr).find(el => !BEFORE_NUMBERING.includes(el.localName)) ?? null);

    // Der Einzug kam bisher von der Nummerierung
    if (definition.indent && !child(pPr, 'ind') && (ownList || !style.indent)) {
        const after = ['contextualSpacing', 'mirrorIndents', 'suppressOverlap', 'jc', 'textDirection', 'textAlignment',
            'textboxTightWrap', 'outlineLvl', 'divId', 'cnfStyle', 'rPr', 'sectPr', 'pPrChange'];
        pPr.insertBefore(doc.importNode(definition.indent, true), elements(pPr).find(el => after.includes(el.localName)) ?? null);
    }

    const run = make('r');
    const format = definition.rPr && elements(definition.rPr).length > 0 ? definition.rPr : child(pPr, 'rPr');
    if (format) run.appendChild(doc.importNode(format, true));
    const t = make('t');
    t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
    t.appendChild(doc.createTextNode(numbering.text + (definition.suffix === 'space' ? ' ' : '')));
    run.appendChild(t);
    if (definition.suffix === 'tab') run.appendChild(make('tab'));
    p.insertBefore(run, pPr.nextSibling);
}

/** Alle Teile, die über Beziehungen erreichbar sind */
function reachableParts({ xml }) {
    const seen = new Set();
    const visit = relsPath => {
        const rels = xml.get(relsPath);
        if (!rels) return;
        for (const rel of all(rels, 'Relationship')) {
            if (rel.getAttribute('TargetMode') === 'External') continue;
            const target = resolveTarget(relsPath, rel.getAttribute('Target') ?? '');
            if (seen.has(target)) continue;
            seen.add(target);
            visit(relsPathOf(target));
        }
    };
    visit('_rels/.rels');
    return seen;
}

// Beziehungen, auf die im Text verwiesen wird. Andere (Formatvorlagen, Einstellungen …) gelten ohne Verweis.
const REFERENCED = /\/(image|hyperlink|header|footer|oleObject|package|control|chart\w*|diagram\w*|aFChunk|subDocument|video|audio|media|frame)$/i;

/** Entfernt, was nur zu weggelassenen Teilen gehörte: Fussnoten, Bilder, Kopfzeilen, Links, Objekte. */
function removeOrphans(pkg, mainPath, doc) {
    const { zip, xml } = pkg;
    const before = reachableParts(pkg);
    const owners = [mainPath];

    for (const kind of ['footnote', 'endnote']) {
        const used = new Set(all(doc, `${kind}Reference`).map(ref => value(ref, 'id')));
        for (const [partPath, notes] of xml) {
            if (notes.documentElement.localName !== `${kind}s`) continue;
            owners.push(partPath);
            for (const note of elements(notes.documentElement)) {
                const type = attribute(note, 'type')?.value ?? 'normal';
                if (type === 'normal' && !used.has(value(note, 'id'))) remove(note);
            }
        }
    }
    for (const owner of owners) {
        const rels = xml.get(relsPathOf(owner));
        if (!rels) continue;
        const ids = new Set(Array.from(xml.get(owner).getElementsByTagNameNS('*', '*'))
            .flatMap(el => Array.from(el.attributes).map(a => a.value)));
        for (const rel of all(rels, 'Relationship')) {
            if (REFERENCED.test(rel.getAttribute('Type') ?? '') && !ids.has(rel.getAttribute('Id'))) remove(rel);
        }
    }

    const after = reachableParts(pkg);
    const orphans = [...before].filter(part => !after.has(part));
    for (const part of orphans) {
        for (const file of [part, relsPathOf(part)]) {
            delete zip.files[file];
            xml.delete(file);
        }
    }
    for (const override of all(xml.get('[Content_Types].xml'), 'Override')) {
        if (orphans.includes(override.getAttribute('PartName').replace(/^\//, ''))) remove(override);
    }
}

/**
 * Kürzt die Word-Datei auf die gewählten Abschnitte. Das Inhaltsverzeichnis fällt weg, weil es auch
 * die Titel der weggelassenen Teile nennt.
 * @param {ArrayBuffer|Uint8Array} data
 * @param {Array<{ from: number, to: number }>} sections - aus readWordSections
 * @returns {Promise<Uint8Array>}
 */
export async function cropWordDocument(data, sections) {
    const { pkg, mainPath, doc, body, blocks } = await openForSelection(data);
    const keep = (block, index) => !block.isContents && sections.some(({ from, to }) => index >= from && index < to);

    let previous = null;
    blocks.forEach((block, index) => {
        if (!keep(block, index)) {
            remove(block.element);
            return;
        }
        for (const paragraph of block.paragraphs) {
            if (paragraph.numbering && !paragraph.numbering.bullet) writeNumber(doc, paragraph);
        }
        // Zwei Tabellen ohne Absatz dazwischen zeigt Word als eine einzige
        if (block.isTable && previous?.isTable) {
            const { namespaceURI, prefix } = body;
            body.insertBefore(doc.createElementNS(namespaceURI, prefix ? `${prefix}:p` : 'p'), block.element);
        }
        previous = block;
    });
    removeOrphans(pkg, mainPath, doc);
    return savePackage(pkg);
}
