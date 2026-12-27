import useModalStore from '../store/useModalStore.ts';
import { htmlToMarkdown, markdownToHtml, HIGHLIGHT_COLORS, highlightColorFromCss, isHighlightColor, type HighlightColor } from './richText.ts';
import type { MarkdownFormat } from './markdownFormat.ts';

export type RichFormat = MarkdownFormat | 'highlight' | 'numbered';
const COLOR_KEY = 'stratabin-highlight-color';
/** The highlight colour the toolbar button and Ctrl+Shift+X apply (last one picked). */
export function preferredHighlight(): HighlightColor {
    try { const saved = localStorage.getItem(COLOR_KEY); if (isHighlightColor(saved)) return saved; } catch { /* default */ }
    return 'yellow';
}
export function setPreferredHighlight(color: HighlightColor) {
    try { localStorage.setItem(COLOR_KEY, color); } catch { /* only remembered for this visit */ }
}

/** The highlight around the start of the selection: a saved <mark>, or a span the browser made while editing. */
function highlightElement(editor: HTMLElement): { element: HTMLElement; color: HighlightColor } | null {
    const current = selectionIn(editor);
    if (!current) return null;
    const { range } = current;
    let node: Node | null = range.startContainer;
    if (!range.collapsed) {
        // "Select all" starts at the box itself, so look at the first selected text instead.
        const texts = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
        for (let text: Node | null = texts.currentNode.nodeType === 3 ? texts.currentNode : texts.nextNode(); text; text = texts.nextNode()) {
            if (!text.textContent || !range.intersectsNode(text) || (text === range.startContainer && range.startOffset >= text.textContent.length)) continue;
            node = text;
            break;
        }
    }
    for (; node && node !== editor; node = node.parentNode) {
        if (!(node instanceof HTMLElement)) continue;
        if (node.nodeName === 'MARK') { const saved = node.getAttribute('data-color'); return { element: node, color: isHighlightColor(saved) ? saved : 'yellow' }; }
        const color = node.nodeName === 'SPAN' ? highlightColorFromCss(node.style.backgroundColor) : null;
        if (color) return { element: node, color };
    }
    return null;
}

const compact = (value: string) => value.replace(/\s/g, '');
/** Highlight colour at the caret or selection, or null when the text is not highlighted. */
export function highlightAt(editor: HTMLElement): HighlightColor | null {
    if (!selectionIn(editor)) return null;
    const around = highlightElement(editor);
    if (around) return around.color;
    // Turned on at the caret, before anything has been typed. Browsers name this value differently.
    const typing = compact(String(document.queryCommandValue('backColor') || document.queryCommandValue('hiliteColor') || ''));
    return (Object.keys(HIGHLIGHT_COLORS) as HighlightColor[]).find(name => compact(HIGHLIGHT_COLORS[name].editor) === typing) || null;
}

const ZERO_WIDTH = new RegExp(String.fromCharCode(8203), 'g');
const exec = (command: string, value?: string) => document.execCommand(command, false, value);

function selectionIn(editor: HTMLElement) {
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    return editor.contains(range.commonAncestorContainer) ? { selection, range } : null;
}

/** Nearest ancestor of the selection (inside the editor) whose tag is in `tags`. */
export function closestInEditor(editor: HTMLElement, tags: string[]): HTMLElement | null {
    const current = selectionIn(editor);
    let node: Node | null = current ? current.range.startContainer : null;
    while (node && node !== editor) {
        if (node instanceof HTMLElement && tags.includes(node.nodeName)) return node;
        node = node.parentNode;
    }
    return null;
}

const notifyInput = (editor: HTMLElement) => editor.dispatchEvent(new Event('input', { bubbles: true }));

/** Replace an element without losing the writer's selection. With no replacement, its contents stay in its place. */
function replaceKeepingSelection(element: HTMLElement, replacement?: HTMLElement) {
    const parent = element.parentNode;
    if (!parent) return;
    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    const index = Array.from(parent.childNodes).indexOf(element), size = element.childNodes.length;
    const moved = (node: Node, offset: number): [Node, number] => node === element ? replacement ? [replacement, offset] : [parent, index + offset]
        : node === parent && !replacement && offset > index ? [parent, offset + size - 1] : [node, offset];
    const start = range && moved(range.startContainer, range.startOffset), end = range && moved(range.endContainer, range.endOffset);
    if (replacement) { replacement.append(...Array.from(element.childNodes)); parent.replaceChild(replacement, element); }
    else { while (element.firstChild) parent.insertBefore(element.firstChild, element); parent.removeChild(element); }
    if (!selection || !start || !end || !start[0].isConnected || !end[0].isConnected) return;
    selection.setBaseAndExtent(start[0], start[1], end[0], end[1]);
}
const unwrap = (element: HTMLElement) => replaceKeepingSelection(element);

