import { memo, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { AlertCircle, Check, CheckCheck, CheckSquare, ChevronDown, Clock, Copy, Download, FileText, FolderOpen, Loader2, Pause, Play, Reply, Sparkles, Trash2 } from 'lucide-react';
import type { Message } from '../../services/chatService';
import { useChats, type PendingMessage } from '../../store/useChats';
import { chatTime, clockLabel, durationLabel, formatMessage, isWritten, messageMeta, type MessageMeta } from '../../lib/chatFormat';
import { draftPlainText } from '../../lib/chatWriting';
import RichMessage from './RichMessage';
import { MessagePlan } from './SashaPlan';
import { loadChatFile } from './chatFiles';

const failed = (cause: unknown) => { toast.error(cause instanceof Error ? cause.message : 'Something went wrong. Try again.'); };

export function MessageText({ text }: { text: string }) {
    return <>{formatMessage(text).map((part, index) => {
        switch (part.kind) {
            case 'bold': return <strong key={index}>{part.text}</strong>;
            case 'italic': return <em key={index}>{part.text}</em>;
            case 'strike': return <s key={index}>{part.text}</s>;
            case 'code': return <code key={index}>{part.text}</code>;
            case 'link': return <a key={index} href={part.text} target="_blank" rel="noopener noreferrer">{part.text}</a>;
            default: return part.text;
        }
    })}</>;
}

function Photo({ url, preview, name }: { url?: string; preview?: string; name: string }) {
    const [src, setSrc] = useState(preview || '');
    const [error, setError] = useState('');
    const [open, setOpen] = useState(false);
    useEffect(() => {
        if (preview || !url) return;
        let active = true;
        loadChatFile(url, useChats.getState().token).then(value => { if (active) setSrc(value); }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Photo unavailable.'); });
        return () => { active = false; };
    }, [url, preview]);
    if (error) return <p className="chat-media-error"><AlertCircle size={15} />{error}</p>;
    return <>
        <button type="button" className="chat-photo" aria-label={`Open photo ${name}`} disabled={!src} onClick={() => setOpen(true)}>{src ? <img src={src} alt={name || 'Photo'} /> : <Loader2 size={20} className="animate-spin" />}</button>
        {open && <PhotoViewer src={src} name={name} close={() => setOpen(false)} />}
    </>;
}

function PhotoViewer({ src, name, close }: { src: string; name: string; close: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(() => { dialog.current?.showModal(); }, []);
    return <dialog ref={dialog} className="chat-viewer" aria-label={name || 'Photo'} onClose={close} onClick={() => dialog.current?.close()}>
        <img src={src} alt={name || 'Photo'} /><a href={src} download={name || 'photo'} onClick={event => event.stopPropagation()}><Download size={18} />Download</a>
    </dialog>;
}

/** Only one voice message plays at a time. */
let playing: HTMLAudioElement | null = null;
function Voice({ url, preview, seconds }: { url?: string; preview?: string; seconds: number }) {
    const audio = useRef<HTMLAudioElement | null>(null);
    const [on, setOn] = useState(false);
    const [loading, setLoading] = useState(false);
    const [at, setAt] = useState(0);
    useEffect(() => () => { audio.current?.pause(); }, []);
    const toggle = async () => {
        if (loading) return;
        try {
            if (!audio.current) {
                setLoading(true);
                const player = new Audio(preview || await loadChatFile(url || '', useChats.getState().token));
                player.ontimeupdate = () => setAt(player.currentTime);
                player.onplay = () => setOn(true);
                player.onpause = () => setOn(false);
                player.onended = () => { setAt(0); player.currentTime = 0; };
                audio.current = player;
            }
            if (!audio.current.paused) { audio.current.pause(); return; }
            if (playing !== audio.current) playing?.pause();
            playing = audio.current;
            await audio.current.play();
        } catch (cause) { failed(cause); }
        finally { setLoading(false); }
    };
    const progress = seconds ? Math.min(100, (at / seconds) * 100) : 0;
    return <div className="chat-voice">
        <button type="button" aria-label={on ? 'Pause voice message' : 'Play voice message'} onClick={() => void toggle()}>{loading ? <Loader2 size={20} className="animate-spin" /> : on ? <Pause size={20} /> : <Play size={20} />}</button>
        <input type="range" min={0} max={Math.max(1, seconds)} step={0.1} value={Math.min(at, Math.max(1, seconds))} aria-label="Position in voice message" style={{ '--played': `${progress}%` } as React.CSSProperties}
            onChange={event => { if (audio.current) audio.current.currentTime = Number(event.target.value); setAt(Number(event.target.value)); }} />
        <span>{durationLabel(on || at ? at : seconds)}</span>
    </div>;
}

function Document({ url, name }: { url?: string; name: string }) {
    const [busy, setBusy] = useState(false);
    const download = async () => {
        if (!url || busy) return;
        setBusy(true);
        try {
            const link = document.createElement('a');
            link.href = await loadChatFile(url, useChats.getState().token);
            link.download = name.replace(/[/\\]/g, '_') || 'document';
            link.click();
        } catch (cause) { failed(cause); }
        finally { setBusy(false); }
    };
    return <button type="button" className="chat-document" disabled={busy || !url} onClick={() => void download()}><FileText size={22} /><span>{name}</span>{busy ? <Loader2 size={17} className="animate-spin" /> : <Download size={17} />}</button>;
}

function ProjectCard({ meta }: { meta: MessageMeta }) {
    const navigate = useNavigate();
    const ref = meta.shareId ? `shared_${meta.shareId}` : meta.projectId ? `proj_${meta.projectId}` : meta.canvasId;
    if (!ref) return null;
    return <button type="button" className="chat-document" onClick={() => navigate(`/strategy/${encodeURIComponent(ref)}`)}><FolderOpen size={22} /><span>{meta.projectTitle || meta.canvasName || 'Project'}<small>{meta.shareId ? 'Shared copy' : 'Project'}</small></span></button>;
}

function Body({ type, content, meta, preview }: { type: string; content: string; meta: MessageMeta; preview?: string }) {
    if (type === 'image') return <Photo url={content} preview={preview} name={meta.fileName || ''} />;
    if (type === 'file' && meta.voiceSeconds !== undefined) return <Voice url={content} preview={preview} seconds={meta.voiceSeconds} />;
    if (type === 'file') return <Document url={content} name={meta.fileName || 'Document'} />;
    return <>{(meta.shareId || meta.projectId || meta.canvasId) && <ProjectCard meta={meta} />}{meta.highlightText && <blockquote>{meta.highlightText}</blockquote>}{isWritten(meta, content) ? <RichMessage value={content} /> : <p className="chat-text"><MessageText text={content} /></p>}</>;
}

type Props = {
    message: Message; mine: boolean; first: boolean; sender?: string; read: boolean; fresh?: boolean; quoted?: { sender: string; text: string } | null; hasProject: boolean;
    onReply: (message: Message) => void; onSasha: (message: Message) => void; onTask: (message: Message) => void; onWriting: (message: Message) => void; onDelete: (message: Message) => void; onJump: (id: number) => void;
};

export const ChatMessage = memo(function ChatMessage({ message, mine: asked, first, sender, read, fresh, quoted, hasProject, onReply, onSasha, onTask, onWriting, onDelete, onJump }: Props) {
    const [menu, setMenu] = useState<'below' | 'above' | null>(null);
    const root = useRef<HTMLDivElement>(null);
    const meta = messageMeta(message.metadata);
    // Sasha's answers belong to whoever asked, but they are not that person's words.
    const mine = asked && !meta.sasha;
    useEffect(() => {
        if (!menu) return;
        const close = (event: Event) => { if (!(event instanceof KeyboardEvent) ? !root.current?.contains(event.target as Node) : event.key === 'Escape') setMenu(null); };
        document.addEventListener('pointerdown', close); document.addEventListener('keydown', close);
        return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
    }, [menu]);
    const act = (work: () => void) => () => { setMenu(null); work(); };
    const toggle = () => {
        // The floating message box covers the bottom of the thread, so menus near it open upwards.
        const floor = root.current?.closest('.chat-thread')?.querySelector('.chat-composer')?.getBoundingClientRect().top ?? window.innerHeight;
        const above = (root.current?.getBoundingClientRect().bottom || 0) > floor - 250;
        setMenu(value => value ? null : above ? 'above' : 'below');
    };
    const isText = message.type === 'text';
    return <div ref={root} id={`chat-message-${message.id}`} className="chat-line" data-mine={mine || undefined} data-first={first || undefined} data-new={fresh || undefined}>
        <div className={meta.sasha ? 'chat-bubble chat-sasha' : 'chat-bubble'} data-media={message.type === 'image' || undefined} onContextMenu={event => { if (!window.getSelection()?.toString() && !(event.target as Element).closest('a')) { event.preventDefault(); toggle(); } }}>
            {meta.sasha && <span className="chat-sender"><Sparkles size={14} />Sasha</span>}
            {first && sender && !meta.sasha && <span className="chat-sender">{sender}</span>}
            {quoted && <button type="button" className="chat-quote" onClick={() => onJump(meta.replyToId || message.reply_to_id || 0)}><b>{quoted.sender}</b><span>{quoted.text}</span></button>}
            <Body type={message.type} content={message.content} meta={meta} />
            {meta.sasha && <MessagePlan message={message} />}
            <span className="chat-stamp"><time dateTime={message.created_at}>{clockLabel(chatTime(message.created_at))}</time>{mine && (read ? <CheckCheck size={15} className="chat-read" aria-label="Read" /> : <Check size={15} aria-label="Sent" />)}</span>
            <button type="button" className="chat-more" aria-label="Message options" aria-haspopup="menu" aria-expanded={!!menu} onClick={toggle}><ChevronDown size={18} /></button>
            {menu && <div className="chat-menu" role="menu" data-place={menu}>
                <button type="button" role="menuitem" onClick={act(() => onReply(message))}><Reply size={17} />Reply</button>
                <button type="button" role="menuitem" onClick={act(() => onSasha(message))}><Sparkles size={17} />Ask Sasha</button>
                {isText && <button type="button" role="menuitem" onClick={act(() => { void navigator.clipboard.writeText(isWritten(meta, message.content) ? draftPlainText(message.content) : message.content).then(() => toast.success('Copied')).catch(() => toast.error('Could not copy.')); })}><Copy size={17} />Copy</button>}
                {isText && hasProject && <><button type="button" role="menuitem" onClick={act(() => onTask(message))}><CheckSquare size={17} />Add to tasks</button>
                    <button type="button" role="menuitem" onClick={act(() => onWriting(message))}><FileText size={17} />Add to writing</button></>}
                {asked && <button type="button" role="menuitem" className="chat-danger" onClick={act(() => onDelete(message))}><Trash2 size={17} />Delete</button>}
            </div>}
        </div>
    </div>;
});

export function PendingBubble({ item, chatId, first }: { item: PendingMessage; chatId: number; first: boolean }) {
    const { retry, discard } = useChats.getState();
    return <div className="chat-line" data-mine data-first={first || undefined} data-new>
        <div className="chat-bubble" data-media={item.type === 'image' || undefined} data-failed={!!item.failed || undefined}>
            <Body type={item.type} content={item.content} preview={item.previewUrl} meta={{ fileName: item.options.fileName, voiceSeconds: item.options.voiceSeconds, shareId: item.options.shareId, canvasName: item.options.canvasName, markdown: item.options.markdown }} />
            <span className="chat-stamp"><time>{clockLabel(item.createdAt)}</time>{item.failed ? <AlertCircle size={15} /> : <Clock size={14} aria-label="Sending" />}</span>
        </div>
        {item.failed && <p className="chat-failed" role="alert">{item.failed} <button type="button" onClick={() => retry(chatId, item.tempId)}>Try again</button><button type="button" onClick={() => discard(chatId, item.tempId)}>Remove</button></p>}
    </div>;
}
