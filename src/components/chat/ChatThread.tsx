import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '@clerk/clerk-react';
import toast from 'react-hot-toast';
import { ArrowDown, ArrowLeft, FolderPlus, Info, Loader2, PanelLeftClose, Plus, Sparkles } from 'lucide-react';
import useStore from '../../store/useStore';
import useModalStore from '../../store/useModalStore';
import { chatService, type Message } from '../../services/chatService';
import { chatTitle, isPrivateChat, personName, quoteOf, useChats } from '../../store/useChats';
import { useChatSasha } from '../../store/useChatSasha';
import { PROJECT_TOOLS, chatTime, dayLabel, isWritten, messageMeta, toolPath, type ChatCommand, type ProjectTool } from '../../lib/chatFormat';
import { isTeamProject, listedProjects } from '../../lib/projectVisibility';
import { isRemoteProject } from '../../hooks/useProjectLoader';
import { projectIdFromPath } from '../../lib/productTour';
import ChatCapsuleDialog from '../ChatCapsuleDialog';
import Select from '../Select';
import AskSasha from './AskSasha';
import ChatAvatar from './ChatAvatar';
import ChatComposer from './ChatComposer';
import ChatInfo from './ChatInfo';
import { ChatMessage, PendingBubble } from './ChatMessage';
import { draftPlainText } from '../../lib/chatWriting';
import { foldSplit } from '../../lib/writingSplit';
import { SashaPrivate } from './SashaPlan';
import ProjectPicker from './ProjectPicker';
import { addTask, addWriting, projectTitle } from './projectActions';

const GROUP_GAP = 5 * 60_000;
const NO_MESSAGES: Message[] = [];

/** Messages of one day together, so the date can stay in view while they scroll past. */
function byDay(messages: Message[]) {
    const days: { label: string; items: { message: Message; index: number }[] }[] = [];
    messages.forEach((message, index) => {
        const label = dayLabel(chatTime(message.created_at));
        if (days[days.length - 1]?.label !== label) days.push({ label, items: [] });
        days[days.length - 1].items.push({ message, index });
    });
    return days;
}

