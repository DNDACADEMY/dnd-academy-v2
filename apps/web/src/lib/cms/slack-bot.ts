import 'server-only';
import { createHash } from 'node:crypto';

import { unstable_cache } from 'next/cache';
import { z } from 'zod';

import { slackMemberId, type SlackMeetingMember } from './regular-meeting-contract';
import { slackChannelId, type SlackChannel } from './slack-channel-contract';
import { escapeSlackNoticeMrkdwn } from './slack-notice-contract';

const channelPage = z.object({
  channels: z.array(
    z.object({
      id: slackChannelId,
      name: z.string(),
      is_private: z.boolean().optional(),
      is_ext_shared: z.boolean().optional(),
    }),
  ),
  response_metadata: z.object({ next_cursor: z.string().optional() }).optional(),
});

export class SlackBotError extends Error {
  constructor(
    readonly code: string,
    readonly retryAfter?: number,
    readonly uncertain = false,
  ) {
    super(code);
  }
}

export function slackBotConfigured() {
  return Boolean(process.env.SLACK_BOT_TOKEN);
}

async function slackRequest(
  method:
    | 'users.conversations'
    | 'users.list'
    | 'users.info'
    | 'auth.test'
    | 'conversations.history'
    | 'conversations.members'
    | 'chat.postMessage'
    | 'chat.update'
    | 'views.open'
    | 'chat.scheduleMessage'
    | 'chat.deleteScheduledMessage',
  { params, body }: { params?: URLSearchParams; body?: Record<string, unknown> },
) {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token) throw new SlackBotError('unconfigured');
  let response: Response;
  try {
    response = await fetch(`https://slack.com/api/${method}${params ? `?${params}` : ''}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=utf-8' },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(method === 'views.open' ? 2400 : 5000),
      redirect: 'error',
    });
  } catch {
    throw new SlackBotError('network_error', undefined, Boolean(body));
  }
  if (response.status === 429) {
    const delay = Number(response.headers.get('Retry-After'));
    throw new SlackBotError(
      'rate_limited',
      Number.isInteger(delay) && delay > 0 && delay <= 2_147_483_647 ? delay : 60,
    );
  }
  if (!response.ok)
    throw new SlackBotError(`http_${response.status}`, undefined, Boolean(body) && response.status >= 500);
  const data: unknown = await response.json().catch(() => null);
  const result = z
    .object({
      ok: z.boolean(),
      error: z
        .string()
        .regex(/^[a-z0-9_]{1,80}$/)
        .optional(),
    })
    .safeParse(data);
  if (!result.success) throw new SlackBotError('invalid_response', undefined, Boolean(body));
  if (!result.data.ok) {
    throw new SlackBotError(
      result.data.error ?? 'slack_error',
      undefined,
      Boolean(body) && result.data.error === 'internal_error',
    );
  }
  return data;
}

const SLACK_LIST_CACHE_TTL_MS = 60_000;
const SLACK_LIST_CACHE_TTL_SECONDS = 60;

type TimedCacheEntry<T> = {
  token: string;
  expiresAt: number;
  value?: T;
  pending?: Promise<T>;
};

let channelsCache: TimedCacheEntry<SlackChannel[]> | null = null;
let membersCache: TimedCacheEntry<SlackMeetingMember[]> | null = null;

export function resetSlackBotCache() {
  channelsCache = null;
  membersCache = null;
}

function tokenFingerprint(token: string) {
  return createHash('sha256').update(token).digest('hex').slice(0, 12);
}

async function loadWithSharedCache<T>(cacheKey: string, token: string, loader: () => Promise<T>): Promise<T> {
  if (process.env.VITEST) return loader();
  const cachedLoader = unstable_cache(loader, ['slack-bot', cacheKey, tokenFingerprint(token)], {
    revalidate: SLACK_LIST_CACHE_TTL_SECONDS,
  });
  try {
    return await cachedLoader();
  } catch (error) {
    if (error instanceof SlackBotError) throw error;
    return loader();
  }
}

async function cachedSlackList<T>(
  cacheKey: string,
  getCache: () => TimedCacheEntry<T> | null,
  setCache: (entry: TimedCacheEntry<T> | null) => void,
  loader: () => Promise<T>,
): Promise<T> {
  const token = process.env.SLACK_BOT_TOKEN ?? '';
  const now = Date.now();
  const current = getCache();
  if (current && current.token === token) {
    if (current.value && current.expiresAt > now) return current.value;
    if (current.pending) return current.pending;
  }
  const pending = loadWithSharedCache(cacheKey, token, loader)
    .then((value) => {
      setCache({ token, value, expiresAt: Date.now() + SLACK_LIST_CACHE_TTL_MS });
      return value;
    })
    .catch((error) => {
      if (getCache()?.pending === pending) setCache(null);
      throw error;
    });
  setCache({ token, expiresAt: now + SLACK_LIST_CACHE_TTL_MS, pending });
  return pending;
}

export async function listSlackChannels(options?: { cached?: boolean }): Promise<SlackChannel[]> {
  const load = async () => {
    const channels = new Map<string, SlackChannel>();
    let cursor = '';
    const seenCursors = new Set<string>();
    do {
      const params = new URLSearchParams({
        types: 'public_channel,private_channel',
        exclude_archived: 'true',
        limit: '200',
      });
      if (cursor) params.set('cursor', cursor);
      const page = channelPage.safeParse(await slackRequest('users.conversations', { params }));
      if (!page.success) throw new SlackBotError('invalid_channel_list');
      for (const channel of page.data.channels) {
        if (channel.is_ext_shared) continue;
        channels.set(channel.id, { id: channel.id, name: channel.name, isPrivate: channel.is_private ?? false });
      }
      cursor = page.data.response_metadata?.next_cursor ?? '';
      if (cursor && (seenCursors.has(cursor) || seenCursors.size >= 19)) throw new SlackBotError('channel_list_limit');
      seenCursors.add(cursor);
    } while (cursor);

    return [...channels.values()].sort((a, b) => a.name.localeCompare(b.name));
  };
  if (!options?.cached) return load();
  return cachedSlackList(
    'channels',
    () => channelsCache,
    (entry) => {
      channelsCache = entry;
    },
    load,
  );
}

const workspaceMember = z.object({
  id: z.string(),
  name: z.string().optional(),
  real_name: z.string().optional(),
  deleted: z.boolean().optional(),
  is_bot: z.boolean().optional(),
  is_app_user: z.boolean().optional(),
  is_stranger: z.boolean().optional(),
  is_invited_user: z.boolean().optional(),
  profile: z
    .object({
      display_name: z.string().optional(),
      real_name: z.string().optional(),
      email: z.string().optional(),
    })
    .optional(),
});
const memberPage = z.object({
  members: z.array(workspaceMember),
  response_metadata: z.object({ next_cursor: z.string().optional() }).optional(),
});

function meetingMember(member: z.infer<typeof workspaceMember>): SlackMeetingMember | null {
  if (
    member.deleted ||
    member.is_bot ||
    member.is_app_user ||
    member.is_stranger ||
    member.is_invited_user ||
    member.id === 'USLACKBOT' ||
    !slackMemberId.safeParse(member.id).success
  )
    return null;

  const handle = member.name?.trim() ?? '';
  const realName = member.profile?.real_name?.trim() || member.real_name?.trim() || '';
  const name = member.profile?.display_name?.trim() || realName || handle;
  return name ? { id: member.id, name, handle, realName } : null;
}

export async function listSlackMeetingMembers(): Promise<SlackMeetingMember[]> {
  return cachedSlackList(
    'members',
    () => membersCache,
    (entry) => {
      membersCache = entry;
    },
    async () => {
      const members = new Map<string, SlackMeetingMember>();
      const seenCursors = new Set<string>();
      let cursor = '';
      do {
        const params = new URLSearchParams({ limit: '200' });
        if (cursor) params.set('cursor', cursor);
        const page = memberPage.safeParse(await slackRequest('users.list', { params }));
        if (!page.success) throw new SlackBotError('invalid_member_list');
        for (const item of page.data.members) {
          const member = meetingMember(item);
          if (member) members.set(member.id, member);
        }
        cursor = page.data.response_metadata?.next_cursor ?? '';
        if (cursor && (seenCursors.has(cursor) || seenCursors.size >= 19)) throw new SlackBotError('member_list_limit');
        seenCursors.add(cursor);
      } while (cursor);

      return [...members.values()].sort(
        (a, b) => a.name.localeCompare(b.name, 'ko') || a.handle.localeCompare(b.handle),
      );
    },
  );
}

export type SlackWorkspaceUser = {
  id: string;
  email: string | null;
  deleted: boolean;
};

export async function listSlackWorkspaceUsers(): Promise<SlackWorkspaceUser[]> {
  const users = new Map<string, SlackWorkspaceUser>();
  const seenCursors = new Set<string>();
  let cursor = '';
  do {
    const params = new URLSearchParams({ limit: '200' });
    if (cursor) params.set('cursor', cursor);
    const page = memberPage.safeParse(await slackRequest('users.list', { params }));
    if (!page.success) throw new SlackBotError('invalid_member_list');
    for (const item of page.data.members) {
      if (item.is_bot || item.is_app_user || item.is_stranger || item.id === 'USLACKBOT') continue;
      users.set(item.id, {
        id: item.id,
        email: item.profile?.email?.trim().toLowerCase() || null,
        deleted: Boolean(item.deleted),
      });
    }
    cursor = page.data.response_metadata?.next_cursor ?? '';
    if (cursor && (seenCursors.has(cursor) || seenCursors.size >= 19)) throw new SlackBotError('member_list_limit');
    seenCursors.add(cursor);
  } while (cursor);

  return [...users.values()];
}

export async function readSlackMeetingMember(id: string): Promise<SlackMeetingMember | null> {
  try {
    const result = z
      .object({ user: workspaceMember })
      .safeParse(await slackRequest('users.info', { params: new URLSearchParams({ user: id }) }));
    if (!result.success || result.data.user.id !== id) throw new SlackBotError('invalid_member');
    return meetingMember(result.data.user);
  } catch (error) {
    if (error instanceof SlackBotError && error.code === 'user_not_found') return null;
    throw error;
  }
}

type SlackMarkdown = { type: 'mrkdwn'; text: string };
type SlackBlock =
  | { type: 'header'; text: { type: 'plain_text'; text: string; emoji: true } }
  | { type: 'section'; text: SlackMarkdown }
  | { type: 'section'; fields: SlackMarkdown[] }
  | { type: 'context'; elements: SlackMarkdown[] }
  | { type: 'divider' }
  | {
      type: 'actions';
      elements: {
        type: 'button';
        text: { type: 'plain_text'; text: string };
        action_id: string;
        value: string;
        style?: 'primary' | 'danger';
      }[];
    };

export type SlackMessage = { text: string; blocks: SlackBlock[] };

export async function postSlackMessage(
  channel: string,
  message: string | SlackMessage,
  options?: { plainText: boolean },
) {
  const content = typeof message === 'string' ? { text: message } : message;
  const result = z.object({ ts: z.string().regex(/^\d+\.\d+$/) }).safeParse(
    await slackRequest('chat.postMessage', {
      body: {
        channel,
        ...content,
        ...(options?.plainText ? { mrkdwn: false } : {}),
        unfurl_links: false,
        unfurl_media: false,
      },
    }),
  );
  if (!result.success) throw new SlackBotError('message_status_unknown', undefined, true);
  return result.data.ts;
}

const channelMembersPage = z.object({
  members: z.array(z.string()),
  response_metadata: z.object({ next_cursor: z.string().optional() }).optional(),
});

export async function listSlackChannelMemberIds(channel: string): Promise<string[]> {
  const ids = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor = '';
  do {
    const params = new URLSearchParams({ channel, limit: '200' });
    if (cursor) params.set('cursor', cursor);
    const page = channelMembersPage.safeParse(await slackRequest('conversations.members', { params }));
    if (!page.success) throw new SlackBotError('invalid_channel_members');
    for (const id of page.data.members) ids.add(id);
    cursor = page.data.response_metadata?.next_cursor ?? '';
    if (cursor && (seenCursors.has(cursor) || seenCursors.size >= 19)) throw new SlackBotError('channel_members_limit');
    seenCursors.add(cursor);
  } while (cursor);
  return [...ids];
}

export async function postSlackDirectMessage(userId: string, text: string): Promise<{ channel: string; ts: string }> {
  const result = z.object({ channel: z.string().min(1), ts: z.string().regex(/^\d+\.\d+$/) }).safeParse(
    await slackRequest('chat.postMessage', {
      body: {
        channel: userId,
        text,
        unfurl_links: false,
        unfurl_media: false,
      },
    }),
  );
  if (!result.success) throw new SlackBotError('message_status_unknown', undefined, true);
  return result.data;
}

export async function updateSlackMessage(channel: string, ts: string, text: string) {
  await slackRequest('chat.update', { body: { channel, ts, text, blocks: [], as_user: true } });
}

export async function openSlackView(triggerId: string, view: Record<string, unknown>) {
  await slackRequest('views.open', { body: { trigger_id: triggerId, view } });
}

const slackMessageTimestamp = z.string().regex(/^\d{9,12}\.\d{1,6}$/);
const historyPage = z.object({
  messages: z.array(
    z.object({
      type: z.string(),
      ts: slackMessageTimestamp,
      bot_id: z.string().optional(),
      blocks: z.array(z.object({ block_id: z.string().optional() })).optional(),
    }),
  ),
  has_more: z.boolean().optional(),
  response_metadata: z.object({ next_cursor: z.string().optional() }).optional(),
});

export async function scheduleSlackMessage(channel: string, text: string, postAt: number, receiptId: string) {
  const escaped = escapeSlackNoticeMrkdwn(text);
  const data = await slackRequest('chat.scheduleMessage', {
    body: {
      channel,
      text: escaped,
      blocks: [{ type: 'section', block_id: receiptId, text: { type: 'mrkdwn', text: escaped } }],
      post_at: postAt,
      unfurl_links: false,
      unfurl_media: false,
    },
  });
  const result = z.object({ scheduled_message_id: z.string().min(1).max(100) }).safeParse(data);
  if (!result.success) throw new SlackBotError('message_status_unknown', undefined, true);
  return result.data.scheduled_message_id;
}

export async function findScheduledSlackReceipt(channel: string, scheduledAt: number, receiptId: string, now: number) {
  const bot = z.object({ bot_id: z.string().min(1) }).safeParse(await slackRequest('auth.test', { body: {} }));
  if (!bot.success) throw new SlackBotError('invalid_bot_identity');

  let cursor = '';
  const earliest = scheduledAt / 1000;
  const deadline = Math.min(now, scheduledAt + 30 * 60_000) / 1000;
  let latest = deadline;
  for (let index = 0; index < 3; index++) {
    const params = new URLSearchParams({
      channel,
      oldest: latest === deadline ? String(earliest) : (earliest - 0.000001).toFixed(6),
      latest: String(latest),
      inclusive: latest === deadline ? 'true' : 'false',
      limit: '50',
    });
    if (cursor) params.set('cursor', cursor);
    const page = historyPage.safeParse(await slackRequest('conversations.history', { params }));
    if (!page.success) throw new SlackBotError('invalid_channel_history');
    const message = page.data.messages.find(
      (item) =>
        item.type === 'message' &&
        item.bot_id === bot.data.bot_id &&
        Number(item.ts) >= earliest &&
        Number(item.ts) <= deadline &&
        item.blocks?.some(({ block_id }) => block_id === receiptId),
    );
    if (message) return message.ts;
    const nextCursor = page.data.response_metadata?.next_cursor ?? '';
    if (nextCursor && nextCursor !== cursor) {
      cursor = nextCursor;
      continue;
    }
    const oldestReturned = page.data.messages.at(-1);
    if (!page.data.has_more || !oldestReturned || Number(oldestReturned.ts) >= latest) break;
    cursor = '';
    latest = Number(oldestReturned.ts);
  }
  return null;
}

export async function cancelScheduledSlackMessage(channel: string, scheduledMessageId: string) {
  await slackRequest('chat.deleteScheduledMessage', { body: { channel, scheduled_message_id: scheduledMessageId } });
}
