import React from 'react';
import { Toast } from '@gate1/ui';

export type ShellToast = { id: number; tone: 'success' | 'info' | 'warning'; message: string; until: number };

/** What the main process says as it works (`ui:toast`), bottom right; each stays the kit's four seconds */
export function Toasts({ items, onDone }: { items: ShellToast[]; onDone: (id: number) => void }) {
  if (!items.length) return null;

  return (
    <div aria-live="polite" className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2">
      {items.map((toast) => (
        <div key={toast.id} className="pointer-events-auto">
          <Toast toast={toast} onDone={() => onDone(toast.id)} />
        </div>
      ))}
    </div>
  );
}
