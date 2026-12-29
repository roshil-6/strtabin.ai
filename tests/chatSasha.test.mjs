import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { attachSqlite } from '../db/driver.js';
import { createChatSection, createMessage, getMessage, getMessages } from '../db/models.js';
import { registerChatSashaRoutes } from '../routes/chatSasha.js';
import { conversationFor } from '../lib/chatSasha.js';
import { askProvider, validateReply } from '../lib/assistant.js';
import { mentionsSasha, parseCommand, sashaMentionStart } from '../src/lib/chatFormat.ts';
import { planAssistantActions } from '../src/lib/assistantActions.ts';

const database = new Database(':memory:');
database.pragma('foreign_keys = ON');
database.exec(readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
attachSqlite(database);
for (let id = 1; id <= 3; id++) database.prepare('INSERT INTO users (id,clerk_user_id,username) VALUES (?,?,?)').run(id, `c${id}`, `user${id}`);
database.prepare("INSERT INTO workspaces (id,name,type,owner_id) VALUES (1,'Team','team',1)").run();
for (const user of [1, 2]) database.prepare('INSERT INTO workspace_members (workspace_id,user_id) VALUES (1,?)').run(user);

const action = (type, values = {}) => ({ type, text: '', taskId: '', date: '', time: '', repeat: 'once', ...values });
let answer = { reply: 'Hello', actions: [] }, asked = [], events = [], credits = 100;
const app = { locals: { io: { to: room => ({ emit: (name, data) => events.push([room, name, data]) }) } } };
const routes = new Map();
for (const method of ['post', 'patch']) app[method] = (path, ...handlers) => routes.set(`${method} ${path}`, handlers.at(-1));
registerChatSashaRoutes(app, {
    ask: async input => { asked.push(input); if (answer instanceof Error) throw answer; return answer; },
    access: async () => ({ pro: true, configured: true }), reserve: async () => credits-- > 0 ? 1 : 0, key: () => 'test-only',
});
const call = async (path, userId, params, body) => {
    const result = { status: 200 };
    const res = { set() { return this; }, status(code) { result.status = code; return this; }, json(data) { result.data = data; return this; } };
    await routes.get(path)({ app, userId, params, body }, res);
    return result;
};
const ask = (user, id, body) => call('post /api/chats/:id/sasha', user, { id }, { context: 'Local time: now', timezone: 'Asia/Kolkata', ...body });
const mark = (user, id, messageId, state) => call('patch /api/chats/:id/messages/:messageId/sasha', user, { id, messageId }, { state });

test('an answer is posted for everyone, once, with the conversation as reference', async () => {
    const chat = await createChatSection(1, { name: 'Launch', memberIds: [2] });
    await createMessage(chat, 2, 'I will finish the homepage by Friday');
    const question = await createMessage(chat, 1, '@Sasha turn this into tasks');
    events = []; asked = [];
    answer = { reply: 'One task:', actions: [action('add_task', { text: 'user2: finish the homepage' })] };
    const first = await ask(1, chat, { messageId: question, projectRef: 'proj_1' });
    assert.equal(first.status, 201);
    const sasha = JSON.parse(first.data.message.metadata).sasha;
    assert.deepEqual([sasha.project, sasha.actions.length], ['proj_1', 1]);
    assert.match(asked[0].chat.messages, /user2: I will finish the homepage by Friday/);
    assert.doesNotMatch(asked[0].chat.messages, /turn this into tasks/);
    assert.equal(asked[0].chat.answerSeenBy, 'everyone in this chat');
    assert.deepEqual(events.filter(event => event[1] === 'chat:message').map(event => event[0]).sort(), ['user:1', 'user:2']);
    assert.deepEqual(events.filter(event => event[0] === 'user:2' && event[1] === 'chat:sasha').map(event => event[2].thinking), [true, false]);
    const again = await ask(1, chat, { messageId: question });
    assert.equal(again.data.message.id, first.data.message.id);
    assert.equal(asked.length, 1, 'asking again about the same message uses no second credit');
});

test('private answers are never stored or sent to other people', async () => {
    const chat = await createChatSection(1, { name: 'Quiet', memberIds: [2] });
    await createMessage(chat, 2, 'old'); await createMessage(chat, 2, 'fresh');
    events = []; asked = [];
    answer = { reply: '**Next**\n\n- One\n- Two', actions: [] };
    const result = await ask(1, chat, { ask: 'Catch me up', unread: 1 });
    assert.equal(result.data.reply, '**Next**\n- One\n- Two');
    assert.equal((await getMessages(chat, 1)).length, 2);
    assert.deepEqual(events, []);
    assert.match(asked[0].chat.messages, /user2 \(new\): fresh/);
    assert.doesNotMatch(asked[0].chat.messages, /\(new\): old/);
});

test('only people in the chat can ask, and only about their own message', async () => {
    const chat = await createChatSection(1, { name: 'Mine', memberIds: [2] });
    const message = await createMessage(chat, 1, '@Sasha hi');
    assert.equal((await ask(3, chat, { ask: 'Summarise' })).status, 404);
    assert.equal((await ask(2, chat, { messageId: message })).status, 400);
    assert.equal((await ask(1, chat, {})).status, 400);
    answer = Object.assign(new Error('busy'), { status: 429 }); events = [];
    const failed = await ask(1, chat, { messageId: message });
    assert.equal(failed.status, 503);
    assert.equal(events.at(-1)[2].thinking, false, 'the thinking dots stop after a failure');
    answer = { reply: 'Hi', actions: [] };
    const before = credits; credits = 0;
    assert.equal((await ask(1, chat, { messageId: message })).status, 429);
    credits = before;
});

test('a suggestion is applied once, by the person who asked; others may only save its reminders', async () => {
    const chat = await createChatSection(1, { name: 'Plans', memberIds: [2] });
    const question = await createMessage(chat, 1, '@Sasha remind me');
    answer = { reply: 'I suggest this.', actions: [action('add_reminder', { text: 'Call', date: '2030-01-01', time: '09:00' })] };
    const { id } = (await ask(1, chat, { messageId: question })).data.message;
    const state = async () => JSON.parse((await getMessage(id)).metadata).sasha;
    assert.equal((await mark(2, chat, id, 'applied')).status, 403);
    assert.equal((await mark(3, chat, id, 'reminded')).status, 404);
    assert.equal((await mark(1, chat, id, 'applied')).status, 200);
    assert.equal((await mark(1, chat, id, 'applied')).status, 409);
    assert.equal((await mark(1, chat, id, 'open')).status, 200, 'a failed change can be tried again');
    await mark(1, chat, id, 'applied');
    await mark(2, chat, id, 'reminded');
    assert.deepEqual([(await state()).state, (await state()).reminded], ['applied', [2]]);
    assert.equal((await mark(1, chat, id, 'undone')).status, 200);
    assert.equal((await mark(1, chat, question, 'applied')).status, 404, 'ordinary messages hold no suggestion');
});

test('a suggestion never reads as if it already happened', async () => {
    const chat = await createChatSection(1, { name: 'Wording', memberIds: [2] });
    answer = { reply: "I've scheduled your review for this week. Tell me if mornings are better.", actions: [action('add_event', { text: 'Review', date: '2030-01-01', time: '09:00' })] };
    assert.equal((await ask(1, chat, { ask: 'Schedule it' })).data.reply, 'Here is what I suggest: Tell me if mornings are better.');
    answer = { ...answer, reply: '**Tasks**\n- Ben has added the steps\n- Test it' };
    assert.equal((await ask(1, chat, { ask: 'Tasks' })).data.reply, answer.reply);
});

test('long conversations keep the newest messages, and files are named rather than guessed', () => {
    const message = (id, content, more = {}) => ({ id, content, type: 'text', sender_username: 'A', created_at: '2026-01-02 03:04:05', metadata: null, ...more });
    const long = Array.from({ length: 30 }, (_, id) => message(id, `${id} ${'x'.repeat(900)}`));
    const { text, left } = conversationFor(long);
    assert.ok(text.length <= 14000 && left > 0);
    assert.match(text, /A: 29 x/);
    const mixed = conversationFor([message(1, '/uploads/a.webm', { type: 'file', metadata: '{"voiceSeconds":9}' }), message(2, 'Sure', { metadata: '{"sasha":{"actions":[]}}' })], { timezone: 'Not/AZone' }).text;
    assert.match(mixed, /\[voice message, 9 seconds\]/);
    assert.match(mixed, /Sasha: Sure/);
});

test('a summary of what people did is not mistaken for a change Sasha claims', async () => {
    let calls = 0;
    const respond = reply => async () => { calls++; return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({ reply, actions: [] }) }] } }] }) }; };
    const input = { provider: 'gemini', apiKey: 'k', model: 'm', message: 'Summarise', context: '', history: [], name: 'Sasha', chat: { messages: '' } };
    assert.equal((await askProvider(input, respond('Chitra has been busy: the steps have been added.'))).reply, 'Chitra has been busy: the steps have been added.');
    assert.equal(calls, 1);
    assert.match((await askProvider(input, respond('I have added the task.'))).reply, /no change was made/);
});

