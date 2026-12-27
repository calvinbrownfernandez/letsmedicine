/**
 * AdiposeField.js
 *
 * Continuous 3D anatomical adipose (fat) scalar field and MarchingCubes mesh generator
 * calibrated to the exact world-space proportions of the BodyParts3D male anatomy
 * (height ~23.6 units, feet at y=-11.65, head top at y=+11.95).
 */

import * as THREE from 'three';
import { MarchingCubes } from 'three/addons/objects/MarchingCubes.js';

// Primary startup focus: inside the anterior subcutaneous stomach fat pad (between abdominal wall and skin)
export const FOCAL_CENTER = new THREE.Vector3(0.24, 1.90, 1.38);
export const BODY_OVERVIEW_TARGET = new THREE.Vector3(0.0, 0.25, 0.05);

// Quick-navigation depot anchors situated directly inside the continuous anatomical fat field
export const ADIPOSE_DEPOTS = [
    { id: 'stomach_subq', name: 'Stomach Subcutaneous Fat Mantle', center: new THREE.Vector3(0.24, 1.90, 1.38), virtualCellCount: 96000, densityMul: 1.35 },
    { id: 'stomach_visceral', name: 'Visceral Omental Fat Apron', center: new THREE.Vector3(0.0, 2.15, 0.35), virtualCellCount: 54000, densityMul: 1.15 },
    { id: 'flank_left', name: 'Lateral Flank Subcutaneous Fat', center: new THREE.Vector3(-1.62, 1.75, 0.15), virtualCellCount: 33000, densityMul: 1.05 },
    { id: 'chest_fat', name: 'Pectoral Subcutaneous Fat Layer', center: new THREE.Vector3(0.85, 5.55, 1.25), virtualCellCount: 22000, densityMul: 0.92 },
    { id: 'thigh_left', name: 'Thigh Subcutaneous Fat Sheath', center: new THREE.Vector3(-1.26, -2.35, 0.08), virtualCellCount: 26000, densityMul: 0.90 },
    { id: 'gluteal_left', name: 'Gluteal & Subscapular Back Fat', center: new THREE.Vector3(-1.05, -0.35, -0.82), virtualCellCount: 35000, densityMul: 1.0 },
];

export const BASE_VIRTUAL_BODY_FAT_CELLS = ADIPOSE_DEPOTS.reduce((acc, d) => acc + d.virtualCellCount, 0);

function smin(a, b, k) {
    const h = Math.max(k - Math.abs(a - b), 0.0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
}

function smax(a, b, k) {
    return -smin(-a, -b, k);
}

function sdEllipsoid(x, y, z, cx, cy, cz, rx, ry, rz) {
    const px = (x - cx) / rx;
    const py = (y - cy) / ry;
    const pz = (z - cz) / rz;
    const k0 = Math.sqrt(px * px + py * py + pz * pz);
    if (k0 < 1e-6) return -Math.min(rx, ry, rz);
    const qx = px / rx;
    const qy = py / ry;
    const qz = pz / rz;
    const k1 = Math.sqrt(qx * qx + qy * qy + qz * qz);
    return k0 * (k0 - 1.0) / k1;
}

/**
 * Tapered organic capsule SDF (radii shrink smoothly from rA at start to rB at end -> no boxy cutoffs).
 */
function sdTaperedCapsule(x, y, z, ax, ay, az, rA, bx, by, bz, rB) {
    const pax = x - ax, pay = y - ay, paz = z - az;
    const bax = bx - ax, bay = by - ay, baz = bz - az;
    const h = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz)));
    const dx = pax - bax * h;
    const dy = pay - bay * h;
    const dz = paz - baz * h;
    const r = rA + (rB - rA) * h;
    return Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
}

/**
 * Signed distance to the continuous anatomical adipose volume (< 0 inside fat),
 * closely fitted inside the real BodyParts3D skin & around the skeletal/muscular cavity.
 */
