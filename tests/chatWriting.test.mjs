import test from 'node:test';
import assert from 'node:assert/strict';
import { draftIsEmpty, draftPlainText, hasWritingFormat, messageFromDraft, messageHtml } from '../src/lib/chatWriting.ts';
import { foldSplit, joinSplit, NEW_SPLIT, readSplit } from '../src/lib/writingSplit.ts';
import { writeWritingBlocks } from '../src/lib/writingBranches.ts';
import { isWritten, previewText } from '../src/lib/chatFormat.ts';
import { addDays, addMonths, monthGrid, parseDateKey } from '../src/lib/dateGrid.ts';

const branch = writeWritingBlocks([{ nodes: [{ label: 'Launch', depth: 0 }, { label: 'Email', depth: 1 }] }]);

test('ordinary chat text is sent as plain text', () => {
    assert.deepEqual(messageFromDraft('  hello there\nsecond line '), { content: 'hello there\nsecond line', markdown: false });
    assert.equal(messageFromDraft('2 \\* 3').content, '2 * 3');
});
test('formatted drafts are sent as Markdown', () => {
    for (const text of ['**bold**', '# Title', '- one\n- two', '==[green]x==', branch, joinSplit('', { ...NEW_SPLIT, contentA: 'a' })]) {
        assert.equal(hasWritingFormat(text), true, text);
        assert.equal(messageFromDraft(text).markdown, true, text);
    }
});
test('columns survive saving and can be folded into one text', () => {
    const split = { headingA: 'Pros', headingB: 'Cons', contentA: 'cheap\n\nfast', contentB: 'new' };
    assert.deepEqual(readSplit(joinSplit('Intro', split)), { main: 'Intro', split });
    assert.equal(foldSplit(joinSplit('Intro', split)), 'Intro\n\n### Pros\ncheap\n\nfast\n\n### Cons\nnew');
    assert.equal(draftIsEmpty(joinSplit('', NEW_SPLIT)), true);
});
test('copying and chat previews leave out the markup', () => {
    assert.match(draftPlainText(branch), /Launch\n\s+Email/);
    assert.equal(previewText('text', '**Bold** and ==[green]marked==', { markdown: true }), 'Bold and marked');
    assert.doesNotMatch(previewText('text', joinSplit('Hi', { ...NEW_SPLIT, contentA: 'a' }), { markdown: true }), /<<<|SPLIT/);
});
test('message HTML escapes markup and links addresses safely', () => {
    const html = messageHtml('<img src=x onerror=alert(1)> see https://example.com/a. [bad](javascript:alert(1))');
    assert.doesNotMatch(html, /<img|href="javascript/i);
    assert.match(html, /href="https:\/\/example\.com\/a">https:\/\/example\.com\/a<\/a>\./);
});
test('calendar dates handle month ends and leap years', () => {
    assert.equal(addMonths('2024-01-31', 1), '2024-02-29');
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(parseDateKey('2026-02-30'), null);
    const grid = monthGrid('2026-12-24');
    assert.equal(grid.length, 42); assert.equal(grid[0], '2026-11-29'); assert.ok(grid.includes('2026-12-31'));
});
test('formatting is recognised without the saved flag, and ordinary text is not', () => {
    for (const text of ['==[pink]x== done', '## Plan', 'a **bold** word', '[site](https://a.com)', branch]) assert.equal(isWritten(null, text), true, text);
    for (const text of ['*old bold* and _italic_', 'if (a==b && c==d)', '2 ** 3 ** 4', 'a #tag', 'see https://a.com/x']) assert.equal(isWritten(null, text), false, text);
    assert.equal(previewText('text', 'a ==[green]b==', null), 'a b');
});
