import type { OnboardingSettings } from './onboarding-contract';

const defaultInitialPassSubject = '[DND {{기수}}] 최종 합격을 축하합니다!';
const defaultInitialPassBody = [
  '안녕하세요. IT 연합 동아리 DND입니다. DND {{기수}}에 합격하신 걸 진심으로 축하드립니다!',
  '',
  '**12/26(토)부터 DND {{기수}} 활동**이 본격적으로 시작될 예정입니다.',
  '{{기수}} 참여와 관련하여 **중요한 내용을 공유해드리오니 아래 내용 반드시 확인해주세요!**',
  '',
  '1️⃣ **DND 커뮤니티 슬랙 참여:** [[ 슬랙 참여하기 클릭! ]]({{슬랙초대링크}})',
  '- 저희는 대부분의 의사소통을 슬랙을 통해 진행하고 있습니다. 꼭! 가입해주세요.',
  '- 만약 접속이 되지 않는 경우, 본 메일로 회신 주시면 감사하겠습니다.',
  '- 위 슬랙에 먼저 가입하여 공지사항 확인 부탁드리겠습니다!',
  '',
  '2️⃣ 🗓️ **DND {{기수}} 일정 안내**',
  '- 12/26(토) {{기수}} OT (오프라인)',
  '- 1/4(월) 활동 시작',
  '- 3/6(토) 최종 발표',
  '',
  '3️⃣ 🎉 **OT 안내 — 여러분을 초대합니다!**',
  '드디어 DND {{기수}} 활동의 첫 시작을 함께할 오프라인 오리엔테이션이 다가왔습니다!',
  '이번 OT는 여러분이 앞으로 함께할 팀, 그리고 동료 참여자분들을 처음으로 직접 만나는 자리입니다. 화면 너머가 아닌 같은 공간에서 인사를 나누는 첫 순간인 만큼, 꼭 참여하셔서 자리를 빛내주시면 감사하겠습니다. 😊',
  '',
  '📅 **OT 일시 및 장소**',
  '- 일시: 12월 26일(토) 오후 1시',
  '- 장소: 마루180 이벤트홀 (지하 1층)',
  '- 위치: https://naver.me/xDJuzUCI',
  '',
  '운영진이 직접 들려드리는 생생한 이야기부터, 궁금했던 점을 바로 풀 수 있는 질의응답, 그리고 앞으로 두 달을 함께할 팀원들과 자연스럽게 친해질 수 있는 네트워킹까지 알차게 준비했습니다. 처음이라 낯설고 떨릴 수 있지만, 그 설렘을 함께 나눌 수 있는 자리이니 편한 마음으로 오셔서 즐겨주세요!',
  '',
  '⚠️ **DND {{기수}} 합류가 어렵다면?**',
  '{{기수}} 참여가 어려우신 경우 본 메일로 회신 부탁드립니다.',
  '12월 23일(수)까지 슬랙에 참여하지 않을 경우, 불참으로 간주하여 합격이 취소되는 점 참고 부탁드립니다.',
  '',
  '기타 가이드는 아래 링크를 참고해주시기 바랍니다.',
  '- [DND 온보딩 가이드](https://island-allium-288.notion.site/73f74db8853046afa06e5256a850468f?pvs=4)',
  '- [DND 활동 정책](https://island-allium-288.notion.site/DND-53511a46df7748899e8ed079ca0eee85?pvs=4)',
  '- [DND 합격자가 자주 묻는 질문](https://island-allium-288.notion.site/DND-3d98f496c1444a5088923a945f76cb0c?pvs=4)',
  '',
  '다시 한번 축하드린다는 말씀드리며, 슬랙과 OT에서 직접 뵙겠습니다!',
  '감사합니다.',
].join('\n');

const defaultWaitlistNoticeSubject = '[DND {{기수}}] 예비 합격 안내드립니다.';
const defaultWaitlistNoticeBody = [
  '안녕하세요, {{이름}}님. IT 연합 동아리 DND입니다.',
  '먼저 DND {{기수}} 모집에 관심 갖고 정성껏 지원해주셔서 진심으로 감사드립니다.',
  '',
  '{{이름}}님은 **DND {{기수}} {{직군}} 예비 합격자({{예비순위}})**로 선발되셨습니다.',
  '',
  '1️⃣ 🗓️ **추가 합격 안내 기간**',
  '- **12월 20일(일) ~ 12월 25일(금)**',
  '- 최종 합격자 중 결원이 발생할 경우, 예비 순위에 따라 개별적으로 추가 합격 안내 메일을 발송드릴 예정입니다.',
  '',
  '2️⃣ 📅 **DND {{기수}} 주요 일정 참고**',
  '- 12/26(토) 오후 1시: {{기수}} OT (오프라인 · 마루180 이벤트홀)',
  '- 1/4(월): 활동 시작',
  '- 3/6(토): 최종 발표',
  '',
  '⚠️ **추후 추가 합격 시 참여가 어렵다면?**',
  '일정 등의 사유로 추가 합격 시에도 참여가 어려우신 경우, 본 메일로 회신 부탁드립니다.',
  '',
  '기다려 주시는 동안 감사드리며, 좋은 소식으로 다시 연락드릴 수 있기를 바랍니다.',
  '감사합니다.',
].join('\n');

