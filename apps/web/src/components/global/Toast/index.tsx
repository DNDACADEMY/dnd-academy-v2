'use client';

import clsx from 'clsx';
import { AnimationDefinition, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { CloseIcon, ErrorCircleIcon, InfoCircleIcon, SuccessCircleIcon, WarningIcon } from '@/lib/assets/icons';
import useToastStore from '@/stores/toast';
import { upToBottomVariants } from '@/styles/framerVariants';

import styles from './index.module.scss';

function Toast() {
  const { isRender, message, closeToast, delay, type } = useToastStore([
    'closeToast',
    'isRender',
    'message',
    'delay',
    'type',
  ]);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isHidden, setIsHidden] = useState<boolean>(false);
  const isOpenToast = isRender && !isHidden;

  const handleAnimationComplete = useCallback(
    (definition: AnimationDefinition) => {
      if (definition === 'hidden') {
        setIsHidden(false);
        closeToast();
      }
    },
    [closeToast],
  );

  const iconClassName = clsx(styles.toastIcon, styles[type]);

  const icon = useMemo(
    () =>
      ({
        warn: <WarningIcon className={iconClassName} />,
        success: <SuccessCircleIcon className={iconClassName} />,
        info: <InfoCircleIcon className={iconClassName} />,
        error: <ErrorCircleIcon className={iconClassName} />,
      })[type],
    [iconClassName, type],
  );

  useEffect(() => {
    if (isOpenToast) {
      timer.current = setTimeout(() => {
        setIsHidden(true);
        timer.current = null;
      }, delay);
    }

    return () => {
      if (timer.current) {
        clearTimeout(timer.current);
      }
    };
  }, [isOpenToast, delay]);

  if (!isRender) {
    return null;
  }

  const isAlert = type === 'error' || type === 'warn';

  return (
    <motion.div
      animate={isOpenToast ? 'visible' : 'hidden'}
      initial="hidden"
      variants={upToBottomVariants}
      className={styles.toastContainer}
      onAnimationComplete={handleAnimationComplete}
    >
      <div
        role={isAlert ? 'alert' : 'status'}
        aria-live={isAlert ? 'assertive' : 'polite'}
        className={clsx(styles.toastBox, {
          [styles[type]]: type,
        })}
      >
        {icon}
        <div className={styles.toastMessage}>{message}</div>
        <button
          type="button"
          aria-label="알림 닫기"
          className={styles.closeButton}
          onClick={() => {
            if (timer.current) {
              clearTimeout(timer.current);
              timer.current = null;
            }
            setIsHidden(true);
          }}
        >
          <CloseIcon width={14} height={14} />
        </button>
      </div>
    </motion.div>
  );
}

export default Toast;
