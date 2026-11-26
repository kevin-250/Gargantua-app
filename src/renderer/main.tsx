import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { uiLog } from './state';

// Uncaught renderer errors go to the action log (npm run logs).
window.addEventListener('error', (e) => uiLog('error', 'window error', { message: e.message, source: e.filename, line: e.lineno }));
window.addEventListener('unhandledrejection', (e) => uiLog('error', 'unhandled rejection', { reason: String(e.reason) }));

// CSS per OS (title bar height, macOS traffic-light gap): html[data-platform=darwin|linux|win32].
document.documentElement.dataset.platform = window.gargantua.platform;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
