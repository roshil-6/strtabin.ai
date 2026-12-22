import { useTour } from './lib/productTour';
import PageMetadata from './components/PageMetadata';
import { topicPaths } from './content/publicContent';
import AccountWorkspace from './components/AccountWorkspace';
import { BUILT_IN_AI_ENABLED } from './lib/featureFlags';
import { Suspense } from 'react';
import { lazyPage } from './lib/lazyPage';
import PageBoundary from './components/PageBoundary';
import ProjectPage from './components/ProjectPage';
import ProjectSync from './components/ProjectSync';
import McpInboxSync from './components/McpInboxSync';
import { Routes, Route, Navigate, useParams, useLocation } from 'react-router-dom';
import { AuthenticateWithRedirectCallback } from '@clerk/clerk-react';
const PersonalAssistant = lazyPage(() => import('./components/PersonalAssistant'));
const ProductTour = lazyPage(() => import('./components/ProductTour'));
/** Loads the guided tour only while it is running. */
function TourHost() { const active = useTour(state => state.active); return active ? <ProductTour /> : null; }
const ChatPage = lazyPage(() => import('./components/chat/ChatPage'));
const Dashboard = lazyPage(() => import('./components/Dashboard'));
const BillingPage = lazyPage(() => import('./components/BillingPage'));
const Canvas = lazyPage(() => import('./components/Canvas'));
const TimelineSection = lazyPage(() => import('./components/TimelineSection'));
const TimetablePage = lazyPage(() => import('./components/TimetablePage'));
const TodoSection = lazyPage(() => import('./components/TodoSection'));
const AIWorkspaceHome = lazyPage(() => import('./components/AIWorkspaceHome'));
const PersonalAIWorkspace = lazyPage(() => import('./components/PersonalAIWorkspace'));
const StrabView = lazyPage(() => import('./components/StrabView'));
const StrabHome = lazyPage(() => import('./components/StrabHome'));
const CalendarView = lazyPage(() => import('./components/CalendarView'));
const LandingPage = lazyPage(() => import('./components/LandingPage'));
const AuthPage = lazyPage(() => import('./components/AuthPage'));
const FeaturesPage = lazyPage(() => import('./components/FeaturesPage'));
const TopicPage = lazyPage(() => import('./components/TopicPage'));
const ConnectAIPage = lazyPage(() => import('./components/ConnectAIPage'));
const ReportsSelectPage = lazyPage(() => import('./components/ReportsSelectPage'));
const JoinGroupPage = lazyPage(() => import('./components/chat/JoinGroupPage'));
const ProfilePage = lazyPage(() => import('./components/ProfilePage'));
import PushAccountGuard from './components/PushAccountGuard';
import AuthGate from './components/AuthGate';
import UserSyncOnLoad from './components/UserSyncOnLoad';
const NotFoundPage = lazyPage(() => import('./components/NotFoundPage'));
import AppFrame from './components/AppFrame';
import GlobalModals from './components/GlobalModals';
const ProjectOverview = lazyPage(() => import('./components/ProjectOverview'));

