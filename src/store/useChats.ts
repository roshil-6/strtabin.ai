import { create } from 'zustand';
import { io, type Socket } from 'socket.io-client';
import { API_BASE_URL } from '../constants';
import { chatTime, mentionsSasha, messageMeta, previewText } from '../lib/chatFormat';
import { mergeChatMessages } from '../lib/mergeChatMessages';
import { chatService, type Chat, type ChatUser, type Message } from '../services/chatService';
import { workspaceService, type Invitation } from '../services/workspaceService';
import { mirrorChatMessages, readMirroredMessages } from '../utils/chatLocalMirror';

type SendOptions = NonNullable<Parameters<typeof chatService.sendMessage>[3]>;
/** A message on its way to the server, shown immediately. */
export type PendingMessage = {
    tempId: string; content: string; type: 'text' | 'image' | 'file'; createdAt: number;
    options: SendOptions; file?: File; previewUrl?: string; failed?: string;
};
type Thread = { items: Message[]; loaded: boolean; hasOlder: boolean; loadingOlder: boolean; error: string };
/** The chat shown beside an open project. */
type Dock = { chatId: number; projectRef: string };

type ChatState = {
    me: number | null;
    /** The signed-in person's own name, photo and bio. */
    myself: ChatUser | null;
    editingProfile: boolean;
    setEditingProfile: (open: boolean) => void;
    /** Shows a changed name, photo or bio wherever that person appears. */
    updatePerson: (person: Omit<ChatUser, 'email'>) => void;
    chats: Chat[];
    contacts: ChatUser[];
    invitations: Invitation[];
    status: 'idle' | 'loading' | 'ready' | 'error';
    error: string;
    threads: Record<number, Thread>;
    pending: Record<number, PendingMessage[]>;
    drafts: Record<number, string>;
    typing: Record<number, { userId: number; at: number }>;
    /** Chats where Sasha is writing an answer. */
    thinking: Record<number, boolean>;
    /** Shows a new or changed message right away. */
    putMessage: (chatId: number, message: Message) => void;
    selectedProject: Record<number, string>;
    activeId: number | null;
    dock: Dock | null;
    dockOpen: boolean;
    /** Size of message text, set with A− and A+. */
    textSize: number;
    setTextSize: (size: number) => void;
    connect: (getToken: () => Promise<string | null>) => () => void;
    reload: () => Promise<void>;
    /** Accept or decline an invitation; returns the chat that was joined. */
    answerInvitation: (id: number, accept: boolean) => Promise<number | null>;
    refreshChat: (chatId: number) => Promise<void>;
    upsertChat: (chat: Chat) => void;
    removeChat: (chatId: number) => void;
    openThread: (chatId: number) => Promise<void>;
    loadOlder: (chatId: number) => Promise<void>;
    setActive: (chatId: number | null) => void;
    markRead: (chatId: number) => void;
    send: (chatId: number, message: Pick<PendingMessage, 'content' | 'type'> & { options?: SendOptions; file?: File }) => void;
    retry: (chatId: number, tempId: string) => void;
    discard: (chatId: number, tempId: string) => void;
    deleteMessage: (chatId: number, messageId: number) => Promise<void>;
    setDraft: (chatId: number, text: string) => void;
    sendTyping: (chatId: number) => void;
    selectProject: (chatId: number, ref: string) => void;
    setDock: (dock: Dock | null) => void;
    setDockOpen: (open: boolean) => void;
    token: () => Promise<string | null>;
};

const DOCK_KEY = 'stratabin-chat-dock';
const TEXT_KEY = 'stratabin-chat-text-size';
const clampSize = (size: number) => Math.max(13, Math.min(22, size));
function storedTextSize() { try { return clampSize(Number(localStorage.getItem(TEXT_KEY)) || 15); } catch { return 15; } }
const emptyThread: Thread = { items: [], loaded: false, hasOlder: false, loadingOlder: false, error: '' };
const messageOf = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;
const byRecent = (chats: Chat[]) => [...chats].sort((a, b) => chatActivity(b) - chatActivity(a));
export const chatActivity = (chat: Chat) => chatTime(chat.last_message_at) || chatTime(chat.updated_at);

