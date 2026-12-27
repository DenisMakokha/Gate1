import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
// The look: the tokens both surfaces share, then the page's base on the kit
import './ui/tokens.css';
import './kit.css';

async function start() {
  // The first run, seen in a browser while it is built: a stand-in for the main process, let in
  // only by the development server and an address that asks for it (dev/previewBridge.ts)
  if (import.meta.env.DEV) {
    const params = new URLSearchParams(window.location.search);

    if (params.has('preview') && params.has('step')) {
      const { installPreview } = await import('./dev/previewBridge');

      installPreview(params);
    } else if (params.has('preview')) {
      const { installTodayPreview } = await import('./dev/previewToday');

      installTodayPreview(params);

      // The tagging screen, on Today's stand-in: ?preview&tagging=… (dev/previewTagging.ts)
      if (params.has('tagging')) {
        const { installTaggingPreview } = await import('./dev/previewTagging');

        installTaggingPreview(params);
      }
    }
  }

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

void start();
