import { useAuth } from '@clerk/clerk-react';
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { serverWarmup } from '../services/serverWarmup';
import { isGuestModeEnabled } from '../constants';

export default function AuthGate({ children, requireSignIn = false }: { children: React.ReactNode; requireSignIn?: boolean }) {
    const { isLoaded, isSignedIn } = useAuth();
    const navigate = useNavigate();

    const allowWithoutSignIn = !requireSignIn && isGuestModeEnabled();

    useEffect(() => {
        if (!isLoaded) return;
        if (isSignedIn || (!requireSignIn && isGuestModeEnabled())) {
            serverWarmup.start();
            return;
        }
        // An invite link continues after signing in.
        if (window.location.pathname.startsWith('/join/')) sessionStorage.setItem('stratabin-join', window.location.pathname);
        navigate('/auth', { replace: true });
    }, [isLoaded, isSignedIn, navigate, requireSignIn]);

    if (!isLoaded) {
        return (
            <div className="w-full h-[100dvh] theme-page flex items-center justify-center">
                <div className="flex flex-col items-center gap-6">
                    <div className="w-12 h-12 bg-transparent rounded-2xl flex items-center justify-center overflow-hidden  animate-pulse">
                        <img src="/stratabin-icon.svg" alt="Stratabin" className="w-full h-full object-contain" />
                    </div>
                    <div className="w-6 h-6 border-2 border-white/10 border-t-white rounded-full animate-spin" />
                </div>
            </div>
        );
    }

    if (isSignedIn || allowWithoutSignIn) {
        return <>{children}</>;
    }

    return (
        <div className="w-full h-[100dvh] theme-page flex items-center justify-center">
            <div className="w-8 h-8 border-2 border-white/10 border-t-white rounded-full animate-spin" />
        </div>
    );
}
