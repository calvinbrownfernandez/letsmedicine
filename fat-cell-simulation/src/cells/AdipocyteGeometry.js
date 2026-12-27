/**
 * AdipocyteGeometry.js
 *
 * Biologically distinct 3D geometries and custom GLSL shaders:
 * 1. White Adipocytes (fat cells): smooth, plump golden triglyceride spheres with a
 *    quiet flattened eccentric peripheral nucleus and clear phospholipid rim.
 * 2. Malignant Cancer Cells (Stages 1–4): jagged, spiky invadopodia silhouettes,
 *    dark necrotic-crimson veined cytoplasm, glowing toxic-magenta rim, and giant
 *    multi-lobed hyperchromatic mitotic nuclei so cancer is unmistakable at any zoom.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CELL_RADIUS } from './CellTypes.js';

function smoothstepJS(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
}

// ---------- HEALTHY WHITE ADIPOCYTE GEOMETRIES ----------

export function createLipidDropletGeometry() {
    const geo = new THREE.SphereGeometry(0.84, 24, 18);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);

        const cushion = 1.0 + 0.025 * Math.sin(x * 4.5 + y * 3.8) * Math.cos(z * 4.2);
        x *= cushion;
        y *= cushion;
        z *= cushion;

        if (x > 0.32) {
            const radial = Math.sqrt(y * y + z * z);
            const pocket = Math.exp(-radial * radial * 3.6) * smoothstepJS(0.32, 0.82, x);
            x -= pocket * 0.16;
        }
        pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
}

export function createMembraneGeometry() {
    const geo = new THREE.SphereGeometry(1.0, 26, 18);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);
        const lobule = 1.0 + 0.024 * Math.sin(x * 3.7 + z * 4.1) * Math.cos(y * 3.9);
        x *= lobule;
        y *= lobule;
        z *= lobule;
        if (x > 0.45) {
            const radial = Math.sqrt(y * y + z * z);
            const bulge = Math.exp(-radial * radial * 3.2) * smoothstepJS(0.45, 0.98, x);
            x += bulge * 0.055;
        }
        pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
}

export function createNucleusGeometry() {
    return new THREE.SphereGeometry(1.0, 14, 10);
}

// ---------- DISTINCT MALIGNANT CANCER CELL GEOMETRIES ----------

// Deterministic sharp invadopodia spike directions
const SPIKE_DIRS = [
    new THREE.Vector3(1.0, 0.35, 0.2).normalize(),
    new THREE.Vector3(-0.9, 0.4, -0.3).normalize(),
    new THREE.Vector3(0.2, 1.0, -0.35).normalize(),
    new THREE.Vector3(-0.25, -0.95, 0.4).normalize(),
    new THREE.Vector3(0.45, -0.3, 1.0).normalize(),
    new THREE.Vector3(-0.5, 0.2, -0.95).normalize(),
    new THREE.Vector3(0.75, -0.7, -0.25).normalize(),
    new THREE.Vector3(-0.75, 0.72, 0.35).normalize(),
    new THREE.Vector3(0.15, -0.65, -0.82).normalize(),
    new THREE.Vector3(-0.35, -0.25, 0.92).normalize(),
];

/**
 * Jagged, asymmetric star-like cancer body with protruding sharp invadopodia spikes.
 */
export function createCancerBodyGeometry() {
    const geo = new THREE.SphereGeometry(0.74, 34, 24);
    const pos = geo.attributes.position;
    const dir = new THREE.Vector3();

    for (let i = 0; i < pos.count; i++) {
        dir.set(pos.getX(i), pos.getY(i), pos.getZ(i));
        const rBase = dir.length();
        dir.normalize();

        // Asymmetric lobulated distortion
        const warp = 1.0
            + 0.14 * Math.sin(dir.x * 4.2 + 0.5) * Math.cos(dir.y * 3.8)
            + 0.10 * Math.cos(dir.z * 5.1 - dir.x * 2.4);

        // Sharp protruding invadopodia spikes
        let spike = 0.0;
        for (let s = 0; s < SPIKE_DIRS.length; s++) {
            const d = Math.max(0.0, dir.dot(SPIKE_DIRS[s]));
            const sharp = Math.pow(d, 10.0) * (0.68 + (s % 3) * 0.16);
            if (sharp > spike) spike = sharp;
        }

        const r = rBase * warp + spike;
        pos.setXYZ(i, dir.x * r, dir.y * r, dir.z * r);
    }
    geo.computeVertexNormals();
    return geo;
}

