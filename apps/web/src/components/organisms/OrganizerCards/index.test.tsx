import type { OrganizerCard } from '@dnd-academy/core';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';

import OrganizerCards from '.';

const baseOrganizer: OrganizerCard = {
  id: 1,
  name: '김디엔',
  dndPosition: '개발',
  technicalStack: ['TypeScript'],
  oneLineIntroduction: '반갑습니다',
};

it('renders the default DD mascot image when both thumbnail and emoji are empty, while preserving explicit emoji or thumbnail', () => {
  render(
    <OrganizerCards
      organizers={[
        baseOrganizer,
        { ...baseOrganizer, id: 2, name: '이이모', emoji: '💾' },
        { ...baseOrganizer, id: 3, name: '박사진', thumbnail: 'https://assets.dnd.ac/photo.webp' },
      ]}
    />,
  );

  const fallbackImg = screen.getByRole('img', { name: '김디엔' });
  const fallbackUrl = new URL(fallbackImg.getAttribute('src')!, 'https://dnd.ac');
  expect(fallbackUrl.searchParams.get('url') ?? fallbackUrl.pathname).toBe('/assets/images/organizer-default-dd.webp');

  expect(screen.getByText('💾')).toBeInTheDocument();
  expect(screen.queryByRole('img', { name: '이이모' })).not.toBeInTheDocument();

  const photoImg = screen.getByRole('img', { name: '박사진' });
  const photoUrl = new URL(photoImg.getAttribute('src')!, 'https://dnd.ac');
  expect(photoUrl.searchParams.get('url') ?? photoUrl.href).toBe('https://assets.dnd.ac/photo.webp');
});
