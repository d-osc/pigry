import { useCallback, useEffect, useRef, useState } from 'react';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { isTauri } from '../lib/tauriClient';

const STARTUP_KEY = 'pigry:check-updates';
type Status = 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'installing' | 'installed' | 'error';

export function useAppUpdate() {
  const supported = isTauri();
  const [autoCheck, setAutoCheck] = useState(() => {
    try { return localStorage.getItem(STARTUP_KEY) !== '0'; } catch { return true; }
  });
  const checkAtStartup = useRef(autoCheck);
  const [status, setStatus] = useState<Status>('idle');
  const [version, setVersion] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const candidate = useRef<Update | null>(null);
  const working = useRef(false);

  const checkForUpdates = useCallback(async () => {
    if (!supported || working.current) return;
    working.current = true;
    setStatus('checking');
    setError('');
    try {
      const next = await check();
      void candidate.current?.close().catch(() => {});
      candidate.current = next;
      setVersion(next?.version ?? null);
      setStatus(next ? 'available' : 'current');
    } catch (err) {
      setStatus('error');
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      working.current = false;
    }
  }, [supported]);

  useEffect(() => {
    if (!supported || !checkAtStartup.current) return;
    const timer = window.setTimeout(() => void checkForUpdates(), 0);
    return () => window.clearTimeout(timer);
  }, [checkForUpdates, supported]);

  const setStartupCheck = (enabled: boolean) => {
    setAutoCheck(enabled);
    try { localStorage.setItem(STARTUP_KEY, enabled ? '1' : '0'); } catch { /* Session only. */ }
  };

  const installUpdate = async () => {
    const update = candidate.current;
    if (!update || working.current) return;
    working.current = true;
    setStatus('downloading');
    setProgress(null);
    setError('');
    let total = 0;
    let received = 0;
    try {
      await update.downloadAndInstall(event => {
        if (event.event === 'Started') {
          total = event.data.contentLength ?? 0;
        } else if (event.event === 'Progress') {
          received += event.data.chunkLength;
          if (total > 0) setProgress(Math.min(100, Math.round(received / total * 100)));
        } else if (event.event === 'Finished') {
          setStatus('installing');
        }
      });
      candidate.current = null;
      void update.close().catch(() => {});
      setVersion(null);
      setStatus('installed');
      try {
        await relaunch();
      } catch {
        setError('Restart PIGRY to finish the update.');
      }
    } catch (err) {
      setStatus('error');
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      working.current = false;
    }
  };

  return { supported, autoCheck, setStartupCheck, status, version, progress, error, checkForUpdates, installUpdate };
}

export type AppUpdateState = ReturnType<typeof useAppUpdate>;
