import type { GAEvent } from '../constants/gaEvent';

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

export function initializeGA4(gaId: string) {
  if (window.gtag) return;

  window.dataLayer ??= [];
  window.gtag = function gtag(..._args: unknown[]) {
    window.dataLayer?.push(arguments);
  };
  window.gtag('js', new Date());
  window.gtag('config', gaId, { send_page_view: false });
}

function sendGA4Event(event: GAEvent, params: Record<string, unknown>) {
  window.gtag?.('event', event, params);
}

export default sendGA4Event;
