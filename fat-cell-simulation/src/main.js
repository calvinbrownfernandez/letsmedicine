/**
 * main.js
 *
 * Application entrypoint orchestrating the clothed medical 55yo Black male model,
 * streaming local fat tissue engine, persistent spiky cancer cells, multi-depot
 * cursor-guided zoom, and interactive inspector UI.
 */

import * as THREE from 'three';
import { HumanBodyModel, clampToNearestFatDepot } from './anatomy/HumanBodyModel.js';
import { SceneManager } from './scene/SceneManager.js';
import { CellSimulation } from './cells/CellSimulation.js';
import { ControlPanel } from './ui/ControlPanel.js';
import { applyEssayPreset, bindEssayBridge } from './EssayBridge.js';

function init() {
    const params = new URLSearchParams(window.location.search);
    const embedMode = params.get('embed') === '1';
    const initialPreset = params.get('preset');

    if (embedMode) {
        document.body.classList.add('embed-mode');
    }

    const viewport = document.getElementById('viewport');
    const humanBody = new HumanBodyModel();
    const sceneMgr = new SceneManager(viewport, humanBody, { embedMode });
    sceneMgr.scene.add(humanBody.group);

    const simulation = new CellSimulation(sceneMgr.scene);
    const ui = new ControlPanel(simulation, sceneMgr, { embedMode });

    if (initialPreset) {
        applyEssayPreset(initialPreset, { simulation, sceneMgr, ui });
    }
    bindEssayBridge({ simulation, sceneMgr, ui });

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const canvas = sceneMgr.renderer.domElement;
    canvas.addEventListener('pointerdown', (e) => {
        pointerDownPos = { x: e.clientX, y: e.clientY };
    });

    canvas.addEventListener('pointerup', (e) => {
        const moveDist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
        if (moveDist > 6) return;

        const rect = canvas.getBoundingClientRect();
        pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, sceneMgr.camera);

        // 1. Check cellular inspection first when in microscopic / tissue range
        if (sceneMgr.getCameraDistanceToTarget() < 2.2) {
            const cellSel = simulation.pickCellAtRay(raycaster.ray);
            if (cellSel) {
                simulation.selection = cellSel;
                const info = simulation.getCellInfo(cellSel);
                ui.showCellInspector(info);
                return;
            }
        }

        // 2. When zoomed out on body, allow clicking ANY part of the organic adipose mantle to zoom right in
        if (sceneMgr.getCameraDistanceToTarget() > 1.8) {
            const fatHits = raycaster.intersectObjects(humanBody.fatHighlightMeshes, false);
            if (fatHits.length > 0) {
                const hit = fatHits[0];
                const interiorPt = hit.point.clone().addScaledVector(raycaster.ray.direction, 0.14);
                clampToNearestFatDepot(interiorPt);
                sceneMgr.flyToMicroView(interiorPt);
                ui.showToast('Zooming into anatomical Adipose Tissue');
                return;
            }

            const nonFatHits = raycaster.intersectObjects(humanBody.nonFatMeshes, false);
            if (nonFatHits.length > 0) {
                ui.showToast('Non-fat tissue — zoom into any highlighted golden fat deposit');
            }
        }
    });

    window.__FAT_SIM__ = { simulation, sceneMgr, humanBody, ui };

    const clock = new THREE.Clock();
    function animate() {
        requestAnimationFrame(animate);
        const dt = clock.getDelta();
        const elapsed = clock.getElapsedTime();

        simulation.update(dt, sceneMgr.camera.position, sceneMgr.controls.target, elapsed);
        sceneMgr.update(dt, elapsed);
        ui.update(
            sceneMgr.camera,
            sceneMgr.controls.target,
            viewport.clientWidth || window.innerWidth,
            viewport.clientHeight || window.innerHeight
        );
    }

    animate();
}

init();
