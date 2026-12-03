import { z } from 'zod';

const channelId = z.string().regex(/^[CG][A-Z0-9]{2,49}$/);
const sendAt = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

export const slackAdmissionRequest = z.union([
  z.object({ action: z.literal('test'), channelId }),
  z.object({
    action: z.literal('save'),
    rule: z.literal('summary'),
    channelId,
    enabled: z.boolean(),
    sendAt,
  }),
]);

export type SlackAdmissionRequest = z.infer<typeof slackAdmissionRequest>;
export type SlackAdmissionSetting = Omit<Extract<SlackAdmissionRequest, { action: 'save' }>, 'action'>;
export type SlackChannel = { id: string; name: string; isPrivate: boolean };

export type SlackAdmissionSettings = {
  rules: SlackAdmissionSetting[];
  deliveries: {
    id: number;
    event: 'summary' | 'delayed' | 'recovered';
    eventAt: string;
    channelId: string | null;
    state: 'pending' | 'sending' | 'sent' | 'failed' | 'unknown' | 'cancelled';
    errorCode: string | null;
  }[];
};

export type SlackAdmissionView = SlackAdmissionSettings & {
  connection: 'ready' | 'unconfigured' | 'unavailable';
  channels: SlackChannel[];
};
