import { create } from 'zustand';
import type { AssistantAction } from '../lib/assistantActions';
import { messageMeta } from '../lib/chatFormat';
import { readySasha, sashaBridge, type SashaPlan } from '../lib/sashaBridge';
import { chatService, type Chat, type Message } from '../services/chatService';
import { isPrivateChat, useChats } from './useChats';

/** An answer only the person asking can see. It is not saved in the chat. */
export type PrivateAnswer = { id: string; ask: string; reply: string; actions: AssistantAction[]; projectRef: string; state: 'open' | 'applied' | 'undone' | 'dismissed' };
type Question = { messageId: number } | { ask: string; unread?: number };
type State = {
    asking: Record<number, boolean>;
    problems: Record<number, { text: string; upgrade: boolean; question: Question } | null>;
    answers: Record<number, PrivateAnswer | null>;
    /** The suggestion being applied or undone. */
    working: string;
    ask: (chatId: number, question: Question) => Promise<void>;
    clear: (chatId: number) => void;
    applyMessage: (chatId: number, message: Message) => Promise<void>;
    undoMessage: (chatId: number, message: Message) => Promise<void>;
    dismissMessage: (chatId: number, message: Message) => Promise<void>;
    saveReminders: (chatId: number, message: Message) => Promise<void>;
    applyAnswer: (chatId: number) => Promise<void>;
    undoAnswer: (chatId: number) => Promise<void>;
};

const chatOf = (chatId: number) => useChats.getState().chats.find(chat => chat.id === chatId);
/** The connected project the chat is showing. */
export function projectOf(chat: Chat | undefined): string {
    const chosen = chat && useChats.getState().selectedProject[chat.id];
    return (chat?.projects?.find(project => project.ref === chosen) || chat?.projects?.[0])?.ref || '';
}
/** Includes the person, because everyone in the chat can save the same reminders for themselves. */
export const messagePlanId = (messageId: number) => `chat_${messageId}_${useChats.getState().me}`;
const failure = (cause: unknown) => cause instanceof Error ? cause.message : 'Sasha could not do this. Try again.';

