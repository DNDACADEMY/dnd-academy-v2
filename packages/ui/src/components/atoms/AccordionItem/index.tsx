'use client';

import clsx from 'clsx';
import { AnimatePresence, motion } from 'motion/react';
import { memo, PropsWithChildren, useId } from 'react';

import { AccordionPolygon } from '../../../lib/assets/icons';

import styles from './index.module.scss';

type Props = {
  title: string;
  onClick: (index?: number) => void;
  activeIndex?: number;
  currentIndex: number;
};

function AccordionItem({ title, onClick, activeIndex, currentIndex, children }: PropsWithChildren<Props>) {
  const isActive = activeIndex === currentIndex;
  const baseId = useId();
  const headerId = `${baseId}-header`;
  const panelId = `${baseId}-panel`;

  return (
    <div className={styles.accordionItem}>
      <motion.button
        id={headerId}
        type="button"
        aria-expanded={isActive}
        aria-controls={panelId}
        className={clsx(styles.accordionHeader, isActive && styles.active)}
        onClick={() => onClick(isActive ? undefined : currentIndex)}
      >
        <div>{title}</div>
        <AccordionPolygon className={clsx(styles.polygonIcon, isActive && styles.active)} />
      </motion.button>
      <AnimatePresence initial={false}>
        {isActive && (
          <motion.div
            id={panelId}
            role="region"
            aria-labelledby={headerId}
            initial={{ height: 0 }}
            animate={{ height: 'auto' }}
            exit={{ height: 0 }}
            transition={{ type: 'spring', duration: 0.4, bounce: 0 }}
          >
            <div className={styles.accordionPanel}>{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default memo(AccordionItem);
