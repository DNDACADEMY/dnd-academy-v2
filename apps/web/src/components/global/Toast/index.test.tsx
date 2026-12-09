import { fireEvent, render, screen } from '@testing-library/react';

import useToastStore from '@/stores/toast';

import Toast from '.';

function Harness() {
  const { renderToast, closeToast } = useToastStore(['renderToast', 'closeToast']);
  return (
    <>
      <button type="button" onClick={() => renderToast('링크가 복사되었습니다.', { type: 'success' })}>
        성공 토스트
      </button>
      <button type="button" onClick={() => renderToast('오류가 발생했습니다.', { type: 'error' })}>
        오류 토스트
      </button>
      <button type="button" onClick={closeToast}>
        초기화
      </button>
      <Toast />
    </>
  );
}

it('announces status messages via role="status", errors via role="alert", and allows manual dismissal', () => {
  render(<Harness />);

  fireEvent.click(screen.getByRole('button', { name: '성공 토스트' }));
  expect(screen.getByRole('status')).toHaveTextContent('링크가 복사되었습니다.');
  expect(screen.getByRole('button', { name: '알림 닫기' })).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: '오류 토스트' }));
  expect(screen.getByRole('alert')).toHaveTextContent('오류가 발생했습니다.');

  fireEvent.click(screen.getByRole('button', { name: '초기화' }));
});
