import { useMemo, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';

import { QUERY_KEY } from '@/app/queryClient';
import {
  SAMPLE_TEST_QUESTION_COUNT,
  type SampleTestQuestion,
} from '@constants/assessment';
import { getWeekPaper } from '@services/assessment';
import { paperForWeek } from '@utils/paperWeek';

// The question banks are large, so each is its own download, fetched once
// on first use. They are files shipped with the website, not server data,
// so they need no query cache: a tiny store keeps each module once it
// arrives, and components read null until then (a paper draws its frame
// at full size meanwhile, so nothing on the page moves).

type SampleModule = typeof import('@constants/sampleTestPapers');
type TopicModule = typeof import('@constants/topicTestPapers');

const createModuleStore = <Module>(load: () => Promise<Module>) => {
  let loaded: Module | null = null;
  let loading: Promise<Module> | null = null;
  const listeners = new Set<() => void>();

  const start = () =>
    (loading ??= load().then(module => {
      loaded = module;
      listeners.forEach(listener => listener());
      return module;
    }));

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    void start();
    return () => {
      listeners.delete(listener);
    };
  };

  return { start, subscribe, read: () => loaded };
};

const samplePapers = createModuleStore<SampleModule>(
  () => import('@constants/sampleTestPapers'),
);
const topicPapers = createModuleStore<TopicModule>(
  () => import('@constants/topicTestPapers'),
);

// Start a download early, e.g. while a student reads the rules
export const loadSamplePapers = samplePapers.start;
export const loadTopicPapers = topicPapers.start;

// A paper's questions for a week, as written for that week by the API (new
// questions every week, never repeated). A week the API has none for (it
// was not written in time, or the API cannot be reached) falls back to the
// website's own bank, picked and shuffled for the week. The paper is read
// once and kept: it never changes while a student is answering it.
const useWeekPaper = (
  paperKey: string,
  week: number,
  fromBank: SampleTestQuestion[] | null,
) => {
  const query = useQuery({
    queryKey: [...QUERY_KEY.paperWeeks, paperKey, week],
    queryFn: () => getWeekPaper(paperKey, week),
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  if (query.data) return query.data;
  return query.isError ? fromBank : null;
};

// A class or exam's subject paper for a paper week (it changes every
// Wednesday); null while it loads
export const useSamplePaper = (
  trackKey: string,
  subjectKey: string,
  week: number,
) => {
  const paperKey = `sample:${trackKey}:${subjectKey}`;
  const module = useSyncExternalStore(
    samplePapers.subscribe,
    samplePapers.read,
  );
  const fromBank = useMemo(() => {
    if (!module) return null;
    // A paper written for this week, if there is one; otherwise the
    // week's pick from the subject's bank
    const pool =
      module.findSamplePaperForWeek(trackKey, subjectKey, week) ??
      module.findSamplePaper(trackKey, subjectKey) ??
      [];
    return paperForWeek(pool, paperKey, SAMPLE_TEST_QUESTION_COUNT, week);
  }, [module, trackKey, subjectKey, paperKey, week]);
  return useWeekPaper(paperKey, week, fromBank);
};

// A topic's test for a paper week (it changes every Wednesday); null while
// it loads
export const useTopicPaper = (topicId: string, size: number, week: number) => {
  const paperKey = `topic:${topicId}`;
  const module = useSyncExternalStore(topicPapers.subscribe, topicPapers.read);
  const fromBank = useMemo(() => {
    if (!module) return null;
    // A paper written for this week, if there is one; otherwise the
    // week's pick from the test's bank
    const pool =
      module.findTopicTestForWeek(topicId, week) ??
      module.findTopicTest(topicId) ??
      [];
    return paperForWeek(pool, paperKey, size, week);
  }, [module, topicId, paperKey, size, week]);
  return useWeekPaper(paperKey, week, fromBank);
};
