/**
 * CellSimulation.js
 *
 * Dual-tier cellular engine:
 * 1. Streaming Local Adipose Tissue: Simulates a virtual body reserve of ~266,000 fat cells
 *    across all 12 fat depots while dynamically streaming ONLY <= 1,350 adipocytes near the
 *    user's current zoom target (never overloading memory or GPU), keeping the curated 10-cell
 *    lobule at the stomach startup focus.
 * 2. Persistent Spiky Malignant Cancer Layer: Simulates up to 45,000 Stage I–IV cancer cells
 *    with dedicated jagged invadopodia geometry, multi-lobed nuclei, Stage III/IV migration,
 *    and lipolytic destruction of neighboring fat cells.
 * 3. Smooth 10-Second Lifecycle Engine: Eased 2.4s cytokinesis mitosis & 2.4s apoptotic
 *    blebbing/dissolution with apoptotic vesicle bursts.
 */

import * as THREE from 'three';
import {
    CELL_RADIUS,
    CELL_KIND,
    CELL_STATE,
    CELL_TYPE_DEFS,
    getCancerKindForStage,
} from './CellTypes.js';
import {
    createLipidDropletGeometry,
    createMembraneGeometry,
    createNucleusGeometry,
    createCancerBodyGeometry,
    createCancerNucleusGeometry,
    createCellCoreMaterial,
    createMembraneMaterial,
    createNucleusMaterial,
    createCancerBodyMaterial,
    createCancerNucleusMaterial,
    HeroOrganellePool,
    createTissueMicroEnvironment,
} from './AdipocyteGeometry.js';
import {
    FOCAL_CENTER,
    BASE_VIRTUAL_BODY_FAT_CELLS,
    evaluateFatField,
    clampToNearestFatDepot,
    sampleAdiposePosition,
} from '../anatomy/HumanBodyModel.js';

export const MAX_ACTIVE_FAT = 1350;
export const MAX_CANCER_CELLS = 45000;
const CYCLE_INTERVAL_SEC = 10.0;
const GRID_STEP = 0.0285; // ~2.6x CELL_RADIUS for realistic cushioned packing without overlap

