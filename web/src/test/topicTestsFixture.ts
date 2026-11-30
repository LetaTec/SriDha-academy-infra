import type { TopicTest } from '@contracts/topicTests';

// GET /api/topic-tests, as the website's tests see it
const PRICE = { amountPaise: 500, currency: 'INR', taxLabel: null } as const;

export const topicTestsFixture: TopicTest[] = [
  {
    id: 'topic_chemistry_bonding_class_11',
    subject: 'chemistry',
    title: 'Chemical bonding',
    level: 'Class 11',
    icon: 'topicBonding',
    covers: ['Ionic and covalent bonds', 'Hybridisation'],
    price: PRICE,
  },
  {
    id: 'topic_physics_ray_optics_class_12',
    subject: 'physics',
    title: 'Ray optics',
    level: 'Class 12',
    icon: 'topicOptics',
    covers: ['Reflection by spherical mirrors', 'Refraction and lenses'],
    price: PRICE,
  },
];
