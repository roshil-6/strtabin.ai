/**
 * Database models and helpers for Social + Team Workspace System
 */

import crypto from 'crypto';
import { qAll, qGet, qRun, isPostgres, nowSql, ifNull, dayKey } from './driver.js';

// ─── User sync from Clerk ─────────────────────────────────────────────────
export async function getOrCreateUser(clerkUser) {
    const clerkId = clerkUser.id;
    const email = clerkUser.emailAddresses?.[0]?.emailAddress || null;
    const username = clerkUser.username || clerkUser.firstName || null;

    let row = await qGet('SELECT * FROM users WHERE clerk_user_id = ?', [clerkId]);
    if (row) {
        const n = nowSql();
        await qRun(
            `UPDATE users SET username = COALESCE(?, username), email = COALESCE(?, email), updated_at = ${n} WHERE id = ?`,
            [username || null, email || null, row.id]
        );
        return row.id;
    }

    const result = await qRun(
        'INSERT INTO users (clerk_user_id, username, email) VALUES (?, ?, ?) RETURNING id',
        [clerkId, username || null, email || null]
    );
    const userId = result.lastInsertRowid;

    await qRun('INSERT INTO profiles (user_id) VALUES (?)', [userId]);
    return userId;
}

export async function getUserByClerkId(clerkId) {
    return qGet('SELECT * FROM users WHERE clerk_user_id = ?', [clerkId]);
}

export async function getUserById(id) {
    return qGet('SELECT * FROM users WHERE id = ?', [id]);
}

export async function getUserByUsername(username) {
    if (!username) return null;
    return qGet('SELECT * FROM users WHERE LOWER(username) = LOWER(?)', [username]);
}

export async function getUserByEmail(email) {
    if (!email) return null;
    const norm = String(email).trim().toLowerCase();
    return qGet('SELECT * FROM users WHERE LOWER(email) = ?', [norm]);
}

export async function getUserByIdOrUsername(idOrUsername) {
    const byId = await qGet('SELECT * FROM users WHERE id = ?', [parseInt(idOrUsername, 10)]);
    if (byId) return byId;
    return qGet('SELECT * FROM users WHERE username = ?', [idOrUsername]);
}

// ─── Profile ───────────────────────────────────────────────────────────────
export async function getProfile(userId) {
    return qGet('SELECT * FROM profiles WHERE user_id = ?', [userId]);
}

/** Changes only the fields that are given; an empty value clears one. */
export async function updateProfile(userId, { bio, displayName }) {
    await qRun('INSERT INTO profiles (user_id) VALUES (?) ON CONFLICT (user_id) DO NOTHING', [userId]);
    const fields = [['bio', bio], ['display_name', displayName]].filter(([, value]) => value !== undefined);
    if (!fields.length) return;
    await qRun(`UPDATE profiles SET ${fields.map(([name]) => `${name} = ?`).join(', ')}, updated_at = ${nowSql()} WHERE user_id = ?`, [...fields.map(([, value]) => value || null), userId]);
}

/** Saves a photo under a new random address, so browsers can keep each picture for good. */
export async function setProfilePhoto(userId, { mime, data }) {
    const key = crypto.randomBytes(18).toString('base64url');
    await updateProfile(userId, {});
    await qRun(`INSERT INTO profile_photos (user_id, photo_key, mime, data) VALUES (?, ?, ?, ?)
        ON CONFLICT (user_id) DO UPDATE SET photo_key = excluded.photo_key, mime = excluded.mime, data = excluded.data, updated_at = ${nowSql()}`, [userId, key, mime, data]);
    await qRun('UPDATE profiles SET avatar_url = ? WHERE user_id = ?', [`/api/avatars/${key}`, userId]);
}

export async function removeProfilePhoto(userId) {
    await qRun('UPDATE profiles SET avatar_url = NULL WHERE user_id = ?', [userId]);
    await qRun('DELETE FROM profile_photos WHERE user_id = ?', [userId]);
}

export async function getProfilePhoto(key) {
    return qGet('SELECT mime, data FROM profile_photos WHERE photo_key = ?', [key]);
}

/** Everyone who sees this person in a chat, including the person. */
export async function getChatCompanionIds(userId) {
    const rows = await qAll('SELECT DISTINCT user_id FROM chat_participants WHERE chat_id IN (SELECT chat_id FROM chat_participants WHERE user_id = ?)', [userId]);
    return [...new Set([Number(userId), ...rows.map(row => Number(row.user_id))])];
}

// ─── Workspaces ────────────────────────────────────────────────────────────
export async function createWorkspace({ name, type, ownerId, visibility = 'private' }) {
    const result = await qRun(
        'INSERT INTO workspaces (name, type, owner_id, visibility) VALUES (?, ?, ?, ?) RETURNING id',
        [name, type, ownerId, visibility]
    );
    const id = result.lastInsertRowid;
    await qRun('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)', [id, ownerId, 'admin']);
    return id;
}

export async function getWorkspace(id) {
    return qGet('SELECT * FROM workspaces WHERE id = ?', [id]);
}

export async function updateWorkspace(id, { name, visibility }) {
    const updates = [];
    const params = [];
    if (name !== undefined) { updates.push('name = ?'); params.push(name); }
    if (visibility !== undefined) { updates.push('visibility = ?'); params.push(visibility); }
    if (updates.length === 0) return;
    updates.push(`updated_at = ${nowSql()}`);
    params.push(id);
    await qRun(`UPDATE workspaces SET ${updates.join(', ')} WHERE id = ?`, params);
}

export async function getWorkspacesForUser(userId) {
    return qAll(
        `
        SELECT w.*, wm.role
        FROM workspaces w
        JOIN workspace_members wm ON wm.workspace_id = w.id
        WHERE wm.user_id = ?
        ORDER BY w.updated_at DESC
    `,
        [userId]
    );
}

export async function hasWorkspaceAccess(userId, workspaceId, minRole = 'member') {
    const ws = await getWorkspace(workspaceId);
    if (!ws) return false;
    if (ws.owner_id === userId) return true;
    const member = await qGet('SELECT * FROM workspace_members WHERE workspace_id = ? AND user_id = ?', [workspaceId, userId]);
    if (!member) return false;
    return minRole === 'member' || member.role === 'admin';
}

export async function canManageMembers(userId, workspaceId) {
    return hasWorkspaceAccess(userId, workspaceId, 'admin');
}

// ─── Invitations ───────────────────────────────────────────────────────────
export async function createInvitation({ workspaceId, inviterId, inviteeEmail, inviteeUserId }) {
    const token = crypto.randomUUID?.() || crypto.randomBytes(16).toString('hex');
    const emailNorm = inviteeEmail ? inviteeEmail.trim().toLowerCase() : null;
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const result = await qRun(
        `
        INSERT INTO invitations (workspace_id, inviter_id, invitee_email, invitee_email_normalized, invitee_user_id, token, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id
    `,
        [workspaceId, inviterId, inviteeEmail || null, emailNorm, inviteeUserId || null, token, expiresAt]
    );
    return result.lastInsertRowid;
}

