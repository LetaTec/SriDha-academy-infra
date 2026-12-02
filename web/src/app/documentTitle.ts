import { pageTitleFor } from '@utils/pageTitle';

type TitleRouter = {
  state: { location: { pathname: string; search: string } };
  subscribe: (listener: (state: TitleRouter['state']) => void) => () => void;
};

// Keeps document.title in step with the address: on start-up and after every
// navigation, including a subject filter changing on the Topics page.
export const startDocumentTitles = (router: TitleRouter) => {
  const apply = (state: TitleRouter['state']) => {
    document.title = pageTitleFor(
      state.location.pathname,
      state.location.search,
    );
  };
  apply(router.state);
  return router.subscribe(apply);
};
