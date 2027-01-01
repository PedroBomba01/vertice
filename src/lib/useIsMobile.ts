import { useEffect, useState } from 'react';
import { bridge } from './bridge';

const MOBILE_QUERY = '(max-width: 759px)';

function getInitialMobile(): boolean {
  if (bridge.native || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(MOBILE_QUERY).matches;
}

/**
 * Verdadeiro apenas na versão web em telas abaixo de 760 px.
 * No app nativo do Windows (Electron), retorna sempre false para manter 100% do desktop intacto.
 */
export function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(getInitialMobile);

  useEffect(() => {
    if (bridge.native || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      setIsMobile(false);
      return;
    }
    const mq = window.matchMedia(MOBILE_QUERY);
    const sync = () => setIsMobile(mq.matches);
    sync();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', sync);
      return () => mq.removeEventListener('change', sync);
    }
    mq.addListener(sync);
    return () => mq.removeListener(sync);
  }, []);

  return isMobile;
}
