import { useEffect, useRef, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth, useUser } from '@clerk/clerk-react';
import { CalendarDays, FolderKanban, MessageCircle, Moon, PanelLeftOpen, Sparkles, Sun, UserRound } from 'lucide-react';
import { isGuestModeEnabled } from '../constants';
import { useTheme } from '../context/useTheme';
import { projectIdFromPath } from '../lib/productTour';
import { chatForProject, personName, useChats } from '../store/useChats';
import ChatAvatar from './chat/ChatAvatar';
import ChatThread from './chat/ChatThread';
import ProfileDialog from './ProfileDialog';
import '../styles/chat.css';

const SECTIONS = [
    { path: '/chats', label: 'Chats', icon: MessageCircle },
    { path: '/dashboard', label: 'Projects', icon: FolderKanban },
    { path: '/calendar', label: 'Calendar', icon: CalendarDays },
    { path: '/sasha', label: 'Sasha', icon: Sparkles },
];

/** The app's shell: navigation on every page, and the chat beside any open project. */
export default function AppFrame({ publicPage, children }: { publicPage: boolean; children: ReactNode }) {
    const { isSignedIn, getToken } = useAuth();
    const { user } = useUser();
    const { resolved, setTheme } = useTheme();
    const { pathname } = useLocation();
    const navigate = useNavigate();
    const { chats, dock, dockOpen, myself, editingProfile, setEditingProfile } = useChats();
    const framed = !publicPage && (!!isSignedIn || isGuestModeEnabled());

    // Clerk may hand out a new getToken function; that must not reconnect the live chat.
    const tokenRef = useRef(getToken);
    useEffect(() => { tokenRef.current = getToken; }, [getToken]);
    useEffect(() => {
        if (!isSignedIn) return;
        return useChats.getState().connect(() => tokenRef.current());
    }, [isSignedIn]);

    useEffect(() => {
        const invite = isSignedIn && sessionStorage.getItem('stratabin-join');
        if (!invite) return;
        sessionStorage.removeItem('stratabin-join');
        navigate(invite, { replace: true });
    }, [isSignedIn, navigate]);

    const unread = chats.reduce((sum, chat) => sum + (chat.unread || 0), 0);
    useEffect(() => {
        if (!framed) return;
        // Pages set their own titles; only add or refresh the count in front.
        const apply = () => {
            const plain = document.title.replace(/^\(\d+\+?\) /, '');
            const next = unread ? `(${unread > 99 ? '99+' : unread}) ${plain}` : plain;
            if (document.title !== next) document.title = next;
        };
        apply();
        const observer = new MutationObserver(apply);
        observer.observe(document.head, { childList: true, subtree: true, characterData: true });
        return () => observer.disconnect();
    }, [unread, framed]);

    const project = framed ? projectIdFromPath(pathname) : null;
    const chat = project && isSignedIn ? chatForProject(chats, dock, decodeURIComponent(project)) : undefined;
    const section = project ? '' : SECTIONS.find(item => pathname === item.path || pathname.startsWith(`${item.path}/`))?.path;
    const tabs = framed && !project && !/^\/chats\/./.test(pathname) && pathname !== '/sasha';
    const count = unread > 0 && <b className="chat-unread" aria-label={`${unread} unread messages`}>{unread > 99 ? '99+' : unread}</b>;
    const links = SECTIONS.map(({ path, label, icon: Icon }) => <button key={path} type="button" title={label} aria-label={label} aria-current={(section === path || (path === '/chats' && project)) ? 'page' : undefined} onClick={() => navigate(path)}>
        <span><Icon size={23} strokeWidth={section === path ? 2.3 : 1.9} />{path === '/chats' && count}</span><small>{label}</small></button>);

    return <div className="app-frame" data-rail={framed || undefined} data-tabs={tabs || undefined} data-dock={chat ? (dockOpen ? 'open' : 'closed') : undefined}>
        {framed && <nav className="app-rail" aria-label="Main">
            <img src="/stratabin-icon.svg" alt="Stratabin" width={34} height={34} />
            {links}
            <span className="app-rail-gap" />
            <button type="button" title={resolved === 'dark' ? 'Light theme' : 'Dark theme'} aria-label={resolved === 'dark' ? 'Use light theme' : 'Use dark theme'} onClick={() => setTheme(resolved === 'dark' ? 'light' : 'dark')}><span>{resolved === 'dark' ? <Sun size={21} /> : <Moon size={21} />}</span></button>
            <button type="button" title={isSignedIn ? 'Your profile' : 'Sign in'} aria-label={isSignedIn ? 'Your profile' : 'Sign in'} onClick={() => isSignedIn ? setEditingProfile(true) : navigate('/auth')}>{myself?.avatar_url ? <ChatAvatar photo={myself.avatar_url} name={personName(myself)} size={32} /> : user?.imageUrl ? <img className="app-rail-face" src={user.imageUrl} alt="" /> : <span><UserRound size={21} /></span>}</button>
        </nav>}
        {chat && dockOpen && <aside className="app-dock" aria-label="Project chat"><ChatThread key={chat.id} chatId={chat.id} docked /></aside>}
        {chat && !dockOpen && <button type="button" className="app-dock-open" title="Show chat" aria-label="Show chat" onClick={() => useChats.getState().setDockOpen(true)}><PanelLeftOpen size={19} />{!!chat.unread && <b className="chat-unread">{chat.unread}</b>}</button>}
        {isSignedIn && editingProfile && <ProfileDialog close={() => setEditingProfile(false)} />}
        <div className="app-main">{children}</div>
        {tabs && <nav className="app-tabs" aria-label="Main">{links}</nav>}
    </div>;
}
