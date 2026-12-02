import { Link } from 'react-router-dom';
import cx from 'classnames/bind';

import { requestConsentPrompt } from '@/analytics';
import { analyticsAsksForConsent } from '@components/analytics/ConsentBar/useAnalyticsChoice';
import { BrandLogo } from '@components/brand/BrandLogo/BrandLogo';
import { ButtonBase } from '@components/ui/ButtonBase/ButtonBase';
import { Container } from '@components/ui/Container/Container';
import { Text } from '@components/ui/Text/Text';
import { ANALYTICS_TEXT } from '@constants/analytics';
import { BRAND, FOOTER_COLUMNS } from '@constants/home';

import styles from './SiteFooter.module.css';

const cn = cx.bind(styles);

export const SiteFooter = () => {
  return (
    <footer className={cn('footer')}>
      <Container>
        <div className={cn('top')}>
          <div>
            <BrandLogo variant="stacked" tone="inverse" size="lg" />
            <Text as="p" tone="inverseMuted" className={cn('lead')}>
              {BRAND.footerLead}
            </Text>
          </div>

          {FOOTER_COLUMNS.map(column => (
            <nav
              key={column.title}
              aria-label={column.title}
              className={cn('column')}
            >
              <Text
                as="div"
                variant="label"
                tone="accentInverse"
                className={cn('columnTitle')}
              >
                {column.title}
              </Text>
              {column.links.map(link => (
                <Link key={link.label} to={link.to} className={cn('link')}>
                  {link.label}
                </Link>
              ))}
            </nav>
          ))}
        </div>

        <div className={cn('bottom')}>
          <span>{BRAND.copyright}</span>
          {/* Taking a choice back is as easy as making it */}
          {analyticsAsksForConsent() ? (
            <ButtonBase
              className={cn('control')}
              onClick={requestConsentPrompt}
            >
              {ANALYTICS_TEXT.footerControl}
            </ButtonBase>
          ) : null}
          <span>{BRAND.footerNote}</span>
        </div>
      </Container>
    </footer>
  );
};
