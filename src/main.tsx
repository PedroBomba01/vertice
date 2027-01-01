import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import 'katex/dist/katex.min.css';
import './styles.css';
import App from './App';
import { useStore } from './lib/store';
import { useWeb } from './lib/web';
import { initPwa } from './lib/pwa';

initPwa();
createRoot(document.getElementById('root')!).render(<App />);

if (import.meta.env.DEV) {
  (window as any).__vertice = { useStore, useWeb };
}
