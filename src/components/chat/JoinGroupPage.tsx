import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '@clerk/clerk-react';
import { Loader2 } from 'lucide-react';
import { chatService } from '../../services/chatService';
import { useChats } from '../../store/useChats';
import ChatAvatar from './ChatAvatar';

/** Opened from a group's invite link. */
export default function JoinGroupPage() {
    const { code = '' } = useParams();
    const navigate = useNavigate();
    const { getToken } = useAuth();
    const [group, setGroup] = useState<{ name: string; people: number } | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        let active = true;
        document.title = 'Join a group | Stratabin';
        void getToken().then(token => chatService.previewInvite(code, token)).then(found => { if (active) setGroup(found); })
            .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Could not open this invite link.'); });
        return () => { active = false; };
    }, [code, getToken]);

    const join = async () => {
        if (busy) return;
        setBusy(true); setError('');
        try {
            const { chatId } = await chatService.joinByCode(code, await getToken());
            await useChats.getState().reload();
            navigate(`/chats/${chatId}`, { replace: true });
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not join this group.'); setBusy(false); }
    };

    return <main className="chat-join"><section>
        {group ? <>
            <ChatAvatar name={group.name} kind="group" size={84} />
            <h1>{group.name}</h1>
            <p>{group.people} {group.people === 1 ? 'person' : 'people'} in this group. You’ll see its messages and shared projects.</p>
            <button type="button" className="chat-primary" disabled={busy} onClick={() => void join()}>{busy && <Loader2 size={16} className="animate-spin" />}Join group</button>
        </> : !error && <p role="status">Opening the invite…</p>}
        {error && <p className="chat-error" role="alert">{error}</p>}
        <button type="button" className="chat-text-button" onClick={() => navigate('/chats')}>Go to your chats</button>
    </section></main>;
}
