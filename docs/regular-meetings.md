# 정기회의 확인과 Slack 공지

콘텐츠 담당자는 관리자 **Slack 공지 · 알림 → 정기회의 자동 공지**에서 Slack 이름으로 확인 담당자를 검색해 선택하고, 디디가 참여 중인 발송 채널을 고릅니다. 기수와 별개인 운영진 공지 설정입니다.

- 화요일 09:00 KST에 그 주 확인 요청을 생성하고 디디가 지정 담당자에게 DM을 보냅니다.
- 담당자가 수요일 00:00 KST 전에 **진행**을 누르면 수요일 21:00 정기회의를 확정합니다. 승인을 받는 즉시 그 수요일 날짜의 회의록을 만들거나 같은 날짜의 회의록을 재사용합니다. 회의록 링크가 준비되면 채널에 공지합니다.
- 담당자가 **휴회**를 누르거나 화요일이 끝날 때까지 응답하지 않으면 회의록과 공지는 생성하지 않습니다. 관리자에는 **담당자 휴회**와 **미응답 자동 휴회**가 따로 표시됩니다.
- 이미 보낸 확인 요청은 해당 날짜의 담당자와 채널을 유지합니다. 설정 변경은 다음 확인 요청에 반영됩니다. 자동화를 끄면 아직 공지 처리를 시작하지 않은 회의를 중지합니다.
- Notion 페이지를 저장한 뒤 Slack 공지에 실패한 경우 결과에 회의록 링크가 남습니다. 외부 전송 결과를 확정하기 어려우면 관리자에 **발송 결과 확인 필요**로 표시합니다. 채널 이력을 확인해 중복 발송을 피합니다.

## 환경 연결

1. DND 회의록 데이터베이스에 Notion 연결의 읽기 및 콘텐츠 삽입 권한을 부여합니다. 데이터 소스 ID를 확인합니다. 기존 필드는 제목 `Name`과 날짜 `회의 날짜`입니다.
2. 디디의 Slack 앱에서 메시지 탭과 버튼 상호작용을 설정하고, 담당자 검색에 필요한 봇 권한 `users:read`를 부여합니다. 정기회의 버튼 처리 URL은 `/api/slack/regular-meeting-actions`입니다. 앱에 기존 상호작용 URL이 있다면 해당 경로에서 정기회의 버튼도 전달하도록 설정합니다.
3. Vercel에 기존 `SLACK_BOT_TOKEN`과 함께 `DND_MEETING_NOTION_TOKEN`, `DND_MEETING_NOTION_DATA_SOURCE_ID`, `DND_MEETING_SLACK_SIGNING_SECRET`, `DND_MEETING_SLACK_TEAM_ID`, `DND_MEETING_WORKER_SECRET`을 설정합니다.
4. DB 마이그레이션을 적용합니다. Supabase Vault의 `dnd_regular_meetings_url`에 같은 환경의 `/api/internal/regular-meetings` 전체 URL을 저장하고, `dnd_regular_meetings_worker_secret`에는 워커 비밀값을 저장합니다. 보호된 프리뷰에서만 `dnd_regular_meetings_preview_bypass`를 함께 설정합니다. [Cron SQL](../infra/regular-meetings.sql)을 적용합니다.
5. 관리자에 검증용 담당자와 테스트 채널을 선택합니다. 테스트 환경에서 DM 수신, 버튼 응답, 기존 또는 신규 Notion 페이지 링크, 채널 게시와 관리자 결과를 확인한 뒤 운영 설정을 활성화합니다.

Cron은 5분 단위로 확인 요청과 미처리 승인을 확인합니다. 응답 마감은 Slack 요청을 서버가 받은 시각으로 판단합니다.