function hash3(ix, iy, iz, salt = 0) {
    let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647) + Math.imul(salt, 1597334677);
    n = (n ^ (n >>> 13)) >>> 0;
    n = Math.imul(n, 1274126177) >>> 0;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutBack(t) {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

class CellPool {
    constructor(capacity) {
        this.capacity = capacity;
        this.count = 0;

        this.posX = new Float32Array(capacity);
        this.posY = new Float32Array(capacity);
        this.posZ = new Float32Array(capacity);
        this.velX = new Float32Array(capacity);
        this.velY = new Float32Array(capacity);
        this.velZ = new Float32Array(capacity);

        this.quatX = new Float32Array(capacity);
        this.quatY = new Float32Array(capacity);
        this.quatZ = new Float32Array(capacity);
        this.quatW = new Float32Array(capacity);

        this.radius = new Float32Array(capacity);
        this.visualScale = new Float32Array(capacity);
        this.kind = new Uint8Array(capacity);
        this.state = new Uint8Array(capacity);
        this.animProgress = new Float32Array(capacity);
        this.animDuration = new Float32Array(capacity);
        this.animDelay = new Float32Array(capacity);
        this.seed = new Float32Array(capacity);
        this.stress = new Float32Array(capacity);
        this.pinned = new Uint8Array(capacity); // 1 for startup hero lobule or mitosis offspring

        this.divOriginX = new Float32Array(capacity);
        this.divOriginY = new Float32Array(capacity);
        this.divOriginZ = new Float32Array(capacity);
        this.divDirX = new Float32Array(capacity);
        this.divDirY = new Float32Array(capacity);
        this.divDirZ = new Float32Array(capacity);
        this.divSign = new Float32Array(capacity);

        this.attrAnim = new Float32Array(capacity * 4);
        this.attrTraits = new Float32Array(capacity * 4);
        this.attrColor = new Float32Array(capacity * 3);

        // Optional grid key for streamed fat cells
        this.gridKeys = new Array(capacity);
    }
}

export class CellSimulation {
    constructor(scene) {
        this.scene = scene;
        this.group = new THREE.Group();
        this.group.name = 'AdiposeAndCancerSimulation';
        scene.add(this.group);

        this.fatPool = new CellPool(MAX_ACTIVE_FAT);
        this.cancerPool = new CellPool(MAX_CANCER_CELLS);

        // Track streamed grid keys currently resident in fatPool
        this.loadedGridMap = new Map(); // key -> poolIndex
        this.deadGridKeys = new Set();  // slots cleared by apoptosis
        this.virtualBodyFatTotal = BASE_VIRTUAL_BODY_FAT_CELLS;

        // Lifecycle state
        this.cycleTimer = 0.0;
        this.cycleNumber = 0;
        this.paused = false;
        this.lastCycleDivisions = 0;
        this.lastCycleDeaths = 0;
        this._spawnCounter = 1;
        this._lastStreamTarget = new THREE.Vector3(999, 999, 999);
        this._streamTimer = 0;

        // Selection state: { poolType: 'fat' | 'cancer', index: number } | null
        this.selection = null;

        this._mat4 = new THREE.Matrix4();
        this._posVec = new THREE.Vector3();
        this._quatObj = new THREE.Quaternion();
        this._scaleVec = new THREE.Vector3();
        this._euler = new THREE.Euler();
        this._axisVec = new THREE.Vector3();
        this._xUnit = new THREE.Vector3(1, 0, 0);

        this._buildFatMeshes();
        this._buildCancerMeshes();
        this._buildApoptoticParticles();
        this._buildSelectionHalo();

        this.heroOrganelles = new HeroOrganellePool(18);
        this.group.add(this.heroOrganelles.group);

        this.microEnv = createTissueMicroEnvironment(FOCAL_CENTER);
        this.group.add(this.microEnv);

        this.resetSimulation();
    }

    _attachInstancedAttrs(geo, pool) {
        const animAttr = new THREE.InstancedBufferAttribute(pool.attrAnim, 4);
        animAttr.setUsage(THREE.DynamicDrawUsage);
        const traitsAttr = new THREE.InstancedBufferAttribute(pool.attrTraits, 4);
        traitsAttr.setUsage(THREE.DynamicDrawUsage);
        const colorAttr = new THREE.InstancedBufferAttribute(pool.attrColor, 3);
        colorAttr.setUsage(THREE.DynamicDrawUsage);

        geo.setAttribute('aCellAnim', animAttr);
        geo.setAttribute('aCellTraits', traitsAttr);
        geo.setAttribute('aCellColor', colorAttr);
        return { animAttr, traitsAttr, colorAttr };
    }

    _buildFatMeshes() {
        const coreGeo = createLipidDropletGeometry();
        const memGeo = createMembraneGeometry();
        const nucGeo = createNucleusGeometry();

        this.fatAnimAttr = new THREE.InstancedBufferAttribute(this.fatPool.attrAnim, 4);
        this.fatAnimAttr.setUsage(THREE.DynamicDrawUsage);
        this.fatTraitsAttr = new THREE.InstancedBufferAttribute(this.fatPool.attrTraits, 4);
        this.fatTraitsAttr.setUsage(THREE.DynamicDrawUsage);
        this.fatColorAttr = new THREE.InstancedBufferAttribute(this.fatPool.attrColor, 3);
        this.fatColorAttr.setUsage(THREE.DynamicDrawUsage);

        for (const geo of [coreGeo, memGeo, nucGeo]) {
            geo.setAttribute('aCellAnim', this.fatAnimAttr);
            geo.setAttribute('aCellTraits', this.fatTraitsAttr);
            geo.setAttribute('aCellColor', this.fatColorAttr);
        }

        this.fatCoreMat = createCellCoreMaterial();
        this.fatMemMat = createMembraneMaterial();
        this.fatNucMat = createNucleusMaterial();

        this.fatCoreMesh = new THREE.InstancedMesh(coreGeo, this.fatCoreMat, MAX_ACTIVE_FAT);
        this.fatMemMesh = new THREE.InstancedMesh(memGeo, this.fatMemMat, MAX_ACTIVE_FAT);
        this.fatNucMesh = new THREE.InstancedMesh(nucGeo, this.fatNucMat, MAX_ACTIVE_FAT);

        this.fatCoreMesh.renderOrder = 2;
        this.fatNucMesh.renderOrder = 3;
        this.fatMemMesh.renderOrder = 4;

        for (const m of [this.fatCoreMesh, this.fatNucMesh, this.fatMemMesh]) {
            m.frustumCulled = false;
            m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            this.group.add(m);
        }
    }

    _buildCancerMeshes() {
        const bodyGeo = createCancerBodyGeometry();
        const nucGeo = createCancerNucleusGeometry();

        this.cancerAnimAttr = new THREE.InstancedBufferAttribute(this.cancerPool.attrAnim, 4);
        this.cancerAnimAttr.setUsage(THREE.DynamicDrawUsage);
        this.cancerTraitsAttr = new THREE.InstancedBufferAttribute(this.cancerPool.attrTraits, 4);
        this.cancerTraitsAttr.setUsage(THREE.DynamicDrawUsage);
        this.cancerColorAttr = new THREE.InstancedBufferAttribute(this.cancerPool.attrColor, 3);
        this.cancerColorAttr.setUsage(THREE.DynamicDrawUsage);

        for (const geo of [bodyGeo, nucGeo]) {
            geo.setAttribute('aCellAnim', this.cancerAnimAttr);
            geo.setAttribute('aCellTraits', this.cancerTraitsAttr);
            geo.setAttribute('aCellColor', this.cancerColorAttr);
        }

        this.cancerBodyMat = createCancerBodyMaterial();
        this.cancerNucMat = createCancerNucleusMaterial();

        this.cancerBodyMesh = new THREE.InstancedMesh(bodyGeo, this.cancerBodyMat, MAX_CANCER_CELLS);
        this.cancerNucMesh = new THREE.InstancedMesh(nucGeo, this.cancerNucMat, MAX_CANCER_CELLS);

        this.cancerNucMesh.renderOrder = 3;
        this.cancerBodyMesh.renderOrder = 4;

        for (const m of [this.cancerNucMesh, this.cancerBodyMesh]) {
            m.frustumCulled = false;
            m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            this.group.add(m);
        }
    }

    _buildApoptoticParticles() {
        this.maxParticles = 600;
        this.pActive = new Uint8Array(this.maxParticles);
        this.pLife = new Float32Array(this.maxParticles);
        this.pMaxLife = new Float32Array(this.maxParticles);
        this.pPos = new Float32Array(this.maxParticles * 3);
        this.pVel = new Float32Array(this.maxParticles * 3);
        this.pCol = new Float32Array(this.maxParticles * 3);
        this.pCursor = 0;

        const geo = new THREE.BufferGeometry();
        this.pPosAttr = new THREE.BufferAttribute(this.pPos, 3);
        this.pColAttr = new THREE.BufferAttribute(this.pCol, 3);
        geo.setAttribute('position', this.pPosAttr);
        geo.setAttribute('color', this.pColAttr);

        const mat = new THREE.PointsMaterial({
            size: CELL_RADIUS * 0.28,
            vertexColors: true,
            transparent: true,
            opacity: 0.85,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            sizeAttenuation: true,
        });

        this.particleSystem = new THREE.Points(geo, mat);
        this.particleSystem.frustumCulled = false;
        this.group.add(this.particleSystem);
    }

    _buildSelectionHalo() {
        const geo = new THREE.RingGeometry(CELL_RADIUS * 1.38, CELL_RADIUS * 1.62, 36);
        const mat = new THREE.MeshBasicMaterial({
            color: '#63e6ff',
            transparent: true,
            opacity: 0.9,
            side: THREE.DoubleSide,
            depthWrite: false,
        });
        this.selectionHalo = new THREE.Mesh(geo, mat);
        this.selectionHalo.visible = false;
        this.group.add(this.selectionHalo);
    }

    _emitApoptosisBurst(x, y, z, isCancer) {
        for (let i = 0; i < 6; i++) {
            const p = this.pCursor;
            this.pCursor = (this.pCursor + 1) % this.maxParticles;
            this.pActive[p] = 1;
            this.pLife[p] = 0;
            this.pMaxLife[p] = 1.0 + Math.random() * 0.7;
            this.pPos[p * 3] = x + (Math.random() - 0.5) * CELL_RADIUS * 0.5;
            this.pPos[p * 3 + 1] = y + (Math.random() - 0.5) * CELL_RADIUS * 0.5;
            this.pPos[p * 3 + 2] = z + (Math.random() - 0.5) * CELL_RADIUS * 0.5;

            const theta = Math.random() * Math.PI * 2;
            const phi = Math.acos(2 * Math.random() - 1);
            const speed = CELL_RADIUS * (0.65 + Math.random() * 0.95);
            this.pVel[p * 3] = speed * Math.sin(phi) * Math.cos(theta);
            this.pVel[p * 3 + 1] = speed * Math.cos(phi) + CELL_RADIUS * 0.2;
            this.pVel[p * 3 + 2] = speed * Math.sin(phi) * Math.sin(theta);

            this.pCol[p * 3] = isCancer ? 1.0 : 1.0;
            this.pCol[p * 3 + 1] = isCancer ? 0.16 : 0.82;
            this.pCol[p * 3 + 2] = isCancer ? 0.52 : 0.35;
        }
    }

    /**
     * Resets the simulation: clears cancer cells and restores healthy baseline fat reserve,
     * placing the initial 10-cell stomach lobule cleanly at FOCAL_CENTER.
     */
    resetSimulation() {
        this.fatPool.count = 0;
        this.cancerPool.count = 0;
        this.loadedGridMap.clear();
        this.deadGridKeys.clear();
        this.virtualBodyFatTotal = BASE_VIRTUAL_BODY_FAT_CELLS;

        this.cycleTimer = 0.0;
        this.cycleNumber = 0;
        this.lastCycleDivisions = 0;
        this.lastCycleDeaths = 0;
        this.selection = null;
        this.selectionHalo.visible = false;
        this.pActive.fill(0);
        this.pPos.fill(9999);
        this._lastStreamTarget.set(999, 999, 999);

        this._spawnInitialFocalTenCells();
        this._syncInstanceCounts();
    }

    _spawnInitialFocalTenCells() {
        // Scaled proportionally to CELL_RADIUS = 0.011 so ~10 cells fill the startup microscopic camera
        const s = CELL_RADIUS / 0.082;
        const initialOffsets = [
            [ 0.00,  0.02,  0.03, 0.98,  0.2,  0.3,  0.1],
            [-0.17,  0.08,  0.06, 0.94,  2.1,  0.5, -0.3],
            [ 0.17,  0.09,  0.04, 0.95, -0.6, -0.4,  0.4],
            [-0.08, -0.14,  0.08, 0.96,  1.2, -0.7,  0.2],
            [ 0.11, -0.13,  0.07, 0.93,  2.8,  0.2, -0.5],
            [-0.25, -0.07, -0.05, 0.90,  0.9,  0.9,  0.3],
            [ 0.25, -0.04, -0.06, 0.91, -1.5,  0.4, -0.2],
            [-0.04,  0.19, -0.06, 0.92,  3.1, -0.5,  0.6],
            [ 0.13,  0.20, -0.08, 0.89, -2.2, -0.2,  0.7],
            [ 0.01, -0.02, -0.16, 0.97,  0.4,  1.1, -0.4],
        ];

        for (let i = 0; i < initialOffsets.length; i++) {
            const [ox, oy, oz, rMul, rx, ry, rz] = initialOffsets[i];
            const idx = this._allocInPool(
                this.fatPool,
                FOCAL_CENTER.x + ox * s,
                FOCAL_CENTER.y + oy * s,
                FOCAL_CENTER.z + oz * s,
                CELL_KIND.ADIPOCYTE,
                CELL_STATE.BIRTH,
                0.75,
                i * 0.03,
                rMul,
                true,
                null
            );
            this._euler.set(rx, ry, rz);
            this._quatObj.setFromEuler(this._euler);
            this.fatPool.quatX[idx] = this._quatObj.x;
            this.fatPool.quatY[idx] = this._quatObj.y;
            this.fatPool.quatZ[idx] = this._quatObj.z;
            this.fatPool.quatW[idx] = this._quatObj.w;
        }
    }

    _allocInPool(pool, x, y, z, kind, state, animDuration = 0.75, animDelay = 0.0, radiusScale = 1.0, pinned = false, gridKey = null) {
        if (pool.count >= pool.capacity) return -1;
        const idx = pool.count++;
        const def = CELL_TYPE_DEFS[kind];

        pool.posX[idx] = x;
        pool.posY[idx] = y;
        pool.posZ[idx] = z;
        pool.velX[idx] = 0;
        pool.velY[idx] = 0;
        pool.velZ[idx] = 0;

        this._euler.set(
            Math.random() * Math.PI * 2,
            Math.random() * Math.PI * 2,
            Math.random() * Math.PI * 2
        );
        this._quatObj.setFromEuler(this._euler);
        pool.quatX[idx] = this._quatObj.x;
        pool.quatY[idx] = this._quatObj.y;
        pool.quatZ[idx] = this._quatObj.z;
        pool.quatW[idx] = this._quatObj.w;

        pool.radius[idx] = def.baseRadius * radiusScale;
        pool.visualScale[idx] = state === CELL_STATE.BIRTH ? 0.02 : 1.0;
        pool.kind[idx] = kind;
        pool.state[idx] = state;
        pool.animProgress[idx] = 0.0;
        pool.animDuration[idx] = animDuration;
        pool.animDelay[idx] = animDelay;
        pool.seed[idx] = Math.random();
        pool.stress[idx] = 0.0;
        pool.pinned[idx] = pinned ? 1 : 0;
        pool.divSign[idx] = 1.0;
        pool.gridKeys[idx] = gridKey;

        const tint = 0.92 + Math.random() * 0.16;
        pool.attrColor[idx * 3] = Math.min(1, def.coreColor[0] * tint);
        pool.attrColor[idx * 3 + 1] = Math.min(1, def.coreColor[1] * tint);
        pool.attrColor[idx * 3 + 2] = Math.min(1, def.coreColor[2] * tint);

        return idx;
    }

    _removeFromPool(pool, idx, isFatPool) {
        if (idx < 0 || idx >= pool.count) return;
        const poolType = isFatPool ? 'fat' : 'cancer';
        if (this.selection && this.selection.poolType === poolType && this.selection.index === idx) {
            this.selection = null;
            this.selectionHalo.visible = false;
        }
        if (isFatPool && pool.gridKeys[idx]) {
            this.loadedGridMap.delete(pool.gridKeys[idx]);
        }

        const last = pool.count - 1;
        if (idx !== last) {
            if (this.selection && this.selection.poolType === poolType && this.selection.index === last) {
                this.selection.index = idx;
            }
            if (isFatPool && pool.gridKeys[last]) {
                this.loadedGridMap.set(pool.gridKeys[last], idx);
            }

            pool.posX[idx] = pool.posX[last];
            pool.posY[idx] = pool.posY[last];
            pool.posZ[idx] = pool.posZ[last];
            pool.velX[idx] = pool.velX[last];
            pool.velY[idx] = pool.velY[last];
            pool.velZ[idx] = pool.velZ[last];
            pool.quatX[idx] = pool.quatX[last];
            pool.quatY[idx] = pool.quatY[last];
            pool.quatZ[idx] = pool.quatZ[last];
            pool.quatW[idx] = pool.quatW[last];
            pool.radius[idx] = pool.radius[last];
            pool.visualScale[idx] = pool.visualScale[last];
            pool.kind[idx] = pool.kind[last];
            pool.state[idx] = pool.state[last];
            pool.animProgress[idx] = pool.animProgress[last];
            pool.animDuration[idx] = pool.animDuration[last];
            pool.animDelay[idx] = pool.animDelay[last];
            pool.seed[idx] = pool.seed[last];
            pool.stress[idx] = pool.stress[last];
            pool.pinned[idx] = pool.pinned[last];
            pool.divOriginX[idx] = pool.divOriginX[last];
            pool.divOriginY[idx] = pool.divOriginY[last];
            pool.divOriginZ[idx] = pool.divOriginZ[last];
            pool.divDirX[idx] = pool.divDirX[last];
            pool.divDirY[idx] = pool.divDirY[last];
            pool.divDirZ[idx] = pool.divDirZ[last];
            pool.divSign[idx] = pool.divSign[last];
            pool.gridKeys[idx] = pool.gridKeys[last];

            pool.attrColor[idx * 3] = pool.attrColor[last * 3];
            pool.attrColor[idx * 3 + 1] = pool.attrColor[last * 3 + 1];
            pool.attrColor[idx * 3 + 2] = pool.attrColor[last * 3 + 2];
        }
        pool.gridKeys[last] = null;
        pool.count--;
    }

    /**
     * Dynamically streams ONLY the local adipocytes around `target` (never > MAX_ACTIVE_FAT loaded)
     * whenever the user zooms into any fat deposit across the human body!
     */
    _updateFatStreaming(target, cameraPos, cameraDist) {
        // Above dist = 3.8, macro golden depot shimmer represents the millions of micro-cells smoothly
        if (cameraDist > 3.8) {
            if (this.fatPool.count > 10) {
                // Keep only pinned focal cells unloaded cleanly or unload streamed grid cells
                for (let i = this.fatPool.count - 1; i >= 0; i--) {
                    if (!this.fatPool.pinned[i]) {
                        this._removeFromPool(this.fatPool, i, true);
                    }
                }
            }
            return;
        }

        // Only stream surrounding grid cells when zooming out slightly from the 10-cell close-up
        // or when exploring ANY region away from the initial 10-cell center!
        const distFromFocal = target.distanceTo(FOCAL_CENTER);
        const keepCloseUpTenClear = distFromFocal < 0.05 && cameraDist < 0.23;

        // Streaming radius scales gently with zoom distance while keeping active cells bounded
        const streamRadius = THREE.MathUtils.clamp(cameraDist * 0.48, 0.12, 0.24);
        const unloadRadiusSq = (streamRadius * 1.5) * (streamRadius * 1.5);

        // 1. Unload streamed fat cells far outside current zoom sphere (never unload pinned/dividing)
        for (let i = this.fatPool.count - 1; i >= 0; i--) {
            if (this.fatPool.pinned[i] || this.fatPool.state[i] === CELL_STATE.DIVIDING) continue;
            const dx = this.fatPool.posX[i] - target.x;
            const dy = this.fatPool.posY[i] - target.y;
            const dz = this.fatPool.posZ[i] - target.z;
            if (keepCloseUpTenClear || (dx * dx + dy * dy + dz * dz > unloadRadiusSq)) {
                this._removeFromPool(this.fatPool, i, true);
            }
        }

        if (keepCloseUpTenClear) return;

        // 2. Skip lattice spawn if already near streaming cap
        if (this.fatPool.count >= MAX_ACTIVE_FAT - 40) return;

        // 3. Stream lattice cells inside local adipose volume around `target`
        const step = GRID_STEP;
        const minGX = Math.floor((target.x - streamRadius) / step);
        const maxGX = Math.ceil((target.x + streamRadius) / step);
        const minGY = Math.floor((target.y - streamRadius) / step);
        const maxGY = Math.ceil((target.y + streamRadius) / step);
        const minGZ = Math.floor((target.z - streamRadius) / step);
        const maxGZ = Math.ceil((target.z + streamRadius) / step);

        const streamRSq = streamRadius * streamRadius;
        const minCamDistSq = Math.min(0.095, cameraDist * 0.56) ** 2;
        let spawnedThisStep = 0;
        const maxSpawnPerTick = 95; // Smooth progressive stream-in without frame hitches

        for (let gx = minGX; gx <= maxGX; gx++) {
            for (let gy = minGY; gy <= maxGY; gy++) {
                for (let gz = minGZ; gz <= maxGZ; gz++) {
                    if (this.fatPool.count >= MAX_ACTIVE_FAT || spawnedThisStep >= maxSpawnPerTick) return;

                    const key = `${gx},${gy},${gz}`;
                    if (this.loadedGridMap.has(key) || this.deadGridKeys.has(key)) continue;

                    const jx = (hash3(gx, gy, gz, 1) - 0.5) * step * 0.42;
                    const jy = (hash3(gx, gy, gz, 2) - 0.5) * step * 0.42;
                    const jz = (hash3(gx, gy, gz, 3) - 0.5) * step * 0.42;

                    const wx = gx * step + jx;
                    const wy = gy * step + jy;
                    const wz = gz * step + jz;

                    const dx = wx - target.x;
                    const dy = wy - target.y;
                    const dz = wz - target.z;
                    if (dx * dx + dy * dy + dz * dz > streamRSq) continue;

                    // Keep the curated 10-cell startup center unobstructed!
                    const dfx = wx - FOCAL_CENTER.x;
                    const dfy = wy - FOCAL_CENTER.y;
                    const dfz = wz - FOCAL_CENTER.z;
                    if (dfx * dfx + dfy * dfy + dfz * dfz < 0.048 * 0.048) continue;

                    // Keep a clear optical distance in front of the camera lens
                    const dcx = wx - cameraPos.x;
                    const dcy = wy - cameraPos.y;
                    const dcz = wz - cameraPos.z;
                    if (dcx * dcx + dcy * dcy + dcz * dcz < minCamDistSq) continue;

                    const fatEval = evaluateFatField(wx, wy, wz);
                    if (!fatEval.inside) continue;

                    // Natural density modulation per depot (stomach denser, arms slightly sparser)
                    const keepProb = Math.min(0.95, 0.72 * fatEval.depot.densityMul);
                    if (hash3(gx, gy, gz, 4) > keepProb) continue;

                    const rScale = 0.84 + hash3(gx, gy, gz, 5) * 0.28;
                    const idx = this._allocInPool(
                        this.fatPool,
                        wx, wy, wz,
                        CELL_KIND.ADIPOCYTE,
                        CELL_STATE.BIRTH,
                        0.45,
                        0.0,
                        rScale,
                        false,
                        key
                    );
                    if (idx >= 0) {
                        this.loadedGridMap.set(key, idx);
                        spawnedThisStep++;
                    }
                }
            }
        }
    }

    /**
     * Public API to inject N Stage 1–4 cancer cells (e.g. 1 or 11,000!).
     * Small additions spawn around the currently viewed fat focus; large batches distribute
     * according to clinical Stage 1–4 progression across the body's fat depots.
     */
    addCancerCells(stage, requestedCount, activeTarget = FOCAL_CENTER) {
        const kind = getCancerKindForStage(stage);
        const n = Math.max(1, Math.floor(Number(requestedCount) || 1));
        const available = MAX_CANCER_CELLS - this.cancerPool.count;
        const toAdd = Math.min(n, available);
        if (toAdd <= 0) return 0;

        const isBatch = toAdd > 45;
        const localFocus = clampToNearestFatDepot(activeTarget.clone());

        for (let i = 0; i < toAdd; i++) {
            let pos;
            if (toAdd === 1) {
                const angle = (this._spawnCounter * 2.39996) % (Math.PI * 2);
                const rOff = CELL_RADIUS * 2.4;
                pos = new THREE.Vector3(
                    localFocus.x + Math.cos(angle) * rOff,
                    localFocus.y + Math.sin(angle) * rOff,
                    localFocus.z + CELL_RADIUS * 0.6
                );
                clampToNearestFatDepot(pos);
            } else if (!isBatch) {
                const u = Math.random();
                const v = Math.random();
                const theta = u * Math.PI * 2;
                const phi = Math.acos(2 * v - 1);
                const r = CELL_RADIUS * (1.5 + Math.cbrt(Math.random()) * 4.5);
                pos = new THREE.Vector3(
                    localFocus.x + r * Math.sin(phi) * Math.cos(theta),
                    localFocus.y + r * Math.cos(phi),
                    localFocus.z + r * Math.sin(phi) * Math.sin(theta)
                );
                clampToNearestFatDepot(pos);
            } else if (kind === CELL_KIND.CANCER_1) {
                // Stage I: localized dense tumor mass around active/stomach focal zone
                pos = sampleAdiposePosition(this._spawnCounter, 'stomach', localFocus);
            } else if (kind === CELL_KIND.CANCER_2) {
                // Stage II: expanding across stomach subcutaneous & visceral belly
                const localRatio = i < toAdd * 0.35;
                pos = sampleAdiposePosition(this._spawnCounter, 'stomach', localRatio ? localFocus : null);
            } else if (kind === CELL_KIND.CANCER_3) {
                // Stage III: regional invasion across abdomen, flanks, and chest
                pos = sampleAdiposePosition(this._spawnCounter, 'abdomen_regional', null);
            } else {
                // Stage IV: systemic metastasis across ALL 12 fat depots
                pos = sampleAdiposePosition(this._spawnCounter, 'all', null);
            }

            this._spawnCounter++;
            const rScale = 0.85 + Math.random() * 0.38;
            const distFromFocus = pos.distanceTo(localFocus);
            const delay = isBatch ? Math.min(1.0, distFromFocus * 0.14 + Math.random() * 0.15) : i * 0.02;
            const dur = isBatch ? 0.65 : 0.85;

            this._allocInPool(this.cancerPool, pos.x, pos.y, pos.z, kind, CELL_STATE.BIRTH, dur, delay, rScale, true, null);
        }

        this._syncInstanceCounts();
        return toAdd;
    }

    /**
     * Spawns curated cancer cells at normalized focal offsets (matching _spawnInitialFocalTenCells scale)
     * so tumor cells sit in immediate physical contact with neighboring white adipocytes.
     */
    spawnCancerCellsAtOffsets(items) {
        const s = CELL_RADIUS / 0.082;
        let added = 0;
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const kind = getCancerKindForStage(item.stage || 2);
            const [ox, oy, oz] = item.offset;
            const idx = this._allocInPool(
                this.cancerPool,
                FOCAL_CENTER.x + ox * s,
                FOCAL_CENTER.y + oy * s,
                FOCAL_CENTER.z + oz * s,
                kind,
                CELL_STATE.BIRTH,
                0.55,
                i * 0.04,
                item.radiusScale || 1.0,
                true,
                null
            );
            if (idx >= 0) added++;
        }
        this._applyCancerLipolysisStress();
        this._syncInstanceCounts();
        return added;
    }

    applyLipolysisStressNow() {
        this._applyCancerLipolysisStress();
    }

    _beginMitosisInPool(pool, i, staggerDelay = 0.0) {
        if (pool.count >= pool.capacity) return false;
        if (pool.state[i] !== CELL_STATE.ACTIVE) return false;

        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const dx = Math.sin(phi) * Math.cos(theta);
        const dy = Math.cos(phi);
        const dz = Math.sin(phi) * Math.sin(theta);

        const ox = pool.posX[i];
        const oy = pool.posY[i];
        const oz = pool.posZ[i];

        this._axisVec.set(dx, dy, dz).normalize();
        this._quatObj.setFromUnitVectors(this._xUnit, this._axisVec);
        pool.quatX[i] = this._quatObj.x;
        pool.quatY[i] = this._quatObj.y;
        pool.quatZ[i] = this._quatObj.z;
        pool.quatW[i] = this._quatObj.w;

        pool.state[i] = CELL_STATE.DIVIDING;
        pool.animProgress[i] = 0.0;
        pool.animDuration[i] = 2.4;
        pool.animDelay[i] = staggerDelay;
        pool.divOriginX[i] = ox;
        pool.divOriginY[i] = oy;
        pool.divOriginZ[i] = oz;
        pool.divDirX[i] = dx;
        pool.divDirY[i] = dy;
        pool.divDirZ[i] = dz;
        pool.divSign[i] = -1.0;

        const dIdx = this._allocInPool(pool, ox, oy, oz, pool.kind[i], CELL_STATE.DIVIDING, 2.4, staggerDelay, 1.0, pool.pinned[i] === 1, null);
        if (dIdx < 0) {
            pool.state[i] = CELL_STATE.ACTIVE;
            return false;
        }
        pool.radius[dIdx] = pool.radius[i] * (0.94 + Math.random() * 0.12);
        pool.quatX[dIdx] = pool.quatX[i];
        pool.quatY[dIdx] = pool.quatY[i];
        pool.quatZ[dIdx] = pool.quatZ[i];
        pool.quatW[dIdx] = pool.quatW[i];
        pool.divOriginX[dIdx] = ox;
        pool.divOriginY[dIdx] = oy;
        pool.divOriginZ[dIdx] = oz;
        pool.divDirX[dIdx] = dx;
        pool.divDirY[dIdx] = dy;
        pool.divDirZ[dIdx] = dz;
        pool.divSign[dIdx] = 1.0;

        return true;
    }

    _beginApoptosisInPool(pool, i, staggerDelay = 0.0) {
        if (pool.state[i] !== CELL_STATE.ACTIVE) return false;
        pool.state[i] = CELL_STATE.DYING;
        pool.animProgress[i] = 0.0;
        pool.animDuration[i] = 2.4;
        pool.animDelay[i] = staggerDelay;
        return true;
    }

    /**
     * Every 10 seconds, certain fat & cancer cells smoothly duplicate and die.
     */
    triggerBiologicalCycle() {
        this.cycleNumber++;
        this.cycleTimer = 0.0;

        let divisions = 0;
        let deaths = 0;

        // 1. Cancer burden drives body-wide virtual fat turnover & local lipolysis stress
        let cancerBurden = 0;
        const cCount = this.cancerPool.count;
        if (cCount > 0) {
            let stageSum = 0;
            for (let i = 0; i < cCount; i++) stageSum += this.cancerPool.kind[i];
            cancerBurden = stageSum / 4000;
        }

        // Virtual body-wide fat population change every 10s
        const vDup = Math.round(this.virtualBodyFatTotal * 0.0042);
        const vDie = Math.round(this.virtualBodyFatTotal * (0.0040 + Math.min(0.015, cancerBurden * 0.01)));
        this.virtualBodyFatTotal = Math.max(40000, this.virtualBodyFatTotal + vDup - vDie);

        // 2. Visible streamed fat cells divide & undergo apoptosis smoothly
        const fCount = this.fatPool.count;
        let fatDivided = false;
        let fatDied = false;
        for (let i = 0; i < fCount; i++) {
            if (this.fatPool.state[i] !== CELL_STATE.ACTIVE) continue;
            const def = CELL_TYPE_DEFS[CELL_KIND.ADIPOCYTE];
            const r = Math.random();
            const dupProb = def.divideRatePerCycle;
            const deathProb = def.deathRatePerCycle + Math.min(0.18, this.fatPool.stress[i] * 0.18);

            if (r < dupProb && this.fatPool.count < MAX_ACTIVE_FAT - 4) {
                if (this._beginMitosisInPool(this.fatPool, i, Math.random() * 0.65)) {
                    divisions++;
                    fatDivided = true;
                }
            } else if (r < dupProb + deathProb && this.fatPool.count > 6) {
                if (this._beginApoptosisInPool(this.fatPool, i, Math.random() * 0.65)) {
                    if (this.fatPool.gridKeys[i]) this.deadGridKeys.add(this.fatPool.gridKeys[i]);
                    deaths++;
                    fatDied = true;
                }
            }
        }

        // Guarantee visible smooth mitosis/apoptosis when looking at the 10-cell cluster
        if (fCount >= 4 && !fatDivided && this.fatPool.count < MAX_ACTIVE_FAT - 2) {
            for (let a = 0; a < 8; a++) {
                const idx = (Math.random() * fCount) | 0;
                if (this.fatPool.state[idx] === CELL_STATE.ACTIVE && this._beginMitosisInPool(this.fatPool, idx, 0.1)) {
                    divisions++;
                    break;
                }
            }
        }
        if (fCount >= 6 && !fatDied) {
            for (let a = 0; a < 8; a++) {
                const idx = (Math.random() * fCount) | 0;
                if (this.fatPool.state[idx] === CELL_STATE.ACTIVE && this._beginApoptosisInPool(this.fatPool, idx, 0.25)) {
                    deaths++;
                    break;
                }
            }
        }

        // 3. Cancer cells divide & die per stage
        const maxCancerDiv = 2200;
        const maxCancerDie = 2200;
        let cDiv = 0;
        let cDie = 0;
        for (let i = 0; i < cCount; i++) {
            if (this.cancerPool.state[i] !== CELL_STATE.ACTIVE) continue;
            const def = CELL_TYPE_DEFS[this.cancerPool.kind[i]];
            const r = Math.random();
            if (r < def.divideRatePerCycle && cDiv < maxCancerDiv && this.cancerPool.count < MAX_CANCER_CELLS - 2) {
                if (this._beginMitosisInPool(this.cancerPool, i, Math.random() * 0.75)) {
                    cDiv++;
                    divisions++;
                }
            } else if (r < def.divideRatePerCycle + def.deathRatePerCycle && cDie < maxCancerDie) {
                if (this._beginApoptosisInPool(this.cancerPool, i, Math.random() * 0.75)) {
                    cDie++;
                    deaths++;
                }
            }
        }

        this.lastCycleDivisions = divisions;
        this.lastCycleDeaths = deaths;
        this._syncInstanceCounts();
        return { divisions, deaths };
    }

    _syncInstanceCounts() {
        this.fatCoreMesh.count = this.fatPool.count;
        this.fatMemMesh.count = this.fatPool.count;
        this.fatNucMesh.count = this.fatPool.count;

        this.cancerBodyMesh.count = this.cancerPool.count;
        this.cancerNucMesh.count = this.cancerPool.count;
    }

    _updatePool(pool, isFatPool, clampedDt, elapsedTime, cameraPosition, macroBoost, heroCandidates) {
        let i = 0;
        const collectHero = isFatPool && heroCandidates !== null;
        const maxHeroDistSq = 0.45 * 0.45;

        while (i < pool.count) {
            const st = pool.state[i];

            if (pool.animDelay[i] > 0) {
                pool.animDelay[i] -= clampedDt;
                if (st === CELL_STATE.BIRTH) pool.visualScale[i] = 0.001;
            } else if (st !== CELL_STATE.ACTIVE) {
                pool.animProgress[i] += clampedDt / Math.max(0.1, pool.animDuration[i]);
                const p = pool.animProgress[i];

                if (st === CELL_STATE.BIRTH) {
                    if (p >= 1.0) {
                        pool.state[i] = CELL_STATE.ACTIVE;
                        pool.animProgress[i] = 0.0;
                        pool.visualScale[i] = 1.0;
                    } else {
                        pool.visualScale[i] = Math.max(0.01, easeOutBack(p));
                    }
                } else if (st === CELL_STATE.DIVIDING) {
                    if (p >= 1.0) {
                        pool.state[i] = CELL_STATE.ACTIVE;
                        pool.animProgress[i] = 0.0;
                        pool.visualScale[i] = 1.0;
                    } else {
                        const e = easeInOutCubic(p);
                        const sep = e * pool.radius[i] * 1.05;
                        const s = pool.divSign[i];
                        pool.posX[i] = pool.divOriginX[i] + pool.divDirX[i] * s * sep;
                        pool.posY[i] = pool.divOriginY[i] + pool.divDirY[i] * s * sep;
                        pool.posZ[i] = pool.divOriginZ[i] + pool.divDirZ[i] * s * sep;
                        pool.visualScale[i] = s > 0
                            ? THREE.MathUtils.lerp(0.55, 1.0, Math.min(1, p * 1.35))
                            : THREE.MathUtils.lerp(1.06, 1.0, e);
                    }
                } else if (st === CELL_STATE.DYING) {
                    if (p >= 1.0) {
                        if (pool.count < 1600 || Math.random() < 0.25) {
                            this._emitApoptosisBurst(pool.posX[i], pool.posY[i], pool.posZ[i], !isFatPool);
                        }
                        this._removeFromPool(pool, i, isFatPool);
                        continue;
                    }
                }
            } else {
                pool.visualScale[i] = 1.0;
            }

            // Stage II-IV cancer migration inside body fat
            const k = pool.kind[i];
            const def = CELL_TYPE_DEFS[k];
            if (!isFatPool && def.migrationSpeed > 0 && st === CELL_STATE.ACTIVE && !this.paused) {
                const sv = pool.seed[i] * 6.283;
                pool.velX[i] += Math.sin(elapsedTime * 0.6 + sv) * def.migrationSpeed * clampedDt;
                pool.velY[i] += Math.cos(elapsedTime * 0.5 + sv * 1.3) * def.migrationSpeed * clampedDt;
                pool.velZ[i] += Math.sin(elapsedTime * 0.55 - sv * 0.7) * def.migrationSpeed * clampedDt;
            }

            if (Math.abs(pool.velX[i]) + Math.abs(pool.velY[i]) + Math.abs(pool.velZ[i]) > 1e-6) {
                pool.posX[i] += pool.velX[i] * clampedDt;
                pool.posY[i] += pool.velY[i] * clampedDt;
                pool.posZ[i] += pool.velZ[i] * clampedDt;
                const damp = Math.exp(-4.0 * clampedDt);
                pool.velX[i] *= damp;
                pool.velY[i] *= damp;
                pool.velZ[i] *= damp;

                if (!isFatPool && !evaluateFatField(pool.posX[i], pool.posY[i], pool.posZ[i]).inside) {
                    this._posVec.set(pool.posX[i], pool.posY[i], pool.posZ[i]);
                    clampToNearestFatDepot(this._posVec);
                    pool.posX[i] = this._posVec.x;
                    pool.posY[i] = this._posVec.y;
                    pool.posZ[i] = this._posVec.z;
                }
            }

            const scale = pool.radius[i] * pool.visualScale[i] * (isFatPool ? 1.0 : macroBoost);
            this._posVec.set(pool.posX[i], pool.posY[i], pool.posZ[i]);
            this._quatObj.set(pool.quatX[i], pool.quatY[i], pool.quatZ[i], pool.quatW[i]);
            this._scaleVec.set(scale, scale, scale);
            this._mat4.compose(this._posVec, this._quatObj, this._scaleVec);

            if (isFatPool) {
                this._mat4.toArray(this.fatCoreMesh.instanceMatrix.array, i * 16);
                this._mat4.toArray(this.fatMemMesh.instanceMatrix.array, i * 16);
                this._mat4.toArray(this.fatNucMesh.instanceMatrix.array, i * 16);
            } else {
                this._mat4.toArray(this.cancerBodyMesh.instanceMatrix.array, i * 16);
                this._mat4.toArray(this.cancerNucMesh.instanceMatrix.array, i * 16);
            }

            const i4 = i * 4;
            pool.attrAnim[i4] = pool.animDelay[i] > 0 ? 0.0 : pool.animProgress[i];
            pool.attrAnim[i4 + 1] = pool.state[i];
            pool.attrAnim[i4 + 2] = pool.seed[i];
            pool.attrAnim[i4 + 3] = def.stage;

            pool.attrTraits[i4] = pool.stress[i];
            pool.attrTraits[i4 + 1] = -pool.divSign[i];
            pool.attrTraits[i4 + 2] = def.pleomorphism;
            pool.attrTraits[i4 + 3] = pool.radius[i];

            if (collectHero && pool.visualScale[i] > 0.25 && pool.state[i] !== CELL_STATE.DYING) {
                const dx = pool.posX[i] - cameraPosition.x;
                const dy = pool.posY[i] - cameraPosition.y;
                const dz = pool.posZ[i] - cameraPosition.z;
                const dSq = dx * dx + dy * dy + dz * dz;
                if (dSq < maxHeroDistSq) {
                    heroCandidates.push({
                        dSq,
                        pos: new THREE.Vector3(pool.posX[i], pool.posY[i], pool.posZ[i]),
                        quat: new THREE.Quaternion(pool.quatX[i], pool.quatY[i], pool.quatZ[i], pool.quatW[i]),
                        radius: pool.radius[i],
                        visualScale: pool.visualScale[i],
                        stage: def.stage,
                    });
                }
            }

            i++;
        }
    }

    /**
     * Computes lipolytic stress on streamed nearby adipocytes caused by proximate cancer cells.
     */
    _applyCancerLipolysisStress() {
        const cCount = this.cancerPool.count;
        const fCount = this.fatPool.count;
        if (cCount === 0 || fCount === 0) return;

        // Check up to a sampled window of cancer cells near focal fat to keep O(fast)
        const checkLimit = Math.min(cCount, 400);
        const stepC = Math.max(1, Math.floor(cCount / checkLimit));
        const influenceRadiusSq = (CELL_RADIUS * 6.5) * (CELL_RADIUS * 6.5);

        for (let fi = 0; fi < fCount; fi++) {
            let maxStress = 0;
            const fx = this.fatPool.posX[fi];
            const fy = this.fatPool.posY[fi];
            const fz = this.fatPool.posZ[fi];

            for (let ci = 0; ci < cCount; ci += stepC) {
                const stage = this.cancerPool.kind[ci];
                if (stage < 2) continue; // Stage II-IV induce strong lipolysis
                const dx = this.cancerPool.posX[ci] - fx;
                const dy = this.cancerPool.posY[ci] - fy;
                const dz = this.cancerPool.posZ[ci] - fz;
                const dSq = dx * dx + dy * dy + dz * dz;
                if (dSq < influenceRadiusSq) {
                    const s = CELL_TYPE_DEFS[stage].lipolyticStress * (1.0 - Math.sqrt(dSq / influenceRadiusSq));
                    if (s > maxStress) maxStress = s;
                }
            }
            this.fatPool.stress[fi] = maxStress;
        }
    }

    update(dt, cameraPosition, targetPosition, elapsedTime = 0) {
        const clampedDt = Math.min(dt, 0.05);
        const camDist = cameraPosition.distanceTo(targetPosition);

        if (!this.paused) {
            this.cycleTimer += clampedDt;
            if (this.cycleTimer >= CYCLE_INTERVAL_SEC) {
                this.triggerBiologicalCycle();
            }
        }

        // Stream local fat cells smoothly around wherever the user zooms in
        this._streamTimer += clampedDt;
        if (this._streamTimer > 0.06 || targetPosition.distanceToSquared(this._lastStreamTarget) > 0.002) {
            this._updateFatStreaming(targetPosition, cameraPosition, camDist);
            this._lastStreamTarget.copy(targetPosition);
            this._streamTimer = 0;
        }

        if (this.cancerPool.count > 0 && camDist < 3.8) {
            this._applyCancerLipolysisStress();
        }

        this.fatCoreMat.uniforms.uTime.value = elapsedTime;
        this.fatMemMat.uniforms.uTime.value = elapsedTime;
        this.fatNucMat.uniforms.uTime.value = elapsedTime;
        this.cancerBodyMat.uniforms.uTime.value = elapsedTime;
        this.cancerNucMat.uniforms.uTime.value = elapsedTime;

        // Micro tissue context follows close-up target softly
        const microVis = 1.0 - THREE.MathUtils.smoothstep(camDist, 0.35, 0.85);
        this.microEnv.visible = microVis > 0.01 && targetPosition.distanceTo(FOCAL_CENTER) < 0.35;
        if (this.microEnv.visible && this.microEnv.userData.fadeMaterials) {
            this.microEnv.userData.fadeMaterials[0].opacity = 0.62 * microVis;
            this.microEnv.userData.fadeMaterials[1].opacity = 0.14 * microVis;
        }

        // Subtle macro stipple scale for cancer cells so 11,000+ form fine malignant clusters inside golden fat
        // rather than huge opaque blankets, while remaining crisp & unmistakable on zoom-in
        const macroBoost = 1.0 + THREE.MathUtils.smoothstep(camDist, 2.2, 24.0) * 0.25;

        const heroCandidates = camDist < 0.72 ? [] : null;

        this._updatePool(this.fatPool, true, clampedDt, elapsedTime, cameraPosition, 1.0, heroCandidates);
        this._updatePool(this.cancerPool, false, clampedDt, elapsedTime, cameraPosition, macroBoost, null);

        this._syncInstanceCounts();

        if (this.fatPool.count > 0) {
            this.fatCoreMesh.instanceMatrix.needsUpdate = true;
            this.fatMemMesh.instanceMatrix.needsUpdate = true;
            this.fatNucMesh.instanceMatrix.needsUpdate = true;
            this.fatAnimAttr.needsUpdate = true;
            this.fatTraitsAttr.needsUpdate = true;
            this.fatColorAttr.needsUpdate = true;
        }

        if (this.cancerPool.count > 0) {
            this.cancerBodyMesh.instanceMatrix.needsUpdate = true;
            this.cancerNucMesh.instanceMatrix.needsUpdate = true;
            this.cancerAnimAttr.needsUpdate = true;
            this.cancerTraitsAttr.needsUpdate = true;
            this.cancerColorAttr.needsUpdate = true;
        }

        if (heroCandidates) {
            heroCandidates.sort((a, b) => a.dSq - b.dSq);
            this.heroOrganelles.update(heroCandidates, elapsedTime, camDist);
        } else {
            this.heroOrganelles.update([], elapsedTime, camDist);
        }

        this._updateParticles(clampedDt);

        if (this.selection) {
            const p = this.selection.poolType === 'fat' ? this.fatPool : this.cancerPool;
            const sid = this.selection.index;
            if (sid >= 0 && sid < p.count) {
                this.selectionHalo.visible = true;
                this.selectionHalo.position.set(p.posX[sid], p.posY[sid], p.posZ[sid]);
                this.selectionHalo.lookAt(cameraPosition);
                const rScale = (p.radius[sid] / CELL_RADIUS) * p.visualScale[sid] * (1.0 + 0.06 * Math.sin(elapsedTime * 4.0));
                this.selectionHalo.scale.setScalar(rScale);
            } else {
                this.selection = null;
                this.selectionHalo.visible = false;
            }
        } else {
            this.selectionHalo.visible = false;
        }
    }

    _updateParticles(dt) {
        let anyDirty = false;
        for (let p = 0; p < this.maxParticles; p++) {
            if (!this.pActive[p]) continue;
            anyDirty = true;
            this.pLife[p] += dt;
            if (this.pLife[p] >= this.pMaxLife[p]) {
                this.pActive[p] = 0;
                this.pPos[p * 3] = 9999;
                this.pPos[p * 3 + 1] = 9999;
                this.pPos[p * 3 + 2] = 9999;
                continue;
            }
            this.pPos[p * 3] += this.pVel[p * 3] * dt;
            this.pPos[p * 3 + 1] += this.pVel[p * 3 + 1] * dt;
            this.pPos[p * 3 + 2] += this.pVel[p * 3 + 2] * dt;
        }
        if (anyDirty) {
            this.pPosAttr.needsUpdate = true;
            this.pColAttr.needsUpdate = true;
        }
    }

    pickCellAtRay(ray) {
        let best = null;
        let bestDistSq = Infinity;
        const origin = ray.origin;
        const dir = ray.direction;
        const tmp = this._posVec;

        const scanPool = (pool, poolType) => {
            for (let i = 0; i < pool.count; i++) {
                if (pool.state[i] === CELL_STATE.DYING || pool.visualScale[i] < 0.2) continue;
                tmp.set(pool.posX[i] - origin.x, pool.posY[i] - origin.y, pool.posZ[i] - origin.z);
                const proj = tmp.dot(dir);
                if (proj < 0) continue;
                const perpSq = tmp.lengthSq() - proj * proj;
                const r = pool.radius[i] * pool.visualScale[i] * 1.25;
                if (perpSq <= r * r && proj < bestDistSq) {
                    bestDistSq = proj;
                    best = { poolType, index: i };
                }
            }
        };

        scanPool(this.cancerPool, 'cancer');
        scanPool(this.fatPool, 'fat');
        return best;
    }

    getCellInfo(selection) {
        if (!selection) return null;
        const pool = selection.poolType === 'fat' ? this.fatPool : this.cancerPool;
        const idx = selection.index;
        if (idx < 0 || idx >= pool.count) return null;

        const k = pool.kind[idx];
        const def = CELL_TYPE_DEFS[k];
        const st = pool.state[idx];
        const stateNames = ['Active / Mature', 'Spawning', 'Mitosis (Duplicating)', 'Apoptosis (Dying)'];
        return {
            poolType: selection.poolType,
            index: idx,
            kind: k,
            name: def.name,
            shortName: def.shortName,
            isCancer: def.isCancer,
            stage: def.stage,
            stateName: stateNames[st] || 'Active',
            stressPct: Math.round(pool.stress[idx] * 100),
            diameterMicrons: Math.round((pool.radius[idx] / CELL_RADIUS) * 95),
            divideRatePct: Math.round(def.divideRatePerCycle * 100),
            deathRatePct: Math.round(def.deathRatePerCycle * 100),
            description: def.description,
        };
    }

    getPopulationStats() {
        let c1 = 0, c2 = 0, c3 = 0, c4 = 0;
        for (let i = 0; i < this.cancerPool.count; i++) {
            const k = this.cancerPool.kind[i];
            if (k === CELL_KIND.CANCER_1) c1++;
            else if (k === CELL_KIND.CANCER_2) c2++;
            else if (k === CELL_KIND.CANCER_3) c3++;
            else if (k === CELL_KIND.CANCER_4) c4++;
        }

        return {
            virtualBodyFatTotal: this.virtualBodyFatTotal,
            streamedFatCount: this.fatPool.count,
            totalCancer: this.cancerPool.count,
            cancerByStage: [c1, c2, c3, c4],
            cycleRemaining: Math.max(0, CYCLE_INTERVAL_SEC - this.cycleTimer),
            cycleProgress: Math.min(1, this.cycleTimer / CYCLE_INTERVAL_SEC),
            cycleNumber: this.cycleNumber,
            lastCycleDivisions: this.lastCycleDivisions,
            lastCycleDeaths: this.lastCycleDeaths,
        };
    }
}
