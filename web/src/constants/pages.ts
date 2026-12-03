export const PAGE_TEXT = {
  loading: 'Loading',
  notFoundEyebrow: 'Error / 404',
  notFoundTitle: 'This page has',
  notFoundTitleEmphasis: 'turned.',
  notFoundMessage: 'The page you were looking for does not exist or has moved',
  backHome: 'Back to home',
  routeErrorTitle: 'Something went',
  routeErrorTitleEmphasis: 'wrong.',
  routeErrorMessage:
    'Please refresh the page. If the problem continues, try again later.',
  // When the page could not load because the device is offline (the
  // installed app still opens without a connection)
  offlineTitle: 'You are',
  offlineTitleEmphasis: 'offline.',
  offlineMessage:
    'This page needs the internet. Connect to Wi-Fi or mobile data and try again',
  tryAgain: 'Try again',
  topicsTitle: 'Every topic,',
  topicsTitleEmphasis: 'one at a time.',
  topicsFilterTitle: 'Filter by',
  topicsFiltersButton: 'Filters',
  topicsFilterPanelTitle: 'Filter topics',
  topicsFilterPanelClose: 'Close filters',
  topicsShowResults: (count: number) =>
    `Show ${count} ${count === 1 ? 'topic' : 'topics'}`,
  topicsRemoveFilter: (label: string) => `Remove filter: ${label}`,
  topicsFilterClass: 'Class',
  topicsFilterClassAll: 'All classes',
  topicsSubjectTabs: 'Subjects',
  topicsAllSubjects: 'All subjects',
  topicsFilterStream: 'Stream',
  topicsFilterStreamAll: 'All streams',
  topicsFilterAvailability: 'Availability',
  topicsFilterAvailabilityAll: 'Any availability',
  topicsClearFilters: 'Clear filters',
  topicsCount: (shown: number, total: number) =>
    shown === total ? `${total} topics` : `Showing ${shown} of ${total} topics`,
  topicsGroupCount: (count: number) =>
    `${count} ${count === 1 ? 'topic' : 'topics'}`,
  topicsEmptyTitle: 'No topics match these filters',
  topicsEmptyMessage: 'Try another class or subject, or clear the filters',
  batchesEyebrow: 'Student / Batches',
  batchesTitle: 'All',
  batchesTitleEmphasis: 'batches.',
  batchesEmptyTitle: 'No batches are open yet',
  batchesEmptyMessage:
    'New topic batches will appear here as soon as they are scheduled',
} as const;
