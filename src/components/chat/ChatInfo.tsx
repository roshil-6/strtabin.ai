import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { FolderPlus, Link2, Loader2, LogOut, Mail, Pencil, ShieldCheck, ShieldOff, Trash2, UserPlus, X } from 'lucide-react';
import Dialog from '../Dialog';
import useModalStore from '../../store/useModalStore';
import { chatService, type Chat, type ChatPeople } from '../../services/chatService';
import { chatTitle, isPrivateChat, personName, useChats } from '../../store/useChats';
import ChatAvatar from './ChatAvatar';
import PeoplePicker from './PeoplePicker';

export default function ChatInfo({ chat, close, addProject }: { chat: Chat; close: () => void; addProject: () => void }) {
    const navigate = useNavigate();
    const { contacts, me } = useChats();
    const [name, setName] = useState(chat.name || '');
    const [adding, setAdding] = useState(false);
    const [selected, setSelected] = useState<number[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [people, setPeople] = useState<ChatPeople | null>(null);
    const [email, setEmail] = useState('');
    const loadPeople = useCallback(async () => {
        try { setPeople(await chatService.getPeople(chat.id, await useChats.getState().token())); }
        catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load the people in this chat.'); }
    }, [chat.id]);
    // Roles and invitations live outside the chat list, so read them when the panel opens or people change.
    useEffect(() => { void loadPeople(); }, [loadPeople, chat.participants?.length]);
    const copyLink = () => void run(async token => {
        const { code } = await chatService.getInviteCode(chat.id, token);
        const link = `${window.location.origin}/join/${code}`;
        try { await navigator.clipboard.writeText(link); toast.success('Invite link copied'); }
        catch { await useModalStore.getState().prompt('Copy this invite link', link); }
    });
    const alone = isPrivateChat(chat), group = chat.type === 'group', last = group && (chat.participants?.length || 0) <= 1;
    const run = async (work: (token: string | null) => Promise<void>) => {
        if (busy) return;
        setBusy(true); setError('');
        try { await work(await useChats.getState().token()); }
        catch (cause) { setError(cause instanceof Error ? cause.message : 'That did not work. Try again.'); }
        finally { setBusy(false); }
    };
    const update = (updated: Chat) => useChats.getState().upsertChat(updated);
    const leave = async () => {
        // The confirmation opens behind a modal dialog, so close this one first.
        close();
        const owner = people?.ownerId === me;
        if (!await useModalStore.getState().confirm(last ? 'Delete this chat and all its messages? This cannot be undone. Connected projects stay.' : `Leave “${chatTitle(chat)}”? You will lose its messages and shared projects.${owner ? ' Someone else becomes the owner, and the shared projects follow their plan.' : ''}`)) return;
        try {
            await chatService.leaveChat(chat.id, await useChats.getState().token());
            useChats.getState().removeChat(chat.id);
            navigate('/chats', { replace: true });
        } catch (cause) { toast.error(cause instanceof Error ? cause.message : 'Could not leave this chat.'); }
    };
    const remove = async (id: number, who: string) => {
        // The confirmation opens behind a modal dialog, so close this one first.
        close();
        if (!await useModalStore.getState().confirm(`Remove ${who} from “${chatTitle(chat)}”? They lose access to its messages and shared projects, and the current invite link stops working.`)) return;
        try { update((await chatService.removeMember(chat.id, id, await useChats.getState().token())).chat); }
        catch (cause) { toast.error(cause instanceof Error ? cause.message : 'Could not remove this person.'); }
    };
    const others = contacts.filter(person => !chat.participants?.some(item => item.id === person.id));
    return <Dialog title={group ? 'Chat info' : 'Contact info'} close={close} busy={busy}><div className="chat-info">
        <div className="chat-info-top"><ChatAvatar photo={chat.otherUser?.avatar_url} name={chatTitle(chat)} kind={!group ? 'person' : alone ? 'section' : 'group'} size={84} /><strong>{chatTitle(chat)}</strong>
            <span>{alone ? 'Only you can see this chat' : group ? `${chat.participants?.length} ${last ? 'person' : 'people'}` : chat.otherUser?.email}</span>{!group && chat.otherUser?.bio && <p className="chat-bio">{chat.otherUser.bio}</p>}</div>
        {group && <form className="chat-inline-form" onSubmit={event => { event.preventDefault(); void run(async token => update((await chatService.renameChat(chat.id, name.trim(), token)).chat)); }}>
            <label>Name<input required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
            <button className="chat-text-button" disabled={busy || !name.trim() || name.trim() === chat.name}><Pencil size={15} />Rename</button>
        </form>}
        <h3 className="chat-section-label">Projects</h3>
        {(chat.projects || []).map(project => <div key={project.ref} className="chat-row chat-row-small"><ChatAvatar name={project.title} kind="project" size={38} /><span className="chat-row-body"><strong>{project.title}</strong></span>
            <button type="button" className="chat-icon" title="Disconnect" aria-label={`Disconnect ${project.title}`} disabled={busy} onClick={() => void run(async token => update((await chatService.unlinkProject(chat.id, project.ref, token)).chat))}><X size={17} /></button></div>)}
        {people?.plan?.trial && people.plan.trialEndsAt && <p className="chat-hint">{people.plan.expired ? 'The free 24-hour trial for shared projects has ended. They are now read-only; chatting stays free.' : `Free trial: everyone can edit the shared project until ${new Date(people.plan.trialEndsAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.`}</p>}
        <button type="button" className="chat-text-button" onClick={addProject}><FolderPlus size={16} />Add a project</button>
        {group && <>
            <h3 className="chat-section-label">People</h3>
            {(chat.participants || []).map(person => {
                const admin = !alone && !!people?.admins.includes(person.id), owner = !alone && person.id === people?.ownerId;
                const manage = people?.admin && !owner && person.id !== me;
                return <div key={person.id} className="chat-row chat-row-small"><ChatAvatar photo={person.avatar_url} name={personName(person)} size={38} /><span className="chat-row-body"><strong>{person.id === me ? 'You' : personName(person)}</strong>{person.bio && <span className="chat-row-text">{person.bio}</span>}</span>
                    {admin && <span className="chat-role">Admin</span>}
                    {manage && <span className="chat-person-actions">
                        <button type="button" className="chat-icon" title={admin ? 'Remove as admin' : 'Make admin'} aria-label={`${admin ? 'Remove as admin' : 'Make admin'}: ${personName(person)}`} disabled={busy} onClick={() => void run(async token => { await chatService.setAdmin(chat.id, person.id, !admin, token); await loadPeople(); })}>{admin ? <ShieldOff size={17} /> : <ShieldCheck size={17} />}</button>
                        <button type="button" className="chat-icon" title="Remove from group" aria-label={`Remove ${personName(person)} from the group`} disabled={busy} onClick={() => void remove(person.id, personName(person))}><X size={17} /></button>
                    </span>}</div>;
            })}
            {people?.invitations.map(invite => <div key={invite.id} className="chat-row chat-row-small"><span className="chat-avatar" data-tone="action"><Mail size={17} /></span><span className="chat-row-body"><strong>{invite.invitee_email || invite.invitee_username}</strong><span className="chat-row-text">Invited</span></span>
                <button type="button" className="chat-icon" title="Cancel invitation" aria-label={`Cancel the invitation for ${invite.invitee_email || invite.invitee_username}`} disabled={busy} onClick={() => void run(async token => { await chatService.cancelInvitation(chat.id, invite.id, token); await loadPeople(); })}><X size={17} /></button></div>)}
            {people?.admin && (adding ? <>
                <form className="chat-inline-form" onSubmit={event => { event.preventDefault(); void run(async token => { await chatService.invite(chat.id, email.trim(), token); setEmail(''); await loadPeople(); toast.success('Invitation sent'); }); }}>
                    <label>Invite by email<input type="email" required value={email} placeholder="name@company.com" onChange={event => setEmail(event.target.value)} /></label><button className="chat-text-button" disabled={busy || !email.trim()}><Mail size={15} />Invite</button></form>
                <p className="chat-hint">They see the invitation in Stratabin after signing in with that email.</p>
                <button type="button" className="chat-text-button" disabled={busy} onClick={copyLink}><Link2 size={16} />Copy invite link</button>
                {!!others.length && <><h3 className="chat-section-label">People you know</h3><PeoplePicker people={others} selected={selected} onChange={setSelected} /><button type="button" className="chat-primary" disabled={busy || !selected.length} onClick={() => void run(async token => { update((await chatService.addMembers(chat.id, selected, token)).chat); setAdding(false); setSelected([]); })}>{busy && <Loader2 size={16} className="animate-spin" />}Add {selected.length || ''} {selected.length === 1 ? 'person' : 'people'}</button></>}</>
                : <button type="button" className="chat-text-button" onClick={() => setAdding(true)}><UserPlus size={16} />Add people</button>)}
        </>}
        {error && <p className="chat-error" role="alert">{error}</p>}
        {group && <button type="button" className="chat-text-button chat-danger" disabled={busy} onClick={() => void leave()}>{last ? <><Trash2 size={16} />Delete chat</> : <><LogOut size={16} />Leave group</>}</button>}
    </div></Dialog>;
}
