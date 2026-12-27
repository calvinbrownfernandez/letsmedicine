/**
 * HumanBodyModel.js
 *
 * Loads the real CT/MRI-derived medical BodyParts3D male anatomy (CC BY 4.0 via open-anatomy-3d)
 * and transforms it into a clothed, realistic 55-year-old Black male medical visualization:
 * - Real anatomical skin geometry shaded with realistic melanin skin tones, close-cropped
 *   salt-and-pepper hairline, trimmed goatee, and natural 5-fingered hands & forearms.
 * - Normal-draped tailored navy collared button-down shirt (white V-undershirt, lapels,
 *   pearl buttons, rolled sleeves, wristwatch), blue denim jeans, and brown leather shoes,
 *   rendered in clinical medical X-ray translucency.
 * - Real anatomical skeleton (skull, spine, ribcage, sternum, clavicles, pelvis, femurs,
 *   humeri, forearms, lower legs) and faint muted muscles underneath.
 * - Unified organic lobulated MarchingCubes golden adipose tissue mantle (no circles).
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import {
    FOCAL_CENTER,
    BODY_OVERVIEW_TARGET,
    ADIPOSE_DEPOTS,
    BASE_VIRTUAL_BODY_FAT_CELLS,
    evaluateFatField,
    clampToNearestFatDepot,
    sampleAdiposePosition,
    buildOrganicAdiposeMesh,
} from './AdiposeField.js';

export {
    FOCAL_CENTER,
    BODY_OVERVIEW_TARGET,
    ADIPOSE_DEPOTS,
    BASE_VIRTUAL_BODY_FAT_CELLS,
    evaluateFatField,
    clampToNearestFatDepot,
    sampleAdiposePosition,
};

// BodyParts3D male height is ~1.71943 m; scale cleanly to our 23.6-unit world figure
const GLB_SCALE = 23.6 / 1.719431;
const GLB_Y_OFFSET = -11.65;

/**
 * Custom PBR skin + tailored clothing + medical X-ray shader attached to the real
 * BodyParts3D `skin` mesh.
 * Mode 'solid': renders opaque head, face, neck, forearms, hands, collar & buttons with depthWrite=true (zero self-overlap artifacts!).
 * Mode 'xray': renders clinical translucent navy shirt & blue denim jeans over fat zones with depthWrite=false.
 */