/**
 * Enlarged, bizarre multi-lobed hyperchromatic cancer macronucleus (3 fused nuclear lobes).
 */
export function createCancerNucleusGeometry() {
    const lobe1 = new THREE.SphereGeometry(0.32, 14, 12);
    lobe1.translate(-0.14, 0.06, 0.05);

    const lobe2 = new THREE.SphereGeometry(0.28, 14, 12);
    lobe2.translate(0.18, -0.05, -0.06);

    const lobe3 = new THREE.SphereGeometry(0.24, 12, 10);
    lobe3.translate(0.02, 0.19, -0.10);

    const merged = mergeGeometries([lobe1, lobe2, lobe3], false);
    merged.computeVertexNormals();
    return merged;
}

// ---------- SHARED GLSL ANIMATION DEFORMATION ----------

const COMMON_CELL_GLSL = /* glsl */ `
    attribute vec4 aCellAnim;   // x: animProgress [0..1], y: state (0=active,1=birth,2=dividing,3=dying), z: seed, w: cancerStage (0..4)
    attribute vec4 aCellTraits; // x: lipolysisStress [0..1], y: divisionSign (-1 or +1), z: pleomorphism [0..1], w: radiusScale

    uniform float uTime;

    vec3 applyCellularDeformation(vec3 localPos, vec4 anim, vec4 traits, out float alphaFade, out float mitosisGlow) {
        float prog = anim.x;
        float state = anim.y;
        float seed = anim.z;
        float stage = anim.w;
        float stress = traits.x;
        float pleo = traits.z;

        vec3 p = localPos;
        alphaFade = 1.0;
        mitosisGlow = 0.0;

        // Gentle organic living respiration
        float breathe = 1.0 + (stage > 0.5 ? 0.045 : 0.022) * sin(uTime * (stage > 0.5 ? 2.6 : 1.45) + seed * 6.2831);
        p *= breathe;

        // Lipolysis shrinkage for fat cells stressed by adjacent cancer cells
        if (stage < 0.5 && stress > 0.01) {
            p *= 1.0 - stress * 0.34;
        }

        // Cancer invadopodia writhing & stage-scaled aggressive spikes
        if (stage > 0.5) {
            float rLen = length(localPos);
            vec3 nDir = normalize(localPos + vec3(0.0001));
            float spikeScale = 0.68 + stage * 0.22;
            // Amplify protruding tips even further with cancer stage
            float tipFactor = smoothstep(0.76, 1.35, rLen);
            float writhe = sin(uTime * 2.4 + seed * 15.0 + localPos.x * 6.0) * cos(uTime * 1.9 + localPos.y * 5.0);
            p += nDir * tipFactor * (0.28 * pleo * spikeScale + 0.10 * writhe);
        }

        // STATE 1: Smooth elastic birth / stream-in scale
        if (state > 0.5 && state < 1.5) {
            float t = clamp(prog, 0.0, 1.0);
            float s = 1.0 - pow(1.0 - t, 3.0) + sin(t * 3.14159) * 0.06 * t;
            p *= clamp(s, 0.01, 1.12);
            alphaFade = smoothstep(0.0, 0.35, t);
        }

        // STATE 2: Smooth cytokinesis elongation & cleavage pinch
        if (state > 1.5 && state < 2.5) {
            float t = clamp(prog, 0.0, 1.0);
            float pull = sin(t * 3.14159265);
            mitosisGlow = pull;
            float dir = traits.y;
            float facing = smoothstep(-0.3, 0.9, p.x * dir);
            p.x += dir * facing * pull * 0.24;
            p.yz *= 1.0 - pull * 0.09;
        }

        // STATE 3: Smooth apoptosis blebbing + dissolution
        if (state > 2.5) {
            float t = clamp(prog, 0.0, 1.0);
            float blebEnv = sin(min(t * 1.35, 1.0) * 3.14159265);
            float blebWave = sin(localPos.x * 7.5 + seed * 19.0 + uTime * 3.6)
                           * cos(localPos.y * 7.8 + uTime * 3.1)
                           * sin(localPos.z * 7.2 - uTime * 2.8);
            p += normalize(localPos + vec3(0.0001)) * max(0.0, blebWave) * 0.24 * blebEnv;
            float shrink = 1.0 - smoothstep(0.25, 1.0, t);
            p *= max(0.01, shrink);
            alphaFade = 1.0 - smoothstep(0.35, 0.96, t);
        }

        return p;
    }
`;

