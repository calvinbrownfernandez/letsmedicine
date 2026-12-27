/**
 * EssayBridge.js
 *
 * Preset orchestrator and postMessage bridge so the Let's Medicine essay page
 * can drive biologically accurate simulation states (direct tumor-adipocyte contact,
 * CAA lipolysis, micro-capillary/ECM tissue view, and full-body Stage IV metastasis).
 */

import * as THREE from 'three';
import { CELL_RADIUS } from './cells/CellTypes.js';
import { FOCAL_CENTER, BODY_OVERVIEW_TARGET } from './anatomy/HumanBodyModel.js';

export const ESSAY_PRESETS = Object.freeze({
    microenvironment: {
        id: 'microenvironment',
        label: 'Direct Tumor–Adipocyte Contact',
        toast: 'Tumor cells in direct contact with surrounding white adipocytes',
    },
    healthy: {
        id: 'healthy',
        label: 'Healthy White Adipose Baseline',
        toast: 'Healthy baseline: plump golden triglyceride adipocytes',
    },
    caa_hijack: {
        id: 'caa_hijack',
        label: '1. CAA Reprogramming & Lipolysis',
        toast: 'Stage III cancer cells triggering adipocyte lipolysis & shrinkage (CAAs)',
    },
    tissue_context: {
        id: 'tissue_context',
        label: '4. Micro-Capillary, ECM & Tissue View',
        toast: 'Tissue zoom: micro-capillary vessel, ECM collagen & invading tumor cluster',
    },
    metastasis_body: {
        id: 'metastasis_body',
        label: '4. Systemic Metastasis Across Body Fat Depots',
        toast: 'Stage IV systemic spread across all 12 anatomical fat depots',
    },
});

const CONTACT_CANCER_CLUSTER = [
    { stage: 2, offset: [ 0.115,  0.048,  0.048], radiusScale: 0.78 },
    { stage: 2, offset: [-0.122,  0.012,  0.068], radiusScale: 0.76 },
    { stage: 1, offset: [ 0.012, -0.095,  0.078], radiusScale: 0.72 },
];

const CAA_HIJACK_CLUSTER = [
    { stage: 3, offset: [ 0.115,  0.048,  0.048], radiusScale: 0.84 },
    { stage: 3, offset: [-0.122,  0.012,  0.068], radiusScale: 0.82 },
    { stage: 3, offset: [ 0.012, -0.095,  0.078], radiusScale: 0.78 },
    { stage: 3, offset: [-0.138,  0.145,  0.012], radiusScale: 0.82 },
    { stage: 2, offset: [ 0.168, -0.025, -0.018], radiusScale: 0.76 },
    { stage: 3, offset: [-0.018,  0.132,  0.028], radiusScale: 0.84 },
    { stage: 4, offset: [ 0.062, -0.155, -0.012], radiusScale: 0.85 },
];

export function applyEssayPreset(presetId, { simulation, sceneMgr, ui }) {
    const preset = ESSAY_PRESETS[presetId] ? presetId : 'microenvironment';
    simulation.resetSimulation();
    ui.hideCellInspector();

    if (preset === 'healthy') {
        simulation.paused = false;
        ui.syncPauseButton();
        sceneMgr.flyToMicroView(FOCAL_CENTER);
    } else if (preset === 'microenvironment') {
        simulation.paused = false;
        ui.syncPauseButton();
        simulation.spawnCancerCellsAtOffsets(CONTACT_CANCER_CLUSTER);
        sceneMgr.flyTo(
            FOCAL_CENTER.clone(),
            FOCAL_CENTER.clone().add(new THREE.Vector3(0.022, 0.014, 0.165)),
            0.85
        );
    } else if (preset === 'caa_hijack') {
        simulation.paused = false;
        ui.syncPauseButton();
        simulation.spawnCancerCellsAtOffsets(CAA_HIJACK_CLUSTER);
        // Run one immediate lipolysis pass and select the closest stressed adipocyte
        simulation.applyLipolysisStressNow();
        sceneMgr.flyTo(
            FOCAL_CENTER.clone(),
            FOCAL_CENTER.clone().add(new THREE.Vector3(0.030, 0.020, 0.192)),
            0.95
        );
        if (simulation.fatPool.count > 0) {
            simulation.selection = { poolType: 'fat', index: 0 };
            const info = simulation.getCellInfo(simulation.selection);
            if (info) ui.showCellInspector(info);
        }
    } else if (preset === 'tissue_context') {
        simulation.paused = false;
        ui.syncPauseButton();
        simulation.spawnCancerCellsAtOffsets(CAA_HIJACK_CLUSTER);
        simulation.applyLipolysisStressNow();
        sceneMgr.flyTo(
            FOCAL_CENTER.clone(),
            FOCAL_CENTER.clone().add(new THREE.Vector3(0.048, 0.032, 0.305)),
            1.05
        );
    } else if (preset === 'metastasis_body') {
        simulation.paused = false;
        ui.syncPauseButton();
        simulation.spawnCancerCellsAtOffsets(CONTACT_CANCER_CLUSTER);
        simulation.addCancerCells(3, 600, FOCAL_CENTER);
        simulation.addCancerCells(4, 2400, FOCAL_CENTER);
        sceneMgr.flyTo(
            BODY_OVERVIEW_TARGET.clone(),
            new THREE.Vector3(2.2, 0.5, 31.0),
            1.15
        );
    }

    ui.showToast(ESSAY_PRESETS[preset].toast);
    notifyParent({ type: 'fatSimPresetApplied', preset });
    return preset;
}

export function notifyParent(payload) {
    if (window.parent && window.parent !== window) {
        window.parent.postMessage(payload, '*');
    }
}

export function bindEssayBridge({ simulation, sceneMgr, ui }) {
    window.addEventListener('message', (event) => {
        const data = event.data;
        if (!data || typeof data !== 'object') return;

        switch (data.type) {
            case 'setPreset':
                applyEssayPreset(data.preset, { simulation, sceneMgr, ui });
                break;
            case 'injectCancer': {
                const stage = Math.max(1, Math.min(4, Number(data.stage) || 2));
                const count = Math.max(1, Math.min(5000, Number(data.count) || 1));
                const added = simulation.addCancerCells(stage, count, sceneMgr.controls.target);
                simulation.applyLipolysisStressNow();
                if (added > 0) {
                    ui.showToast(`Injected ${added.toLocaleString('en-US')} Stage ${stage} cancer ${added === 1 ? 'cell' : 'cells'}`);
                }
                break;
            }
            case 'stepCycle': {
                const res = simulation.triggerBiologicalCycle();
                ui.showToast(`Cycle #${simulation.cycleNumber}: +${res.divisions} divided, -${res.deaths} died`);
                break;
            }
            case 'zoomMicro':
                sceneMgr.flyToMicroView(FOCAL_CENTER);
                break;
            case 'zoomBody':
                sceneMgr.flyToBodyView();
                break;
            case 'zoomBy':
                sceneMgr.zoomBy(Number(data.factor) || 1);
                break;
            case 'setLabels': {
                const enabled = Boolean(data.enabled);
                ui.setLabelsEnabled(enabled);
                break;
            }
            case 'reset':
                applyEssayPreset('microenvironment', { simulation, sceneMgr, ui });
                break;
            case 'ping':
                notifyParent({ type: 'fatSimReady', radiusMicrons: Math.round((CELL_RADIUS / 0.011) * 95) });
                break;
            default:
                break;
        }
    });

    // Notify parent once simulation is ready to receive commands
    notifyParent({ type: 'fatSimReady', radiusMicrons: Math.round((CELL_RADIUS / 0.011) * 95) });
}
