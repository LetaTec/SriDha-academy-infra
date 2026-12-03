import { Link } from 'react-router-dom';
import cx from 'classnames/bind';

import { readMetaPixelConfig, writeConsent } from '@/analytics';
import { Button } from '@components/ui/Button/Button';
import { Container } from '@components/ui/Container/Container';
import { Text } from '@components/ui/Text/Text';
import { ANALYTICS_TEXT } from '@constants/analytics';
import { APP_ROUTES } from '@constants/routes';

import styles from './ConsentBar.module.css';
import { useConsentBarVisible } from './useAnalyticsChoice';

const cn = cx.bind(styles);

// Asks once whether analytics may run. Shown only when Google Analytics or
// the Meta Pixel is configured and consent is required; nothing is loaded
// before "Accept".
export const ConsentBar = () => {
  const isVisible = useConsentBarVisible();
  if (!isVisible) return null;

  return (
    <section className={cn('bar')} aria-label={ANALYTICS_TEXT.regionLabel}>
      <Container className={cn('content')}>
        <Text as="p" variant="small" className={cn('message')}>
          {readMetaPixelConfig()
            ? ANALYTICS_TEXT.messageWithMetaPixel
            : ANALYTICS_TEXT.message}
          .{' '}
          <Link to={APP_ROUTES.PRIVACY} className={cn('link')}>
            {ANALYTICS_TEXT.privacyLink}
          </Link>
        </Text>
        <div className={cn('actions')}>
          <Button variant="primary" onClick={() => writeConsent('granted')}>
            {ANALYTICS_TEXT.accept}
          </Button>
          <Button variant="secondary" onClick={() => writeConsent('denied')}>
            {ANALYTICS_TEXT.decline}
          </Button>
        </div>
      </Container>
    </section>
  );
};
