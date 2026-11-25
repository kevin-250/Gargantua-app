import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { uiLog } from './state';

// Uncaught renderer errors go to the action log (npm run logs).
window.addEventListener('error', (e) => uiLog('error', 'window error', { message: e.message, source: e.filename, line: e.lineno }));
window.addEventListener('unhandledrejection', (e) => uiLog('error', 'unhandled rejection', { reason: String(e.reason) }));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
