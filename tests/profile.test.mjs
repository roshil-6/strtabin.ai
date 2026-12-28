import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { attachSqlite } from '../db/driver.js';
import { createChatSection, createMessage, getChatWithParticipants, getChatsListEnriched, getMessage, getMessages, getProfile, getUsersWhoShareWorkspaceWith, searchUsersForChat, updateProfile } from '../db/models.js';
import { registerWorkspaceRoutes } from '../routes/workspaces.js';

const database = new Database(':memory:');
database.pragma('foreign_keys = ON');
database.exec(readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
attachSqlite(database);
for (let id = 1; id <= 3; id++) database.prepare('INSERT INTO users (id,clerk_user_id,username,email) VALUES (?,?,?,?)').run(id, `c${id}`, `user${id}`, `user${id}@example.test`);
database.prepare("INSERT INTO workspaces (id,name,type,owner_id) VALUES (1,'Team','team',1)").run();
for (const user of [1, 2]) database.prepare('INSERT INTO workspace_members (workspace_id,user_id) VALUES (1,?)').run(user);

const routes = new Map(), events = [];
const app = { locals: { io: { to: room => ({ emit: (name, data) => events.push([room, name, data]) }) } } };
for (const method of ['get', 'post', 'put', 'patch', 'delete']) app[method] = (path, ...handlers) => routes.set(`${method} ${path}`, handlers.at(-1));
registerWorkspaceRoutes(app, undefined);
const call = async (key, request) => {
    const result = { status: 200, headers: {} };
    const res = { status(code) { result.status = code; return this; }, json(data) { result.data = data; return this; }, set(headers) { Object.assign(result.headers, headers); return this; }, send(body) { result.body = body; return this; } };
    await routes.get(key)({ app, userId: 1, params: {}, body: {}, query: {}, headers: {}, ...request }, res);
    return result;
};
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
const dataUrl = (bytes, type = 'jpeg') => `data:image/${type};base64,${bytes.toString('base64')}`;

test('a new name, bio and photo appear in chats for the people who share them', async () => {
    const chat = await createChatSection(1, { name: 'Pair', memberIds: [2] });
    const message = await createMessage(chat, 1, 'hello');
    assert.equal((await call('patch /api/me/profile', { body: { displayName: '  Asha \u202e  Rao ', bio: ' Designer ' } })).data.person.username, 'Asha Rao');
    const saved = (await call('put /api/me/photo', { body: { photo: dataUrl(jpeg) } })).data.person;
    assert.match(saved.avatar_url, /^\/api\/avatars\/[\w-]{24}$/);
    assert.deepEqual(new Set(events.filter(event => event[1] === 'profile:updated').map(event => event[0])), new Set(['user:1', 'user:2']));
    const seen = [(await getChatWithParticipants(chat, 2)).otherUser, (await getChatsListEnriched(2)).find(item => item.id === chat).otherUser];
    for (const person of seen) assert.deepEqual([person.username, person.bio, person.avatar_url], ['Asha Rao', 'Designer', saved.avatar_url]);
    assert.equal((await getUsersWhoShareWorkspaceWith(2))[0].username, 'Asha Rao');
    assert.equal((await searchUsersForChat('asha', 2)).length, 1);
    assert.equal((await searchUsersForChat('user1', 2)).length, 1);
    assert.equal((await getMessages(chat, 2))[0].sender_username, 'Asha Rao');
    assert.equal((await getMessage(message)).sender_username, 'Asha Rao');
});

test('one field changes without clearing the others, and an empty name falls back to the username', async () => {
    await updateProfile(1, { bio: 'New bio' });
    assert.equal((await getProfile(1)).display_name, 'Asha Rao');
    assert.equal((await call('patch /api/me/profile', { body: { displayName: ' ' } })).data.person.username, 'user1');
    assert.equal((await getProfile(1)).bio, 'New bio');
    await updateProfile(3, { bio: 'First bio' });
    assert.equal((await getProfile(3)).bio, 'First bio', 'works for accounts without a profile row');
});

test('photos are served by their random address and disappear once replaced or removed', async () => {
    const read = url => call('get /api/avatars/:key', { params: { key: url.split('/').pop() } });
    const first = (await getProfile(1)).avatar_url;
    const shown = await read(first);
    assert.equal(shown.headers['Content-Type'], 'image/jpeg');
    assert.deepEqual(shown.body, jpeg);
    const second = (await call('put /api/me/photo', { body: { photo: dataUrl(jpeg) } })).data.person.avatar_url;
    assert.notEqual(second, first);
    assert.equal((await read(first)).status, 404);
    assert.equal((await call('delete /api/me/photo', {})).data.person.avatar_url, null);
    assert.equal((await read(second)).status, 404);
    assert.equal((await read('/api/avatars/1')).status, 404);
});

test('only real, small pictures are accepted', async () => {
    for (const photo of [undefined, 'https://example.test/a.jpg', dataUrl(Buffer.from('<svg onload=alert(1)>'), 'svg+xml'), dataUrl(Buffer.from('<script>alert(1)</script>')), dataUrl(Buffer.concat([jpeg, Buffer.alloc(260 * 1024)]))])
        assert.equal((await call('put /api/me/photo', { body: { photo } })).status, 400);
    assert.equal((await getProfile(1)).avatar_url, null);
});
