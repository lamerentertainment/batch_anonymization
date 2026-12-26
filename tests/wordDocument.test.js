import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import JSZip from 'jszip';
import { beforeAll, describe, expect, it } from 'vitest';
import { processFile } from '../src/utils/fileProcessor.js';
import { anonymizeWord, extractWordText } from '../src/utils/wordDocument.js';

beforeAll(() => Object.assign(globalThis, { DOMParser, XMLSerializer }));

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
    + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
    + 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" '
    + 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const WML = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
const r = (text, props = '') => `<w:r>${props && `<w:rPr>${props}</w:rPr>`}<w:t xml:space="preserve"${text ? `>${text}</w:t>` : '/>'}</w:r>`;
const p = (...runs) => `<w:p>${runs.join('')}</w:p>`;
const instr = code => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve">${code}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>`;
const END = '<w:r><w:fldChar w:fldCharType="end"/></w:r>';

/** parts: { Pfad: XML }, rels: Beziehungen des Dokuments, types: { Pfad: Inhaltstyp } */
async function makeDocx(body, { parts = {}, rels = '', types = {} } = {}) {
    const zip = new JSZip();
    const overrides = { 'word/document.xml': `${WML}.document.main+xml`, ...types };
    zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
        + Object.entries(overrides).map(([path, type]) => `<Override PartName="/${path}" ContentType="${type}"/>`).join('') + '</Types>');
    zip.file('_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`);
    zip.file('word/_rels/document.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`);
    zip.file('word/document.xml', `<w:document ${NS}><w:body>${body}<w:sectPr/></w:body></w:document>`);
    for (const [path, xml] of Object.entries(parts)) zip.file(path, xml);
    return zip.generateAsync({ type: 'uint8array' });
}

const HANS = [{ id: 1, name: 'Hans Müller', type: 'person' }];
const COURT = { courtStyle: true };

async function run(docx, entities = HANS, options = {}) {
    const { data, warnings } = await anonymizeWord(docx, entities, options);
    const zip = await JSZip.loadAsync(data);
    const files = {};
    for (const path of Object.keys(zip.files)) if (!zip.files[path].dir) files[path] = await zip.file(path).async('string');
    return { data, files, body: files['word/document.xml'].match(/<w:body>(.*)<w:sectPr\/>/s)[1], everything: Object.values(files).join('\n'), warnings };
}

describe('Word-Datei anonymisieren', () => {
    it('ersetzt zerstückelte Namen und behält die Formatierung ringsum', async () => {
        const docx = await makeDocx(p('<w:pPr><w:jc w:val="center"/></w:pPr>', r('Herr Ha', '<w:b/>'), r('ns', '<w:i/>'), r(' Mül'), r('ler wohnt', '<w:u w:val="single"/>'), r(' hier')));
        const { body, warnings } = await run(docx, HANS, COURT);
        expect(body).toBe(p('<w:pPr><w:jc w:val="center"/></w:pPr>', r('Herr A.________', '<w:b/>'), r('', '<w:i/>'), r(''), r(' wohnt', '<w:u w:val="single"/>'), r(' hier')));
        expect(warnings).toEqual([]);
    });

    it('lässt Absätze ohne Fund unverändert', async () => {
        const text = `<w:p w:rsidR="00A1"><w:r><w:tab/><w:t>Erwägung &amp; Entscheid</w:t></w:r></w:p>`;
        expect((await run(await makeDocx(text + p(r('Hans Müller'))))).body).toBe(text + p(r('[1_person_a] [1_person_b]')));
    });

    it('übersieht weder bedingte Trennzeichen noch geschützte Bindestriche', async () => {
        const docx = await makeDocx(p(r('Hans Mül\u00ADler und Anna'), '<w:r><w:softHyphen/></w:r>', r(' Meier'), '<w:r><w:noBreakHyphen/></w:r>', r('Vogt')));
        const { body } = await run(docx, [...HANS, { id: 2, name: 'Anna Meier-Vogt', type: 'person' }], COURT);
        expect(body).toBe(p(r('A.________ und B.________'), '<w:r><w:softHyphen/></w:r>', r(''), '<w:r/>', r('')));
    });

    it('anonymisiert Tabellen, Kopfzeilen, Fussnoten und Textfelder und zeigt sie der Erkennung', async () => {
        const box = kind => `<mc:${kind}><w:txbxContent>${p(r('Feld: Hans Müller'))}</w:txbxContent></mc:${kind}>`;
        const docx = await makeDocx(
            `<w:tbl><w:tr><w:tc>${p(r('Zelle: Hans Müller'))}</w:tc></w:tr></w:tbl>`
            + `<w:p><w:r><mc:AlternateContent>${box('Choice')}${box('Fallback')}</mc:AlternateContent></w:r></w:p>`, {
                parts: {
                    'word/header1.xml': `<w:hdr ${NS}>${p(r('Kopf: Hans Müller'))}</w:hdr>`,
                    'word/footnotes.xml': `<w:footnotes ${NS}><w:footnote w:id="1">${p(r('Note: Hans Müller'))}</w:footnote></w:footnotes>`,
                },
            });
        expect(await extractWordText(docx)).toBe('Kopf: Hans Müller\n\nZelle: Hans Müller\n\nFeld: Hans Müller\n\nNote: Hans Müller');
        const { everything, data } = await run(docx, HANS, COURT);
        expect(everything).not.toMatch(/Hans|Müller/);
        expect(await extractWordText(data)).toBe('Kopf: A.________\n\nZelle: A.________\n\nFeld: A.________\n\nNote: A.________');
    });

    it('nimmt verfolgte Änderungen an und entfernt gelöschten Text', async () => {
        const by = 'w:id="1" w:author="Petra Geheim" w:date="2026-01-01T00:00:00Z"';
        const docx = await makeDocx(
            p(r('Neu: '), `<w:ins ${by}>${r('eingefügt')}</w:ins>`, `<w:del ${by}><w:r><w:delText>Alter Name</w:delText></w:r></w:del>`)
            + p(`<w:pPr><w:rPr><w:del ${by}/></w:rPr></w:pPr>`, r('erster '))
            + p('<w:pPr><w:jc w:val="left"/></w:pPr>', r('zweiter', `<w:b/><w:rPrChange ${by}><w:rPr/></w:rPrChange>`))
            + `<w:tbl><w:tr><w:trPr><w:del ${by}/></w:trPr><w:tc>${p(r('weg'))}</w:tc></w:tr><w:tr><w:trPr><w:ins ${by}/></w:trPr><w:tc>${p(r('da'))}</w:tc></w:tr></w:tbl>`);
        const { body } = await run(docx);
        expect(body).toBe(p(r('Neu: '), r('eingefügt'))
            + p('<w:pPr><w:jc w:val="left"/></w:pPr>', r('erster '), r('zweiter', '<w:b/>'))
            + `<w:tbl><w:tr><w:trPr/><w:tc>${p(r('da'))}</w:tc></w:tr></w:tbl>`);
    });

    it('entfernt Kommentare, Dokumenteigenschaften und angehängte Daten samt Verweisen', async () => {
        const docx = await makeDocx(
            p('<w:commentRangeStart w:id="0"/>', r('Text'), '<w:commentRangeEnd w:id="0"/>', '<w:r><w:commentReference w:id="0"/></w:r>')
            + `<w:sdt><w:sdtPr><w:dataBinding w:xpath="/x" w:storeItemID="{1}"/></w:sdtPr><w:sdtContent>${p(r('Hans Müller'))}</w:sdtContent></w:sdt>`, {
                rels: `<Relationship Id="rId5" Type="${REL}/comments" Target="comments.xml"/><Relationship Id="rId6" Type="${REL}/customXml" Target="../customXml/item1.xml"/>`,
                types: { 'word/comments.xml': `${WML}.comments+xml`, 'docProps/custom.xml': 'application/vnd.openxmlformats-officedocument.custom-properties+xml' },
                parts: {
                    'word/comments.xml': `<w:comments ${NS}><w:comment w:id="0" w:author="Petra Geheim">${p(r('Geheim'))}</w:comment></w:comments>`,
                    'customXml/item1.xml': '<x>Geheim</x>',
                    'docProps/custom.xml': '<Properties>Geheim</Properties>',
                    'docProps/core.xml': '<cp:coreProperties xmlns:cp="c" xmlns:dc="d"><dc:creator>Petra Geheim</dc:creator></cp:coreProperties>',
                    'docProps/app.xml': '<Properties xmlns="e"><Company>Geheim AG</Company></Properties>',
                    'word/settings.xml': `<w:settings ${NS}><w:attachedTemplate r:id="rId1"/><w:docVars><w:docVar w:name="n" w:val="Geheim"/></w:docVars><w:zoom w:percent="100"/></w:settings>`,
                    'word/_rels/settings.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/attachedTemplate" Target="file:///C:/Users/geheim/a.dotx" TargetMode="External"/></Relationships>`,
                },
            });
        const { everything, files, body } = await run(docx);
        expect(everything).not.toMatch(/geheim|Müller|comment|customXml|dataBinding/i);
        expect(files['word/settings.xml']).toContain('<w:zoom w:percent="100"/>');
        expect(body.startsWith(p(r('Text')))).toBe(true);
    });

    it('entfernt verräterische Links, behält andere und Verweise im Dokument', async () => {
        const link = (id, text) => `<w:hyperlink r:id="${id}">${r(text)}</w:hyperlink>`;
        const rel = (id, target) => `<Relationship Id="${id}" Type="${REL}/hyperlink" Target="${target}" TargetMode="External"/>`;
        const docx = await makeDocx(p(r('Hans Müller '), link('a', 'Mail'), link('b', 'Seite'), link('c', 'BGer'))
            + p(instr(' HYPERLINK "https://x.ch/hans-m%C3%BCller" '), r('Profil'), END)
            + p(instr(' AUTHOR '), r('Hans Müller'), END)
            + p(instr(' PAGEREF _Toc1 \\h '), r('3'), END),
        { rels: rel('a', 'mailto:hm@x.ch') + rel('b', 'https://hansmüller.ch') + rel('c', 'https://www.bger.ch') });
        const { body, files } = await run(docx, HANS, COURT);
        expect(body).toBe(p(r('A.________ '), r('Mail'), r('Seite'), link('c', 'BGer'))
            + p('<w:r/><w:r/><w:r/>', r('Profil'), '<w:r/>')
            + p('<w:r/><w:r/><w:r/>', r('A.________'), '<w:r/>')
            + p(instr(' PAGEREF _Toc1 \\h '), r('3'), END));
        expect(files['word/_rels/document.xml.rels']).not.toMatch(/mailto|hansm/);
    });

    it('anonymisiert Alternativtexte', async () => {
        const { body } = await run(await makeDocx(p(r('Hans Müller')) + '<w:p><w:r><w:drawing><wp:docPr id="1" name="Bild 1" descr="Foto von Hans Müller"/></w:drawing></w:r></w:p>'), HANS, COURT);
        expect(body).toContain('descr="Foto von A.________"');
    });

    it('warnt vor Resten, Bildern und eingebetteten Objekten', async () => {
        const docx = await makeDocx(p('<w:bookmarkStart w:id="1" w:name="Müller"/>', r('Müller und Müllers Auto')), {
            parts: { 'word/media/image1.png': 'x', 'word/embeddings/a.xlsx': 'x' },
        });
        const { warnings } = await run(docx, [{ id: 1, name: 'Müller', type: 'person' }]);
        expect(warnings[0]).toMatch(/noch in der Datei: .*«Müllers»/);
        expect(warnings[0]).toContain('«Müller»');
        expect(warnings[1]).toMatch(/1 Bild /);
        expect(warnings[2]).toMatch(/eingebettete Objekte/);
    });

    it('weist alte .doc-Dateien und fremde Dateien verständlich ab', async () => {
        const doc = new Uint8Array([0xD0, 0xCF, 0x11, 0xE0]);
        await expect(anonymizeWord(doc, HANS)).rejects.toThrow('als .docx speichern');
        await expect(anonymizeWord(new Uint8Array([1, 2]), HANS)).rejects.toThrow('keine gültige Word-Datei');
        expect((await processFile(new File([doc], 'alt.doc'))).error).toContain('als .docx speichern');
    });
});
