# 모집 Slack 알림 연결

## 프리뷰 설정

1. Slack 워크스페이스에 검증용 봇 앱을 설치한다. Bot Token Scopes에 공개 채널 조회용 `channels:read`, 메시지 발송용 `chat:write`를 추가한다. 테스트 채널이 비공개면 `groups:read`도 추가한다. 봇을 승인된 테스트 채널에만 초대한다. [Slack 봇 채널 목록](https://docs.slack.dev/reference/methods/users.conversations/) · [Slack 메시지 발송](https://docs.slack.dev/reference/methods/chat.postMessage/)
2. 격리된 Supabase 프로젝트에 `20261203000400_slack_admissions_alerts.sql`, `20261203000500_stop_slack_admissions_recovery_alerts.sql`, `20261203000600_slack_admissions_summary_only.sql`, `20261203000700_schedule_slack_summary.sql`, `20261203000800_slack_summary_time_change.sql`을 순서대로 적용한다. 프리뷰의 모집 일정과 집계는 가상 기수 데이터로 준비한다.
3. Vercel 웹 프로젝트에서 검증 브랜치 Preview 범위에만 `SLACK_BOT_TOKEN`과 `DND_SLACK_ADMISSIONS_WORKER_SECRET`을 비밀 환경변수로 등록한다. 해당 프리뷰는 격리 Supabase를 가리켜야 한다.
4. 격리 Supabase Vault에 `dnd_slack_admissions_url`로 실제 프리뷰의 `/api/internal/slack-admissions-alerts` HTTPS 주소를 넣고, `dnd_slack_admissions_worker_secret`에는 같은 워커 인증값을 넣는다. 보호된 프리뷰에 자동화용 접근값이 있는 경우 `dnd_slack_admissions_preview_bypass`에 등록한다.
5. 모집 담당 계정으로 `/admin?section=admissions&tab=slack-alerts`에서 테스트 채널과 KST 시각을 선택해 저장한다. 저장과 동시에 일일 Cron이 등록된다. 기존 설정을 Vault 연결 후 재등록할 때는 [일정 재등록 SQL](../infra/slack-admissions-alerts.sql)을 사용한다.

## 자동 발송 기준

- 기존 정각 집계는 그대로 실행된다. 알림은 관리자가 지정한 KST 시각에 하루 한 번 시작하며, 스케줄은 UTC pg_cron에 변환해 저장한다.
- 요약은 모집 기간의 KST 날짜와 저장된 발송 시간 설정마다 한 번 전송한다. 시간을 바꿔 저장하면 새 시각에 다시 발송할 수 있다. 같은 시간을 다시 저장하거나 채널만 변경하면 추가 발송되지 않는다. 오늘 순증은 마지막 정상 누적과 전일 마지막 정상 누적의 차이다. 모집 첫날에는 0을 기준으로 삼으며, 비교에 필요한 집계가 없으면 순증 미확인으로 표시한다. 웹 프론트엔드와 모바일 직군은 합산하고, 지원 폼에 있는 세부 직군의 건수를 아래에 표시한다.
- 알림 워커가 발송 전에 봇의 현재 채널 참여 여부를 확인한다. 외부 워크스페이스와 공유된 Slack Connect 채널은 선택과 발송 대상에서 제외한다.
- Slack이 `429`를 반환하면 Retry-After 이상 기다린 뒤 같은 발송 건에 한해 재시도한다. 최초 발송을 포함해 최대 3회 시도한다. 메시지가 이미 전달됐는지 확인할 수 없는 응답이나 워커 중단은 `Slack 확인 필요`로 표시한다.

프리뷰 확인 후 알림 설정을 끄면 일일 Cron과 대기 중인 재시도 일정이 제거된다. 운영 활성화는 별도 배포와 채널 연결 단계에서 수행한다.

## 주차 공지 예약 발송 확인

주차 공지용 디디 봇에는 참여 중인 공개 채널용 `channels:history`와 비공개 채널용 `groups:history`가 필요하다. 범위를 추가한 뒤 Slack 워크스페이스에 앱을 재설치한다. [Slack 메시지 기록 조회](https://docs.slack.dev/reference/methods/conversations.history/)

예약 시각이 지난 뒤 해당 주차 공지 또는 대시보드를 열면 예약 채널·시각 범위에서 디디가 게시한 공지의 블록 식별자를 대조한다. 일치하면 Slack의 실제 발송 시각과 메시지 ID를 기록한다. 일치하는 메시지가 없거나 Slack 조회가 실패하면 예약 시각 경과 상태를 유지한다. 발송 식별자 도입 전의 기존 예약은 수동으로 Slack에서 확인한다.
