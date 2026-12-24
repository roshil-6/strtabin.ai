/**
 * Chat API: user search, chats, messages, file upload
 */

import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { randomUUID } from 'crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const uploadDir = path.join(__dirname, '../uploads/chat');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadDir),
    filename: (req, file, cb) => {
        const ext = (path.extname(file.originalname) || '.bin').toLowerCase().slice(0, 8);
        const safe = `${Date.now()}_${req.userId}_${randomUUID()}${ext}`;
        cb(null, safe);
    },
});
const upload = multer({
    storage,
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
        const allowed = /\.(jpg|jpeg|png|gif|webp|pdf|doc|docx|xls|xlsx|ppt|pptx|csv|txt|md|webm|ogg|m4a|mp3|wav|mp4)$/i.test(file.originalname);
        if (allowed) cb(null, true);
        else cb(Object.assign(new Error('That file type is not supported. Send a photo, document or audio file.'), { status: 400 }));
    },
});

import {
    ensureChatSpace,
    getChatPeople,
    inviteToChat,
    cancelChatInvitation,
    getChatInviteCode,
    getInvitePreview,
    joinChatByCode,
    setChatAdmin,
    removeChatMember,
    createChatSection,
    linkChatProject,
    unlinkChatProject,
    renameChat,
    addChatMembers,
    leaveChat,
    deleteMessage,
    getUserById,
    getUsersWhoShareWorkspaceWith,
    searchUsersForChat,
    doUsersShareWorkspace,
    getOrCreateDirectChat,
    getChatsListEnriched,
    getChatWithParticipants,
    getMessages,
    createMessage,
    getMessage,
    markChatRead,
    getUnreadCount,
    canReadChatFile,
} from '../db/models.js';
import { teamPlan } from '../lib/plans.js';
import { requireClerkAuth as requireAuthMiddleware } from '../middleware/requireClerkAuth.js';

function sanitize(str, max = 10000) {
    return str == null ? '' : String(str).trim().slice(0, max);
}

const positiveId = (value) => (/^\d{1,15}$/.test(String(value)) && Number(value) > 0 ? Number(value) : null);

/** Turn expected failures into their message; hide anything else. */
const handle = (fallback, work) => async (req, res) => {
    try { return await work(req, res); }
    catch (error) {
        if (!error.status) console.error(fallback, error);
        return res.status(error.status || 500).json({ error: error.status ? error.message : fallback });
    }
};

const uploadOne = (req, res, next) => upload.single('file')(req, res, (error) => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Files can be up to 10 MB.' });
    return res.status(error.status || 400).json({ error: error.status ? error.message : 'Upload failed.' });
});

