import { useAccountTransition } from '../store/useAccountTransition';
import toast from 'react-hot-toast';
import { useLocation } from 'react-router-dom';
import useModalStore from '../store/useModalStore';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useAuth, useClerk } from '@clerk/clerk-react';
import useStore, { type CanvasData } from '../store/useStore';
import { isTeamProject, withoutTeamProjects } from '../lib/projectVisibility';
import { useTimetables } from '../store/useTimetables';
import { accountKey, currentAccount, selectAccount } from '../lib/accountStorage';
import { API_BASE_URL, STORAGE_KEY, LEGACY_STORAGE_KEY, GUEST_DATA_BACKUP_KEY } from '../constants';
import { NotificationManager } from '../services/NotificationManager';

type Snapshot = { workspace:Record<string,unknown>; tables:ReturnType<typeof useTimetables.getState>['tables'] };
function workspaceData(state=useStore.getState()) {
    const data=Object.fromEntries(Object.entries(state).filter(([,value])=>typeof value!=='function'));
    // Team projects are saved in their team workspace; copying them here made them show up as personal projects.
    return {...data,canvases:withoutTeamProjects(state.canvases||{})} as Record<string,unknown>;
}
function snapshot():Snapshot {return {workspace:workspaceData(),tables:useTimetables.getState().tables};}
function applySnapshot(data:Snapshot) {
    const initial=workspaceData(useStore.getInitialState());
    const safe=Object.fromEntries(Object.keys(initial).map(key=>[key,data.workspace[key] ?? initial[key]]));
    // Keep team projects already open on this device (they may hold edits still syncing to the team).
    const localTeam=Object.fromEntries(Object.entries(useStore.getState().canvases).filter(([,canvas])=>isTeamProject(canvas)));
    const cloudCanvases=withoutTeamProjects((safe.canvases||{}) as Record<string,CanvasData>);
    useStore.setState({...safe,canvases:{...cloudCanvases,...localTeam}}); useTimetables.setState({tables:data.tables});
}
// Key-order independent fingerprint, so identical content from another device never counts as a conflict.
function stable(value:unknown):string {
    if(Array.isArray(value))return `[${value.map(stable).join(',')}]`;
    if(value&&typeof value==='object')return `{${Object.keys(value).sort().filter(key=>(value as Record<string,unknown>)[key]!==undefined).map(key=>`${JSON.stringify(key)}:${stable((value as Record<string,unknown>)[key])}`).join(',')}}`;
    return JSON.stringify(value)??'null';
}
function fingerprint(data:Snapshot) {
    const text=stable(data);let hash=2166136261;
    for(let i=0;i<text.length;i++){hash^=text.charCodeAt(i);hash=Math.imul(hash,16777619);}
    return `${text.length}:${(hash>>>0).toString(36)}`;
}
function exportCopy(value:unknown, filename:string) {
    const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}

