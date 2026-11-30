import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';

import { QUERY_KEY } from '@/app/queryClient';
import { getTopicTests, toTopicTestPreviews } from '@services/catalogue';

// Every topic test, as cards. Tests stand apart from the classes in the
// catalogue, so a test shows here whether or not its topic is taught.
export const useTopicTests = () => {
  const query = useQuery({
    queryKey: QUERY_KEY.topicTests,
    queryFn: getTopicTests,
  });
  const tests = useMemo(
    () => toTopicTestPreviews(query.data ?? []),
    [query.data],
  );

  return {
    tests,
    isLoading: query.isPending,
    hasError: query.isError && query.data === undefined,
    reload: () => {
      void query.refetch();
    },
  };
};
