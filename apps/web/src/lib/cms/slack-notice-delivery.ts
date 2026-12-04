import 'server-only';
import {
  cancelScheduledSlackMessage,
  findScheduledSlackReceipt,
  listSlackChannels,
  postSlackMessage,
  scheduleSlackMessage,
  SlackBotError,
  slackBotConfigured,
} from './slack-bot';
import {
  formatSlackNotice,
  noticeTimeInSeoul,
  SLACK_CANCEL_BUFFER_MS,
  type NoticeDeliveryOutcome,
  type SlackNotice,
  type SlackNoticeTarget,
  type WeeklyPeriod,
} from './slack-notice-contract';
import {
  claimNoticeDelivery,
  claimNoticeReceiptCheck,
  finishNoticeDelivery,
  readNoticeForDelivery,
  readSentNotice,
  recordNoticeReceipt,
} from './slack-notice-repository';

type DeliveryCommand = SlackNoticeTarget & { revision: number } & (
    | { action: 'schedule'; scheduledLocal: string }
    | { action: 'send' | 'cancel' }
  );

type DeliveryErrorCode = 'schedule_time' | 'load_failed' | 'conflict' | 'cancel_deadline' | 'channel_unavailable';

export class SlackNoticeDeliveryError extends Error {
  constructor(readonly code: DeliveryErrorCode) {
    super(code);
  }
}

export function readNoticeChannels() {
  return slackBotConfigured() ? listSlackChannels().catch(() => null) : Promise.resolve(null);
}

export async function requireNoticeChannel(channelId: string) {
  if (!(await listSlackChannels()).some(({ id }) => id === channelId))
    throw new SlackNoticeDeliveryError('channel_unavailable');
}

export async function deliverNotice(actor: string, command: DeliveryCommand) {
  const { action, revision } = command;
  const scheduledAt = action === 'schedule' ? noticeTimeInSeoul(command.scheduledLocal) : null;
  if (
    scheduledAt !== null &&
    (!Number.isFinite(scheduledAt) || scheduledAt <= Date.now() || scheduledAt > Date.now() + 120 * 86_400_000)
  )
    throw new SlackNoticeDeliveryError('schedule_time');

  const saved = await readNoticeForDelivery(command).catch(() => {
    throw new SlackNoticeDeliveryError('load_failed');
  });
  const states = action === 'cancel' ? ['scheduled'] : ['draft', 'failed'];
  if (!saved || saved.notice.revision !== revision || !states.includes(saved.notice.state))
    throw new SlackNoticeDeliveryError('conflict');
  if (
    action === 'cancel' &&
    (!saved.notice.scheduled_at || Date.parse(saved.notice.scheduled_at) <= Date.now() + SLACK_CANCEL_BUFFER_MS)
  )
    throw new SlackNoticeDeliveryError('cancel_deadline');
  await requireNoticeChannel(saved.notice.channel_id);

  const claimed = await claimNoticeDelivery(
    command,
    actor,
    action,
    revision,
    saved.notice.channel_id,
    scheduledAt === null ? null : new Date(scheduledAt).toISOString(),
  );
  const result = await sendToSlack(
    claimed,
    action,
    scheduledAt,
    saved.ordinal,
    'week' in command ? command.week : undefined,
    saved.period,
  );
  const notice = await finishNoticeDelivery(command, action, claimed.revision, result);
  return {
    notice,
    error: action === 'cancel' && result.outcome === 'scheduled' ? 'Slack에서 예약을 취소하지 못했습니다.' : undefined,
  };
}

async function sendToSlack(
  notice: SlackNotice,
  action: DeliveryCommand['action'],
  scheduledAt: number | null,
  ordinal: number,
  week: number | undefined,
  period: WeeklyPeriod | undefined,
): Promise<NoticeDeliveryOutcome> {
  // Only a known Slack rejection can be retried. Timeouts may have created a message.
  try {
    if (action === 'cancel') {
      if (!notice.slack_scheduled_id) throw new Error('Missing Slack reservation ID');
      await cancelScheduledSlackMessage(notice.channel_id, notice.slack_scheduled_id);
      return { outcome: 'draft', slackId: null };
    }
    const text = formatSlackNotice(ordinal, week, notice.title, notice.body, period, scheduledAt !== null);
    if (scheduledAt !== null) {
      if (!notice.delivery_ref) throw new Error('Missing Slack delivery reference');
      const slackId = await scheduleSlackMessage(notice.channel_id, text, scheduledAt / 1000, notice.delivery_ref);
      return { outcome: 'scheduled', slackId };
    }
    const slackId = await postSlackMessage(notice.channel_id, text, { plainText: true });
    return { outcome: 'sent', slackId };
  } catch (error) {
    const knownFailure = error instanceof SlackBotError && !error.uncertain;
    return { outcome: !knownFailure ? 'unknown' : action === 'cancel' ? 'scheduled' : 'failed', slackId: null };
  }
}

export async function confirmNoticeDelivery(target: SlackNoticeTarget) {
  const claim = slackBotConfigured() ? await claimNoticeReceiptCheck(target) : null;
  if (claim?.delivery_ref && claim.scheduled_at) {
    const slackTs = await findScheduledSlackReceipt(
      claim.channel_id,
      Date.parse(claim.scheduled_at),
      claim.delivery_ref,
      Date.now(),
    );
    if (!slackTs) return null;
    await recordNoticeReceipt(target, claim.revision, claim.delivery_ref, slackTs);
  }
  // A different editor or dashboard may already have recorded this receipt.
  return readSentNotice(target);
}
