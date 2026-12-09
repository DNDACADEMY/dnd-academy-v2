import { render, screen } from '@testing-library/react';

import PDFViewer from '.';

vi.mock('react-pdf', () => ({
  pdfjs: { GlobalWorkerOptions: { workerSrc: '' } },
  Document: ({ loading }: { loading: React.ReactNode }) => <div data-testid="pdf-doc">{loading}</div>,
  Page: () => <div />,
}));

it('exposes accessible Korean button labels and Korean loading copy', () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 720,
    height: 405,
    top: 0,
    left: 0,
    bottom: 405,
    right: 720,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });

  render(<PDFViewer url="https://assets.dnd.ac/deck.pdf" />);

  expect(screen.getByRole('button', { name: '이전 페이지' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '다음 페이지' })).toBeDisabled();
  expect(screen.getByRole('link', { name: '새 탭에서 PDF 열기' })).toHaveAttribute(
    'href',
    'https://assets.dnd.ac/deck.pdf',
  );
  expect(screen.getByText('발표 자료를 불러오는 중입니다…')).toBeInTheDocument();

  vi.restoreAllMocks();
});