// ---------- FAT CELL SHADERS ----------

export function createCellCoreMaterial() {
    return new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uKeyLightDir: { value: new THREE.Vector3(0.55, 0.72, 0.65).normalize() },
            uRimLightDir: { value: new THREE.Vector3(-0.6, 0.35, -0.7).normalize() },
        },
        vertexShader: /* glsl */ `
            ${COMMON_CELL_GLSL}
            attribute vec3 aCellColor;

            varying vec3 vNormalW;
            varying vec3 vViewDir;
            varying vec3 vLocalPos;
            varying vec4 vAnim;
            varying vec4 vTraits;
            varying float vAlphaFade;
            varying float vMitosisGlow;
            varying vec3 vInstanceCol;

            void main() {
                vAnim = aCellAnim;
                vTraits = aCellTraits;
                vInstanceCol = aCellColor;

                float alphaFade;
                float mitosisGlow;
                vec3 displaced = applyCellularDeformation(position, aCellAnim, aCellTraits, alphaFade, mitosisGlow);
                vLocalPos = displaced;
                vAlphaFade = alphaFade;
                vMitosisGlow = mitosisGlow;

                mat4 instMat = mat4(1.0);
                #ifdef USE_INSTANCING
                    instMat = instanceMatrix;
                #endif

                vec4 worldPos = modelMatrix * instMat * vec4(displaced, 1.0);
                vNormalW = normalize(mat3(modelMatrix) * mat3(instMat) * normal);
                vViewDir = normalize(cameraPosition - worldPos.xyz);

                gl_Position = projectionMatrix * viewMatrix * worldPos;
            }
        `,
        fragmentShader: /* glsl */ `
            uniform float uTime;
            uniform vec3 uKeyLightDir;
            uniform vec3 uRimLightDir;

            varying vec3 vNormalW;
            varying vec3 vViewDir;
            varying vec3 vLocalPos;
            varying vec4 vAnim;
            varying vec4 vTraits;
            varying float vAlphaFade;
            varying float vMitosisGlow;
            varying vec3 vInstanceCol;

            void main() {
                if (vAlphaFade < 0.02) discard;

                vec3 N = normalize(vNormalW);
                vec3 V = normalize(vViewDir);
                float state = vAnim.y;
                float seed = vAnim.z;

                float wrapDiff = clamp((dot(N, uKeyLightDir) + 0.55) / 1.55, 0.0, 1.0);
                float ndotv = clamp(dot(N, V), 0.0, 1.0);
                float fresnel = pow(1.0 - ndotv, 2.3);

                vec3 H = normalize(uKeyLightDir + V);
                float spec = pow(max(dot(N, H), 0.0), 48.0);

                float flow = sin(vLocalPos.x * 5.0 + uTime * 0.7 + seed * 10.0)
                           * cos(vLocalPos.y * 5.0 - uTime * 0.5) * 0.06;

                vec3 baseColor = vInstanceCol;
                vec3 deepCore = baseColor * 0.78;
                vec3 highlightEdge = mix(baseColor, vec3(1.0, 0.94, 0.66), 0.68);

                vec3 color = mix(deepCore, baseColor, wrapDiff + flow);
                color = mix(color, highlightEdge, fresnel * 0.72);
                color += vec3(1.0, 0.96, 0.85) * spec * 0.45;

                float backRim = pow(max(dot(N, uRimLightDir), 0.0), 2.0) * (1.0 - ndotv);
                color += vec3(0.55, 0.72, 0.95) * backRim * 0.25;
                color += vec3(0.45, 0.85, 1.0) * vMitosisGlow * 0.22;

                if (state > 2.5) {
                    float deadT = smoothstep(0.0, 0.65, vAnim.x);
                    color = mix(color, vec3(0.52, 0.56, 0.64), deadT * 0.75);
                }

                // Lipolysis browning & depletion when stressed by adjacent cancer cells
                if (vTraits.x > 0.01) {
                    color = mix(color, vec3(0.62, 0.36, 0.16), vTraits.x * 0.62);
                }

                gl_FragColor = vec4(color, 0.88 * vAlphaFade);
            }
        `,
        transparent: true,
        depthWrite: true,
    });
}

