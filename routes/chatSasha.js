import rateLimit from 'express-rate-limit';
import { requireClerkAuth } from '../middleware/requireClerkAuth.js';
import { createMessage, getChatWithParticipants, getMessage, getMessages, getSashaReply, setMessageSasha } from '../db/models.js';
import { askProvider, CLAIMS_OWN_CHANGE } from '../lib/assistant.js';
import { chatReference, messageDetails, CHAT_HISTORY } from '../lib/chatSasha.js';
import { sashaAccess, sashaLimits, reserveSashaUsage, SASHA_TEXT_MODEL } from '../lib/sashaAccess.js';

const VIEW_ONLY = ['open_screen', 'set_layout'];
/** The changes below an answer still wait for the user, so "I've scheduled it" becomes a suggestion. */
const asSuggestion = text => {
    let said = false;
    return text.split(/(?<=[.!?:])[ \t]+|(?=\n)/).flatMap(part => {
        if (!CLAIMS_OWN_CHANGE.test(part)) return [part];
        if (said) return [];
        said = true;
        return [`${/^\n*/.exec(part)[0]}Here is what I suggest:`];
    }).join(' ').replace(/ \n/g, '\n');
};
/** Chats show every blank line, so lists sit directly under the line that introduces them. */
const tidy = text => text.replace(/\n{2,}(?=[ \t]*(?:[-*•]|\d+[.)])\s)/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const idFrom = value => { const id = Number(value); return Number.isSafeInteger(id) && id > 0 ? id : 0; };

