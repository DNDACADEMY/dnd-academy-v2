# 운영진 지원현황 동기화

관리자에서 **모집 관리 → 운영진 지원현황**을 열면 전체 접수, 분야별 건수, 이름·접수 시각이 표시됩니다. 모집 담당 권한이 필요합니다.

## 연결 설정

1. 운영진 Google Form이 응답을 저장하는 스프레드시트를 준비하고, 기존 Google Sheets 서비스 계정에 읽기 권한을 부여합니다.
2. Vercel의 웹 프로젝트에 다음 서버 전용 환경 변수를 설정합니다.
   - `DND_ORGANIZER_APPLICATION_SOURCE`에는 스프레드시트 ID, 응답 탭 이름, 시트 시간대 및 세 열의 실제 헤더를 JSON 객체로 설정합니다.
   - `DND_ORGANIZER_APPLICATION_WORKER_SECRET`에는 이 워커 전용 비밀값을 설정합니다.
   - 기존 `GOOGLE_CLIENT_EMAIL`, `GOOGLE_PRIVATE_KEY`와 `DND_APP_ENCRYPTION_KEY`를 사용합니다.
3. 대상 Supabase에 마이그레이션을 적용합니다. Vault의 `dnd_organizer_applications_url`을 해당 배포의 `/api/internal/organizer-applications` URL로 설정하고, `dnd_organizer_applications_worker_secret`에는 같은 워커 비밀값을 설정합니다. Vercel 보호가 걸린 프리뷰를 테스트할 경우 `dnd_organizer_applications_preview_bypass` 설정도 사용합니다.
4. [정각 작업](../infra/organizer-application-sync.sql)을 등록합니다. 첫 실행까지 기다리거나 인증된 워커에 현재 정각의 `hourAt`을 보내 연결을 검증합니다. 개발 환경에서는 별도의 가상 응답 시트와 개발용 DB로 검증합니다.

```json
{
  "spreadsheetId": "<운영진 지원 응답 시트 ID>",
  "tab": "설문지 응답 시트1",
  "timeZone": "Asia/Dili",
  "timestampHeader": "타임스탬프",
  "nameHeader": "1. 성함",
  "positionHeader": "7. 지원하고자 하는 운영진 포지션을 선택해주세요."
}
```

시트의 시간대를 실제 값으로 설정합니다. 화면에서는 한국 시간으로 표시합니다. 정각마다 필요한 세 열을 읽고 해당 소스의 최신 스냅샷을 원자적으로 교체합니다. 같은 시간대에 성공한 스냅샷은 재실행해도 유지되고, 읽기에 실패하면 직전 성공 결과가 표시됩니다. **다시 조회**는 DB에 저장된 결과를 새로 확인합니다.

재사용한 응답 시트에 종료된 모집 데이터가 있으면 해당 소스의 `organizer_application_sync.visible_after`에 마지막 이전 접수 시각을 설정합니다. 이 시각보다 늦은 응답만 총계, 분야별 건수, 목록에 표시됩니다. 정각 동기화 뒤에도 기준 시각은 유지됩니다.
