import { useCallback, useEffect, useRef, useState } from 'react';

const MAX_SECONDS = 300;
const FORMATS = [['audio/webm;codecs=opus', 'webm'], ['audio/mp4', 'm4a'], ['audio/ogg;codecs=opus', 'ogg'], ['audio/webm', 'webm']] as const;

/** Records one voice message. Cancelling or leaving the chat always releases the microphone. */
export function useVoiceRecorder(onReady: (file: File, seconds: number) => void) {
    const [seconds, setSeconds] = useState<number | null>(null);
    const [error, setError] = useState('');
    const recorder = useRef<MediaRecorder | null>(null);
    const timer = useRef<ReturnType<typeof setInterval>>();
    const keep = useRef(false);
    const starting = useRef(false);
    const mounted = useRef(true);
    const ready = useRef(onReady);
    useEffect(() => { ready.current = onReady; }, [onReady]);

    const stop = useCallback((send: boolean) => {
        keep.current = send;
        if (recorder.current?.state === 'recording') recorder.current.stop();
    }, []);
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; stop(false); }; }, [stop]);

    const start = async () => {
        if (recorder.current || starting.current) return;
        setError('');
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { setError('Voice messages are not supported in this browser.'); return; }
        const format = FORMATS.find(([type]) => MediaRecorder.isTypeSupported(type));
        if (!format) { setError('Voice messages are not supported in this browser.'); return; }
        starting.current = true;
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            if (!mounted.current) { stream.getTracks().forEach(track => track.stop()); return; }
            const chunks: Blob[] = [];
            const current = new MediaRecorder(stream, { mimeType: format[0] });
            const began = Date.now();
            const elapsed = () => (Date.now() - began) / 1000;
            keep.current = false;
            current.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
            current.onstop = () => {
                clearInterval(timer.current);
                stream.getTracks().forEach(track => track.stop());
                recorder.current = null;
                const length = elapsed();
                if (mounted.current) setSeconds(null);
                if (!keep.current) return;
                if (length < 0.7 || !chunks.length) { if (mounted.current) setError('That was too short. Record a little longer.'); return; }
                ready.current(new File(chunks, `voice-message.${format[1]}`, { type: format[0].split(';')[0] }), Math.max(1, Math.round(length)));
            };
            recorder.current = current;
            current.start();
            setSeconds(0);
            timer.current = setInterval(() => { setSeconds(elapsed()); if (elapsed() >= MAX_SECONDS) stop(true); }, 250);
        } catch (cause) {
            setError(cause instanceof DOMException && cause.name === 'NotAllowedError' ? 'Allow microphone access in your browser to send voice messages.' : 'Could not start the microphone.');
        } finally { starting.current = false; }
    };
    return { seconds, error, start, finish: () => stop(true), cancel: () => stop(false), clearError: () => setError('') };
}