export function adiposeSignedDistance(x, y, z, withLobules = true) {
    // 1. Torso subcutaneous envelope following BodyParts3D torso (Y: -0.2..6.8, X: ±1.9, Z: -1.1..+1.55)
    const waistTaper = 1.0 - 0.08 * Math.exp(-Math.pow((y - 2.6) / 1.4, 2));
    const torsoOuter = sdEllipsoid(x, y, z, 0.0, 3.05, 0.14, 1.98 * waistTaper, 3.75, 1.24);

    // Anterior abdominal subcutaneous apron & lateral waist flanks
    const abdPad = sdEllipsoid(x, y, z, 0.0, 1.85, 0.62, 1.72, 1.70, 1.04);
    const flankL = sdEllipsoid(x, y, z, -1.52, 1.75, 0.05, 0.56, 1.45, 0.88);
    const flankR = sdEllipsoid(x, y, z, 1.52, 1.75, 0.05, 0.56, 1.45, 0.88);
    let subq = smin(torsoOuter, abdPad, 0.55);
    subq = smin(subq, flankL, 0.42);
    subq = smin(subq, flankR, 0.42);

    // Pectoral fat pads conforming over chest muscles
    const pecL = sdEllipsoid(x, y, z, -0.92, 5.45, 0.88, 0.85, 0.92, 0.58);
    const pecR = sdEllipsoid(x, y, z, 0.92, 5.45, 0.88, 0.85, 0.92, 0.58);
    subq = smin(subq, pecL, 0.40);
    subq = smin(subq, pecR, 0.40);

    // Carve inner ribcage/rectus muscular core so subcutaneous fat forms a genuine anatomical outer mantle
    const innerCore = sdEllipsoid(x, y, z, 0.0, 3.65, 0.02, 1.32, 3.30, 0.82);
    subq = smax(subq, -innerCore, 0.30);

    // 2. Gluteal pads & tapered thigh fat sheaths aligned to BodyParts3D femur_l/r (X ≈ ±1.24, Z ≈ -0.22)
    const gluteL = sdEllipsoid(x, y, z, -1.02, -0.35, -0.36, 0.88, 1.18, 0.82);
    const gluteR = sdEllipsoid(x, y, z, 1.02, -0.35, -0.36, 0.88, 1.18, 0.82);
    let lowerBody = smin(gluteL, gluteR, 0.36);

    // Smoothly tapered thigh sheaths ending naturally around y = -4.2 (well inside box bounds y = -6.0!)
    const thighL = sdTaperedCapsule(x, y, z, -1.16, -0.4, -0.15, 0.86, -1.32, -4.35, -0.28, 0.36);
    const thighR = sdTaperedCapsule(x, y, z, 1.16, -0.4, -0.15, 0.86, 1.32, -4.35, -0.28, 0.36);
    const femurCoreL = sdTaperedCapsule(x, y, z, -1.16, -0.7, -0.20, 0.42, -1.32, -4.4, -0.28, 0.24);
    const femurCoreR = sdTaperedCapsule(x, y, z, 1.16, -0.7, -0.20, 0.42, 1.32, -4.4, -0.28, 0.24);

    lowerBody = smin(lowerBody, smax(thighL, -femurCoreL, 0.16), 0.45);
    lowerBody = smin(lowerBody, smax(thighR, -femurCoreR, 0.16), 0.45);

    let fullAdipose = smin(subq, lowerBody, 0.50);

    // 3. Upper-arm subcutaneous fat aligned to BodyParts3D humerus_l/r (X: ±2.2..±3.1, Y: 7.1..3.9, Z: -0.32)
    const armL = sdTaperedCapsule(x, y, z, -2.28, 6.85, -0.28, 0.46, -2.98, 4.15, -0.36, 0.22);
    const armR = sdTaperedCapsule(x, y, z, 2.28, 6.85, -0.28, 0.46, 2.98, 4.15, -0.36, 0.22);
    fullAdipose = smin(fullAdipose, armL, 0.20);
    fullAdipose = smin(fullAdipose, armR, 0.20);

    // 4. Visceral omental fat apron inside abdominal cavity
    const omentum = sdEllipsoid(x, y, z, 0.0, 2.10, 0.28, 1.02, 1.25, 0.46);
    fullAdipose = Math.min(fullAdipose, omentum);

    // 5. Organic lobular adipose surface undulations (smooth anatomical lobules, no noisy static)
    if (withLobules && fullAdipose < 0.42) {
        const lob1 = Math.sin(x * 4.4 + Math.cos(y * 3.6)) * Math.cos(y * 4.2 + Math.sin(z * 3.9)) * Math.sin(z * 4.4);
        const lob2 = Math.cos(x * 8.2 - z * 7.4) * Math.sin(y * 7.8 + x * 5.1);
        fullAdipose += lob1 * 0.052 + lob2 * 0.018;
    }

    return fullAdipose;
}

