# 합격 조회와 CMS 프리뷰 운영

데이터를 쓰는 홈페이지와 Passboard 검증은 운영 명단과 분리한 개발 Supabase에서 수행한다. 조직 프리뷰를 사용할 때는 연결된 Supabase가 테스트용인지 먼저 확인한다. 16기 설정은 2026년 12월 19일 00:00 KST를 사용한다. 프리뷰에서 발표 시각 전후를 검증할 때는 별도의 가상 기수·이벤트를 현재 이벤트로 선택한다. 테스트는 DB의 실제 시각을 사용한다.

## 개발 환경

- Supabase 마이그레이션은 `supabase/migrations` 순서로 적용한다. 호스팅 프로젝트에서는 Auth의 신규 사용자 가입 허용을 끈다. 관리자 이메일은 Auth에 먼저 등록하고 `admin_accounts.active`와 `admin_permissions`의 `admissions` 또는 `content` 권한을 지정한다. 퇴임이나 권한 변경 시 해당 행을 비활성화하거나 권한 행을 삭제한다.
- 홈페이지 프리뷰에는 `DND_SUPABASE_URL`, `DND_SUPABASE_PUBLISHABLE_KEY`, `DND_SUPABASE_SERVICE_KEY`, `DND_APP_ENCRYPTION_KEY`, `DND_APP_SEARCH_KEY`, `DND_CMS_CONTENT=enabled`, `DND_PASSBOARD_ORIGINS`, `NEXT_PUBLIC_DND_PASSBOARD_URL`를 설정한다. 암호화 키와 검색 키는 환경별로 독립적인 32바이트 base64 값이다. 개발용 비밀값은 해당 프리뷰 환경의 서버 변수로 관리한다. 상시 운영 변수는 Production 범위에서 별도로 관리한다. Storage 요청에 JWT가 필요한 개발 프로젝트는 서버 전용 `service_role` 키를 사용한다.
- Passboard 프로젝트의 루트는 `services/passboard`다. 홈페이지 프리뷰 주소를 Passboard 서버의 `DND_ADMISSIONS_API_URL`에 설정한다. 보호된 홈페이지 프리뷰에 연결할 경우 Passboard 서버에만 `DND_ADMISSIONS_VERCEL_BYPASS`를 설정한다. 프록시를 거치는 요청의 제한 기준을 유지하려면 두 프로젝트에 같은 `DND_ADMISSIONS_PROXY_KEY`를 설정한다.
- 제출 링크를 확인하려면 홈페이지에 `DND_CONTENT_SUBMISSIONS=enabled`를 추가한다. Vercel 큐 트리거는 `apps/web/vercel.json`에서 관리한다. 별도 내부 워커를 쓰는 환경에만 `DND_SUBMISSION_WORKER_SECRET`이 필요하다.
- 미디어 저장소는 배포 환경의 설정을 따른다. 개발 프리뷰의 신규 업로드는 아래 AWS 설정을 사용한다. 20 MiB 초과 PDF는 최적화 후보의 페이지별 텍스트와 링크를 비교하고 한글 검색과 확대 화질을 확인한다. 파일 상한과 업로드 방식은 해당 프로젝트 설정을 따른다.
- PDF.js는 관리자 브라우저에서 후보 비교에 필요할 때 로드한다. 압축 엔진 채택 전까지 압축 후보는 로컬 PDF 도구에서 생성한다.
- 공개 중단은 홈페이지와 사이트맵에서 게시본을 숨긴다. 이미 공유한 공개 파일의 회수는 별도 작업이다. 미연결 파일을 정리할 때는 초안·게시본·이전 판본 및 이관 매핑의 참조를 먼저 조회한다.

## 기존 홈페이지 데이터 재구성 및 대조

```sh
python3 scripts/import-cms.py dry-run
python3 scripts/import-cms.py sql | psql -X -v ON_ERROR_STOP=1
python3 scripts/import-cms.py verify | psql -X -v ON_ERROR_STOP=1
psql -X -v ON_ERROR_STOP=1 -f supabase/tests/admissions-cms.sql
```

`psql`은 대상 개발 DB의 연결 설정을 사용한다. 이관은 프로젝트 109건, 운영진 48명, 후기 185건을 숫자 ID 그대로 등록하고 시퀀스를 맞춘다. 다시 실행하면 같은 원본으로 이관된 행을 건너뛴다. 겹치는 미이관 ID가 있으면 트랜잭션이 중단된다. 별도 누적 프로젝트 지표는 113이다. 미연결 후기 12건과 기수 미상 2건을 보존한다. 후기 20번은 5기, 참조 프로젝트 26번은 3기다. 후기 이메일 열은 현재 소스에서 제거했다. 과거 Git 커밋의 기록은 저장소 관리 범위에서 별도로 다룬다.

