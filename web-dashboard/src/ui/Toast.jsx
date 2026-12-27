import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Info, AlertTriangle, X } from 'lucide-react';
import { cx } from './cx';
import { t } from '../messages';

/** How long a toast stays, in milliseconds */
export const TOAST_MS = 4000;

const ToastContext = createContext(null);

const tones = {
  success: { Icon: CheckCircle2, icon: 'text-success' },
  info: { Icon: Info, icon: 'text-primary' },
  warning: { Icon: AlertTriangle, icon: 'text-warning' },
};

/** One toast. The same message already on screen is not added again: its time starts over. */
export function Toast({ toast, onDone }) {
  const { Icon, icon } = tones[toast.tone] || tones.success;
  const done = useRef(onDone);
  done.current = onDone;

  // The four seconds start when the toast arrives, or again when the same message is shown
  useEffect(() => {
    const timer = setTimeout(() => done.current(), TOAST_MS);

    return () => clearTimeout(timer);
  }, [toast.until]);

  return (
    <div
      role="status"
      className="flex items-start gap-3 rounded-card border border-line bg-surface px-4 py-3 shadow-dialog motion-safe:animate-toast-in"
    >
      <Icon className={cx('mt-0.5 h-5 w-5 shrink-0', icon)} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-label text-ink">{toast.message}</p>
        {toast.action && <div className="mt-2">{toast.action}</div>}
      </div>
      <button
        type="button"
        onClick={onDone}
        aria-label={t('kit.dismiss')}
        className="rounded-control p-1 text-ink-secondary hover:bg-canvas focus-visible:outline-primary"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

/** Keeps the toasts of a part of the dashboard. Place <ToastRegion /> once, at the bottom right. */
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const show = useCallback((message, { tone = 'success', action } = {}) => {
    const now = Date.now();

    setToasts((list) => {
      const shown = list.find((toast) => toast.message === message);

      // No stacking of the same message: the one on screen gets its four seconds again
      if (shown) return list.map((toast) => (toast === shown ? { ...toast, until: now + TOAST_MS } : toast));

      return [...list, { id: now, message, tone, action, until: now + TOAST_MS }];
    });
  }, []);

  const dismiss = useCallback((id) => setToasts((list) => list.filter((toast) => toast.id !== id)), []);
  const value = useMemo(() => ({ show, dismiss }), [show, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2">
        {toasts.map((toast) => (
          <div key={toast.id} className="pointer-events-auto">
            <Toast toast={toast} onDone={() => dismiss(toast.id)} />
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** const toast = useToast(); toast.show('Saved') — the confirmation of something just done */
export function useToast() {
  const context = useContext(ToastContext);

  if (!context) throw new Error('useToast needs a <ToastProvider> above it.');

  return context;
}
