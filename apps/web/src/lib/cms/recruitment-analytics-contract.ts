export type RecruitmentAnalytics =
  | { status: 'unconfigured' | 'cohort_unavailable' | 'pending' }
  | {
      status: 'available';
      startDate: string;
      endDate: string;
      sessions: number;
      formClickRate: number | null;
      forms: { designer: number; developer: number };
      sources: { source: string; sessions: number }[];
      partial: boolean;
    };
