import type { OrganizerCard } from '@dnd-academy/core';
import Image from 'next/image';
import Link from 'next/link';

import TechnologyTag from '@/components/atoms/TechnologyTag';

import styles from './index.module.scss';

type Props = {
  organizers: OrganizerCard[];
};

const DEFAULT_ORGANIZER_THUMBNAIL = '/assets/images/organizer-default-dd.webp';

function OrganizerCards({ organizers }: Props) {
  return (
    <div className={styles.organizersWrapper}>
      {organizers.map(({ id, dndPosition, name, technicalStack, oneLineIntroduction, thumbnail, emoji }) => (
        <Link key={id} className={styles.projectCardWrapper} href={`/organizers/${id}`}>
          {emoji ? (
            <div className={styles.emoji}>{emoji}</div>
          ) : (
            <Image
              src={thumbnail || DEFAULT_ORGANIZER_THUMBNAIL}
              alt={name}
              width="0"
              height="0"
              sizes="(max-width: 1204px) 50vw, 33vw"
              className={styles.profile}
            />
          )}
          <div className={styles.contents}>
            <div className={styles.position}>{dndPosition}</div>
            <div className={styles.name}>{name}</div>
            <div className={styles.introduction}>{oneLineIntroduction}</div>
            <div className={styles.stackWrapper}>
              {technicalStack.map((stack) => (
                <TechnologyTag key={stack} skill={stack} color="grey" />
              ))}
            </div>
          </div>
        </Link>
      ))}
    </div>
  );
}

export default OrganizerCards;
