import { beforeEach, describe, expect, it, vi } from 'vitest';

// Die Methoden der Komponente laufen ohne DOM; Datei und Erkennung sind vorgegeben
const detected = vi.hoisted(() => ({ entities: [] }));
vi.hoisted(() => {
    globalThis.localStorage = { getItem: () => null, setItem() {} };
    globalThis.window = { location: { search: '' } };
});
vi.mock('../src/utils/fileProcessor.js', () => ({
    processFile: async file => ({ success: true, text: file.text }),
    validateFile: () => ({ valid: true }),
    getFileNameWithoutExtension: name => name,
    isWordFilename: () => false,
    SUPPORTED_EXTENSIONS: []
}));
vi.mock('../src/utils/wordDocument.js', () => ({}));
vi.mock('../src/utils/iframeAnonymizer.js', () => ({
    default: { backend: null, incomplete: null, detectEntities: async () => structuredClone(detected.entities) }
}));
vi.mock('../src/models/modelStore.js', () => ({ models: [], formatBytes() {}, getStatus() {}, modelSize() {} }));

const { default: BatchAnonymizer } = await import('../src/components/BatchAnonymizer.vue');

const TEXT = 'Hans Meier, Beschuldigter Meier, Peter Keller, Anna Huber.';
const settle = () => new Promise(resolve => setTimeout(resolve, 5));

async function open({ courtStyle }) {
    const vm = { ...BatchAnonymizer.data(), $refs: {}, $nextTick: fn => fn?.() };
    for (const [name, fn] of Object.entries(BatchAnonymizer.methods)) vm[name] = fn.bind(vm);
    for (const [name, def] of Object.entries(BatchAnonymizer.computed)) {
        Object.defineProperty(vm, name, { get: () => (def.get ?? def).call(vm) });
    }
    vm.exclusionList = 'Beschuldigter';
    vm.courtStyle = courtStyle;
    await vm.testAnonymization({ name: 'a.txt', text: TEXT }, true);

    const act = fn => async (...args) => { fn(...args); await settle(); };
    return {
        vm,
        text: () => vm.testPreviewResult.anonymizedText,
        choices: () => vm.placeholderSuggestions.map(s => s.value),
        merge: act(vm.mergeEntity),
        unmerge: act(vm.unmergeEntity),
        setPlaceholder: act((name, value) => {
            vm.editingPlaceholderValue = value;
            vm.saveCustomPlaceholder(vm.findEntityByName(name));
        })
    };
}

beforeEach(() => {
    detected.entities = ['Hans Meier', 'Beschuldigter Meier', 'Peter Keller', 'Anna Huber']
        .map((name, i) => ({ id: i + 1, name, type: 'person' }));
});

describe('Entitäten zusammenlegen', () => {
    it('lässt Wörter der Negativliste stehen, auch wenn der Platzhalter getauscht ist', async () => {
        const app = await open({ courtStyle: true });
        await app.setPlaceholder('Hans Meier', 'C.________');
        await app.merge('Beschuldigter Meier', 'Hans Meier');
        expect(app.text()).toBe('C.________, Beschuldigter C.________, A.________, D.________.');
    });

    it('bietet den frei gewordenen Platzhalter weiter an und vergibt ihn nach dem Aufheben nicht doppelt', async () => {
        const app = await open({ courtStyle: true });
        await app.merge('Hans Meier', 'Beschuldigter Meier');
        expect(app.choices()).toEqual(['A.________', 'B.________', 'C.________', 'D.________']);

        await app.setPlaceholder('Hans Meier', 'A.________');
        expect(app.text()).toBe('A.________, Beschuldigter A.________, C.________, D.________.');

        await app.unmerge('Hans Meier');
        expect(app.text()).toBe('B.________, Beschuldigter A.________, C.________, D.________.');
    });

    it('tauscht den Platzhalter der ganzen Gruppe mit einer anderen Entität', async () => {
        const app = await open({ courtStyle: true });
        await app.merge('Hans Meier', 'Beschuldigter Meier');
        await app.setPlaceholder('Hans Meier', 'C.________');
        expect(app.text()).toBe('C.________, Beschuldigter C.________, B.________, D.________.');
    });

    it('lässt die übrigen Buchstaben nicht nachrücken, wenn der Gerichtsmodus erst später gewählt wird', async () => {
        const app = await open({ courtStyle: false });
        app.vm.courtStyle = true;
        app.vm.handleCourtStyleChange();
        await settle();
        await app.setPlaceholder('Peter Keller', 'B.________');
        await app.merge('Beschuldigter Meier', 'Hans Meier');
        expect(app.text()).toBe('A.________, Beschuldigter A.________, B.________, D.________.');
        await app.setPlaceholder('Anna Huber', 'C.________');
        expect(app.text()).toBe('A.________, Beschuldigter A.________, B.________, C.________.');
    });

    it('entfernt mit der Datei auch Ergebnis und Korrekturen', async () => {
        const app = await open({ courtStyle: true });
        await app.merge('Hans Meier', 'Beschuldigter Meier');
        await app.setPlaceholder('Hans Meier', 'C.________');
        app.vm.clearSingleFile();
        expect(app.vm).toMatchObject({
            testPreviewFile: null, testPreviewResult: null, singleFileRawText: null, testPreviewDetectedEntities: null,
            wordSource: null, courtEntityMappings: {}, customPlaceholders: {}
        });
    });

    it('schlägt nur Passendes vor und führt den Rest getrennt auf', async () => {
        const app = await open({ courtStyle: true });
        expect(app.vm.getMergeSuggestions('Hans Meier', 'person')).toEqual([
            { label: 'Passend', names: ['Beschuldigter Meier'] },
            { label: 'Weitere derselben Kategorie', names: ['Anna Huber', 'Peter Keller'] }
        ]);
    });
});
