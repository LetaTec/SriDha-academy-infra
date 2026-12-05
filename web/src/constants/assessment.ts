// Sample tests students can actually take: a 20-question paper for each
// subject of each class or exam, a 20-minute timer and a score out of 20.

export type SampleTestOption = {
  key: string;
  label: string;
};

type FigureRow = readonly string[];

// Apparatus and diagrams drawn for questions whose papers show a figure
export type SampleTestDiagram =
  'photocell' | 'chargedBalls' | 'waterCooler' | 'metaphase';

// What a question shows under its prompt: a table (lists to match, data),
// matrices or determinants, a shaded feasible region, or a drawn diagram.
export type SampleTestFigure =
  | { kind: 'table'; head: FigureRow; rows: readonly FigureRow[] }
  | {
      kind: 'matrices';
      items: readonly {
        name: string;
        rows: readonly FigureRow[];
        // Drawn with straight bars (a determinant) instead of brackets
        determinant?: boolean;
      }[];
    }
  | {
      kind: 'region';
      // Corner points of the feasible region, in order round it
      corners: readonly (readonly [number, number])[];
      xMax: number;
      yMax: number;
    }
  | { kind: 'diagram'; name: SampleTestDiagram };

export type SampleTestQuestion = {
  id: string;
  prompt: string;
  options: readonly SampleTestOption[];
  answer: string;
  figure?: SampleTestFigure;
  // Why the answer is right, shown once the paper is marked
  explanation?: string;
};

// The class or exam and subject names, shown at once. Each paper's
// questions are a separate download (sampleTestPapers.ts), fetched the first
// time a paper opens; see useQuestionBanks.
type SampleTestSubject = {
  key: string;
  label: string;
};

export type SampleTestTrack = {
  key: string;
  label: string;
  subjects: readonly SampleTestSubject[];
};

const CLASS_SUBJECTS: readonly SampleTestSubject[] = [
  { key: 'accountancy', label: 'Accountancy' },
  { key: 'businessStudies', label: 'Business Studies' },
  { key: 'economics', label: 'Economics' },
  { key: 'physics', label: 'Physics' },
  { key: 'chemistry', label: 'Chemistry' },
  { key: 'mathematics', label: 'Quantitative Aptitude' },
  { key: 'biology', label: 'Biology' },
];

// Choose a class or exam, then a subject within it
export const SAMPLE_TEST_TRACKS: readonly SampleTestTrack[] = [
  {
    key: 'class8',
    label: 'Class 8',
    subjects: [
      { key: 'mathematics', label: 'Quantitative Aptitude' },
      { key: 'science', label: 'Science' },
    ],
  },
  {
    key: 'class9',
    label: 'Class 9',
    subjects: [
      { key: 'mathematics', label: 'Quantitative Aptitude' },
      { key: 'science', label: 'Science' },
    ],
  },
  {
    key: 'class10',
    label: 'Class 10',
    subjects: [{ key: 'science', label: 'Science' }],
  },
  { key: 'class11', label: 'Class 11', subjects: CLASS_SUBJECTS },
  { key: 'class12', label: 'Class 12', subjects: CLASS_SUBJECTS },
  {
    key: 'jee',
    label: 'JEE',
    subjects: [
      { key: 'physics', label: 'Physics' },
      { key: 'chemistry', label: 'Chemistry' },
      { key: 'mathematics', label: 'Quantitative Aptitude' },
    ],
  },
  {
    key: 'neet',
    label: 'NEET',
    subjects: [
      { key: 'physics', label: 'Physics' },
      { key: 'chemistry', label: 'Chemistry' },
      { key: 'biology', label: 'Biology' },
    ],
  },
  {
    key: 'reasoning',
    label: 'Reasoning & aptitude',
    subjects: [
      { key: 'logical', label: 'Logical reasoning' },
      { key: 'quantitative', label: 'Quantitative aptitude' },
      { key: 'verbal', label: 'Verbal ability' },
    ],
  },
  {
    key: 'ca',
    label: 'CA Foundation',
    subjects: [
      { key: 'accounting', label: 'Accounting' },
      { key: 'law', label: 'Business law' },
      { key: 'economics', label: 'Business economics' },
      { key: 'maths', label: 'Quantitative Aptitude' },
    ],
  },
];