function activeTool(pathname: string, search: string): ProjectTool | null {
    if (/^\/(strategy|canvas)\//.test(pathname)) return search.includes('view=flow') ? 'flow' : 'writing';
    const section = pathname.split('/')[1];
    return section === 'todo' ? 'tasks' : PROJECT_TOOLS.find(tool => tool.id === section)?.id || null;
}

/** One conversation. `docked` is the narrow version shown beside an open project. */
export default function ChatThread({ chatId, docked = false }: { chatId: number; docked?: boolean }) {
    const navigate = useNavigate();
    const location = useLocation();
    const { userId } = useAuth();
    const chat = useChats(state => state.chats.find(item => item.id === chatId));
    const status = useChats(state => state.status);
    const me = useChats(state => state.me);
    const thread = useChats(state => state.threads[chatId]);
    const pending = useChats(state => state.pending[chatId]);
    const typing = useChats(state => state.typing[chatId]);
    const chosen = useChats(state => state.selectedProject[chatId]);
    const connected = useChats(state => state.me !== null);
    const textSize = useChats(state => state.textSize);
    const canvases = useStore(state => state.canvases);
    const asking = useChatSasha(state => state.asking[chatId]);
    const answer = useChatSasha(state => state.answers[chatId]);
    const problem = useChatSasha(state => state.problems[chatId]);
    const thinking = useChats(state => state.thinking[chatId]) || asking;
    /** Unread messages when the chat was opened, for "Catch me up". */
    const [missed, setMissed] = useState(0);
    const [writing, setWriting] = useState(0);
    const [reply, setReply] = useState<Message | null>(null);
    const [panel, setPanel] = useState<'info' | 'project' | 'capsule' | null>(null);
    const [newProject, setNewProject] = useState('');
    const [away, setAway] = useState(false);
    const [dragging, setDragging] = useState(false);
    const scroller = useRef<HTMLDivElement>(null);
    const follow = useRef(true);
    const older = useRef<number | null>(null);
    const lastTop = useRef(0);
    /** False until the first messages are in place: opening a chat jumps to the end, later messages glide. */
    const settled = useRef(false);
    const top = useRef<HTMLDivElement>(null), bottom = useRef<HTMLDivElement>(null);
    const [openedAt] = useState(() => Date.now());
    const messages = thread?.items || NO_MESSAGES;
    const newest = messages[messages.length - 1]?.id;
    const oldest = messages[0]?.id;

    useEffect(() => {
        if (!connected) return;
        const store = useChats.getState();
        store.setActive(chatId);
        void store.openThread(chatId);
        return () => { if (useChats.getState().activeId === chatId) useChats.getState().setActive(null); };
    }, [chatId, connected]);
    const known = !!chat;
    useEffect(() => { if (known) setMissed(useChats.getState().chats.find(item => item.id === chatId)?.unread || 0); }, [chatId, known]);
    useEffect(() => {
        if (!connected || !thread?.loaded) return;
        const read = () => { if (document.visibilityState === 'visible') useChats.getState().markRead(chatId); };
        read();
        document.addEventListener('visibilitychange', read);
        return () => document.removeEventListener('visibilitychange', read);
    }, [chatId, connected, thread?.loaded]);

    const stick = useCallback(() => {
        const box = scroller.current;
        if (box) box.scrollTo({ top: box.scrollHeight, behavior: settled.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' });
    }, []);
    useLayoutEffect(() => {
        const box = scroller.current;
        if (!box) return;
        if (older.current !== null) { box.scrollTop += box.scrollHeight - older.current; older.current = null; }
        else if (follow.current) stick();
    }, [newest, oldest, pending?.length, typing, thinking, answer, problem, thread?.loaded, chat?.id, stick]);
    useEffect(() => {
        if (!thread?.loaded) return;
        const timer = setTimeout(() => { settled.current = true; }, 600);
        return () => clearTimeout(timer);
    }, [thread?.loaded]);
    // Photos load after the message appears; keep the newest message in view as they grow.
    useEffect(() => {
        const box = scroller.current, content = box?.firstElementChild;
        if (!box || !content) return;
        const observer = new ResizeObserver(() => { if (follow.current) stick(); });
        observer.observe(content, { box: 'border-box' }); observer.observe(box);
        return () => observer.disconnect();
    }, [chat?.id, stick]);
    // Messages scroll underneath the floating panels, so leave room for however tall those are.
    useLayoutEffect(() => {
        const section = scroller.current?.parentElement, head = top.current, foot = bottom.current;
        if (!section || !head || !foot) return;
        const measure = () => { section.style.setProperty('--top', `${head.offsetHeight}px`); section.style.setProperty('--bottom', `${foot.offsetHeight}px`); };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(head); observer.observe(foot);
        return () => observer.disconnect();
    }, [chat?.id]);

    const toLatest = useCallback(() => {
        follow.current = true; setAway(false);
        settled.current = true;
        stick();
    }, [stick]);
    const onScroll = () => {
        const box = scroller.current;
        if (!box) return;
        const near = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
        // Gliding down to a new message passes through "not at the end"; only scrolling up means the reader left.
        if (near) follow.current = true; else if (box.scrollTop < lastTop.current - 1) follow.current = false;
        lastTop.current = box.scrollTop;
        setAway(!near && !follow.current);
        const current = useChats.getState().threads[chatId];
        if (box.scrollTop < 200 && current?.hasOlder && !current.loadingOlder) { older.current = box.scrollHeight; void useChats.getState().loadOlder(chatId); }
    };

    /** Personal projects, plus shared projects connected to this chat. */
    const capsuleChoices = useMemo(() => [
        ...listedProjects(canvases).filter(project => !isTeamProject(project) && !isRemoteProject(project.id)).map(project => ({ id: project.id, title: project.name || project.title || 'Untitled project', isCanvas: true })),
        ...(chat?.projects || []).filter(project => /^proj_\d+$/.test(project.ref)).map(project => ({ id: Number(project.ref.slice(5)), title: project.title })),
    ], [canvases, chat?.projects]);
    const projects = useMemo(() => chat?.projects || [], [chat?.projects]);
    const routeProject = projectIdFromPath(location.pathname);
    const current = projects.find(project => docked && project.ref === routeProject) || projects.find(project => project.ref === chosen) || projects[0];
    const nameOf = (project: { ref: string; title: string }) => canvases[project.ref] ? projectTitle(project.ref, project.title) : project.title;

    const openTool = useCallback((tool: ProjectTool, ref: string) => {
        useChats.getState().selectProject(chatId, ref);
        useChats.getState().setDock({ chatId, projectRef: ref });
        navigate(toolPath(tool, ref));
    }, [chatId, navigate]);
    const ref = current?.ref;
    const addTo = useCallback(async (kind: 'task' | 'writing', text: string) => {
        if (!ref) throw new Error('Connect a project to this chat first.');
        await (kind === 'task' ? addTask : addWriting)(ref, text, userId);
        toast.success(`Added to ${kind === 'task' ? 'tasks' : 'writing'} in ${projectTitle(ref)}`);
    }, [ref, userId]);
    const addMessageTo = useCallback((kind: 'task' | 'writing') => (message: Message) => {
        const written = isWritten(message.metadata, message.content);
        const text = !written ? message.content : kind === 'writing' ? foldSplit(message.content) : draftPlainText(message.content).replace(/\s*\n\s*/g, ' · ');
        void addTo(kind, text).catch(cause => toast.error(cause instanceof Error ? cause.message : 'Could not add this.'));
    }, [addTo]);
    const onTask = useMemo(() => addMessageTo('task'), [addMessageTo]);
    const onWriting = useMemo(() => addMessageTo('writing'), [addMessageTo]);
    const onDelete = useCallback(async (message: Message) => {
        if (!await useModalStore.getState().confirm('Delete this message for everyone?')) return;
        useChats.getState().deleteMessage(chatId, message.id).catch(cause => toast.error(cause instanceof Error ? cause.message : 'Could not delete this message.'));
    }, [chatId]);
    const onWrite = useCallback((text: string) => {
        const { drafts, setDraft } = useChats.getState();
        const draft = (drafts[chatId] || '').trim();
        setDraft(chatId, !draft || /^@sasha\b/i.test(draft) ? text : `${text}${draft}`);
        setWriting(count => count + 1);
    }, [chatId]);
    const onSasha = useCallback((message: Message) => { setReply(message); onWrite('@Sasha '); }, [onWrite]);
    const onJump = useCallback((id: number) => {
        const target = document.getElementById(`chat-message-${id}`);
        if (!target) { toast('Scroll up to load that message.'); return; }
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
        target.classList.add('chat-flash');
        setTimeout(() => target.classList.remove('chat-flash'), 1400);
    }, []);

    if (!chat) return <section className="chat-thread chat-thread-state" aria-label="Conversation">
        {status === 'ready' ? <><p>This chat is no longer available.</p><button type="button" className="chat-primary" onClick={() => navigate('/chats')}>Back to chats</button></>
            : status === 'error' ? <><p role="alert">{useChats.getState().error}</p><button type="button" className="chat-primary" onClick={() => void useChats.getState().reload()}>Try again</button></>
                : <Loader2 size={24} className="animate-spin" role="status" aria-label="Loading chat" />}
    </section>;

    const alone = isPrivateChat(chat), group = chat.type === 'group' && !alone;
    const title = chatTitle(chat);
    /** A group shows who is in it rather than an icon. */
    const faces = group ? (chat.participants || []).filter(person => person.id !== me) : [];
    const people = new Map((chat.participants || []).map(person => [person.id, person]));
    const otherReads = (chat.participants || []).filter(person => person.id !== me).map(person => chatTime(person.last_read_at));
    const readUntil = otherReads.length ? Math.min(...otherReads) : 0;
    const subtitle = typing ? `${group ? `${personName(people.get(typing.userId))} is ` : ''}typing…` : alone ? 'Only you' : group ? (chat.participants || []).map(person => person.id === me ? 'You' : personName(person)).join(', ') : 'Tap for contact info';

    const command = async (item: ChatCommand): Promise<boolean> => {
        if (item.type === 'summary') { void useChatSasha.getState().ask(chatId, { ask: 'Summarise this chat.' }); toLatest(); return true; }
        if (item.type === 'sasha') { useChats.getState().send(chatId, { type: 'text', content: `@Sasha ${item.text}` }); toLatest(); return true; }
        if (item.type === 'project') {
            if (!alone) { setNewProject(item.text); setPanel('project'); return true; }
            const id = useStore.getState().createCanvas(item.text, null);
            const { chat: updated } = await chatService.linkProject(chatId, id, item.text, await useChats.getState().token());
            useChats.getState().upsertChat(updated); useChats.getState().selectProject(chatId, id);
            toast.success(`Created ${item.text}`);
            return true;
        }
        if (!ref) { setPanel('project'); return false; }
        if (item.type === 'open') { openTool(item.tool, ref); return true; }
        await addTo(item.type === 'task' ? 'task' : 'writing', item.text);
        useChats.getState().send(chatId, item.type === 'task' ? { type: 'text', content: `Task added: ${item.text}` } : { type: 'text', content: item.text, options: { markdown: true } });
        toLatest();
        return true;
    };
    const drop = (event: DragEvent) => {
        event.preventDefault(); setDragging(false);
        for (const file of event.dataTransfer.files) {
            if (file.size > 10 * 1024 * 1024) { toast.error(`${file.name} is larger than 10 MB.`); continue; }
            useChats.getState().send(chatId, { type: /\.(jpe?g|png|gif|webp)$/i.test(file.name) ? 'image' : 'file', content: '', file, options: { fileName: file.name } });
        }
        toLatest();
    };
    const last = messages[messages.length - 1];
    const tool = docked ? activeTool(location.pathname, location.search) : null;

    return <section className="chat-thread" data-docked={docked || undefined} aria-label={`Chat: ${title}`} style={{ '--chat-text': `${textSize}px` } as CSSProperties}
        onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true); } }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false); }} onDrop={drop}>
        <div ref={top} className="chat-top"><div className="chat-island">
        <header className="chat-head">
            <button type="button" className="chat-icon chat-back" aria-label="Back to chats" onClick={() => navigate('/chats')}><ArrowLeft size={21} /></button>
            <button type="button" className="chat-head-main" onClick={() => setPanel('info')}>{faces.length ? <span className="chat-faces" aria-hidden="true">{faces.slice(0, 3).map(person => <ChatAvatar key={person.id} photo={person.avatar_url} name={personName(person)} size={42} />)}</span>
                : <ChatAvatar photo={chat?.otherUser?.avatar_url} name={title} kind={!group && !alone ? 'person' : group ? 'group' : projects.length ? 'project' : 'section'} size={46} />}<span className="chat-head-text"><strong>{title}</strong><small data-typing={!!typing || undefined}>{subtitle}</small></span></button>
            <AskSasha chatId={chatId} unread={missed} onWrite={onWrite} />
            {docked ? <button type="button" className="chat-icon" title="Hide chat" aria-label="Hide chat" onClick={() => useChats.getState().setDockOpen(false)}><PanelLeftClose size={19} /></button>
                : <button type="button" className="chat-icon" title="Chat info" aria-label="Chat info" onClick={() => setPanel('info')}><Info size={20} /></button>}
        </header>
        {/* Beside a project, that page already shows the tools. */}
        {!(docked && projects.length < 2) && <div className="chat-project-bar">
            {current ? <>
                {projects.length > 1 ? <Select small label="Project" value={current.ref} onChange={next => docked ? openTool(tool || 'writing', next) : useChats.getState().selectProject(chatId, next)} options={projects.map(project => ({ value: project.ref, label: nameOf(project) }))} />
                    : nameOf(current) !== title && <strong title={nameOf(current)}>{nameOf(current)}</strong>}
                {!docked && <nav aria-label={`Open ${nameOf(current)}`}>{PROJECT_TOOLS.map(item => <button key={item.id} type="button" onClick={() => openTool(item.id, current.ref)}>{item.label}</button>)}</nav>}
                <button type="button" className="chat-icon" title="Add a project" aria-label="Add a project" onClick={() => setPanel('project')}><Plus size={18} /></button>
            </> : <button type="button" className="chat-text-button" onClick={() => setPanel('project')}><FolderPlus size={16} />Add a project</button>}
        </div>}
        </div></div>
        <div ref={scroller} className="chat-messages" onScroll={onScroll} role="log" aria-label="Messages" aria-live="polite" tabIndex={0}>
            <div className="chat-messages-inner">
                {thread?.loadingOlder && <p className="chat-loading"><Loader2 size={18} className="animate-spin" /></p>}
                {!thread?.loaded && !messages.length && <p className="chat-loading" role="status"><Loader2 size={20} className="animate-spin" /></p>}
                {thread?.error && <p className="chat-day" role="alert"><span>{thread.error} <button type="button" onClick={() => void useChats.getState().openThread(chatId)}>Try again</button></span></p>}
                {thread?.loaded && !thread.error && !messages.length && !pending?.length && <div className="chat-welcome"><strong>{alone ? 'Your private space' : `Say hello to ${title}`}</strong><p>{alone ? 'Write ideas, record voice notes, and keep photos and files here. ' : 'Send messages, voice notes, photos and files. '}Type / for tools, or @Sasha to get help.</p></div>}
                {byDay(messages).map(day => <section key={day.items[0].message.id} className="chat-day-group">
                    <p className="chat-day"><span>{day.label}</span></p>
                    {day.items.map(({ message, index }, position) => {
                        const previous = messages[index - 1], time = chatTime(message.created_at), before = previous ? chatTime(previous.created_at) : 0;
                        const mine = message.sender_id === me;
                        const replied = messageMeta(message.metadata).replyToId || message.reply_to_id;
                        const original = replied ? messages.find(item => item.id === replied) : undefined;
                        return <ChatMessage key={message.id} message={message} mine={mine} first={!position || previous.sender_id !== message.sender_id || !!messageMeta(previous.metadata).sasha !== !!messageMeta(message.metadata).sasha || time - before > GROUP_GAP} sender={group && !mine ? people.has(message.sender_id) ? personName(people.get(message.sender_id)) : message.sender_username || 'Someone' : undefined}
                            read={!alone && readUntil >= time} fresh={!mine && time > openedAt} quoted={replied && !(messageMeta(message.metadata).sasha && previous?.id === replied) ? original ? quoteOf(original, me) : { sender: 'Reply', text: 'Earlier message' } : null} hasProject={!!ref}
                            onReply={setReply} onSasha={onSasha} onTask={onTask} onWriting={onWriting} onDelete={onDelete} onJump={onJump} />;
                    })}
                </section>)}
                {pending?.map((item, index) => <PendingBubble key={item.tempId} item={item} chatId={chatId} first={!index && (last?.sender_id !== me || item.createdAt - chatTime(last?.created_at) > GROUP_GAP)} />)}
                {missed >= 3 && !answer && !problem && !thinking && !alone && <button type="button" className="chat-catchup" onClick={() => { const unread = missed; setMissed(0); void useChatSasha.getState().ask(chatId, { ask: 'Catch me up on the messages marked (new).', unread }); }}><Sparkles size={15} />Catch up on {missed} new messages with Sasha</button>}
                <SashaPrivate chatId={chatId} />
                {thinking && <div className="chat-line" data-first><div className="chat-bubble chat-sasha" role="status"><span className="chat-sender"><Sparkles size={14} />Sasha</span><div className="chat-typing" aria-label="Sasha is thinking"><i /><i /><i /></div></div></div>}
                {typing && <div className="chat-line" data-first><div className="chat-bubble chat-typing" aria-label="Typing"><i /><i /><i /></div></div>}
            </div>
        </div>
        <div ref={bottom} className="chat-bottom">
        {away && <button type="button" className="chat-latest" aria-label="Go to the newest message" onClick={toLatest}><ArrowDown size={20} /></button>}
        <ChatComposer key={chatId} chatId={chatId} compact={docked} focusKey={writing} reply={reply} clearReply={() => setReply(null)} onCommand={command} onProject={() => setPanel('project')} onCapsule={() => setPanel('capsule')} onSent={toLatest} />
        </div>
        {dragging && <div className="chat-drop"><p>Drop files to send them</p></div>}
        {panel === 'capsule' && <ChatCapsuleDialog chat={chat} choices={capsuleChoices} close={() => setPanel(null)} sent={() => { setPanel(null); void useChats.getState().openThread(chatId).then(toLatest); }} />}
        {panel === 'info' && <ChatInfo chat={chat} close={() => setPanel(null)} addProject={() => setPanel('project')} />}
        {panel === 'project' && <ProjectPicker chat={chat} initialName={newProject} close={() => { setPanel(null); setNewProject(''); }} />}
    </section>;
}
