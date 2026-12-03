import { APP_ROUTES } from './routes';

// Document titles, which are also what analytics reports for each page.
// "SriDha Academy | Home". A subject filter on the Topics page names the
// subject instead ("SriDha Academy | Quantitative Aptitude").
export const TITLE_PREFIX = 'SriDha Academy';

export const NOT_FOUND_TITLE = 'Page not found';

export const PAGE_TITLE: Record<string, string> = {
  [APP_ROUTES.HOME]: 'Home',
  [APP_ROUTES.BATCHES]: 'Batches',
  [APP_ROUTES.TOPICS]: 'Topics',
  [APP_ROUTES.ABOUT]: 'About',
  [APP_ROUTES.AI_TEST]: 'Test Paper',
  [APP_ROUTES.TOPIC_TESTS]: 'Topic Test Paper',
  [APP_ROUTES.CHECKOUT]: 'Checkout',
  [APP_ROUTES.TERMS]: 'Terms and Conditions',
  [APP_ROUTES.CONTACT]: 'Contact',
  [APP_ROUTES.PRIVACY]: 'Privacy Policy',
  [APP_ROUTES.TEAM_ORDERS]: 'Team',
  [APP_ROUTES.TEAM_REFUNDS]: 'Team',
  [APP_ROUTES.ADMIN_SIGN_IN]: 'Staff sign-in',
};

// One topic's test, whatever the topic
export const TOPIC_TEST_TITLE = 'Topic Test';
