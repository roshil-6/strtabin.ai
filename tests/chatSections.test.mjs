import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { attachSqlite } from '../db/driver.js';
import {
    createChatSection, linkChatProject, unlinkChatProject, renameChat, addChatMembers, leaveChat, deleteMessage,
    getOrCreateDirectChat, getChatWithParticipants, getChatsListEnriched, createMessage, getMessages,
    connectTeamsAndChats, ensureChatSpace, getChatSpace, getChatPeople, inviteToChat, cancelChatInvitation, getChatInviteCode, joinChatByCode, getInvitationsForUser,
    acceptInvitation, setChatAdmin, removeChatMember, createProject, updateProject, deleteProject, hasWorkspaceAccess, getProfileProjects,
} from '../db/models.js';
import { registerChatRoutes } from '../routes/chat.js';

const database = new Database(':memory:');
database.pragma('foreign_keys = ON');
database.exec(readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
attachSqlite(database);
for (let id = 1; id <= 5; id++) database.prepare('INSERT INTO users (id,clerk_user_id,username) VALUES (?,?,?)').run(id, `test-${id}`, `user${id}`);
database.prepare("INSERT INTO workspaces (id,name,type,owner_id) VALUES (1,'Team','team',1),(2,'Other team','team',4)").run();
for (const [workspace, user] of [[1, 1], [1, 2], [1, 3], [2, 4], [2, 1]]) database.prepare('INSERT INTO workspace_members (workspace_id,user_id) VALUES (?,?)').run(workspace, user);
database.prepare("INSERT INTO projects (id,workspace_id,title) VALUES (1,1,'Team project'),(2,2,'Other project')").run();

test('a private section holds one person and reopens for the same project', async () => {
    const id = await createChatSection(1, { name: ' Launch ideas ', projectRef: 'canvas-1', projectTitle: 'Launch' });
    const chat = await getChatWithParticipants(id, 1);
    assert.equal(chat.name, 'Launch ideas');
    assert.equal(chat.participants.length, 1);
    assert.deepEqual(chat.projects, [{ ref: 'canvas-1', title: 'Launch', addedBy: 1 }]);
    assert.equal(await createChatSection(1, { name: 'Again', projectRef: 'canvas-1' }), id);
    assert.notEqual(await createChatSection(2, { name: 'Mine', projectRef: 'canvas-1' }), id, 'another person never lands in this chat');
    assert.equal(await getChatWithParticipants(id, 2), null);
});

test('groups accept one or more teammates but never people outside the team', async () => {
    const id = await createChatSection(1, { name: 'Pair', memberIds: [2] });
    assert.equal((await getChatWithParticipants(id, 2)).participants.length, 2);
    await assert.rejects(createChatSection(1, { name: 'Bad', memberIds: [5] }), /already share a group/);
    await assert.rejects(createChatSection(1, { name: 'With a stranger', memberIds: [2, 5] }), /already share a group/);
    await assert.rejects(createChatSection(1, { name: ' ' }), /between 1 and 100/);
    await assert.rejects(addChatMembers(id, 1, [5]), /already share a group/);
    await assert.rejects(addChatMembers(id, 3, [3]), /not found/);
    assert.deepEqual(await addChatMembers(id, 1, [2, 3]), [3]);
});

test('connected projects respect project access', async () => {
    const id = await createChatSection(1, { name: 'Projects', memberIds: [2] });
    await linkChatProject(id, 2, 'proj_1', 'Team project');
    await linkChatProject(id, 1, 'proj_1', 'Team project');
    assert.equal((await getChatWithParticipants(id, 1)).projects.length, 1);
    await assert.rejects(linkChatProject(id, 2, 'proj_2', 'Other'), /access/);
    await assert.rejects(linkChatProject(id, 1, 'canvas-9', 'Personal'), /Personal projects/);
    await assert.rejects(linkChatProject(id, 1, '../etc', 'Bad'), /valid project/);
    await assert.rejects(linkChatProject(id, 3, 'proj_1', 'Outsider'), /not found/);
    await unlinkChatProject(id, 2, 'proj_1');
    assert.equal((await getChatWithParticipants(id, 1)).projects.length, 0);
    const personal = await createChatSection(1, { name: 'Private', projectRef: 'canvas-2' });
    await assert.rejects(addChatMembers(personal, 1, [2]), /personal project/);
});

test('members can rename and leave; the last one out removes the chat', async () => {
    const id = await createChatSection(1, { name: 'Old', memberIds: [2] });
    await renameChat(id, 2, 'New');
    assert.equal((await getChatWithParticipants(id, 1)).name, 'New');
    await assert.rejects(renameChat(id, 3, 'Nope'), /not found/);
    await createMessage(id, 1, 'hello');
    await leaveChat(id, 1);
    assert.equal(await getChatWithParticipants(id, 1), null);
    assert.equal((await getMessages(id, 2)).length, 1);
    await leaveChat(id, 2);
    assert.equal(database.prepare('SELECT COUNT(*) AS c FROM messages WHERE chat_id = ?').get(id).c, 0);
    await assert.rejects(leaveChat(await getOrCreateDirectChat(1, 2), 1), /cannot be left/);
});

test('people delete only their own messages, and previews follow the newest message', async () => {
    const id = await createChatSection(1, { name: 'Messages', memberIds: [2] });
    const first = await createMessage(id, 1, 'first'), second = await createMessage(id, 2, 'second');
    const listed = async () => (await getChatsListEnriched(1)).find(chat => chat.id === id);
    assert.equal((await listed()).last_message, 'second');
    await assert.rejects(deleteMessage(id, second, 1), /only your own/);
    await deleteMessage(id, second, 2);
    assert.equal((await listed()).last_message, 'first');
    await assert.rejects(deleteMessage(id, first, 3), /not found/);
});

test('routes return clear errors and tell every participant about changes', async () => {
    const routes = new Map(), events = [];
    const io = { to: room => ({ emit: (name, data) => events.push([room, name, data.chatId]) }), in: () => ({ socketsLeave() {} }) };
    const app = { locals: { io } };
    for (const method of ['get', 'post', 'patch', 'delete']) app[method] = (path, ...handlers) => routes.set(`${method} ${path}`, handlers.at(-1));
    registerChatRoutes(app, {});
    const call = async (key, req) => {
        let status = 200, payload;
        const res = { status(code) { status = code; return this; }, json(data) { payload = data; return this; } };
        await routes.get(key)({ app, params: {}, body: {}, query: {}, ...req }, res);
        return { status, payload };
    };
    const created = await call('post /api/chats/section', { userId: 1, body: { name: 'Routes', memberIds: [2] } });
    assert.equal(created.status, 201);
    const id = created.payload.chatId;
    assert.deepEqual(events.map(event => event[0]), ['user:1', 'user:2']);
    assert.equal((await call('post /api/chats/section', { userId: 1, body: { name: 'x', memberIds: 'bad' } })).status, 400);
    assert.equal((await call('patch /api/chats/:id', { userId: 3, params: { id: String(id) }, body: { name: 'x' } })).status, 404);
    assert.equal((await call('delete /api/chats/:id/members/me', { userId: 1, params: { id: `${id}abc` } })).status, 400);
    assert.equal((await call('post /api/chats/:id/read', { userId: 2, params: { id: String(id) } })).status, 200);
    assert.ok(events.some(event => event[0] === 'user:1' && event[1] === 'chat:read'));
});

const count = (sql, ...params) => database.prepare(sql).get(...params).c;

test('existing teams become group chats once, with their people and projects', async () => {
    const first = await connectTeamsAndChats();
    assert.equal(first.teams, 2);
    const space = database.prepare('SELECT * FROM chat_spaces WHERE workspace_id = 1').get();
    const chat = await getChatWithParticipants(space.chat_id, 2);
    assert.equal(chat.name, 'Team');
    assert.deepEqual(chat.participants.map(person => person.id).sort(), [1, 2, 3]);
    assert.deepEqual(chat.projects.map(project => project.ref), ['proj_1']);
    assert.ok(space.trial_started_at, 'an old team does not get a second free trial');
    assert.deepEqual(await connectTeamsAndChats(), { teams: 0, groups: 0 });
    // A deleted chat stays deleted, and its projects are kept.
    database.prepare('DELETE FROM chats WHERE id = ?').run(space.chat_id);
    assert.deepEqual(await connectTeamsAndChats(), { teams: 0, groups: 0 });
    assert.equal(count('SELECT COUNT(*) AS c FROM projects WHERE id = 1'), 1);
});

test('shared projects appear in the group, follow renames and disappear when deleted', async () => {
    const id = await createChatSection(1, { name: 'Shared', memberIds: [2] });
    const space = await getChatSpace(id);
    const project = await createProject({ workspaceId: space.id, title: 'Plan' });
    const refs = async () => (await getChatWithParticipants(id, 2)).projects.map(item => [item.ref, item.title]);
    assert.deepEqual(await refs(), [[`proj_${project}`, 'Plan']]);
    await updateProject(project, { title: 'Better plan' });
    assert.deepEqual(await refs(), [[`proj_${project}`, 'Better plan']]);
    assert.equal(await hasWorkspaceAccess(2, space.id), true);
    await renameChat(id, 1, 'Renamed');
    assert.equal((await getChatSpace(id)).name, 'Renamed');
    assert.equal((await ensureChatSpace(id)).id, space.id);
    assert.ok(!(await getProfileProjects(1, 50, true)).length, 'visitors never see group projects on a profile');
    await deleteProject(project);
    assert.deepEqual(await refs(), []);
});

test('invitations and links add people to the chat and its projects together', async () => {
    database.prepare("UPDATE users SET email = 'five@example.com' WHERE id = 5").run();
    const id = await createChatSection(1, { name: 'Invites' });
    await assert.rejects(inviteToChat(id, 1, 'nope'), /valid email/);
    await assert.rejects(inviteToChat(id, 2, 'five@example.com'), /not found/);
    assert.equal(await inviteToChat(id, 1, ' Five@Example.com '), 5);
    await inviteToChat(id, 1, 'five@example.com');
    const [invite, ...rest] = await getInvitationsForUser(5);
    assert.equal(rest.length, 0, 'inviting twice sends one invitation');
    assert.equal(await acceptInvitation(4, invite.id), false, 'only the invited person can accept');
    assert.equal(await acceptInvitation(5, invite.id), true);
    const space = await getChatSpace(id);
    assert.equal(await hasWorkspaceAccess(5, space.id), true);
    assert.equal((await getChatWithParticipants(id, 5)).participants.length, 2);
    await assert.rejects(inviteToChat(id, 1, 'five@example.com'), /already in this group/);
    await assert.rejects(getChatInviteCode(id, 5), /Only group admins/);
    const code = await getChatInviteCode(id, 1);
    assert.match(code, /^[\w-]{24}$/);
    assert.equal(await joinChatByCode(code, 4), id);
    await assert.rejects(joinChatByCode(String(space.id), 3), /no longer works/);
    await inviteToChat(id, 1, 'later@example.com');
    const people = await getChatPeople(id, 1);
    assert.equal(people.invitations.length, 1);
    assert.equal((await getChatPeople(id, 5)).invitations.length, 0, 'members do not see invited addresses');
    await assert.rejects(cancelChatInvitation(id, 5, people.invitations[0].id), /Only group admins/);
    await cancelChatInvitation(id, 1, people.invitations[0].id);
    assert.equal((await getChatPeople(id, 1)).invitations.length, 0);
    // Removing someone ends their access and the link they may have kept.
    await assert.rejects(removeChatMember(id, 5, 4), /Only group admins/);
    await removeChatMember(id, 1, 4);
    assert.equal(await hasWorkspaceAccess(4, space.id), false);
    assert.equal(await getChatWithParticipants(id, 4), null);
    await assert.rejects(joinChatByCode(code, 4), /no longer works/);
});

test('a new group is shared from the start, even before anyone accepts', async () => {
    const id = await createChatSection(1, { name: 'Waiting', group: true }), own = await createChatSection(1, { name: 'Just me' });
    assert.equal((await getChatWithParticipants(id, 1)).shared, true);
    const listed = await getChatsListEnriched(1);
    assert.equal(listed.find(chat => chat.id === id).shared, true);
    assert.equal(listed.find(chat => chat.id === own).shared, false);
    await assert.rejects(linkChatProject(id, 1, 'canvas-7', 'Private plan'), /Personal projects/);
});

test('admins can be added, and the group passes on when its owner leaves', async () => {
    const id = await createChatSection(1, { name: 'Handover', memberIds: [2, 3] });
    const space = await getChatSpace(id);
    await assert.rejects(setChatAdmin(id, 2, 3, true), /Only group admins/);
    await setChatAdmin(id, 1, 3, true);
    await assert.rejects(removeChatMember(id, 3, 1), /started the group/);
    await leaveChat(id, 1);
    assert.equal((await getChatSpace(id)).owner_id, 3);
    assert.equal(await hasWorkspaceAccess(1, space.id), false);
    assert.equal((await getChatPeople(id, 3)).admin, true);
    await leaveChat(id, 3);
    assert.equal((await getChatSpace(id)).owner_id, 2);
});

test('a one-to-one chat stays listed after its people leave their shared group', async () => {
    database.prepare("INSERT INTO users (id,clerk_user_id,username) VALUES (8,'t8','user8'),(9,'t9','user9')").run();
    database.prepare("INSERT INTO workspaces (id,name,type,owner_id) VALUES (80,'Temp','team',8)").run();
    for (const user of [8, 9]) database.prepare('INSERT INTO workspace_members (workspace_id,user_id) VALUES (80,?)').run(user);
    const direct = await getOrCreateDirectChat(8, 9);
    database.prepare('DELETE FROM workspace_members WHERE workspace_id = 80 AND user_id = 9').run();
    assert.ok((await getChatsListEnriched(9)).some(chat => chat.id === direct));
});
