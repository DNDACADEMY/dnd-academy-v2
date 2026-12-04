import { weeklyNoticeKey } from '@/lib/cms/slack-notice-contract';

import { checkNoticeReceipt } from '../../slack-notice-response';

export function POST(request: Request) {
  return checkNoticeReceipt(request, weeklyNoticeKey);
}
