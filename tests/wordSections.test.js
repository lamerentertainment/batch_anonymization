import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import JSZip from 'jszip';
import { beforeAll, describe, expect, it } from 'vitest';
import { toggleSection } from '../src/utils/sectionChoice.js';
import { anonymizeWord, extractWordText } from '../src/utils/wordDocument.js';
import { cropWordDocument, readWordSections } from '../src/utils/wordSections.js';

beforeAll(() => Object.assign(globalThis, { DOMParser, XMLSerializer }));

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const lvl = (i, format, text, extra = '', ppr = '') => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${format}"/>${extra}<w:lvlText w:val="${text}"/><w:pPr><w:ind w:left="${(i + 1) * 500}" w:hanging="500"/></w:pPr>${ppr}</w:lvl>`;
const STYLES = `<w:styles ${NS}><w:style w:type="paragraph" w:default="1" w:styleId="N"><w:name w:val="Normal"/></w:style>
${[1, 2, 3].map(n => `<w:style w:type="paragraph" w:styleId="E${n}"><w:name w:val="Ebene ${n}"/><w:basedOn w:val="N"/><w:pPr><w:numPr>${n === 2 ? '' : `<w:ilvl w:val="${n - 1}"/>`}<w:numId w:val="1"/></w:numPr></w:pPr></w:style>`).join('')}
<w:style w:type="paragraph" w:styleId="T"><w:name w:val="Titel"/><w:rPr><w:b/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="H2"><w:name w:val="heading 2"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="V"><w:name w:val="toc 1"/></w:style></w:styles>`;
const NUMBERING = `<w:numbering ${NS}><w:abstractNum w:abstractNumId="7">${lvl(0, 'decimal', '%1.')}${lvl(1, 'decimal', '%1.%2.', '<w:pStyle w:val="E2"/>')}${lvl(2, 'decimal', '%1.%2.%3.')}${lvl(3, 'lowerLetter', '%4.', '', '<w:rPr><w:b/></w:rPr>')}</w:abstractNum>
<w:abstractNum w:abstractNumId="8">${lvl(0, 'bullet', '•')}</w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="7"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="8"/></w:num></w:numbering>`;

const r = (text, props = '') => `<w:r><w:rPr>${props}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
const p = (style, content, pPr = '') => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${pPr}</w:pPr>${content}</w:p>`;
const list = (id, level) => `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr>`;
const field = (type) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;

async function makeDocx(body, { parts = {}, rels = '' } = {}) {
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/>'
        + ['word/document.xml', ...Object.keys(parts)].map(path => `<Override PartName="/${path}" ContentType="application/xml"/>`).join('') + '</Types>');
    zip.file('_rels/.rels', `<Relationships xmlns="x"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`);
    zip.file('word/_rels/document.xml.rels', `<Relationships xmlns="x"><Relationship Id="s1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="s2" Type="${REL}/numbering" Target="numbering.xml"/>${rels}</Relationships>`);
    zip.file('word/document.xml', `<w:document ${NS}><w:body>${body}<w:sectPr/></w:body></w:document>`);
    zip.file('word/styles.xml', STYLES);
    zip.file('word/numbering.xml', NUMBERING);
    for (const [path, content] of Object.entries(parts)) zip.file(path, content);
    return zip.generateAsync({ type: 'uint8array' });
}

async function filesOf(data) {
    const zip = await JSZip.loadAsync(data);
    const files = {};
    for (const path of Object.keys(zip.files)) if (!zip.files[path].dir) files[path] = await zip.file(path).async('string');
    return files;
}
const outline = sections => sections.map(s => [s.label, s.level, s.text]);

const JUDGMENT = p('', r('Rubrum')) + p('T', r('Erwägungen')) + p('E1', r('Betrug')) + p('E2', r('Hans Müller handelte.')) + p('', r('Folgeabsatz'))
    + p('E2', r('Weiter.')) + p('E1', r('Kosten')) + p('E2', r('Die Kosten trägt Petra Geheim.'));

describe('Abschnitte einer Word-Datei', () => {
    it('gliedert nach automatischen Nummern und Zwischentiteln', async () => {
        const sections = await readWordSections(await makeDocx(JUDGMENT));
        expect(outline(sections)).toEqual([
            ['', 0, 'Rubrum'], ['', 0, 'Erwägungen'], ['1', 1, 'Betrug'], ['1.1', 2, 'Hans Müller handelte.'],
            ['1.2', 2, 'Weiter.'], ['2', 1, 'Kosten'], ['2.1', 2, 'Die Kosten trägt Petra Geheim.']]);
        expect([sections[3].from, sections[3].to]).toEqual([3, 5]);
    });

    it('erkennt geschriebene Nummern, Buchstaben und Überschriften, aber keine Daten und Abkürzungen', async () => {
        const sections = await readWordSections(await makeDocx(
            p('', r('7.1') + '<w:r><w:tab/></w:r>' + r('Von Hand')) + p('', r('3. April 2020 war er da.')) + p('', r('a. Erstens')) + p('', r('z. B. nicht'))
            + p('', r('b. Zweitens')) + p('H2', r('Eine Überschrift.')) + p('', r('Text')) + p('', r('Punkt'), list(2, 0))));
        expect(outline(sections)).toEqual([['7.1', 2, 'Von Hand'], ['a.', 3, 'Erstens'], ['b.', 3, 'Zweitens'], ['', 1, 'Eine Überschrift.']]);
    });

    it('zählt ab 0, wenn die Liste keinen Startwert angibt', async () => {
        const zip = await JSZip.loadAsync(await makeDocx(p('E1', r('A')) + p('E1', r('B'))));
        zip.file('word/numbering.xml', NUMBERING.replace('<w:start w:val="1"/>', ''));
        const data = await zip.generateAsync({ type: 'uint8array' });
        expect(await extractWordText(await cropWordDocument(data, [{ from: 0, to: 2 }]))).toBe('0.\tA\n\n1.\tB');
    });

    it('nimmt beim Anwählen die Unterabschnitte mit', () => {
        const sections = [0, 1, 2, 2, 1].map(level => ({ level }));
        expect(toggleSection(sections, [], 1)).toEqual([1, 2, 3]);
        expect(toggleSection(sections, [1, 2, 3, 4], 1)).toEqual([4]);
    });
});