export function registerChatRoutes(app, clerkClient) {
    app.locals.clerk = clerkClient;

    /** Tell every participant that a chat's name, people or projects changed. */
    const announce = async (req, chatId, event = 'chat:updated') => {
        const chat = await getChatWithParticipants(chatId, req.userId);
        const io = req.app?.locals?.io;
        // Each client re-reads the chat, so nobody receives another person's view of it.
        if (io && chat) for (const person of chat.participants) io.to(`user:${person.id}`).emit(event, { chatId });
        return chat;
    };

    // A private section (no members) or a group, optionally connected to a project.
    app.post('/api/chats/section', requireAuthMiddleware, handle('Could not create this chat.', async (req, res) => {
        const { name, memberIds, projectRef, projectTitle, group } = req.body || {};
        const chatId = await createChatSection(req.userId, { name, memberIds, projectRef, projectTitle, group: group === true && !projectRef });
        return res.status(201).json({ chat: await announce(req, chatId), chatId });
    }));

    app.patch('/api/chats/:id', requireAuthMiddleware, handle('Could not rename this chat.', async (req, res) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Invalid chat.' });
        await renameChat(id, req.userId, req.body?.name);
        return res.json({ chat: await announce(req, id) });
    }));

    app.post('/api/chats/:id/members', requireAuthMiddleware, handle('Could not add people.', async (req, res) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Invalid chat.' });
        await addChatMembers(id, req.userId, req.body?.memberIds);
        return res.json({ chat: await announce(req, id) });
    }));

    app.delete('/api/chats/:id/members/me', requireAuthMiddleware, handle('Could not leave this chat.', async (req, res) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Invalid chat.' });
        const chat = await getChatWithParticipants(id, req.userId);
        await leaveChat(id, req.userId);
        const io = req.app?.locals?.io;
        if (io) {
            io.in?.(`user:${req.userId}`).socketsLeave?.(`chat:${id}`);
            for (const person of chat?.participants || []) io.to(`user:${person.id}`).emit('chat:updated', { chatId: id });
        }
        return res.json({ ok: true });
    }));

    // Roles, waiting invitations and the plan for shared projects.
    app.get('/api/chats/:id/people', requireAuthMiddleware, handle('Could not load the people in this chat.', async (req, res) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Invalid chat.' });
        const { space, ...people } = await getChatPeople(id, req.userId);
        return res.json({ ...people, plan: space ? await teamPlan(space, { userId: req.userId, clerkUser: req.clerkUser, app }) : null });
    }));

    // Where this chat's shared projects live; created when first needed.
    app.post('/api/chats/:id/space', requireAuthMiddleware, handle('Could not prepare a shared project.', async (req, res) => {
        const id = positiveId(req.params.id);
        const chat = id && await getChatWithParticipants(id, req.userId);
        if (!chat) return res.status(404).json({ error: 'Chat not found.' });
        if (!chat.shared && chat.participants.length < 2) return res.status(400).json({ error: 'Add someone to this chat first.' });
        return res.json({ workspaceId: (await ensureChatSpace(id)).id });
    }));

    app.post('/api/chats/:id/invite', requireAuthMiddleware, handle('Could not send the invitation.', async (req, res) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Invalid chat.' });
        const inviteeId = await inviteToChat(id, req.userId, req.body?.email);
        if (inviteeId) req.app?.locals?.io?.to(`user:${inviteeId}`).emit('chat:invited');
        return res.status(201).json({ ok: true });
    }));

    app.delete('/api/chats/:id/invitations/:invitationId', requireAuthMiddleware, handle('Could not cancel the invitation.', async (req, res) => {
        const id = positiveId(req.params.id), invitationId = positiveId(req.params.invitationId);
        if (!id || !invitationId) return res.status(400).json({ error: 'Invalid invitation.' });
        await cancelChatInvitation(id, req.userId, invitationId);
        return res.json({ ok: true });
    }));

    app.post('/api/chats/:id/invite-link', requireAuthMiddleware, handle('Could not create an invite link.', async (req, res) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Invalid chat.' });
        return res.json({ code: await getChatInviteCode(id, req.userId) });
    }));

    app.get('/api/chat-invites/:code', requireAuthMiddleware, handle('Could not open this invite link.', async (req, res) => {
        const invite = await getInvitePreview(req.params.code);
        if (!invite) return res.status(404).json({ error: 'This invite link no longer works. Ask the group for a new one.' });
        return res.json({ name: invite.name, people: Number(invite.people) });
    }));

    app.post('/api/chat-invites/:code/join', requireAuthMiddleware, handle('Could not join this group.', async (req, res) => {
        const chatId = await joinChatByCode(req.params.code, req.userId);
        return res.json({ chat: await announce(req, chatId), chatId });
    }));

    app.patch('/api/chats/:id/members/:userId', requireAuthMiddleware, handle('Could not change this person.', async (req, res) => {
        const id = positiveId(req.params.id), target = positiveId(req.params.userId);
        if (!id || !target || typeof req.body?.admin !== 'boolean') return res.status(400).json({ error: 'Invalid request.' });
        await setChatAdmin(id, req.userId, target, req.body.admin);
        await announce(req, id);
        return res.json({ ok: true });
    }));

    app.delete('/api/chats/:id/members/:userId', requireAuthMiddleware, handle('Could not remove this person.', async (req, res) => {
        const id = positiveId(req.params.id), target = positiveId(req.params.userId);
        if (!id || !target) return res.status(400).json({ error: 'Invalid request.' });
        await removeChatMember(id, req.userId, target);
        const io = req.app?.locals?.io;
        if (io) {
            io.in?.(`user:${target}`).socketsLeave?.(`chat:${id}`);
            io.to(`user:${target}`).emit('chat:updated', { chatId: id });
        }
        return res.json({ chat: await announce(req, id) });
    }));

    app.post('/api/chats/:id/projects', requireAuthMiddleware, handle('Could not connect this project.', async (req, res) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Invalid chat.' });
        await linkChatProject(id, req.userId, req.body?.ref, req.body?.title);
        return res.status(201).json({ chat: await announce(req, id) });
    }));

    app.delete('/api/chats/:id/projects/:ref', requireAuthMiddleware, handle('Could not disconnect this project.', async (req, res) => {
        const id = positiveId(req.params.id);
        if (!id) return res.status(400).json({ error: 'Invalid chat.' });
        await unlinkChatProject(id, req.userId, req.params.ref);
        return res.json({ chat: await announce(req, id) });
    }));

    app.delete('/api/chats/:id/messages/:messageId', requireAuthMiddleware, handle('Could not delete this message.', async (req, res) => {
        const id = positiveId(req.params.id), messageId = positiveId(req.params.messageId);
        if (!id || !messageId) return res.status(400).json({ error: 'Invalid message.' });
        await deleteMessage(id, messageId, req.userId);
        const chat = await getChatWithParticipants(id, req.userId);
        const io = req.app?.locals?.io;
        if (io) for (const person of chat?.participants || []) io.to(`user:${person.id}`).emit('chat:deleted', { chatId: id, messageId });
        return res.json({ ok: true });
    }));

    app.get('/uploads/chat/:filename', requireAuthMiddleware, async (req, res) => {
        const filename = req.params.filename;
        if (!/^\d+_\d+_[a-zA-Z0-9-]+\.[a-zA-Z0-9]+$/.test(filename)) return res.status(404).json({ error: 'File not found.' });
        const url = `/uploads/chat/${filename}`;
        try {
            const owner = Number(filename.split('_')[1]);
            if (owner !== req.userId && !(await canReadChatFile(url, req.userId))) return res.status(404).json({ error: 'File not found.' });
            res.setHeader('Cache-Control', 'private, no-store');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
            return res.download(path.join(uploadDir, filename), filename, (error) => {
                if (error && !res.headersSent) res.status(404).json({ error: 'File not found.' });
            });
        } catch { return res.status(500).json({ error: 'Could not load file.' }); }
    });

    // GET /api/users/chatable — list all users you can chat with (share a workspace)
    app.get('/api/users/chatable', requireAuthMiddleware, async (req, res) => {
        try {
            const users = await getUsersWhoShareWorkspaceWith(req.userId, 100);
            return res.json({ users });
        } catch (err) {
            console.error('Chatable users error:', err);
            return res.status(500).json({ error: 'Failed to load users.' });
        }
    });

    // GET /api/users/discover?q=username — search users (only workspace members + feed people)
    app.get('/api/users/discover', requireAuthMiddleware, async (req, res) => {
        try {
            const q = sanitize(req.query.q, 50);
            if (!q || q.length < 2) {
                return res.json({ users: [] });
            }
            const users = await searchUsersForChat(q, req.userId, 30);
            return res.json({ users });
        } catch (err) {
            console.error('Discover error:', err);
            return res.status(500).json({ error: 'Discover failed.' });
        }
    });

    // GET /api/users/search?q=username — only returns people who share a group (request-accepted)
    app.get('/api/users/search', requireAuthMiddleware, async (req, res) => {
        try {
            const q = sanitize(req.query.q, 50);
            if (!q || q.length < 2) {
                return res.json({ users: [] });
            }
            const users = await searchUsersForChat(q, req.userId, 20);
            return res.json({ users });
        } catch (err) {
            console.error('Search error:', err);
            return res.status(500).json({ error: 'Search failed.' });
        }
    });

    // GET /api/chats - list user's chats (only with people who share a group)
    app.get('/api/chats', requireAuthMiddleware, async (req, res) => {
        try {
            const chats = await getChatsListEnriched(req.userId);
            return res.json({ chats });
        } catch (err) {
            console.error('Chats error:', err);
            return res.status(500).json({ error: 'Failed to load chats.' });
        }
    });

    // POST /api/chats/direct - create or get direct chat (only with people who share a group)
    app.post('/api/chats/direct', requireAuthMiddleware, async (req, res) => {
        try {
            const { userId } = req.body || {};
            const otherId = parseInt(userId, 10);
            if (isNaN(otherId) || otherId === req.userId) {
                return res.status(400).json({ error: 'Invalid user.' });
            }
            const other = await getUserById(otherId);
            if (!other) return res.status(404).json({ error: 'User not found.' });
            if (!(await doUsersShareWorkspace(req.userId, otherId))) {
                return res.status(403).json({ error: 'You can message people you share a group with. Invite them to a group first.' });
            }

            const chatId = await getOrCreateDirectChat(req.userId, otherId);
            const chat = await getChatWithParticipants(chatId, req.userId);
            return res.json({ chat, chatId });
        } catch (err) {
            console.error('Create chat error:', err);
            return res.status(500).json({ error: 'Failed to create chat.' });
        }
    });

    // GET /api/chats/:id - get chat
    app.get('/api/chats/:id', requireAuthMiddleware, async (req, res) => {
        try {
            const id = parseInt(req.params.id, 10);
            if (isNaN(id)) return res.status(400).json({ error: 'Invalid chat.' });
            const chat = await getChatWithParticipants(id, req.userId);
            if (!chat) return res.status(404).json({ error: 'Chat not found.' });
            const unread = await getUnreadCount(id, req.userId);
            return res.json({ chat, unread });
        } catch (err) {
            console.error('Get chat error:', err);
            return res.status(500).json({ error: 'Failed to load chat.' });
        }
    });

    // GET /api/chats/:id/messages - get messages
    app.get('/api/chats/:id/messages', requireAuthMiddleware, async (req, res) => {
        try {
            const id = parseInt(req.params.id, 10);
            if (isNaN(id)) return res.status(400).json({ error: 'Invalid chat.' });
            const beforeId = req.query.before ? parseInt(req.query.before, 10) : null;
            const messages = await getMessages(id, req.userId, beforeId || undefined, 50);
            return res.json({ messages });
        } catch (err) {
            console.error('Messages error:', err);
            return res.status(500).json({ error: 'Failed to load messages.' });
        }
    });

    // POST /api/chat/upload - upload photo or file for chat
    app.post('/api/chat/upload', requireAuthMiddleware, uploadOne, (req, res) => {
        try {
            if (!req.file) return res.status(400).json({ error: 'No file provided.' });
            const url = `/uploads/chat/${req.file.filename}`;
            return res.json({ url, filename: req.file.originalname });
        } catch (err) {
            console.error('Upload error:', err);
            return res.status(500).json({ error: 'Upload failed.' });
        }
    });

    // POST /api/chats/:id/messages - send message
    app.post('/api/chats/:id/messages', requireAuthMiddleware, async (req, res) => {
        try {
            const id = parseInt(req.params.id, 10);
            if (isNaN(id)) return res.status(400).json({ error: 'Invalid chat.' });
            const { content, replyToId, canvasId, canvasName, highlightText, type, fileUrl, fileName, projectId, projectTitle, workspaceId, workspaceName, shareId, voiceSeconds } = req.body || {};
            const text = sanitize(content, 10000);
            const msgType = type === 'image' || type === 'file' ? type : 'text';
            const contentOrUrl = msgType === 'text' ? text : sanitize(fileUrl, 500);
            if (msgType === 'text' && !contentOrUrl) return res.status(400).json({ error: 'Message content required.' });
            if ((msgType === 'image' || msgType === 'file') && !contentOrUrl) return res.status(400).json({ error: 'File URL required for image/file message.' });
            if (msgType !== 'text') {
                const match = /^\/uploads\/chat\/(\d+_(\d+)_[a-zA-Z0-9-]+\.[a-zA-Z0-9]+)$/.exec(contentOrUrl);
                if (!match || Number(match[2]) !== req.userId || !fs.existsSync(path.join(uploadDir, match[1]))) {
                    return res.status(400).json({ error: 'Attach a file you uploaded.' });
                }
            }

            const metadata = {};
            if (canvasId) metadata.canvasId = String(canvasId).slice(0, 100);
            if (canvasName) metadata.canvasName = sanitize(canvasName, 200);
            if (highlightText) metadata.highlightText = sanitize(highlightText, 500);
            if (projectId) metadata.projectId = parseInt(projectId, 10);
            if (projectTitle) metadata.projectTitle = sanitize(projectTitle, 200);
            if (workspaceId) metadata.workspaceId = parseInt(workspaceId, 10);
            if (workspaceName) metadata.workspaceName = sanitize(workspaceName, 200);
            if (req.body?.canvasId) metadata.canvasId = sanitize(req.body.canvasId, 100);
            if (shareId) metadata.shareId = sanitize(shareId, 50);
            if (fileName) metadata.fileName = sanitize(fileName, 200);
            // Written with the writing tools; the client shows its formatting.
            if (msgType === 'text' && req.body?.markdown === true) metadata.markdown = true;
            if (msgType === 'file' && Number.isFinite(voiceSeconds) && voiceSeconds >= 0) metadata.voiceSeconds = Math.min(3600, Math.round(voiceSeconds));

            const msgId = await createMessage(id, req.userId, contentOrUrl || '[file]', msgType, replyToId || null, Object.keys(metadata).length ? metadata : null);
            if (!msgId) return res.status(403).json({ error: 'Not found or access denied.' });

            const msg = await getMessage(msgId);
            const io = req.app.locals?.io;
            if (io) {
                const chat = await getChatWithParticipants(id, req.userId);
                const recipientIds = (chat?.participants || []).filter(p => p.id !== req.userId).map(p => p.id);
                recipientIds.forEach(uid => io.to(`user:${uid}`).emit('chat:message', { chatId: id, message: msg }));
                io.to(`chat:${id}`).emit('chat:message', { chatId: id, message: msg });
            }
            return res.status(201).json({ message: msg, id: msgId });
        } catch (err) {
            console.error('Send error:', err);
            return res.status(500).json({ error: 'Failed to send message.' });
        }
    });

    // POST /api/chats/:id/read - mark as read
    app.post('/api/chats/:id/read', requireAuthMiddleware, async (req, res) => {
        try {
            const id = parseInt(req.params.id, 10);
            if (isNaN(id)) return res.status(400).json({ error: 'Invalid chat.' });
            await markChatRead(id, req.userId);
            const io = req.app.locals?.io;
            if (io) {
                const chat = await getChatWithParticipants(id, req.userId);
                const readAt = chat?.participants.find(person => person.id === req.userId)?.last_read_at;
                for (const person of chat?.participants || []) io.to(`user:${person.id}`).emit('chat:read', { chatId: id, userId: req.userId, readAt });
            }
            return res.json({ ok: true });
        } catch (err) {
            return res.status(500).json({ error: 'Failed to mark read.' });
        }
    });
}
