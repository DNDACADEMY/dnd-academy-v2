'use client';

import { Button, ButtonProps } from '@dnd-academy/ui';
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';

import Modal from '@/components/molecules/Modal';
import sendGA4Event from '@/lib/apis/analytics';
import { GA_EVENT } from '@/lib/constants/gaEvent';

import styles from './index.module.scss';

export type ApplyButtonPlacement = 'home_hero' | 'organizers_hero' | 'footer' | 'share_section';

type Props = {
  children?: ReactElement<ButtonProps>;
  cohort: number;
  placement: ApplyButtonPlacement;
  designerUrl: string | null;
  developerUrl: string | null;
};

function ApplyModal({ children: child, cohort, placement, designerUrl, developerUrl }: Props) {
  if (!isValidElement<ButtonProps>(child)) {
    return null;
  }

  const label = <span key="default-label">{`${cohort}기 지원하기`}</span>;
  const children: ReactNode = child.props.children ? (
    <>
      {label}
      {child.props.children}
    </>
  ) : (
    label
  );

  const trackFormClick = (formType: 'designer' | 'developer') => {
    sendGA4Event(GA_EVENT.APPLICATION_FORM_CLICK, {
      recruitment_cohort: String(cohort),
      form_type: formType,
      button_placement: placement,
    });
  };

  return (
    <Modal>
      <Modal.OpenButton>
        {/* NOTE - cloneElement로 지원 모달 오픈 동작과 기본 라벨을 주입하는 계약입니다. 변경 시 버튼 클릭 플로우를 함께 확인해야 합니다. */}
        {cloneElement(child, child.props, children)}
      </Modal.OpenButton>
      <Modal.ContentsBase title={`${cohort}기 지원하기`} size="small">
        <div className={styles.contentsWrapper}>
          <div className={styles.description}>
            <strong>DND</strong>
            {'는 개발자, 디자이너들의\n지원을 기다리고 있습니다💖\n\n어떤 유형으로 지원하시나요?'}
          </div>
          <div className={styles.buttonWrapper}>
            {designerUrl && (
              <Button
                isExternalLink
                href={designerUrl}
                onClick={() => trackFormClick('designer')}
                size="large"
                buttonType="purple"
                fullWidth
              >
                디자이너
              </Button>
            )}
            {developerUrl && (
              <Button
                isExternalLink
                href={developerUrl}
                onClick={() => trackFormClick('developer')}
                size="large"
                buttonType="primary"
                fullWidth
              >
                개발자
              </Button>
            )}
          </div>
        </div>
      </Modal.ContentsBase>
    </Modal>
  );
}

export default ApplyModal;
