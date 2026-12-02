'use client';

import Script from 'next/script';
import { useEffect, useRef } from 'react';

import sendGA4Event, { initializeGA4 } from '@/lib/apis/analytics';
import { GA_EVENT } from '@/lib/constants/gaEvent';

function publicLocation(value: string, includeCampaign: boolean) {
  if (!value) return '';
  const url = new URL(value);
  if (url.origin === window.location.origin && isPrivateAnalyticsPath(url.pathname)) return '';
  for (const key of [...url.searchParams.keys()]) {
    if (!includeCampaign || !/^utm_(source|medium|campaign|id|term|content|source_platform)$/.test(key)) {
      url.searchParams.delete(key);
    }
  }
  url.hash = '';
  return url.href;
}

export function isPrivateAnalyticsPath(pathname: string) {
  return /^\/(admin|submit-content)(\/|$)/.test(pathname);
}

export default function GoogleAnalytics({ gaId, pathname }: { gaId: string; pathname: string }) {
  const previous = useRef<{ pathname: string; location: string }>(null);

  useEffect(() => {
    if (previous.current?.pathname === pathname) return;

    initializeGA4(gaId);
    const location = publicLocation(window.location.href, true);
    sendGA4Event(GA_EVENT.PAGE_VIEW, {
      page_location: location,
      page_referrer: previous.current?.location ?? publicLocation(document.referrer, false),
      page_title: document.title,
    });
    previous.current = { pathname, location };
  }, [gaId, pathname]);

  return <Script src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}`} />;
}
