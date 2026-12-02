// Turns what the site already knows about a topic into an analytics item.
// Only catalogue facts: ids, titles, subject, level and the fee. Never
// anything about the visitor.

import { SUBJECT_SLUG } from '@constants/topics';
import type { TopicContext, TopicPreview } from '@services/catalogue';

import type { AnalyticsItem } from './events';

// A topic card. A class is priced by the topic; a test by its own fee.
export const itemFromPreview = (
  preview: TopicPreview,
  kind: AnalyticsItem['kind'] = 'class',
  batchName: string | null = null,
): AnalyticsItem => {
  const price = kind === 'test' ? preview.testPrice : preview.topic.price;
  return {
    id: preview.catalogueTopicId,
    name: preview.topic.title,
    kind,
    subject: SUBJECT_SLUG[preview.subject],
    level: preview.level,
    batchName,
    pricePaise: price ? price.amountPaise : null,
  };
};

// A topic opened in the topic dialog
export const itemFromTopicContext = ({
  subject,
  topic,
}: TopicContext): AnalyticsItem => ({
  id: topic.id,
  name: topic.title,
  kind: 'class',
  subject: subject.slug,
  level: topic.level,
  pricePaise: topic.price ? topic.price.amountPaise : null,
});