function PersonalAIRedirect() {
  const { id } = useParams();
  const location = useLocation();
  return <Navigate to={id ? `/ai/${id}${location.search}` : '/dashboard'} replace state={location.state} />;
}
function CodeRedirect() {
  const { id } = useParams();
  const location = useLocation();
  return <Navigate to={id ? `/strategy/${id}` : '/dashboard'} replace state={location.state} />;
}
/** Marketing and sign-in pages have no app navigation around them. */
const PUBLIC_PATHS = new Set(['/', '/auth', '/auth/sign-up', '/features', '/sso-callback', ...topicPaths]);
function App() {
  const path = useLocation().pathname.replace(/(.)\/$/, '$1');

  return (
    <div className="min-h-[100dvh] w-full theme-page relative">
    <PageMetadata />
    <AccountWorkspace>
    <GlobalModals />
    <PushAccountGuard />
    <UserSyncOnLoad />
    <ProjectSync />
    <McpInboxSync />
    <Suspense fallback={<div role="status" aria-label="Opening workspace" className="min-h-[100dvh] theme-page flex items-center justify-center"><span className="h-6 w-6 rounded-full border-2 border-[var(--border)] border-t-[var(--primary)] motion-safe:animate-spin" /></div>}>
    <AppFrame publicPage={PUBLIC_PATHS.has(path)}>
    <Suspense fallback={null}><PersonalAssistant /><TourHost /></Suspense>
    <PageBoundary page={path}>
    <Suspense fallback={<div role="status" aria-label="Opening workspace" className="min-h-[100dvh] theme-page flex items-center justify-center"><span className="h-6 w-6 rounded-full border-2 border-[var(--border)] border-t-[var(--primary)] motion-safe:animate-spin" /></div>}>
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/auth" element={<AuthPage />} />
      <Route path="/auth/sign-up" element={<AuthPage />} />
      <Route path="/features" element={<FeaturesPage />} />
      {topicPaths.map(path => <Route key={path} path={path} element={<TopicPage />} />)}
      <Route path="/connect-ai" element={<ConnectAIPage />} />
      <Route path="/sso-callback" element={<AuthenticateWithRedirectCallback />} />
      <Route path="/chats/:chatId?" element={<AuthGate><ChatPage /></AuthGate>} />
      <Route path="/dashboard" element={<AuthGate><Dashboard /></AuthGate>} />
      <Route path="/billing" element={<AuthGate><BillingPage /></AuthGate>} />
      <Route path="/project/:id" element={<AuthGate><ProjectPage><ProjectOverview /></ProjectPage></AuthGate>} />
      <Route path="/flow-creator" element={<Navigate to="/dashboard" replace />} />
      <Route path="/folder-workflow/:folderId" element={<Navigate to="/dashboard" replace />} />
      <Route path="/strategy/:id" element={<AuthGate><ProjectPage><Canvas /></ProjectPage></AuthGate>} />
      <Route path="/canvas/:id" element={<AuthGate><ProjectPage><Canvas /></ProjectPage></AuthGate>} />
      <Route path="/timeline/:id" element={<AuthGate><ProjectPage><TimelineSection /></ProjectPage></AuthGate>} />
      <Route path="/todo/:id" element={<AuthGate><ProjectPage><TodoSection /></ProjectPage></AuthGate>} />
      <Route path="/calendar/:id" element={<AuthGate><ProjectPage><CalendarView /></ProjectPage></AuthGate>} />
      <Route path="/timetable" element={<AuthGate><TimetablePage /></AuthGate>} />
      <Route path="/timetable/:id" element={<AuthGate><ProjectPage><TimetablePage /></ProjectPage></AuthGate>} />
      <Route path="/calendar" element={<AuthGate><CalendarView /></AuthGate>} />
      <Route path="/reports" element={<AuthGate><ReportsSelectPage /></AuthGate>} />
      <Route path="/strab" element={BUILT_IN_AI_ENABLED ? <AuthGate><StrabHome /></AuthGate> : <PersonalAIRedirect />} />
      <Route path="/sasha" element={<AuthGate requireSignIn><span /></AuthGate>} />
      <Route path="/ai" element={<AuthGate><AIWorkspaceHome /></AuthGate>} />
      <Route path="/ai/:id" element={<AuthGate><ProjectPage><PersonalAIWorkspace /></ProjectPage></AuthGate>} />
      <Route path="/strab/:id" element={BUILT_IN_AI_ENABLED ? <AuthGate><ProjectPage><StrabView /></ProjectPage></AuthGate> : <PersonalAIRedirect />} />
      <Route path="/code/:id" element={<AuthGate><CodeRedirect /></AuthGate>} />
      {/* The Team section became group chats; old links open the chats. */}
      {['/workspace/:id', '/community', '/feed'].map(path => <Route key={path} path={path} element={<Navigate to="/chats" replace />} />)}
      <Route path="/join/:code" element={<AuthGate requireSignIn><JoinGroupPage /></AuthGate>} />
      <Route path="/profile/:username" element={<ProfilePage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
    </Suspense>
    </PageBoundary>
    </AppFrame>
    </Suspense>
    </AccountWorkspace>
    </div>
  );
}

export default App;