export async function getInvitationsForUser(userId) {
    const user = await getUserById(userId);
    if (!user) return [];
    const emailNorm = user.email ? user.email.trim().toLowerCase() : null;
    const expOk = isPostgres()
        ? '(i.expires_at IS NULL OR i.expires_at > NOW())'
        : "(i.expires_at IS NULL OR i.expires_at > datetime('now'))";

    if (emailNorm) {
        return qAll(
            `
            SELECT i.*, w.name as workspace_name, u.username as inviter_username
            FROM invitations i
            JOIN workspaces w ON w.id = i.workspace_id
            JOIN users u ON u.id = i.inviter_id
            WHERE (i.invitee_user_id = ? OR i.invitee_email_normalized = ?) AND i.status = 'pending'
            AND ${expOk}
            ORDER BY i.created_at DESC
        `,
            [userId, emailNorm]
        );
    }
    return qAll(
        `
        SELECT i.*, w.name as workspace_name, u.username as inviter_username
        FROM invitations i
        JOIN workspaces w ON w.id = i.workspace_id
        JOIN users u ON u.id = i.inviter_id
        WHERE i.invitee_user_id = ? AND i.status = 'pending'
        AND ${expOk}
        ORDER BY i.created_at DESC
    `,
        [userId]
    );
}

export async function acceptInvitation(userId, invitationId) {
    const inv = await qGet('SELECT * FROM invitations WHERE id = ? AND status = ?', [invitationId, 'pending']);
    if (!inv) return false;
    const user = await getUserById(userId);
    const emailNorm = user?.email?.trim().toLowerCase();
    const canAccept = inv.invitee_user_id === userId || inv.invitee_email_normalized === emailNorm;
    if (!canAccept) return false;

    await joinSpace(inv.workspace_id, userId);
    await qRun('UPDATE invitations SET status = ? WHERE id = ?', ['accepted', invitationId]);
    return true;
}

export async function rejectInvitation(userId, invitationId) {
    const inv = await qGet('SELECT * FROM invitations WHERE id = ? AND status = ?', [invitationId, 'pending']);
    if (!inv) return false;
    const user = await getUserById(userId);
    const emailNorm = user?.email?.trim().toLowerCase();
    const canReject = inv.invitee_user_id === userId || inv.invitee_email_normalized === emailNorm;
    if (!canReject) return false;
    await qRun('UPDATE invitations SET status = ? WHERE id = ?', ['rejected', invitationId]);
    return true;
}

// ─── Projects ──────────────────────────────────────────────────────────────
export async function createProject({ workspaceId, type = 'strategy', title, description, status = 'idea', canvasId, assignedTo }) {
    const result = await qRun(
        `
        INSERT INTO projects (workspace_id, type, title, description, status, canvas_id, assigned_to) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id
    `,
        [workspaceId, type, title, description || null, status, canvasId || null, assignedTo || null]
    );
    const id = result.lastInsertRowid;
    // A project shared with a group shows up in that group's chat.
    const space = await qGet('SELECT chat_id FROM chat_spaces WHERE workspace_id = ? AND chat_id IS NOT NULL', [workspaceId]);
    if (space) await insertChatProject(space.chat_id, null, `proj_${id}`, title);
    return id;
}

export async function getProject(id) {
    return qGet('SELECT * FROM projects WHERE id = ?', [id]);
}

/** Delete a project; its saved canvas and reports cascade, logs keep their history without the link. */
export async function deleteProject(id) {
    // Reminders store the client canvas id, so they are not covered by a foreign key.
    await qRun('DELETE FROM assistant_reminders WHERE project_id = ?', [`proj_${id}`]);
    await qRun('DELETE FROM chat_projects WHERE project_ref = ?', [`proj_${id}`]);
    const result = await qRun('DELETE FROM projects WHERE id = ?', [id]);
    return result.changes > 0;
}

export async function getProjectWithAssignee(id) {
    return qGet(
        `
        SELECT p.*, u.username as assigned_to_username
        FROM projects p
        LEFT JOIN users u ON u.id = p.assigned_to
        WHERE p.id = ?
    `,
        [id]
    );
}

export async function getProjectsForWorkspace(workspaceId) {
    return qAll(
        `
        SELECT p.*, u.username as assigned_to_username
        FROM projects p
        LEFT JOIN users u ON u.id = p.assigned_to
        WHERE p.workspace_id = ?
        ORDER BY p.updated_at DESC
    `,
        [workspaceId]
    );
}

export async function updateProjectStatus(projectId, status) {
    const n = nowSql();
    await qRun(`UPDATE projects SET status = ?, updated_at = ${n} WHERE id = ?`, [status, projectId]);
}

export async function updateProject(projectId, { title, description, status, assignedTo, canvasId }) {
    const updates = [];
    const params = [];
    if (title !== undefined) { updates.push('title = ?'); params.push(title); }
    if (description !== undefined) { updates.push('description = ?'); params.push(description); }
    if (status !== undefined) { updates.push('status = ?'); params.push(status); }
    if (assignedTo !== undefined) { updates.push('assigned_to = ?'); params.push(assignedTo === null || assignedTo === '' ? null : assignedTo); }
    if (canvasId !== undefined) { updates.push('canvas_id = ?'); params.push(canvasId === null || canvasId === '' ? null : canvasId); }
    if (updates.length === 0) return;
    updates.push(`updated_at = ${nowSql()}`);
    params.push(projectId);
    await qRun(`UPDATE projects SET ${updates.join(', ')} WHERE id = ?`, params);
    if (title) await qRun('UPDATE chat_projects SET title = ? WHERE project_ref = ?', [title, `proj_${projectId}`]);
}

