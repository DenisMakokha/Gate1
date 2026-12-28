import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { FloatingTagWindow } from './tagging/FloatingTagWindow';
// The look: the tokens both surfaces share, then the page's base on the kit
import './ui/tokens.css';
import './kit.css';

async function start() {
  const params = new URLSearchParams(window.location.search);

  // The first run, seen in a browser while it is built: a stand-in for the main process, let in
  // only by the development server and an address that asks for it (dev/previewBridge.ts)
  if (import.meta.env.DEV) {

    if (params.has('preview') && params.has('step')) {
      const { installPreview } = await import('./dev/previewBridge');

      installPreview(params);
    } else if (params.has('preview')) {
      const { installTodayPreview } = await import('./dev/previewToday');

      installTodayPreview(params);

      // The tagging screen on Today's stand-in (?preview&tagging=…), and the small form beside the
      // player as its own page (?preview&floating=tagging&clip=…) (dev/previewTagging.ts)
      if (params.has('tagging') || params.get('floating') === 'tagging') {
        const { installTaggingPreview } = await import('./dev/previewTagging');

        installTaggingPreview(params);
      }

      // The queue of clips going to the server on that stand-in (?preview&tab=sync&sync=…; dev/previewSync.ts)
      if (params.has('sync') || params.get('tab') === 'sync') {
        const { installSyncPreview } = await import('./dev/previewSync');

        installSyncPreview(params);
      }

      // A backup disk at this desk on that stand-in (?preview&tab=sync&sync=empty&backup=…; dev/previewBackup.ts)
      if (params.has('backup')) {
        const { installBackupPreview } = await import('./dev/previewBackup');

        installBackupPreview(params);
      }
    }
  }

  // The small form beside the system's player is this window, with no sections around it (tagging/FloatingTagWindow.tsx)
  const screen = params.get('floating') === 'tagging'
    ? <FloatingTagWindow clipId={params.get('clip')} />
    : <App />;

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      {screen}
    </React.StrictMode>,
  );
}

void start();