describe('Word-Datei kürzen', () => {
    const crop = async (docx, labels) => cropWordDocument(docx, (await readWordSections(docx)).filter(s => labels.includes(s.label || s.text)));

    it('behält Nummern, Einzug und Folgeabsätze der gewählten Teile', async () => {
        const data = await crop(await makeDocx(JUDGMENT), ['1.2', '2.1']);
        expect(await extractWordText(data)).toBe('1.2.\tWeiter.\n\n2.1.\tDie Kosten trägt Petra Geheim.');
        const xml = (await filesOf(data))['word/document.xml'];
        expect(xml).toContain('<w:pStyle w:val="E2"/><w:numPr><w:numId w:val="0"/></w:numPr><w:ind w:left="1000" w:hanging="500"/>');
        expect(outline(await readWordSections(data))).toEqual([['1.2', 2, 'Weiter.'], ['2.1', 2, 'Die Kosten trägt Petra Geheim.']]);
    });

    it('nimmt das Format der Nummer mit und lässt Aufzählungszeichen automatisch', async () => {
        const data = await crop(await makeDocx(p('E1', r('A')) + p('', r('B'), list(1, 3)) + p('', r('C'), list(1, 3)) + p('', r('D'), list(2, 0))), ['b.']);
        const xml = (await filesOf(data))['word/document.xml'];
        expect(xml).toContain('<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">b.</w:t><w:tab/></w:r>');
        expect(xml).toContain('<w:numId w:val="2"/>');
    });

    it('lässt von weggelassenen Teilen nichts in der Datei', async () => {
        const image = id => `<w:r><w:drawing><blip r:embed="${id}"/></w:drawing></w:r>`;
        const note = id => `<w:r><w:footnoteReference w:id="${id}"/></w:r>`;
        const docx = await makeDocx(
            p('V', field('begin') + '<w:r><w:instrText>TOC</w:instrText></w:r>' + field('separate') + r('Geheimer Titel')) + p('', field('end'))
            + `<w:sdt><w:sdtContent>${p('E1', '<w:bookmarkStart w:id="1" w:name="Geheim"/>' + r('Geheim') + note(2) + image('i1') + `<w:hyperlink r:id="l1">${r('Link')}</w:hyperlink>`)}${p('E1', r('Bleibt') + note(3) + image('i2'))}</w:sdtContent></w:sdt>`, {
                rels: `<Relationship Id="i1" Type="${REL}/image" Target="media/geheim.png"/><Relationship Id="i2" Type="${REL}/image" Target="media/bleibt.png"/>`
                    + `<Relationship Id="l1" Type="${REL}/hyperlink" Target="https://geheim.ch" TargetMode="External"/><Relationship Id="f" Type="${REL}/footnotes" Target="footnotes.xml"/>`,
                parts: {
                    'word/footnotes.xml': `<w:footnotes ${NS}><w:footnote w:type="separator" w:id="-1">${p('', '')}</w:footnote><w:footnote w:id="2">${p('', r('Geheime Note'))}</w:footnote><w:footnote w:id="3">${p('', r('Note'))}</w:footnote></w:footnotes>`,
                    'word/media/geheim.png': 'Geheim',
                    'word/media/bleibt.png': 'x',
                },
            });
        const files = await filesOf(await crop(docx, ['2']));
        expect(Object.keys(files).join() + Object.values(files).join()).not.toMatch(/geheim/i);
        expect(files['word/media/bleibt.png']).toBe('x');
        expect(files['word/footnotes.xml']).toContain('Note');
        expect(files['word/footnotes.xml']).toContain('separator');
        expect(files['word/styles.xml']).toBeTruthy();
        expect(files['word/document.xml']).not.toMatch(/fldChar|bookmark|sdt/);
    });

    it('lässt sich danach wie eine ganze Datei anonymisieren', async () => {
        const docx = await crop(await makeDocx(JUDGMENT), ['1.1']);
        const { data } = await anonymizeWord(docx, [{ id: 1, name: 'Hans Müller', type: 'person' }], { courtStyle: true });
        expect(await extractWordText(data)).toBe('1.1.\tA.________ handelte.\n\nFolgeabsatz');
    });

    it('trennt Tabellen, die durch das Kürzen aufeinanderstossen', async () => {
        const table = text => `<w:tbl><w:tr><w:tc>${p('', r(text))}</w:tc></w:tr></w:tbl>`;
        const docx = await makeDocx(p('E1', r('A')) + table('x') + p('E1', r('B')) + table('y'));
        const sections = await readWordSections(docx);
        const files = await filesOf(await cropWordDocument(docx, [{ from: 1, to: 2 }, { from: 3, to: 4 }]));
        expect(sections).toHaveLength(2);
        expect(files['word/document.xml']).toMatch(/<\/w:tbl><w:p\/><w:tbl>/);
    });
});
