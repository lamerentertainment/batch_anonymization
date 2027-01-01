// Zusage im ISDS-Konzept: Bibliotheken, die Dokumente oder das Modell verarbeiten, sind auf eine
// genaue Version festgelegt (kein ^ oder ~), und package-lock.json enthält dieselbe.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = file => JSON.parse(readFileSync(join(import.meta.dirname, '..', file), 'utf8'));
const pkg = read('package.json');
const lock = read('package-lock.json');

const PINNED = [
    '@huggingface/tokenizers',
    '@noble/hashes',
    'jszip',
    'mammoth',
    'onnxruntime-web',
    'pdfjs-dist',
    'turndown',
];

describe('Bibliotheken', () => {
    it.each(PINNED)('%s ist auf eine genaue Version festgelegt', name => {
        expect(pkg.dependencies[name]).toMatch(/^\d+\.\d+\.\d+$/);
        expect(lock.packages[`node_modules/${name}`].version).toBe(pkg.dependencies[name]);
    });
});
