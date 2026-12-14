import type { Organizer } from '@dnd-academy/core';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';

import OrganizerDetails from './details';

const organizer: Organizer = {
  id: 1,
  name: '운영진',
  author: '',
  dndPosition: '개발',
  technicalStack: [],
  oneLineIntroduction: '',
  links: {},
  career: { now: [], previous: [] },
  mbti: '',
  questions: {
    whatIsYourRoleInDnd: '',
    whyDoYouRecommendDnd: '',
    whatIsYourInterests: '',
    whatYouWantToShare: [
      '커리어와 기술 이야기를 나누는 것을 좋아합니다.',
      'https://example.org/notes',
      'https://assets.dnd.ac/s3/cms/published/sample.webp?v=1',
    ],
  },
};

it.each([false, true])('renders shared notes as text and existing media as images (preview=%s)', (preview) => {
  render(<OrganizerDetails organizer={organizer} preview={preview} />);

  expect(screen.getByRole('heading', { name: '나누고 싶은 이야기' })).toBeVisible();
  expect(screen.getByText('커리어와 기술 이야기를 나누는 것을 좋아합니다.')).toBeVisible();
  expect(screen.getByRole('link', { name: 'https://example.org/notes' })).toHaveAttribute(
    'href',
    'https://example.org/notes',
  );
  const images = screen.getAllByRole('img', { name: /공유이미지/ });
  expect(images).toHaveLength(1);
  const src = new URL(images[0].getAttribute('src')!, 'https://dnd.ac');
  expect(src.searchParams.get('url') ?? src.href).toBe('https://assets.dnd.ac/s3/cms/published/sample.webp?v=1');
});

it('falls back to the default DD mascot avatar when neither thumbnail nor emoji is set', () => {
  render(<OrganizerDetails organizer={organizer} />);

  const avatar = screen.getByRole('img', { name: '운영진' });
  const src = new URL(avatar.getAttribute('src')!, 'https://dnd.ac');
  expect(src.searchParams.get('url') ?? src.pathname).toBe('/assets/images/organizer-default-dd.webp');
});
