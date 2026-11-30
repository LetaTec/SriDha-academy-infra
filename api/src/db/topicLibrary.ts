// Every topic on the website: the topics on the team's roster
// (sessionOneRoster.ts), whose batches are the only classes, and the topics
// that have a topic test (web/src/constants/topicTestPapers.ts), which have
// no batches. This list is the only copy: the seed writes it to the
// database and the website reads it from GET /api/catalogue. Add a topic
// here when the roster adds one. Roster topics receive a Q&A curriculum
// item automatically.

import { SESSION_ONE_ROSTER } from './sessionOneRoster.js';

export type LibrarySubject =
  | 'accountancy'
  | 'businessStudies'
  | 'economics'
  | 'physics'
  | 'chemistry'
  | 'mathematics'
  | 'biology';

export type LibraryTopic = {
  id: string;
  subject: LibrarySubject;
  level: string;
  // The name on topic cards, e.g. "GST"; the catalogue title is the
  // longer "Learn GST for Class 11"
  title: string;
  lessons: readonly string[];
  // A name from the website's icon set; topics without one use their
  // subject's icon
  icon?: string;
  // Featured topics lead every short list (the homepage shows eight, the
  // sign-in page four, the footer six), in this order. Only topics with
  // live roster batches are featured, soonest first.
  featuredRank?: number;
};