function createMedicalClothedBlackMaleMaterial(sharedUniforms, mode = 'solid') {
    const isSolid = mode === 'solid';
    const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color('#ffffff'),
        roughness: isSolid ? 0.62 : 0.72,
        metalness: 0.04,
        transparent: true,
        depthWrite: isSolid,
        side: THREE.FrontSide,
    });

    mat.onBeforeCompile = (shader) => {
        shader.uniforms.uBodyFade = sharedUniforms.uBodyFade;
        shader.uniforms.uTime = sharedUniforms.uTime;
        shader.uniforms.uIsSolidPass = { value: isSolid ? 1.0 : 0.0 };

        shader.vertexShader = shader.vertexShader
            .replace(
                '#include <common>',
                `#include <common>
                varying vec3 vWorldPos;
                varying vec3 vWorldNorm;`
            )
            .replace(
                '#include <begin_vertex>',
                `#include <begin_vertex>
                vec4 wpInit = modelMatrix * vec4(transformed, 1.0);
                // Slight outward garment drape over shirt & jeans zones
                bool inShirtArea = (wpInit.y > 0.18 && wpInit.y < 8.42 - abs(wpInit.x) * 0.15 && !(abs(wpInit.x) > 2.42 && wpInit.y < 3.55));
                bool inTrousersArea = (wpInit.y <= 0.18 && wpInit.y > -10.42 && abs(wpInit.x) < 2.48);
                if (inShirtArea || inTrousersArea) {
                    transformed += normal * 0.0024;
                }`
            )
            .replace(
                '#include <worldpos_vertex>',
                `#include <worldpos_vertex>
                vec4 wpFinal = modelMatrix * vec4(transformed, 1.0);
                vWorldPos = wpFinal.xyz;
                vWorldNorm = normalize(mat3(modelMatrix) * normal);`
            );

        shader.fragmentShader = shader.fragmentShader
            .replace(
                '#include <common>',
                `#include <common>
                varying vec3 vWorldPos;
                varying vec3 vWorldNorm;
                uniform float uBodyFade;
                uniform float uTime;
                uniform float uIsSolidPass;

                float hash21(vec2 p) {
                    p = fract(p * vec2(123.34, 456.21));
                    p += dot(p, p + 45.32);
                    return fract(p.x * p.y);
                }`
            )
            .replace(
                '#include <color_fragment>',
                `#include <color_fragment>
                float wx = vWorldPos.x;
                float wy = vWorldPos.y;
                float wz = vWorldPos.z;

                // Linear-space rich warm deep-umber Black male skin (renders as ~#683d27 in sRGB/ACESFilmic)
                vec3 skinCol = vec3(0.135, 0.046, 0.020);

                float collarY = 8.42 - abs(wx) * 0.15;
                bool isBareForearmOrHand = (abs(wx) > 2.42 && wy < 3.55);
                bool isVThroat = (wy > 7.12 && wy <= collarY + 0.1 && wz > -0.20 && abs(wx) < (wy - 7.05) * 0.46);
                bool isHeadOrNeck = (wy > collarY) || isVThroat;
                bool isFeet = (wy <= -10.42 && abs(wx) < 2.50);
                bool isJeans = (!isBareForearmOrHand && wy <= 0.22 && wy > -10.42);
                bool isShirt = (!isHeadOrNeck && !isBareForearmOrHand && wy > 0.22 && wy <= collarY);

                // Separate solid opaque anatomy pass from translucent X-ray clothing pass cleanly
                bool belongsToSolid = isHeadOrNeck || isBareForearmOrHand;
                if (uIsSolidPass > 0.5 && !belongsToSolid) discard;
                if (uIsSolidPass < 0.5 && (belongsToSolid || isFeet)) discard;

                float zoneAlpha = 1.0;

                if (isHeadOrNeck) {
                    zoneAlpha = 1.0;
                    vec3 N_face = normalize(vWorldNorm);
                    // Close-cropped dark hair on upper scalp crown & rear skull (linear-space values)
                    float crownMask = smoothstep(11.46, 11.68, wy - 0.12 * (wx * wx));
                    float rearSkullMask = smoothstep(10.15, 10.60, wy) * smoothstep(-0.08, -0.48, N_face.z);
                    float hairMix = clamp(max(crownMask, rearSkullMask), 0.0, 1.0);
                    skinCol = mix(skinCol, vec3(0.015, 0.014, 0.017), hairMix);

                    // Soft salt-and-pepper chin goatee on lower front jaw
                    float chinY = smoothstep(9.48, 9.24, wy) * smoothstep(8.84, 9.04, wy);
                    float chinX = 1.0 - smoothstep(0.24, 0.46, abs(wx));
                    float chinFront = smoothstep(0.15, 0.55, N_face.z);
                    skinCol = mix(skinCol, vec3(0.025, 0.023, 0.028), chinY * chinX * chinFront * 0.82);

                    // Subtle brow & lip contour using forward-facing normal N_face.z
                    float browMask = smoothstep(0.12, 0.03, abs(wy - 10.74)) * smoothstep(0.20, 0.06, abs(abs(wx) - 0.34)) * smoothstep(0.25, 0.65, N_face.z);
                    skinCol = mix(skinCol, vec3(0.014, 0.010, 0.008), browMask * 0.68);
                    float lipMask = smoothstep(0.10, 0.03, abs(wy - 9.72)) * smoothstep(0.22, 0.08, abs(wx)) * smoothstep(0.45, 0.80, N_face.z);
                    skinCol = mix(skinCol, vec3(0.095, 0.028, 0.018), lipMask * 0.55);

                    diffuseColor.rgb = skinCol;
                } else if (isBareForearmOrHand) {
                    zoneAlpha = 1.0;
                    if (wx > 2.8 && wy > 0.56 && wy < 0.84) {
                        diffuseColor.rgb = (wz > 0.25) ? vec3(0.84, 0.87, 0.92) : vec3(0.10, 0.07, 0.06);
                    } else {
                        diffuseColor.rgb = skinCol;
                    }
                } else if (isJeans) {
                    float weave = 0.94 + 0.06 * sin(wy * 85.0) * cos(wx * 85.0);
                    diffuseColor.rgb = vec3(0.14, 0.26, 0.46) * weave;
                    float inThighFat = smoothstep(-5.0, -3.5, wy);
                    zoneAlpha = mix(0.86, 0.34, inThighFat);
                } else if (isShirt) {
                    float twill = 0.95 + 0.05 * sin(wy * 95.0);
                    vec3 shirtCol = vec3(0.11, 0.19, 0.34) * twill;

                    bool inWhiteTee = (wy > 7.12 && wz > -0.20 && abs(wx) < (wy - 7.05) * 0.44);
                    bool onCollar = (wy > 6.95 && wz > -0.22 && abs(abs(wx) - (wy - 6.95) * 0.48) < 0.16);
                    bool onPlacket = (wz > 0.35 && abs(wx) < 0.07 && wy <= 7.15);
                    float btnPhase = mod(wy + 0.15, 1.05);
                    bool onButton = (wz > 0.40 && abs(wx) < 0.065 && wy < 6.95 && wy > 0.6 && abs(btnPhase - 0.52) < 0.065);
                    bool onCuff = (abs(wx) > 2.42 && wy >= 3.55 && wy <= 3.92);

                    if (inWhiteTee) {
                        shirtCol = vec3(0.90, 0.92, 0.96);
                    } else if (onCollar || onCuff) {
                        shirtCol = vec3(0.16, 0.26, 0.45);
                    } else if (onButton) {
                        shirtCol = vec3(0.94, 0.96, 0.99);
                    } else if (onPlacket) {
                        shirtCol = vec3(0.08, 0.14, 0.27);
                    }

                    diffuseColor.rgb = shirtCol;
                    float chestToWaist = smoothstep(0.1, 1.2, wy) * (1.0 - smoothstep(6.8, 7.8, wy));
                    zoneAlpha = mix(0.72, 0.26, chestToWaist);
                    if (inWhiteTee || onButton || onCollar) zoneAlpha = 0.80;
                }`
            )
            .replace(
                '#include <dithering_fragment>',
                `
                vec3 V = normalize(cameraPosition - vWorldPos);
                float fresnel = pow(1.0 - clamp(abs(dot(normalize(vWorldNorm), V)), 0.0, 1.0), 2.2);
                if (uIsSolidPass < 0.5) {
                    gl_FragColor.rgb += vec3(0.32, 0.60, 0.95) * fresnel * 0.26;
                }
                float outAlpha = (uIsSolidPass > 0.5) ? 1.0 : mix(zoneAlpha, min(0.92, zoneAlpha + 0.35), fresnel);
                gl_FragColor.a *= outAlpha * uBodyFade;
                #include <dithering_fragment>`
            );
    };

    return mat;
}