test('add_event puts work on the project calendar', () => {
    const event = action('add_event', { text: 'Write copy', date: '2030-01-07', time: '10:00' });
    assert.equal(validateReply({ reply: 'ok', actions: [event] }).actions.length, 1);
    assert.throws(() => validateReply({ reply: 'ok', actions: [{ ...event, time: 'morning' }] }));
    const plan = planAssistantActions({ id: 'p', name: 'P', nodes: [], edges: [], updatedAt: 1 }, {}, [event], Date.now(), () => 'e1');
    assert.equal(plan.calendar['2030-01-07'][0].task, 'Write copy');
    assert.equal(plan.undo.reminders.length, 1);
});

test('mentions and commands reach Sasha', () => {
    for (const text of ['@Sasha hi', 'ok @sasha, summarise', '(@Sasha)']) assert.ok(mentionsSasha(text), text);
    for (const text of ['sasha hi', 'me@sasha.com', '@sashay', '@@sasha']) assert.ok(!mentionsSasha(text), text);
    assert.ok(sashaMentionStart('@') && sashaMentionStart('hey @sa'));
    assert.ok(!sashaMentionStart('@ben') && !sashaMentionStart('a@') && !sashaMentionStart('@Sasha '));
    assert.deepEqual(parseCommand('/remind to call Ben at 5'), { type: 'sasha', text: 'remind me to call Ben at 5' });
    assert.deepEqual(parseCommand('/summary'), { type: 'summary' });
});
