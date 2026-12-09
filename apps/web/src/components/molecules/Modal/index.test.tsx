import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import Modal from '.';

it('supports aria-modal, labelled close button, Escape dismissal, focus restoration, and Tab focus trap', async () => {
  render(
    <>
      <div id="portal-container" />
      <Modal>
        <Modal.OpenButton>
          <button type="button">모달 열기</button>
        </Modal.OpenButton>
        <Modal.ContentsBase title="16기 지원하기" size="small">
          <div>
            <a href="https://example.com/designer">디자이너</a>
            <a href="https://example.com/developer">개발자</a>
          </div>
        </Modal.ContentsBase>
      </Modal>
    </>,
  );

  const openButton = screen.getByRole('button', { name: '모달 열기' });
  openButton.focus();
  fireEvent.click(openButton);

  const dialog = screen.getByRole('dialog', { name: '16기 지원하기' });
  expect(dialog).toHaveAttribute('aria-modal', 'true');
  expect(dialog.contains(document.activeElement)).toBe(true);

  const closeBtn = screen.getByRole('button', { name: '모달 닫기' });
  const devLink = screen.getByRole('link', { name: '개발자' });

  devLink.focus();
  fireEvent.keyDown(dialog, { key: 'Tab' });
  expect(document.activeElement).toBe(closeBtn);

  fireEvent.keyDown(document, { key: 'Escape' });
  expect(document.activeElement).toBe(openButton);
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});
