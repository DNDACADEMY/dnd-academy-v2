'use client';

import * as ChannelService from '@channel.io/channel-web-sdk-loader';
import { usePathname } from 'next/navigation';
import { ReactNode, useEffect } from 'react';

import SnowfallSection from '@/components/organisms/SnowfallSection';
import { isChristmasTheme } from '@/utils';

function ClientProviders({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const isAdmin = pathname === '/admin' || pathname?.startsWith('/admin/');

  useEffect(() => {
    if (isAdmin) return;
    ChannelService.loadScript();
    ChannelService.boot({ pluginKey: process.env.NEXT_PUBLIC_CHANNEL_IO_PLUGIN_KEY });
    return () => ChannelService.shutdown();
  }, [isAdmin]);

  return (
    <>
      {!isAdmin && isChristmasTheme() && <SnowfallSection />}
      {children}
    </>
  );
}

export default ClientProviders;
