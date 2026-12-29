import type { AssistantAction } from './assistantActions';

export type SashaPlan = { id: string; reply: string; actions: AssistantAction[]; projectId: string };
export type SashaResult = { status: 'applied' | 'failed' | 'cancelled'; executed: boolean; summary?: string; reason?: string; created?: { id: string; name: string } };

/** What chats borrow from the one Sasha session, so both plan, apply and undo changes in the same way. */
export type SashaBridge = {
    /** What Sasha may read. In a chat with other people that is only the connected project, never private work. */
    context: (projectId: string, shared: boolean) => Promise<string>;
    apply: (plan: SashaPlan) => Promise<SashaResult>;
    undo: (planId: string) => Promise<SashaResult>;
    canUndo: (planId: string) => boolean;
    /** The user lets Sasha apply this kind of change without asking. */
    mayApply: (actions: AssistantAction[], projectId: string) => boolean;
    view: (actions: AssistantAction[], projectId: string) => void;
    openReminders: () => void;
    remaining: () => { left: number; limit: number } | null;
    setRemaining: (left: number) => void;
};

export const sashaBridge: { current: SashaBridge | null } = { current: null };

/** Sasha loads after the page does; a question asked early waits for a moment. */
export async function readySasha(): Promise<SashaBridge> {
    for (let wait = 0; wait < 50; wait++) {
        if (sashaBridge.current) return sashaBridge.current;
        await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw new Error('Sasha is still loading. Try again in a moment.');
}
