/** What Sasha reads and stores when someone asks for help inside a chat. */
const CONVERSATION_LIMIT = 14000;
export const CHAT_HISTORY = 80;

/** SQLite returns "2026-01-02 03:04:05" in UTC without a zone; Postgres returns a Date. */
const timeOf = value => value instanceof Date ? value : new Date(/^\d{4}-\d\d-\d\d \d\d:/.test(String(value)) ? `${String(value).replace(' ', 'T')}Z` : value);
const oneLine = (value, limit) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);

export function messageDetails(message) {
    if (message?.metadata && typeof message.metadata === 'object') return message.metadata;
    try { return JSON.parse(message?.metadata || '{}') || {}; } catch { return {}; }
}

/** One message as text. Photos, files and voice messages are named, never guessed at. */
function textOf(message, details) {
    if (message.type === 'image') return '[photo]';
    if (message.type === 'file') return details.voiceSeconds !== undefined ? `[voice message, ${details.voiceSeconds} seconds]` : `[file: ${oneLine(details.fileName, 100) || 'document'}]`;
    return String(message.content || '').replace(/<<<HEADING_[AB]:(.*?)>>>/g, '$1:').replace(/<<<[A-Z_]+(?::[^>]*)?>>>/g, ' ').trim().slice(0, 3000);
}

/** The conversation, oldest first. When it is too long the oldest messages are left out. */
export function conversationFor(messages, { timezone = 'UTC', unread = 0 } = {}) {
    let format;
    const options = { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' };
    try { format = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: timezone }); } catch { format = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }); }
    const lines = [];
    let used = 0;
    for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index], details = messageDetails(message);
        const line = `[${format.format(timeOf(message.created_at))}] ${details.sasha ? 'Sasha' : oneLine(message.sender_username, 60) || 'Someone'}${messages.length - index <= unread ? ' (new)' : ''}: ${textOf(message, details)}`;
        if (used + line.length > CONVERSATION_LIMIT) break;
        used += line.length + 1;
        lines.unshift(line);
    }
    return { text: lines.join('\n'), left: messages.length - lines.length };
}

/** The part of the request that describes the chat. Everything in it was written by people, not by us. */
export function chatReference({ chat, messages, asker, shared, answerIsPrivate, replied, timezone, unread }) {
    const { text, left } = conversationFor(messages, { timezone, unread });
    return {
        name: chat.type === 'direct' ? `Direct chat between ${chat.participants.map(person => oneLine(person.username || 'Someone', 60)).join(' and ')}` : oneLine(chat.name, 100),
        people: chat.participants.map(person => oneLine(person.username || 'Someone', 60)),
        personAsking: oneLine(asker, 60),
        connectedProjects: (chat.projects || []).map(project => oneLine(project.title, 100)),
        answerSeenBy: !shared || answerIsPrivate ? 'only the person asking' : 'everyone in this chat',
        ...(replied ? { requestRepliesTo: `${messageDetails(replied).sasha ? 'Sasha' : oneLine(replied.sender_username, 60)}: ${textOf(replied, messageDetails(replied))}` } : {}),
        messages: text || '(no messages yet)',
        ...(left || messages.length >= CHAT_HISTORY ? { note: 'Only the most recent messages are included; older ones exist. Say so when it matters.' } : {}),
    };
}
