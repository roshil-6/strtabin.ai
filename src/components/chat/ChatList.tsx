import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@clerk/clerk-react';
import toast from 'react-hot-toast';
import { Mic, Paperclip, Image as ImageIcon, Plus, Search, X } from 'lucide-react';
import useStore from '../../store/useStore';
import useModalStore from '../../store/useModalStore';
import { chatActivity, chatTitle, isPrivateChat, useChats, personName } from '../../store/useChats';
import { chatService, type Chat } from '../../services/chatService';
import { isTeamProject, listedProjects } from '../../lib/projectVisibility';
import { listTimeLabel, messageMeta, previewText } from '../../lib/chatFormat';
import { draftPlainText } from '../../lib/chatWriting';
import ChatAvatar from './ChatAvatar';
import NewChat from './NewChat';

type Filter = 'all' | 'unread' | 'people' | 'projects';
const FILTERS: { id: Filter; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'unread', label: 'Unread' }, { id: 'people', label: 'People' }, { id: 'projects', label: 'Projects' }];
type Row = { key: string; name: string; time: number; chat?: Chat; projectId?: string };

function Preview({ chat }: { chat: Chat }) {
    const me = useChats(state => state.me);
    const draft = useChats(state => state.drafts[chat.id]);
    const typing = useChats(state => state.typing[chat.id]);
    const activeId = useChats(state => state.activeId);
    if (typing) return <span className="chat-row-typing">typing…</span>;
    if (draft?.trim() && activeId !== chat.id) return <><b className="chat-row-draft">Draft:</b> {draftPlainText(draft)}</>;
    if (!chat.last_message) return <>{chat.projects?.length ? `Project: ${chat.projects[0].title}` : 'No messages yet'}</>;
    const text = previewText(chat.last_message_type, chat.last_message, chat.last_message_metadata);
    const sender = messageMeta(chat.last_message_metadata).sasha ? 'Sasha: ' : chat.type === 'group' && !isPrivateChat(chat)
        ? chat.last_message_sender_id === me ? 'You: ' : `${chat.participants?.find(person => person.id === chat.last_message_sender_id)?.username || 'Someone'}: ` : '';
    const Icon = chat.last_message_type === 'image' ? ImageIcon : chat.last_message_type !== 'file' ? null : messageMeta(chat.last_message_metadata).voiceSeconds !== undefined ? Mic : Paperclip;
    return <>{sender}{Icon && <Icon size={14} />}{text}</>;
}