`python3 scripts/import-cms.py media-keys`는 원본 S3 객체 293개의 후보 목록을 만든다. 다른 환경에 미디어를 연결할 때는 `cms_legacy_media`의 원본 해시와 `media_assets`의 게시본 해시를 각각 대조하고, `assets.dnd.ac`에서 읽은 게시본의 바이트와 체크섬을 확인한다. 검증된 게시본만 연결한다.

## 운영 지원자 원본 대조

과거 MySQL은 읽기 전용 일관 스냅샷, 이벤트 시간대, 암복호화 구성에 대한 접근이 필요하다. 16기는 담당자가 확정한 직군별 원본 명단과 발표 결과를 사용한다. 별도 개발 리허설에서 동의한 범위의 데이터만 처리한다.

1. Spring의 이벤트·지원자·결과를 기수와 이벤트 ID로 매핑한다. 직군·상태별 원본 건수와 누락·중복·이벤트 없는 행을 확인한다. Spring은 이름과 이메일의 공백·대소문자를 변경하지 않고 UTF-8을 HMAC 입력에 사용한다.
2. 구 암호문을 권한 제한 환경에서 복호화한다. 새 환경의 암호화 키와 HMAC으로 다시 저장하며 명단 등록과 결과 반영을 독립적으로 검증한다. 동일 조회 키에 직군이 충돌하거나 서로 다른 결과가 있으면 담당자 확인까지 보류한다.
3. 저장 전후 상태별 건수, 동일 키 중복, 새 암복호화 왕복, 공개 기간 오류, 일치·불일치와 네 가지 계약 응답을 대조한다. 별도 계정·갱신 토큰과 제출 프로젝트·멤버 후기·제출 링크는 보존 범위를 별도로 확정한다.

기수와 지원자 엑셀은 `ExcelImport` 인터페이스와 관리자 준비 상태를 제공한다. 양식 확정 후 실제 파서를 연결한다. 개별 심사 결과 및 결과 CSV 반영은 모집 관리에서 처리한다.

### AWS 미디어 전송

S3 모드에서는 기존 `assets.dnd.ac`가 연결된 S3와 CloudFront를 사용합니다. 환경별 OIDC 역할과 허용 Origin은 각 배포 대상에 맞춰 지정합니다. CMS 전송은 `s3/cms/drafts/`와 `s3/cms/published/`를 사용합니다. 기존 CloudFront 접근 정책에 초안 접두어의 읽기 거부를 추가하고, 관리자 프리뷰의 정확한 Origin에만 CMS 업로드 헤더와 서명 조회를 허용합니다. 오래된 미완료 멀티파트 업로드의 정리 규칙도 초안 접두어에 적용합니다.

[`infra/dnd-cms-media-preview.yml`](../infra/dnd-cms-media-preview.yml)의 IAM 역할은 지정한 Vercel 프로젝트의 Preview OIDC 주체와 두 접두어만 허용합니다. Preview 환경에 `DND_CMS_UPLOAD_PROVIDER=s3`, `DND_CMS_S3_BUCKET`, `DND_CMS_S3_REGION`, `DND_CMS_AWS_ROLE_ARN`, `DND_CMS_MEDIA_CDN_ORIGIN=https://assets.dnd.ac` 및 해당 환경의 `DND_CMS_UPLOAD_LIMIT_BYTES`를 설정합니다. AWS에는 Vercel OIDC 제공자를 등록합니다. 장기 AWS 키는 Vercel에 등록할 필요가 없습니다.

콘텐츠 권한이 있는 운영자만 `POST /api/admin/media`의 `upload` 요청으로 UUID 기반 초안 키와 만료되는 서명 URL을 받습니다. 소형 파일은 선언한 길이·MIME·캐시 헤더를 서명한 단일 PUT을 사용합니다. 6 MiB를 초과하면 같은 API의 `resume`으로 누락 조각의 URL을 받아 전송을 재개합니다. `verify`는 예약 소유자와 실제 크기·형식·해시를 검사합니다. PNG·JPEG는 브라우저에서 WebP로 변환한 다음 전송하고, WebP의 실제 형식은 서버에서도 확인합니다. 초안 응답은 `private, no-store`이며, 게시 파일은 새 객체 키로 복사해 `public, max-age=31536000, immutable`을 적용합니다. 기존 Supabase 미디어는 원래 키에서 계속 읽습니다.

## 제출 게시 자동 복구

