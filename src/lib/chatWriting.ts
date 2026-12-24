/** Chat messages written with the writing tools. They are stored as the same Markdown as project writing. */
import { markdownToHtml } from './richText.ts';
import { readWritingBlocks, writingPlainText } from './writingBranches.ts';
import { foldSplit, readSplit } from './writingSplit.ts';

/** Undo the escaping the editor adds around ordinary typed characters. */
const unescape = (value: string) => value.replace(/\\([\\*_`=[\]#>~.)+-])/g, '$1');

/** True when the draft holds more than ordinary text: formatting, lists, branches or columns. */
export function hasWritingFormat(value: string): boolean {
    if (readSplit(value).split) return true;
    return readWritingBlocks(value).some(block => 'nodes' in block || /<(?!\/?div>|br>)/.test(markdownToHtml(block.text)));
}

/** What to send for a draft: plain text stays plain, so older apps show it unchanged. */
export function messageFromDraft(draft: string): { content: string; markdown: boolean } {
    const trimmed = draft.trim();
    return hasWritingFormat(trimmed) ? { content: trimmed, markdown: true } : { content: unescape(trimmed), markdown: false };
}

/** Is there anything to send? Empty columns and blank lines do not count. */
export function draftIsEmpty(draft: string): boolean {
    const { main, split } = readSplit(draft);
    return !main.trim() && !split?.contentA.trim() && !split?.contentB.trim();
}

const plainPart = (value: string) => readWritingBlocks(value).map(block => 'text' in block ? writingPlainText(block.text) : '\n' + block.nodes.map(node => '  '.repeat(node.depth) + node.label).join('\n') + '\n').join('');
/** Readable text for copying, tasks and commands. */
export const draftPlainText = (value: string) => plainPart(foldSplit(value)).trim();

const URL_IN_TEXT = /https?:\/\/[^\s<>]+/g;
/** Message HTML: escaped by markdownToHtml, with typed addresses made into links that open in a new tab. */
export function messageHtml(markdown: string): string {
    let skip = 0;
    return markdownToHtml(markdown).split(/(<[^>]*>)/).map(part => {
        if (part.startsWith('<')) {
            if (/^<(a|code|pre)\b/.test(part)) skip++;
            else if (/^<\/(a|code|pre)>/.test(part)) skip--;
            return part.replace(/^<a /, '<a target="_blank" rel="noopener noreferrer" ');
        }
        return skip ? part : part.replace(URL_IN_TEXT, found => {
            const url = found.replace(/(?:&quot;|&gt;|[.,!?;:)\]}'"])+$/, '');
            return `<a target="_blank" rel="noopener noreferrer" href="${url}">${url}</a>${found.slice(url.length)}`;
        });
    }).join('');
}