function highlightSpan(color: HighlightColor) {
    const span = document.createElement('span');
    span.style.backgroundColor = HIGHLIGHT_COLORS[color].editor;
    return span;
}

function applyHighlight(editor: HTMLElement, color: HighlightColor | 'none') {
    const selection = window.getSelection()!;
    // The same colour again (or "none") removes the highlight; another colour recolours it.
    const remove = color === 'none' || highlightAt(editor) === color;
    const css = remove ? 'transparent' : HIGHLIGHT_COLORS[color as HighlightColor].editor;
    if (selection.isCollapsed) {
        const around = highlightElement(editor);
        if (around && !remove) { replaceKeepingSelection(around.element, highlightSpan(color as HighlightColor)); notifyInput(editor); return; }
        if (around) {
            const rest = document.createRange();
            rest.setStart(selection.anchorNode!, selection.anchorOffset);
            rest.setEnd(around.element, around.element.childNodes.length);
            if (rest.toString().replace(ZERO_WIDTH, '')) { unwrap(around.element); notifyInput(editor); return; }
            // At its end: keep the highlight and carry on typing in plain text.
            const after = document.createTextNode(String.fromCharCode(8203));
            around.element.after(after);
            selection.collapse(after, 1);
            return;
        }
        const node = selection.anchorNode, at = selection.anchorOffset;
        const inWord = node?.nodeType === 3 && /[\p{L}\p{N}]$/u.test(node.textContent!.slice(0, at)) && /^[\p{L}\p{N}]/u.test(node.textContent!.slice(at));
        // Inside a word it colours that word; anywhere else it colours what is typed next.
        if (inWord && !remove) selectWordIfCollapsed(selection);
        exec('hiliteColor', css);
        return;
    }
    // The browser can split and recolour its own spans, but not saved marks.
    const range = selection.getRangeAt(0);
    for (const mark of Array.from(editor.querySelectorAll('mark'))) {
        const saved = mark.getAttribute('data-color');
        if (range.intersectsNode(mark)) replaceKeepingSelection(mark, highlightSpan(isHighlightColor(saved) ? saved : 'yellow'));
    }
    exec('hiliteColor', css);
}

function ensureSelection(editor: HTMLElement) {
    if (selectionIn(editor)) return;
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
}

/** Selects the word around a collapsed caret so inline formats have something to act on. */
function selectWordIfCollapsed(selection: Selection) {
    if (!selection.isCollapsed) return;
    const modify = (selection as Selection & { modify?: (alter: string, direction: string, granularity: string) => void }).modify;
    if (!modify) return;
    modify.call(selection, 'move', 'backward', 'word');
    modify.call(selection, 'extend', 'forward', 'word');
    // Windows counts the space after a word as part of it.
    while (/\s$/.test(selection.toString())) { const length = selection.toString().length; modify.call(selection, 'extend', 'backward', 'character'); if (selection.toString().length >= length) break; }
}

const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Apply a toolbar format to the current selection in a rich-text editor. */
export function applyRichFormat(editor: HTMLElement, format: RichFormat, color: HighlightColor | 'none' = preferredHighlight()) {
    if (editor.getAttribute('contenteditable') !== 'true') return;
    ensureSelection(editor);
    if (document.activeElement !== editor) editor.focus();
    exec('styleWithCSS', 'false');
    switch (format) {
        case 'bold': exec('bold'); break;
        case 'italic': exec('italic'); break;
        case 'list': exec('insertUnorderedList'); break;
        case 'numbered': exec('insertOrderedList'); break;
        case 'heading': {
            const current = closestInEditor(editor, ['H1', 'H2', 'H3']);
            const next = !current ? 'h1' : current.nodeName === 'H1' ? 'h2' : current.nodeName === 'H2' ? 'h3' : 'div';
            exec('formatBlock', `<${next}>`);
            break;
        }
        case 'quote': {
            const quote = closestInEditor(editor, ['BLOCKQUOTE']);
            if (quote) { unwrap(quote); notifyInput(editor); } else exec('formatBlock', '<blockquote>');
            break;
        }
        case 'highlight': applyHighlight(editor, color); break;
        case 'code': {
            const code = closestInEditor(editor, ['CODE']);
            if (code) { unwrap(code); notifyInput(editor); break; }
            if (closestInEditor(editor, ['PRE'])) { exec('formatBlock', '<div>'); break; }
            const selection = window.getSelection()!;
            const text = selection.toString();
            if (text.includes('\n')) { exec('formatBlock', '<pre>'); break; }
            selectWordIfCollapsed(selection);
            const word = selection.toString();
            if (word) exec('insertHTML', `<code>${escapeHtml(word)}</code>&#8203;`);
            break;
        }
        case 'link': {
            const link = closestInEditor(editor, ['A']);
            if (link) {
                const range = document.createRange();
                range.selectNodeContents(link);
                const selection = window.getSelection()!;
                selection.removeAllRanges(); selection.addRange(range);
                exec('unlink');
                break;
            }
            const selection = window.getSelection()!;
            const saved = selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
            void useModalStore.getState().prompt('Link address', 'https://').then(entered => {
                const typed = entered?.trim() || '';
                // "example.com" is enough.
                const url = /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(typed) ? `https://${typed}` : typed;
                if (!/^(https?:\/\/|mailto:)\S+$/i.test(url) || !editor.isConnected) return;
                editor.focus();
                if (saved) { selection.removeAllRanges(); selection.addRange(saved); }
                if (selection.isCollapsed) exec('insertHTML', `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`);
                else exec('createLink', url);
            });
            break;
        }
    }
}

