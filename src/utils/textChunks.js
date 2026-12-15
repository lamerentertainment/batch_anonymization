/**
 * Teilt einen Text in Abschnitte für die Erkennung (GLiNER).
 *
 * Gemessen am 14.12.2026 (Chrome, WebGPU, fp16, 10 Typen, Text mit 49 771 Zeichen):
 * 12 000 Zeichen je Abschnitt stürzten bei einem Fussnotenteil ab («memory access out of bounds»)
 * und fanden kaum etwas; 4000 → 15 s / 92 Funde, 2000 → 8,8 s / 137, 1500 → 8,0 s / 152,
 * 1000 → 8,1 s / 164. Kleine Abschnitte sind schneller (der Aufwand wächst mit der Länge
 * überproportional), finden mehr und bleiben unter der Fensterlänge des Modells.
 */
export const CHUNK_LENGTH = 1500;

// Geschnitten wird an der letzten guten Grenze im hinteren Teil des Abschnitts:
// Absatz, sonst Satzende, sonst Leerraum; nur wenn nichts davon vorkommt, mitten im Wort.
const MIN_FILL = 0.6;

export function splitIntoChunks(text, maxLength = CHUNK_LENGTH) {
  const chunks = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + maxLength, text.length);
    if (end < text.length) end = cutPoint(text, start, end, maxLength);
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks;
}

function cutPoint(text, start, end, maxLength) {
  const window = text.slice(start, end);
  const min = Math.floor(maxLength * MIN_FILL);
  const candidates = [
    window.lastIndexOf('\n'),
    Math.max(window.lastIndexOf('. '), window.lastIndexOf('? '), window.lastIndexOf('! ')) + 1,
    window.search(/\s\S*$/),
  ];
  for (const pos of candidates) {
    if (pos >= min) return start + pos + 1;
  }
  return end;
}

/** Bei einem zweiten Versuch nach einem Absturz: in zwei Hälften, an einer Wortgrenze nahe der Mitte. */
export function splitInHalves(text) {
  if (text.length < 2) return [text];
  return splitIntoChunks(text, Math.ceil(text.length / 2) + 1).filter(part => part.trim());
}