export function createMembraneMaterial() {
    return new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uKeyLightDir: { value: new THREE.Vector3(0.55, 0.72, 0.65).normalize() },
        },
        vertexShader: /* glsl */ `
            ${COMMON_CELL_GLSL}

            varying vec3 vNormalW;
            varying vec3 vViewDir;
            varying vec4 vAnim;
            varying float vAlphaFade;
            varying float vMitosisGlow;

            void main() {
                vAnim = aCellAnim;
                float alphaFade;
                float mitosisGlow;
                vec3 displaced = applyCellularDeformation(position, aCellAnim, aCellTraits, alphaFade, mitosisGlow);
                vAlphaFade = alphaFade;
                vMitosisGlow = mitosisGlow;

                mat4 instMat = mat4(1.0);
                #ifdef USE_INSTANCING
                    instMat = instanceMatrix;
                #endif

                vec4 worldPos = modelMatrix * instMat * vec4(displaced, 1.0);
                vNormalW = normalize(mat3(modelMatrix) * mat3(instMat) * normal);
                vViewDir = normalize(cameraPosition - worldPos.xyz);

                gl_Position = projectionMatrix * viewMatrix * worldPos;
            }
        `,
        fragmentShader: /* glsl */ `
            uniform vec3 uKeyLightDir;

            varying vec3 vNormalW;
            varying vec3 vViewDir;
            varying vec4 vAnim;
            varying float vAlphaFade;
            varying float vMitosisGlow;

            void main() {
                if (vAlphaFade < 0.02) discard;

                vec3 N = normalize(vNormalW);
                vec3 V = normalize(vViewDir);
                float state = vAnim.y;

                float ndotv = clamp(dot(N, V), 0.0, 1.0);
                float fresnel = pow(1.0 - ndotv, 2.1);

                vec3 H = normalize(uKeyLightDir + V);
                float spec = pow(max(dot(N, H), 0.0), 56.0);

                vec3 membraneCol = vec3(1.0, 0.90, 0.66);
                if (state > 2.5) {
                    membraneCol = mix(membraneCol, vec3(0.65, 0.72, 0.85), smoothstep(0.0, 0.5, vAnim.x));
                }

                membraneCol += vec3(0.55, 0.92, 1.0) * vMitosisGlow * 0.35;
                membraneCol += vec3(1.0) * spec * 0.55;

                float alpha = (0.06 + fresnel * 0.44) * vAlphaFade;
                gl_FragColor = vec4(membraneCol, alpha);
            }
        `,
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide,
    });
}

export function createNucleusMaterial() {
    return new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uKeyLightDir: { value: new THREE.Vector3(0.55, 0.72, 0.65).normalize() },
        },
        vertexShader: /* glsl */ `
            ${COMMON_CELL_GLSL}

            varying vec3 vNormalW;
            varying vec3 vViewDir;
            varying vec3 vLocalPos;
            varying vec4 vAnim;
            varying float vAlphaFade;

            void main() {
                vAnim = aCellAnim;
                vec3 np = position * vec3(0.14, 0.31, 0.27);
                np.x += 0.82;

                float alphaFade;
                float mitosisGlow;
                vec3 displaced = applyCellularDeformation(np, aCellAnim, aCellTraits, alphaFade, mitosisGlow);

                if (aCellAnim.y > 1.5 && aCellAnim.y < 2.5) {
                    float stretch = sin(clamp(aCellAnim.x, 0.0, 1.0) * 3.14159);
                    displaced.y *= 1.0 + stretch * 0.25;
                }

                vLocalPos = position;
                vAlphaFade = alphaFade;

                mat4 instMat = mat4(1.0);
                #ifdef USE_INSTANCING
                    instMat = instanceMatrix;
                #endif

                vec4 worldPos = modelMatrix * instMat * vec4(displaced, 1.0);
                vNormalW = normalize(mat3(modelMatrix) * mat3(instMat) * normal);
                vViewDir = normalize(cameraPosition - worldPos.xyz);

                gl_Position = projectionMatrix * viewMatrix * worldPos;
            }
        `,
        fragmentShader: /* glsl */ `
            uniform vec3 uKeyLightDir;
            varying vec3 vNormalW;
            varying vec3 vViewDir;
            varying vec3 vLocalPos;
            varying float vAlphaFade;

            void main() {
                if (vAlphaFade < 0.02) discard;

                vec3 N = normalize(vNormalW);
                vec3 V = normalize(vViewDir);
                float diff = clamp((dot(N, uKeyLightDir) + 0.45) / 1.45, 0.0, 1.0);
                float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.0);
                float chromatin = 0.85 + 0.15 * sin(vLocalPos.x * 11.0) * cos(vLocalPos.y * 11.0);

                vec3 col = vec3(0.39, 0.31, 0.78) * (0.45 + 0.65 * diff) * chromatin;
                col += vec3(0.62, 0.56, 1.0) * rim * 0.45;

                gl_FragColor = vec4(col, 0.96 * vAlphaFade);
            }
        `,
        transparent: true,
        depthWrite: true,
    });
}

