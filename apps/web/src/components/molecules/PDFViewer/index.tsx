'use client';

import 'react-pdf/dist/Page/AnnotationLayer.css';
import 'react-pdf/dist/Page/TextLayer.css';
import { Button } from '@dnd-academy/ui';
import clsx from 'clsx';
import { RefObject, useLayoutEffect, useRef, useState } from 'react';
import { Document, DocumentProps, Page, pdfjs } from 'react-pdf';
import { useDebounceCallback, useResizeObserver } from 'usehooks-ts';

import { ArrowExpandIcon, ArrowRightIcon } from '@/lib/assets/icons';

import styles from './index.module.scss';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

type Props = {
  url: string;
  documentUrl?: string;
};

function PDFViewer({ url, documentUrl = url }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);

  const [numPages, setNumPages] = useState<number>();
  const [pageNumber, setPageNumber] = useState<number>(1);

  const [width, setWidth] = useState<number>();

  useLayoutEffect(() => {
    const initialWidth = containerRef.current?.getBoundingClientRect().width;
    if (initialWidth && initialWidth > 0) {
      setWidth(initialWidth);
    }
  }, []);

  const onResizeWidth = useDebounceCallback(setWidth, 200);

  useResizeObserver<HTMLDivElement>({
    box: 'border-box',
    onResize: (size) => onResizeWidth(size.width),
    // FIX - https://github.com/juliencrn/usehooks-ts/issues/602
    ref: containerRef as RefObject<HTMLDivElement>,
  });

  const onDocumentLoadSuccess: DocumentProps['onLoadSuccess'] = (data) => {
    setNumPages(data.numPages);
  };

  const [loadingProgress, setLoadingProgress] = useState<number>(0);

  const onDocumentLoadProgress: DocumentProps['onLoadProgress'] = ({ loaded, total }) => {
    const progress = (loaded / total) * 100;
    setLoadingProgress(progress);
  };

  const canPrev = pageNumber > 1;
  const canNext = Boolean(numPages && pageNumber < numPages);
  const onPrev = () => {
    if (canPrev) setPageNumber(pageNumber - 1);
  };
  const onNext = () => {
    if (canNext) setPageNumber(pageNumber + 1);
  };

  return (
    <div
      ref={containerRef}
      role="region"
      tabIndex={0}
      aria-label="발표 자료 슬라이드 뷰어"
      className={styles.pdfViewerWrapper}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          onPrev();
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          onNext();
        }
      }}
    >
      {loadingProgress > 0 && loadingProgress < 100 && (
        <div className={styles.progressBar}>
          <div className={styles.progress} style={{ width: `${loadingProgress}%` }} />
        </div>
      )}
      {width && (
        <Document
          file={documentUrl}
          onLoadSuccess={onDocumentLoadSuccess}
          onLoadProgress={onDocumentLoadProgress}
          loading={<div className={styles.loading}>발표 자료를 불러오는 중입니다…</div>}
          error={
            <div className={styles.loading}>
              발표 자료를 미리 볼 수 없습니다. 우측 버튼으로 새 탭에서 열어 확인해 주세요.
            </div>
          }
        >
          <Page
            pageNumber={pageNumber}
            width={width}
            loading={<div className={styles.loading}>슬라이드를 불러오는 중입니다…</div>}
          />
        </Document>
      )}
      <div className={styles.pdfButtonWrapper}>
        <Button
          type="button"
          aria-label="이전 페이지"
          onClick={onPrev}
          size="small"
          theme="light"
          buttonType="clear"
          disabled={!canPrev}
        >
          <ArrowRightIcon className={clsx(styles.prevIcon, !canPrev && styles.disabled)} />
        </Button>
        <div className={styles.pageCount} aria-live="polite">
          {numPages ? `${pageNumber} / ${numPages}` : pageNumber}
        </div>
        <Button
          className={styles.button}
          type="button"
          aria-label="다음 페이지"
          onClick={onNext}
          size="small"
          buttonType="clear"
          theme="light"
          disabled={!canNext}
        >
          <ArrowRightIcon className={clsx(styles.nextIcon, !canNext && styles.disabled)} />
        </Button>
        <Button
          isExternalLink
          href={url}
          aria-label="새 탭에서 PDF 열기"
          buttonType="clear"
          size="small"
          theme="light"
          className={styles.expandLink}
        >
          <ArrowExpandIcon className={styles.icon} />
        </Button>
      </div>
    </div>
  );
}

export default PDFViewer;