const TOPIC_LIBRARY_CONTENT: readonly LibraryTopic[] = [
  {
    id: 'topic_mathematics_alphabet_test_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Alphabet test',
    lessons: [
      'Alphabetical order',
      'Letter positions',
      'Letter series',
      'Forming words from letters',
    ],
    featuredRank: 2,
  },
  {
    id: 'topic_mathematics_coding_and_decoding_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Coding and decoding',
    lessons: [
      'Letter coding',
      'Number coding',
      'Substitution coding',
      'Mixed coding',
    ],
  },
  {
    id: 'topic_accountancy_rectification_of_errors_class_11',
    subject: 'accountancy',
    level: 'Class 11',
    title: 'Rectification of errors',
    lessons: [
      'Types of errors',
      'Errors that affect the trial balance',
      'Suspense account',
      'Rectifying errors before and after',
    ],
    featuredRank: 7,
  },
  {
    id: 'topic_accountancy_bank_reconciliation_statement_class_11',
    subject: 'accountancy',
    level: 'Class 11',
    title: 'Bank reconciliation statement',
    lessons: [
      'Why the cash book and passbook differ',
      'Cheques not yet presented or cleared',
      'Preparing a BRS',
      'Overdraft balances',
    ],
  },
  {
    id: 'topic_mathematics_time_and_work_ca_cpt',
    subject: 'mathematics',
    level: 'CA-CPT',
    title: 'Time and work',
    lessons: [
      'Work and efficiency',
      'Working together',
      'Pipes and cisterns',
      'Wages for shared work',
    ],
    featuredRank: 5,
  },
  {
    id: 'topic_mathematics_quadratic_equations_class_10',
    subject: 'mathematics',
    level: 'Class 10',
    title: 'Quadratic equations',
    lessons: [
      'Standard form',
      'Solving by factorisation',
      'The quadratic formula',
      'Nature of roots',
    ],
  },
  {
    id: 'topic_mathematics_polynomials_class_9',
    subject: 'mathematics',
    level: 'Class 9',
    title: 'Polynomials',
    lessons: [
      'Polynomials and their degree',
      'Zeroes of a polynomial',
      'Remainder and factor theorems',
      'Algebraic identities',
    ],
  },
  {
    id: 'topic_mathematics_sets_class_11',
    subject: 'mathematics',
    level: 'Class 11',
    title: 'Sets',
    lessons: [
      'Types of sets',
      'Venn diagrams',
      'Operations on sets',
      'Complement of a set',
    ],
  },
  {
    id: 'topic_economics_demand_class_11',
    subject: 'economics',
    level: 'Class 11',
    title: 'Demand',
    lessons: [
      'The law of demand',
      'Determinants of demand',
      'Movement along and shifts of the curve',
      'Price elasticity of demand',
    ],
    featuredRank: 8,
  },
  {
    id: 'topic_economics_production_class_11',
    subject: 'economics',
    level: 'Class 11',
    title: 'Production',
    lessons: [
      'The production function',
      'Total, average and marginal product',
      'The law of variable proportions',
      'Returns to scale',
    ],
  },
  {
    id: 'topic_economics_market_class_11',
    subject: 'economics',
    level: 'Class 11',
    title: 'Market',
    lessons: [
      'Forms of market',
      'Perfect competition',
      'Price determination',
      'Shifts in demand and supply',
    ],
  },
  {
    id: 'topic_mathematics_logarithms_ca_cpt',
    subject: 'mathematics',
    level: 'CA-CPT',
    title: 'Logarithms',
    lessons: [
      'Laws of logarithms',
      'Change of base',
      'Antilogarithms',
      'Solving logarithmic equations',
    ],
    featuredRank: 3,
  },
  {
    id: 'topic_mathematics_trigonometry_class_10',
    subject: 'mathematics',
    level: 'Class 10',
    title: 'Trigonometry',
    lessons: [
      'Trigonometric ratios',
      'Ratios of standard angles',
      'Trigonometric identities',
      'Heights and distances',
    ],
    featuredRank: 4,
  },
  {
    id: 'topic_economics_business_cycles_ca_cpt',
    subject: 'economics',
    level: 'CA-CPT',
    title: 'Business cycles',
    lessons: [
      'Phases of a business cycle',
      'Features of business cycles',
      'Causes of business cycles',
      'Indicators of the cycle',
    ],
    featuredRank: 1,
  },
  {
    id: 'topic_economics_balance_of_payments_class_12',
    subject: 'economics',
    level: 'Class 12',
    title: 'Balance of payments',
    lessons: [
      'Current account',
      'Capital account',
      'Foreign exchange rate',
      'Fixed and flexible rates',
    ],
    featuredRank: 6,
  },
  {
    id: 'topic_accountancy_admission_of_a_partner_class_12',
    subject: 'accountancy',
    level: 'Class 12',
    title: 'Admission of a partner',
    lessons: [
      'New profit-sharing ratio',
      'Sacrificing ratio',
      'Goodwill on admission',
      'Revaluation and capital adjustment',
    ],
  },
  {
    id: 'topic_accounts_gst_class_11',
    subject: 'accountancy',
    level: 'Class 11',
    title: 'GST',
    lessons: [
      'What is GST',
      'GST entries',
      'Input tax credit',
      'Journal entries of GST',
    ],
    icon: 'topicGst',
  },
  {
    id: 'topic_chemistry_bonding_class_11',
    subject: 'chemistry',
    level: 'Class 11',
    title: 'Chemical bonding',
    lessons: [
      'Ionic and covalent bonds',
      'VSEPR theory and molecular shapes',
      'Hybridisation',
      'Molecular orbital theory',
    ],
    icon: 'topicBonding',
  },
  {
    id: 'topic_physics_ray_optics_class_12',
    subject: 'physics',
    level: 'Class 12',
    title: 'Ray optics',
    lessons: [
      'Reflection by spherical mirrors',
      'Refraction and lenses',
      'Total internal reflection',
      'Microscopes and telescopes',
    ],
    icon: 'topicOptics',
  },
  {
    id: 'topic_maths_integrals_class_12',
    subject: 'mathematics',
    level: 'Class 12',
    title: 'Integrals',
    lessons: [
      'Indefinite integrals',
      'Integration by parts',
      'Definite integrals',
      'Area under curves',
    ],
    icon: 'topicIntegrals',
  },
  {
    id: 'topic_chemistry_mole_concept_class_11',
    subject: 'chemistry',
    level: 'Class 11',
    title: 'Mole concept',
    lessons: [
      'Mole and molar mass',
      'Empirical and molecular formula',
      'Stoichiometry',
      'Limiting reagent',
    ],
    icon: 'topicMole',
  },
  {
    id: 'topic_physics_current_electricity_class_12',
    subject: 'physics',
    level: 'Class 12',
    title: 'Current electricity',
    lessons: [
      "Ohm's law and resistivity",
      'Cells, EMF and internal resistance',
      "Kirchhoff's laws",
      'Wheatstone bridge',
    ],
    icon: 'topicCurrent',
  },
  {
    id: 'topic_physics_laws_of_motion_class_11',
    subject: 'physics',
    level: 'Class 11',
    title: 'Laws of motion',
    lessons: [
      "Newton's three laws",
      'Conservation of momentum',
      'Friction',
      'Circular motion',
    ],
    icon: 'topicMotion',
  },
  {
    id: 'topic_accounts_partnership_class_12',
    subject: 'accountancy',
    level: 'Class 12',
    title: 'Partnership accounts',
    lessons: [
      'Fundamentals of partnership',
      'Valuation of goodwill',
      'Admission of a partner',
      'Retirement and death of a partner',
    ],
    icon: 'topicPartnership',
  },
  // Class 8 Mathematics: a topic for each chapter of the NCERT book,
  // each with a topic test (web/src/constants/class8MathsTopicTests.ts)
  {
    id: 'topic_mathematics_rational_numbers_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Rational numbers',
    lessons: [
      'Properties of rational numbers',
      'Additive and multiplicative inverses',
      'Rational numbers on the number line',
      'Rational numbers between two rational numbers',
    ],
  },
  {
    id: 'topic_mathematics_linear_equations_in_one_variable_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Linear equations in one variable',
    lessons: [
      'Solving linear equations',
      'Variable on both sides',
      'Reducing equations to simpler form',
      'Word problems',
    ],
  },
  {
    id: 'topic_mathematics_understanding_quadrilaterals_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Understanding quadrilaterals',
    lessons: [
      'Polygons and their angle sums',
      'Exterior angles of a polygon',
      'Kinds of quadrilaterals',
      'Parallelograms and special parallelograms',
    ],
  },
  {
    id: 'topic_mathematics_practical_geometry_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Practical geometry',
    lessons: [
      'Measurements that fix a quadrilateral',
      'Four sides and a diagonal',
      'Diagonals, sides and angles',
      'Special quadrilaterals',
    ],
  },
  {
    id: 'topic_mathematics_data_handling_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Data handling',
    lessons: [
      'Organising and grouping data',
      'Histograms',
      'Pie charts',
      'Chance and probability',
    ],
  },
  {
    id: 'topic_mathematics_squares_and_square_roots_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Squares and square roots',
    lessons: [
      'Properties and patterns of squares',
      'Pythagorean triplets',
      'Finding square roots',
      'Square roots of decimals and estimation',
    ],
  },
  {
    id: 'topic_mathematics_cubes_and_cube_roots_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Cubes and cube roots',
    lessons: [
      'Cubes and their patterns',
      'Smallest multiple that is a perfect cube',
      'Cube roots by prime factorisation',
      'Cube root of a cube number',
    ],
  },
  {
    id: 'topic_mathematics_comparing_quantities_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Comparing quantities',
    lessons: [
      'Percentages and discounts',
      'Profit, loss and taxes',
      'Compound interest',
      'Applications of compound interest',
    ],
  },
  {
    id: 'topic_mathematics_algebraic_expressions_and_identities_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Algebraic expressions and identities',
    lessons: [
      'Terms, factors and coefficients',
      'Adding and subtracting expressions',
      'Multiplying expressions',
      'Standard identities',
    ],
  },
  {
    id: 'topic_mathematics_visualising_solid_shapes_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Visualising solid shapes',
    lessons: [
      'Views of 3-D shapes',
      'Mapping space around us',
      'Faces, edges and vertices',
      "Euler's formula",
    ],
  },
  {
    id: 'topic_mathematics_mensuration_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Mensuration',
    lessons: [
      'Area of a trapezium and quadrilaterals',
      'Area of a polygon',
      'Surface area of cube, cuboid and cylinder',
      'Volume and capacity',
    ],
  },
  {
    id: 'topic_mathematics_exponents_and_powers_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Exponents and powers',
    lessons: [
      'Negative exponents',
      'Laws of exponents',
      'Standard form of small numbers',
      'Comparing very large and very small numbers',
    ],
  },
  {
    id: 'topic_mathematics_direct_and_inverse_proportions_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Direct and inverse proportions',
    lessons: [
      'Direct proportion',
      'Inverse proportion',
      'Word problems on proportion',
      'Unitary method',
    ],
  },
  {
    id: 'topic_mathematics_factorisation_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Factorisation',
    lessons: [
      'Common factors and regrouping',
      'Factorising with identities',
      'Factors of the form (x + a)(x + b)',
      'Dividing algebraic expressions',
    ],
  },
  {
    id: 'topic_mathematics_introduction_to_graphs_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Introduction to graphs',
    lessons: [
      'Bar, pie and line graphs',
      'Linear graphs',
      'Coordinates',
      'Applications of graphs',
    ],
  },
  {
    id: 'topic_mathematics_playing_with_numbers_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Playing with numbers',
    lessons: [
      'Numbers in general form',
      'Games with numbers',
      'Letters for digits',
      'Tests of divisibility',
    ],
  },
];

const ROSTER_TOPIC_IDS = new Set(
  SESSION_ONE_ROSTER.map(({ topicId }) => topicId),
);

export const TOPIC_LIBRARY: readonly LibraryTopic[] = TOPIC_LIBRARY_CONTENT.map(
  topic =>
    ROSTER_TOPIC_IDS.has(topic.id)
      ? { ...topic, lessons: [...topic.lessons, 'Q&A session'] }
      : topic,
);