export default function ChatList({ activeId }: { activeId: number | null }) {
    const navigate = useNavigate();
    const { isSignedIn } = useAuth();
    const { chats, status, error, reload, invitations, myself } = useChats();
    const canvases = useStore(state => state.canvases);
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState<Filter>('all');
    const [creating, setCreating] = useState(false);
    const [opening, setOpening] = useState('');

    const rows = useMemo(() => {
        const taken = new Set(chats.filter(isPrivateChat).flatMap(chat => (chat.projects || []).map(project => project.ref)));
        const list: Row[] = chats.map(chat => ({ key: `chat-${chat.id}`, name: chatTitle(chat), time: chatActivity(chat), chat }));
        // Every personal project is already a chat; it is created on the server when first opened.
        for (const project of listedProjects(canvases)) {
            if (isTeamProject(project) || project.id.startsWith('shared_') || taken.has(project.id)) continue;
            list.push({ key: `project-${project.id}`, name: project.name || project.title || 'Untitled project', time: project.updatedAt || 0, projectId: project.id });
        }
        const search = query.trim().toLowerCase();
        return list.filter(({ name, chat, projectId }) => {
            if (search && !name.toLowerCase().includes(search) && !chat?.projects?.some(project => project.title.toLowerCase().includes(search))) return false;
            if (filter === 'unread') return !!chat?.unread;
            if (filter === 'people') return !!chat && !isPrivateChat(chat);
            if (filter === 'projects') return !!projectId || !!chat?.projects?.length;
            return true;
        }).sort((a, b) => b.time - a.time);
    }, [chats, canvases, query, filter]);

    const openProject = async (projectId: string, name: string) => {
        if (!isSignedIn) { navigate(`/strategy/${projectId}`); return; }
        if (opening) return;
        setOpening(projectId);
        try {
            const { chat } = await chatService.createSection({ name: name.slice(0, 100), projectRef: projectId, projectTitle: name }, await useChats.getState().token());
            useChats.getState().upsertChat(chat);
            navigate(`/chats/${chat.id}`);
        } catch (cause) { toast.error(cause instanceof Error ? cause.message : 'Could not open this project.'); }
        finally { setOpening(''); }
    };
    const [answering, setAnswering] = useState(0);
    const answer = async (id: number, accept: boolean) => {
        if (answering) return;
        setAnswering(id);
        try { const chatId = await useChats.getState().answerInvitation(id, accept); if (chatId) navigate(`/chats/${chatId}`); }
        catch (cause) { toast.error(cause instanceof Error ? cause.message : 'Could not answer this invitation.'); }
        finally { setAnswering(0); }
    };
    const guestProject = async () => {
        const name = (await useModalStore.getState().prompt('Name your project'))?.trim();
        if (name) navigate(`/strategy/${useStore.getState().createCanvas(name, null)}`);
    };

    if (creating) return <NewChat close={() => setCreating(false)} />;
    const showSasha = filter === 'all' && (!query.trim() || 'sasha'.includes(query.trim().toLowerCase()));
    return <section className="chat-list" aria-label="Chats">
        <header className="chat-list-head">
            <h1>Chats</h1>
            {isSignedIn && myself && <button type="button" className="chat-me" aria-label="Your profile" title="Your profile" onClick={() => useChats.getState().setEditingProfile(true)}><ChatAvatar photo={myself.avatar_url} name={personName(myself)} size={34} /></button>}
            <button type="button" className="chat-icon" aria-label="New chat" title="New chat" onClick={() => isSignedIn ? setCreating(true) : void guestProject()}><Plus size={22} /></button>
        </header>
        <label className="chat-search"><Search size={17} aria-hidden="true" /><input type="search" value={query} placeholder="Search chats and projects" aria-label="Search chats and projects" onChange={event => setQuery(event.target.value)} />
            {query && <button type="button" aria-label="Clear search" onClick={() => setQuery('')}><X size={16} /></button>}</label>
        <div className="chat-filters" role="group" aria-label="Filter chats">
            {FILTERS.map(item => <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>{item.label}</button>)}
        </div>
        <div className="chat-rows">
            {!isSignedIn && <div className="chat-notice"><p>Sign in to write notes, send voice messages and chat with other people. Your projects below work without an account.</p><button type="button" onClick={() => navigate('/auth')}>Sign in</button></div>}
            {isSignedIn && status === 'error' && <div className="chat-notice" role="alert"><p>{error}</p><button type="button" onClick={() => void reload()}>Try again</button></div>}
            {invitations.map(item => <div key={item.id} className="chat-notice"><p><strong>{item.inviter_username || 'Someone'}</strong> invited you to join <strong>{item.workspace_name}</strong>.</p>
                <div className="chat-notice-actions"><button type="button" disabled={!!answering} onClick={() => void answer(item.id, true)}>Join</button><button type="button" disabled={!!answering} onClick={() => void answer(item.id, false)}>Decline</button></div></div>)}
            {showSasha && isSignedIn && <button type="button" className="chat-row" onClick={() => navigate('/sasha')}>
                <ChatAvatar name="Sasha" kind="sasha" />
                <span className="chat-row-body"><span className="chat-row-top"><strong>Sasha</strong></span><span className="chat-row-text">Your AI assistant. Ask, plan or talk.</span></span>
            </button>}
            {isSignedIn && status === 'loading' && !chats.length && Array.from({ length: 5 }, (_, index) => <div key={index} className="chat-row chat-row-skeleton" aria-hidden="true"><i /><span><i /><i /></span></div>)}
            {rows.map(({ key, name, time, chat, projectId }) => <button key={key} type="button" className="chat-row" aria-current={chat && chat.id === activeId ? 'page' : undefined} disabled={!!projectId && opening === projectId}
                onClick={() => chat ? navigate(`/chats/${chat.id}`) : void openProject(projectId!, name)}>
                <ChatAvatar photo={chat?.otherUser?.avatar_url} name={name} kind={!chat ? 'project' : chat.type === 'direct' ? 'person' : !isPrivateChat(chat) ? 'group' : chat.projects?.length ? 'project' : 'section'} />
                <span className="chat-row-body">
                    <span className="chat-row-top"><strong>{name}</strong><time data-unread={!!chat?.unread || undefined}>{listTimeLabel(time)}</time></span>
                    <span className="chat-row-text"><span>{chat ? <Preview chat={chat} /> : 'Project'}</span>{!!chat?.unread && <b className="chat-unread" aria-label={`${chat.unread} unread`}>{chat.unread > 99 ? '99+' : chat.unread}</b>}</span>
                </span>
            </button>)}
            {!rows.length && (status === 'ready' || !isSignedIn) && <p className="chat-empty">{query || filter !== 'all' ? 'Nothing matches.' : 'No chats yet. Tap + to start one for yourself or a group.'}</p>}
        </div>
    </section>;
}
