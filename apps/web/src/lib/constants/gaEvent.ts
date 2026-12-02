export const GA_EVENT = {
  PAGE_VIEW: 'page_view',
  APPLICATION_FORM_CLICK: 'application_form_click',
  PASS_BOARD_CLICK: 'pass_board_click',
} as const;

export type GAEvent = (typeof GA_EVENT)[keyof typeof GA_EVENT];
