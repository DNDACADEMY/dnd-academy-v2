export const applicationTracks = {
  designer: '디자이너',
  backend: '백엔드',
  frontend: '프론트엔드 · 모바일',
} as const;

export const developerPositions = {
  backend: '백엔드',
  frontend: '프론트엔드',
  android: 'Android',
  ios: 'iOS',
  reactNative: 'React Native',
  flutter: 'Flutter',
} as const;

export type ApplicationTrack = keyof typeof applicationTracks;
export type DeveloperPosition = keyof typeof developerPositions;
export type CountResult = { count: number; readAt: string } | 'unconfigured' | 'unavailable';

export type ApplicationCounts = {
  hourAt: string | null;
  origin?: 'scheduled' | 'backfill';
  tracks: Record<ApplicationTrack, CountResult>;
  development?: {
    positions: Partial<Record<DeveloperPosition, number>>;
    unclassified: number;
  };
};

export type ApplicationCountBackfillPreview = {
  receipt: string | null;
  pending: number;
  existing: number;
  from: string | null;
  to: string | null;
  latest: { designer: number; positions: Partial<Record<DeveloperPosition, number>>; unclassified: number } | null;
};