const defaultWaitlistPromotedSubject = '[DND {{기수}}] 추가 합격을 축하합니다!';
const defaultWaitlistPromotedBody = [
  '안녕하세요, {{이름}}님! IT 연합 동아리 DND입니다.',
  '**DND {{기수}} ({{직군}})** 추가 합격을 진심으로 축하드립니다!',
  '',
  '1️⃣ **DND 커뮤니티 슬랙 참여:** [[ 슬랙 참여하기 클릭! ]]({{슬랙초대링크}})',
  '- 저희는 대부분의 의사소통을 슬랙을 통해 진행하고 있습니다. 꼭! 가입해주세요.',
  '- 반드시 지원서에 작성한 이메일로 가입하신 뒤 공지사항을 확인해 주세요.',
  '',
  '⚠️ **DND {{기수}} 합류가 어렵다면?**',
  '{{기수}} 참여가 어려우신 경우 본 메일로 회신 부탁드립니다.',
  '안내드린 기한까지 슬랙에 참여하지 않을 경우, 불참으로 간주하여 합격이 취소되는 점 참고 부탁드립니다.',
  '',
  '기타 가이드는 아래 링크를 참고해주시기 바랍니다.',
  '- [DND 온보딩 가이드](https://island-allium-288.notion.site/73f74db8853046afa06e5256a850468f?pvs=4)',
  '- [DND 활동 정책](https://island-allium-288.notion.site/DND-53511a46df7748899e8ed079ca0eee85?pvs=4)',
  '- [DND 합격자가 자주 묻는 질문](https://island-allium-288.notion.site/DND-3d98f496c1444a5088923a945f76cb0c?pvs=4)',
  '',
  '다시 한번 축하드린다는 말씀드리며, 슬랙과 OT에서 직접 뵙겠습니다!',
  '감사합니다.',
].join('\n');

export function defaultOnboardingSettings(cohortId: number): OnboardingSettings {
  return {
    cohortId,
    slackInviteUrl: '',
    initialPassSubject: defaultInitialPassSubject,
    initialPassBody: defaultInitialPassBody,
    waitlistNoticeSubject: defaultWaitlistNoticeSubject,
    waitlistNoticeBody: defaultWaitlistNoticeBody,
    waitlistPromotedSubject: defaultWaitlistPromotedSubject,
    waitlistPromotedBody: defaultWaitlistPromotedBody,
    updatedAt: null,
  };
}

export function resolveOnboardingSettings(
  cohortId: number,
  stored?: Partial<Omit<OnboardingSettings, 'cohortId'>> | null,
): OnboardingSettings {
  const defaults = defaultOnboardingSettings(cohortId);
  if (!stored) return defaults;
  return {
    cohortId,
    slackInviteUrl: stored.slackInviteUrl ?? defaults.slackInviteUrl,
    initialPassSubject: stored.initialPassSubject || defaults.initialPassSubject,
    initialPassBody: stored.initialPassBody || defaults.initialPassBody,
    waitlistNoticeSubject: stored.waitlistNoticeSubject || defaults.waitlistNoticeSubject,
    waitlistNoticeBody: stored.waitlistNoticeBody || defaults.waitlistNoticeBody,
    waitlistPromotedSubject: stored.waitlistPromotedSubject || defaults.waitlistPromotedSubject,
    waitlistPromotedBody: stored.waitlistPromotedBody || defaults.waitlistPromotedBody,
    updatedAt: stored.updatedAt ?? null,
  };
}

