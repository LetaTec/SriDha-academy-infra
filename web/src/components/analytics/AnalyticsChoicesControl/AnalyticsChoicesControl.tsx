import { requestConsentPrompt } from '@/analytics';
import { analyticsAsksForConsent } from '@components/analytics/ConsentBar/useAnalyticsChoice';
import { ButtonBase } from '@components/ui/ButtonBase/ButtonBase';
import { ANALYTICS_TEXT } from '@constants/analytics';

export type AnalyticsChoicesControlProps = {
  className?: string;
};

// The footer control that brings the consent bar back, so a choice can be
// taken back as easily as it was made. Shown only where consent is asked for.
export const AnalyticsChoicesControl = ({
  className,
}: AnalyticsChoicesControlProps) =>
  analyticsAsksForConsent() ? (
    <ButtonBase className={className} onClick={requestConsentPrompt}>
      {ANALYTICS_TEXT.footerControl}
    </ButtonBase>
  ) : null;
