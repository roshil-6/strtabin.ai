/** Two side-by-side columns stored after a piece of writing. */
export type WritingSplit = { headingA: string; headingB: string; contentA: string; contentB: string };
const START = '<<<SPLIT_SECTION_START>>>', SEPARATOR = '<<<SPLIT_SECTION_SEP>>>', END = '<<<SPLIT_SECTION_END>>>';
export const NEW_SPLIT: WritingSplit = { headingA: 'Heading A', headingB: 'Heading B', contentA: '', contentB: '' };

export function joinSplit(main: string, split: WritingSplit | null): string {
    if (!split) return main;
    return `${main}\n${START}\n<<<HEADING_A:${split.headingA}>>>\n${split.contentA}\n${SEPARATOR}\n<<<HEADING_B:${split.headingB}>>>\n${split.contentB}\n${END}`;
}

export function readSplit(value: string): { main: string; split: WritingSplit | null } {
    const start = value.indexOf(START), separator = value.indexOf(SEPARATOR, start), end = value.indexOf(END, separator);
    if (start < 0 || separator < 0 || end < 0) return { main: value, split: null };
    const column = (text: string, side: 'A' | 'B') => {
        const marker = new RegExp(`<<<HEADING_${side}:(.*?)>>>`);
        return { heading: marker.exec(text)?.[1] ?? `Column ${side}`, content: text.replace(marker, '').replace(/^\n+/, '').replace(/\n$/, '') };
    };
    const a = column(value.slice(start + START.length, separator), 'A'), b = column(value.slice(separator + SEPARATOR.length, end), 'B');
    return { main: value.slice(0, start).replace(/\n$/, ''), split: { headingA: a.heading, contentA: a.content, headingB: b.heading, contentB: b.content } };
}

/** The columns written one after the other, so nothing is lost where columns cannot be shown. */
export function foldSplit(value: string): string {
    const { main, split } = readSplit(value);
    if (!split) return value;
    return [main, split.contentA.trim() && `### ${split.headingA}\n${split.contentA}`, split.contentB.trim() && `### ${split.headingB}\n${split.contentB}`].filter(Boolean).join('\n\n');
}