export class HumanBodyModel {
    constructor() {
        this.group = new THREE.Group();
        this.group.name = 'HumanSubject_MedicalBodyParts3D_55yoBlackMale';

        this.nonFatMeshes = [];
        this.fatHighlightMeshes = [];
        this.loaded = false;

        this.sharedUniforms = {
            uBodyFade: { value: 1.0 },
            uTime: { value: 0.0 },
        };

        this._initMaterials();
        this._buildOrganicAdiposeTissue();
        this._buildDressShoes();
        this._loadMedicalGLB();
    }

    _buildDressShoes() {
        this.shoeMat = new THREE.MeshStandardMaterial({
            color: new THREE.Color('#3b1f12'),
            roughness: 0.34,
            metalness: 0.16,
            transparent: true,
            opacity: 1.0,
        });
        this.soleMat = new THREE.MeshStandardMaterial({
            color: new THREE.Color('#190d08'),
            roughness: 0.55,
            transparent: true,
            opacity: 1.0,
        });

        this.shoesGroup = new THREE.Group();
        [-1, 1].forEach((side) => {
            const xCenter = side * 1.44;
            const upper = this._registerNonFat(new THREE.Mesh(
                new THREE.CapsuleGeometry(0.56, 1.65, 10, 18),
                this.shoeMat
            ));
            upper.rotation.x = Math.PI * 0.5;
            upper.rotation.z = side * -0.06;
            upper.scale.set(1.02, 1.0, 0.78);
            upper.position.set(xCenter, -11.08, 0.42);
            this.shoesGroup.add(upper);

            const sole = this._registerNonFat(new THREE.Mesh(
                new THREE.BoxGeometry(1.16, 0.24, 2.75),
                this.soleMat
            ));
            sole.rotation.y = side * 0.06;
            sole.position.set(xCenter, -11.48, 0.42);
            this.shoesGroup.add(sole);
        });
        this.group.add(this.shoesGroup);
    }

    _registerNonFat(mesh) {
        mesh.userData.tissueType = 'non-fat';
        this.nonFatMeshes.push(mesh);
        return mesh;
    }

    _initMaterials() {
        this.solidSkinMat = createMedicalClothedBlackMaleMaterial(this.sharedUniforms, 'solid');
        this.clothedXrayMat = createMedicalClothedBlackMaleMaterial(this.sharedUniforms, 'xray');

        this.boneMat = new THREE.MeshStandardMaterial({
            color: new THREE.Color('#7f94b2'),
            roughness: 0.56,
            metalness: 0.08,
            transparent: true,
            opacity: 0.32,
            depthWrite: false,
        });

        this.muscleMat = new THREE.MeshStandardMaterial({
            color: new THREE.Color('#2c3e59'),
            roughness: 0.68,
            transparent: true,
            opacity: 0.09,
            depthWrite: false,
        });

        this.vesselMat = new THREE.MeshStandardMaterial({
            color: new THREE.Color('#5c2e38'),
            roughness: 0.55,
            transparent: true,
            opacity: 0.14,
            depthWrite: false,
        });

        this.organMat = new THREE.MeshStandardMaterial({
            color: new THREE.Color('#394c66'),
            roughness: 0.65,
            transparent: true,
            opacity: 0.08,
            depthWrite: false,
        });
    }