// The paper a sample test opens on when nothing else is asked for
export const SAMPLE_TEST_DEFAULT_TRACK = 'class11';

// Topics with a topic test, and how many questions each has. Kept here so
// the topic list never downloads the questions; a test checks it matches
// topicTestPapers.ts.
export const TOPIC_TEST_QUESTION_COUNTS: Readonly<Record<string, number>> = {
  topic_chemistry_bonding_class_11: 50,
  topic_physics_ray_optics_class_12: 50,
  topic_maths_integrals_class_12: 50,
  topic_chemistry_mole_concept_class_11: 50,
  topic_physics_current_electricity_class_12: 50,
  topic_physics_laws_of_motion_class_11: 50,
  topic_accounts_partnership_class_12: 50,
  topic_mathematics_rational_numbers_class_8: 50,
  topic_mathematics_linear_equations_in_one_variable_class_8: 50,
  topic_mathematics_understanding_quadrilaterals_class_8: 50,
  topic_mathematics_practical_geometry_class_8: 50,
  topic_mathematics_data_handling_class_8: 50,
  topic_mathematics_squares_and_square_roots_class_8: 50,
  topic_mathematics_cubes_and_cube_roots_class_8: 50,
  topic_mathematics_comparing_quantities_class_8: 50,
  topic_mathematics_algebraic_expressions_and_identities_class_8: 50,
  topic_mathematics_visualising_solid_shapes_class_8: 50,
  topic_mathematics_mensuration_class_8: 50,
  topic_mathematics_exponents_and_powers_class_8: 50,
  topic_mathematics_direct_and_inverse_proportions_class_8: 50,
  topic_mathematics_factorisation_class_8: 50,
  topic_mathematics_introduction_to_graphs_class_8: 50,
  topic_mathematics_playing_with_numbers_class_8: 50,
  topic_biology_crop_production_and_management_class_8: 50,
  topic_biology_microorganisms_friend_and_foe_class_8: 50,
  topic_chemistry_synthetic_fibres_and_plastics_class_8: 50,
  topic_chemistry_materials_metals_and_non_metals_class_8: 50,
  topic_chemistry_coal_and_petroleum_class_8: 50,
  topic_chemistry_combustion_and_flame_class_8: 50,
  topic_biology_conservation_of_plants_and_animals_class_8: 50,
  topic_biology_cell_structure_and_functions_class_8: 50,
  topic_biology_reproduction_in_animals_class_8: 50,
  topic_biology_reaching_the_age_of_adolescence_class_8: 50,
  topic_physics_force_and_pressure_class_8: 50,
  topic_physics_friction_class_8: 50,
  topic_physics_sound_class_8: 50,
  topic_physics_chemical_effects_of_electric_current_class_8: 50,
  topic_physics_some_natural_phenomena_class_8: 50,
  topic_physics_light_class_8: 50,
  topic_physics_stars_and_the_solar_system_class_8: 50,
  topic_biology_pollution_of_air_and_water_class_8: 50,
  topic_chemistry_chemical_reactions_and_equations_class_10: 50,
  topic_chemistry_acids_bases_and_salts_class_10: 50,
  topic_chemistry_metals_and_non_metals_class_10: 50,
  topic_chemistry_carbon_and_its_compounds_class_10: 50,
  topic_chemistry_periodic_classification_of_elements_class_10: 50,
  topic_biology_life_processes_class_10: 50,
  topic_biology_control_and_coordination_class_10: 50,
  topic_biology_how_do_organisms_reproduce_class_10: 50,
  topic_biology_heredity_and_evolution_class_10: 50,
  topic_physics_light_reflection_and_refraction_class_10: 50,
  topic_physics_the_human_eye_and_the_colourful_world_class_10: 50,
  topic_physics_electricity_class_10: 50,
  topic_physics_magnetic_effects_of_electric_current_class_10: 50,
  topic_physics_sources_of_energy_class_10: 50,
  topic_biology_our_environment_class_10: 50,
  topic_biology_management_of_natural_resources_class_10: 50,
  topic_mathematics_coordinate_geometry_class_9: 50,
  topic_mathematics_linear_polynomials_class_9: 50,
  topic_mathematics_the_world_of_numbers_class_9: 50,
  topic_mathematics_algebraic_identities_class_9: 50,
  topic_mathematics_circles_class_9: 50,
  topic_mathematics_perimeter_and_area_class_9: 50,
  topic_mathematics_probability_class_9: 50,
  topic_mathematics_sequences_and_progressions_class_9: 50,
  topic_physics_how_science_works_class_9: 50,
  topic_biology_the_cell_class_9: 50,
  topic_biology_tissues_class_9: 50,
  topic_physics_motion_class_9: 50,
  topic_chemistry_mixtures_and_separation_class_9: 50,
  topic_physics_force_and_laws_of_motion_class_9: 50,
  topic_physics_work_energy_and_machines_class_9: 50,
  topic_chemistry_structure_of_the_atom_class_9: 50,
  topic_chemistry_atoms_and_molecules_class_9: 50,
  topic_physics_sound_class_9: 50,
  topic_biology_reproduction_class_9: 50,
  topic_biology_diversity_and_classification_class_9: 50,
  topic_physics_earth_as_a_system_class_9: 50,
};

