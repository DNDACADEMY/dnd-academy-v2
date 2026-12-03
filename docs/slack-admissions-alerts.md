# 모집 Slack 알림 연결

## 프리뷰 설정

1. Slack 워크스페이스에 검증용 봇 앱을 설치한다. Bot Token Scopes에 공개 채널 조회용 `channels:read`, 메시지 발송용 `chat:write`를 추가한다. 테스트 채널이 비공개면 `groups:read`도 추가한다. 봇을 승인된 테스트 채널에만 초대한다. [Slack 봇 채널 목록](https://docs.slack.dev/reference/methods/users.conversations/) · [Slack 메시지 발송](https://docs.slack.dev/reference/methods/chat.postMessage/)
2. 격리된 Supabase 프로젝트에 `20261203000400_slack_admissions_alerts.sql`과 `20261203000500_stop_slack_admissions_recovery_alerts.sql`을 순서대로 적용한다. 프리뷰의 모집 일정과 집계는 가상 기수 데이터로 준비한다.
3. Vercel 웹 프로젝트에서 검증 브랜치 Preview 범위에만 `SLACK_BOT_TOKEN`과 `DND_SLACK_ADMISSIONS_WORKER_SECRET`을 비밀 환경변수로 등록한다. 해당 프리뷰는 격리 Supabase를 가리켜야 한다.
4. 격리 Supabase Vault에 `dnd_slack_admissions_url`로 실제 프리뷰의 `/api/internal/slack-admissions-alerts` HTTPS 주소를 넣고, `dnd_slack_admissions_worker_secret`에는 같은 워커 인증값을 넣는다. 보호된 프리뷰에 자동화용 접근값이 있는 경우 `dnd_slack_admissions_preview_bypass`에 등록한다.
5. 격리 Supabase에서 [Cron 등록 SQL](../infra/slack-admissions-alerts.sql)을 실행한다. 모집 담당 계정으로 `/admin?section=admissions&tab=slack-alerts`에서 테스트 채널을 검색해 테스트 발송한 뒤, 각 알림 설정을 저장한다.

## 자동 발송 기준

- 기존 정각 집계는 그대로 실행되며, 알림 워커는 5분 간격으로 Supabase의 저장된 집계를 확인한다.
- 요약은 모집 기간의 KST 날짜별 한 번 전송한다. 오늘 순증은 마지막 정상 누적과 전일 마지막 정상 누적의 차이다. 모집 첫날에는 0을 기준으로 삼으며, 비교에 필요한 집계가 없으면 순증 미확인으로 표시한다.
- 모집 일정에 등록한 지원 폼의 저장된 정각 집계가 15분 뒤에도 부족하면 지연으로 기록한다. 같은 장애가 계속되는 동안 메시지를 한 번만 보낸다. 해당 정각 또는 이후 정각의 정상 집계가 들어오면 내부 지연 상태를 해제해 새 지연을 감지할 수 있도록 한다. 백필로는 지연 상태를 해제하지 않는다.
- 알림 워커가 발송 전에 봇의 현재 채널 참여 여부를 확인한다. 외부 워크스페이스와 공유된 Slack Connect 채널은 선택과 발송 대상에서 제외한다.
- Slack이 `429`를 반환하면 대기 후 재시도한다. 메시지가 이미 전달됐는지 확인할 수 없는 응답이나 워커 중단은 `Slack 확인 필요`로 표시한다.

프리뷰 확인 후 설정을 끄고, 격리 프로젝트의 `dnd-slack-admissions-alerts` Cron을 중지한다. 운영 활성화는 별도 배포와 채널 연결 단계에서 수행한다.
