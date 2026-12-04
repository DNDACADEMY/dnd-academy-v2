import { z } from 'zod';

export const slackChannelId = z.string().regex(/^[CG][A-Z0-9]{2,49}$/);
export type SlackChannel = { id: string; name: string; isPrivate: boolean };