// ---------- UNMISTAKABLE MALIGNANT CANCER SHADERS ----------

/**
 * Spiky dark-necrotic crimson & pulsing electric-magenta cancer cell shader.
 */
export function createCancerBodyMaterial() {
    return new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uKeyLightDir: { value: new THREE.Vector3(0.55, 0.72, 0.65).normalize() },
        },
        vertexShader: /* glsl */ `
            ${COMMON_CELL_GLSL}
            attribute vec3 aCellColor;

            varying vec3 vNormalW;
            varying vec3 vViewDir;
            varying vec3 vLocalPos;
            varying float vRadialLen;
            varying vec4 vAnim;
            varying float vAlphaFade;
            varying float vMitosisGlow;
            varying vec3 vInstanceCol;

            void main() {
                vAnim = aCellAnim;
                vInstanceCol = aCellColor;
                vRadialLen = length(position);

                float alphaFade;
                float mitosisGlow;
                vec3 displaced = applyCellularDeformation(position, aCellAnim, aCellTraits, alphaFade, mitosisGlow);
                vLocalPos = displaced;
                vAlphaFade = alphaFade;
                vMitosisGlow = mitosisGlow;

                mat4 instMat = mat4(1.0);
                #ifdef USE_INSTANCING
                    instMat = instanceMatrix;
                #endif

                vec4 worldPos = modelMatrix * instMat * vec4(displaced, 1.0);
                vNormalW = normalize(mat3(modelMatrix) * mat3(instMat) * normal);
                vViewDir = normalize(cameraPosition - worldPos.xyz);

                gl_Position = projectionMatrix * viewMatrix * worldPos;
            }
        `,
        fragmentShader: /* glsl */ `
            uniform float uTime;
            uniform vec3 uKeyLightDir;

            varying vec3 vNormalW;
            varying vec3 vViewDir;
            varying vec3 vLocalPos;
            varying float vRadialLen;
            varying vec4 vAnim;
            varying float vAlphaFade;
            varying float vMitosisGlow;
            varying vec3 vInstanceCol;

            void main() {
                if (vAlphaFade < 0.02) discard;

                vec3 N = normalize(vNormalW);
                vec3 V = normalize(vViewDir);
                float stage = vAnim.w;
                float state = vAnim.y;
                float seed = vAnim.z;

                float ndotl = max(dot(N, uKeyLightDir), 0.0);
                float ndotv = clamp(dot(N, V), 0.0, 1.0);
                float fresnel = pow(1.0 - ndotv, 1.65);

                // Chaotic angiogenic / malignant vein striations across surface
                float veins = abs(sin(vLocalPos.x * 12.0 + uTime * 0.9 + seed * 8.0)
                                * cos(vLocalPos.y * 12.0 - vLocalPos.z * 9.0));
                float veinMask = smoothstep(0.55, 0.96, veins);

                // Highlight sharp spike tips fiercely in glowing crimson-magenta
                float spikeTip = smoothstep(0.84, 1.38, vRadialLen);

                vec3 necroticBase = vInstanceCol * 0.55;
                vec3 toxicCrimson = mix(vec3(0.86, 0.04, 0.16), vec3(0.98, 0.06, 0.36), (stage - 1.0) / 3.0);

                vec3 color = mix(necroticBase, toxicCrimson, 0.45 + ndotl * 0.40);
                color = mix(color, toxicCrimson * 1.35, veinMask * 0.50);
                color = mix(color, vec3(1.0, 0.14, 0.44), spikeTip * 0.72);
                color += vec3(0.95, 0.08, 0.32) * fresnel * (0.55 + stage * 0.15);

                // Violent mitotic magenta flash during division
                color += vec3(1.0, 0.35, 0.78) * vMitosisGlow * 0.55;

                if (state > 2.5) {
                    color = mix(color, vec3(0.32, 0.26, 0.36), smoothstep(0.0, 0.7, vAnim.x));
                }

                // Slightly translucent dark crimson shell so giant multi-lobed nucleus glows inside
                float alpha = (0.76 + spikeTip * 0.18 + fresnel * 0.15) * vAlphaFade;
                gl_FragColor = vec4(color, min(0.98, alpha));
            }
        `,
        transparent: true,
        depthWrite: true,
    });
}