function storedDock(): Dock | null {
    try {
        const dock = JSON.parse(sessionStorage.getItem(DOCK_KEY) || 'null');
        return Number.isSafeInteger(dock?.chatId) && typeof dock?.projectRef === 'string' ? dock : null;
    } catch { return null; }
}

let getToken: () => Promise<string | null> = async () => null;
let socket: Socket | null = null;
let lastTyping = 0;
/** Newest message already counted per chat; the server can deliver the same event twice. */
const counted = new Map<number, number>();

export const useChats = create<ChatState>((set, get) => {
    const patchThread = (chatId: number, patch: Partial<Thread>) =>
        set(state => ({ threads: { ...state.threads, [chatId]: { ...(state.threads[chatId] || emptyThread), ...patch } } }));
    const addMessages = (chatId: number, items: Message[]) => {
        const merged = mergeChatMessages(items, get().threads[chatId]?.items || []);
        patchThread(chatId, { items: merged });
        mirrorChatMessages(chatId, merged);
    };
    const setPending = (chatId: number, change: (items: PendingMessage[]) => PendingMessage[]) =>
        set(state => ({ pending: { ...state.pending, [chatId]: change(state.pending[chatId] || []) } }));
    const showLatest = (chatId: number, message: Message | undefined) => set(state => ({
        chats: byRecent(state.chats.map(chat => chat.id !== chatId ? chat : {
            ...chat, last_message: message?.content ?? null, last_message_at: message?.created_at ?? null, last_message_type: message?.type ?? null,
            last_message_metadata: (typeof message?.metadata === 'string' ? message.metadata : message?.metadata ? JSON.stringify(message.metadata) : null),
            last_message_sender_id: message?.sender_id ?? null,
        })),
    }));
    const receive = (chatId: number, message: Message) => {
        if (!message?.id) return;
        const { chats, me, activeId } = get();
        if (!chats.some(chat => chat.id === chatId)) { void get().refreshChat(chatId); return; }
        // Our own message can arrive over the socket before the send request answers.
        if (message.sender_id === me && get().pending[chatId]?.some(item => !item.failed && (item.content === message.content || item.options.fileUrl === message.content))) return;
        if (get().threads[chatId]) addMessages(chatId, [message]);
        if (message.id <= (counted.get(chatId) || 0)) return;
        counted.set(chatId, message.id);
        showLatest(chatId, message);
        if (message.sender_id === me) return;
        set(state => {
            const typing = { ...state.typing };
            delete typing[chatId];
            return { typing };
        });
        if (activeId === chatId && document.visibilityState === 'visible') get().markRead(chatId);
        else set(state => ({ chats: state.chats.map(chat => chat.id === chatId ? { ...chat, unread: (chat.unread || 0) + 1 } : chat) }));
    };
    const deliver = async (chatId: number, tempId: string) => {
        const item = get().pending[chatId]?.find(entry => entry.tempId === tempId);
        if (!item) return;
        setPending(chatId, items => items.map(entry => entry.tempId === tempId ? { ...entry, failed: undefined } : entry));
        try {
            const token = await getToken();
            if (!token) throw new Error('Sign in again to send messages.');
            let { options } = item;
            if (item.file && !options.fileUrl) {
                const { url, filename } = await chatService.uploadFile(item.file, token);
                options = { ...options, type: item.type, fileUrl: url, fileName: options.fileName || filename };
                // Keep the upload, so a retry does not send the file twice.
                setPending(chatId, items => items.map(entry => entry.tempId === tempId ? { ...entry, options } : entry));
            }
            const { message } = await chatService.sendMessage(chatId, item.content, token, options) as { message: Message };
            setPending(chatId, items => items.filter(entry => entry.tempId !== tempId));
            if (item.previewUrl) setTimeout(() => URL.revokeObjectURL(item.previewUrl!), 30_000);
            addMessages(chatId, [message]);
            if (message.id > (counted.get(chatId) || 0)) { counted.set(chatId, message.id); showLatest(chatId, message); }
            const replied = item.options.replyToId && get().threads[chatId]?.items.find(entry => entry.id === item.options.replyToId);
            if (item.type === 'text' && (mentionsSasha(item.content) || (replied && messageMeta(replied.metadata).sasha))) void import('./useChatSasha').then(({ useChatSasha }) => useChatSasha.getState().ask(chatId, { messageId: message.id }));
        } catch (error) {
            setPending(chatId, items => items.map(entry => entry.tempId === tempId ? { ...entry, failed: messageOf(error, 'Not sent.') } : entry));
        }
    };

    return {
        me: null, myself: null, editingProfile: false, chats: [], contacts: [], invitations: [], status: 'idle', error: '', threads: {}, pending: {}, drafts: {}, typing: {},
        thinking: {}, selectedProject: {}, activeId: null, dock: storedDock(), dockOpen: true, textSize: storedTextSize(),
        setTextSize: size => {
            const textSize = clampSize(size);
            try { localStorage.setItem(TEXT_KEY, String(textSize)); } catch { /* Only this visit remembers it. */ }
            set({ textSize });
        },
        token: () => getToken(),
        putMessage: (chatId, message) => { addMessages(chatId, [message]); if (message.id > (counted.get(chatId) || 0)) { counted.set(chatId, message.id); showLatest(chatId, message); } },
        setEditingProfile: editingProfile => set({ editingProfile }),
        updatePerson: person => set(state => {
            const patch = (item: ChatUser) => item.id === person.id ? { ...item, ...person } : item;
            return {
                myself: state.myself && patch(state.myself), contacts: state.contacts.map(patch),
                chats: state.chats.map(chat => ({ ...chat, otherUser: chat.otherUser && patch(chat.otherUser), participants: chat.participants?.map(patch) })),
            };
        }),

        connect: source => {
            getToken = source;
            let closed = false;
            void get().reload();
            void getToken().then(token => {
                if (closed || !token) return;
                let connectedBefore = false;
                // A function, so every reconnect signs in with a fresh token.
                const current = io(API_BASE_URL, { path: '/socket.io', auth: send => { void getToken().then(fresh => send({ token: fresh })).catch(() => send({ token: null })); } });
                socket = current;
                current.on('connect', () => {
                    const { activeId } = get();
                    if (activeId) current.emit('chat:join', { chatId: activeId });
                    // Catch up on anything missed while offline.
                    if (connectedBefore) { void get().reload(); if (activeId) void get().openThread(activeId); }
                    connectedBefore = true;
                });
                current.on('chat:message', ({ chatId, message }: { chatId: number; message: Message }) => receive(chatId, message));
                current.on('chat:created', ({ chat }: { chat: Chat }) => { if (chat?.id) void get().refreshChat(chat.id); });
                current.on('chat:sasha', ({ chatId, thinking }: { chatId: number; thinking: boolean }) => set(state => ({ thinking: { ...state.thinking, [chatId]: thinking } })));
                current.on('chat:message-updated', ({ chatId, message }: { chatId: number; message: Message }) => { if (get().threads[chatId]) addMessages(chatId, [message]); });
                // A lost connection could also lose "Sasha is done".
                current.on('disconnect', () => set({ thinking: {} }));
                current.on('profile:updated', (person: Omit<ChatUser, 'email'>) => get().updatePerson(person));
                current.on('chat:invited', () => { void get().reload(); });
                current.on('chat:updated', ({ chatId }: { chatId: number }) => { void get().refreshChat(chatId); });
                current.on('chat:deleted', ({ chatId, messageId }: { chatId: number; messageId: number }) => {
                    const items = get().threads[chatId]?.items;
                    if (items) patchThread(chatId, { items: items.filter(item => item.id !== messageId) });
                    void get().reload();
                });
                current.on('chat:read', ({ chatId, userId, readAt }: { chatId: number; userId: number; readAt: string | null }) => set(state => ({
                    chats: state.chats.map(chat => chat.id !== chatId ? chat : {
                        ...chat, unread: userId === state.me ? 0 : chat.unread,
                        participants: chat.participants?.map(person => person.id === userId ? { ...person, last_read_at: readAt } : person),
                    }),
                })));
                current.on('chat:typing', ({ chatId, userId }: { chatId: number; userId: number }) => {
                    if (userId === get().me) return;
                    const at = Date.now();
                    set(state => ({ typing: { ...state.typing, [chatId]: { userId, at } } }));
                    setTimeout(() => set(state => {
                        if (state.typing[chatId]?.at !== at) return state;
                        const typing = { ...state.typing };
                        delete typing[chatId];
                        return { typing };
                    }), 3500);
                });
            }).catch(() => {});
            return () => { closed = true; socket?.disconnect(); socket = null; };
        },

        reload: async () => {
            if (get().status !== 'ready') set({ status: 'loading', error: '' });
            try {
                const token = await getToken();
                if (!token) throw new Error('Sign in to see your chats.');
                const [list, me, people, invited] = await Promise.all([
                    chatService.getChats(token) as Promise<{ chats: Chat[] }>,
                    get().me ? null : workspaceService.getMe(token),
                    chatService.getChatableUsers(token).catch(() => ({ users: get().contacts })) as Promise<{ users: ChatUser[] }>,
                    workspaceService.getInvitations(token).catch(() => ({ invitations: get().invitations })),
                ]);
                const known = new Map(get().chats.map(chat => [chat.id, chat]));
                set(state => ({
                    me: state.me ?? me?.user?.id ?? null,
                    myself: me?.user ? { id: me.user.id, username: me.profile?.display_name || me.user.username, email: me.user.email, avatar_url: me.profile?.avatar_url, bio: me.profile?.bio } : state.myself, contacts: people.users || [], invitations: invited.invitations || [], status: 'ready', error: '',
                    // The list omits read times, which only the single-chat request returns.
                    chats: byRecent((list.chats || []).map(chat => ({
                        ...chat, unread: chat.id === state.activeId && document.visibilityState === 'visible' ? 0 : chat.unread,
                        participants: chat.participants?.map(person => ({ ...person, last_read_at: known.get(chat.id)?.participants?.find(item => item.id === person.id)?.last_read_at })),
                    }))),
                }));
            } catch (error) {
                if (get().status === 'ready') return;
                set({ status: 'error', error: messageOf(error, 'Could not load your chats.') });
            }
        },

        answerInvitation: async (id, accept) => {
            const token = await getToken();
            const joined = accept ? (await workspaceService.acceptInvitation(id, token)).chatId : null;
            if (!accept) await workspaceService.rejectInvitation(id, token);
            set(state => ({ invitations: state.invitations.filter(item => item.id !== id) }));
            if (accept) await get().reload();
            return joined;
        },

        refreshChat: async chatId => {
            try {
                const { chat, unread } = await chatService.getChat(chatId, await getToken()) as { chat: Chat; unread: number };
                const known = get().chats.find(item => item.id === chatId);
                if (!known) { await get().reload(); return; }
                get().upsertChat({ ...chat, unread: get().activeId === chatId ? 0 : unread });
            } catch (error) {
                if (/not found/i.test(messageOf(error, ''))) get().removeChat(chatId);
            }
        },

        upsertChat: chat => set(state => {
            const known = state.chats.find(item => item.id === chat.id);
            // Single-chat answers carry no last message; keep the one already shown.
            const next = known ? { ...known, ...chat, unread: chat.unread ?? known.unread } : chat;
            return { chats: byRecent([next, ...state.chats.filter(item => item.id !== chat.id)]) };
        }),

        removeChat: chatId => set(state => {
            const threads = { ...state.threads };
            delete threads[chatId];
            return { chats: state.chats.filter(chat => chat.id !== chatId), threads, dock: state.dock?.chatId === chatId ? null : state.dock };
        }),

        openThread: async chatId => {
            if (!get().threads[chatId]) patchThread(chatId, { items: readMirroredMessages(chatId) || [] });
            try {
                const { messages } = await chatService.getMessages(chatId, await getToken()) as { messages: Message[] };
                const existing = get().threads[chatId]?.items || [];
                const oldest = messages[0]?.id ?? Infinity, newest = messages[messages.length - 1]?.id ?? 0;
                // Cached messages inside the fetched window that the server no longer has were deleted.
                const kept = messages.length ? existing.filter(item => item.id > newest || (item.id < oldest && messages.length === 50)) : [];
                const contiguous = get().threads[chatId]?.loaded || !existing.some(item => item.id < oldest) ? kept : kept.filter(item => item.id > newest);
                const items = mergeChatMessages(messages, contiguous);
                patchThread(chatId, { items, loaded: true, error: '', hasOlder: get().threads[chatId]?.loaded ? get().threads[chatId].hasOlder : messages.length === 50 });
                mirrorChatMessages(chatId, items);
                if (newest) counted.set(chatId, Math.max(newest, counted.get(chatId) || 0));
            } catch (error) {
                patchThread(chatId, { loaded: true, error: messageOf(error, 'Could not load messages.') });
            }
            void get().refreshChat(chatId);
        },

        loadOlder: async chatId => {
            const thread = get().threads[chatId];
            if (!thread?.hasOlder || thread.loadingOlder || !thread.items.length) return;
            patchThread(chatId, { loadingOlder: true });
            try {
                const { messages } = await chatService.getMessages(chatId, await getToken(), thread.items[0].id) as { messages: Message[] };
                patchThread(chatId, { items: mergeChatMessages(messages, get().threads[chatId].items), hasOlder: messages.length === 50 });
            } catch { /* Scrolling up again retries. */ }
            finally { patchThread(chatId, { loadingOlder: false }); }
        },

        setActive: chatId => {
            const previous = get().activeId;
            if (previous === chatId) return;
            if (previous) socket?.emit('chat:leave', { chatId: previous });
            if (chatId) socket?.emit('chat:join', { chatId });
            set({ activeId: chatId });
        },

        markRead: chatId => {
            set(state => ({ chats: state.chats.map(chat => chat.id === chatId && chat.unread ? { ...chat, unread: 0 } : chat) }));
            void getToken().then(token => chatService.markRead(chatId, token)).catch(() => {});
        },

        send: (chatId, { content, type, options = {}, file }) => {
            const tempId = crypto.randomUUID();
            const previewUrl = file ? URL.createObjectURL(file) : undefined;
            setPending(chatId, items => [...items, { tempId, content, type, options, file, previewUrl, createdAt: Date.now() }]);
            void deliver(chatId, tempId);
        },
        retry: (chatId, tempId) => { void deliver(chatId, tempId); },
        discard: (chatId, tempId) => setPending(chatId, items => items.filter(item => item.tempId !== tempId)),

        deleteMessage: async (chatId, messageId) => {
            await chatService.deleteMessage(chatId, messageId, await getToken());
            const items = (get().threads[chatId]?.items || []).filter(item => item.id !== messageId);
            patchThread(chatId, { items });
            mirrorChatMessages(chatId, items);
            showLatest(chatId, items[items.length - 1]);
        },

        setDraft: (chatId, text) => set(state => ({ drafts: { ...state.drafts, [chatId]: text } })),
        sendTyping: chatId => {
            if (Date.now() - lastTyping < 2000) return;
            lastTyping = Date.now();
            socket?.emit('chat:typing', { chatId });
        },
        selectProject: (chatId, ref) => set(state => ({ selectedProject: { ...state.selectedProject, [chatId]: ref } })),
        setDock: dock => {
            try { sessionStorage.setItem(DOCK_KEY, JSON.stringify(dock)); } catch { /* The dock just will not survive a reload. */ }
            set({ dock, dockOpen: true });
        },
        setDockOpen: dockOpen => set({ dockOpen }),
    };
});

export const personName = (person?: Pick<ChatUser, 'username' | 'email'> | null) => person?.username || person?.email || 'Someone';
export const quoteOf = (message: Message, me: number | null) => ({ sender: messageMeta(message.metadata).sasha ? 'Sasha' : message.sender_id === me ? 'You' : message.sender_username || 'Someone', text: previewText(message.type, message.content, message.metadata) });
export const isPrivateChat = (chat: Chat) => chat.type === 'group' && !chat.shared && (chat.participants?.length || 0) <= 1;
export const chatTitle = (chat: Chat) => chat.type === 'direct' ? personName(chat.otherUser) : chat.name || 'Chat';
/** The chat to show for a project: the one it was opened from, then a private chat, then any group. */
export function chatForProject(chats: Chat[], dock: Dock | null, ref: string): Chat | undefined {
    const linked = chats.filter(chat => chat.projects?.some(project => project.ref === ref));
    return linked.find(chat => dock?.chatId === chat.id && dock.projectRef === ref) || linked.find(isPrivateChat) || linked[0];
}
