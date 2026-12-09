import { Button } from '@dnd-academy/ui';
import clsx from 'clsx';
import { AnimatePresence, motion } from 'motion/react';
import { ReactElement, RefObject, useEffect, useId, useRef } from 'react';
import { useOnClickOutside, useScrollLock } from 'usehooks-ts';

import GlobalPortal from '@/components/global/GlobalPortal';
import { useModalContext } from '@/components/molecules/Modal/components/ModalProvider';
import { CloseIcon } from '@/lib/assets/icons';

import styles from './index.module.scss';

type Props = {
  title: string;
  size?: 'small' | 'medium' | 'large';
  children: ReactElement;
};

const FOCUSABLE_SELECTOR =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

function ModalContentsBase({ children: child, title, size = 'medium' }: Props) {
  const modalContentsRef = useRef<HTMLDivElement>(null);
  const { open, toggle } = useModalContext();
  const titleId = useId();

  // FIX - https://github.com/juliencrn/usehooks-ts/issues/602
  useOnClickOutside(modalContentsRef as RefObject<HTMLDivElement>, () => toggle(false));
  useScrollLock({ autoLock: open });

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const initialTarget =
      modalContentsRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ?? modalContentsRef.current;
    initialTarget?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        toggle(false);
        return;
      }

      if (event.key === 'Tab' && modalContentsRef.current) {
        const focusables = Array.from(modalContentsRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];

        if (event.shiftKey) {
          if (document.activeElement === first || !modalContentsRef.current.contains(document.activeElement)) {
            event.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last || !modalContentsRef.current.contains(document.activeElement)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus?.();
    };
  }, [open, toggle]);

  return (
    <GlobalPortal>
      <AnimatePresence>
        {open && (
          <motion.div
            className={clsx(styles.modalWrapper)}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <motion.div
              ref={modalContentsRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              className={clsx(styles.modalBox, styles[size])}
              initial={{ y: 50, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 50, opacity: 0 }}
              transition={{
                type: 'spring',
                stiffness: 300,
                damping: 30,
                duration: 0.3,
              }}
            >
              <div className={styles.header}>
                <h2 id={titleId} className={styles.title}>
                  {title}
                </h2>
                <Button
                  type="button"
                  aria-label="모달 닫기"
                  className={styles.closeButton}
                  onClick={() => toggle(false)}
                  icon={<CloseIcon />}
                />
              </div>
              {child}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </GlobalPortal>
  );
}
export default ModalContentsBase;
