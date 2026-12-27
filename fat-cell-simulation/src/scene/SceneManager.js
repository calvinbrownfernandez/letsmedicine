/**
 * SceneManager.js
 *
 * Manages WebGLRenderer, EffectComposer, dynamic depth near-plane across the ~400x scale span
 * from full 1.78m clothed body down to ~95µm adipocytes, cursor-guided zooming into ANY
 * highlighted fat deposit, and strict adipose-only camera target locking.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
    FOCAL_CENTER,
    BODY_OVERVIEW_TARGET,
    ADIPOSE_DEPOTS,
    clampToNearestFatDepot,
} from '../anatomy/HumanBodyModel.js';

export class SceneManager {
    constructor(container, humanBody, options = {}) {
        this.container = container;
        this.humanBody = humanBody;
        this.embedMode = Boolean(options.embedMode);
        this.wheelZoomUnlocked = !this.embedMode;
        this.onZoomLockChange = options.onZoomLockChange || null;

        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color('#060c17');
        this.scene.fog = new THREE.FogExp2('#060c17', 0.010);

        const width = container.clientWidth || window.innerWidth;
        const height = container.clientHeight || window.innerHeight;

        this.camera = new THREE.PerspectiveCamera(42, width / height, 0.003, 150);
        // Start deeply zoomed into the stomach subcutaneous fat lobule (~10 cells visible)
        this.camera.position.set(
            FOCAL_CENTER.x + 0.024,
            FOCAL_CENTER.y + 0.014,
            FOCAL_CENTER.z + 0.168
        );

        this.renderer = new THREE.WebGLRenderer({
            antialias: true,
            powerPreference: 'high-performance',
        });
        this.renderer.setSize(width, height);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.08;
        container.appendChild(this.renderer.domElement);

        const pmrem = new THREE.PMREMGenerator(this.renderer);
        this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
        this.scene.environment = this.envRT.texture;
        this.scene.environmentIntensity = 0.36;
        pmrem.dispose();

        this.composer = new EffectComposer(this.renderer);
        this.composer.addPass(new RenderPass(this.scene, this.camera));
        this.bloomPass = new UnrealBloomPass(
            new THREE.Vector2(width, height),
            0.24,
            0.55,
            0.74
        );
        this.composer.addPass(this.bloomPass);
        this.composer.addPass(new OutputPass());

        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.target.copy(FOCAL_CENTER);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.07;
        this.controls.minDistance = 0.068;
        this.controls.maxDistance = 42.0;
        this.controls.zoomSpeed = 1.55;
        this.controls.panSpeed = 0.72;
        this.controls.rotateSpeed = 0.75;
        this.controls.enableZoom = this.wheelZoomUnlocked;
        this.controls.update();

        this._flight = null;
        this._pointerNDC = new THREE.Vector2(0, 0);
        this._raycaster = new THREE.Raycaster();
        this._desiredZoomTarget = FOCAL_CENTER.clone();
        this._hasCustomZoomTarget = false;

        this._setupLighting();
        this._setupBackdropStage();
        this._bindEvents();
    }

    _setupLighting() {
        const hemi = new THREE.HemisphereLight('#94bdf0', '#181412', 0.68);
        this.scene.add(hemi);

        const keyLight = new THREE.DirectionalLight('#fff3dc', 1.68);
        keyLight.position.set(7.5, 11.5, 9.8);
        this.scene.add(keyLight);

        const rimLight = new THREE.DirectionalLight('#4a86e8', 0.98);
        rimLight.position.set(-8.0, 5.5, -9.0);
        this.scene.add(rimLight);

        const fillLight = new THREE.DirectionalLight('#ffd7a8', 0.48);
        fillLight.position.set(-4.0, -3.0, 6.0);
        this.scene.add(fillLight);

        this.adiposeLight = new THREE.PointLight('#ffbe45', 1.15, 7.5, 1.8);
        this.adiposeLight.position.copy(FOCAL_CENTER);
        this.scene.add(this.adiposeLight);
    }

    _setupBackdropStage() {
        const ringGeo = new THREE.RingGeometry(2.6, 4.1, 64);
        const ringMat = new THREE.MeshBasicMaterial({
            color: '#1b3554',
            transparent: true,
            opacity: 0.35,
            side: THREE.DoubleSide,
            depthWrite: false,
        });
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.rotation.x = -Math.PI * 0.5;
        ring.position.y = -11.68;
        this.scene.add(ring);

        const discGeo = new THREE.CircleGeometry(2.6, 48);
        const discMat = new THREE.MeshBasicMaterial({
            color: '#0c1829',
            transparent: true,
            opacity: 0.55,
            depthWrite: false,
        });
        const disc = new THREE.Mesh(discGeo, discMat);
        disc.rotation.x = -Math.PI * 0.5;
        disc.position.y = -11.69;
        this.scene.add(disc);
    }

    _bindEvents() {
        this._onResize = () => {
            const width = this.container.clientWidth || window.innerWidth;
            const height = this.container.clientHeight || window.innerHeight;
            this.camera.aspect = width / height;
            this.camera.updateProjectionMatrix();
            this.renderer.setSize(width, height);
            this.composer.setSize(width, height);
            this.bloomPass.setSize(width, height);
        };
        window.addEventListener('resize', this._onResize);

        const dom = this.renderer.domElement;
        dom.addEventListener('pointermove', (e) => {
            const rect = dom.getBoundingClientRect();
            this._pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
            this._pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        });

        // Cursor-guided zoom: when scrolling inward over ANY highlighted fat tissue, steer toward that point!
        dom.addEventListener('wheel', (e) => {
            if (e.deltaY >= 0) return; // Only steer on zoom-in
            const camDist = this.camera.position.distanceTo(this.controls.target);
            if (camDist < 1.6) return;

            this._raycaster.setFromCamera(this._pointerNDC, this.camera);
            const hits = this._raycaster.intersectObjects(this.humanBody.fatHighlightMeshes, false);
            if (hits.length > 0) {
                const hit = hits[0];
                // Step slightly inward along ray direction into the subcutaneous fat mantle
                const interiorPt = hit.point.clone().addScaledVector(this._raycaster.ray.direction, 0.14);
                clampToNearestFatDepot(interiorPt);
                this._desiredZoomTarget.copy(interiorPt);
                this._hasCustomZoomTarget = true;
                this.controls.target.lerp(interiorPt, 0.25);
            }
        }, { passive: true });

        this.controls.addEventListener('start', () => {
            this._flight = null;
        });

        if (this.embedMode) {
            const setZoomUnlocked = (unlocked) => {
                if (this.wheelZoomUnlocked === unlocked) return;
                this.wheelZoomUnlocked = unlocked;
                this.controls.enableZoom = unlocked;
                if (this.onZoomLockChange) this.onZoomLockChange(unlocked);
            };
            dom.addEventListener('pointerdown', () => setZoomUnlocked(true));
            window.addEventListener('focus', () => setZoomUnlocked(true));
            window.addEventListener('blur', () => setZoomUnlocked(false));
        }
    }

    zoomBy(factor) {
        this._flight = null;
        const offset = this.camera.position.clone().sub(this.controls.target);
        const currentDist = offset.length();
        const nextDist = THREE.MathUtils.clamp(
            currentDist * factor,
            this.controls.minDistance,
            this.controls.maxDistance
        );
        offset.setLength(nextDist);
        this.camera.position.copy(this.controls.target).add(offset);
        this.controls.update();
    }

    flyTo(targetPos, cameraPos, duration = 1.15) {
        this._flight = {
            startCam: this.camera.position.clone(),
            endCam: cameraPos.clone(),
            startTarget: this.controls.target.clone(),
            endTarget: targetPos.clone(),
            elapsed: 0,
            duration,
        };
    }

    flyToMicroView(targetPoint = FOCAL_CENTER) {
        const t = clampToNearestFatDepot(targetPoint.clone());
        this._desiredZoomTarget.copy(t);
        this._hasCustomZoomTarget = true;
        // Approach from anterior-slightly-angled view
        const dir = new THREE.Vector3(0.024, 0.014, 0.168);
        if (t.z < 0) dir.z = -0.168; // Approach posterior depots from behind
        this.flyTo(t, t.clone().add(dir), 1.15);
    }

    flyToDepot(depotId) {
        const depot = ADIPOSE_DEPOTS.find((d) => d.id === depotId);
        if (!depot) return;
        const focus = depot.center.clone();
        if (depot.id === 'stomach_subq') focus.copy(FOCAL_CENTER);
        this.flyToMicroView(focus);
    }

    flyToBodyView() {
        const zDist = this.embedMode ? 31.0 : 34.5;
        this.flyTo(
            BODY_OVERVIEW_TARGET.clone(),
            new THREE.Vector3(2.2, 0.4, zDist),
            1.25
        );
    }

    getCameraDistanceToTarget() {
        return this.camera.position.distanceTo(this.controls.target);
    }

    update(dt, elapsedTime) {
        if (this._flight) {
            this._flight.elapsed += dt;
            const raw = Math.min(1, this._flight.elapsed / this._flight.duration);
            const t = raw < 0.5 ? 4 * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 3) / 2;
            this.camera.position.lerpVectors(this._flight.startCam, this._flight.endCam, t);
            this.controls.target.lerpVectors(this._flight.startTarget, this._flight.endTarget, t);
            if (raw >= 1) {
                this._flight = null;
            }
        } else {
            const dist = this.camera.position.distanceTo(this.controls.target);
            if (dist > 11.5) {
                // Smoothly center the full clothed body at macro distances
                const blend = THREE.MathUtils.smoothstep(dist, 11.5, 19.5);
                this.controls.target.lerp(BODY_OVERVIEW_TARGET, blend * 0.08);
            } else {
                // Clamp orbit target strictly inside the nearest body fat depot (never non-fat anatomy!)
                this.humanBody.clampTargetToFatZone(this.controls.target);
            }
        }

        this.controls.update();

        // Continuous dynamic near-plane scaling prevents Z-fighting from 24.5m body down to 0.07 cell view
        const camDist = this.camera.position.distanceTo(this.controls.target);
        const desiredNear = THREE.MathUtils.clamp(camDist * 0.032, 0.0025, 0.35);
        if (Math.abs(this.camera.near - desiredNear) / this.camera.near > 0.12) {
            this.camera.near = desiredNear;
            this.camera.updateProjectionMatrix();
        }

        this.humanBody.update(elapsedTime, camDist);
        this.composer.render();
    }
}
