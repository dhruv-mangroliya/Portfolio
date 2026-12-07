// Turns the dashboard pages (/admin, /others) into an installable phone app ("Trackers"):
// its own manifest, iPhone home-screen tags, edge-to-edge layout and the service worker.
// The public portfolio keeps its normal manifest and tags.
import { useEffect } from 'react';

function setMeta(name, content) {
  let m = document.querySelector(`meta[name="${name}"]`);
  if (!m) {
    m = document.createElement('meta');
    m.name = name;
    document.head.appendChild(m);
  }
  m.content = content;
}

const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

let started = false;
export function useAppMode() {
  useEffect(() => {
    if (started) return;
    started = true;
    // Some iPhones reopen the page that was showing when the app was added, not /app. If the app
    // starts on the website overview, go to the trackers instead — once per launch, so Overview
    // still opens normally from the menu afterwards.
    try {
      if (isStandalone() && !sessionStorage.getItem('app-launched')) {
        sessionStorage.setItem('app-launched', '1');
        if (/^\/(admin|others)\/?$/.test(window.location.pathname)) {
          window.location.replace('/app');
          return;
        }
      }
    } catch {
      /* storage unavailable: no redirect */
    }
    document.querySelector('link[rel="manifest"]')?.setAttribute('href', '/app.webmanifest');
    const touch = document.querySelector('link[rel="apple-touch-icon"]');
    if (touch) touch.href = '/apple-touch-icon.png';
    setMeta('apple-mobile-web-app-capable', 'yes');
    setMeta('mobile-web-app-capable', 'yes');
    setMeta('apple-mobile-web-app-title', 'Trackers');
    setMeta('apple-mobile-web-app-status-bar-style', 'black-translucent');
    // Lets the app use the whole screen; the layout keeps clear of the notch and home bar (admin.css).
    setMeta('viewport', 'width=device-width, initial-scale=1.0, viewport-fit=cover');
    if ('serviceWorker' in navigator && import.meta.env.PROD) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }, []);
}