    _buildOrganicAdiposeTissue() {
        // Unified MarchingCubes anatomical subcutaneous & visceral fat tissue (ZERO circles!)
        this.organicFatMesh = buildOrganicAdiposeMesh(this.sharedUniforms);
        this.organicFatMesh.material.depthWrite = false;
        this.organicFatMesh.material.side = THREE.FrontSide;
        this.organicFatMesh.renderOrder = 3;

        this.fatHighlightMeshes.push(this.organicFatMesh);
        this.group.add(this.organicFatMesh);
    }

    _loadMedicalGLB() {
        const loader = new GLTFLoader();
        loader.setMeshoptDecoder(MeshoptDecoder);

        loader.load(
            './assets/models/anatomy-male.glb',
            (gltf) => {
                const root = gltf.scene;
                root.scale.setScalar(GLB_SCALE);
                root.position.set(0, GLB_Y_OFFSET, 0);

                // Classify each mesh by top-level system ancestor (skin, skeleton, muscles, organs, vessels, nerves)
                for (const sysGroup of root.children) {
                    const sysName = (sysGroup.name || '').toLowerCase();

                    if (sysName === 'nerves') {
                        sysGroup.visible = false;
                        continue;
                    }

                    const skinNodes = [];
                    sysGroup.traverse((child) => {
                        if (!child.isMesh) return;
                        child.userData.tissueType = 'non-fat';
                        this.nonFatMeshes.push(child);

                        if (sysName === 'skin') {
                            skinNodes.push(child);
                        } else if (sysName === 'skeleton') {
                            // Hide foot bones inside shoes and skull/jaw/teeth behind opaque face skin
                            const k = (child.name || '').toLowerCase();
                            if (k.includes('foot') || k.includes('skull') || k.includes('mandible') || k.includes('teeth')) {
                                child.visible = false;
                            } else {
                                child.material = this.boneMat;
                                child.renderOrder = 1;
                            }
                        } else if (sysName === 'muscles') {
                            const k = (child.name || '').toLowerCase();
                            if (k.includes('foot')) {
                                child.visible = false;
                            } else {
                                child.material = this.muscleMat;
                                child.renderOrder = 1;
                            }
                        } else if (sysName === 'vessels') {
                            child.material = this.vesselMat;
                            child.renderOrder = 2;
                        } else if (sysName === 'organs') {
                            // Keep subtle heart & lungs silhouette only; hide digestive clutter inside belly fat
                            const k = (child.name || '').toLowerCase();
                            if (k.includes('heart') || k.includes('lung') || k.includes('trachea')) {
                                child.material = this.organMat;
                                child.renderOrder = 1;
                            } else {
                                child.visible = false;
                            }
                        }
                    });

                    for (const child of skinNodes) {
                        // Pass 1: Solid opaque head, face, neck, forearms, hands (depthWrite=true, zero overlap bugs!)
                        child.material = this.solidSkinMat;
                        child.renderOrder = 0;

                        // Pass 2: Translucent clinical X-ray clothed torso & denim jeans sharing exact geometry
                        const xrayClone = new THREE.Mesh(child.geometry, this.clothedXrayMat);
                        xrayClone.name = 'clothed_xray_garments';
                        xrayClone.position.copy(child.position);
                        xrayClone.rotation.copy(child.rotation);
                        xrayClone.scale.copy(child.scale);
                        xrayClone.renderOrder = 6;
                        xrayClone.userData.tissueType = 'non-fat';
                        this.nonFatMeshes.push(xrayClone);
                        child.parent.add(xrayClone);
                    }
                }

                this.glbRoot = root;
                this.group.add(root);
                this.loaded = true;
            },
            undefined,
            (err) => {
                console.error('Failed to load BodyParts3D anatomy-male.glb:', err);
            }
        );
    }

    update(elapsedTime, cameraDistance) {
        this.sharedUniforms.uTime.value = elapsedTime;
        const fade = THREE.MathUtils.smoothstep(cameraDistance, 0.75, 2.8);
        this.sharedUniforms.uBodyFade.value = fade;

        this.boneMat.opacity = 0.32 * fade;
        this.muscleMat.opacity = 0.09 * fade;
        this.vesselMat.opacity = 0.14 * fade;
        this.organMat.opacity = 0.08 * fade;

        if (this.glbRoot) {
            this.glbRoot.visible = fade > 0.01;
        }
        const solidFade = THREE.MathUtils.smoothstep(cameraDistance, 0.65, 1.8);
        if (this.shoesGroup) {
            this.shoesGroup.visible = solidFade > 0.02;
            this.shoeMat.opacity = solidFade;
            this.soleMat.opacity = solidFade;
        }
    }

    clampTargetToFatZone(target) {
        return clampToNearestFatDepot(target);
    }
}
