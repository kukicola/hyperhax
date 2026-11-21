import { useEffect, useRef, useState } from 'react';
import { signInWithGoogle } from '../client';
import { useStore } from '../store';

/** The bits of Google Identity Services (accounts.google.com/gsi/client) used here. */
interface Gis {
  accounts: {
    id: {
      initialize(config: { client_id: string; callback: (res: { credential: string }) => void; ux_mode?: 'popup' | 'redirect' }): void;
      renderButton(el: HTMLElement, options: Record<string, string | number>): void;
    };
  };
}

let loading: Promise<Gis> | null = null;
let initializedFor = '';

function loadGis(): Promise<Gis> {
  loading ??= new Promise<Gis>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => resolve((window as unknown as { google: Gis }).google);
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error('could not load Google sign-in'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** Google's own "Sign in with Google" button; nothing when the server has no Google sign-in. */
export function GoogleButton({ text = 'signin_with' }: { text?: 'signin_with' | 'continue_with' }) {
  const clientId = useStore((s) => s.googleClientId);
  const ref = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    loadGis()
      .then((google) => {
        const el = ref.current;
        if (cancelled || !el) return;
        if (initializedFor !== clientId) {
          google.accounts.id.initialize({ client_id: clientId, callback: (res) => signInWithGoogle(res.credential), ux_mode: 'popup' });
          initializedFor = clientId;
        }
        google.accounts.id.renderButton(el, {
          type: 'standard',
          theme: 'filled_black',
          size: 'large',
          shape: 'pill',
          text,
          width: Math.min(400, Math.max(200, Math.round(el.clientWidth))),
        });
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [clientId, text]);

  if (!clientId) return null;
  if (failed) return <p className="text-xs text-red-200/80">Google sign-in could not load. Check your connection or ad blocker.</p>;
  return <div ref={ref} className="flex min-h-[44px] w-full justify-center [color-scheme:normal]" />;
}
