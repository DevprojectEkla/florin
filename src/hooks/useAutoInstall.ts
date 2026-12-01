import { useEffect, useRef, useState } from 'react';
import { installUpdate } from '../lib/updater';
import type { UpdateInfo } from '../lib/updater';

export type AutoInstallState = 'idle' | 'downloading' | 'ready' | 'error';

/**
 * Silently downloads and installs a published update in the background as
 * soon as one is detected (only when this install can replace itself).
 * The app is never restarted behind the user's back: once `ready`, the UI
 * offers a restart button.
 */
export function useAutoInstall(info: UpdateInfo | undefined) {
  const [state, setState] = useState<AutoInstallState>('idle');
  const [progress, setProgress] = useState<number | null>(null);
  const startedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!info?.available || !info.canInstall || !info.update) return;
    if (startedFor.current === info.version) return;
    startedFor.current = info.version;

    setState('downloading');
    installUpdate(info.update, setProgress)
      .then(() => setState('ready'))
      .catch((e) => {
        if (import.meta.env.DEV) console.error('Auto-update error:', e);
        setState('error');
      });
  }, [info]);

  return { state, progress };
}
