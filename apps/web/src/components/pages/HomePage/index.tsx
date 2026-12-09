import { type EventStatus as Event, type FAQ } from '@dnd-academy/core';
import { Button, Counter } from '@dnd-academy/ui';
import Image from 'next/image';

import ClientOnly from '@/components/atoms/ClientOnly';
import ScrollElement from '@/components/atoms/ScrollElement';
import SectionTitle from '@/components/atoms/SectionTitle';
import ImageCard from '@/components/molecules/ImageCard';
import ApplyNotifyButtonGroup from '@/components/organisms/ApplyNotifyButtonGroup';
import CounterCardSection from '@/components/organisms/CounterCardSection';
import EventStatus from '@/components/organisms/EventStatus';
import FAQSection from '@/components/organisms/FAQSection';
import PassboardButton from '@/components/organisms/PassboardButton';
import ProjectsSlider from '@/components/organisms/ProjectsSlider';
import RecruitmentSchedule from '@/components/organisms/RecruitmentSchedule';
import ShareAlarmSection from '@/components/organisms/ShareAlarmSection';
import SponsorSection from '@/components/organisms/SponsorSection';
import { RightArrowIcon } from '@/lib/assets/icons';
import type { HomePresentation } from '@/lib/cms/home';
import type { PublicRecruitment } from '@/lib/cms/recruitment-contract';
import { isChristmasTheme } from '@/utils';

import styles from './index.module.scss';

type Props = {
  tab?: string;
  applicantTotalCount: number;
  eventStatus: Event;
  faqItems: FAQ[];
  content?: HomePresentation;
  recruitment?: PublicRecruitment | null;
};

function HomePage({ tab, applicantTotalCount, eventStatus, faqItems, content, recruitment }: Props) {
  const isChristmas = isChristmasTheme();

  return (
    <>
      <section className={styles.homeSection}>
        <div className={styles.contentsWrapper}>
          <div className={styles.description}>
            <div className={styles.eventStatusSlot}>
              <ClientOnly>
                <EventStatus eventStatus={eventStatus} />
              </ClientOnly>
            </div>
            <h1 className={styles.title}>
              {`프로젝트에 즐거움을
                모두에게 기회를`}
            </h1>
            <div className={styles.subTitle}>
              <strong>DND</strong>
              는&nbsp;
              <strong>개발자</strong>
              와&nbsp;
              <strong>디자이너</strong>
              를 위한
              <br />
              계속해서 성장하는&nbsp;
              <strong>IT비영리단체</strong>
              입니다.
            </div>
            {recruitment !== undefined && (
              <RecruitmentSchedule recruitment={recruitment} eventStatus={eventStatus} className={styles.schedule} />
            )}
            {['ONGOING', 'HOT'].includes(eventStatus.status) && (
              <div className={styles.counter}>
                오늘까지&nbsp;
                <Counter count={applicantTotalCount} />
                명이 지원했어요!
              </div>
            )}
          </div>
          <div className={styles.buttonWrapper}>
            <ApplyNotifyButtonGroup eventStatus={eventStatus} placement="home_hero">
              <Button size="xLarge" buttonType="primary" />
            </ApplyNotifyButtonGroup>
            <PassboardButton eventStatus={eventStatus} />
          </div>
        </div>
        <div className={styles.bannerWrapper}>
          <Image
            src={`/assets/images/home-banner${isChristmas ? '-christmas' : ''}.png`}
            alt="home-banner"
            fill
            priority
            sizes="(max-width: 1204px) 50vw, 33vw"
            className={styles.banner}
          />
        </div>
      </section>
      <CounterCardSection
        stats={content?.stats}
        title={
          isChristmas ? (
            <div className={styles.counterCardTitle}>
              <div>지금까지 DND는?</div>
              <Image
                src="/assets/images/christmas/sock.png"
                alt="sock"
                width={45}
                height={80}
                className={styles.christmasSock}
              />
            </div>
          ) : (
            '지금까지 DND는?'
          )
        }
      />
      {(content === undefined || content.projects.length > 0) && (
        <SectionTitle title="DND의 프로젝트가 궁금하나요?" fullWidth>
          <ProjectsSlider projects={content?.projects} />
          <Button href="/projects" size="large" suffixIcon={<RightArrowIcon width={24} height={24} />}>
            프로젝트 더 보기
          </Button>
        </SectionTitle>
      )}
      <SectionTitle title="DND는 어떻게 운영되나요?">
        <div className={styles.howBannerWrapper}>
          <ImageCard
            url="/assets/images/dnd-experience-01.png"
            alt="DND 팀빌딩 시스템(DTS)"
            backgroundColorType="primary"
            description={<div className={styles.imageBannerTitle}>DND 팀빌딩 시스템(DTS)</div>}
          />
          <ImageCard
            url="/assets/images/dnd-experience-02.png"
            alt="프로젝트 제작 가이드라인"
            backgroundColorType="secondary"
            description={<div className={styles.imageBannerTitle}>프로젝트 제작 가이드라인</div>}
          />
          <ImageCard
            url="/assets/images/dnd-experience-03.png"
            alt="다양한 교육 제공"
            backgroundColorType="tertiary"
            description={<div className={styles.imageBannerTitle}>다양한 교육 제공</div>}
          />
        </div>
        <Button href="/dnd/about" size="large" suffixIcon={<RightArrowIcon width={24} height={24} />}>
          더 알아보기
        </Button>
      </SectionTitle>
      <ShareAlarmSection />
      {faqItems.length > 0 && (
        <SectionTitle title="자주 묻는 질문">
          <ScrollElement
            activeParam="faq"
            targetParam={tab}
            scrollIntoViewOptions={{ block: 'start', behavior: 'smooth' }}
          >
            <FAQSection faqItems={faqItems} />
          </ScrollElement>
        </SectionTitle>
      )}
      <SponsorSection items={content?.sponsors} info={content?.sponsorInfo} />
    </>
  );
}

export default HomePage;