/**
 * Glowing hyperchromatic multi-lobed cancer macronucleus shader.
 */
export function createCancerNucleusMaterial() {
    return new THREE.ShaderMaterial({
        uniforms: {
            uTime: { value: 0 },
            uKeyLightDir: { value: new THREE.Vector3(0.55, 0.72, 0.65).normalize() },
        },
        vertexShader: /* glsl */ `
            ${COMMON_CELL_GLSL}

            varying vec3 vNormalW;
            varying vec3 vViewDir;
            varying vec3 vLocalPos;
            varying vec4 vAnim;
            varying float vAlphaFade;

            void main() {
                vAnim = aCellAnim;
                float alphaFade;
                float mitosisGlow;
                float nucBoost = 0.95 + aCellAnim.w * 0.14;
                vec3 displaced = applyCellularDeformation(position * nucBoost, aCellAnim, aCellTraits, alphaFade, mitosisGlow);
                vLocalPos = position;
                vAlphaFade = alphaFade;

                mat4 instMat = mat4(1.0);
                #ifdef USE_INSTANCING
                    instMat = instanceMatrix;
                #endif

                vec4 worldPos = modelMatrix * instMat * vec4(displaced, 1.0);
                vNormalW = normalize(mat3(modelMatrix) * mat3(instMat) * normal);
                vViewDir = normalize(cameraPosition - worldPos.xyz);

                gl_Position = projectionMatrix * viewMatrix * worldPos;
            }
        `,
        fragmentShader: /* glsl */ `
            uniform float uTime;
            varying vec3 vNormalW;
            varying vec3 vViewDir;
            varying vec3 vLocalPos;
            varying vec4 vAnim;
            varying float vAlphaFade;

            void main() {
                if (vAlphaFade < 0.02) discard;
                vec3 N = normalize(vNormalW);
                vec3 V = normalize(vViewDir);
                float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 1.6);
                float pulse = 0.88 + 0.18 * sin(uTime * 3.5 + vAnim.z * 12.0);
                float chromatin = 0.7 + 0.3 * sin(vLocalPos.x * 16.0) * cos(vLocalPos.y * 16.0);

                vec3 col = vec3(0.68, 0.05, 0.45) * chromatin * pulse;
                col += vec3(1.0, 0.32, 0.85) * rim * 0.85;
                gl_FragColor = vec4(col, 0.98 * vAlphaFade);
            }
        `,
        transparent: true,
        depthWrite: true,
    });
}

// ---------- CLOSE-UP HERO ORGANELLE POOL (SCALED TO CELL_RADIUS = 0.011) ----------