export const useChatSasha = create<State>((set, get) => {
    const mark = async (chatId: number, message: Message, state: 'applied' | 'open' | 'undone' | 'dismissed' | 'reminded') => {
        const saved = await chatService.markSasha(chatId, message.id, state, await useChats.getState().token());
        useChats.getState().putMessage(chatId, saved.message);
    };
    /** Applies a plan and connects a project it created to the chat. */
    const run = async (chatId: number, plan: SashaPlan) => {
        const chat = chatOf(chatId), token = await useChats.getState().token();
        let { actions } = plan;
        if (chat?.shared && actions[0]?.type === 'create_project') {
            const { workspaceId } = await chatService.getSpace(chatId, token);
            actions = [{ ...actions[0], taskId: String(workspaceId) }, ...actions.slice(1)];
        }
        const result = await (await readySasha()).apply({ ...plan, actions });
        if (result.created && chat && chat.type === 'group') {
            const { chat: updated } = await chatService.linkProject(chatId, result.created.id, result.created.name, token);
            useChats.getState().upsertChat(updated);
            useChats.getState().selectProject(chatId, result.created.id);
        }
        return result;
    };
    const during = async (id: string, work: () => Promise<void>) => {
        if (get().working) return;
        set({ working: id });
        try { await work(); } finally { set({ working: '' }); }
    };

    return {
        asking: {}, problems: {}, answers: {}, working: '',

        ask: async (chatId, question) => {
            if (get().asking[chatId]) return;
            const isPrivate = 'ask' in question;
            set(state => ({ asking: { ...state.asking, [chatId]: true }, problems: { ...state.problems, [chatId]: null }, ...(isPrivate ? { answers: { ...state.answers, [chatId]: null } } : {}) }));
            try {
                const bridge = await readySasha();
                const chat = chatOf(chatId);
                if (!chat) throw new Error('This chat is no longer available.');
                const projectRef = projectOf(chat), shared = !isPrivateChat(chat);
                const context = await bridge.context(projectRef, shared);
                const answer = await chatService.askSasha(chatId, { ...question, context, projectRef, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }, await useChats.getState().token());
                if (typeof answer.remaining === 'number') bridge.setRemaining(answer.remaining);
                const mayApply = (actions: AssistantAction[]) => actions.length > 0 && (actions.every(action => action.type === 'add_reminder') || !shared) && bridge.mayApply(actions, projectRef);
                if (answer.message) {
                    useChats.getState().putMessage(chatId, answer.message);
                    const plan = messageMeta(answer.message.metadata).sasha;
                    if (plan && !plan.state && mayApply(plan.actions)) await get().applyMessage(chatId, answer.message);
                } else {
                    const actions = answer.actions || [];
                    set(state => ({ answers: { ...state.answers, [chatId]: { id: `chat_${crypto.randomUUID()}`, ask: 'ask' in question ? question.ask : '', reply: answer.reply || '', actions, projectRef, state: 'open' } } }));
                    if (mayApply(actions)) await get().applyAnswer(chatId);
                }
                if (answer.views?.length) bridge.view(answer.views, projectRef);
            } catch (cause) {
                const upgrade = (cause as { code?: string })?.code === 'TRIAL_USED';
                set(state => ({ problems: { ...state.problems, [chatId]: { text: failure(cause), upgrade, question } } }));
            } finally { set(state => ({ asking: { ...state.asking, [chatId]: false } })); }
        },
        clear: chatId => set(state => ({ problems: { ...state.problems, [chatId]: null }, answers: { ...state.answers, [chatId]: null } })),

        applyMessage: (chatId, message) => during(messagePlanId(message.id), async () => {
            const plan = messageMeta(message.metadata).sasha;
            if (!plan) return;
            // Claimed first, so two open tabs can never apply the same suggestion twice.
            await mark(chatId, message, 'applied');
            let changed = false;
            try {
                const result = await run(chatId, { id: messagePlanId(message.id), reply: message.content, actions: plan.actions, projectId: plan.project || '' });
                changed = result.executed;
                if (result.status !== 'applied') throw new Error(result.reason || 'Could not apply this.');
            } catch (cause) {
                if (!changed) await mark(chatId, message, 'open').catch(() => {});
                throw cause;
            }
        }),
        undoMessage: (chatId, message) => during(messagePlanId(message.id), async () => {
            const result = await (await readySasha()).undo(messagePlanId(message.id));
            if (result.status !== 'applied') throw new Error(result.reason || 'Could not undo this.');
            await mark(chatId, message, 'undone');
        }),
        dismissMessage: (chatId, message) => during(messagePlanId(message.id), () => mark(chatId, message, 'dismissed')),
        saveReminders: (chatId, message) => during(messagePlanId(message.id), async () => {
            const actions = (messageMeta(message.metadata).sasha?.actions || []).filter(action => action.type === 'add_reminder');
            const result = await (await readySasha()).apply({ id: messagePlanId(message.id), reply: message.content, actions, projectId: '' });
            if (result.status !== 'applied') throw new Error(result.reason || 'Could not save the reminder.');
            await mark(chatId, message, 'reminded');
        }),

        applyAnswer: async chatId => {
            const answer = get().answers[chatId];
            if (!answer || answer.state !== 'open') return;
            const setState = (state: PrivateAnswer['state']) => set(all => all.answers[chatId]?.id === answer.id ? { answers: { ...all.answers, [chatId]: { ...answer, state } } } : all);
            await during(answer.id, async () => {
                const result = await run(chatId, { id: answer.id, reply: answer.reply, actions: answer.actions, projectId: answer.projectRef });
                if (result.executed) setState('applied');
                if (result.status !== 'applied') throw new Error(result.reason || 'Could not apply this.');
            });
        },
        undoAnswer: async chatId => {
            const answer = get().answers[chatId];
            if (!answer) return;
            await during(answer.id, async () => {
                const result = await (await readySasha()).undo(answer.id);
                if (result.status !== 'applied') throw new Error(result.reason || 'Could not undo this.');
                set(all => ({ answers: { ...all.answers, [chatId]: { ...answer, state: 'undone' } } }));
            });
        },
    };
});

export const canUndoPlan = (planId: string) => !!sashaBridge.current?.canUndo(planId);
