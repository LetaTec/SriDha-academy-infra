import {
  NOT_FOUND_TITLE,
  PAGE_TITLE,
  TITLE_PREFIX,
  TOPIC_TEST_TITLE,
} from '@constants/pageTitles';
import { APP_ROUTES, TOPIC_TEST_PATH_PREFIX } from '@constants/routes';
import { SUBJECT_LABEL, TOPIC_FILTER_PARAM } from '@constants/topics';

const withPrefix = (name: string) => `${TITLE_PREFIX} | ${name}`;

const subjectLabel = (value: string | null) =>
  value !== null && Object.hasOwn(SUBJECT_LABEL, value)
    ? SUBJECT_LABEL[value as keyof typeof SUBJECT_LABEL]
    : null;

// The title for an address. Pure: the same path and query always give the
// same title, so the page title and the analytics page_view agree.
export const pageTitleFor = (pathname: string, search = '') => {
  const path =
    pathname.length > 1 ? pathname.replace(/\/+$/, '') || '/' : pathname;

  if (path === APP_ROUTES.TOPICS) {
    const subject = subjectLabel(
      new URLSearchParams(search).get(TOPIC_FILTER_PARAM.subject),
    );
    if (subject) return withPrefix(subject);
  }
  if (path.startsWith(`${TOPIC_TEST_PATH_PREFIX}/`)) {
    return withPrefix(TOPIC_TEST_TITLE);
  }
  const name = Object.hasOwn(PAGE_TITLE, path) ? PAGE_TITLE[path] : undefined;
  return withPrefix(name ?? NOT_FOUND_TITLE);
};
