import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import './styles.css';
import App from './App';

createRoot(document.getElementById('root')!).render(<App />);

// Acesso para diagnóstico pelo console
import { useStore } from './lib/store';
import { useWeb } from './lib/web';
(window as any).__vertice = { useStore, useWeb };
