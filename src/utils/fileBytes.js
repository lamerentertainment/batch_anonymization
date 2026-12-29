/**
 * Liest jede ausgewählte Datei nur einmal vom Laufwerk und behält den Inhalt im Arbeitsspeicher.
 *
 * Jeder Lesezugriff kann am Arbeitsplatz eine Warnung von Windows auslösen (Schutz vor Datenverlust).
 * Ohne diesen Zwischenspeicher käme sie bei jeder Einstellung erneut, weil die Vorschau neu rechnet.
 * Der Inhalt wird freigegeben, sobald die App die Datei nicht mehr verwendet.
 */
const contents = new WeakMap();

/** @returns {Promise<ArrayBuffer>} eigene Kopie: pdf.js übergibt den Puffer an seinen Worker und leert ihn */
export async function readFileBytes(file) {
    if (!contents.has(file)) {
        const reading = file.arrayBuffer();
        contents.set(file, reading);
        // Nach einem Fehler (z. B. Warnung abgelehnt) soll ein neuer Versuch möglich sein
        reading.catch(() => contents.delete(file));
    }
    return (await contents.get(file)).slice(0);
}

export function releaseFileBytes(file) {
    contents.delete(file);
}
