import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
// The look: the tokens both surfaces share, the kit, then the agent's own stylesheet
import './ui/tokens.css';
import './kit.css';
import './styles.css';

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
    }
  }

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

void start();