/** Resolve identity before hydrating or rendering any workspace data. */
export default function AccountWorkspace({children}:{children:ReactNode}) {
    const {isLoaded,userId,getToken}=useAuth();
    const {pathname}=useLocation();
    const signingOut=useAccountTransition(state=>state.signingOut);
    const publicPage=['/','/auth','/auth/sign-up','/features','/sso-callback'].includes(pathname);
    const {signOut}=useClerk();
    const tokenRef=useRef(getToken);
    useEffect(()=>{tokenRef.current=getToken;},[getToken]);
    const owner=isLoaded?(userId || 'guest'):null;
    const initialOwner=useRef<string|null>(null);
    const [result,setResult]=useState<{owner:string;ready:boolean;error:string}>({owner:'',ready:false,error:''});
    const [saveStatus,setSaveStatus]=useState('');
    const [conflict,setConflict]=useState<{local:Snapshot;cloud:Snapshot;revision:number}|null>(null);
    const [legacy,setLegacy]=useState(false);
    const [noticeDismissed,setNoticeDismissed]=useState(false);
    const [dismissedError,setDismissedError]=useState('');
    const saveError=saveStatus && saveStatus!=='Saved to your account' && saveStatus!=='Saving your workspace…' ? saveStatus : '';
    // Routine “Saving…/Saved” messages would cover page buttons; only problems interrupt.
    const showNotice=(!noticeDismissed && legacy) || (!!saveError && saveError!==dismissedError);
    const retry=useRef<()=>void>(()=>{});
    useEffect(()=>{
        if(!owner)return;
        if(initialOwner.current && initialOwner.current!==owner) {
            // Terminate all stale requests, chat sockets, editors and speech sessions.
            useModalStore.getState().resolveConfirm(false); useModalStore.getState().resolvePrompt(null);
            selectAccount(null); NotificationManager.cancelAllNotifications(); window.location.reload();return;
        }
        initialOwner.current=owner;
        let stopped=false, timer:ReturnType<typeof setTimeout>|undefined, running=false;
        const abort=new AbortController();
        const unsubs:Array<()=>void>=[];
        // base = fingerprint of the copy last synced with the cloud; lets us tell real edits from no-op saves.
        let revision=0, dirty=false, base='';
        const metaKey=accountKey(owner,'cloud-meta');
        const active=()=>!stopped&&currentAccount()===owner;
        const meta=()=>localStorage.setItem(metaKey,JSON.stringify({revision,dirty,base}));
        const request=async(method='GET',data?:unknown)=>{
            const token=await tokenRef.current();
            if(!active()||!token)throw new Error('Account changed. Reload to continue.');
            const claims=JSON.parse(atob(token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));
            if(claims.sub!==owner)throw new Error('Account changed. Reload to continue.');
            const response=await fetch(`${API_BASE_URL}/api/personal-workspace`,{method,headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.any([abort.signal,AbortSignal.timeout(30000)])});
            const body=await response.json().catch(()=>({}));
            if(!response.ok)throw new Error(body.error||'Cloud workspace is unavailable. Retry after the backend is deployed.');
            return body as {revision:number;snapshot:Snapshot|null};
        };
        const save=async()=>{
            if(!active()||!dirty||running||owner==='guest')return;
            running=true;const copy=snapshot();const serialized=JSON.stringify(copy);const print=fingerprint(copy);
            // UI-only store updates mark the workspace dirty; skip the upload when nothing synced actually changed.
            if(print===base){dirty=false;meta();running=false;return;}
            setSaveStatus('Saving your workspace…');
            try {
                const response=await request('PUT',{revision,snapshot:copy});if(!active())return;
                revision=response.revision;base=print;dirty=JSON.stringify(snapshot())!==serialized;meta();
                setSaveStatus(dirty?'Saving your workspace…':'Saved to your account');
                if(dirty)timer=setTimeout(()=>void save(),800);
            } catch(error){if(active())setSaveStatus(error instanceof Error?error.message:'Cloud save failed; your local copy is retained.');}
            finally{running=false;}
        };
        retry.current=()=>{void save();};
        const changed=()=>{
            if(!active()||owner==='guest')return;
            dirty=true;
            try{meta();}catch{setSaveStatus('Browser storage is full. Keep this tab open until cloud saving finishes.');}
            clearTimeout(timer);timer=setTimeout(()=>void save(),1000);
        };
        const beforeUnload=(event:BeforeUnloadEvent)=>{if(dirty){event.preventDefault();event.returnValue='';}};
        const online=()=>{void save();};
        void (async()=>{
            try {
                selectAccount(null);
                useStore.setState(useStore.getInitialState(),true);
                useTimetables.setState(useTimetables.getInitialState(),true);
                selectAccount(owner);
                await useStore.persist.rehydrate();await useTimetables.persist.rehydrate();
                if(!active())return;
                setLegacy([STORAGE_KEY,LEGACY_STORAGE_KEY,GUEST_DATA_BACKUP_KEY,'stratabin-timetables-v1'].some(key=>!!localStorage.getItem(key)));
                if(owner!=='guest') {
                    const previous=JSON.parse(localStorage.getItem(metaKey)||'{}');
                    revision=Number(previous.revision)||0;dirty=previous.dirty===true;base=typeof previous.base==='string'?previous.base:'';
                    const cloud=await request();if(!active())return;
                    const local=fingerprint(snapshot()), remote=cloud.snapshot?fingerprint(cloud.snapshot):'';
                    if(dirty&&cloud.snapshot) {
                        // Only a true conflict when both copies changed since the last sync and they differ.
                        if(local===remote||local===base)dirty=false;
                        else if(remote===base||cloud.revision===revision)dirty=true;
                        else {
                            setConflict({local:snapshot(),cloud:cloud.snapshot,revision:cloud.revision});
                            setResult({owner,ready:false,error:'This account was edited on another device while this device also had unsaved changes. Choose which copy to keep.'});return;
                        }
                    }
                    if(cloud.snapshot&&!dirty){applySnapshot(cloud.snapshot);base=remote;}
                    else if(!cloud.snapshot&&!dirty)base=local;
                    revision=cloud.revision;meta();
                }
                unsubs.push(useStore.subscribe(changed),useTimetables.subscribe(changed));
                window.addEventListener('beforeunload',beforeUnload);window.addEventListener('online',online);
                setConflict(null);setResult({owner,ready:true,error:''});
                useStore.getState().checkNotifications();
                if(dirty)void save();
            }catch(error){if(active())setResult({owner,ready:false,error:error instanceof Error?error.message:'Could not open your private workspace.'});}
        })();
        return ()=>{stopped=true;abort.abort();clearTimeout(timer);unsubs.forEach(unsub=>unsub());window.removeEventListener('beforeunload',beforeUnload);window.removeEventListener('online',online);};
    },[owner]);
    if(signingOut||!owner||result.owner!==owner)return <div className="theme-page min-h-screen grid place-items-center" role="status" aria-label="Switching account"><span className="h-6 w-6 rounded-full border-2 border-[var(--border)] border-t-[var(--primary)] motion-safe:animate-spin" /></div>;
    if(!result.ready) {
        const failed=result.owner===owner&&!!result.error;
        // A spinner (not text) while loading, so no message flashes on a normal fast open.
        if(!failed)return <div className="theme-page min-h-screen grid place-items-center" role="status" aria-label="Opening your private workspace"><span className="h-6 w-6 rounded-full border-2 border-[var(--border)] border-t-[var(--primary)] motion-safe:animate-spin" /></div>;
        const button='rounded-lg border border-[var(--border)] px-4 py-2 text-sm hover:bg-[var(--accent-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--primary)]';
        return <main className="theme-page min-h-screen flex items-center justify-center p-8"><div className="max-w-xl space-y-5" role="status">
            <p>{result.error}</p>
            {conflict&&<div className="flex flex-wrap gap-2">
                <button className={button} onClick={()=>exportCopy(conflict.local,'stratabin-device-backup.json')}>Export this device’s copy</button>
                <button className={button} onClick={()=>{
                    localStorage.setItem(accountKey(owner,'cloud-meta'),JSON.stringify({revision:conflict.revision,dirty:true,base:fingerprint(conflict.cloud)}));
                    window.location.reload();
                }}>Keep this device’s copy</button>
                <button className={`${button} border-[var(--primary)] text-[var(--primary)]`} onClick={()=>{
                    localStorage.setItem(accountKey(owner,'conflict-backup'),JSON.stringify(conflict.local));
                    localStorage.setItem(accountKey(owner,'cloud-meta'),JSON.stringify({revision:conflict.revision,dirty:false}));
                    window.location.reload();
                }}>Keep backup and load cloud copy</button>
            </div>}
            <div className="flex flex-wrap gap-2 text-sm text-[var(--text-muted)]"><button className={button} onClick={()=>window.location.reload()}>Retry</button><button className={button} onClick={()=>void signOut({redirectUrl:'/auth'})}>Sign out</button></div>
        </div></main>;
    }
    return <>{children}{!publicPage&&showNotice&&<aside className="fixed right-3 top-3 z-[95] max-w-[min(24rem,calc(100vw-1.5rem))] max-h-[60dvh] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--bg-panel)] p-3 pr-12 text-xs shadow-lg" aria-label="Account storage"><button type="button" aria-label="Dismiss account storage notice" title="Dismiss notice" className="absolute right-1 top-1 flex h-10 w-10 items-center justify-center rounded-lg hover:bg-[var(--accent-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--primary)]" onClick={()=>{setNoticeDismissed(true);setDismissedError(saveError);}}><X size={18}/></button><p role="status">{saveStatus}</p>{saveError&&<button onClick={()=>retry.current()}>Retry cloud save</button>}{legacy&&<details><summary>Older local work is preserved separately</summary><p>This backup may contain another account’s work from this device. It is not assigned to your account. Export it before recovery.</p><button onClick={async()=>{
        if(Object.keys(useStore.getState().canvases).length||useTimetables.getState().tables.length){toast.error('Recovery is available only into an empty workspace, to avoid overwriting your projects. Export the backup first.');return;}
        if(!await useModalStore.getState().confirm('Only recover this data if it belongs to you. Add the unassigned local work to the account currently signed in?'))return;
        try {
            let recovered:Record<string,unknown>={};
            for(const key of [STORAGE_KEY,LEGACY_STORAGE_KEY,GUEST_DATA_BACKUP_KEY]) {
                const raw=localStorage.getItem(key);if(!raw)continue;const parsed=JSON.parse(raw);const state=parsed.state || parsed;
                if(state.canvases&&Object.keys(state.canvases).length){recovered=state;break;}
            }
            const parsedTables=JSON.parse(localStorage.getItem('stratabin-timetables-v1')||'{}');
            // Server/team projects must be fetched with membership checks, never restored as private copies.
            recovered.canvases=Object.fromEntries(Object.entries((recovered.canvases||{}) as Record<string,unknown>).filter(([id])=>!/^proj_\d+$/.test(id)&&!id.startsWith('shared_')));
            recovered.currentCanvasId=null;recovered.nodes=[];recovered.edges=[];
            applySnapshot({workspace:recovered,tables:Array.isArray(parsedTables.state?.tables)?parsedTables.state.tables:[]});
        }catch{toast.error('The older backup could not be read. It has not been removed.');}
    }}>Recover my old work into this account</button><button onClick={()=>exportCopy(Object.fromEntries([STORAGE_KEY,LEGACY_STORAGE_KEY,GUEST_DATA_BACKUP_KEY,'stratabin-timetables-v1'].map(key=>[key,localStorage.getItem(key)])),'stratabin-unassigned-backup.json')}>Export unassigned backup</button></details>}</aside>}</>;
}
