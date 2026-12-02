export const organizerApplicationPageSize = 50;
export const hourMs = 60 * 60 * 1000;

export type OrganizerApplication = {
  row: number;
  submittedAt: string;
  name: string | null;
  position: string | null;
};

export type OrganizerApplicationDashboard = {
  configured: boolean;
  attemptedSlot: string | null;
  attemptedAt: string | null;
  successfulSlot: string | null;
  syncedAt: string | null;
  total: number;
  positions: { position: string | null; count: number }[];
  rows: OrganizerApplication[];
};
