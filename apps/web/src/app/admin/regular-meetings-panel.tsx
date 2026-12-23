'use client';

import { useEffect, useState } from 'react';

import {
  formatMeetingTime,
  type MeetingPanelData,
  type MeetingSettings,
  meetingLabels,
} from '@/lib/cms/regular-meeting-contract';

import { adminGet } from './admin-request';
import SlackChannelPicker from './slack-channel-picker';
import SlackPicker from './slack-picker';

import styles from './styles.module.scss';

const initialSettings = {
  revision: 0,
  enabled: false,
  approver_id: '',
  channel_id: '',
  next_meeting_date: null,
} satisfies MeetingSettings;

export default function RegularMeetingsPanel({ initialData }: { initialData?: MeetingPanelData }) {
  const [data, setData] = useState<MeetingPanelData | undefined>(initialData);
  const [settings, setSettings] = useState<MeetingSettings>(initialData?.settings ?? initialSettings);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [conflict, setConflict] = useState<{ settings: MeetingSettings | null }>();

  useEffect(() => {
    if (initialData !== undefined) return;
    const controller = new AbortController();
    async function load() {
      try {
        const result = await adminGet<MeetingPanelData>('/api/admin/regular-meetings', {
          signal: controller.signal,
          fallbackMessage: '정기회의 설정을 불러오지 못했습니다.',
        });
        if (controller.signal.aborted) return;
        setData(result);
        setSettings(result.settings ?? initialSettings);
      } catch {
        if (!controller.signal.aborted) setMessage('정기회의 설정을 불러오지 못했습니다.');
      }
    }
    void load();
    return () => controller.abort();
  }, [initialData]);

  async function save() {
    if (saving || conflict) return;
    setMessage('');
    setSaving(true);
    try {
      const response = await fetch('/api/admin/regular-meetings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const result = await response.json();
      if (response.status === 409) {
        setConflict({ settings: result.settings });
      }
      if (!response.ok) {
        setMessage(result.message ?? '정기회의 설정을 저장하지 못했습니다.');
        return;
      }
      setSettings(result.settings);
      setMessage('설정을 저장했습니다.');
    } catch {
      setMessage('정기회의 설정을 저장하지 못했습니다.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={styles.fields} aria-labelledby="regular-meetings-heading">
      <h2 id="regular-meetings-heading">정기회의 자동 공지</h2>
      <p>
        매주 화요일 오전 9시에 디디가 담당자에게 확인 DM을 보냅니다. 승인하거나 날짜·시간을 변경해 저장하면 회의록과
        Slack 공지가 생성되며, 확정된 회의 당일 오전 9시에 리마인더를 보냅니다.
      </p>
      <p>반려하거나 화요일 자정(수요일 오전 0시)까지 응답이 없으면 그 주는 휴회합니다. 시간은 한국 기준입니다.</p>
      {data && (
        <>
          {!data.configured && <p>운영 Notion과 Slack 승인 연결을 설정한 뒤 자동화를 시작할 수 있습니다.</p>}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <fieldset className={styles.fields} disabled={saving}>
              <SlackPicker
                options={(data.members ?? []).map(({ id, name, handle, realName }) => ({
                  id,
                  label: name,
                  detail: [realName !== name && realName, handle !== name && handle && `@${handle}`]
                    .filter(Boolean)
                    .join(' · '),
                  searchText: `${name} ${realName} ${handle}`,
                }))}
                selectedId={settings.approver_id}
                onSelect={(approver_id) => setSettings({ ...settings, approver_id })}
                label="확인 담당자"
                placeholder="Slack 이름으로 검색"
                resultsLabel="Slack 담당자 검색 결과"
                disabled={saving}
              />
              {data.members === null && (
                <p>Slack 멤버 목록을 불러오지 못했습니다. 디디의 멤버 조회 권한을 확인해 주세요.</p>
              )}
              {data.members?.length === 0 && <p>선택할 수 있는 Slack 멤버가 없습니다.</p>}
              {settings.approver_id && !data.members?.some(({ id }) => id === settings.approver_id) && (
                <p>기존 확인 담당자가 저장되어 있습니다.</p>
              )}
              <SlackChannelPicker
                channels={data.channels}
                channelId={settings.channel_id}
                disabled={saving}
                onSelect={(channel_id) => setSettings({ ...settings, channel_id })}
              />
              <SlackChannelPicker
                channels={data.channels}
                channelId={settings.reminder_channel_id ?? ''}
                disabled={saving}
                label="당일 리마인더 채널"
                onSelect={(reminder_channel_id) => setSettings({ ...settings, reminder_channel_id })}
              />
              {settings.reminder_channel_id ? (
                <button type="button" onClick={() => setSettings({ ...settings, reminder_channel_id: null })}>
                  공지 채널과 같게 설정
                </button>
              ) : (
                <p>리마인더 채널을 선택하지 않으면 공지 채널로 발송합니다.</p>
              )}
              <label>
                변경할 회의 날짜
                <input
                  type="date"
                  value={settings.next_meeting_date ?? ''}
                  onChange={(event) => setSettings({ ...settings, next_meeting_date: event.target.value || null })}
                />
              </label>
              <p>기본 일정은 수요일 오후 9시입니다. 확인 DM이 발송되기 전까지 해당 회차의 날짜를 변경할 수 있습니다.</p>
              <label>
                <input
                  type="checkbox"
                  checked={settings.enabled}
                  disabled={!data.configured && !settings.enabled}
                  onChange={(event) => setSettings({ ...settings, enabled: event.target.checked })}
                />
                정기회의 자동화 사용
              </label>
              <button
                type="submit"
                disabled={
                  Boolean(conflict) ||
                  !settings.approver_id.trim() ||
                  !settings.channel_id ||
                  (settings.enabled && !data.configured)
                }
              >
                {saving ? '저장 중…' : '설정 저장'}
              </button>
            </fieldset>
          </form>
          {conflict && (
            <button
              type="button"
              onClick={() => {
                setSettings(conflict.settings ?? initialSettings);
                setConflict(undefined);
                setMessage('최신 설정을 불러왔습니다.');
              }}
            >
              최신 설정 불러오기
            </button>
          )}
          <h3>최근 정기회의</h3>
          {data.meetings.length === 0 ? (
            <p>기록된 회의가 없습니다.</p>
          ) : (
            <ul>
              {data.meetings.map((meeting) => (
                <li key={meeting.meeting_date}>
                  {meeting.meeting_date} {formatMeetingTime(meeting.meeting_time)} · {meetingLabels[meeting.state]}
                  {meeting.notion_url && (
                    <>
                      {' '}
                      · <a href={meeting.notion_url}>Notion 회의록</a>
                    </>
                  )}
                  {meeting.slack_ts && (
                    <>
                      {' '}
                      ·{' '}
                      <a
                        href={`https://slack.com/archives/${meeting.channel_id}/p${meeting.slack_ts.replace('.', '')}`}
                      >
                        Slack 공지
                      </a>
                    </>
                  )}
                  {meeting.reminder_state === 'sent' && ' · 당일 리마인더 발송 완료'}
                  {meeting.reminder_state === 'needs_review' && ' · 당일 리마인더 발송 확인 필요'}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <p role="status">{message}</p>
    </section>
  );
}