export class HeroOrganellePool {
    constructor(maxHeroCells = 18) {
        this.maxHeroCells = maxHeroCells;
        this.group = new THREE.Group();
        this.group.name = 'HeroOrganelles';

        this.mitoPerCell = 4;
        this.mitoMesh = new THREE.InstancedMesh(
            new THREE.CapsuleGeometry(0.055, 0.12, 4, 8),
            new THREE.MeshStandardMaterial({
                color: '#ff6d4d',
                emissive: '#54180c',
                emissiveIntensity: 0.45,
                roughness: 0.38,
                transparent: true,
                opacity: 1.0,
            }),
            maxHeroCells * this.mitoPerCell
        );
        this.mitoMesh.frustumCulled = false;

        this.nucleolusMesh = new THREE.InstancedMesh(
            new THREE.SphereGeometry(0.08, 10, 8),
            new THREE.MeshStandardMaterial({
                color: '#25175c',
                emissive: '#3e2c8a',
                emissiveIntensity: 0.4,
                roughness: 0.35,
            }),
            maxHeroCells
        );
        this.nucleolusMesh.frustumCulled = false;

        this.vesiclePerCell = 3;
        this.vesicleMesh = new THREE.InstancedMesh(
            new THREE.SphereGeometry(0.048, 8, 8),
            new THREE.MeshStandardMaterial({
                color: '#ffe078',
                emissive: '#8f6110',
                emissiveIntensity: 0.35,
                roughness: 0.2,
                transparent: true,
                opacity: 0.86,
            }),
            maxHeroCells * this.vesiclePerCell
        );
        this.vesicleMesh.frustumCulled = false;

        this.erPerCell = 2;
        this.erMesh = new THREE.InstancedMesh(
            new THREE.TorusGeometry(0.22, 0.022, 6, 14, Math.PI * 0.72),
            new THREE.MeshStandardMaterial({
                color: '#6ec8d8',
                emissive: '#174854',
                emissiveIntensity: 0.4,
                roughness: 0.45,
                transparent: true,
                opacity: 0.78,
            }),
            maxHeroCells * this.erPerCell
        );
        this.erMesh.frustumCulled = false;

        this.group.add(this.mitoMesh, this.nucleolusMesh, this.vesicleMesh, this.erMesh);

        this._dummy = new THREE.Object3D();
        this._quat = new THREE.Quaternion();
        this._euler = new THREE.Euler();
        this._offset = new THREE.Vector3();
    }

    update(heroCells, elapsedTime, cameraDistance) {
        // Show rich internal organelles smoothly below camera distance ~0.55 units
        const vis = 1.0 - THREE.MathUtils.smoothstep(cameraDistance, 0.34, 0.68);
        this.group.visible = vis > 0.02 && heroCells.length > 0;
        if (!this.group.visible) return;

        const count = Math.min(heroCells.length, this.maxHeroCells);
        this.nucleolusMesh.count = count;
        this.mitoMesh.count = count * this.mitoPerCell;
        this.vesicleMesh.count = count * this.vesiclePerCell;
        this.erMesh.count = count * this.erPerCell;

        this.mitoMesh.material.opacity = vis;
        this.vesicleMesh.material.opacity = 0.86 * vis;
        this.erMesh.material.opacity = 0.78 * vis;

        const mitoOffsets = [
            new THREE.Vector3(0.76, 0.40, 0.28),
            new THREE.Vector3(0.74, -0.38, -0.30),
            new THREE.Vector3(0.68, 0.22, -0.52),
            new THREE.Vector3(-0.72, -0.45, 0.38),
        ];
        const vesicleOffsets = [
            new THREE.Vector3(0.79, -0.26, 0.35),
            new THREE.Vector3(0.81, 0.34, -0.18),
            new THREE.Vector3(-0.84, 0.28, -0.20),
        ];

        for (let i = 0; i < count; i++) {
            const c = heroCells[i];
            const s = c.radius * c.visualScale * vis;
            const cellQuat = c.quat;

            this._offset.set(0.82, 0.02, 0.0).multiplyScalar(s).applyQuaternion(cellQuat);
            this._dummy.position.copy(c.pos).add(this._offset);
            this._dummy.quaternion.copy(cellQuat);
            this._dummy.scale.setScalar(s * 0.85);
            this._dummy.updateMatrix();
            this.nucleolusMesh.setMatrixAt(i, this._dummy.matrix);

            for (let m = 0; m < this.mitoPerCell; m++) {
                const idx = i * this.mitoPerCell + m;
                const wobble = 0.03 * Math.sin(elapsedTime * 1.6 + i * 2.1 + m * 1.7);
                this._offset.copy(mitoOffsets[m]).multiplyScalar(s * (1.0 + wobble)).applyQuaternion(cellQuat);
                this._dummy.position.copy(c.pos).add(this._offset);
                this._euler.set(m * 1.1 + elapsedTime * 0.15, m * 0.8, 0.6);
                this._quat.setFromEuler(this._euler);
                this._dummy.quaternion.copy(cellQuat).multiply(this._quat);
                this._dummy.scale.setScalar(s);
                this._dummy.updateMatrix();
                this.mitoMesh.setMatrixAt(idx, this._dummy.matrix);
            }

            for (let v = 0; v < this.vesiclePerCell; v++) {
                const idx = i * this.vesiclePerCell + v;
                this._offset.copy(vesicleOffsets[v]).multiplyScalar(s).applyQuaternion(cellQuat);
                this._dummy.position.copy(c.pos).add(this._offset);
                this._dummy.quaternion.copy(cellQuat);
                this._dummy.scale.setScalar(s);
                this._dummy.updateMatrix();
                this.vesicleMesh.setMatrixAt(idx, this._dummy.matrix);
            }

            for (let e = 0; e < this.erPerCell; e++) {
                const idx = i * this.erPerCell + e;
                this._offset.set(0.72, (e === 0 ? 0.16 : -0.16), 0.0).multiplyScalar(s).applyQuaternion(cellQuat);
                this._dummy.position.copy(c.pos).add(this._offset);
                this._euler.set(0.3, e * 1.4, Math.PI * 0.5);
                this._quat.setFromEuler(this._euler);
                this._dummy.quaternion.copy(cellQuat).multiply(this._quat);
                this._dummy.scale.setScalar(s);
                this._dummy.updateMatrix();
                this.erMesh.setMatrixAt(idx, this._dummy.matrix);
            }
        }

        this.nucleolusMesh.instanceMatrix.needsUpdate = true;
        this.mitoMesh.instanceMatrix.needsUpdate = true;
        this.vesicleMesh.instanceMatrix.needsUpdate = true;
        this.erMesh.instanceMatrix.needsUpdate = true;
    }
}

