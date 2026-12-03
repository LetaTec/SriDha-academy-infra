import { useRef } from 'react';
import cx from 'classnames/bind';

import { SampleTestPaper } from '@components/assessment/SampleTestPaper/SampleTestPaper';
import { Button, ButtonRouteLink } from '@components/ui/Button/Button';
import { Heading } from '@components/ui/Heading/Heading';
import { Reveal } from '@components/ui/Reveal/Reveal';
import { Section } from '@components/ui/Section/Section';
import { Text } from '@components/ui/Text/Text';
import { AI_TEST_TEXT } from '@constants/home';
import { APP_ROUTES, HOME_SECTION_ID } from '@constants/routes';

import styles from './AiTestSection.module.css';

const cn = cx.bind(styles);

const TITLE_ID = 'ai-test-title';

export type AiTestSectionProps = {
  // The installed app shows a short card that opens the paper on its own
  // page, instead of the whole paper on the homepage
  compact?: boolean;
};

// A sample paper to take right on the homepage. "Start sample test"
// scrolls to it and focuses the first answer option.
export const AiTestSection = ({ compact = false }: AiTestSectionProps) => {
  const paperRef = useRef<HTMLDivElement>(null);

  const handleStartSample = () => {
    const paper = paperRef.current;
    if (!paper) return;
    paper.scrollIntoView({ block: 'center' });
    paper
      .querySelector<HTMLInputElement>('input')
      ?.focus({ preventScroll: true });
  };

  if (compact) {
    return (
      <Section id={HOME_SECTION_ID.aiTest} tone="inverse" labelledBy={TITLE_ID}>
        <div className={cn('copy')}>
          <Text as="div" variant="eyebrow" tone="accentInverse">
            {AI_TEST_TEXT.eyebrow}
          </Text>
          <Heading
            level={2}
            variant="feature"
            tone="inverse"
            id={TITLE_ID}
            className={cn('title')}
          >
            {AI_TEST_TEXT.title} <em>{AI_TEST_TEXT.titleEmphasis}</em>
          </Heading>
          <Text as="p" tone="inverseMuted" className={cn('description')}>
            {AI_TEST_TEXT.description}
          </Text>
          <ButtonRouteLink
            to={APP_ROUTES.AI_TEST}
            variant="secondary"
            tone="inverse"
            endIcon="arrowRight"
            className={cn('action')}
          >
            {AI_TEST_TEXT.action}
          </ButtonRouteLink>
        </div>
      </Section>
    );
  }

  return (
    <Section id={HOME_SECTION_ID.aiTest} tone="inverse" labelledBy={TITLE_ID}>
      <div className={cn('grid')}>
        <Reveal className={cn('copy')}>
          <Text as="div" variant="eyebrow" tone="accentInverse">
            {AI_TEST_TEXT.eyebrow}
          </Text>
          <Heading
            level={2}
            variant="feature"
            tone="inverse"
            id={TITLE_ID}
            className={cn('title')}
          >
            {AI_TEST_TEXT.title}
            <br />
            <em>{AI_TEST_TEXT.titleEmphasis}</em>
          </Heading>
          <Text as="p" tone="inverseMuted" className={cn('description')}>
            {AI_TEST_TEXT.description}
          </Text>

          <ul className={cn('featuresList')}>
            {AI_TEST_TEXT.features.map(feature => (
              <li key={feature} className={cn('featureItem')}>
                <span className={cn('featureDot')} aria-hidden="true" />
                <span>{feature}</span>
              </li>
            ))}
          </ul>

          <Button
            variant="secondary"
            tone="inverse"
            endIcon="arrowRight"
            className={cn('action')}
            onClick={handleStartSample}
          >
            {AI_TEST_TEXT.action}
          </Button>
        </Reveal>

        <div ref={paperRef} className={cn('paperWrapper')}>
          <Reveal>
            <SampleTestPaper />
          </Reveal>
        </div>
      </div>
    </Section>
  );
};
