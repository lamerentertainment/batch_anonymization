/**
 * Text, der sich zu jeder Ersetzung die Stelle im Original merkt.
 *
 * Der Anonymizer ersetzt in mehreren Durchgängen (eine Entität nach der anderen). Für reinen Text
 * genügt das Ergebnis; in einer Word-Datei muss dagegen jede Ersetzung an ihrer Stelle im Original
 * eingetragen werden, damit die Formatierung ringsum erhalten bleibt.
 */
export class TrackedText {
    constructor(text) {
        this.original = text;
        this.text = text;
        // Aufsteigend, ohne Überschneidung: [a, b) im aktuellen Text ersetzt [start, end) im Original
        this.spans = [];
    }

    /**
     * @param {RegExp} pattern - mit «g»
     * @param {(match: RegExpMatchArray) => Array<{ from: number, to: number, text: string }>} getPieces
     *        liefert die Ersetzungen innerhalb des Treffers (Positionen relativ zu dessen Anfang)
     */
    replace(pattern, getPieces) {
        const pieces = [];
        for (const match of this.text.matchAll(pattern)) {
            for (const { from, to, text } of getPieces(match)) {
                pieces.push({ a: match.index + from, b: match.index + to, text });
            }
        }
        if (pieces.length > 0) this.#commit(pieces);
    }

    /** @returns {Array<{ start: number, end: number, text: string }>} Ersetzungen im Original */
    get edits() {
        return this.spans.map(({ a, b, start, end }) => ({ start, end, text: this.text.slice(a, b) }));
    }

    #commit(pieces) {
        const ops = [...this.spans, ...pieces].sort((x, y) => x.a - y.a || x.b - y.b);
        const spans = [];
        let out = '';
        let pos = 0;   // bis hierher ist der bisherige Text übernommen
        let delta = 0; // Original minus bisheriger Text, nach der letzten Ersetzung

        for (let i = 0; i < ops.length;) {
            // Überschneidet sich eine neue Ersetzung mit früheren, werden sie zu einer
            const group = [ops[i]];
            const lo = ops[i].a;
            let hi = ops[i].b;
            for (i++; i < ops.length && ops[i].a < hi; i++) {
                group.push(ops[i]);
                hi = Math.max(hi, ops[i].b);
            }
            const old = group.filter(op => op.text === undefined);
            const start = old[0]?.a === lo ? old[0].start : lo + delta;
            const last = old.at(-1);
            if (last) delta = last.end - last.b;
            const end = last?.b === hi ? last.end : hi + delta;

            let text = '';
            let p = lo;
            for (const op of group) {
                if (op.text === undefined) continue;
                text += this.text.slice(p, op.a) + op.text;
                p = op.b;
            }
            text += this.text.slice(p, hi);

            out += this.text.slice(pos, lo);
            spans.push({ a: out.length, b: out.length + text.length, start, end });
            out += text;
            pos = hi;
        }
        this.text = out + this.text.slice(pos);
        this.spans = spans;
    }
}
