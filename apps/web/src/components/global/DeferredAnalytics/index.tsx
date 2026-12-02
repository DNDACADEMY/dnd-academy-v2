'use client';

import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';

import GoogleAnalytics, { isPrivateAnalyticsPath } from './GoogleAnalytics';

const VercelAnalytics = dynamic(() => import('@vercel/analytics/react').then((mod) => mod.Analytics), { ssr: false });

const VercelSpeedInsights = dynamic(() => import('@vercel/speed-insights/react').then((mod) => mod.SpeedInsights), {
  ssr: false,
});

function DeferredAnalytics() {
  const pathname = usePathname();
  if (isPrivateAnalyticsPath(pathname)) return null;
  const gaId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;

  return (
    <>
      <VercelAnalytics />
      <VercelSpeedInsights />
      {Boolean(gaId) && <GoogleAnalytics gaId={gaId} pathname={pathname} />}
    </>
  );
}

export default DeferredAnalytics;
