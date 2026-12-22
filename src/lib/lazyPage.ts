import { lazy, type ComponentType } from 'react';

const RELOAD_KEY = 'stratabin-section-reload';
const RELOAD_GAP = 30_000;

/** One automatic reload at a time, so a section that is really broken cannot loop. */
export function mayReload(last: number, now: number) {
    return !last || now - last > RELOAD_GAP;
}

/** After an update, an open tab still points at the old files. Reload it once, only when the site answers. */
async function reloadForNewVersion() {
    let last = 0;
    try { last = Number(sessionStorage.getItem(RELOAD_KEY)) || 0; } catch { return false; }
    if (!mayReload(last, Date.now())) return false;
    try { if (!(await fetch('/', { cache: 'no-store' })).ok) return false; } catch { return false; }
    try { sessionStorage.setItem(RELOAD_KEY, String(Date.now())); } catch { return false; }
    window.location.reload();
    return true;
}

/** `lazy`, but a section whose file fails to load is retried instead of crashing the app. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
    return lazy(() => load().catch(async () => {
        await new Promise(resolve => setTimeout(resolve, 600));
        try { return await load(); }
        catch (error) {
            if (await reloadForNewVersion()) return new Promise<{ default: T }>(() => {});
            throw error;
        }
    }));
}
