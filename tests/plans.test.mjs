import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { attachSqlite } from '../db/driver.js';
import { reserveSashaUsage, sashaRemaining, SASHA_TRIAL } from '../lib/sashaAccess.js';
import { dbTimeMs, teamPlan } from '../lib/plans.js';
import { createChatSection, inviteToChat } from '../db/models.js';
import { registerWorkspaceRoutes } from '../routes/workspaces.js';

const db = new Database(':memory:');
db.pragma('foreign_keys = ON');
db.exec(readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
attachSqlite(db);
for (let id = 1; id <= 3; id++) db.prepare('INSERT INTO users (id,clerk_user_id,username) VALUES (?,?,?)').run(id, `plan-${id}`, `plan${id}`);
// User 3 is Pro.
db.prepare("INSERT INTO billing_subscriptions (user_id,mode,paid_until) VALUES (3,'live',?)").run(Math.floor(Date.now() / 1000) + 86400);

const routes = new Map();
const app = { locals: {} };
for (const method of ['get', 'post', 'put', 'patch', 'delete']) app[method] = (path, ...handlers) => routes.set(`${method} ${path}`, handlers.at(-1));
registerWorkspaceRoutes(app, {});
async function call(key, { userId = 1, params = {}, body = {}, query = {} } = {}) {
    let status = 200, payload;
    const response = { status(code) { status = code; return this; }, json(data) { payload = data; return this; } };
    await routes.get(key)({ userId, params, body, query }, response);
    return { status, payload };
}

test('free accounts get a one-time Sasha trial that never refills', async () => {
    const chat = await Promise.all(Array.from({ length: 6 }, () => reserveSashaUsage(1, 'chat', false)));
    assert.equal(chat.filter(Boolean).length, SASHA_TRIAL.chat);
    const voice = await Promise.all(Array.from({ length: 6 }, () => reserveSashaUsage(1, 'voice', false)));
    assert.equal(voice.filter(Boolean).length, SASHA_TRIAL.voice);
    assert.deepEqual(await sashaRemaining(1, false), { chat: 0, voice: 0 });
    // The trial is separate from the daily Pro allowance.
    assert.equal((await sashaRemaining(1, true)).chat, 10);
});

test('database times parse as UTC on both drivers', () => {
    assert.equal(dbTimeMs('2026-11-14 10:00:00'), Date.UTC(2026, 10, 14, 10));
    assert.equal(dbTimeMs(new Date(Date.UTC(2026, 10, 14, 10))), Date.UTC(2026, 10, 14, 10));
});

const space = id => db.prepare('SELECT * FROM chat_spaces WHERE chat_id = ?').get(id).workspace_id;
const addProject = (workspace, title, userId = 1) => call('post /api/workspaces/:id/projects', { userId, params: { id: String(workspace) }, body: { title } });
db.prepare("INSERT INTO workspaces (id,name,type,owner_id) VALUES (900,'Know each other','team',3)").run();
for (const user of [1, 2, 3]) db.prepare('INSERT INTO workspace_members (workspace_id,user_id) VALUES (900,?)').run(user);

test('groups are free; the trial covers one shared project in one group and starts with it', async () => {
    const first = space(await createChatSection(1, { name: 'First', memberIds: [2] }));
    const second = space(await createChatSection(1, { name: 'Second', memberIds: [2] }));
    const params = { id: String(first) };
    const before = (await call('get /api/workspaces/:id', { params })).payload.plan;
    assert.deepEqual([before.trial, before.expired, before.trialEndsAt], [true, false, null]);
    assert.equal((await addProject(first, 'One')).status, 201);
    assert.ok((await call('get /api/workspaces/:id', { params })).payload.plan.trialEndsAt);
    for (const target of [first, second]) {
        const refused = await addProject(target, 'Another');
        assert.equal(refused.status, 403); assert.equal(refused.payload.code, 'TEAM_PROJECT_LIMIT');
    }
    assert.equal((await call('post /api/workspaces', { body: { name: 'Old style', type: 'team' } })).status, 400);
    assert.equal((await call('post /api/workspaces', { body: { name: 'Mine', type: 'individual' } })).status, 201);
});

test('after 24 hours shared projects are read-only, but people can still view them and be invited', async () => {
    const chat = await createChatSection(2, { name: 'Old crew', memberIds: [1] }), id = space(chat);
    const project = (await addProject(id, 'Old project', 2)).payload.id;
    db.prepare("UPDATE chat_spaces SET trial_started_at = datetime('now','-25 hours') WHERE workspace_id = ?").run(id);
    const view = await call('get /api/workspaces/:id', { userId: 1, params: { id: String(id) } });
    assert.equal(view.status, 200); assert.equal(view.payload.plan.expired, true);
    const params = { id: String(project) };
    for (const [key, body] of [['patch /api/projects/:id', { status: 'completed' }], ['post /api/projects/:id/canvas', { writingContent: 'Late edit' }]]) {
        const result = await call(key, { userId: 2, params, body });
        assert.equal(result.status, 403, key); assert.equal(result.payload.code, 'TEAM_TRIAL_ENDED', key);
    }
    assert.equal((await call('get /api/projects/:id/canvas', { userId: 1, params })).status, 200);
    await inviteToChat(chat, 2, 'x@example.com');
});

test('groups started by a Pro account have no limits for any member', async () => {
    const id = space(await createChatSection(3, { name: 'Pro crew', memberIds: [1] }));
    assert.deepEqual(await teamPlan({ id, type: 'team', owner_id: 3 }, { userId: 1 }), { pro: true, trial: false });
    for (const title of ['One', 'Two', 'Three']) assert.equal((await addProject(id, title)).status, 201);
});