Vercel Queue는 정상 승인 직후 작업을 전달한다. 첫 전달에 실패해도 DB에 저장된 작업 ID를 관리자에게 반환한다. Supabase Cron은 1분마다 30초 이상 대기 중이거나 점유가 만료된 작업을 확인하고, 처리할 작업이 있을 때만 내부 워커를 호출한다. 큐 소비자와 내부 워커는 같은 DB 작업 점유를 사용한다.

1. 배포 환경의 서버 변수 `DND_SUBMISSION_WORKER_SECRET`을 설정한다. 해당 환경의 Supabase Vault에 같은 값을 `dnd_submission_recovery_worker_secret`으로 저장한다. 다른 환경과 값을 공유하지 않는다.
2. 같은 Vault에 해당 배포의 HTTPS `/api/internal/submission-publications` 전체 주소를 `dnd_submission_recovery_url`로 등록한다. 프리뷰를 보호하는 환경에는 별도로 승인된 자동화 접근 토큰을 `dnd_submission_recovery_preview_bypass`로 넣을 수 있다.
3. 환경의 Supabase SQL Editor에서 [스케줄 등록 SQL](../infra/submission-publication-recovery.sql)을 실행한다. 같은 이름으로 다시 실행하면 스케줄을 갱신한다.
4. 별도 테스트 데이터로 첫 전송 없이 DB에 대기 작업이 저장된 상황을 확인한다. 수동 재전송 없이 작업이 게시로 끝나는지, 같은 작업에 승인 결정이 1건인지 확인한다. 문제가 있으면 Supabase의 Cron 실행 이력과 HTTP 응답 상태, 관리자 게시 상태를 대조한다.

스케줄만 중지할 때는 대상 Supabase에서 `select cron.unschedule('dnd-submission-publication-recovery');`를 실행한다.

### 관리자 접수 현황 시트 연결

`/admin`의 모집 관리 → 접수 현황은 현재 기수를 기본으로 선택하고 저장된 최신 시간별 집계를 조회한다. 탭이 열려 있으면 매시 01분에 저장값을 다시 조회한다. `GOOGLE_CLIENT_EMAIL`, `GOOGLE_PRIVATE_KEY`와 다음 JSON을 서버 환경 변수 `DND_APPLICATION_COUNT_SOURCES`에 설정한다. 기수 번호는 화면에 표시하는 기수 값이다.

```json
{
  "16": {
    "designer": { "spreadsheetId": "replace_with_designer_sheet_id", "tab": "설문지 응답 시트1" },
    "developer": {
      "spreadsheetId": "replace_with_developer_sheet_id",
      "tab": "설문지 응답 시트1",
      "positionHeader": "9. 본인의 포지션을 선택해주세요.",
      "positionValues": {
        "백엔드": "backend",
        "프론트엔드": "frontend",
        "Android 앱": "android",
        "iOS 앱": "ios"
      }
    }
  }
}
```

응답 탭 첫 행의 질문 제목과 선택지를 정확히 사용한다. 접수 시각 열의 기본 제목은 `타임스탬프`이며 시트에 따라 `timestampHeader`로 지정할 수 있다. 개발자 직군을 별도로 받는 기수는 실제 선택지를 `reactNative` 또는 `flutter`에 매핑할 수 있다. Google 서비스 계정에는 두 응답 파일의 뷰어 권한을 부여한다. 서버는 읽기 전용 범위를 요청하고 집계값만 브라우저에 반환한다.

Supabase Cron은 `0 * * * *`에 내부 워커 `/api/internal/admission-application-counts`를 호출한다. 한국 시각도 매시 00분이다. 워커는 모집 시작·마감 사이의 정각만 처리하며, 마감과 정각이 같으면 마지막 집계에 포함한다. 기수 및 정각당 관측값은 한 건만 저장한다.

1. 해당 환경에 `20261201000100_admission_application_count_snapshots.sql` 마이그레이션을 적용한다.
2. Vercel 서버 환경 변수 `DND_APPLICATION_COUNTS_WORKER_SECRET`와 Supabase Vault의 `dnd_application_counts_worker_secret`에 같은 값을 설정한다.
3. Vault의 `dnd_application_counts_url`에 해당 환경의 HTTPS 워커 주소를 저장한다. Vercel 보호 프리뷰에는 필요 시 `dnd_application_counts_preview_bypass`를 설정한다.
4. [Cron 등록 SQL](../infra/admission-application-count-snapshots.sql)을 해당 Supabase 프로젝트에 적용한다.

과거 집계는 접수 현황에서 한국시간 날짜별로 조회한다. `20261201000200_application_count_history.sql`은 관측 출처와 조회에 필요한 DB 함수를 추가한다. 이전 응답의 일회 이관은 운영 SQL로 수행하고, 관리자 화면은 저장된 기록을 읽는다.