export type OnboardingTemplateVars = {
  name: string;
  position: string;
  cohort: string;
  slackInviteUrl: string;
  waitlistRank?: number | null;
};

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function replaceVariables(template: string, vars: OnboardingTemplateVars) {
  const rankLabel = vars.waitlistRank ? `예비 ${vars.waitlistRank}순위` : '예비';
  const map: Record<string, string> = {
    이름: vars.name,
    name: vars.name,
    직군: vars.position,
    position: vars.position,
    기수: vars.cohort,
    cohort: vars.cohort,
    슬랙초대링크: vars.slackInviteUrl,
    slackInviteUrl: vars.slackInviteUrl,
    예비순위: rankLabel,
    waitlistRank: rankLabel,
  };
  return template.replace(
    /\{\{(이름|name|직군|position|기수|cohort|슬랙초대링크|slackInviteUrl|예비순위|waitlistRank)\}\}/g,
    (_, key) => {
      return map[key] ?? '';
    },
  );
}

function isSafeHttpUrl(url: string) {
  return /^https?:\/\/[^\s<>"')]+$/i.test(url);
}

function formatInlineHtml(rawLine: string) {
  const tokens: string[] = [];
  const stash = (html: string) => {
    const id = `__DND_TOKEN_${tokens.length}__`;
    tokens.push(html);
    return id;
  };

  let escaped = escapeHtml(rawLine);

  // Bracketed markdown links: [[ label ]](url) -> clickable [ label ]
  escaped = escaped.replace(/\[\[([^\]]+)\]\]\(([^)\s]+)\)/g, (_, label: string, url: string) => {
    if (!isSafeHttpUrl(url)) return `[${label}]`;
    return stash(
      `<a href="${url}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;font-weight:700;text-decoration:underline;">[${label}]</a>`,
    );
  });

  // Markdown links: [label](url)
  escaped = escaped.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label: string, url: string) => {
    if (!isSafeHttpUrl(url)) return label;
    return stash(
      `<a href="${url}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;font-weight:600;text-decoration:underline;">${label}</a>`,
    );
  });

  // Bare http(s) URLs not already stashed
  escaped = escaped.replace(/(https?:\/\/[^\s<>"')]+)/g, (url) => {
    if (!isSafeHttpUrl(url)) return url;
    return stash(
      `<a href="${url}" target="_blank" rel="noopener noreferrer" style="color:#2563eb;text-decoration:underline;">${url}</a>`,
    );
  });

  // Bold **text** and italic *text*
  escaped = escaped.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  escaped = escaped.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');

  return escaped.replace(/__DND_TOKEN_(\d+)__/g, (_, index) => tokens[Number(index)] ?? '');
}

function toPlainText(substituted: string) {
  return substituted
    .replace(/^#{1,3}\s+/gm, '')
    .replace(/\[\[([^\]]+)\]\]\(([^)\s]+)\)/g, (_, label: string, url: string) =>
      isSafeHttpUrl(url) ? `[${label}] (${url})` : `[${label}]`,
    )
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label: string, url: string) =>
      isSafeHttpUrl(url) ? `${label} (${url})` : label,
    )
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1$2');
}

function toHtmlBody(substituted: string) {
  const lines = substituted.replace(/\r\n/g, '\n').split('\n');
  const blocks: string[] = [];
  let paragraph: string[] = [];
  let listItems: string[] = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    blocks.push(
      `<p style="margin:0 0 14px;color:#1f2937;font-size:15px;line-height:1.7;">${paragraph.join('<br />')}</p>`,
    );
    paragraph = [];
  };

  const flushList = () => {
    if (!listItems.length) return;
    blocks.push(
      `<ul style="margin:0 0 16px;padding-left:20px;color:#1f2937;font-size:15px;line-height:1.7;">${listItems.join('')}</ul>`,
    );
    listItems = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }

    const headingMatch = /^#{1,3}\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      flushParagraph();
      flushList();
      blocks.push(
        `<h3 style="margin:22px 0 8px;color:#111827;font-size:17px;font-weight:700;line-height:1.4;">${formatInlineHtml(headingMatch[1])}</h3>`,
      );
      continue;
    }

    const listMatch = /^[-*]\s+(.+)$/.exec(trimmed);
    if (listMatch) {
      flushParagraph();
      listItems.push(`<li>${formatInlineHtml(listMatch[1])}</li>`);
      continue;
    }

    flushList();
    paragraph.push(formatInlineHtml(rawLine));
  }

  flushParagraph();
  flushList();

  return [
    "<div style=\"max-width:640px;margin:0 auto;padding:28px 28px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;color:#1f2937;word-break:keep-all;overflow-wrap:break-word;font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;\">",
    blocks.join(''),
    '</div>',
  ].join('');
}

export function renderOnboardingTemplate(template: string, vars: OnboardingTemplateVars) {
  const substituted = replaceVariables(template, vars);
  return {
    text: toPlainText(substituted),
    html: toHtmlBody(substituted),
  };
}
