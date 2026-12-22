import test from 'node:test';
import assert from 'node:assert/strict';
import { chatTime, commandSuggestions, dayLabel, durationLabel, formatMessage, messageMeta, parseCommand, previewText, toolPath } from '../src/lib/chatFormat.ts';

test('server times from SQLite and Postgres resolve to the same moment', () => {
    assert.equal(chatTime('2026-03-04 05:06:07'), Date.UTC(2026, 2, 4, 5, 6, 7));
    assert.equal(chatTime('2026-03-04T05:06:07.000Z'), Date.UTC(2026, 2, 4, 5, 6, 7));
    assert.equal(chatTime(null), 0);
    assert.equal(chatTime('nonsense'), 0);
});
test('days read naturally', () => {
    const now = new Date(2026, 5, 10, 0, 30).getTime();
    assert.equal(dayLabel(now, now), 'Today');
    assert.equal(dayLabel(new Date(2026, 5, 9, 23, 50).getTime(), now), 'Yesterday');
});
test('previews name photos, voice messages and files', () => {
    assert.equal(previewText('image', '/uploads/x.png', null), 'Photo');
    assert.equal(previewText('file', '/uploads/x.webm', '{"voiceSeconds":65}'), 'Voice message (1:05)');
    assert.equal(previewText('file', '/uploads/x.pdf', '{"fileName":"Plan.pdf"}'), 'Plan.pdf');
    assert.equal(previewText('text', 'two\nlines', null), 'two lines');
    assert.equal(previewText('text', 'a *bold* move', null), 'a bold move');
    assert.deepEqual(messageMeta('{broken'), {});
    assert.equal(durationLabel(5), '0:05');
});
test('formatting marks apply around words, not inside them', () => {
    const kinds = text => formatMessage(text).map(part => [part.kind, part.text]);
    assert.deepEqual(kinds('a *bold* _it_'), [['text', 'a '], ['bold', 'bold'], ['text', ' '], ['italic', 'it']]);
    assert.deepEqual(kinds('snake_case_name 2*3*4'), [['text', 'snake_case_name 2*3*4']]);
    assert.deepEqual(kinds('see https://a.test/x_y_z.'), [['text', 'see '], ['link', 'https://a.test/x_y_z'], ['text', '.']]);
    assert.deepEqual(kinds('javascript:alert(1)'), [['text', 'javascript:alert(1)']]);
});
test('commands run only when they are really commands', () => {
    assert.deepEqual(parseCommand('/task Buy milk'), { type: 'task', text: 'Buy milk' });
    assert.deepEqual(parseCommand('/Flow'), { type: 'open', tool: 'flow' });
    assert.ok('error' in parseCommand('/note'));
    assert.equal(parseCommand('/flow of the story'), null);
    assert.equal(parseCommand('/usr/bin'), null);
    assert.equal(parseCommand('hello /task x'), null);
    assert.deepEqual(commandSuggestions('/ti').map(item => item.name), ['timeline', 'timetable']);
    assert.equal(commandSuggestions('/task x').length, 0);
});
test('tool links open the existing project pages', () => {
    assert.equal(toolPath('flow', 'proj_1'), '/strategy/proj_1?view=flow');
    assert.equal(toolPath('tasks', 'a b'), '/todo/a%20b');
    assert.equal(toolPath('timetable', 'x'), '/timetable/x');
});