/** Sasha inside chats: answers "@Sasha …" for everyone there, or privately for the person asking. */
export function registerChatSashaRoutes(app, { auth = requireClerkAuth, ask = askProvider, access = sashaAccess, reserve = reserveSashaUsage, key = () => process.env.GEMINI_API_KEY?.trim() } = {}) {
    const answering = new Set();
    const tell = (req, chat, event, data) => { const io = req.app?.locals?.io; if (io) for (const person of chat.participants) io.to(`user:${person.id}`).emit(event, { chatId: chat.id, ...data }); };
    const limiter = rateLimit({ windowMs: 60000, limit: 12, standardHeaders: true, legacyHeaders: false, keyGenerator: req => `chat-sasha:${req.userId}`, message: { error: 'You are asking Sasha quickly. Wait a few seconds and try again.' } });

    app.post('/api/chats/:id/sasha', auth, limiter, async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const chatId = idFrom(req.params.id);
        const { messageId: rawId, ask: privateAsk, context, timezone = 'UTC', projectRef = '', unread = 0 } = req.body || {};
        const messageId = idFrom(rawId);
        const isPrivate = !messageId;
        if (!chatId || typeof context !== 'string' || context.length > 24000 || typeof timezone !== 'string' || timezone.length > 100 || typeof projectRef !== 'string' || projectRef.length > 120
            || (isPrivate && (typeof privateAsk !== 'string' || !privateAsk.trim() || privateAsk.length > 3000))) return res.status(400).json({ error: 'Shorten your request and try again.' });
        const running = `${chatId}:${messageId || `private:${req.userId}`}`;
        if (answering.has(running)) return res.status(409).json({ error: 'Sasha is already answering this.' });
        answering.add(running);
        let chat = null, thinking = false;
        try {
            chat = await getChatWithParticipants(chatId, req.userId);
            if (!chat) return res.status(404).json({ error: 'Chat not found.' });
            const shared = chat.shared || chat.participants.length > 1;
            const question = messageId ? await getMessage(messageId) : null;
            if (messageId && (!question || Number(question.chat_id) !== chatId || Number(question.sender_id) !== req.userId || question.type !== 'text' || messageDetails(question).sasha)) return res.status(400).json({ error: 'Ask Sasha in a message of your own.' });
            // A lost answer is returned again instead of using another credit.
            const earlier = messageId ? await getSashaReply(chatId, messageId) : null;
            if (earlier) return res.json({ message: earlier, views: [] });

            const status = await access(req);
            const apiKey = key();
            if (!status.configured || !apiKey) return res.status(503).json({ error: 'Sasha is not configured on the server yet.' });
            const used = await reserve(req.userId, 'chat', status.pro);
            if (!used && !status.pro) return res.status(403).json({ error: 'You have used your free Sasha chat credits. Upgrade to Pro for daily Sasha chats.', code: 'TRIAL_USED' });
            if (!used) return res.status(429).json({ error: 'Your daily Sasha request allowance is used. It resets at midnight UTC.' });
            if (!isPrivate) { thinking = true; tell(req, chat, 'chat:sasha', { thinking }); }

            const messages = (await getMessages(chatId, req.userId, messageId ? messageId + 1 : null, CHAT_HISTORY)).filter(item => item.id !== messageId);
            const repliedId = question ? idFrom(question.reply_to_id) : 0;
            const replied = repliedId ? await getMessage(repliedId) : null;
            const asker = chat.participants.find(person => Number(person.id) === req.userId)?.username || 'Someone';
            const result = await ask({
                provider: 'gemini', apiKey, model: SASHA_TEXT_MODEL, name: 'Sasha', history: [], context,
                message: (question ? question.content : privateAsk).trim().slice(0, 4000),
                chat: chatReference({ chat, messages, asker, shared, answerIsPrivate: isPrivate, replied: replied && Number(replied.chat_id) === chatId ? replied : null, timezone, unread: Math.min(CHAT_HISTORY, idFrom(unread)) }),
            });
            const views = result.actions.filter(action => VIEW_ONLY.includes(action.type));
            const reply = tidy(views.length < result.actions.length ? asSuggestion(result.reply) : result.reply).slice(0, 10000);
            // Opening a screen is for the person asking, right now; it is not kept in the chat.
            const actions = result.actions.length === views.length ? [] : result.actions;
            const left = { remaining: Math.max(0, sashaLimits(status.pro).chat - used) };
            if (isPrivate) return res.json({ reply, actions, views: actions.length ? [] : views, ...left });

            const id = await createMessage(chatId, req.userId, reply, 'text', messageId, { markdown: true, sasha: { actions, project: projectRef } });
            if (!id) return res.status(404).json({ error: 'Chat not found.' });
            const message = await getMessage(id);
            tell(req, chat, 'chat:message', { message });
            return res.status(201).json({ message, views: actions.length ? [] : views, ...left });
        } catch (error) {
            console.error('Chat Sasha error:', error?.status || error?.name || 'failed');
            if (error.name === 'TimeoutError' || [429, 503, 504].includes(error.status)) return res.status(503).json({ error: 'Sasha is busy or took too long. Try again shortly. Nothing was changed.' });
            return res.status(502).json({ error: 'Sasha could not answer. Try again later. Nothing was changed.' });
        } finally {
            answering.delete(running);
            if (thinking) tell(req, chat, 'chat:sasha', { thinking: false });
        }
    });

    /**
     * Records what happened to a suggestion, so nobody applies it twice.
     * Only the person who asked decides on it; everyone else may save its reminders for themselves.
     */
    app.patch('/api/chats/:id/messages/:messageId/sasha', auth, async (req, res) => {
        try {
            const { state } = req.body || {};
            if (!['applied', 'open', 'undone', 'dismissed', 'reminded'].includes(state)) return res.status(400).json({ error: 'Invalid change.' });
            const chat = await getChatWithParticipants(idFrom(req.params.id), req.userId);
            if (!chat) return res.status(404).json({ error: 'Chat not found.' });
            const message = await setMessageSasha(chat.id, idFrom(req.params.messageId), req.userId, state);
            tell(req, chat, 'chat:message-updated', { message });
            return res.json({ message });
        } catch (error) {
            if (!error.status) console.error('Sasha suggestion error:', error);
            return res.status(error.status || 500).json({ error: error.status ? error.message : 'Could not save this change.' });
        }
    });
}
