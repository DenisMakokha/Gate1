import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
// The look: the tokens both surfaces share, the kit, then the agent's own stylesheet
import './ui/tokens.css';
import './kit.css';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
