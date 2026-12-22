import useStore from '../../store/useStore';
import { useChats } from '../../store/useChats';
import { chatService } from '../../services/chatService';
import { hydrateNewProject, isRemoteProject } from '../../hooks/useProjectLoader';

export const projectTitle = (ref: string, fallback = 'Untitled project') => {
    const canvas = useStore.getState().canvases[ref];
    return canvas?.name || canvas?.title || fallback;
};

/** Server projects must be loaded before editing, or the edit would overwrite the saved copy. */
async function ready(ref: string, userId: string | null | undefined) {
    if (isRemoteProject(ref)) await hydrateNewProject(ref, userId, await useChats.getState().token());
    if (!useStore.getState().canvases[ref]) throw new Error('This project is no longer available on your account.');
}

export async function addTask(ref: string, text: string, userId: string | null | undefined) {
    await ready(ref, userId);
    useStore.getState().addCanvasTodo(ref, text.trim());
}

export async function addWriting(ref: string, text: string, userId: string | null | undefined) {
    await ready(ref, userId);
    const store = useStore.getState();
    const current = store.canvases[ref].writingContent || '';
    store.updateCanvasWriting(ref, current.trim() ? `${current.replace(/\s+$/, '')}\n\n${text.trim()}` : text.trim());
}

/** Send a read-only copy of a personal project that everyone in the chat can open. */
export async function shareProjectCopy(chatId: number, ref: string) {
    const canvas = useStore.getState().canvases[ref];
    if (!canvas) throw new Error('This project is no longer available on your account.');
    const title = projectTitle(ref);
    const { shareId } = await chatService.shareCanvas({
        name: title, nodes: canvas.nodes || [], edges: canvas.edges || [], writingContent: canvas.writingContent, writingPages: canvas.writingPages,
    }, await useChats.getState().token());
    useChats.getState().send(chatId, { type: 'text', content: `Shared a copy of ${title}`, options: { shareId, canvasName: title } });
}