export function evaluateFatField(x, y, z) {
    const sdf = adiposeSignedDistance(x, y, z, false);
    const inside = sdf <= 0.02;

    let bestDepot = ADIPOSE_DEPOTS[0];
    let bestDistSq = Infinity;
    for (let i = 0; i < ADIPOSE_DEPOTS.length; i++) {
        const d = ADIPOSE_DEPOTS[i];
        const dx = x - d.center.x;
        const dy = y - d.center.y;
        const dz = z - d.center.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestDepot = d;
        }
    }

    return { inside, sdf, depot: bestDepot };
}

export function clampToNearestFatDepot(vec) {
    if (adiposeSignedDistance(vec.x, vec.y, vec.z, false) <= 0.0) {
        return vec;
    }
    let nearest = ADIPOSE_DEPOTS[0];
    let bestDistSq = Infinity;
    for (let i = 0; i < ADIPOSE_DEPOTS.length; i++) {
        const d = ADIPOSE_DEPOTS[i];
        const dSq = vec.distanceToSquared(d.center);
        if (dSq < bestDistSq) {
            bestDistSq = dSq;
            nearest = d;
        }
    }

    const tmp = new THREE.Vector3();
    for (let step = 1; step <= 14; step++) {
        const t = step / 14;
        tmp.lerpVectors(vec, nearest.center, t);
        if (adiposeSignedDistance(tmp.x, tmp.y, tmp.z, false) <= -0.02) {
            vec.copy(tmp);
            return vec;
        }
    }
    vec.copy(nearest.center);
    return vec;
}

function hash1(n) {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return x - Math.floor(x);
}

export function sampleAdiposePosition(seedIndex, mode = 'all', clusterCenter = null) {
    if (clusterCenter) {
        for (let a = 0; a < 12; a++) {
            const u = hash1(seedIndex * 3 + a * 7 + 1.1);
            const v = hash1(seedIndex * 3 + a * 7 + 2.3);
            const w = hash1(seedIndex * 3 + a * 7 + 3.7);
            const theta = u * Math.PI * 2;
            const phi = Math.acos(2 * v - 1);
            const r = Math.cbrt(w) * 0.45;
            const px = clusterCenter.x + r * Math.sin(phi) * Math.cos(theta);
            const py = clusterCenter.y + r * Math.cos(phi);
            const pz = clusterCenter.z + r * Math.sin(phi) * Math.sin(theta);
            if (adiposeSignedDistance(px, py, pz, false) <= 0.0) {
                return new THREE.Vector3(px, py, pz);
            }
        }
        return clampToNearestFatDepot(clusterCenter.clone());
    }

    const yMin = mode === 'stomach' ? 0.25 : (mode === 'abdomen_regional' ? -0.3 : -4.4);
    const yMax = mode === 'stomach' ? 3.55 : (mode === 'abdomen_regional' ? 6.2 : 7.0);
    const xSpan = mode === 'stomach' ? 1.85 : (mode === 'abdomen_regional' ? 2.1 : 3.4);
    const zSpan = 1.8;

    for (let attempt = 0; attempt < 26; attempt++) {
        const rx = (hash1(seedIndex * 11 + attempt * 17 + 0.3) - 0.5) * 2.0 * xSpan;
        const ry = yMin + hash1(seedIndex * 13 + attempt * 19 + 0.7) * (yMax - yMin);
        const rz = (hash1(seedIndex * 17 + attempt * 23 + 1.1) - 0.5) * 2.0 * zSpan;
        if (adiposeSignedDistance(rx, ry, rz, false) <= -0.02) {
            return new THREE.Vector3(rx, ry, rz);
        }
    }

    return ADIPOSE_DEPOTS[seedIndex % ADIPOSE_DEPOTS.length].center.clone();
}

