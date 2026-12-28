import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { ArrowLeft, Loader2, StickyNote, Users } from 'lucide-react';
import { chatService, type Chat } from '../../services/chatService';
import { personName, useChats } from '../../store/useChats';
import ChatAvatar from './ChatAvatar';
import PeoplePicker from './PeoplePicker';

type Step = 'start' | 'section' | 'group';
const TITLES: Record<Step, string> = { start: 'New chat', section: 'New section', group: 'New group' };

export default function NewChat({ close }: { close: () => void }) {
    const navigate = useNavigate();
    const contacts = useChats(state => state.contacts);
    const [step, setStep] = useState<Step>('start');
    const [name, setName] = useState('');
    const [selected, setSelected] = useState<number[]>([]);
    const [emails, setEmails] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const run = async (work: (token: string | null) => Promise<void>) => {
        if (busy) return;
        setBusy(true); setError('');
        try { await work(await useChats.getState().token()); }
        catch (cause) { setError(cause instanceof Error ? cause.message : 'Something went wrong. Try again.'); }
        finally { setBusy(false); }
    };
    const open = (chat: Chat) => { useChats.getState().upsertChat(chat); close(); navigate(`/chats/${chat.id}`); };
    const go = (next: Step) => { setStep(next); setError(''); setName(''); setSelected([]); setEmails(''); };
    const invited = [...new Set(emails.split(/[\s,;]+/).map(item => item.trim().toLowerCase()).filter(Boolean))];
    const create = () => run(async token => {
        const wrong = invited.find(item => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item));
        if (step === 'group' && wrong) throw new Error(`“${wrong}” is not a valid email address.`);
        const { chat } = await chatService.createSection({ name: name.trim(), memberIds: selected, group: step === 'group' }, token);
        if (step === 'group') {
            // The group exists now, so a failed invitation is reported without creating it twice.
            const sent = await Promise.allSettled(invited.map(item => chatService.invite(chat.id, item, token)));
            const failed = invited.filter((_, index) => sent[index].status === 'rejected');
            if (failed.length) toast.error(`Could not invite ${failed.join(', ')}. Try again from the group’s info.`);
            else if (invited.length) toast.success(invited.length === 1 ? 'Invitation sent' : 'Invitations sent');
        }
        open(chat);
    });

    return <section className="chat-list" aria-label={TITLES[step]}>
        <header className="chat-list-head chat-sub-head">
            <button type="button" className="chat-icon" aria-label="Back" onClick={() => step === 'start' ? close() : go('start')}><ArrowLeft size={20} /></button><h1>{TITLES[step]}</h1>
        </header>
        <div className="chat-rows">
            {step === 'start' && <>
                <button type="button" className="chat-row chat-row-small" onClick={() => go('section')}><ChatAvatar name="S" kind="section" size={42} /><span className="chat-row-body"><strong>New section for yourself</strong><span className="chat-row-text">Private notes, ideas and files</span></span></button>
                <button type="button" className="chat-row chat-row-small" onClick={() => go('group')}><span className="chat-avatar" data-tone="action"><Users size={20} /></span><span className="chat-row-body"><strong>New group</strong><span className="chat-row-text">Chat and share projects with others</span></span></button>
                <h2 className="chat-section-label">People you know</h2>
                {contacts.map(person => <button key={person.id} type="button" className="chat-row chat-row-small" disabled={busy} onClick={() => void run(async token => open((await chatService.createDirectChat(person.id, token)).chat))}>
                    <ChatAvatar photo={person.avatar_url} name={personName(person)} size={42} /><span className="chat-row-body"><strong>{personName(person)}</strong></span></button>)}
                {!contacts.length && <p className="chat-empty">People appear here once you share a group with them.</p>}
            </>}
            {(step === 'section' || step === 'group') && <form className="chat-form" onSubmit={event => { event.preventDefault(); void create(); }}>
                <label>{step === 'section' ? 'Section name' : 'Group name'}<input autoFocus required maxLength={100} value={name} placeholder={step === 'section' ? 'For example, Quick ideas' : 'For example, Product launch'} onChange={event => setName(event.target.value)} /></label>
                {step === 'group' && <>
                    <label>Invite by email<input value={emails} placeholder="name@company.com, another@company.com" onChange={event => setEmails(event.target.value)} /></label>
                    <p className="chat-hint">They see the invitation in Stratabin after signing in with that email. You can also share an invite link from the group’s info.</p>
                    {!!contacts.length && <><h2 className="chat-section-label">People you know{selected.length ? ` (${selected.length})` : ''}</h2><PeoplePicker people={contacts} selected={selected} onChange={setSelected} /></>}</>}
                <button className="chat-primary" disabled={busy || !name.trim()}>{busy && <Loader2 size={16} className="animate-spin" />}{step === 'section' ? <><StickyNote size={16} />Create section</> : <><Users size={16} />Create group</>}</button>
            </form>}
            {error && <p className="chat-error" role="alert">{error}</p>}
        </div>
    </section>;
}
