/**
 * Word-Dateien (.docx) anonymisieren und dabei Aufbau und Formatierung behalten.
 *
 * Eine .docx ist ein ZIP mit XML-Dateien («Teilen»). Geändert wird nur der Text an den Fundstellen;
 * Formatvorlagen, Nummerierung, Tabellen, Bilder und Seitenlayout bleiben, wie sie sind.
 *
 * Eine Word-Datei enthält aber mehr als den sichtbaren Text. Deshalb werden vorher
 * - Änderungen angenommen (gelöschter Text stünde sonst weiter in der Datei),
 * - Kommentare, Dokumenteigenschaften, angehängte XML-Daten und Signaturen entfernt,
 * - Felder mit Angaben zu Person oder Ablage in gewöhnlichen Text umgewandelt.
 *
 * Elemente werden über ihren lokalen Namen gesucht, weil Word für dieselben Elemente zwei
 * Namensräume kennt («transitional» und «strict»).
 */
import JSZip from 'jszip';
import anonymizerService from './anonymizer.js';

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NO_FOLDERS = { createFolders: false };

// Teile, die ganz wegfallen (nach Inhaltstyp bzw. Pfad)
const DROPPED_TYPES = /(comments\w*|people|custom-properties)\+xml$/i;
const DROPPED_PATHS = /^(word\/(comments\w*|people)\.xml|customXml\/.*|docProps\/(custom\.xml|thumbnail\..*)|_xmlsignatures\/.*)$/i;

// Felder, die bleiben dürfen: Sie rechnen nur oder verweisen innerhalb des Dokuments. Alle anderen
// (AUTHOR, FILENAME, DOCPROPERTY, MERGEFIELD, INCLUDETEXT …) werden zu gewöhnlichem Text.
const KEPT_FIELDS = new Set(['PAGE', 'NUMPAGES', 'SECTION', 'SECTIONPAGES', 'REF', 'PAGEREF', 'NOTEREF', 'STYLEREF',
    'TOC', 'INDEX', 'SEQ', 'LISTNUM', 'AUTONUM', 'AUTONUMLGL', 'AUTONUMOUT', 'DATE', 'TIME', 'CREATEDATE', 'SAVEDATE',
    'PRINTDATE', 'FORMTEXT', 'FORMCHECKBOX', 'FORMDROPDOWN', 'EQ', 'SYMBOL', 'ADVANCE', '=']);

// Attribute mit lesbarem Text: [Element, Attribut]
const TEXT_ATTRIBUTES = [
    ...['docPr', 'cNvPr'].flatMap(el => [[el, 'descr'], [el, 'title'], [el, 'name']]),
    ['shape', 'alt'], ['shape', 'title'], ['rect', 'alt'], ['textpath', 'string'], ['imagedata', 'title'],
    ['tblCaption', 'val'], ['tblDescription', 'val'], ['hyperlink', 'tooltip'], ['hlinkClick', 'tooltip'],
    ['alias', 'val'], ['tag', 'val'], ['listItem', 'displayText'], ['listItem', 'value'],
    ['default', 'val'], ['helpText', 'val'], ['statusText', 'val'], ['listEntry', 'val'], ['lvlText', 'val'],
];
// Nur geprüft, nicht geändert: Andere Stellen im Dokument beziehen sich auf diese Namen
const CHECKED_ATTRIBUTES = [...TEXT_ATTRIBUTES, ['bookmarkStart', 'name']];

const PARAGRAPH = 'p';
const BREAKS = { tab: '\t', ptab: '\t', br: '\n', cr: '\n', noBreakHyphen: '-' };
const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/;

// ---------------------------------------------------------------- XML

export const all = (root, name) => Array.from(root.getElementsByTagNameNS('*', name));
export const elements = node => Array.from(node.childNodes).filter(n => n.nodeType === 1);
export const child = (node, name) => elements(node).find(n => n.localName === name);
export const remove = node => node.parentNode?.removeChild(node);
export const isWord = node => /wordprocessingml/.test(node.namespaceURI ?? '');
export const attribute = (node, name) => Array.from(node.attributes).find(a => a.localName === name);

export function unwrap(node) {
    while (node.firstChild) node.parentNode.insertBefore(node.firstChild, node);
    remove(node);
}

