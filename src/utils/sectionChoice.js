/** Wählt einen Abschnitt an oder ab; seine Unterabschnitte gehen mit. */
export function toggleSection(sections, chosen, index) {
    let end = index + 1;
    while (end < sections.length && sections[end].level > sections[index].level) end++;
    const others = chosen.filter(i => i < index || i >= end);
    return chosen.includes(index) ? others : [...others, ...Array.from({ length: end - index }, (_, k) => index + k)];
}
