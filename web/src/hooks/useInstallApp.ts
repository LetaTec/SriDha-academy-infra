import { useSyncExternalStore } from 'react';

import {
  getInstallState,
  promptInstall,
  subscribeToInstallState,
} from '@/app/installPrompt';

// Whether and how this device can install the site as an app
export const useInstallApp = () => {
  const state = useSyncExternalStore(subscribeToInstallState, getInstallState);
  return { ...state, promptInstall };
};
