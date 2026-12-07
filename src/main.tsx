import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
// The app's own fonts, which are also the built-in projects' (src/fonts.ts): from the build, so they show offline.
import './fonts/fonts.css';
import './styles.css';
import './motion.css';
import './mobile.css';
import { applyTheme, loadSettings } from './settings';
import { applyUiScale } from './uiScale';
import { appStorageFlushed, openAppStorage } from './appStorage';
import { reloadForNewBuild } from './newBuild';
import { registerOfflineApp } from './offline';

// A lazily loaded file of an older build than the server's (see newBuild.ts): reload into the new one, once its writes are saved.
window.addEventListener('vite:preloadError', () => {
  try { reloadForNewBuild(sessionStorage, () => { void appStorageFlushed().finally(() => window.location.reload()); }); }
  catch { /* no session storage to remember the reload in: the error shows instead */ }
});

// The installed app (and the site) start without a network: the service worker keeps the build (see offline.ts).
if (import.meta.env.PROD) registerOfflineApp();

// Apply the saved theme and interface scale before the first render to avoid a flash.
const initialSettings = loadSettings();
applyTheme(initialSettings.theme);
applyUiScale(initialSettings.uiScale);

// Projects and snapshots are read from IndexedDB (moving them from localStorage the first time) before the app starts.
void openAppStorage().finally(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
});