/** Which formats are on at the caret, for toolbar button states. */
export function activeRichFormats(editor: HTMLElement): Set<RichFormat> {
    const active = new Set<RichFormat>();
    if (!selectionIn(editor)) return active;
    if (document.queryCommandState('bold')) active.add('bold');
    if (document.queryCommandState('italic')) active.add('italic');
    if (closestInEditor(editor, ['H1', 'H2', 'H3'])) active.add('heading');
    if (closestInEditor(editor, ['BLOCKQUOTE'])) active.add('quote');
    if (closestInEditor(editor, ['UL'])) active.add('list');
    if (closestInEditor(editor, ['OL'])) active.add('numbered');
    if (closestInEditor(editor, ['CODE', 'PRE'])) active.add('code');
    if (closestInEditor(editor, ['A'])) active.add('link');
    if (highlightAt(editor)) active.add('highlight');
    return active;
}

/** Paste keeps supported formatting (bold, lists, links…) but drops foreign styles and scripts. */
export function pasteRich(event: ClipboardEvent | React.ClipboardEvent, editor: HTMLElement) {
    const data = event.clipboardData;
    if (!data) return;
    event.preventDefault();
    const html = data.getData('text/html');
    if (html) {
        const parsed = new DOMParser().parseFromString(html, 'text/html');
        parsed.querySelectorAll('script,style,meta,link,title').forEach(node => node.remove());
        const markdown = htmlToMarkdown(parsed.body as unknown as Parameters<typeof htmlToMarkdown>[0]).trim();
        if (markdown) { exec('insertHTML', markdownToHtml(markdown)); return; }
    }
    exec('insertText', data.getData('text/plain'));
    void editor;
}

/** Enter on an empty last line of a quote or code block leaves that block, like most editors. */
export function handleRichEnter(event: React.KeyboardEvent, editor: HTMLElement) {
    if (event.key !== 'Enter' || event.shiftKey) return;
    const container = closestInEditor(editor, ['BLOCKQUOTE', 'PRE']);
    const selection = window.getSelection();
    if (!container || !selection?.rangeCount) return;
    const caret = selection.getRangeAt(0);
    const rest = document.createRange();
    rest.setStart(caret.endContainer, caret.endOffset);
    rest.setEnd(container, container.childNodes.length);
    if (rest.toString().replace(ZERO_WIDTH, '').trim()) return;
    const last = container.lastChild;
    const emptyLine = last && ((last.nodeName === 'DIV' && !(last.textContent || '').replace(ZERO_WIDTH, '').trim())
        || last.nodeName === 'BR' || (last.nodeType === 3 && /\n\s*$/.test(last.textContent || '')) || !(container.textContent || '').trim());
    if (!emptyLine) return;
    event.preventDefault();
    if (last && last.nodeType === 3) last.textContent = (last.textContent || '').replace(/\n\s*$/, '');
    else if (last && (last.nodeName === 'BR' || last.nodeName === 'DIV') && container.childNodes.length > 1) container.removeChild(last);
    const after = document.createElement('div');
    after.appendChild(document.createElement('br'));
    container.after(after);
    if (!(container.textContent || '').trim()) container.remove();
    const range = document.createRange();
    range.setStart(after, 0);
    selection.removeAllRanges(); selection.addRange(range);
    notifyInput(editor);
}