export function buildOrganicAdiposeMesh(sharedUniforms) {
    const mat = new THREE.ShaderMaterial({
        uniforms: {
            uTime: sharedUniforms.uTime,
            uBodyFade: sharedUniforms.uBodyFade,
            uKeyLightDir: { value: new THREE.Vector3(0.55, 0.72, 0.65).normalize() },
            uFillLightDir: { value: new THREE.Vector3(-0.6, 0.2, 0.7).normalize() },
        },
        vertexShader: `
            varying vec3 vNormalW;
            varying vec3 vViewDir;
            varying vec3 vWorldPos;
            uniform float uTime;

            void main() {
                float breath = 1.0 + 0.005 * sin(uTime * 1.15 + position.y * 1.1);
                vec3 p = position;
                p.xz *= breath;
                vec4 worldPos = modelMatrix * vec4(p, 1.0);
                vWorldPos = worldPos.xyz;
                vNormalW = normalize(mat3(modelMatrix) * normal);
                vViewDir = normalize(cameraPosition - worldPos.xyz);
                gl_Position = projectionMatrix * viewMatrix * worldPos;
            }
        `,
        fragmentShader: `
            varying vec3 vNormalW;
            varying vec3 vViewDir;
            varying vec3 vWorldPos;
            uniform float uBodyFade;
            uniform vec3 uKeyLightDir;
            uniform vec3 uFillLightDir;

            void main() {
                if (uBodyFade < 0.02) discard;

                vec3 N = normalize(vNormalW);
                vec3 V = normalize(vViewDir);
                float ndotl = clamp((dot(N, uKeyLightDir) + 0.45) / 1.45, 0.0, 1.0);
                float fill = clamp(dot(N, uFillLightDir) * 0.5 + 0.5, 0.0, 1.0);
                float ndotv = clamp(dot(N, V), 0.0, 1.0);
                float fresnel = pow(1.0 - ndotv, 2.2);

                vec3 H = normalize(uKeyLightDir + V);
                float spec = pow(max(dot(N, H), 0.0), 42.0);

                // Smooth natural anatomical adipose marbling & gentle septa shading
                float lob = sin(vWorldPos.x * 7.5 + sin(vWorldPos.y * 5.2))
                          * cos(vWorldPos.y * 6.8 + sin(vWorldPos.z * 6.5));
                float septa = smoothstep(0.60, 0.98, abs(lob));

                vec3 fatGold = vec3(0.92, 0.65, 0.14);
                vec3 fatWarmHighlight = vec3(1.00, 0.85, 0.42);
                vec3 septaAmber = vec3(0.65, 0.36, 0.06);

                vec3 col = mix(fatGold, fatWarmHighlight, ndotl * 0.52 + fresnel * 0.48);
                col = mix(col, septaAmber, septa * 0.28);
                col += vec3(0.95, 0.72, 0.28) * fill * 0.14;
                col += vec3(1.0, 0.95, 0.80) * spec * 0.34;

                float alpha = (0.48 + fresnel * 0.38) * uBodyFade;
                gl_FragColor = vec4(col, alpha);
            }
        `,
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide,
    });

    // Ample vertical margins (Y: [-6.0, 8.0]) so thigh and arm sheaths taper cleanly with ZERO box-wall clipping
    const resolution = 60;
    const mc = new MarchingCubes(resolution, mat, false, false, 160000);
    mc.isolation = 0.0;

    const half = mc.size / 2;
    const size2 = mc.size2;
    const size = mc.size;

    const boxMin = new THREE.Vector3(-3.8, -6.0, -2.2);
    const boxMax = new THREE.Vector3(3.8, 8.0, 2.2);
    const boxHalfSize = boxMax.clone().sub(boxMin).multiplyScalar(0.5);
    const boxCenter = boxMax.clone().add(boxMin).multiplyScalar(0.5);

    for (let z = 0; z < size; z++) {
        const nz = (z - half) / half;
        const wz = boxCenter.z + nz * boxHalfSize.z;
        const zOff = z * size2;

        for (let y = 0; y < size; y++) {
            const ny = (y - half) / half;
            const wy = boxCenter.y + ny * boxHalfSize.y;
            const yOff = zOff + y * size;

            for (let x = 0; x < size; x++) {
                if (x <= 1 || x >= size - 2 || y <= 1 || y >= size - 2 || z <= 1 || z >= size - 2) {
                    mc.field[yOff + x] = -2.0;
                    continue;
                }
                const nx = (x - half) / half;
                const wx = boxCenter.x + nx * boxHalfSize.x;
                mc.field[yOff + x] = -adiposeSignedDistance(wx, wy, wz, true);
            }
        }
    }

    mc.update();

    mc.position.copy(boxCenter);
    mc.scale.copy(boxHalfSize);
    mc.renderOrder = 3;
    mc.userData.tissueType = 'adipose';
    mc.userData.depotName = 'Anatomical Subcutaneous & Visceral Adipose Tissue';
    return mc;
}
