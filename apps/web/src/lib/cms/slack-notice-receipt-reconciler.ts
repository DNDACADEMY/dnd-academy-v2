import 'server-only';
import { SlackBotError } from './slack-bot';
import type { SlackNotice, SlackNoticeTarget } from './slack-notice-contract';
import { confirmNoticeDelivery } from './slack-notice-delivery';
import { listDueNoticeReceipts } from './slack-notice-repository';

const batchSize = 2;

type ReceiptSource = {
  listDue: (limit: number) => Promise<SlackNoticeTarget[]>;
  confirm: (target: SlackNoticeTarget) => Promise<SlackNotice | null>;
};

export class SlackNoticeReceiptReconciler {
  constructor(private readonly source: ReceiptSource) {}

  async run() {
    const targets = await this.source.listDue(batchSize);
    const result = { checked: 0, confirmed: 0, failed: 0, retryAfter: undefined as number | undefined };

    // Run sequentially to cap concurrent Slack history requests.
    for (const target of targets) {
      result.checked++;
      try {
        if (await this.source.confirm(target)) result.confirmed++;
      } catch (error) {
        result.failed++;
        if (error instanceof SlackBotError && error.code === 'rate_limited') {
          result.retryAfter = error.retryAfter ?? 60;
          break;
        }
      }
    }
    return result;
  }
}

export const slackNoticeReceiptReconciler = new SlackNoticeReceiptReconciler({
  listDue: listDueNoticeReceipts,
  confirm: confirmNoticeDelivery,
});