export async function saveProjectCanvas(projectId, data) {
    const dataStr = typeof data === 'string' ? data : JSON.stringify(data);
    const n = nowSql();
    if (isPostgres()) {
        await qRun(
            `INSERT INTO project_canvases (project_id, data, updated_at) VALUES (?, ?, ${n})
             ON CONFLICT (project_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
            [projectId, dataStr]
        );
    } else {
        await qRun(`INSERT OR REPLACE INTO project_canvases (project_id, data, updated_at) VALUES (?, ?, ${n})`, [projectId, dataStr]);
    }
}

export async function getProjectCanvas(projectId) {
    return qGet('SELECT data, updated_at FROM project_canvases WHERE project_id = ?', [projectId]);
}

// ─── Activity logs ─────────────────────────────────────────────────────────
export async function getWorkspaceActivity(workspaceId, limit = 30) {
    return qAll(
        `
        SELECT al.*, u.username FROM activity_logs al
        JOIN users u ON u.id = al.user_id
        WHERE al.workspace_id = ? ORDER BY al.created_at DESC LIMIT ?
    `,
        [workspaceId, limit]
    );
}

/** publicOnly: what a visitor may see. Groups and their projects are private. */
export async function getProfileActivity(userId, limit = 20, publicOnly = false) {
    return qAll(
        `
        SELECT al.*, w.name as workspace_name, p.title as project_title
        FROM activity_logs al
        LEFT JOIN workspaces w ON w.id = al.workspace_id
        LEFT JOIN projects p ON p.id = al.project_id
        WHERE al.user_id = ? ${publicOnly ? "AND w.visibility = 'public'" : ''} ORDER BY al.created_at DESC LIMIT ?
    `,
        [userId, limit]
    );
}

export async function getProfileProjects(userId, limit = 20, publicOnly = false) {
    return qAll(
        `
        SELECT p.*, w.name as workspace_name, w.type as workspace_type
        FROM projects p
        JOIN workspace_members wm ON wm.workspace_id = p.workspace_id AND wm.user_id = ?
        JOIN workspaces w ON w.id = p.workspace_id
        ${publicOnly ? "WHERE w.visibility = 'public'" : ''}
        ORDER BY p.updated_at DESC LIMIT ?
    `,
        [userId, limit]
    );
}

export async function logActivity({ userId, workspaceId, projectId, action, entityType, entityId, metadata }) {
    const meta = metadata ? JSON.stringify(metadata) : null;
    await qRun(
        `
        INSERT INTO activity_logs (user_id, workspace_id, project_id, action, entity_type, entity_id, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `,
        [userId, workspaceId || null, projectId || null, action, entityType || null, entityId || null, meta]
    );
}

// ─── Execution logs (streaks, progress) ─────────────────────────────────────
export async function logExecution({ userId, projectId, workspaceId, action, score = 0, metadata }) {
    const meta = metadata ? JSON.stringify(metadata) : null;
    await qRun(
        `
        INSERT INTO execution_logs (user_id, project_id, workspace_id, action, score, metadata)
        VALUES (?, ?, ?, ?, ?, ?)
    `,
        [userId, projectId || null, workspaceId || null, action, score, meta]
    );
}

export async function getExecutionStreak(userId, projectId = null) {
    const dk = dayKey('created_at');
    const logs = projectId
        ? await qAll(
            `
            SELECT ${dk} as d FROM execution_logs
            WHERE user_id = ? AND project_id = ? AND score > 0
            ORDER BY created_at DESC LIMIT 90
          `,
            [userId, projectId]
        )
        : await qAll(
            `
            SELECT ${dk} as d FROM execution_logs
            WHERE user_id = ? AND score > 0
            ORDER BY created_at DESC LIMIT 90
          `,
            [userId]
        );

    const dates = [...new Set(logs.map((r) => r.d))].sort().reverse();
    let streak = 0;
    const today = new Date().toISOString().slice(0, 10);
    let check = today;
    for (let i = 0; i < 90; i++) {
        if (dates.includes(check)) {
            streak++;
            const d = new Date(check);
            d.setDate(d.getDate() - 1);
            check = d.toISOString().slice(0, 10);
        } else break;
    }
    return streak;
}

export async function getProgressScore(userId, projectId = null, days = 30) {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const row = projectId
        ? await qGet(
            `
            SELECT COALESCE(SUM(score), 0) as total, COUNT(*) as count
            FROM execution_logs WHERE user_id = ? AND project_id = ? AND created_at >= ?
          `,
            [userId, projectId, since]
        )
        : await qGet(
            `
            SELECT COALESCE(SUM(score), 0) as total, COUNT(*) as count
            FROM execution_logs WHERE user_id = ? AND created_at >= ?
          `,
            [userId, since]
        );
    return { total: Number(row?.total || 0), count: Number(row?.count || 0) };
}

// ─── Workspace members ─────────────────────────────────────────────────────
export async function getWorkspaceMembers(workspaceId) {
    return qAll(
        `
        SELECT u.id, u.username, u.email, wm.role, wm.joined_at
        FROM workspace_members wm
        JOIN users u ON u.id = wm.user_id
        WHERE wm.workspace_id = ?
        ORDER BY (wm.role = 'admin') DESC, wm.joined_at ASC
    `,
        [workspaceId]
    );
}

export async function updateMemberRole(workspaceId, userId, newRole) {
    const ws = await getWorkspace(workspaceId);
    if (!ws) return false;
    if (ws.owner_id === userId) return false;
    const member = await qGet('SELECT * FROM workspace_members WHERE workspace_id = ? AND user_id = ?', [workspaceId, userId]);
    if (!member) return false;
    if (newRole !== 'admin' && newRole !== 'member') return false;
    await qRun('UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ?', [newRole, workspaceId, userId]);
    await qRun(`UPDATE workspaces SET updated_at = ${nowSql()} WHERE id = ?`, [workspaceId]);
    return true;
}

/** Remove a member (or let them leave). The owner can never be removed. Their projects become unassigned. */
export async function removeWorkspaceMember(workspaceId, userId) {
    const ws = await getWorkspace(workspaceId);
    if (!ws || ws.owner_id === userId) return false;
    const member = await qGet('SELECT 1 FROM workspace_members WHERE workspace_id = ? AND user_id = ?', [workspaceId, userId]);
    if (!member) return false;
    await qRun('DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?', [workspaceId, userId]);
    await qRun('UPDATE projects SET assigned_to = NULL WHERE workspace_id = ? AND assigned_to = ?', [workspaceId, userId]);
    await qRun(`UPDATE workspaces SET updated_at = ${nowSql()} WHERE id = ?`, [workspaceId]);
    return true;
}

/** Pending, unexpired invitations sent from a workspace (for its admins). */
export async function getPendingWorkspaceInvitations(workspaceId) {
    const expOk = isPostgres()
        ? '(i.expires_at IS NULL OR i.expires_at > NOW())'
        : "(i.expires_at IS NULL OR i.expires_at > datetime('now'))";
    return qAll(
        `
        SELECT i.id, i.invitee_email, i.created_at, i.expires_at, u.username AS invitee_username, inv.username AS inviter_username
        FROM invitations i
        LEFT JOIN users u ON u.id = i.invitee_user_id
        LEFT JOIN users inv ON inv.id = i.inviter_id
        WHERE i.workspace_id = ? AND i.status = 'pending' AND ${expOk}
        ORDER BY i.created_at DESC
    `,
        [workspaceId]
    );
}

export async function cancelWorkspaceInvitation(workspaceId, invitationId) {
    const inv = await qGet("SELECT 1 FROM invitations WHERE id = ? AND workspace_id = ? AND status = 'pending'", [invitationId, workspaceId]);
    if (!inv) return false;
    await qRun('DELETE FROM invitations WHERE id = ?', [invitationId]);
    return true;
}

// ─── Member daily tasks ────────────────────────────────────────────────────
// ─── Feed (public projects + activity) ─────────────────────────────────────
// ─── Notifications ─────────────────────────────────────────────────────────
export async function getNotifications(userId, unreadOnly = false) {
    if (unreadOnly) {
        return qAll(
            `
            SELECT * FROM notifications WHERE user_id = ? AND read_at IS NULL ORDER BY created_at DESC LIMIT 50
        `,
            [userId]
        );
    }
    return qAll(
        `
        SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50
    `,
        [userId]
    );
}

export async function markNotificationRead(notificationId, userId) {
    const n = nowSql();
    await qRun(`UPDATE notifications SET read_at = ${n} WHERE id = ? AND user_id = ?`, [notificationId, userId]);
}

// ─── User Search ───────────────────────────────────────────────────────────
/** Returns true if both users share at least one workspace (request-accepted members) */
export async function doUsersShareWorkspace(userId1, userId2) {
    const row = await qGet(
        `
        SELECT 1 FROM workspace_members wm1
        JOIN workspace_members wm2 ON wm2.workspace_id = wm1.workspace_id AND wm2.user_id = ?
        WHERE wm1.user_id = ?
        LIMIT 1
    `,
        [userId2, userId1]
    );
    return !!row;
}

/** Get all users who share a workspace with currentUserId (for chat list - no search) */
export async function getUsersWhoShareWorkspaceWith(currentUserId, limit = 100) {
    return qAll(
        `
        SELECT DISTINCT u.id, COALESCE(p.display_name, u.username) AS username, u.email, p.avatar_url FROM users u
        LEFT JOIN profiles p ON p.user_id = u.id
        JOIN workspace_members wm1 ON wm1.user_id = u.id
        JOIN workspace_members wm2 ON wm2.workspace_id = wm1.workspace_id AND wm2.user_id = ?
        WHERE u.id != ?
        ORDER BY username ASC, u.id ASC
        LIMIT ?
    `,
        [currentUserId, currentUserId, limit]
    );
}

/** Search users for chat: only returns users who share a workspace with currentUserId */
export async function searchUsersForChat(query, currentUserId, limit = 20) {
    const qv = `%${String(query).trim()}%`;
    return qAll(
        `
        SELECT DISTINCT u.id, COALESCE(p.display_name, u.username) AS username, u.email, p.avatar_url FROM users u
        LEFT JOIN profiles p ON p.user_id = u.id
        JOIN workspace_members wm1 ON wm1.user_id = u.id
        JOIN workspace_members wm2 ON wm2.workspace_id = wm1.workspace_id AND wm2.user_id = ?
        WHERE u.id != ? AND (LOWER(COALESCE(u.username,'')) LIKE LOWER(?) OR LOWER(COALESCE(p.display_name,'')) LIKE LOWER(?) OR LOWER(COALESCE(u.email,'')) LIKE LOWER(?))
        ORDER BY username ASC LIMIT ?
    `,
        [currentUserId, currentUserId, qv, qv, qv, limit]
    );
}

export async function searchUsers(query, excludeUserId = null, limit = 20) {
    const qv = `%${String(query).trim()}%`;
    if (excludeUserId) {
        return qAll(
            `
            SELECT id, username, email FROM users
            WHERE id != ? AND (LOWER(COALESCE(username,'')) LIKE LOWER(?) OR LOWER(COALESCE(email,'')) LIKE LOWER(?))
            ORDER BY COALESCE(username, email) ASC LIMIT ?
        `,
            [excludeUserId, qv, qv, limit]
        );
    }
    return qAll(
        `
        SELECT id, username, email FROM users
        WHERE LOWER(COALESCE(username,'')) LIKE LOWER(?) OR LOWER(COALESCE(email,'')) LIKE LOWER(?)
        ORDER BY COALESCE(username, email) ASC LIMIT ?
    `,
        [qv, qv, limit]
    );
}

// ─── Chats ────────────────────────────────────────────────────────────────
export async function getOrCreateDirectChat(userId1, userId2) {
    const [u1, u2] = userId1 < userId2 ? [userId1, userId2] : [userId2, userId1];
    const existing = await qGet(
        `
        SELECT c.id FROM chats c
        JOIN chat_participants cp1 ON cp1.chat_id = c.id AND cp1.user_id = ?
        JOIN chat_participants cp2 ON cp2.chat_id = c.id AND cp2.user_id = ?
        WHERE c.type = 'direct'
    `,
        [u1, u2]
    );
    if (existing) return existing.id;

    const result = await qRun(`INSERT INTO chats (type) VALUES (?) RETURNING id`, ['direct']);
    const chatId = result.lastInsertRowid;
    await qRun('INSERT INTO chat_participants (chat_id, user_id) VALUES (?, ?), (?, ?)', [chatId, userId1, chatId, userId2]);
    return chatId;
}

const chatError = (message, status = 400) => Object.assign(new Error(message), { status });
const PROJECT_REF = /^[\w-]{1,100}$/;

/** You can bring in people you already share a group with; anyone else needs an invitation. */
async function assertContacts(userId, others) {
    const known = await getUserIdsSharingWorkspaceWith(userId, others);
    if (others.some(id => !known.has(id))) throw chatError('You can add only people you already share a group with. Invite anyone else by email or link.', 403);
}

function chatName(name) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) throw chatError('Use a name between 1 and 100 characters.');
    return name.trim();
}

/** A chat section: just the creator (private notes) or a group with any number of teammates. */
export async function createChatSection(creatorId, { name, memberIds = [], projectRef, projectTitle, group = false } = {}) {
    const cleanName = chatName(name);
    if (!Array.isArray(memberIds) || memberIds.length > 99 || memberIds.some(id => !Number.isSafeInteger(id) || id < 1)) throw chatError('Choose valid people.');
    const ids = [...new Set([creatorId, ...memberIds])];
    if (ids.length > 1) await assertContacts(creatorId, ids.slice(1));
    if (projectRef) {
        await assertProjectLink(creatorId, projectRef, ids);
        // Opening the same project twice returns to its existing private chat.
        if (ids.length === 1) {
            const existing = await qGet(`SELECT cpr.chat_id AS id FROM chat_projects cpr
                JOIN chats c ON c.id = cpr.chat_id AND c.type = 'group'
                JOIN chat_participants cp ON cp.chat_id = c.id AND cp.user_id = ?
                WHERE cpr.project_ref = ? AND (SELECT COUNT(*) FROM chat_participants x WHERE x.chat_id = c.id) = 1
                ORDER BY cpr.chat_id LIMIT 1`, [creatorId, projectRef]);
            if (existing) return existing.id;
        }
    }
    const { lastInsertRowid: chatId } = await qRun('INSERT INTO chats (type, name) VALUES (?, ?) RETURNING id', ['group', cleanName]);
    try {
        await qRun(`INSERT INTO chat_participants (chat_id, user_id) VALUES ${ids.map(() => '(?, ?)').join(',')}`, ids.flatMap(id => [chatId, id]));
        if (projectRef) await insertChatProject(chatId, creatorId, projectRef, projectTitle || cleanName);
        if (group || ids.length > 1) await ensureChatSpace(chatId);
    } catch (error) { await qRun('DELETE FROM chats WHERE id = ?', [chatId]); throw error; }
    return chatId;
}

async function participantIds(chatId) {
    return (await qAll('SELECT user_id FROM chat_participants WHERE chat_id = ? ORDER BY id', [chatId])).map(row => row.user_id);
}

async function isChatMember(chatId, userId) {
    return !!(await qGet('SELECT 1 AS ok FROM chat_participants WHERE chat_id = ? AND user_id = ?', [chatId, userId]));
}

async function assertProjectLink(userId, ref, memberIds) {
    if (typeof ref !== 'string' || !PROJECT_REF.test(ref)) throw chatError('Choose a valid project.');
    const server = /^proj_(\d+)$/.exec(ref);
    if (server) {
        const project = await getProject(Number(server[1]));
        if (!project || !(await hasWorkspaceAccess(userId, project.workspace_id))) throw chatError('You do not have access to that project.', 403);
        for (const id of memberIds) if (!(await hasWorkspaceAccess(id, project.workspace_id))) throw chatError('Not everyone in this chat can open that project. Create a new shared project here instead.', 403);
    } else if (memberIds.length > 1) throw chatError('Personal projects cannot be opened by other people. Share a copy, or create a shared project.');
}

function insertChatProject(chatId, userId, ref, title) {
    return qRun('INSERT INTO chat_projects (chat_id, project_ref, title, added_by) VALUES (?, ?, ?, ?) ON CONFLICT(chat_id, project_ref) DO NOTHING',
        [chatId, ref, String(title || 'Untitled project').trim().slice(0, 200) || 'Untitled project', userId]);
}

export async function linkChatProject(chatId, userId, ref, title) {
    if (!(await isChatMember(chatId, userId))) throw chatError('Chat not found.', 404);
    await assertProjectLink(userId, ref, await participantIds(chatId));
    if (!/^proj_\d+$/.test(String(ref)) && await getChatSpace(chatId)) throw chatError('Personal projects cannot be connected to a group. Share a copy instead.');
    const linked = await qGet('SELECT COUNT(*) AS count FROM chat_projects WHERE chat_id = ?', [chatId]);
    if (Number(linked.count) >= 20) throw chatError('A chat can hold up to 20 projects.');
    await insertChatProject(chatId, userId, ref, title);
}

export async function unlinkChatProject(chatId, userId, ref) {
    if (!(await isChatMember(chatId, userId))) throw chatError('Chat not found.', 404);
    await qRun('DELETE FROM chat_projects WHERE chat_id = ? AND project_ref = ?', [chatId, ref]);
}

export async function renameChat(chatId, userId, name) {
    const chat = await qGet('SELECT type FROM chats WHERE id = ?', [chatId]);
    if (!chat || !(await isChatMember(chatId, userId))) throw chatError('Chat not found.', 404);
    if (chat.type !== 'group') throw chatError('A direct chat uses the other person’s name.');
    const clean = chatName(name);
    await qRun('UPDATE chats SET name = ? WHERE id = ?', [clean, chatId]);
    const space = await getChatSpace(chatId);
    if (space) await updateWorkspace(space.id, { name: clean });
}

/** Personal projects open only for their owner, so they must be disconnected before others join. */
async function assertNoPersonalProject(chatId) {
    const personal = await qGet("SELECT 1 AS ok FROM chat_projects WHERE chat_id = ? AND project_ref NOT LIKE 'proj!_%' ESCAPE '!' LIMIT 1", [chatId]);
    if (personal) throw chatError('This chat is connected to a personal project. Start a new group, or disconnect the project first.');
}

/**
 * The space behind a chat: a team workspace holding its shared projects, roles and invitations.
 * People never see it as a separate thing. It is created the first time a chat needs one.
 */
export async function getChatSpace(chatId) {
    return qGet('SELECT w.*, s.chat_id, s.invite_code FROM chat_spaces s JOIN workspaces w ON w.id = s.workspace_id WHERE s.chat_id = ?', [chatId]);
}

export async function ensureChatSpace(chatId) {
    const existing = await getChatSpace(chatId);
    if (existing) return existing;
    const people = await qAll('SELECT u.id, u.username FROM chat_participants cp JOIN users u ON u.id = cp.user_id WHERE cp.chat_id = ? ORDER BY cp.id', [chatId]);
    if (!people.length) throw chatError('Chat not found.', 404);
    const chat = await qGet('SELECT name FROM chats WHERE id = ?', [chatId]);
    // The first participant is the person who started the chat.
    const workspaceId = await createWorkspace({ name: chat.name || people.map(person => person.username || 'Someone').join(' and ').slice(0, 100), type: 'team', ownerId: people[0].id });
    for (const person of people.slice(1)) await addSpaceMember(workspaceId, person.id);
    const claimed = await qRun('INSERT INTO chat_spaces (workspace_id, chat_id) VALUES (?, ?) ON CONFLICT(chat_id) DO NOTHING', [workspaceId, chatId]);
    // Another request created the space at the same moment; keep that one.
    if (!claimed.changes) await qRun('DELETE FROM workspaces WHERE id = ?', [workspaceId]);
    return getChatSpace(chatId);
}

/** Give a team from before chats replaced the Team section its group chat. A chat its people deleted is not brought back. */
async function ensureSpaceChat(workspace) {
    const people = [...new Set([workspace.owner_id, ...(await getWorkspaceMembers(workspace.id)).map(member => member.id)])];
    const { lastInsertRowid: chatId } = await qRun('INSERT INTO chats (type, name) VALUES (?, ?) RETURNING id', ['group', workspace.name]);
    for (const id of people) await addParticipant(chatId, id);
    for (const project of await getProjectsForWorkspace(workspace.id)) await insertChatProject(chatId, null, `proj_${project.id}`, project.title);
    // Its free trial started when the team was created.
    const claimed = await qRun('INSERT INTO chat_spaces (workspace_id, chat_id, trial_started_at) VALUES (?, ?, ?) ON CONFLICT(workspace_id) DO NOTHING', [workspace.id, chatId, workspace.created_at]);
    if (!claimed.changes) await qRun('DELETE FROM chats WHERE id = ?', [chatId]);
}

/** Runs at startup. Safe to repeat: only teams and groups that are not connected yet are touched. */
export async function connectTeamsAndChats() {
    const teams = await qAll("SELECT * FROM workspaces w WHERE w.type = 'team' AND NOT EXISTS (SELECT 1 FROM chat_spaces s WHERE s.workspace_id = w.id) ORDER BY w.id");
    for (const team of teams) await ensureSpaceChat(team);
    const groups = await qAll(`SELECT c.id FROM chats c WHERE c.type = 'group' AND NOT EXISTS (SELECT 1 FROM chat_spaces s WHERE s.chat_id = c.id)
        AND (SELECT COUNT(*) FROM chat_participants cp WHERE cp.chat_id = c.id) > 1 ORDER BY c.id`);
    for (const group of groups) await ensureChatSpace(group.id);
    return { teams: teams.length, groups: groups.length };
}

function addSpaceMember(workspaceId, userId) {
    return qRun('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT(workspace_id, user_id) DO NOTHING', [workspaceId, userId, 'member']);
}

function addParticipant(chatId, userId) {
    return qRun('INSERT INTO chat_participants (chat_id, user_id) VALUES (?, ?) ON CONFLICT(chat_id, user_id) DO NOTHING', [chatId, userId]);
}

/** Add someone to a group's chat and its shared projects together. Returns the chat id. */
async function joinSpace(workspaceId, userId) {
    const space = await qGet('SELECT chat_id FROM chat_spaces WHERE workspace_id = ?', [workspaceId]);
    if (!space?.chat_id) throw chatError('This group no longer exists.', 404);
    const people = await participantIds(space.chat_id);
    if (!people.includes(userId) && people.length >= 100) throw chatError('This group is full.');
    await addSpaceMember(workspaceId, userId);
    await addParticipant(space.chat_id, userId);
    return space.chat_id;
}

async function managedSpace(chatId, userId, message) {
    const chat = await qGet('SELECT type FROM chats WHERE id = ?', [chatId]);
    if (!chat || !(await isChatMember(chatId, userId))) throw chatError('Chat not found.', 404);
    if (chat.type !== 'group') throw chatError('Start a group to add more people.');
    const space = await getChatSpace(chatId);
    if (space && !(await canManageMembers(userId, space.id))) throw chatError(message, 403);
    return space;
}

export async function addChatMembers(chatId, userId, memberIds) {
    await managedSpace(chatId, userId, 'Only group admins can add people.');
    if (!Array.isArray(memberIds) || !memberIds.length || memberIds.some(id => !Number.isSafeInteger(id) || id < 1)) throw chatError('Choose valid people.');
    const current = await participantIds(chatId);
    const added = [...new Set(memberIds)].filter(id => !current.includes(id));
    if (!added.length) return [];
    if (current.length + added.length > 100) throw chatError('A group can have up to 100 people.');
    await assertContacts(userId, added);
    await assertNoPersonalProject(chatId);
    const space = await ensureChatSpace(chatId);
    for (const id of added) await joinSpace(space.id, id);
    return added;
}

/** The group's roles, waiting invitations and invite link, for its info panel. */
export async function getChatPeople(chatId, userId) {
    if (!(await isChatMember(chatId, userId))) throw chatError('Chat not found.', 404);
    const space = await getChatSpace(chatId);
    if (!space) return { space: null, admin: true, ownerId: userId, admins: [userId], invitations: [], inviteCode: null };
    const admin = await canManageMembers(userId, space.id);
    const admins = (await getWorkspaceMembers(space.id)).filter(member => member.role === 'admin' || member.id === space.owner_id).map(member => member.id);
    return { space, admin, ownerId: space.owner_id, admins, invitations: admin ? await getPendingWorkspaceInvitations(space.id) : [], inviteCode: admin ? space.invite_code : null };
}

export async function inviteToChat(chatId, userId, email) {
    await managedSpace(chatId, userId, 'Only group admins can invite people.');
    const address = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (address.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw chatError('Enter a valid email address.');
    await assertNoPersonalProject(chatId);
    const space = await ensureChatSpace(chatId);
    const user = await getUserByEmail(address);
    if (user && await isChatMember(chatId, user.id)) throw chatError('That person is already in this group.');
    const waiting = (await getPendingWorkspaceInvitations(space.id)).some(invite => invite.invitee_email?.toLowerCase() === address);
    if (!waiting) await createInvitation({ workspaceId: space.id, inviterId: userId, inviteeEmail: address });
    return user?.id ?? null;
}

export async function cancelChatInvitation(chatId, userId, invitationId) {
    const space = await managedSpace(chatId, userId, 'Only group admins can cancel invitations.');
    if (!space || !(await cancelWorkspaceInvitation(space.id, invitationId))) throw chatError('Invitation not found.', 404);
}

/** A private link anyone can use to join. Removing a person replaces it. */
export async function getChatInviteCode(chatId, userId) {
    await managedSpace(chatId, userId, 'Only group admins can share an invite link.');
    await assertNoPersonalProject(chatId);
    const space = await ensureChatSpace(chatId);
    if (space.invite_code) return space.invite_code;
    await qRun('UPDATE chat_spaces SET invite_code = ? WHERE chat_id = ? AND invite_code IS NULL', [crypto.randomBytes(18).toString('base64url'), chatId]);
    return (await getChatSpace(chatId)).invite_code;
}

export async function getInvitePreview(code) {
    if (typeof code !== 'string' || !/^[\w-]{24}$/.test(code)) return null;
    return qGet(`SELECT s.workspace_id, w.name, (SELECT COUNT(*) FROM chat_participants cp WHERE cp.chat_id = s.chat_id) AS people
        FROM chat_spaces s JOIN workspaces w ON w.id = s.workspace_id WHERE s.invite_code = ? AND s.chat_id IS NOT NULL`, [code]);
}

export async function joinChatByCode(code, userId) {
    const invite = await getInvitePreview(code);
    if (!invite) throw chatError('This invite link no longer works. Ask the group for a new one.', 404);
    return joinSpace(invite.workspace_id, userId);
}

export async function setChatAdmin(chatId, userId, targetId, admin) {
    const space = await managedSpace(chatId, userId, 'Only group admins can change admins.');
    if (!space || !(await updateMemberRole(space.id, targetId, admin ? 'admin' : 'member'))) throw chatError('Could not change this person.');
}

export async function removeChatMember(chatId, userId, targetId) {
    const space = await managedSpace(chatId, userId, 'Only group admins can remove people.');
    if (!space || targetId === userId || !(await isChatMember(chatId, targetId))) throw chatError('Could not remove this person.');
    if (space.owner_id === targetId) throw chatError('The person who started the group cannot be removed.');
    await removeWorkspaceMember(space.id, targetId);
    await qRun('DELETE FROM chat_participants WHERE chat_id = ? AND user_id = ?', [chatId, targetId]);
    await qRun('UPDATE chat_spaces SET invite_code = NULL WHERE chat_id = ?', [chatId]);
}

/** Leave a group; when the last person leaves, the chat and its messages are deleted. */
export async function leaveChat(chatId, userId) {
    const chat = await qGet('SELECT type FROM chats WHERE id = ?', [chatId]);
    if (!chat || !(await isChatMember(chatId, userId))) throw chatError('Chat not found.', 404);
    if (chat.type !== 'group') throw chatError('Direct chats cannot be left.');
    const space = await getChatSpace(chatId);
    if (space?.owner_id === userId) {
        // Hand the group to its longest-standing admin, or otherwise member.
        const next = (await getWorkspaceMembers(space.id)).find(member => member.id !== userId);
        if (next) {
            await qRun('UPDATE workspaces SET owner_id = ? WHERE id = ?', [next.id, space.id]);
            await qRun("UPDATE workspace_members SET role = 'admin' WHERE workspace_id = ? AND user_id = ?", [space.id, next.id]);
        }
    }
    if (space) await removeWorkspaceMember(space.id, userId);
    await qRun('DELETE FROM chat_participants WHERE chat_id = ? AND user_id = ?', [chatId, userId]);
    await qRun('DELETE FROM chats WHERE id = ? AND NOT EXISTS (SELECT 1 FROM chat_participants WHERE chat_id = ?)', [chatId, chatId]);
}

/** The chat behind a shared project's workspace, so its people can be told about changes. */
export async function getSpaceChatId(workspaceId) {
    return (await qGet('SELECT chat_id FROM chat_spaces WHERE workspace_id = ?', [workspaceId]))?.chat_id ?? null;
}

export async function deleteMessage(chatId, messageId, userId) {
    if (!(await isChatMember(chatId, userId))) throw chatError('Chat not found.', 404);
    const result = await qRun('DELETE FROM messages WHERE id = ? AND chat_id = ? AND sender_id = ?', [messageId, chatId, userId]);
    if (!result.changes) throw chatError('You can delete only your own messages.', 403);
}

/** Sasha's answer to a message, if there is one already. */
export async function getSashaReply(chatId, messageId) {
    const row = await qGet(`SELECT id FROM messages WHERE chat_id = ? AND reply_to_id = ? AND metadata LIKE '%"sasha":{%' ORDER BY id LIMIT 1`, [chatId, messageId]);
    return row ? getMessage(row.id) : null;
}

/** Moves one of Sasha's suggestions to a new state. Fails when it was already decided, also from another device. */
export async function setMessageSasha(chatId, messageId, userId, state) {
    for (let attempt = 0; attempt < 3; attempt++) {
        const row = await qGet('SELECT sender_id, metadata FROM messages WHERE id = ? AND chat_id = ?', [messageId, chatId]);
        const metadata = row?.metadata ? JSON.parse(row.metadata) : null;
        if (!metadata?.sasha?.actions?.length) throw chatError('This suggestion is no longer available.', 404);
        const sasha = { ...metadata.sasha };
        if (state === 'reminded') sasha.reminded = [...new Set([...(sasha.reminded || []), userId])].slice(-500);
        else {
            if (Number(row.sender_id) !== userId) throw chatError('Only the person who asked can apply this.', 403);
            const current = sasha.state || 'open';
            const allowed = { applied: ['open'], dismissed: ['open'], open: ['applied'], undone: ['applied'] };
            if (!allowed[state].includes(current)) throw chatError('This suggestion was already used.', 409);
            sasha.state = state;
        }
        const saved = await qRun('UPDATE messages SET metadata = ? WHERE id = ? AND metadata = ?', [JSON.stringify({ ...metadata, sasha }), messageId, row.metadata]);
        if (saved.changes) return getMessage(messageId);
    }
    throw chatError('This suggestion changed just now. Try again.', 409);
}

/** @param {number[]} chatIds */
async function getBatchChatProjects(chatIds) {
    const map = new Map();
    if (!chatIds.length) return map;
    const rows = await qAll(`SELECT chat_id, project_ref, title, added_by FROM chat_projects WHERE chat_id IN (${chatIds.map(() => '?').join(',')}) ORDER BY created_at, project_ref`, chatIds);
    for (const row of rows) map.set(row.chat_id, [...(map.get(row.chat_id) || []), { ref: row.project_ref, title: row.title, addedBy: row.added_by }]);
    return map;
}

/** Compare-and-swap append avoids overwriting simultaneous report submissions. */
export async function appendProjectReport(projectId, report) {
    const empty = JSON.stringify({ nodes: [], edges: [], externalAiReports: [] });
    await qRun('INSERT INTO project_canvases (project_id, data) VALUES (?, ?) ON CONFLICT(project_id) DO NOTHING', [projectId, empty]);
    for (let attempt = 0; attempt < 5; attempt++) {
        const row = await getProjectCanvas(projectId);
        const data = JSON.parse(row.data);
        const reports = Array.isArray(data.externalAiReports) ? data.externalAiReports : [];
        if (reports.some(item => item.id === report.id)) return reports;
        if (reports.length >= 30) { const error = new Error('This project already has 30 reports.'); error.status = 400; throw error; }
        const next = JSON.stringify({ ...data, externalAiReports: [...reports, report] });
        if (Buffer.byteLength(next, 'utf8') > 2 * 1024 * 1024) { const error = new Error('Project storage limit reached.'); error.status = 400; throw error; }
        const result = await qRun(`UPDATE project_canvases SET data = ?, updated_at = ${nowSql()} WHERE project_id = ? AND data = ?`, [next, projectId, row.data]);
        if (result.changes) return [...reports, report];
    }
    const error = new Error('The project changed while saving. Please try again.'); error.status = 409; throw error;
}

export async function getChatsForUser(userId) {
    return qAll(
        `
        SELECT c.id, c.type, c.name, c.updated_at,
               m.content AS last_message, m.created_at AS last_message_at, m.type AS last_message_type,
               m.metadata AS last_message_metadata, m.sender_id AS last_message_sender_id
        FROM chats c
        JOIN chat_participants cp ON cp.chat_id = c.id AND cp.user_id = ?
        LEFT JOIN messages m ON m.id = (SELECT MAX(id) FROM messages WHERE chat_id = c.id)
        ORDER BY c.updated_at DESC
    `,
        [userId]
    );
}

/** @param {number[]} chatIds */
export async function getBatchChatParticipants(chatIds) {
    if (!chatIds.length) return new Map();
    const ph = chatIds.map(() => '?').join(',');
    const rows = await qAll(
        `
        SELECT cp.chat_id, u.id, COALESCE(p.display_name, u.username) AS username, u.email, p.avatar_url, p.bio
        FROM chat_participants cp
        JOIN users u ON u.id = cp.user_id
        LEFT JOIN profiles p ON p.user_id = u.id
        WHERE cp.chat_id IN (${ph})
        ORDER BY cp.chat_id, u.id
    `,
        chatIds
    );
    /** @type {Map<number, { id: number, username: string | null, email: string | null, avatar_url: string | null, bio: string | null }[]>} */
    const map = new Map();
    for (const r of rows) {
        const list = map.get(r.chat_id) || [];
        list.push({ id: r.id, username: r.username, email: r.email, avatar_url: r.avatar_url, bio: r.bio });
        map.set(r.chat_id, list);
    }
    return map;
}

/** @param {number} userId @param {number[]} chatIds */
export async function getBatchUnreadCounts(userId, chatIds) {
    if (!chatIds.length) return new Map();
    const ph = chatIds.map(() => '?').join(',');
    const rows = await qAll(
        `
        SELECT
            cp.chat_id,
            CASE
                WHEN cp.last_read_at IS NULL THEN
                    (SELECT COUNT(*) FROM messages m WHERE m.chat_id = cp.chat_id AND m.sender_id != ?)
                ELSE
                    (SELECT COUNT(*) FROM messages m WHERE m.chat_id = cp.chat_id AND m.sender_id != ? AND m.created_at > cp.last_read_at)
            END AS unread
        FROM chat_participants cp
        WHERE cp.user_id = ? AND cp.chat_id IN (${ph})
    `,
        [userId, userId, userId, ...chatIds]
    );
    return new Map(rows.map((r) => [r.chat_id, Number(r.unread) || 0]));
}

/** @param {number} userId @param {number[]} candidateOtherIds */
export async function getUserIdsSharingWorkspaceWith(userId, candidateOtherIds) {
    if (!candidateOtherIds.length) return new Set();
    const ph = candidateOtherIds.map(() => '?').join(',');
    const rows = await qAll(
        `
        SELECT DISTINCT wm2.user_id AS other_id
        FROM workspace_members wm1
        JOIN workspace_members wm2 ON wm2.workspace_id = wm1.workspace_id AND wm2.user_id IN (${ph})
        WHERE wm1.user_id = ?
    `,
        [...candidateOtherIds, userId]
    );
    return new Set(rows.map((r) => r.other_id));
}

/**
 * Chat list for sidebar: same shape as previous N+1 route, fewer DB round-trips.
 */
export async function getChatsListEnriched(userId) {
    const chats = await getChatsForUser(userId);
    if (!chats.length) return [];
    const chatIds = chats.map((c) => c.id);
    const participantsMap = await getBatchChatParticipants(chatIds);
    const unreadMap = await getBatchUnreadCounts(userId, chatIds);
    const projectsMap = await getBatchChatProjects(chatIds);
    const spaces = await qAll(`SELECT chat_id FROM chat_spaces WHERE chat_id IN (${chatIds.map(() => '?').join(',')})`, chatIds);
    const shared = new Set(spaces.map(space => Number(space.chat_id)));
    return chats
        .map((c) => {
            const participants = participantsMap.get(c.id) || [];
            const otherUser = participants.find((p) => p.id !== userId) || null;
            const chat = {
                id: c.id,
                type: c.type,
                name: c.name,
                updated_at: c.updated_at,
                last_message: c.last_message,
                last_message_at: c.last_message_at,
                last_message_type: c.last_message_type,
                last_message_metadata: c.last_message_metadata,
                last_message_sender_id: c.last_message_sender_id,
                projects: projectsMap.get(c.id) || [],
            };
            return {
                ...chat,
                participants,
                otherUser,
                unread: unreadMap.get(c.id) ?? 0,
                // A group stays shared while its invitations are still unanswered.
                shared: shared.has(Number(c.id)),
            };
        });
}

export async function getChatWithParticipants(chatId, userId) {
    const chat = await qGet('SELECT * FROM chats WHERE id = ?', [chatId]);
    if (!chat) return null;
    const isMember = await qGet('SELECT 1 FROM chat_participants WHERE chat_id = ? AND user_id = ?', [chatId, userId]);
    if (!isMember) return null;

    const participants = await qAll(
        `
        SELECT u.id, COALESCE(p.display_name, u.username) AS username, u.email, p.avatar_url, p.bio, cp.last_read_at FROM chat_participants cp
        JOIN users u ON u.id = cp.user_id
        LEFT JOIN profiles p ON p.user_id = u.id
        WHERE cp.chat_id = ?
    `,
        [chatId]
    );

    const otherUser = participants.find((p) => p.id !== userId);
    const projects = (await getBatchChatProjects([chatId])).get(chatId) || [];
    return { ...chat, participants, otherUser: otherUser || null, projects, shared: !!(await getChatSpace(chatId)) };
}

export async function getMessages(chatId, userId, beforeId = null, limit = 50) {
    const isMember = await qGet('SELECT 1 FROM chat_participants WHERE chat_id = ? AND user_id = ?', [chatId, userId]);
    if (!isMember) return [];

    let sql = `
        SELECT m.*, COALESCE(p.display_name, u.username) as sender_username FROM messages m
        JOIN users u ON u.id = m.sender_id
        LEFT JOIN profiles p ON p.user_id = u.id
        WHERE m.chat_id = ?
    `;
    const params = [chatId];
    if (beforeId) {
        sql += ' AND m.id < ?';
        params.push(beforeId);
    }
    sql += ' ORDER BY m.id DESC LIMIT ?';
    params.push(limit);

    const rows = await qAll(sql, params);
    return rows.reverse();
}

export async function createMessage(chatId, senderId, content, type = 'text', replyToId = null, metadata = null) {
    const isMember = await qGet('SELECT 1 FROM chat_participants WHERE chat_id = ? AND user_id = ?', [chatId, senderId]);
    if (!isMember) return null;

    if (replyToId && (!Number.isSafeInteger(replyToId) || !(await qGet('SELECT 1 FROM messages WHERE id = ? AND chat_id = ?', [replyToId, chatId])))) return null;

    const metaObj = { ...(replyToId ? { replyToId } : {}), ...(metadata || {}) };
    const meta = Object.keys(metaObj).length > 0 ? JSON.stringify(metaObj) : null;
    const result = await qRun(
        `
        INSERT INTO messages (chat_id, sender_id, content, type, reply_to_id, metadata) VALUES (?, ?, ?, ?, ?, ?) RETURNING id
    `,
        [chatId, senderId, content, type, replyToId || null, meta]
    );
    await qRun(`UPDATE chats SET updated_at = ${nowSql()} WHERE id = ?`, [chatId]);
    return result.lastInsertRowid;
}

export async function getMessage(id) {
    return qGet(
        'SELECT m.*, COALESCE(p.display_name, u.username) as sender_username FROM messages m JOIN users u ON u.id = m.sender_id LEFT JOIN profiles p ON p.user_id = u.id WHERE m.id = ?',
        [id]
    );
}

export async function canReadChatFile(url, userId) {
    return !!(await qGet(`SELECT 1 FROM messages m
        JOIN chat_participants cp ON cp.chat_id = m.chat_id
        WHERE cp.user_id = ? AND m.content = ? AND m.type IN ('image', 'file') LIMIT 1`, [userId, url]));
}

export async function markChatRead(chatId, userId) {
    const n = nowSql();
    await qRun(`UPDATE chat_participants SET last_read_at = ${n} WHERE chat_id = ? AND user_id = ?`, [chatId, userId]);
}

export async function getUnreadCount(chatId, userId) {
    const cp = await qGet('SELECT last_read_at FROM chat_participants WHERE chat_id = ? AND user_id = ?', [chatId, userId]);
    if (!cp || !cp.last_read_at) {
        const count = await qGet('SELECT COUNT(*) as c FROM messages WHERE chat_id = ? AND sender_id != ?', [chatId, userId]);
        return Number(count?.c) || 0;
    }
    const row = await qGet(
        'SELECT COUNT(*) as c FROM messages WHERE chat_id = ? AND sender_id != ? AND created_at > ?',
        [chatId, userId, cp.last_read_at]
    );
    return Number(row?.c) || 0;
}

// ─── Shared Canvases (for chat sharing) ─────────────────────────────────────
export async function createSharedCanvas({ shareId, name, data }) {
    await qRun('INSERT INTO shared_canvases (share_id, name, data) VALUES (?, ?, ?)', [shareId, name || null, data]);
    return shareId;
}

export async function getSharedCanvas(shareId) {
    return qGet('SELECT share_id, name, data FROM shared_canvases WHERE share_id = ?', [shareId]);
}
