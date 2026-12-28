import { useEffect, useRef, useState } from 'react';
import { useAuth, useClerk } from '@clerk/clerk-react';
import toast from 'react-hot-toast';
import { Camera, KeyRound, Loader2, Trash2 } from 'lucide-react';
import { squarePhoto } from '../lib/profilePhoto';
import { workspaceService } from '../services/workspaceService';
import { personName, useChats } from '../store/useChats';
import ChatAvatar from './chat/ChatAvatar';
import Dialog from './Dialog';
import './ProfileDialog.css';

const BIO_LENGTH = 500;

/** Edit your own photo, name and bio. */
export default function ProfileDialog({ close }: { close: () => void }) {
    const { myself } = useChats();
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        if (myself) return;
        void useChats.getState().reload();
        const timer = setTimeout(() => setFailed(true), 8000);
        return () => clearTimeout(timer);
    }, [myself]);
    if (!myself) return <Dialog title="Your profile" close={close}><p className="profile-loading" role="status">{failed ? 'Your profile could not be loaded. Close this and try again.' : 'Loading your profile…'}</p></Dialog>;
    return <ProfileForm close={close} />;
}

function ProfileForm({ close }: { close: () => void }) {
    const myself = useChats(state => state.myself)!;
    const { getToken } = useAuth();
    const { openUserProfile } = useClerk();
    const [name, setName] = useState(myself.username || '');
    const [bio, setBio] = useState(myself.bio || '');
    /** A newly picked photo, null to remove the current one, or undefined to keep it. */
    const [photo, setPhoto] = useState<string | null>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const picker = useRef<HTMLInputElement>(null);
    const shown = photo === undefined ? myself.avatar_url : photo;

    const pick = async (file?: File) => {
        if (!file) return;
        setError('');
        try { setPhoto(await squarePhoto(file)); }
        catch (cause) { setError(cause instanceof Error ? cause.message : 'This photo could not be opened.'); }
    };
    const save = async () => {
        if (busy) return;
        setBusy(true); setError('');
        try {
            const token = await getToken();
            if (photo !== undefined) {
                useChats.getState().updatePerson((await workspaceService.setPhoto(photo, token)).person);
                setPhoto(undefined);
            }
            const changes = { ...(name.trim() !== (myself.username || '') ? { displayName: name.trim() } : {}), ...(bio.trim() !== (myself.bio || '') ? { bio: bio.trim() } : {}) };
            if (Object.keys(changes).length) useChats.getState().updatePerson((await workspaceService.updateProfile(changes, token)).person);
            toast.success('Profile saved');
            close();
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save your profile. Try again.'); setBusy(false); }
    };

    return <Dialog title="Your profile" close={close} busy={busy}><form className="dialog-form profile-form" onSubmit={event => { event.preventDefault(); void save(); }}>
        <div className="profile-photo">
            <button type="button" className="profile-photo-pick" aria-label={shown ? 'Change photo' : 'Add a photo'} disabled={busy} onClick={() => picker.current?.click()}>
                <ChatAvatar photo={shown} name={name || personName(myself)} size={104} /><i><Camera size={18} /></i></button>
            <div>
                <button type="button" className="chat-text-button" disabled={busy} onClick={() => picker.current?.click()}><Camera size={16} />{shown ? 'Change photo' : 'Add a photo'}</button>
                {shown && <button type="button" className="chat-text-button chat-danger" disabled={busy} onClick={() => setPhoto(null)}><Trash2 size={16} />Remove photo</button>}
            </div>
            <input ref={picker} type="file" accept="image/*" hidden onChange={event => { void pick(event.target.files?.[0]); event.target.value = ''; }} />
        </div>
        <label>Name<input value={name} maxLength={60} autoComplete="name" required onChange={event => setName(event.target.value)} /></label>
        <label><span className="profile-label">Bio<small>{bio.length}/{BIO_LENGTH}</small></span>
            <textarea value={bio} maxLength={BIO_LENGTH} rows={4} placeholder="A few words about you or your work" onChange={event => setBio(event.target.value)} /></label>
        <p className="dialog-muted">People in your chats see your photo, name and bio. They also appear on your profile page.</p>
        {error && <p className="dialog-error" role="alert">{error}</p>}
        <footer>
            <button type="button" className="profile-account" disabled={busy} onClick={() => { close(); openUserProfile(); }}><KeyRound size={15} />Password and email</button>
            <button type="button" disabled={busy} onClick={close}>Cancel</button>
            <button className="dialog-primary" disabled={busy || !name.trim()} aria-busy={busy}>{busy && <Loader2 size={16} className="animate-spin" />}Save</button>
        </footer>
    </form></Dialog>;
}