### 관리자 접수 현황 GA4 연결

접수 현황의 모집 유입 영역은 모집 설정에 연결된 기수의 GA4 데이터를 보여 준다. GA4 보고서와 기존 Supabase 접수 집계는 각각 조회한다. 폼 이동률은 `application_form_click`이 한 번 이상 발생한 세션의 비율이고, 디자이너·개발자 폼 클릭 수에는 같은 세션의 반복 클릭도 포함된다. 직군별 접수 건수는 Google Forms 기준이다.

1. 운영 웹 스트림의 시간대를 설정하는 GA4 속성에서 보고 시간대로 `Asia/Seoul`을 사용한다. 해당 속성에서 웹 스트림의 향상된 측정 → 페이지 조회 → 브라우저 기록 변경 기반 페이지 변경을 끈다. 웹이 첫 접속과 내부 경로 변경 시 각각 페이지뷰를 전송한다.
2. `application_form_click`을 핵심 이벤트로 등록한다. 이벤트 범위 맞춤 측정기준은 이벤트 매개변수 `form_type`과 `recruitment_cohort`를 등록한다. `button_placement`는 버튼별 분석이 필요할 때 이벤트 범위 측정기준으로 등록한다.
3. Google Cloud에서 Google Analytics Data API를 활성화하고, 서버의 `GOOGLE_CLIENT_EMAIL` 서비스 계정에 대상 GA4 속성 뷰어 권한을 부여한다. 기존 서버 변수 `GOOGLE_PRIVATE_KEY`를 사용한다.
4. 서버 환경 변수 `DND_GA4_PROPERTY_ID`에는 숫자 속성 ID, `DND_GA4_RECRUITMENT_TRACKING_START_DATE`에는 위 설정과 이벤트 수집이 시작된 KST 날짜를 `YYYY-MM-DD`로 설정한다. 공개 수집에는 `NEXT_PUBLIC_GA_MEASUREMENT_ID`를 사용한다. 프리뷰 이벤트는 운영 측정 ID와 별도인 테스트 스트림에서 확인한다.
5. 모집 기간에 메인에서 프로젝트로 새로고침 없이 이동하고 두 폼 링크를 클릭한다. GA4 DebugView에서 공개 경로당 페이지뷰 한 건과 실제 링크 클릭당 폼 이벤트 한 건을 확인한다. 모집 담당 계정으로 관리자 접수 현황의 GA4 지표를 대조한다.

GA4 보고서는 KST 날짜 단위로 모집 일정과 측정 가능 기간이 겹치는 범위를 조회한다. 모집 첫날이나 마지막 날 중 모집 시간 밖의 세션도 포함될 수 있다. GA4 데이터 처리에는 시간이 걸리고, 서버 보고서 결과는 15분간 캐시된다. 운영 사이트 세션 기준으로 표시하며 홍보 링크의 `utm_source`가 유입 출처에 반영된다. 프리뷰 호스트의 트래픽은 운영 보고서에 포함되지 않는다.

- [GA4 내부 페이지 이동 측정](https://developers.google.com/analytics/devguides/collection/ga4/single-page-applications)
- [GA4 Data API](https://developers.google.com/analytics/devguides/reporting/data/v1)

## Slack 예약 공지 발송 확인 워커

주차 공지와 별도 공지의 발송 확인은 서버에서 진행합니다. Slack의 실제 메시지에서 예약과 같은 식별자를 찾고 DB에 발송 시각과 메시지 시각을 함께 기록합니다. 관리자 화면은 저장된 발송 결과를 읽습니다. 예약 시각 이후 최대 24시간 동안 확인하고, 그동안 확인되지 않은 공지는 화면에 `상태 확인 필요`로 표시합니다.

1. 대상 Supabase에 `20261205000200_slack_notice_receipt_worker.sql`을 적용합니다.
2. Vercel에 `DND_SLACK_NOTICE_RECEIPTS_WORKER_SECRET`을 설정합니다. 기존 디디 봇 토큰의 채널 메시지 조회 권한도 필요합니다.
3. 같은 환경의 Supabase Vault에 `dnd_slack_notice_receipts_url`과 `dnd_slack_notice_receipts_worker_secret`을 저장합니다. URL은 웹 배포의 `/api/internal/slack-notice-receipts` 경로이며 비밀값은 Vercel 설정과 같습니다. 보호된 프리뷰에서는 기존 방식처럼 `dnd_slack_notice_receipts_preview_bypass`를 사용할 수 있습니다.
4. [Cron 등록 SQL](../infra/slack-notice-receipts.sql)을 적용합니다. 매분 확인이 필요한 공지가 있을 때 워커를 호출합니다.
