import { useEffect, useRef, useState } from 'react';
import { Bell, CalendarPlus, CheckSquare, ListChecks, MessageCircle, Sparkles } from 'lucide-react';
import { sashaBridge } from '../../lib/sashaBridge';
import { useChatSasha } from '../../store/useChatSasha';

/** The Sasha button at the top of a chat. */
export default function AskSasha({ chatId, unread, onWrite }: { chatId: number; unread: number; onWrite: (text: string) => void }) {
    const [open, setOpen] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    const asking = useChatSasha(state => state.asking[chatId]);
    const { ask } = useChatSasha.getState();
    useEffect(() => {
        if (!open) return;
        const close = (event: Event) => { if (event instanceof KeyboardEvent ? event.key === 'Escape' : !root.current?.contains(event.target as Node)) setOpen(false); };
        document.addEventListener('pointerdown', close); document.addEventListener('keydown', close);
        return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
    }, [open]);
    const pick = (work: () => void) => () => { setOpen(false); work(); };
    const left = open ? sashaBridge.current?.remaining() : null;
    return <div ref={root} className="chat-ask">
        <button type="button" className="chat-ask-open" title="Ask Sasha" aria-label="Ask Sasha" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}><Sparkles size={18} /><span>Ask Sasha</span></button>
        {open && <div className="chat-menu" role="menu">
            {unread > 0 && <button type="button" role="menuitem" disabled={asking} onClick={pick(() => void ask(chatId, { ask: 'Catch me up on the messages marked (new).', unread }))}><MessageCircle size={18} />Catch me up</button>}
            <button type="button" role="menuitem" disabled={asking} onClick={pick(() => void ask(chatId, { ask: 'Summarise this chat.' }))}><ListChecks size={18} />Summarise this chat</button>
            <button type="button" role="menuitem" disabled={asking} onClick={pick(() => void ask(chatId, { ask: 'Find the action items in this chat and add them as tasks.' }))}><CheckSquare size={18} />Turn into tasks</button>
            <button type="button" role="menuitem" onClick={pick(() => onWrite('@Sasha remind me to '))}><Bell size={18} />Set a reminder</button>
            <button type="button" role="menuitem" onClick={pick(() => onWrite('@Sasha schedule '))}><CalendarPlus size={18} />Schedule work</button>
            <button type="button" role="menuitem" onClick={pick(() => onWrite('@Sasha '))}><Sparkles size={18} />Ask anything</button>
            {left && <p>{left.left} of {left.limit} questions left</p>}
        </div>}
    </div>;
}
