import { describe, it, expect } from 'vitest';
import { splitIntoChunks, splitInHalves } from '../src/utils/textChunks.js';

describe('splitIntoChunks', () => {
  it('lässt kurze Texte ganz', () => {
    expect(splitIntoChunks('Hans Muster', 100)).toEqual(['Hans Muster']);
  });

  it('verliert keine Zeichen und hält die Höchstlänge ein', () => {
    const text = 'Am 1. März begab sich Hans Muster nach Luzern. '.repeat(200) + 'Ende';
    const chunks = splitIntoChunks(text, 500);
    expect(chunks.join('')).toBe(text);
    expect(chunks.every(c => c.length <= 500)).toBe(true);
  });

  it('schneidet nicht mitten in einem Wort', () => {
    const text = 'Petra Schröder wohnt in Kriens '.repeat(100);
    for (const c of splitIntoChunks(text, 333).slice(0, -1)) expect(c).toMatch(/\s$/);
  });

  it('bevorzugt Absätze', () => {
    const text = 'a'.repeat(70) + '\n' + 'b '.repeat(40);
    expect(splitIntoChunks(text, 100)[0]).toBe('a'.repeat(70) + '\n');
  });

  it('teilt ein Wort ohne Leerraum notfalls hart', () => {
    expect(splitIntoChunks('x'.repeat(250), 100)).toEqual(['x'.repeat(100), 'x'.repeat(100), 'x'.repeat(50)]);
  });
});

describe('splitInHalves', () => {
  it('teilt an einer Wortgrenze, ohne Text zu verlieren', () => {
    const text = 'Hans Muster wohnt an der Bahnhofstrasse in Luzern';
    const parts = splitInHalves(text);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join('')).toBe(text);
  });
});