// How many questions the topic's test has, or null when it has none yet
export const findTopicTestSize = (topicId: string) =>
  Object.hasOwn(TOPIC_TEST_QUESTION_COUNTS, topicId)
    ? TOPIC_TEST_QUESTION_COUNTS[topicId]
    : null;

// Every paper has this many questions, one mark each
export const SAMPLE_TEST_QUESTION_COUNT = 20;

// A minute a question
export const SAMPLE_TEST_DURATION_SECONDS = 20 * 60;

// One paid attempt at a topic test lasts 60 minutes. The API sets when an
// attempt ends; this is the time shown before it starts.
export const TOPIC_TEST_DURATION_SECONDS = 60 * 60;

const TOPIC_TEST_TIME = `${TOPIC_TEST_DURATION_SECONDS / 60} minutes`;

// The Topic Test Paper page (from the header): every topic, with a test to
// take on the topics that have one
export const TOPIC_TESTS_PAGE_TEXT = {
  title: 'Test yourself,',
  titleEmphasis: 'one topic at a time.',
  readyTitle: 'Tests ready to take',
  soonTitle: 'Tests coming soon',
  takeAction: 'Take the test',
  // e.g. "₹5 · 50 questions · 60 minutes"
  readyStatus: (count: number, price: string | null) =>
    [price, `${count} questions`, TOPIC_TEST_TIME].filter(Boolean).join(' · '),
  soonStatus: 'Test coming soon',
  actionLabel: (title: string, level: string) =>
    `Take the ${title} test, ${level}`,
  count: (shown: number, ready: number) =>
    `${shown} topics · ${ready} tests ready`,
  emptyTitle: 'No topics match',
  emptyMessage: 'Try another word, or clear the search',
  clearSearch: 'Clear search',
} as const;

// One topic's test: the rules, then the paper once the student starts
export const TOPIC_TEST_TEXT = {
  eyebrow: (level: string) => `Topic Test Paper / ${level}`,
  titleEmphasis: 'Topic test.',
  rules: (count: number) => [
    `${count} questions, 1 mark each`,
    `${TOPIC_TEST_TIME} on the clock, starting when you press start`,
    'One payment is one attempt. Leaving the page does not stop the clock',
    'The paper submits itself when the time runs out',
    'The right answers and your score show once it is marked',
    'A new paper is set every Wednesday',
  ],
  rulesLabel: 'Before you start',
  start: 'Start the test',
  // A student with no paid attempt
  buy: (price: string) => `Pay ${price} to take the test`,
  buyAgain: (price: string) => `Take it again for ${price}`,
  // A visitor signs up first
  signUpToStart: 'Sign up or log in to take the test',
  attemptReady:
    'Your attempt is paid and ready. The clock starts when you press start',
  attemptsError: 'We could not check your attempts. Please try again',
  startError: 'The test could not start. Please try again',
  retry: 'Try again',
  instruction:
    'Choose the correct option. Each question carries 1 mark. The paper submits itself when the clock runs out',
  meta: (level: string, topic: string, total: number) => [
    level,
    topic,
    `Max. marks ${total}`,
    TOPIC_TEST_TIME,
  ],
  paperLabel: 'Topic test paper',
  // On the header's continue card, e.g. "Ray optics · Class 12"
  sessionTitle: (topic: string, level: string | null) =>
    level ? `${topic} · ${level}` : topic,
  back: 'All topic tests',
  notReadyTitle: 'This test is not ready yet',
  notReadyMessage: 'Pick a topic whose test is ready to take',
} as const;

