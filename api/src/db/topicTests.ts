import type { LibrarySubject } from './topicLibrary.js';

// The topic tests: 50 questions on one topic, bought one 60-minute attempt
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

// What a student pays for each 60-minute attempt at a test
export const TOPIC_TEST_PRICE_PAISE = 500;

// How long one attempt lasts, from the moment the student starts it
export const TOPIC_TEST_DURATION_MINUTES = 60;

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
  // Class 8 Science: one test for each chapter of the NCERT book
  {
    id: 'topic_biology_crop_production_and_management_class_8',
    subject: 'biology',
    level: 'Class 8',
    title: 'Crop production and management',
    covers: [
      'Crops and agricultural practices',
      'Soil preparation and sowing',
      'Manure, fertilisers and irrigation',
      'Weeding, harvesting and storage',
    ],
  },
  {
    id: 'topic_biology_microorganisms_friend_and_foe_class_8',
    subject: 'biology',
    level: 'Class 8',
    title: 'Microorganisms: friend and foe',
    covers: [
      'Kinds of microorganisms',
      'Useful microorganisms',
      'Harmful microorganisms',
      'Food preservation and the nitrogen cycle',
    ],
  },
  {
    id: 'topic_chemistry_synthetic_fibres_and_plastics_class_8',
    subject: 'chemistry',
    level: 'Class 8',
    title: 'Synthetic fibres and plastics',
    covers: [
      'Types of synthetic fibres',
      'Characteristics of synthetic fibres',
      'Plastics and their uses',
      'Plastics and the environment',
    ],
  },
  {
    id: 'topic_chemistry_materials_metals_and_non_metals_class_8',
    subject: 'chemistry',
    level: 'Class 8',
    title: 'Materials: metals and non-metals',
    covers: [
      'Physical properties',
      'Reactions with oxygen, water and acids',
      'Displacement reactions',
      'Uses of metals and non-metals',
    ],
  },
  {
    id: 'topic_chemistry_coal_and_petroleum_class_8',
    subject: 'chemistry',
    level: 'Class 8',
    title: 'Coal and petroleum',
    covers: [
      'Coal and its products',
      'Petroleum and refining',
      'Natural gas',
      'Saving limited resources',
    ],
  },
  {
    id: 'topic_chemistry_combustion_and_flame_class_8',
    subject: 'chemistry',
    level: 'Class 8',
    title: 'Combustion and flame',
    covers: [
      'Combustion and ignition temperature',
      'Controlling fire',
      'Types of combustion and flames',
      'Fuels and calorific value',
    ],
  },
  {
    id: 'topic_biology_conservation_of_plants_and_animals_class_8',
    subject: 'biology',
    level: 'Class 8',
    title: 'Conservation of plants and animals',
    covers: [
      'Deforestation and its effects',
      'Protected areas and biosphere reserves',
      'Endemic and endangered species',
      'Migration and recycling of paper',
    ],
  },
  {
    id: 'topic_biology_cell_structure_and_functions_class_8',
    subject: 'biology',
    level: 'Class 8',
    title: 'Cell: structure and functions',
    covers: [
      'Discovery of the cell',
      'Cell number, shape and size',
      'Parts of the cell',
      'Plant and animal cells',
    ],
  },
  {
    id: 'topic_biology_reproduction_in_animals_class_8',
    subject: 'biology',
    level: 'Class 8',
    title: 'Reproduction in animals',
    covers: [
      'Modes of reproduction',
      'Fertilisation and development',
      'Viviparous and oviparous animals',
      'Asexual reproduction',
    ],
  },
  {
    id: 'topic_biology_reaching_the_age_of_adolescence_class_8',
    subject: 'biology',
    level: 'Class 8',
    title: 'Reaching the age of adolescence',
    covers: [
      'Changes at puberty',
      'Role of hormones',
      'Sex determination',
      'Reproductive health',
    ],
  },
  {
    id: 'topic_physics_force_and_pressure_class_8',
    subject: 'physics',
    level: 'Class 8',
    title: 'Force and pressure',
    covers: [
      'Force as a push or a pull',
      'Effects of force',
      'Contact and non-contact forces',
      'Pressure in liquids, gases and air',
    ],
  },
  {
    id: 'topic_physics_friction_class_8',
    subject: 'physics',
    level: 'Class 8',
    title: 'Friction',
    covers: [
      'Factors affecting friction',
      'Friction: a necessary evil',
      'Increasing and reducing friction',
      'Rolling and fluid friction',
    ],
  },
  {
    id: 'topic_physics_sound_class_8',
    subject: 'physics',
    level: 'Class 8',
    title: 'Sound',
    covers: [
      'Production and propagation of sound',
      'Amplitude, time period and frequency',
      'Audible and inaudible sounds',
      'Noise pollution',
    ],
  },
  {
    id: 'topic_physics_chemical_effects_of_electric_current_class_8',
    subject: 'physics',
    level: 'Class 8',
    title: 'Chemical effects of electric current',
    covers: [
      'Liquids that conduct electricity',
      'Chemical effects of current',
      'Electroplating',
      'Uses of electroplating',
    ],
  },
  {
    id: 'topic_physics_some_natural_phenomena_class_8',
    subject: 'physics',
    level: 'Class 8',
    title: 'Some natural phenomena',
    covers: [
      'Charging by rubbing',
      'Transfer of charge',
      'Lightning and lightning safety',
      'Earthquakes',
    ],
  },
  {
    id: 'topic_physics_light_class_8',
    subject: 'physics',
    level: 'Class 8',
    title: 'Light',
    covers: [
      'Laws of reflection',
      'Multiple images and dispersion',
      'The human eye and its care',
      'The Braille system',
    ],
  },
  {
    id: 'topic_physics_stars_and_the_solar_system_class_8',
    subject: 'physics',
    level: 'Class 8',
    title: 'Stars and the solar system',
    covers: [
      'The moon',
      'Stars and constellations',
      'The solar system',
      'Other members of the solar system',
    ],
  },
  {
    id: 'topic_biology_pollution_of_air_and_water_class_8',
    subject: 'biology',
    level: 'Class 8',
    title: 'Pollution of air and water',
    covers: [
      'Air pollution and its effects',
      'Acid rain and the greenhouse effect',
      'Water pollution',
      'Potable water and purification',
    ],
  },
  // Class 9 Mathematics: one test for each chapter of the NCERT book (Ganita Manjari)
  {
    id: 'topic_mathematics_coordinate_geometry_class_9',
    subject: 'mathematics',
    level: 'Class 9',
    title: 'Coordinates on a plane',
    covers: [
      'The Cartesian coordinate system',
      'Plotting and reading points',
      'Quadrants and axes',
      'Distances and shapes on a grid',
    ],
  },
  {
    id: 'topic_mathematics_linear_polynomials_class_9',
    subject: 'mathematics',
    level: 'Class 9',
    title: 'Linear polynomials',
    covers: [
      'Linear patterns and relationships',
      'Linear polynomials and their values',
      'Graphs of linear relationships',
      'Slope and intercept',
    ],
  },
  {
    id: 'topic_mathematics_the_world_of_numbers_class_9',
    subject: 'mathematics',
    level: 'Class 9',
    title: 'The world of numbers',
    covers: [
      'Integers and rational numbers',
      'Irrational numbers and the proof for √2',
      'Decimal expansions',
      'Numbers on the number line',
    ],
  },
  {
    id: 'topic_mathematics_algebraic_identities_class_9',
    subject: 'mathematics',
    level: 'Class 9',
    title: 'Algebraic identities',
    covers: [
      'Visualising identities',
      'Factorisation using identities',
      'Cubes of sums and differences',
      'Simplifying rational expressions',
    ],
  },
  {
    id: 'topic_mathematics_circles_class_9',
    subject: 'mathematics',
    level: 'Class 9',
    title: 'Circles',
    covers: [
      'Chords and their perpendicular bisectors',
      'Chords equidistant from the centre',
      'Angles subtended by an arc',
      'Concyclic points and cyclic quadrilaterals',
    ],
  },
  {
    id: 'topic_mathematics_perimeter_and_area_class_9',
    subject: 'mathematics',
    level: 'Class 9',
    title: 'Perimeter and area',
    covers: [
      'Perimeter and arc length',
      'Areas of parallelograms and triangles',
      "Heron's formula",
      'Area of a circle and a sector',
    ],
  },
  {
    id: 'topic_mathematics_probability_class_9',
    subject: 'mathematics',
    level: 'Class 9',
    title: 'Introduction to probability',
    covers: [
      'The probability scale',
      'Experimental and theoretical probability',
      'Sample spaces and events',
      'Tree diagrams',
    ],
  },
  {
    id: 'topic_mathematics_sequences_and_progressions_class_9',
    subject: 'mathematics',
    level: 'Class 9',
    title: 'Sequences and progressions',
    covers: [
      'Explicit and recursive rules',
      'Arithmetic progressions',
      'Sum of the first n natural numbers',
      'Geometric progressions',
    ],
  },
  // Class 9 Science: one test for each chapter of the NCERT book (Exploration)
  {
    id: 'topic_physics_how_science_works_class_9',
    subject: 'physics',
    level: 'Class 9',
    title: 'How science works',
    covers: [
      'Models and assumptions',
      'Symbols, units and measurement',
      'Laws, theories and principles',
      'Predictions and evidence',
    ],
  },
  {
    id: 'topic_biology_the_cell_class_9',
    subject: 'biology',
    level: 'Class 9',
    title: 'The cell',
    covers: [
      'Studying cells',
      'Cell membrane and cell wall',
      'Cell organelles',
      'Cell division and the cell theory',
    ],
  },
  {
    id: 'topic_biology_tissues_class_9',
    subject: 'biology',
    level: 'Class 9',
    title: 'Tissues',
    covers: [
      'Meristematic and permanent plant tissues',
      'Epithelial, connective, muscle and nervous tissue',
      'The musculoskeletal system',
      'Joints',
    ],
  },
  {
    id: 'topic_physics_motion_class_9',
    subject: 'physics',
    level: 'Class 9',
    title: 'Describing motion',
    covers: [
      'Distance and displacement',
      'Speed, velocity and acceleration',
      'Position-time and velocity-time graphs',
      'Equations of motion and circular motion',
    ],
  },
  {
    id: 'topic_chemistry_mixtures_and_separation_class_9',
    subject: 'chemistry',
    level: 'Class 9',
    title: 'Mixtures and their separation',
    covers: [
      'Solutions, concentration and solubility',
      'Suspensions and colloids',
      'Crystallisation, distillation and chromatography',
      'Sublimation and separating immiscible liquids',
    ],
  },
  {
    id: 'topic_physics_force_and_laws_of_motion_class_9',
    subject: 'physics',
    level: 'Class 9',
    title: 'Force and laws of motion',
    covers: [
      'Balanced and unbalanced forces',
      'Friction',
      "Newton's three laws of motion",
      'Forces on systems of objects',
    ],
  },
  {
    id: 'topic_physics_work_energy_and_machines_class_9',
    subject: 'physics',
    level: 'Class 9',
    title: 'Work, energy and simple machines',
    covers: [
      'Work done by a force',
      'Kinetic and potential energy',
      'Conservation of energy and power',
      'Levers, pulleys and inclined planes',
    ],
  },
  {
    id: 'topic_chemistry_structure_of_the_atom_class_9',
    subject: 'chemistry',
    level: 'Class 9',
    title: 'Structure of the atom',
    covers: [
      'Atomic models',
      'Protons, neutrons and electrons',
      'Electron distribution and valency',
      'Isotopes and isobars',
    ],
  },
  {
    id: 'topic_chemistry_atoms_and_molecules_class_9',
    subject: 'chemistry',
    level: 'Class 9',
    title: 'Atoms and molecules',
    covers: [
      'Laws of chemical combination',
      "Dalton's atomic theory",
      'Ionic and covalent compounds and their formulae',
      'Molecular and formula unit mass',
    ],
  },
  {
    id: 'topic_physics_sound_class_9',
    subject: 'physics',
    level: 'Class 9',
    title: 'Sound',
    covers: [
      'Production and propagation of sound',
      'Wavelength, frequency and amplitude',
      'Speed of sound and echoes',
      'Ultrasound and its uses',
    ],
  },
  {
    id: 'topic_biology_reproduction_class_9',
    subject: 'biology',
    level: 'Class 9',
    title: 'Reproduction',
    covers: [
      'Asexual reproduction',
      'Sexual reproduction in flowering plants',
      'Reproduction in animals and humans',
      'Reproductive health',
    ],
  },
  {
    id: 'topic_biology_diversity_and_classification_class_9',
    subject: 'biology',
    level: 'Class 9',
    title: 'Diversity and classification',
    covers: [
      'Why and how we classify',
      'The five kingdoms',
      'Hierarchy and binomial naming',
      'Biodiversity and its threats',
    ],
  },
  {
    id: 'topic_physics_earth_as_a_system_class_9',
    subject: 'physics',
    level: 'Class 9',
    title: 'Earth as a system',
    covers: [
      'Uneven heating of the Earth',
      'Winds and ocean currents',
      'Water, carbon, nitrogen and oxygen cycles',
      'Human impact on the Earth system',
    ],
  },
  // Class 10 Science: one test for each chapter of the NCERT book
  {
    id: 'topic_chemistry_chemical_reactions_and_equations_class_10',
    subject: 'chemistry',
    level: 'Class 10',
    title: 'Chemical reactions and equations',
    covers: [
      'Writing and balancing equations',
      'Types of chemical reactions',
      'Oxidation and reduction',
      'Corrosion and rancidity',
    ],
  },
  {
    id: 'topic_chemistry_acids_bases_and_salts_class_10',
    subject: 'chemistry',
    level: 'Class 10',
    title: 'Acids, bases and salts',
    covers: [
      'Reactions of acids and bases',
      'Acids and bases in water',
      'The pH scale',
      'Salts and their uses',
    ],
  },
  {
    id: 'topic_chemistry_metals_and_non_metals_class_10',
    subject: 'chemistry',
    level: 'Class 10',
    title: 'Metals and non-metals',
    covers: [
      'Physical and chemical properties',
      'The reactivity series and ionic compounds',
      'Extraction of metals',
      'Corrosion and its prevention',
    ],
  },
  {
    id: 'topic_chemistry_carbon_and_its_compounds_class_10',
    subject: 'chemistry',
    level: 'Class 10',
    title: 'Carbon and its compounds',
    covers: [
      'Covalent bonding',
      'Homologous series and nomenclature',
      'Reactions of carbon compounds',
      'Ethanol, ethanoic acid, soaps and detergents',
    ],
  },
  {
    id: 'topic_chemistry_periodic_classification_of_elements_class_10',
    subject: 'chemistry',
    level: 'Class 10',
    title: 'Periodic classification of elements',
    covers: [
      "Döbereiner's triads and Newlands' octaves",
      "Mendeléev's Periodic Table",
      'The Modern Periodic Table',
      'Trends across periods and groups',
    ],
  },
  {
    id: 'topic_biology_life_processes_class_10',
    subject: 'biology',
    level: 'Class 10',
    title: 'Life processes',
    covers: ['Nutrition', 'Respiration', 'Transportation', 'Excretion'],
  },
  {
    id: 'topic_biology_control_and_coordination_class_10',
    subject: 'biology',
    level: 'Class 10',
    title: 'Control and coordination',
    covers: [
      'The nervous system and reflexes',
      'The human brain',
      'Coordination in plants',
      'Hormones in animals',
    ],
  },
  {
    id: 'topic_biology_how_do_organisms_reproduce_class_10',
    subject: 'biology',
    level: 'Class 10',
    title: 'How do organisms reproduce',
    covers: [
      'DNA copying and variation',
      'Asexual reproduction',
      'Sexual reproduction in flowering plants',
      'Reproduction in human beings',
    ],
  },
  {
    id: 'topic_biology_heredity_and_evolution_class_10',
    subject: 'biology',
    level: 'Class 10',
    title: 'Heredity and evolution',
    covers: [
      "Mendel's rules of inheritance",
      'Sex determination',
      'Evolution and speciation',
      'Evolution and classification',
    ],
  },
  {
    id: 'topic_physics_light_reflection_and_refraction_class_10',
    subject: 'physics',
    level: 'Class 10',
    title: 'Light: reflection and refraction',
    covers: [
      'Spherical mirrors and the mirror formula',
      'Refraction and refractive index',
      'Lenses and the lens formula',
      'Power of a lens',
    ],
  },
  {
    id: 'topic_physics_the_human_eye_and_the_colourful_world_class_10',
    subject: 'physics',
    level: 'Class 10',
    title: 'The human eye and the colourful world',
    covers: [
      'The human eye and its defects',
      'Refraction and dispersion by a prism',
      'Atmospheric refraction',
      'Scattering of light',
    ],
  },
  {
    id: 'topic_physics_electricity_class_10',
    subject: 'physics',
    level: 'Class 10',
    title: 'Electricity',
    covers: [
      "Current, potential difference and Ohm's law",
      'Resistance and resistivity',
      'Resistors in series and parallel',
      'Heating effect and electric power',
    ],
  },
  {
    id: 'topic_physics_magnetic_effects_of_electric_current_class_10',
    subject: 'physics',
    level: 'Class 10',
    title: 'Magnetic effects of electric current',
    covers: [
      'Magnetic field and field lines',
      'Field due to a current',
      'Electric motor and generator',
      'Domestic electric circuits',
    ],
  },
  {
    id: 'topic_physics_sources_of_energy_class_10',
    subject: 'physics',
    level: 'Class 10',
    title: 'Sources of energy',
    covers: [
      'Conventional sources of energy',
      'Non-conventional sources of energy',
      'Environmental consequences',
      'Renewable and non-renewable sources',
    ],
  },
  {
    id: 'topic_biology_our_environment_class_10',
    subject: 'biology',
    level: 'Class 10',
    title: 'Our environment',
    covers: [
      'Biodegradable and non-biodegradable waste',
      'Ecosystems and food chains',
      'The ozone layer',
      'Managing garbage',
    ],
  },
  {
    id: 'topic_biology_management_of_natural_resources_class_10',
    subject: 'biology',
    level: 'Class 10',
    title: 'Management of natural resources',
    covers: [
      'Why we manage resources',
      'Forests and wildlife',
      'Water for all',
      'Coal and petroleum',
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
