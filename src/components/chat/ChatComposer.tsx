import { lazy, Suspense, useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { FileText, FolderPlus, GitBranch, Image as ImageIcon, Layout, Mic, Package, Plus, SendHorizontal, ScanText, Trash2, Type, X } from 'lucide-react';
import type { Message } from '../../services/chatService';
import { quoteOf, useChats } from '../../store/useChats';
import { commandSuggestions, durationLabel, parseCommand, sashaMentionStart, type ChatCommand } from '../../lib/chatFormat';
import { draftIsEmpty, draftPlainText, messageFromDraft } from '../../lib/chatWriting';
import { foldSplit, joinSplit, NEW_SPLIT, readSplit, type WritingSplit } from '../../lib/writingSplit';
import BranchForm from '../BranchForm';
import Dialog from '../Dialog';
import RichTextBlock from '../RichTextBlock';
import VoiceTyping from '../VoiceTyping';
import WritingDocument from '../WritingDocument';
import WritingFormatBar from '../WritingFormatBar';
import RichMessage from './RichMessage';
import '../WritingSection.css';
import { useVoiceRecorder } from './useVoiceRecorder';

const WritingScreenshotImport = lazy(() => import('../WritingScreenshotImport'));
const TOOLS_KEY = 'stratabin-chat-tools';
const MAX_FILE = 10 * 1024 * 1024;
const MAX_TEXT = 10_000;
const DOCUMENTS = '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.md,.mp3,.wav,.m4a,.ogg,.mp4,.webm';

export default function ChatComposer({ chatId, compact, focusKey, reply, clearReply, onCommand, onProject, onCapsule, onSent }: {
    chatId: number; compact?: boolean; focusKey: number; reply: Message | null; clearReply: () => void; onCommand: (command: ChatCommand) => Promise<boolean>; onProject: () => void; onCapsule: () => void; onSent: () => void;
}) {
    const text = useChats(state => state.drafts[chatId] || '');
    const me = useChats(state => state.me);
    const { setDraft, send, sendTyping, setTextSize } = useChats.getState();
    const [menu, setMenu] = useState(false);
    const [error, setError] = useState('');
    const [running, setRunning] = useState(false);
    const [choice, setChoice] = useState(0);
    const [preview, setPreview] = useState(false);
    const [panel, setPanel] = useState<'branch' | 'screenshots' | null>(null);
    // The tools show by default where there is room for them.
    const [tools, setTools] = useState(() => { try { const saved = localStorage.getItem(TOOLS_KEY); return saved ? saved === '1' : !compact && window.innerWidth >= 768; } catch { return false; } });
    const textSize = useChats(state => state.textSize);
    const field = useRef<HTMLDivElement>(null);
    /** The writing box last used, so the toolbar formats the right column. */
    const lastField = useRef<HTMLElement | null>(null);
    const target = useCallback(() => (lastField.current?.isConnected ? lastField.current : null) || field.current, []);
    const { main, split } = readSplit(text);
    const plain = split ? '' : draftPlainText(text);
    const empty = draftIsEmpty(text);
    const words = tools && !empty ? draftPlainText(text).split(/\s+/).filter(Boolean).length : 0;
    const photos = useRef<HTMLInputElement>(null);
    const documents = useRef<HTMLInputElement>(null);
    const menuRoot = useRef<HTMLDivElement>(null);
    const suggestions = commandSuggestions(plain);
    const mention = !split && sashaMentionStart(plain);
    const selected = Math.min(choice, Math.max(0, suggestions.length - 1));
    const replyOptions = () => reply ? { replyToId: reply.id } : {};
    const sent = () => { clearReply(); onSent(); };

    const recorder = useVoiceRecorder((file, seconds) => { send(chatId, { type: 'file', content: '', file, options: { ...replyOptions(), voiceSeconds: seconds, fileName: 'Voice message' } }); sent(); });

    const focusEnd = () => requestAnimationFrame(() => {
        const element = field.current, selection = window.getSelection();
        if (!element || !selection) return;
        element.focus();
        selection.selectAllChildren(element); selection.collapseToEnd();
    });
    const write = (value: string) => { setDraft(chatId, value); setChoice(0); if (value) sendTyping(chatId); };
    const setMain = (value: string) => write(joinSplit(value, split));
    const setSplit = (change: Partial<WritingSplit>) => write(joinSplit(main, { ...(split || NEW_SPLIT), ...change }));
    const append = (value: string) => { setMain(main.trim() ? `${main}\n\n${value}` : value); setPreview(false); };
    const toggleTools = () => setTools(shown => { try { localStorage.setItem(TOOLS_KEY, shown ? '0' : '1'); } catch { /* Only this visit remembers it. */ } if (shown) setPreview(false); return !shown; });
    // Phones would open the keyboard on every chat, and beside a project the keyboard belongs to the project.
    useEffect(() => { if (reply || (!compact && window.matchMedia('(pointer: fine)').matches)) field.current?.focus(); }, [chatId, reply, compact]);
    useEffect(() => {
        if (!menu) return;
        const close = (event: Event) => { if (event instanceof KeyboardEvent ? event.key === 'Escape' : !menuRoot.current?.contains(event.target as Node)) setMenu(false); };
        document.addEventListener('pointerdown', close); document.addEventListener('keydown', close);
        return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
    }, [menu]);

    useEffect(() => { if (focusKey) { setPreview(false); focusEnd(); } }, [focusKey]);
    const pickSasha = () => { setMain(main.replace(/@\w*\s*$/, '@Sasha ')); focusEnd(); };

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
        if (draftIsEmpty(value) || running) return;
        setError('');
        const command = readSplit(value).split ? null : parseCommand(draftPlainText(value));
        if (command && 'error' in command) { setError(command.error); return; }
        if (command) {
            setRunning(true);
            // A note keeps its formatting; tasks and names are plain.
            const kept = command.type === 'note' ? { ...command, text: value.trim().replace(/^\/note\s+/i, '') } : command;
            try { if (await onCommand(kept)) setDraft(chatId, ''); }
            catch (cause) { setError(cause instanceof Error ? cause.message : 'That did not work. Try again.'); }
            finally { setRunning(false); }
            return;
        }
        const { content, markdown } = messageFromDraft(value);
        if (content.length > MAX_TEXT) { setError(`This message is too long (${content.length.toLocaleString()} of ${MAX_TEXT.toLocaleString()} characters). Send it in parts.`); return; }
        setDraft(chatId, ''); setPreview(false);
        lastField.current = null;
        // Sending from a column or the preview removes the box being typed in.
        if (window.matchMedia('(pointer: fine)').matches) focusEnd();
        send(chatId, { type: 'text', content, options: { ...replyOptions(), ...(markdown ? { markdown } : {}) } });
        sent();
    };
    const pick = (index: number) => {
        const command = suggestions[index];
        if (!command) return;
        if (command.takesText) { setDraft(chatId, `/${command.name} `); focusEnd(); }
        else void submit(`/${command.name}`);
    };
    const onKey = (event: KeyboardEvent) => {
        if (event.nativeEvent.isComposing || !(event.target instanceof HTMLElement) || !event.target.classList.contains('rich-editor')) return;
        const done = () => { event.preventDefault(); event.stopPropagation(); };
        if (suggestions.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { done(); setChoice((selected + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length); return; }
        if (suggestions.length && event.key === 'Tab') { done(); pick(selected); return; }
        if (mention && (event.key === 'Tab' || event.key === 'Enter') && !event.shiftKey) { done(); pickSasha(); return; }
        if (event.key === 'Escape' && reply) { clearReply(); return; }
        if (event.key !== 'Enter') return;
        if (event.ctrlKey || event.metaKey) { done(); void submit(); return; }
        // Inside a list, quote or code block Enter continues it, as in the writing page.
        const node = window.getSelection()?.anchorNode;
        const block = (node instanceof Element ? node : node?.parentElement)?.closest('li, blockquote, pre');
        if (block && event.target.contains(block)) return;
        if (event.shiftKey) { done(); document.execCommand('insertParagraph'); return; }
        // Enter sends with a keyboard; on phones it makes a new line, as people expect there.
        if (window.matchMedia('(pointer: fine)').matches) { done(); if (suggestions.length) pick(selected); else void submit(); }
    };
    const problem = error || recorder.error;

    return <footer className="chat-composer">
        {problem && <p className="chat-error" role="alert">{problem}<button type="button" aria-label="Dismiss" onClick={() => { setError(''); recorder.clearError(); }}><X size={15} /></button></p>}
        {!!suggestions.length && <div className="chat-commands" role="listbox" aria-label="Commands">{suggestions.map((command, index) => <button key={command.name} type="button" role="option" aria-selected={index === selected} onPointerDown={event => event.preventDefault()} onClick={() => pick(index)}><b>/{command.name}</b><span>{command.hint}</span></button>)}</div>}
        {mention && <div className="chat-commands" role="listbox" aria-label="Mention"><button type="button" role="option" aria-selected onPointerDown={event => event.preventDefault()} onClick={pickSasha}><b>@Sasha</b><span>Summaries, reminders, schedules and project work</span></button></div>}
        {reply && <div className="chat-replying"><div className="chat-quote"><b>{quoteOf(reply, me).sender}</b><span>{quoteOf(reply, me).text}</span></div><button type="button" className="chat-icon" aria-label="Cancel reply" onClick={clearReply}><X size={19} /></button></div>}
        {recorder.seconds !== null ? <div className="chat-compose-row chat-recording">
            <button type="button" className="chat-icon chat-danger" aria-label="Discard recording" onClick={recorder.cancel}><Trash2 size={21} /></button>
            <span className="chat-record-time" role="status"><i aria-hidden="true" />Recording {durationLabel(recorder.seconds)}</span>
            <button type="button" className="chat-send" aria-label="Send voice message" onClick={recorder.finish}><SendHorizontal size={20} /></button>
        </div> : <>
        {tools && <div className="chat-tools">
            <WritingFormatBar paletteAbove target={target} preview={preview} onTogglePreview={() => setPreview(shown => !shown)} disabled={false} />
            <i aria-hidden="true" />
            <button type="button" title="Send photos" aria-label="Send photos" onClick={() => photos.current?.click()}><ImageIcon size={16} /></button>
            <button type="button" title="Send a document" aria-label="Send a document" onClick={() => documents.current?.click()}><FileText size={16} /></button>
            <button type="button" title="Get text from screenshots" aria-label="Get text from screenshots" onClick={() => setPanel('screenshots')}><ScanText size={16} /></button>
            <VoiceTyping destination="your message" onInsert={append} />
            <i aria-hidden="true" />
            <button type="button" aria-pressed={!!split} title={split ? 'Join the columns' : 'Write in two columns'} onClick={() => { write(split ? foldSplit(text) : joinSplit(main, NEW_SPLIT)); setPreview(false); }}><Layout size={16} />Split</button>
            <button type="button" title="Add branches" onClick={() => setPanel('branch')}><GitBranch size={16} />Branch</button>
            <i aria-hidden="true" />
            <button type="button" title="Smaller message text" aria-label="Smaller message text" disabled={textSize <= 13} onClick={() => setTextSize(textSize - 1)}><small>A−</small></button>
            <button type="button" title="Larger message text" aria-label="Larger message text" disabled={textSize >= 22} onClick={() => setTextSize(textSize + 1)}>A+</button>
        </div>}
        <div className="chat-compose-row">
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
            <div className="chat-field" onKeyDownCapture={onKey} onFocusCapture={event => { if (event.target instanceof HTMLElement && event.target.classList.contains('rich-editor')) lastField.current = event.target; }}
                onPasteCapture={event => { const files = [...event.clipboardData.files]; if (files.length) { event.preventDefault(); event.stopPropagation(); addFiles(files); } }}>
                {preview ? empty ? <p className="chat-hint">Nothing to preview yet.</p> : <RichMessage value={text} /> : <>
                    <WritingDocument value={main} onChange={setMain} inputRef={field} fontSize={window.matchMedia('(pointer: fine)').matches ? textSize : Math.max(16, textSize)} readOnly={false} label="Message" placeholder={compact ? 'Message' : window.matchMedia('(max-width: 480px)').matches ? 'Message or @Sasha' : 'Message, @Sasha or / for commands'} />
                    {split && <div className="chat-columns">{(['A', 'B'] as const).map(side => <section key={side}>
                        <input aria-label={`Column ${side} heading`} maxLength={100} value={split[`heading${side}`]} onChange={event => setSplit({ [`heading${side}`]: event.target.value.replace(/[<>]/g, '') })} />
                        <RichTextBlock label={`Column ${side}`} placeholder={`Write column ${side}…`} value={split[`content${side}`]} readOnly={false} onChange={value => setSplit({ [`content${side}`]: value })} />
                    </section>)}</div>}
                </>}
            </div>
            {words > 0 && <span className="chat-words">{words} {words === 1 ? 'word' : 'words'}</span>}
            <button type="button" className="chat-icon" title={tools ? 'Hide writing tools' : 'Show writing tools'} aria-label="Writing tools" aria-expanded={tools} onPointerDown={event => event.preventDefault()} onClick={toggleTools}><Type size={20} /></button>
            {!empty ? <button type="button" className="chat-send" title="Send (Ctrl+Enter)" aria-label="Send" disabled={running} onPointerDown={event => event.preventDefault()} onClick={() => void submit()}><SendHorizontal size={20} /></button>
                : <button type="button" className="chat-send" aria-label="Record a voice message" onClick={() => void recorder.start()}><Mic size={21} /></button>}
        </div></>}
        {panel === 'branch' && <Dialog title="Add branches" close={() => setPanel(null)}><BranchForm action="Add to message" onInsert={block => { setMain(`${main.trim() ? `${main}\n` : ''}${block}\n`); setPreview(false); setPanel(null); }} /></Dialog>}
        {panel === 'screenshots' && <Suspense fallback={null}><WritingScreenshotImport place="message" close={() => setPanel(null)} insertText={append}
            addImages={images => { void Promise.all(images.map(async (image, index) => { const blob = await (await fetch(image)).blob(); return new File([blob], `Screenshot ${index + 1}.${blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg'}`, { type: blob.type }); })).then(addFiles).catch(() => setError('Could not send these screenshots.')); }} /></Suspense>}
    </footer>;
}