// The card under the header while a test paper is in progress elsewhere
export const CONTINUE_PAPER_TEXT = {
  label: 'Test paper in progress',
  title: 'Continue your paper',
  action: 'Continue',
  seeScore: 'See your score',
  dismiss: 'Close',
} as const;

// The AI Test page (from the header): the paper leads the page
export const AI_TEST_PAGE_TEXT = {
  eyebrow: 'Test Paper',
  title: 'Practise with',
  titleEmphasis: 'test papers.',
  weeklyUpdate: 'New papers added every Wednesday',
  note: 'AI papers made for each student are on the way',
  // The paper opens on the board and entrance exam questions
  initialTrack: 'class12',
  action: 'Browse topics',
} as const;

export const SAMPLE_TEST_TEXT = {
  count: (total: number) => `Q 01–${String(total).padStart(2, '0')}`,
  title: 'Test',
  titleEnd: 'Paper',
  meta: (track: string, subject: string, total: number) => [
    track,
    subject,
    `Max. marks ${total}`,
  ],
  instruction:
    'Choose the correct option. Each question carries 1 mark. The clock starts with your first answer',
  marksLabel: '1 mark',
  answered: (count: number, total: number) => `Answered ${count} of ${total}`,
  timeLeft: (time: string) => `Time left ${time}`,
  timeUp: "Time's up",
  timeLeftLabel: 'Time left',
  // The paper on the header's "Continue your paper" card
  sessionTitle: (track: string, subject: string) => `${track} · ${subject}`,
  submit: 'Submit answers',
  tryAgain: 'Try again',
  score: (score: number, total: number) => `Score ${score} / ${total}`,
  // The bar under the paper once it is marked
  marked: (score: number, total: number) => `Marked: ${score} of ${total}`,
  correct: 'Correct',
  correctAnswer: (key: string, label: string) =>
    `Correct answer: (${key}) ${label}`,
  notAnswered: 'Not answered',
  why: (reason: string) => `Why: ${reason}`,
  // Shown after marking, chosen by score
  resultFull: 'Full marks! Every answer is right. That is a small victory.',
  resultGood: 'Nearly there. One more topic and you have full marks.',
  resultStart: 'Every topic starts somewhere. Have another go.',
  celebrationTitle: 'Congratulations!',
  paperLabel: 'Sample test paper',
  loading: 'Opening the paper',
  tracksLabel: 'Choose a class or exam',
  // Read out for drawn figures
  diagramLabel: {
    photocell:
      'A vacuum tube: light falls on a cathode plate on the left, electrons cross to a wire-mesh anode on the right, and a battery of potential difference V is connected across the two',
    chargedBalls:
      'A closed cylindrical chamber with conducting plates at the top and bottom, light balls resting on the bottom plate, a high voltage source across the plates and an ammeter in the circuit',
    waterCooler:
      'A cooler tank connected to a device by two pipes: cold water flows from the cooler to the device and hot water flows back',
    metaphase:
      'Two equally likely arrangements of two homologous chromosome pairs at Metaphase I, each giving gametes with different combinations of the chromosomes',
  },
  regionLabel: (corners: string) =>
    `A shaded feasible region on x and y axes with corner points ${corners}`,
  matricesLabel: 'Matrices for this question',
  subjectsLabel: 'Choose a subject',
} as const;
