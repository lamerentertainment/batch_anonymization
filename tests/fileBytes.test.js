import { describe, expect, it, vi } from 'vitest';
import { readFileBytes } from '../src/utils/fileBytes.js';
import { processFile } from '../src/utils/fileProcessor.js';

describe('Dateien nur einmal lesen', () => {
    it('liest die Datei für mehrere Durchgänge nur einmal vom Laufwerk', async () => {
        const file = new File(['Hans Meier'], 'a.txt', { type: 'text/plain' });
        const read = vi.spyOn(file, 'arrayBuffer');
        await Promise.all([processFile(file), processFile(file)]);
        expect((await processFile(file)).text).toBe('Hans Meier');
        expect(read).toHaveBeenCalledTimes(1);
    });

    it('gibt Kopien heraus, damit ein geleerter Puffer den Inhalt nicht zerstört', async () => {
        const file = new File(['abc'], 'a.pdf');
        const first = await readFileBytes(file);
        structuredClone(first, { transfer: [first] });
        expect(first.byteLength).toBe(0);
        expect((await readFileBytes(file)).byteLength).toBe(3);
    });

    it('versucht es nach einem Lesefehler erneut', async () => {
        const file = new File(['abc'], 'a.txt');
        vi.spyOn(file, 'arrayBuffer').mockRejectedValueOnce(new Error('gesperrt'));
        await expect(readFileBytes(file)).rejects.toThrow('gesperrt');
        expect((await readFileBytes(file)).byteLength).toBe(3);
    });
});
