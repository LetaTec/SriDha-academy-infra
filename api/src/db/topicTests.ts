import type { LibrarySubject } from './topicLibrary.js';

// The topic tests: 20 questions on one topic, bought one 45-minute attempt
// at a time. A test stands on its own: it is not a class, needs no topic in
// the catalogue, and goes live when this list is deployed (no seeding).
// GET /api/topic-tests serves the list; the questions are on the website
// (web/src/constants/topicTestPapers.ts), under the same ids.

export type TopicTestEntry = {
  // Kept from when tests belonged to catalogue topics, so earlier attempts
  // and payments still match
  id: string;
  subject: LibrarySubject;
  level: string;
  // The name on test cards, e.g. "Ray optics"
  title: string;
  // A name from the website's icon set; tests without one use their
  // subject's icon
  icon?: string;
  // What the test covers, shown on its checkout
  covers: readonly string[];
};

// What a student pays for each 45-minute attempt at a test
export const TOPIC_TEST_PRICE_PAISE = 500;

// How long one attempt lasts, from the moment the student starts it
export const TOPIC_TEST_DURATION_MINUTES = 45;

export const TOPIC_TESTS: readonly TopicTestEntry[] = [
  {
    id: 'topic_chemistry_bonding_class_11',
    subject: 'chemistry',
    level: 'Class 11',
    title: 'Chemical bonding',
    icon: 'topicBonding',
    covers: [
      'Ionic and covalent bonds',
      'VSEPR theory and molecular shapes',
      'Hybridisation',
      'Molecular orbital theory',
    ],
  },
  {
    id: 'topic_physics_ray_optics_class_12',
    subject: 'physics',
    level: 'Class 12',
    title: 'Ray optics',
    icon: 'topicOptics',
    covers: [
      'Reflection by spherical mirrors',
      'Refraction and lenses',
      'Total internal reflection',
      'Microscopes and telescopes',
    ],
  },
  {
    id: 'topic_maths_integrals_class_12',
    subject: 'mathematics',
    level: 'Class 12',
    title: 'Integrals',
    icon: 'topicIntegrals',
    covers: [
      'Indefinite integrals',
      'Integration by parts',
      'Definite integrals',
      'Area under curves',
    ],
  },
  {
    id: 'topic_chemistry_mole_concept_class_11',
    subject: 'chemistry',
    level: 'Class 11',
    title: 'Mole concept',
    icon: 'topicMole',
    covers: [
      'Mole and molar mass',
      'Empirical and molecular formula',
      'Stoichiometry',
      'Limiting reagent',
    ],
  },
  {
    id: 'topic_physics_current_electricity_class_12',
    subject: 'physics',
    level: 'Class 12',
    title: 'Current electricity',
    icon: 'topicCurrent',
    covers: [
      "Ohm's law and resistivity",
      'Cells, EMF and internal resistance',
      "Kirchhoff's laws",
      'Wheatstone bridge',
    ],
  },
  {
    id: 'topic_physics_laws_of_motion_class_11',
    subject: 'physics',
    level: 'Class 11',
    title: 'Laws of motion',
    icon: 'topicMotion',
    covers: [
      "Newton's three laws",
      'Conservation of momentum',
      'Friction',
      'Circular motion',
    ],
  },
  {
    id: 'topic_accounts_partnership_class_12',
    subject: 'accountancy',
    level: 'Class 12',
    title: 'Partnership accounts',
    icon: 'topicPartnership',
    covers: [
      'Fundamentals of partnership',
      'Valuation of goodwill',
      'Admission of a partner',
      'Retirement and death of a partner',
    ],
  },
  // Class 8 Mathematics: one test for each chapter of the NCERT book
  {
    id: 'topic_mathematics_rational_numbers_class_8',
    subject: 'mathematics',
    level: 'Class 8',
    title: 'Rational numbers',
    covers: [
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
    covers: [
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
    covers: [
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
    covers: [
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
    covers: [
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
    covers: [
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
    covers: [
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
    covers: [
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
    covers: [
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
    covers: [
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
    covers: [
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
    covers: [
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
    covers: [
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
    covers: [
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
    covers: [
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
    covers: [
      'Numbers in general form',
      'Games with numbers',
      'Letters for digits',
      'Tests of divisibility',
    ],
  },
];

export const TOPIC_TEST_IDS: ReadonlySet<string> = new Set(
  TOPIC_TESTS.map(test => test.id),
);

export const findTopicTestEntry = (id: string) =>
  TOPIC_TESTS.find(test => test.id === id) ?? null;

// The name a test's purchase is recorded under, e.g. "Learn Ray optics for
// Class 12", as catalogue topics are named
export const topicTestPurchaseTitle = (test: TopicTestEntry) =>
  `Learn ${test.title} for ${test.level}`;
