/**
 * ControlPanel.js
 *
 * UI bindings for Stage 1–4 cancer injection (1 or 11,000+ cells), multi-depot fat exploration,
 * 10-second lifecycle HUD, organelle callouts, and live cell inspection.
 */

import * as THREE from 'three';
import { CELL_RADIUS } from '../cells/CellTypes.js';
import { FOCAL_CENTER, evaluateFatField } from '../anatomy/HumanBodyModel.js';

const RING_CIRCUMFERENCE = 2 * Math.PI * 17;

const STAGE_DESCRIPTIONS = {
    1: '<strong>Stage 1 (Localized):</strong> Spiky malignant nodule with enlarged multi-lobed nucleus (~22% div / ~5% die every 10s).',
    2: '<strong>Stage 2 (Early Invasive):</strong> Aggressive invadopodia (~38% div / ~6% die per 10s) inducing local adipocyte lipid shrinkage.',
    3: '<strong>Stage 3 (Regional Spread):</strong> Elongated angiogenic spikes (~58% div / ~8% die per 10s) infiltrating belly, flanks & chest.',
    4: '<strong>Stage 4 (Metastatic):</strong> Rapid proliferation (~78% div / ~10% die per 10s) with active systemic spread across all fat depots.',
};

export class ControlPanel {
    constructor(simulation, sceneManager, options = {}) {
        this.sim = simulation;
        this.sceneMgr = sceneManager;
        this.embedMode = Boolean(options.embedMode);

        this.selectedStage = 1;
        this.labelsEnabled = true;
        this._toastTimer = null;

        this.el = {
            activeDepotSubtitle: document.getElementById('activeDepotSubtitle'),
            virtualFatStat: document.getElementById('virtualFatStat'),
            streamedFatStat: document.getElementById('streamedFatStat'),
            cancerCountStat: document.getElementById('cancerCountStat'),
            cancerSubStat: document.getElementById('cancerSubStat'),
            cancerStagesRow: document.getElementById('cancerStagesRow'),
            stage1Stat: document.getElementById('stage1Stat'),
            stage2Stat: document.getElementById('stage2Stat'),
            stage3Stat: document.getElementById('stage3Stat'),
            stage4Stat: document.getElementById('stage4Stat'),

            cycleProgressCircle: document.getElementById('cycleProgressCircle'),
            cycleCountdownText: document.getElementById('cycleCountdownText'),
            cycleDeltaText: document.getElementById('cycleDeltaText'),
            togglePauseBtn: document.getElementById('togglePauseBtn'),
            triggerCycleBtn: document.getElementById('triggerCycleBtn'),

            stageSelector: document.getElementById('stageSelector'),
            stageDesc: document.getElementById('stageDesc'),
            cancerCountInput: document.getElementById('cancerCountInput'),
            addCancerBtn: document.getElementById('addCancerBtn'),
            focusCancerBtn: document.getElementById('focusCancerBtn'),

            depotQuickGrid: document.getElementById('depotQuickGrid'),
            zoomMicroBtn: document.getElementById('zoomMicroBtn'),
            zoomBodyBtn: document.getElementById('zoomBodyBtn'),
            toggleLabelsBtn: document.getElementById('toggleLabelsBtn'),
            resetSimBtn: document.getElementById('resetSimBtn'),

            scaleText: document.getElementById('scaleText'),
            inspectorCard: document.getElementById('inspectorCard'),
            inspectorTitle: document.getElementById('inspectorTitle'),
            inspectorMeta: document.getElementById('inspectorMeta'),
            inspectorDesc: document.getElementById('inspectorDesc'),
            inspectorCloseBtn: document.getElementById('inspectorCloseBtn'),

            labelOverlay: document.getElementById('labelOverlay'),
            toast: document.getElementById('toast'),

            embedZoomInBtn: document.getElementById('embedZoomInBtn'),
            embedZoomOutBtn: document.getElementById('embedZoomOutBtn'),
            embedViewToggleBtn: document.getElementById('embedViewToggleBtn'),
            embedLabelsBtn: document.getElementById('embedLabelsBtn'),
        };

        this._initOrganellePins();
        this._bindUI();
        this._refreshButtonLabels();
    }

    _parseCount(inputEl) {
        const raw = parseInt(inputEl.value, 10);
        if (Number.isNaN(raw) || raw < 1) return 1;
        return Math.min(45000, raw);
    }

    _formatNum(n) {
        return Number(n).toLocaleString('en-US');
    }

    _refreshButtonLabels() {
        const canN = this._parseCount(this.el.cancerCountInput);
        this.el.addCancerBtn.textContent = `+ Add ${this._formatNum(canN)} Stage ${this.selectedStage} Cancer ${canN === 1 ? 'Cell' : 'Cells'}`;
    }

