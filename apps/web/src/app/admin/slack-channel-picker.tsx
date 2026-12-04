'use client';

import type { SlackChannel } from '@/lib/cms/slack-channel-contract';

import SlackPicker from './slack-picker';

import styles from './weekly-notices.module.scss';

export default function SlackChannelPicker({
  channels,
  channelId,
  disabled,
  onSelect,
  inherited = false,
  label = '발송 채널',
}: {
  channels: SlackChannel[] | null;
  channelId: string;
  disabled: boolean;
  onSelect: (id: string) => void;
  inherited?: boolean;
  label?: string;
}) {
  const channel = channels?.find(({ id }) => id === channelId);
  return (
    <SlackPicker
      options={(channels ?? []).map(({ id, name, isPrivate }) => ({
        id,
        label: `#${name}`,
        searchText: name,
        detail: isPrivate ? '비공개' : undefined,
      }))}
      selectedId={channelId}
      onSelect={onSelect}
      label={label}
      placeholder="#채널 이름"
      resultsLabel="Slack 채널 검색 결과"
      disabled={disabled}
    >
      {inherited && <p className={styles.hint}>이전 주차에 발송한 채널</p>}
      {channel?.isPrivate && <p className={styles.hint}>비공개 채널</p>}
      {channelId && !channel && <p className={styles.hint}>이전에 선택한 채널에 접근할 수 없습니다.</p>}
      {channels === null && (
        <p className={styles.hint}>Slack 채널을 불러오지 못했습니다. 페이지를 새로고침해 주세요.</p>
      )}
      {channels?.length === 0 && <p className={styles.hint}>디디를 발송할 Slack 채널에 초대해 주세요.</p>}
    </SlackPicker>
  );
}