function parseXml(source, path) {
    const doc = new DOMParser().parseFromString(source, 'application/xml');
    if (!doc?.documentElement || doc.getElementsByTagName('parsererror').length > 0) {
        throw new Error(`Die Word-Datei ist beschädigt (${path}).`);
    }
    return doc;
}

function serializeXml(doc) {
    return XML_DECLARATION + new XMLSerializer().serializeToString(doc).replace(/^\s*<\?xml[^>]*\?>\s*/, '');
}

async function readXml(zip, path) {
    const bytes = await zip.file(path).async('uint8array');
    const encoding = bytes[0] === 0xFF && bytes[1] === 0xFE ? 'utf-16le'
        : bytes[0] === 0xFE && bytes[1] === 0xFF ? 'utf-16be' : 'utf-8';
    return parseXml(new TextDecoder(encoding).decode(bytes), path);
}

// ---------------------------------------------------------------- Paket

/** Wohin eine Beziehung zeigt: «word/_rels/document.xml.rels» + «../x.xml» → «x.xml» */
export function resolveTarget(relsPath, target) {
    if (target.startsWith('/')) return target.slice(1);
    const parts = relsPath.replace(/_rels\/[^/]*$/, '').split('/').filter(Boolean);
    for (const part of target.split('/')) {
        if (part === '..') parts.pop();
        else if (part !== '.') parts.push(part);
    }
    return parts.join('/');
}

// Lieber gar keine Ausgabe als eine, in der ein Teil mit Text übersehen wurde
const hasMainDocument = xml => [...xml].some(([path, doc]) => path.startsWith('word/') && doc.documentElement.localName === 'document');

export const relsPathOf = path => path.replace(/([^/]*)$/, '_rels/$1.rels');

/** Wirft bei alten .doc-Dateien und bei passwortgeschützten .docx (beides OLE statt ZIP). */
export function assertReadableWord(data) {
    const bytes = new Uint8Array(data);
    if (bytes[0] === 0xD0 && bytes[1] === 0xCF) {
        throw new Error('Altes Word-Format (.doc) oder passwortgeschützte Datei. Bitte in Word ohne Passwort als .docx speichern.');
    }
}

export async function openPackage(data) {
    assertReadableWord(data);
    let zip;
    try {
        zip = await JSZip.loadAsync(data);
    } catch {
        throw new Error('Die Datei ist keine gültige Word-Datei (.docx).');
    }
    if (!zip.file('[Content_Types].xml')) throw new Error('Die Datei ist keine gültige Word-Datei (.docx).');

    const xml = new Map();
    for (const path of Object.keys(zip.files)) {
        if (!zip.files[path].dir && /\.(xml|rels)$/i.test(path)) xml.set(path, await readXml(zip, path));
    }
    if (!hasMainDocument(xml)) throw new Error('Die Datei ist keine gültige Word-Datei (.docx).');
    return { zip, xml };
}

export function savePackage({ zip, xml }) {
    for (const [path, doc] of xml) zip.file(path, serializeXml(doc), NO_FOLDERS);
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', mimeType: DOCX_MIME });
}

