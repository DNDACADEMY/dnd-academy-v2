import { Metadata } from 'next';

import { PUBLIC_ORIGIN } from './origin';

export const SITE_TITLE = 'DND - 프로젝트에 즐거움을 모두에게 기회를';
const title = SITE_TITLE;
const description = 'DND는 개발자와 디자이너라면 누구나 참여할 수 있는 IT비영리단체입니다.';
const images = ['/assets/logos/og-thumbnail.png'];
const metadataBase = new URL(PUBLIC_ORIGIN);

export const DEFAULT_METADATA: Metadata = {
  metadataBase,
  title,
  description,
  openGraph: {
    title,
    description,
    url: PUBLIC_ORIGIN,
    images,
  },
  twitter: {
    description,
    title,
    images,
  },
};

const METADATA = {
  images,
  metadataBase,
  title,
  description,
};

export default METADATA;

export function publicPageMetadata(path: string, pageTitle: string, pageDescription: string): Metadata {
  const url = new URL(path, metadataBase).href;
  return {
    title: pageTitle,
    description: pageDescription,
    alternates: { canonical: url },
    openGraph: { ...DEFAULT_METADATA.openGraph, title: pageTitle, description: pageDescription, url },
    twitter: { ...DEFAULT_METADATA.twitter, title: pageTitle, description: pageDescription },
  };
}
