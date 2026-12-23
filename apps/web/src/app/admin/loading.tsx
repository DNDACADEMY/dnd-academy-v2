import styles from './styles.module.scss';

export default function AdminLoading() {
  return (
    <div className={`${styles.admin} ${styles.workspace}`} data-admin-workspace aria-busy="true" aria-live="polite">
      <aside className={styles.sidebar} aria-hidden="true">
        <div className={styles.panelSkeleton}>
          <div className={`${styles.skeletonLine} ${styles.skeletonTitle}`} style={{ width: '8rem' }} />
          <div className={styles.skeletonLine} style={{ width: '100%', height: '2.25rem' }} />
          <div className={styles.skeletonLine} style={{ width: '75%' }} />
          <div className={styles.skeletonLine} style={{ width: '85%' }} />
          <div className={styles.skeletonLine} style={{ width: '65%' }} />
        </div>
      </aside>
      <section className={styles.workArea}>
        <header className={styles.topbar} aria-hidden="true">
          <div className={styles.skeletonLine} style={{ width: '10rem' }} />
        </header>
        <div className={styles.canvas}>
          <div className={styles.panelSkeleton} role="status" aria-label="관리자 화면을 불러오는 중입니다">
            <div className={`${styles.skeletonLine} ${styles.skeletonTitle}`} />
            <div className={styles.skeletonGrid}>
              <div className={styles.skeletonCard}>
                <div className={styles.skeletonLine} style={{ width: '45%' }} />
                <div className={styles.skeletonLine} style={{ width: '80%' }} />
              </div>
              <div className={styles.skeletonCard}>
                <div className={styles.skeletonLine} style={{ width: '55%' }} />
                <div className={styles.skeletonLine} style={{ width: '70%' }} />
              </div>
              <div className={styles.skeletonCard}>
                <div className={styles.skeletonLine} style={{ width: '50%' }} />
                <div className={styles.skeletonLine} style={{ width: '75%' }} />
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
