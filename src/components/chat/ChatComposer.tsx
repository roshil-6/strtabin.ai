import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FileText, FolderPlus, Image as ImageIcon, Mic, Package, Plus, SendHorizontal, Trash2, X } from 'lucide-react';
import type { Message } from '../../services/chatService';
import { quoteOf, useChats } from '../../store/useChats';
import { commandSuggestions, durationLabel, parseCommand, type ChatCommand } from '../../lib/chatFormat';
import { useVoiceRecorder } from './useVoiceRecorder';

const MAX_FILE = 10 * 1024 * 1024;
const MAX_TEXT = 10_000;
const DOCUMENTS = '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.md,.mp3,.wav,.m4a,.ogg,.mp4,.webm';

export default function ChatComposer({ chatId, compact, reply, clearReply, onCommand, onProject, onCapsule, onSent }: {
    chatId: number; compact?: boolean; reply: Message | null; clearReply: () => void; onCommand: (command: ChatCommand) => Promise<boolean>; onProject: () => void; onCapsule: () => void; onSent: () => void;
}) {
    const text = useChats(state => state.drafts[chatId] || '');
    const me = useChats(state => state.me);
    const { setDraft, send, sendTyping } = useChats.getState();
    const [menu, setMenu] = useState(false);
    const [error, setError] = useState('');
    const [running, setRunning] = useState(false);
    const [choice, setChoice] = useState(0);
    const field = useRef<HTMLTextAreaElement>(null);
    const photos = useRef<HTMLInputElement>(null);
    const documents = useRef<HTMLInputElement>(null);
    const menuRoot = useRef<HTMLDivElement>(null);
    const suggestions = commandSuggestions(text);
    const selected = Math.min(choice, Math.max(0, suggestions.length - 1));
    const replyOptions = () => reply ? { replyToId: reply.id } : {};
    const sent = () => { clearReply(); onSent(); };

    const recorder = useVoiceRecorder((file, seconds) => { send(chatId, { type: 'file', content: '', file, options: { ...replyOptions(), voiceSeconds: seconds, fileName: 'Voice message' } }); sent(); });

    useLayoutEffect(() => {
        if (!field.current) return;
        field.current.style.height = 'auto';
        field.current.style.height = `${Math.min(field.current.scrollHeight, 150)}px`;
    }, [text, recorder.seconds]);
    // Phones would open the keyboard on every chat, and beside a project the keyboard belongs to the project.
    useEffect(() => { if (reply || (!compact && window.matchMedia('(pointer: fine)').matches)) field.current?.focus(); }, [chatId, reply, compact]);
    useEffect(() => {
        if (!menu) return;
        const close = (event: Event) => { if (event instanceof KeyboardEvent ? event.key === 'Escape' : !menuRoot.current?.contains(event.target as Node)) setMenu(false); };
        document.addEventListener('pointerdown', close); document.addEventListener('keydown', close);
        return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
    }, [menu]);

    const addFiles = (files: Iterable<File>) => {
        setMenu(false); setError('');
        for (const file of files) {
            if (file.size > MAX_FILE) { setError(`${file.name} is larger than 10 MB.`); continue; }
            const image = /\.(jpe?g|png|gif|webp)$/i.test(file.name) && file.type.startsWith('image/');
            send(chatId, { type: image ? 'image' : 'file', content: '', file, options: { ...replyOptions(), fileName: file.name } });
            sent();
        }
    };
    const submit = async (value = text) => {
        const trimmed = value.trim();
        if (!trimmed || running) return;
        setError('');
        const command = parseCommand(trimmed);
        if (command && 'error' in command) { setError(command.error); return; }
        if (command) {
            setRunning(true);
            try { if (await onCommand(command)) setDraft(chatId, ''); }
            catch (cause) { setError(cause instanceof Error ? cause.message : 'That did not work. Try again.'); }
            finally { setRunning(false); }
            return;
        }
        setDraft(chatId, '');
        send(chatId, { type: 'text', content: trimmed, options: replyOptions() });
        sent();
    };
    const pick = (index: number) => {
        const command = suggestions[index];
        if (!command) return;
        if (command.takesText) { setDraft(chatId, `/${command.name} `); field.current?.focus(); }
        else void submit(`/${command.name}`);
    };
    const problem = error || recorder.error;

    return <footer className="chat-composer">
        {problem && <p className="chat-error" role="alert">{problem}<button type="button" aria-label="Dismiss" onClick={() => { setError(''); recorder.clearError(); }}><X size={15} /></button></p>}
        {!!suggestions.length && <div className="chat-commands" role="listbox" aria-label="Commands">{suggestions.map((command, index) => <button key={command.name} type="button" role="option" aria-selected={index === selected} onPointerDown={event => event.preventDefault()} onClick={() => pick(index)}><b>/{command.name}</b><span>{command.hint}</span></button>)}</div>}
        {reply && <div className="chat-replying"><div className="chat-quote"><b>{quoteOf(reply, me).sender}</b><span>{quoteOf(reply, me).text}</span></div><button type="button" className="chat-icon" aria-label="Cancel reply" onClick={clearReply}><X size={19} /></button></div>}
        {recorder.seconds !== null ? <div className="chat-compose-row chat-recording">
            <button type="button" className="chat-icon chat-danger" aria-label="Discard recording" onClick={recorder.cancel}><Trash2 size={21} /></button>
            <span className="chat-record-time" role="status"><i aria-hidden="true" />Recording {durationLabel(recorder.seconds)}</span>
            <button type="button" className="chat-send" aria-label="Send voice message" onClick={recorder.finish}><SendHorizontal size={20} /></button>
        </div> : <div className="chat-compose-row">
            <div ref={menuRoot} className="chat-attach">
                <button type="button" className="chat-icon" aria-label="Attach" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(value => !value)}><Plus size={24} /></button>
                {menu && <div className="chat-menu" role="menu" data-place="above">
                    <button type="button" role="menuitem" onClick={() => photos.current?.click()}><ImageIcon size={18} />Photos</button>
                    <button type="button" role="menuitem" onClick={() => documents.current?.click()}><FileText size={18} />Document</button>
                    <button type="button" role="menuitem" onClick={() => { setMenu(false); onProject(); }}><FolderPlus size={18} />Project</button>
                    <button type="button" role="menuitem" onClick={() => { setMenu(false); onCapsule(); }}><Package size={18} />Project summary</button>
                </div>}
                <input ref={photos} hidden type="file" accept="image/jpeg,image/png,image/gif,image/webp" multiple onChange={event => { addFiles([...event.target.files || []]); event.target.value = ''; }} />
                <input ref={documents} hidden type="file" accept={DOCUMENTS} multiple onChange={event => { addFiles([...event.target.files || []]); event.target.value = ''; }} />
            </div>
            <textarea ref={field} rows={1} value={text} maxLength={MAX_TEXT} placeholder={compact ? 'Message' : 'Message, or / for commands'} aria-label="Message"
                onChange={event => { setDraft(chatId, event.target.value); setChoice(0); if (event.target.value) sendTyping(chatId); }}
                onPaste={event => { const files = [...event.clipboardData.files]; if (files.length) { event.preventDefault(); addFiles(files); } }}
                onKeyDown={event => {
                    if (event.nativeEvent.isComposing) return;
                    if (suggestions.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); setChoice((selected + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length); return; }
                    if (suggestions.length && event.key === 'Tab') { event.preventDefault(); pick(selected); return; }
                    if (event.key === 'Escape' && reply) { clearReply(); return; }
                    // Enter sends with a keyboard; on phones it makes a new line, as people expect there.
                    if (event.key === 'Enter' && !event.shiftKey && window.matchMedia('(pointer: fine)').matches) { event.preventDefault(); if (suggestions.length) pick(selected); else void submit(); }
                }} />
            {text.trim() ? <button type="button" className="chat-send" aria-label="Send" disabled={running} onPointerDown={event => event.preventDefault()} onClick={() => void submit()}><SendHorizontal size={20} /></button>
                : <button type="button" className="chat-send" aria-label="Record a voice message" onClick={() => void recorder.start()}><Mic size={21} /></button>}
        </div>}
    </footer>;
}