function dropParts({ zip, xml }) {
    const types = xml.get('[Content_Types].xml');
    const dropped = new Set(Object.keys(zip.files).filter(path => DROPPED_PATHS.test(path)));
    for (const override of all(types, 'Override')) {
        const path = override.getAttribute('PartName').replace(/^\//, '');
        if (DROPPED_TYPES.test(override.getAttribute('ContentType'))) dropped.add(path);
        if (dropped.has(path)) remove(override);
    }
    for (const path of dropped) {
        for (const p of [path, relsPathOf(path)]) {
            delete zip.files[p];
            xml.delete(p);
        }
    }
    for (const [path, doc] of xml) {
        if (!path.endsWith('.rels')) continue;
        for (const rel of all(doc, 'Relationship')) {
            const external = rel.getAttribute('TargetMode') === 'External';
            const type = rel.getAttribute('Type') ?? '';
            if (/\/(attachedTemplate|mailMerge\w*)$/i.test(type)
                || (!external && dropped.has(resolveTarget(path, rel.getAttribute('Target') ?? '')))) remove(rel);
        }
    }
}

/** Dokumenteigenschaften (Autor, Firma, Titel …) leeren; Word füllt sie beim Speichern neu. */
function clearProperties({ xml }) {
    for (const [path, doc] of xml) {
        if (!/^(coreProperties|Properties)$/.test(doc.documentElement.localName) || !/^docProps\//i.test(path)) continue;
        while (doc.documentElement.firstChild) remove(doc.documentElement.firstChild);
    }
}

// ---------------------------------------------------------------- Bereinigen

/** Nimmt alle Änderungen der Änderungsverfolgung an. */
function acceptChanges(root) {
    for (const name of ['rPrChange', 'pPrChange', 'sectPrChange', 'tblPrChange', 'tblPrExChange', 'tblGridChange',
        'trPrChange', 'tcPrChange', 'numberingChange', 'cellIns', 'cellMerge',
        ...['moveFromRange', 'moveToRange', 'customXmlInsRange', 'customXmlDelRange', 'customXmlMoveFromRange', 'customXmlMoveToRange']
            .flatMap(range => [`${range}Start`, `${range}End`])]) {
        all(root, name).filter(isWord).forEach(remove);
    }
    for (const mark of all(root, 'cellDel').filter(isWord)) remove(mark.parentNode.parentNode);

    const deletedMarks = [];
    for (const del of [...all(root, 'del'), ...all(root, 'moveFrom')].filter(isWord)) {
        const parent = del.parentNode;
        if (parent?.localName === 'rPr' && parent.parentNode?.localName === 'pPr') {
            deletedMarks.push(parent.parentNode.parentNode);
        } else if (parent?.localName === 'trPr') {
            const row = parent.parentNode;
            const table = row.parentNode;
            remove(row);
            if (table && all(table, 'tr').length === 0) remove(table);
            continue;
        }
        remove(del);
    }
    for (const ins of [...all(root, 'ins'), ...all(root, 'moveTo')].filter(isWord)) unwrap(ins);

    // Gelöschte Absatzmarke: Der Absatz geht im folgenden auf. Reihenfolge wie im Dokument, damit
    // mehrere gelöschte Marken hintereinander alle im selben Absatz landen.
    const marked = new Set(deletedMarks);
    for (const p of all(root, PARAGRAPH).filter(el => marked.has(el))) {
        let next = p.nextSibling;
        while (next && next.nodeType !== 1) next = next.nextSibling;
        const properties = child(p, 'pPr');
        if (next?.localName !== PARAGRAPH || !isWord(next) || (properties && child(properties, 'sectPr'))) continue;
        const anchor = child(next, 'pPr')?.nextSibling ?? (child(next, 'pPr') ? null : next.firstChild);
        for (const node of Array.from(p.childNodes)) {
            if (node !== properties) next.insertBefore(node, anchor);
        }
        remove(p);
    }
}

function removeHiddenData(root) {
    for (const name of ['commentRangeStart', 'commentRangeEnd', 'permStart', 'permEnd', 'smartTagPr', 'customXmlPr',
        'attachedTemplate', 'docVars', 'mailMerge']) {
        all(root, name).filter(isWord).forEach(remove);
    }
    for (const reference of all(root, 'commentReference').filter(isWord)) {
        const run = reference.parentNode;
        remove(reference);
        if (elements(run).every(el => el.localName === 'rPr')) remove(run);
    }
    // Sonst setzte Word beim Öffnen wieder die Werte aus den angehängten XML-Daten ein
    all(root, 'dataBinding').forEach(remove);
}

const fieldType = instruction => instruction.trim().match(/^(=|[^\s\\"]+)/)?.[1].toUpperCase() ?? '';

/** Wandelt Felder, für die shouldFreeze(Typ, Anweisung) gilt, in ihren zuletzt gezeigten Text um. */
export function freezeFields(root, shouldFreeze) {
    for (const field of all(root, 'fldSimple').filter(isWord)) {
        const instruction = attribute(field, 'instr')?.value ?? '';
        if (shouldFreeze(fieldType(instruction), instruction)) {
            const data = child(field, 'fldData');
            if (data) remove(data);
            unwrap(field);
        }
    }

    const open = [];
    const frozen = [];
    for (const node of Array.from(root.getElementsByTagNameNS('*', '*'))) {
        const { localName } = node;
        if (localName === 'fldChar' && isWord(node)) {
            const type = attribute(node, 'fldCharType')?.value;
            if (type === 'begin') {
                for (const field of open) if (field.inCode) field.nodes.push(node);
                open.push({ inCode: true, instruction: '', nodes: [node] });
                continue;
            }
            const field = open.at(-1);
            if (!field) continue;
            field.nodes.push(node);
            if (type === 'separate') field.inCode = false;
            if (type === 'end') {
                open.pop();
                if (shouldFreeze(fieldType(field.instruction), field.instruction)) frozen.push(field);
            }
            for (const outer of open) if (outer !== field && outer.inCode) outer.nodes.push(node);
        } else if (localName === 'instrText' || localName === 't') {
            if (localName === 'instrText' && open.at(-1)?.inCode) open.at(-1).instruction += node.textContent;
            // Auch Ergebnisse verschachtelter Felder gehören zur (unsichtbaren) Anweisung des äusseren
            for (const field of open) if (field.inCode) field.nodes.push(node);
        }
    }
    for (const node of new Set(frozen.flatMap(field => field.nodes))) remove(node);
}

export function cleanPackage(pkg) {
    dropParts(pkg);
    clearProperties(pkg);
    for (const [path, doc] of pkg.xml) {
        if (!path.startsWith('word/') || path.endsWith('.rels')) continue;
        acceptChanges(doc);
        removeHiddenData(doc);
        freezeFields(doc, type => type !== 'HYPERLINK' && !KEPT_FIELDS.has(type));
    }
}

// ---------------------------------------------------------------- Text

/** Teile mit Text, in Lesereihenfolge: Kopfzeilen, Dokument, Fuss- und Endnoten, Fusszeilen, übrige */
function textParts({ xml }) {
    const order = ['hdr', 'document', 'footnotes', 'endnotes', 'ftr'];
    const rank = doc => {
        const index = order.indexOf(doc.documentElement.localName);
        return index < 0 ? order.length : index;
    };
    return [...xml]
        .filter(([path]) => path.startsWith('word/') && !path.endsWith('.rels'))
        .sort(([, a], [, b]) => rank(a) - rank(b));
}

const inFallback = node => {
    for (let n = node.parentNode; n; n = n.parentNode) if (n.localName === 'Fallback') return true;
    return false;
};

/**
 * Text eines Teils mit der Herkunft jedes Zeichens.
 * @returns {{ text: string, node: Array, offset: number[] }} node[i] ist das Element von Zeichen i
 *          (null zwischen Absätzen), offset[i] die Stelle darin (-1: das Element ist selbst das Zeichen)
 */
function readText(doc, { skipFallback = false } = {}) {
    const chars = [];
    const node = [];
    const offset = [];
    const push = (char, source, at) => {
        chars.push(char);
        node.push(source);
        offset.push(at);
    };
    const readRun = parent => {
        for (const el of elements(parent)) {
            const name = el.localName;
            if (name === PARAGRAPH || /Pr$/.test(name)) continue; // Textfelder: eigene Absätze
            if (name === 't') {
                const value = el.textContent;
                for (let i = 0; i < value.length; i++) {
                    if (INVISIBLE.test(value[i])) continue;
                    push(value[i] === '\u2011' ? '-' : value[i], el, i);
                }
            } else if (name in BREAKS) {
                push(BREAKS[name], el, -1);
            } else {
                readRun(el);
            }
        }
    };
    const endParagraph = () => {
        if (chars.length === 0 || node.at(-1) === null) return;
        push('\n', null, -1);
        push('\n', null, -1);
    };
    for (const p of all(doc, PARAGRAPH)) {
        if (skipFallback && inFallback(p)) continue;
        readRun(p);
        endParagraph();
    }
    // Beschriftungen von Diagrammen
    for (const cache of all(doc, 'strCache')) {
        for (const v of all(cache, 'v')) {
            v.textContent.split('').forEach((char, i) => push(char, v, i));
            endParagraph();
        }
    }
    return { text: chars.join(''), node, offset };
}

/** Trägt die Ersetzungen in die Textelemente ein; der Ersatz erhält die Formatierung der ersten Stelle. */
function applyEdits({ node, offset }, edits) {
    const changes = new Map(); // Textelement → [{ from, to, text }]
    for (const { start, end, text } of edits) {
        let pending = text;
        for (let i = start; i < end;) {
            const el = node[i];
            if (el === null || offset[i] < 0) {
                // Tabulator, Umbruch o. ä. mitten in der Fundstelle
                if (el) remove(el);
                i++;
                continue;
            }
            let last = i;
            while (last + 1 < end && node[last + 1] === el) last++;
            if (!changes.has(el)) changes.set(el, []);
            changes.get(el).push({ from: offset[i], to: offset[last] + 1, text: pending });
            pending = '';
            i = last + 1;
        }
    }
    for (const [el, list] of changes) {
        const value = el.textContent;
        let result = '';
        let pos = 0;
        for (const { from, to, text } of list) {
            result += value.slice(pos, from) + text;
            pos = to;
        }
        el.textContent = result + value.slice(pos);
        if (isWord(el)) el.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
    }
}

/**
 * Text der Word-Datei für die Erkennung: anders als bei mammoth samt Kopf- und Fusszeilen, Fussnoten,
 * Textfeldern und Diagrammbeschriftungen, ohne gelöschten Text und Kommentare.
 */
export async function extractWordText(data) {
    const pkg = await openPackage(data);
    cleanPackage(pkg);
    return textParts(pkg).map(([, doc]) => readText(doc, { skipFallback: true }).text).join('').trim();
}

// ---------------------------------------------------------------- Links und Kontrolle

const compact = s => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Verrät das Linkziel etwas? Lokale Pfade, E-Mail und Telefon immer, sonst nach den ersetzten Namen. */
function createLinkCheck(replaced) {
    const names = [...new Set(replaced.map(r => compact(r.text)))]
        .filter(name => (/\p{L}/u.test(name) ? name.length >= 4 : name.length >= 7));
    return target => {
        if (!/^(https?:|#)/i.test(target)) return true;
        let readable = target;
        try {
            readable = decodeURIComponent(target);
        } catch { /* ungültige Kodierung: wie geschrieben prüfen */ }
        const value = compact(readable);
        return names.some(name => value.includes(name));
    };
}

function removeLinks({ xml }, isSensitive) {
    for (const [relsPath, rels] of xml) {
        if (!relsPath.endsWith('.rels')) continue;
        const owner = xml.get(relsPath.replace(/_rels\/([^/]*)\.rels$/, '$1'));
        for (const rel of all(rels, 'Relationship')) {
            if (rel.getAttribute('TargetMode') !== 'External' || !isSensitive(rel.getAttribute('Target') ?? '')) continue;
            if (!/\/hyperlink$/.test(rel.getAttribute('Type') ?? '') || !owner) {
                // Verknüpfte Bilder, Vorlagen, Objekte: Der Verweis muss bestehen bleiben, der Pfad nicht
                rel.setAttribute('Target', 'file:///entfernt');
                continue;
            }
            const id = rel.getAttribute('Id');
            for (const name of ['hyperlink', 'hlinkClick', 'hlinkHover']) {
                for (const link of all(owner, name)) {
                    if (attribute(link, 'id')?.value !== id) continue;
                    if (name === 'hyperlink') unwrap(link);
                    else remove(link);
                }
            }
            remove(rel);
        }
    }
    for (const [path, doc] of xml) {
        if (!path.startsWith('word/') || path.endsWith('.rels')) continue;
        freezeFields(doc, (type, instruction) => {
            if (type !== 'HYPERLINK') return false;
            const target = instruction.replace(/\\[lot]\s+"[^"]*"/gi, '').match(/HYPERLINK\s+(?:"([^"]*)"|([^\s\\]+))/i);
            const url = target?.[1] ?? target?.[2];
            return url ? isSensitive(url.replace(/\\\\/g, '\\')) : false;
        });
        for (const name of ['shape', 'rect', 'group', 'oval', 'roundrect']) {
            for (const el of all(doc, name)) {
                const href = Array.from(el.attributes).find(a => a.name === 'href');
                if (href && isSensitive(href.value)) el.removeAttribute('href');
            }
        }
    }
}

function eachAttribute(doc, list, visit) {
    for (const [element, name] of list) {
        for (const el of all(doc, element)) {
            const attr = attribute(el, name);
            if (attr?.value) visit(attr);
        }
    }
}

const escapeRegex = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Durchsucht die fertige Datei nochmals nach allem, was ersetzt wurde. Findet auch gebeugte
 * Personennamen («Müllers»), welche die Ersetzung ganzer Wörter nicht trifft.
 * @returns {Promise<string[]>} gefundene Reste
 */
async function findLeftovers(data, replaced) {
    const { xml } = await openPackage(data);
    const texts = [];
    for (const [path, doc] of xml) {
        if (path.endsWith('.rels')) {
            for (const rel of all(doc, 'Relationship')) {
                if (rel.getAttribute('TargetMode') === 'External') texts.push(rel.getAttribute('Target'));
            }
        } else {
            texts.push(readText(doc).text);
            eachAttribute(doc, CHECKED_ATTRIBUTES, attr => texts.push(attr.value));
            for (const instr of all(doc, 'instrText')) texts.push(instr.textContent);
        }
    }
    const haystack = texts.join('\n');
    const lower = haystack.toLowerCase();

    const found = new Set();
    const seen = new Set();
    for (const { text, type } of replaced) {
        const key = `${type}|${text}`;
        if (seen.has(key) || !/\p{L}{3}|\d{4}/u.test(text)) continue;
        seen.add(key);
        if (!lower.includes(text.toLowerCase())) continue;
        const ending = /^person$/i.test(type) && text.length >= 4 ? "(?:['’]?s|es|n|sche[nrs]?)?" : '';
        const pattern = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escapeRegex(text)}${ending}(?![\\p{L}\\p{M}\\p{N}])`, 'giu');
        for (const match of haystack.matchAll(pattern)) found.add(match[0].replace(/\s+/g, ' '));
    }
    return [...found];
}

function contentWarnings({ zip, xml }) {
    const warnings = [];
    const paths = Object.keys(zip.files).filter(path => !zip.files[path].dir);
    const images = paths.filter(path => /^word\/media\//i.test(path)).length;
    if (images > 0) {
        warnings.push(`Enthält ${images === 1 ? '1 Bild' : `${images} Bilder`} (z. B. Logo, Unterschrift, Scan). Bilder werden nicht anonymisiert, bitte prüfen.`);
    }
    if (paths.some(path => /^word\/(embeddings|activeX)\//i.test(path))
        || [...xml.values()].some(doc => all(doc, 'altChunk').length > 0)) {
        warnings.push('Enthält eingebettete Objekte (z. B. Excel-Tabellen). Ihr Inhalt wird nicht anonymisiert, bitte prüfen oder in Word löschen.');
    }
    return warnings;
}

/**
 * Erstellt die anonymisierte Word-Datei.
 * @param {ArrayBuffer|Uint8Array} data - Original
 * @param {Array} entities - wie für anonymizerService.anonymizeText
 * @param {Object} options - wie für anonymizerService.anonymizeText
 * @returns {Promise<{ data: Uint8Array, warnings: string[] }>}
 */
export async function anonymizeWord(data, entities, options = {}) {
    const pkg = await openPackage(data);
    cleanPackage(pkg);

    const replaced = [];
    const anonymize = text => {
        const result = anonymizerService.anonymizeTracked(text, entities, { ...options, testPreviewMode: false });
        replaced.push(...result.replaced);
        return result;
    };
    for (const [, doc] of textParts(pkg)) {
        const content = readText(doc);
        applyEdits(content, anonymize(content.text).edits);
        eachAttribute(doc, TEXT_ATTRIBUTES, attr => {
            const { text } = anonymize(attr.value);
            if (text !== attr.value) attr.value = text;
        });
    }
    removeLinks(pkg, createLinkCheck(replaced));

    const output = await savePackage(pkg);

    const warnings = contentWarnings(pkg);
    const leftovers = await findLeftovers(output, replaced);
    if (leftovers.length > 0) {
        const shown = leftovers.slice(0, 8).map(text => `«${text}»`).join(', ');
        warnings.unshift(`Möglicherweise nicht vollständig anonymisiert, noch in der Datei: ${shown}${leftovers.length > 8 ? ' …' : ''}`);
    }
    return { data: output, warnings };
}
