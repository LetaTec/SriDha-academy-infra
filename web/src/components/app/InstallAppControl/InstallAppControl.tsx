import { useState } from 'react';
import cx from 'classnames/bind';

import { ButtonBase } from '@components/ui/ButtonBase/ButtonBase';
import { Modal } from '@components/ui/Modal/Modal';
import { Text } from '@components/ui/Text/Text';
import { INSTALL_APP_TEXT } from '@constants/app';
import { useInstallApp } from '@hooks/useInstallApp';

import styles from './InstallAppControl.module.css';

const cn = cx.bind(styles);

export type InstallAppControlProps = {
  className?: string;
};

// "Install the app" in the footer. Opens the browser's own install dialog
// where there is one (Chrome and Edge); on iPhone and iPad it explains the
// Add to Home Screen steps. Hidden when the app is already installed or the
// browser cannot install it.
export const InstallAppControl = ({ className }: InstallAppControlProps) => {
  const { isInstalled, canPrompt, isIos, promptInstall } = useInstallApp();
  const [showSteps, setShowSteps] = useState(false);

  if (isInstalled || (!canPrompt && !isIos)) return null;

  const install = () => {
    if (canPrompt) void promptInstall();
    else setShowSteps(true);
  };

  return (
    <>
      <ButtonBase className={className} onClick={install}>
        {INSTALL_APP_TEXT.footerControl}
      </ButtonBase>
      {isIos ? (
        <Modal
          open={showSteps}
          onClose={() => setShowSteps(false)}
          eyebrow={INSTALL_APP_TEXT.iosEyebrow}
          title={INSTALL_APP_TEXT.iosTitle}
        >
          <Text as="p">{INSTALL_APP_TEXT.iosIntro}</Text>
          <ol className={cn('steps')}>
            {INSTALL_APP_TEXT.iosSteps.map(step => (
              <li key={step}>
                <Text as="span">{step}</Text>
              </li>
            ))}
          </ol>
          <Text as="p" variant="small" tone="muted">
            {INSTALL_APP_TEXT.iosOtherBrowser}
          </Text>
        </Modal>
      ) : null}
    </>
  );
};