/**
 * Proportionally scaled micro-capillary & ECM collagen context following active zoom target.
 */
export function createTissueMicroEnvironment(focalCenter) {
    const group = new THREE.Group();
    group.position.copy(focalCenter);
    const s = CELL_RADIUS / 0.082; // Exact scale match (~0.134)

    const capCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.62 * s, -0.45 * s, -0.35 * s),
        new THREE.Vector3(-0.34 * s, -0.15 * s, -0.28 * s),
        new THREE.Vector3(0.12 * s, 0.22 * s, -0.32 * s),
        new THREE.Vector3(0.55 * s, 0.48 * s, -0.22 * s),
    ]);
    const capGeo = new THREE.TubeGeometry(capCurve, 26, 0.018 * s, 10, false);
    const capMat = new THREE.MeshStandardMaterial({
        color: '#a32938',
        emissive: '#3d0911',
        emissiveIntensity: 0.45,
        roughness: 0.42,
        transparent: true,
        opacity: 0.62,
    });
    group.add(new THREE.Mesh(capGeo, capMat));

    const fiberMat = new THREE.MeshBasicMaterial({
        color: '#9db7d9',
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
    });

    const fiberPaths = [
        [new THREE.Vector3(-0.5 * s, 0.4 * s, 0.2 * s), new THREE.Vector3(0, 0.32 * s, 0.38 * s), new THREE.Vector3(0.52 * s, 0.15 * s, 0.22 * s)],
        [new THREE.Vector3(-0.45 * s, -0.32 * s, 0.32 * s), new THREE.Vector3(0.05 * s, -0.25 * s, -0.05 * s), new THREE.Vector3(0.48 * s, -0.38 * s, -0.25 * s)],
        [new THREE.Vector3(-0.22 * s, -0.48 * s, 0.12 * s), new THREE.Vector3(-0.14 * s, 0.05 * s, 0.35 * s), new THREE.Vector3(0.28 * s, 0.46 * s, 0.18 * s)],
    ];

    for (const pts of fiberPaths) {
        const curve = new THREE.CatmullRomCurve3(pts);
        const geo = new THREE.TubeGeometry(curve, 18, 0.005 * s, 6, false);
        group.add(new THREE.Mesh(geo, fiberMat));
    }

    group.userData.fadeMaterials = [capMat, fiberMat];
    return group;
}
