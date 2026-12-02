import type { FAQ } from '@dnd-academy/core';

import styles from './index.module.scss';

function FAQSection({ faqItems }: { faqItems: FAQ[] }) {
  return (
    <div className={styles.faqWrapper}>
      {faqItems.map(({ answer, question }, index) => (
        <details key={`${index}:${question}`} name="home-faq" className={styles.item}>
          <summary className={styles.question}>Q : {question}</summary>
          <p className={styles.answer}>A : {answer}</p>
        </details>
      ))}
    </div>
  );
}

export default FAQSection;
