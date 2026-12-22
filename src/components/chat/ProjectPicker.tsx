import { useEffect, useMemo, useState } from 'react';
import { FolderPlus, Loader2, Search } from 'lucide-react';
import Dialog from '../Dialog';
import useStore from '../../store/useStore';
import { isTeamProject, listedProjects } from '../../lib/projectVisibility';
import { isPrivateChat, useChats } from '../../store/useChats';
import { chatService, type Chat } from '../../services/chatService';
import { workspaceService } from '../../services/workspaceService';
import ChatAvatar from './ChatAvatar';
import { shareProjectCopy } from './projectActions';

/** Connect a project to a chat, share a copy, or start a new one. */
export default function ProjectPicker({ chat, close, initialName = '' }: { chat: Chat; close: () => void; initialName?: string }) {
    const canvases = useStore(state => state.canvases);
    const alone = isPrivateChat(chat);
    const [query, setQuery] = useState('');
    const [name, setName] = useState(initialName);
    const [busy, setBusy] = useState('');
    const [error, setError] = useState('');

    // Projects that belong to this chat can be connected again after being disconnected.
    const [shared, setShared] = useState<{ id: number; title: string }[]>([]);
    useEffect(() => {
        if (!chat.shared) return;
        let active = true;
        void (async () => {
            const token = await useChats.getState().token();
            const { workspaceId } = await chatService.getSpace(chat.id, token);
            const { projects } = await workspaceService.getWorkspace(workspaceId, token);
            if (active) setShared(projects);
        })().catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Could not load the shared projects.'); });
        return () => { active = false; };
    }, [chat.id, chat.shared]);

    const linked = new Set((chat.projects || []).map(project => project.ref));
    const options = useMemo(() => {
        const search = query.trim().toLowerCase();
        const personal = listedProjects(canvases).filter(project => !isTeamProject(project) && !project.id.startsWith('shared_') && !project.id.startsWith('proj_'))
            .map(project => ({ ref: project.id, title: project.name || project.title || 'Untitled project', detail: 'Personal project', share: !alone }));
        const group = shared.map(project => ({ ref: `proj_${project.id}`, title: project.title, detail: 'Shared project', share: false }));
        return [...group, ...personal].filter(item => item.title.toLowerCase().includes(search));
    }, [canvases, query, alone, shared]);

    const run = async (key: string, work: (token: string | null) => Promise<void>) => {
        if (busy) return;
        setBusy(key); setError('');
        try { await work(await useChats.getState().token()); close(); }
        catch (cause) { setError(cause instanceof Error ? cause.message : 'That did not work. Try again.'); }
        finally { setBusy(''); }
    };
    const connect = async (ref: string, title: string, token: string | null) => {
        const { chat: updated } = await chatService.linkProject(chat.id, ref, title, token);
        useChats.getState().upsertChat(updated);
        useChats.getState().selectProject(chat.id, ref);
    };
    const createNew = () => run('new', async token => {
        const title = name.trim();
        if (!alone) {
            const { workspaceId } = await chatService.getSpace(chat.id, token);
            const { id } = await workspaceService.createProject(workspaceId, { title }, token) as { id: number };
            await connect(`proj_${id}`, title, token);
        } else await connect(useStore.getState().createCanvas(title, null), title, token);
    });

    return <Dialog title="Add a project" close={close} busy={!!busy}><div className="chat-picker">
        <form className="chat-form" onSubmit={event => { event.preventDefault(); void createNew(); }}>
            <label>New project<input value={name} maxLength={200} placeholder="Name your project" onChange={event => setName(event.target.value)} /></label>
            {!alone && <p className="chat-hint">Everyone in this chat can open and edit it.</p>}
            <button className="chat-primary" disabled={!!busy || !name.trim()}>{busy === 'new' ? <Loader2 size={16} className="animate-spin" /> : <FolderPlus size={16} />}Create project</button>
        </form>
        <h3 className="chat-section-label">Your projects</h3>
        <label className="chat-search"><Search size={17} aria-hidden="true" /><input type="search" value={query} placeholder="Search projects" aria-label="Search projects" onChange={event => setQuery(event.target.value)} /></label>
        <div className="chat-picker-list">
            {options.map(item => <button key={item.ref} type="button" className="chat-row chat-row-small" disabled={!!busy || linked.has(item.ref)} onClick={() => void run(item.ref, token => item.share ? shareProjectCopy(chat.id, item.ref) : connect(item.ref, item.title, token))}>
                <ChatAvatar name={item.title} kind="project" size={40} /><span className="chat-row-body"><strong>{item.title}</strong><span className="chat-row-text">{item.detail}</span></span>
                <em>{busy === item.ref ? <Loader2 size={16} className="animate-spin" /> : linked.has(item.ref) ? 'Connected' : item.share ? 'Share a copy' : 'Connect'}</em>
            </button>)}
            {!options.length && <p className="chat-empty">No projects to show.</p>}
        </div>
        {error && <p className="chat-error" role="alert">{error}</p>}
    </div></Dialog>;
}
