/**
 * CellTypes.js
 *
 * Extensible registry of cellular phenotypes simulated inside the adipose tissue.
 * White adipocytes are scaled to true microscopic proportions relative to the
 * 24-unit (~1.78m) human figure (CELL_RADIUS = 0.011) and streamed locally around
 * the user's zoom focus across all major fat depots.
 */

export const CELL_RADIUS = 0.011;

export const CELL_KIND = Object.freeze({
    ADIPOCYTE: 0,
    CANCER_1: 1,
    CANCER_2: 2,
    CANCER_3: 3,
    CANCER_4: 4,
});

export const CELL_STATE = Object.freeze({
    ACTIVE: 0,
    BIRTH: 1,      // Smooth scale-in spawn / stream-in animation
    DIVIDING: 2,   // Smooth 2.4s mitosis + cytokinesis split
    DYING: 3,      // Smooth 2.4s apoptosis blebbing + dissolution
});

export const CELL_TYPE_DEFS = Object.freeze({
    [CELL_KIND.ADIPOCYTE]: {
        id: CELL_KIND.ADIPOCYTE,
        key: 'adipocyte',
        name: 'White Adipocyte (Fat Cell)',
        shortName: 'Fat Cell',
        isCancer: false,
        stage: 0,
        baseRadius: CELL_RADIUS,
        divideRatePerCycle: 0.14,
        deathRatePerCycle: 0.10,
        coreColor: [0.97, 0.78, 0.28],      // Plump golden-amber triglyceride lipid droplet
        membraneColor: [1.0, 0.92, 0.68],
        nucleusColor: [0.42, 0.34, 0.80],   // Quiet flattened peripheral violet nucleus
        pleomorphism: 0.0,
        migrationSpeed: 0.0,
        lipolyticStress: 0.0,
        description: 'Mature unilocular white fat cell storing a single golden triglyceride lipid droplet with a quiet flattened peripheral nucleus.',
    },
    [CELL_KIND.CANCER_1]: {
        id: CELL_KIND.CANCER_1,
        key: 'cancer_1',
        name: 'Malignant Cancer Cell — Stage I',
        shortName: 'Stage I Cancer',
        isCancer: true,
        stage: 1,
        baseRadius: CELL_RADIUS * 1.04,
        divideRatePerCycle: 0.22,
        deathRatePerCycle: 0.05,
        coreColor: [0.58, 0.05, 0.20],      // Dark necrotic crimson body
        membraneColor: [1.0, 0.16, 0.42],   // Sharp toxic crimson-magenta rim
        nucleusColor: [0.95, 0.12, 0.56],   // Hyperchromatic multi-lobed chromatin glow
        pleomorphism: 0.45,
        migrationSpeed: 0.0025,
        lipolyticStress: 0.15,
        description: 'Localized spiky malignant tumor cell with an enlarged multi-lobed nucleus and early invasive invadopodia.',
    },
    [CELL_KIND.CANCER_2]: {
        id: CELL_KIND.CANCER_2,
        key: 'cancer_2',
        name: 'Malignant Cancer Cell — Stage II',
        shortName: 'Stage II Cancer',
        isCancer: true,
        stage: 2,
        baseRadius: CELL_RADIUS * 1.12,
        divideRatePerCycle: 0.38,
        deathRatePerCycle: 0.06,
        coreColor: [0.50, 0.03, 0.18],
        membraneColor: [1.0, 0.12, 0.38],
        nucleusColor: [1.0, 0.15, 0.65],
        pleomorphism: 0.68,
        migrationSpeed: 0.007,
        lipolyticStress: 0.30,
        description: 'Invasive carcinoma cell extending sharp filopodia between adipocytes, triggering local lipid depletion and faster mitosis.',
    },
    [CELL_KIND.CANCER_3]: {
        id: CELL_KIND.CANCER_3,
        key: 'cancer_3',
        name: 'Malignant Cancer Cell — Stage III',
        shortName: 'Stage III Cancer',
        isCancer: true,
        stage: 3,
        baseRadius: CELL_RADIUS * 1.22,
        divideRatePerCycle: 0.58,
        deathRatePerCycle: 0.08,
        coreColor: [0.42, 0.02, 0.19],
        membraneColor: [1.0, 0.10, 0.45],
        nucleusColor: [1.0, 0.18, 0.78],
        pleomorphism: 0.88,
        migrationSpeed: 0.016,
        lipolyticStress: 0.55,
        description: 'Aggressive pleomorphic tumor cell with elongated angiogenic spikes invading neighboring fat lobules and shrinking adipocytes.',
    },
    [CELL_KIND.CANCER_4]: {
        id: CELL_KIND.CANCER_4,
        key: 'cancer_4',
        name: 'Malignant Cancer Cell — Stage IV',
        shortName: 'Stage IV Cancer',
        isCancer: true,
        stage: 4,
        baseRadius: CELL_RADIUS * 1.32,
        divideRatePerCycle: 0.78,
        deathRatePerCycle: 0.10,
        coreColor: [0.32, 0.01, 0.22],
        membraneColor: [1.0, 0.08, 0.62],
        nucleusColor: [1.0, 0.24, 0.90],
        pleomorphism: 1.0,
        migrationSpeed: 0.036,
        lipolyticStress: 0.82,
        description: 'Metastatic Stage IV malignant cell with aggressive spiky invadopodia, abnormal hyper-mitosis, and systemic spread across fat depots.',
    },
});

export function getCancerKindForStage(stage) {
    const s = Math.max(1, Math.min(4, Math.round(Number(stage) || 1)));
    return s;
}