    _bindUI() {
        this.el.cancerCountInput.addEventListener('input', () => this._refreshButtonLabels());

        this.el.stageSelector.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-stage]');
            if (!btn) return;
            this.selectedStage = Number(btn.dataset.stage) || 1;
            this.el.stageSelector.querySelectorAll('.stage-pill').forEach((p) => {
                p.classList.toggle('active', Number(p.dataset.stage) === this.selectedStage);
            });
            this.el.stageDesc.innerHTML = STAGE_DESCRIPTIONS[this.selectedStage];
            this._refreshButtonLabels();
        });

        this.el.addCancerBtn.addEventListener('click', () => {
            const req = this._parseCount(this.el.cancerCountInput);
            const added = this.sim.addCancerCells(
                this.selectedStage,
                req,
                this.sceneMgr.controls.target
            );
            if (added > 0) {
                this.showToast(`Introduced ${this._formatNum(added)} Stage ${this.selectedStage} malignant ${added === 1 ? 'cell' : 'cells'}`);
            } else {
                this.showToast('Cancer cell capacity reached (45,000 max)');
            }
        });

        this.el.focusCancerBtn.addEventListener('click', () => {
            if (this.sim.cancerPool.count === 0) return;
            // Fly directly to the first injected cancer cell in microscopic scale
            const cx = this.sim.cancerPool.posX[0];
            const cy = this.sim.cancerPool.posY[0];
            const cz = this.sim.cancerPool.posZ[0];
            this.sceneMgr.flyToMicroView(new THREE.Vector3(cx, cy, cz));
            this.showToast('Zooming to malignant tumor cluster');
        });

        this.el.depotQuickGrid.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-depot]');
            if (!btn) return;
            const depotId = btn.dataset.depot;
            this.el.depotQuickGrid.querySelectorAll('.depot-chip').forEach((c) => {
                c.classList.toggle('active', c.dataset.depot === depotId);
            });
            this.sceneMgr.flyToDepot(depotId);
            this.showToast(`Streaming adipocytes in ${btn.textContent} depot`);
        });

        this.el.togglePauseBtn.addEventListener('click', () => {
            this.sim.paused = !this.sim.paused;
            this.syncPauseButton();
            this.showToast(this.sim.paused ? '10s cellular lifecycle paused' : '10s cellular lifecycle resumed');
        });

        this.el.triggerCycleBtn.addEventListener('click', () => {
            const res = this.sim.triggerBiologicalCycle();
            this.showToast(`Cycle #${this.sim.cycleNumber}: +${this._formatNum(res.divisions)} divided, -${this._formatNum(res.deaths)} died`);
        });

        this.el.zoomMicroBtn.addEventListener('click', () => {
            this.sceneMgr.flyToMicroView(FOCAL_CENTER);
        });

        this.el.zoomBodyBtn.addEventListener('click', () => {
            this.sceneMgr.flyToBodyView();
        });

        this.el.toggleLabelsBtn.addEventListener('click', () => {
            this.setLabelsEnabled(!this.labelsEnabled);
        });

        if (this.el.embedZoomInBtn) {
            this.el.embedZoomInBtn.addEventListener('click', () => this.sceneMgr.zoomBy(0.72));
        }
        if (this.el.embedZoomOutBtn) {
            this.el.embedZoomOutBtn.addEventListener('click', () => this.sceneMgr.zoomBy(1.45));
        }
        if (this.el.embedViewToggleBtn) {
            this.el.embedViewToggleBtn.addEventListener('click', () => {
                if (this.sceneMgr.getCameraDistanceToTarget() > 6.0) {
                    this.sceneMgr.flyToMicroView(FOCAL_CENTER);
                } else {
                    this.sceneMgr.flyToBodyView();
                }
            });
        }
        if (this.el.embedLabelsBtn) {
            this.el.embedLabelsBtn.addEventListener('click', () => {
                this.setLabelsEnabled(!this.labelsEnabled);
            });
        }

        this.el.resetSimBtn.addEventListener('click', () => {
            this.sim.resetSimulation();
            this.hideCellInspector();
            this.sceneMgr.flyToMicroView(FOCAL_CENTER);
            this.showToast('Reset simulation to healthy baseline fat tissue');
        });

        this.el.inspectorCloseBtn.addEventListener('click', () => {
            this.sim.selection = null;
            this.hideCellInspector();
        });
    }

    _initOrganellePins() {
        const s = CELL_RADIUS / 0.082;
        this._pinDefs = [
            { label: 'Triglyceride Lipid Droplet (~90% vol)', localOffset: new THREE.Vector3(-0.02 * s, 0.02 * s, 0.05 * s) },
            { label: 'Eccentric Flattened Nucleus', localOffset: new THREE.Vector3(0.08 * s, 0.02 * s, 0.01 * s) },
            { label: 'Phospholipid Plasma Membrane', localOffset: new THREE.Vector3(0.00 * s, -0.09 * s, 0.04 * s) },
            { label: 'Mitochondria (Cytoplasmic Rim)', localOffset: new THREE.Vector3(0.06 * s, 0.06 * s, 0.03 * s) },
        ];

        this._pins = this._pinDefs.map((def) => {
            const dot = document.createElement('div');
            dot.className = 'pin-dot';
            const tag = document.createElement('div');
            tag.className = 'pin-label';
            tag.textContent = def.label;
            this.el.labelOverlay.appendChild(dot);
            this.el.labelOverlay.appendChild(tag);
            return { ...def, dot, tag };
        });

        this._projVec = new THREE.Vector3();
        this._quatScratch = new THREE.Quaternion();
        this._offScratch = new THREE.Vector3();
    }

    syncPauseButton() {
        this.el.togglePauseBtn.textContent = this.sim.paused ? 'Resume' : 'Pause';
    }

    setLabelsEnabled(enabled) {
        this.labelsEnabled = Boolean(enabled);
        this.el.toggleLabelsBtn.classList.toggle('active', this.labelsEnabled);
        if (this.el.embedLabelsBtn) {
            this.el.embedLabelsBtn.classList.toggle('active', this.labelsEnabled);
        }
        this.el.labelOverlay.style.display = this.labelsEnabled ? 'block' : 'none';
    }

    showCellInspector(info) {
        if (!info) {
            this.hideCellInspector();
            return;
        }
        this.el.inspectorCard.classList.add('visible');
        this.el.inspectorTitle.textContent = info.name;
        this.el.inspectorTitle.style.color = info.isCancer ? '#ff618f' : '#ffd56e';

        const stressText = !info.isCancer && info.stressPct > 0
            ? ` · Lipolysis Stress: ${info.stressPct}%`
            : '';
        this.el.inspectorMeta.textContent =
            `${info.stateName} · Ø ${info.diameterMicrons} µm · 10s Cycle: ${info.divideRatePct}% div / ${info.deathRatePct}% death${stressText}`;
        this.el.inspectorDesc.textContent = info.description;
    }

    hideCellInspector() {
        this.el.inspectorCard.classList.remove('visible');
    }

    showToast(message) {
        this.el.toast.textContent = message;
        this.el.toast.classList.add('visible');
        if (this._toastTimer) clearTimeout(this._toastTimer);
        this._toastTimer = setTimeout(() => {
            this.el.toast.classList.remove('visible');
        }, 2800);
    }

    update(camera, controlsTarget, width, height) {
        const stats = this.sim.getPopulationStats();

        this.el.virtualFatStat.textContent = this._formatNum(stats.virtualBodyFatTotal);
        this.el.streamedFatStat.textContent = `${this._formatNum(stats.streamedFatCount)} loaded locally`;

        this.el.cancerCountStat.textContent = this._formatNum(stats.totalCancer);
        this.el.cancerSubStat.textContent = stats.totalCancer > 0
            ? 'Spiky invasive cells active'
            : 'No tumor cells';
        this.el.focusCancerBtn.style.display = stats.totalCancer > 0 ? 'block' : 'none';

        const showStages = stats.totalCancer > 0;
        this.el.cancerStagesRow.classList.toggle('visible', showStages);
        if (showStages) {
            this.el.stage1Stat.textContent = this._formatNum(stats.cancerByStage[0]);
            this.el.stage2Stat.textContent = this._formatNum(stats.cancerByStage[1]);
            this.el.stage3Stat.textContent = this._formatNum(stats.cancerByStage[2]);
            this.el.stage4Stat.textContent = this._formatNum(stats.cancerByStage[3]);
        }

        const offset = RING_CIRCUMFERENCE * stats.cycleProgress;
        this.el.cycleProgressCircle.style.strokeDashoffset = offset.toFixed(2);
        this.el.cycleCountdownText.textContent = `${Math.ceil(stats.cycleRemaining)}s`;

        if (stats.cycleNumber > 0) {
            this.el.cycleDeltaText.textContent =
                `Cycle #${stats.cycleNumber}: +${this._formatNum(stats.lastCycleDivisions)} div · -${this._formatNum(stats.lastCycleDeaths)} died`;
        } else {
            this.el.cycleDeltaText.textContent = this.sim.paused
                ? 'Paused'
                : 'Auto division & apoptosis every 10s';
        }

        if (this.sim.selection) {
            const info = this.sim.getCellInfo(this.sim.selection);
            if (info) this.showCellInspector(info);
            else this.hideCellInspector();
        }

        const camDist = camera.position.distanceTo(controlsTarget);
        const isMicro = camDist < 0.55;
        const isMacro = camDist > 6.0;
        this.el.zoomMicroBtn.classList.toggle('active', isMicro);
        this.el.zoomBodyBtn.classList.toggle('active', isMacro);

        const depotEval = evaluateFatField(controlsTarget.x, controlsTarget.y, controlsTarget.z);
        if (this.el.embedViewToggleBtn) {
            this.el.embedViewToggleBtn.textContent = isMacro ? 'Micro Cells' : 'Full Body';
        }
        const zoomHint = this.embedMode && !this.sceneMgr.wheelZoomUnlocked
            ? ' · Click model to scroll-zoom'
            : '';
        if (isMacro) {
            this.el.activeDepotSubtitle.textContent = 'Full-Body Adipose Tissue (12 Depots)';
            this.el.scaleText.innerHTML = '<strong>Full Body View</strong> · Click any golden fat area to zoom in';
        } else {
            this.el.activeDepotSubtitle.textContent = depotEval.depot.name;
            if (isMicro) {
                this.el.scaleText.innerHTML = `<strong>Microscopic View</strong> · ~95 µm cells · Click cell to inspect${zoomHint}`;
            } else {
                this.el.scaleText.innerHTML = `<strong>Tissue Zoom</strong> · ${depotEval.depot.name}${zoomHint}`;
            }
        }

        this._updateOrganellePins(camera, camDist, width, height);
    }

    _updateOrganellePins(camera, camDist, width, height) {
        if (!this.labelsEnabled) return;
        const fp = this.sim.fatPool;
        const showPins = camDist < 0.34 && fp.count > 0;
        if (!showPins) {
            for (const p of this._pins) {
                p.dot.style.opacity = '0';
                p.tag.style.opacity = '0';
            }
            return;
        }

        // Pick closest visible healthy fat cell near screen center/left
        let targetIdx = fp.count > 1 ? 1 : 0;
        let bestScore = Infinity;
        for (let i = 0; i < Math.min(18, fp.count); i++) {
            const d = Math.hypot(fp.posX[i] - camera.position.x, fp.posY[i] - camera.position.y, fp.posZ[i] - camera.position.z);
            if (d < bestScore && d > 0.04) {
                bestScore = d;
                targetIdx = i;
            }
        }

        const cx = fp.posX[targetIdx];
        const cy = fp.posY[targetIdx];
        const cz = fp.posZ[targetIdx];
        const scale = (fp.radius[targetIdx] / CELL_RADIUS) * fp.visualScale[targetIdx];
        this._quatScratch.set(
            fp.quatX[targetIdx],
            fp.quatY[targetIdx],
            fp.quatZ[targetIdx],
            fp.quatW[targetIdx]
        );

        const opacity = (1.0 - THREE.MathUtils.smoothstep(camDist, 0.24, 0.34)).toFixed(2);
        const rightDockBoundary = this.embedMode ? width - 20 : width - 350;

        // Project all 4 pins first, then enforce >= 28px vertical spacing so labels never overlap
        const projected = [];
        for (const p of this._pins) {
            this._offScratch.copy(p.localOffset).multiplyScalar(scale).applyQuaternion(this._quatScratch);
            this._projVec.set(cx + this._offScratch.x, cy + this._offScratch.y, cz + this._offScratch.z);
            this._projVec.project(camera);

            if (this._projVec.z > 1) {
                p.dot.style.opacity = '0';
                p.tag.style.opacity = '0';
                continue;
            }

            const sx = (this._projVec.x * 0.5 + 0.5) * width;
            const sy = (-this._projVec.y * 0.5 + 0.5) * height;
            projected.push({ p, sx, sy, tagY: sy });
        }

        projected.sort((a, b) => a.sy - b.sy);
        for (let i = 1; i < projected.length; i++) {
            if (projected[i].tagY - projected[i - 1].tagY < 28) {
                projected[i].tagY = projected[i - 1].tagY + 28;
            }
        }

        for (const item of projected) {
            const { p, sx, sy, tagY } = item;
            const shouldFlipLeft = (sx + 215 > rightDockBoundary) || (sx > width * 0.48);
            p.tag.classList.toggle('flip-left', shouldFlipLeft);

            p.dot.style.left = `${sx}px`;
            p.dot.style.top = `${sy}px`;
            p.dot.style.opacity = opacity;

            p.tag.style.left = `${sx}px`;
            p.tag.style.top = `${tagY}px`;
            p.tag.style.opacity = opacity;
        }
    }
}
