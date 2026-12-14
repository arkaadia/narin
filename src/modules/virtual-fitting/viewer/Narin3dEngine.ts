import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { FabricPreset, MannequinBodyType } from '../types/index.ts';

export type CameraPreset = 'front' | 'back' | 'left' | 'right' | 'three_quarter' | 'reset';
export type LightingPreset = 'atelier_warm' | 'daylight_soft' | 'editorial_contrast';

export interface GarmentTransformParams {
  positionX: number;
  positionY: number;
  positionZ: number;
  rotationX: number;
  rotationY: number;
  rotationZ: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
}

export interface GarmentAppearanceParams {
  colorHex: string;
  fabricPreset: FabricPreset;
  roughness: number;
  metalness: number;
  sheen: number;
  sheenRoughness: number;
  opacity: number;
  albedoUrl?: string | null;
  normalUrl?: string | null;
  roughnessUrl?: string | null;
  aoUrl?: string | null;
}

export interface Narin3dEngineCallbacks {
  onProgress?: (percent: number, stage: string) => void;
  onError?: (message: string) => void;
  onReady?: () => void;
}

const MORPH_ORDER: Exclude<MannequinBodyType, 'regular'>[] = ['slim', 'curvy', 'plus_size'];
const MORPH_TARGET_KEYS: Record<Exclude<MannequinBodyType, 'regular'>, string> = {
  slim: 'Slim',
  curvy: 'Curvy',
  plus_size: 'PlusSize',
};

const FALLBACK_SCALE_FACTORS: Record<MannequinBodyType, [number, number, number]> = {
  slim: [0.94, 1.0, 0.94],
  regular: [1.0, 1.0, 1.0],
  curvy: [1.055, 1.0, 1.06],
  plus_size: [1.135, 1.0, 1.13],
};

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export class Narin3dEngine {
  private container: HTMLElement;
  private isSoftwareGl: boolean;
  private callbacks: Narin3dEngineCallbacks;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private pmremGenerator: THREE.PMREMGenerator;
  private envTarget: THREE.WebGLRenderTarget;

  private hemiLight: THREE.HemisphereLight;
  private keyLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private floorMesh: THREE.Mesh;

  private mannequinAnchor: THREE.Group;
  private mannequinRoot: THREE.Object3D | null = null;
  private garmentAnchor: THREE.Group;
  private garmentRoot: THREE.Object3D | null = null;
  private loadedMannequinUrl: string | null = null;
  private loadedGarmentUrl: string | null = null;

  private gltfLoader: GLTFLoader;
  private dracoLoader: DRACOLoader;
  private ktx2Loader: KTX2Loader;
  private textureLoader: THREE.TextureLoader;
  private textureCache = new Map<string, THREE.Texture>();

  private currentMorphWeights: Record<Exclude<MannequinBodyType, 'regular'>, number> = {
    slim: 0,
    curvy: 0,
    plus_size: 0,
  };
  private targetMorphWeights: Record<Exclude<MannequinBodyType, 'regular'>, number> = {
    slim: 0,
    curvy: 0,
    plus_size: 0,
  };
  private activeBodyType: MannequinBodyType = 'regular';
  private activeTransform: GarmentTransformParams = {
    positionX: 0,
    positionY: 0,
    positionZ: 0,
    rotationX: 0,
    rotationY: 0,
    rotationZ: 0,
    scaleX: 1,
    scaleY: 1,
    scaleZ: 1,
  };
  private activeAppearance: GarmentAppearanceParams | null = null;
  private garmentHasMorphTargets = false;

  private camGoalPos: THREE.Vector3 | null = null;
  private camGoalTarget: THREE.Vector3 | null = null;
  private autoRotate = false;

  private rafId: number | null = null;
  private renderScheduled = false;
  private disposed = false;
  private lastTick = performance.now();
  private resizeObserver: ResizeObserver;
  private modelToken = 0;

  constructor(
    container: HTMLElement,
    options: {
      backgroundHex?: string;
      lightingPreset?: LightingPreset;
      isSoftwareGl?: boolean;
      callbacks?: Narin3dEngineCallbacks;
    } = {},
  ) {
    this.container = container;
    this.isSoftwareGl = Boolean(options.isSoftwareGl);
    this.callbacks = options.callbacks || {};

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    const width = Math.max(240, container.clientWidth || 640);
    const height = Math.max(240, container.clientHeight || 520);
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.touchAction = 'none';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(options.backgroundHex || '#F5EFE6');

    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envTarget = this.pmremGenerator.fromScene(roomEnv, 0.04);
    roomEnv.dispose();
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.72;

    this.camera = new THREE.PerspectiveCamera(34, width / height, 0.08, 40);
    const initDist = 3.42;
    this.camera.position.set(0.46, 0.96, initDist);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0.86, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.enablePan = false;
    this.controls.minDistance = 0.72;
    this.controls.maxDistance = 5.6;
    this.controls.minPolarAngle = 0.2;
    this.controls.maxPolarAngle = Math.PI * 0.54;
    this.controls.addEventListener('start', () => {
      this.camGoalPos = null;
      this.camGoalTarget = null;
      this.requestRender();
    });
    this.controls.addEventListener('change', () => {
      if (this.isSoftwareGl) this.requestRender();
    });

    // Studio 3-point lighting rig
    this.hemiLight = new THREE.HemisphereLight('#FFFDF9', '#DFD3C3', 0.9);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight('#FFF5E8', 2.25);
    this.keyLight.position.set(2.4, 3.8, 2.8);
    if (!this.isSoftwareGl) {
      this.keyLight.castShadow = true;
      this.keyLight.shadow.mapSize.set(1024, 1024);
      this.keyLight.shadow.camera.near = 0.5;
      this.keyLight.shadow.camera.far = 10;
      this.keyLight.shadow.camera.left = -1.6;
      this.keyLight.shadow.camera.right = 1.6;
      this.keyLight.shadow.camera.top = 2.5;
      this.keyLight.shadow.camera.bottom = -0.5;
      this.keyLight.shadow.bias = -0.0004;
    }
    this.scene.add(this.keyLight);

    this.fillLight = new THREE.DirectionalLight('#EDE3DF', 0.85);
    this.fillLight.position.set(-2.6, 1.9, 1.6);
    this.scene.add(this.fillLight);

    this.rimLight = new THREE.DirectionalLight('#FFF6F2', 1.15);
    this.rimLight.position.set(-0.6, 2.7, -2.5);
    this.scene.add(this.rimLight);

    const floorGeo = new THREE.CircleGeometry(1.7, 48);
    const floorMat = new THREE.MeshStandardMaterial({
      color: '#EAE1D5',
      roughness: 0.92,
      metalness: 0.02,
    });
    this.floorMesh = new THREE.Mesh(floorGeo, floorMat);
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.position.y = 0;
    this.floorMesh.receiveShadow = !this.isSoftwareGl;
    this.scene.add(this.floorMesh);

    this.mannequinAnchor = new THREE.Group();
    this.mannequinAnchor.name = 'NarinMannequinAnchor';
    this.scene.add(this.mannequinAnchor);

    this.garmentAnchor = new THREE.Group();
    this.garmentAnchor.name = 'NarinGarmentAnchor';
    this.scene.add(this.garmentAnchor);

    // Self-hosted loaders & decoders (Zero external CDNs)
    this.dracoLoader = new DRACOLoader();
    this.dracoLoader.setDecoderPath('/3d-decoders/draco/');

    this.ktx2Loader = new KTX2Loader();
    this.ktx2Loader.setTranscoderPath('/3d-decoders/basis/');
    this.ktx2Loader.detectSupport(this.renderer);

    this.gltfLoader = new GLTFLoader();
    this.gltfLoader.setDRACOLoader(this.dracoLoader);
    this.gltfLoader.setKTX2Loader(this.ktx2Loader);
    this.gltfLoader.setMeshoptDecoder(MeshoptDecoder);

    this.textureLoader = new THREE.TextureLoader();

    this.setLightingPreset(options.lightingPreset || 'atelier_warm');

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
    this.handleResize();
    this.setCameraPreset('reset');
    if (this.camGoalPos && this.camGoalTarget) {
      this.camera.position.copy(this.camGoalPos);
      this.controls.target.copy(this.camGoalTarget);
      this.camGoalPos = null;
      this.camGoalTarget = null;
      this.controls.update();
    }

    if (!this.isSoftwareGl) {
      this.startLoop();
    } else {
      this.requestRender();
    }
  }

  public setBackgroundColor(hex: string): void {
    try {
      this.scene.background = new THREE.Color(hex || '#F5EFE6');
      this.requestRender();
    } catch {
      // ignore malformed hex
    }
  }

  public setLightingPreset(preset: LightingPreset): void {
    if (preset === 'daylight_soft') {
      this.hemiLight.color.set('#FFFFFF');
      this.hemiLight.groundColor.set('#E2DCD3');
      this.hemiLight.intensity = 1.05;
      this.keyLight.color.set('#FFFFFF');
      this.keyLight.intensity = 2.0;
      this.fillLight.color.set('#EEF2F6');
      this.fillLight.intensity = 1.0;
      this.rimLight.intensity = 0.95;
      this.renderer.toneMappingExposure = 1.0;
    } else if (preset === 'editorial_contrast') {
      this.hemiLight.color.set('#FFF8F0');
      this.hemiLight.groundColor.set('#C9BCB0');
      this.hemiLight.intensity = 0.65;
      this.keyLight.color.set('#FFF1DE');
      this.keyLight.intensity = 2.65;
      this.fillLight.color.set('#DFD4CE');
      this.fillLight.intensity = 0.55;
      this.rimLight.color.set('#FFE9E3');
      this.rimLight.intensity = 1.45;
      this.renderer.toneMappingExposure = 1.06;
    } else {
      // atelier_warm
      this.hemiLight.color.set('#FFFDF9');
      this.hemiLight.groundColor.set('#DFD3C3');
      this.hemiLight.intensity = 0.9;
      this.keyLight.color.set('#FFF5E8');
      this.keyLight.intensity = 2.25;
      this.fillLight.color.set('#EDE3DF');
      this.fillLight.intensity = 0.85;
      this.rimLight.color.set('#FFF6F2');
      this.rimLight.intensity = 1.15;
      this.renderer.toneMappingExposure = 1.02;
    }
    this.requestRender();
  }

  public async loadModels(params: {
    mannequinUrl: string | null;
    garmentUrl: string | null;
    bodyType?: MannequinBodyType;
    transform?: GarmentTransformParams;
    appearance?: GarmentAppearanceParams | null;
  }): Promise<void> {
    const token = ++this.modelToken;
    const { mannequinUrl, garmentUrl, bodyType, transform, appearance } = params;

    if (bodyType) {
      this.setBodyType(bodyType, true);
    }
    if (transform) {
      this.activeTransform = { ...transform };
    }
    if (appearance !== undefined) {
      this.activeAppearance = appearance;
    }

    try {
      const tasks: Promise<void>[] = [];

      if (mannequinUrl && mannequinUrl !== this.loadedMannequinUrl) {
        this.callbacks.onProgress?.(15, 'در حال بارگذاری مانکن سه‌بعدی...');
        tasks.push(
          this.loadGltfUrl(mannequinUrl).then((gltf) => {
            if (this.disposed || token !== this.modelToken) {
              this.disposeObjectTree(gltf.scene);
              return;
            }
            if (this.mannequinRoot) {
              this.mannequinAnchor.remove(this.mannequinRoot);
              this.disposeObjectTree(this.mannequinRoot);
            }
            this.mannequinRoot = gltf.scene;
            this.configureLoadedHierarchy(this.mannequinRoot, false);
            this.mannequinAnchor.add(this.mannequinRoot);
            this.loadedMannequinUrl = mannequinUrl;
          }),
        );
      }

      if (garmentUrl && garmentUrl !== this.loadedGarmentUrl) {
        this.callbacks.onProgress?.(45, 'در حال بارگذاری مدل سه‌بعدی لباس...');
        tasks.push(
          this.loadGltfUrl(garmentUrl).then((gltf) => {
            if (this.disposed || token !== this.modelToken) {
              this.disposeObjectTree(gltf.scene);
              return;
            }
            if (this.garmentRoot) {
              this.garmentAnchor.remove(this.garmentRoot);
              this.disposeObjectTree(this.garmentRoot);
            }
            this.garmentRoot = gltf.scene;
            this.garmentHasMorphTargets = this.detectMorphTargets(this.garmentRoot);
            this.configureLoadedHierarchy(this.garmentRoot, true);
            this.garmentAnchor.add(this.garmentRoot);
            this.loadedGarmentUrl = garmentUrl;
          }),
        );
      } else if (!garmentUrl && this.garmentRoot) {
        this.garmentAnchor.remove(this.garmentRoot);
        this.disposeObjectTree(this.garmentRoot);
        this.garmentRoot = null;
        this.loadedGarmentUrl = null;
      }

      await Promise.all(tasks);
      if (this.disposed || token !== this.modelToken) return;

      this.applyBodyTypeImmediately();
      this.applyGarmentTransform();
      if (this.activeAppearance) {
        await this.applyGarmentAppearance(this.activeAppearance);
      }

      this.callbacks.onProgress?.(100, 'آماده');
      this.callbacks.onReady?.();
      this.requestRender();
    } catch (err) {
      if (this.disposed || token !== this.modelToken) return;
      this.callbacks.onError?.(
        err instanceof Error ? err.message : 'خطا در بارگذاری فایل سه‌بعدی GLB',
      );
    }
  }

  public setBodyType(bodyType: MannequinBodyType, instant = false): void {
    this.activeBodyType = bodyType;
    this.targetMorphWeights = {
      slim: bodyType === 'slim' ? 1 : 0,
      curvy: bodyType === 'curvy' ? 1 : 0,
      plus_size: bodyType === 'plus_size' ? 1 : 0,
    };
    if (instant || this.isSoftwareGl) {
      this.applyBodyTypeImmediately();
    }
    this.requestRender();
  }

  public setGarmentTransform(transform: GarmentTransformParams): void {
    this.activeTransform = { ...transform };
    this.applyGarmentTransform();
    this.requestRender();
  }

  public async applyGarmentAppearance(appearance: GarmentAppearanceParams): Promise<void> {
    this.activeAppearance = { ...appearance };
    if (!this.garmentRoot) return;

    const [albedoTex, normalTex, roughTex, aoTex] = await Promise.all([
      appearance.albedoUrl ? this.loadTexture(appearance.albedoUrl, true) : Promise.resolve(null),
      appearance.normalUrl ? this.loadTexture(appearance.normalUrl, false) : Promise.resolve(null),
      appearance.roughnessUrl ? this.loadTexture(appearance.roughnessUrl, false) : Promise.resolve(null),
      appearance.aoUrl ? this.loadTexture(appearance.aoUrl, false) : Promise.resolve(null),
    ]);

    if (this.disposed || !this.garmentRoot) return;

    const targetColor = new THREE.Color(appearance.colorHex || '#C89B9B');

    this.garmentRoot.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh) return;

      // Preserve metallic hardware clasps/rings/straps details without flat-tinting them
      const lowerName = (mesh.name || '').toLowerCase();
      if (lowerName.includes('clasp') || lowerName.includes('hardware') || lowerName.includes('metal')) {
        return;
      }

      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const nextMats = mats.map((oldMat) => {
        if (!oldMat) return oldMat;
        const oldName = oldMat.name?.toLowerCase() || '';
        if (oldName.includes('hardware') || oldName.includes('rosegold') || oldName.includes('clasp')) {
          return oldMat;
        }

        const phys =
          oldMat instanceof THREE.MeshPhysicalMaterial
            ? oldMat
            : new THREE.MeshPhysicalMaterial();

        phys.name = oldMat.name || 'GarmentFabric';
        phys.color.copy(targetColor);
        phys.roughness = THREE.MathUtils.clamp(appearance.roughness, 0.05, 1);
        phys.metalness = THREE.MathUtils.clamp(appearance.metalness, 0, 1);
        phys.sheen = THREE.MathUtils.clamp(appearance.sheen, 0, 1);
        phys.sheenRoughness = THREE.MathUtils.clamp(appearance.sheenRoughness, 0.05, 1);
        phys.sheenColor.copy(targetColor).lerp(new THREE.Color('#FFFFFF'), 0.45);
        phys.side = THREE.DoubleSide;

        const isSemiSheer =
          appearance.opacity < 0.99 ||
          appearance.fabricPreset === 'lace' ||
          appearance.fabricPreset === 'mesh';
        phys.transparent = isSemiSheer;
        phys.opacity = THREE.MathUtils.clamp(appearance.opacity, 0.25, 1);

        if (albedoTex) phys.map = albedoTex;
        else if (phys.map && oldMat !== phys) phys.map = (oldMat as THREE.MeshStandardMaterial).map || null;
        if (normalTex) phys.normalMap = normalTex;
        if (roughTex) phys.roughnessMap = roughTex;
        if (aoTex) phys.aoMap = aoTex;

        phys.needsUpdate = true;
        if (oldMat !== phys) oldMat.dispose();
        return phys;
      });

      mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0];
    });

    this.requestRender();
  }

  private getFullBodyDistance(): number {
    const halfFovRad = THREE.MathUtils.degToRad(this.camera.fov * 0.5);
    const aspect = Math.max(0.55, this.camera.aspect || 1);
    const minDistForHeight = 1.06 / Math.tan(halfFovRad); // ~3.46m for y ∈ [0, 1.72] + padding
    const minDistForWidth = 0.62 / (Math.tan(halfFovRad) * aspect);
    return Math.max(3.42, minDistForHeight, minDistForWidth);
  }

  public setCameraPreset(preset: CameraPreset): void {
    const d = this.getFullBodyDistance();
    const goalTarget = new THREE.Vector3(0, 0.86, 0);
    const goalPos = new THREE.Vector3(d * 0.14, 0.94, d * 0.99);

    if (preset === 'front') {
      goalPos.set(0, 0.92, d);
    } else if (preset === 'back') {
      goalPos.set(0, 0.92, -d);
    } else if (preset === 'left') {
      goalPos.set(-d, 0.92, 0.18);
    } else if (preset === 'right') {
      goalPos.set(d, 0.92, 0.18);
    } else if (preset === 'three_quarter') {
      goalPos.set(d * 0.57, 1.04, d * 0.82);
    } else {
      // reset
      goalPos.set(d * 0.14, 0.94, d * 0.99);
    }

    if (this.isSoftwareGl) {
      this.camera.position.copy(goalPos);
      this.controls.target.copy(goalTarget);
      this.controls.update();
      this.requestRender();
      return;
    }

    this.camGoalPos = goalPos;
    this.camGoalTarget = goalTarget;
  }

  public zoomBy(multiplier: number): void {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const currentDist = offset.length();
    const nextDist = THREE.MathUtils.clamp(
      currentDist * multiplier,
      this.controls.minDistance,
      this.controls.maxDistance,
    );
    offset.setLength(nextDist);
    this.camera.position.copy(this.controls.target).add(offset);
    this.camGoalPos = null;
    this.controls.update();
    this.requestRender();
  }

  public setAutoRotate(enabled: boolean): void {
    this.autoRotate = enabled && !this.isSoftwareGl;
    this.controls.autoRotate = this.autoRotate;
    this.controls.autoRotateSpeed = 1.3;
    this.requestRender();
  }

  private loadGltfUrl(url: string): Promise<GLTF> {
    return new Promise((resolve, reject) => {
      this.gltfLoader.load(
        url,
        (gltf) => resolve(gltf),
        undefined,
        (err) => reject(err instanceof Error ? err : new Error('فایل سه‌بعدی بارگذاری نشد.')),
      );
    });
  }

  private loadTexture(url: string, isColorMap: boolean): Promise<THREE.Texture | null> {
    const cacheKey = `${isColorMap ? 'srgb' : 'lin'}:${url}`;
    const cached = this.textureCache.get(cacheKey);
    if (cached) return Promise.resolve(cached);

    return new Promise((resolve) => {
      this.textureLoader.load(
        url,
        (tex) => {
          tex.colorSpace = isColorMap ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          tex.flipY = false;
          tex.anisotropy = 4;
          this.textureCache.set(cacheKey, tex);
          resolve(tex);
        },
        undefined,
        () => resolve(null),
      );
    });
  }

  private configureLoadedHierarchy(root: THREE.Object3D, isGarment: boolean): void {
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = !this.isSoftwareGl;
      mesh.receiveShadow = !this.isSoftwareGl;
      if (isGarment) {
        mesh.renderOrder = 2;
      }
    });
  }

  private detectMorphTargets(root: THREE.Object3D): boolean {
    let found = false;
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh && mesh.morphTargetInfluences && mesh.morphTargetInfluences.length > 0) {
        found = true;
      }
    });
    return found;
  }

  private applyMorphWeightsToTree(root: THREE.Object3D | null): void {
    if (!root) return;
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.morphTargetInfluences || !mesh.morphTargetDictionary) return;
      for (const k of MORPH_ORDER) {
        const targetName = MORPH_TARGET_KEYS[k];
        const idx = mesh.morphTargetDictionary[targetName];
        if (typeof idx === 'number' && idx < mesh.morphTargetInfluences.length) {
          mesh.morphTargetInfluences[idx] = this.currentMorphWeights[k];
        }
      }
    });
  }

  private applyBodyTypeImmediately(): void {
    for (const k of MORPH_ORDER) {
      this.currentMorphWeights[k] = this.targetMorphWeights[k];
    }
    this.applyMorphWeightsToTree(this.mannequinRoot);
    this.applyMorphWeightsToTree(this.garmentRoot);
    this.applyGarmentTransform();
  }

  private applyGarmentTransform(): void {
    const t = this.activeTransform;
    this.garmentAnchor.position.set(t.positionX, t.positionY, t.positionZ);
    this.garmentAnchor.rotation.set(
      degToRad(t.rotationX),
      degToRad(t.rotationY),
      degToRad(t.rotationZ),
    );

    if (this.garmentHasMorphTargets) {
      this.garmentAnchor.scale.set(t.scaleX, t.scaleY, t.scaleZ);
    } else {
      const [fx, fy, fz] = FALLBACK_SCALE_FACTORS[this.activeBodyType];
      this.garmentAnchor.scale.set(t.scaleX * fx, t.scaleY * fy, t.scaleZ * fz);
    }
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(240, this.container.clientWidth || 640);
    const height = Math.max(240, this.container.clientHeight || 520);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.requestRender();
  }

  private startLoop(): void {
    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTick) / 1000));
      this.lastTick = now;

      let morphDirty = false;
      for (const k of MORPH_ORDER) {
        const diff = Math.abs(this.currentMorphWeights[k] - this.targetMorphWeights[k]);
        if (diff > 0.0005) {
          this.currentMorphWeights[k] = THREE.MathUtils.damp(
            this.currentMorphWeights[k],
            this.targetMorphWeights[k],
            10,
            dt,
          );
          morphDirty = true;
        } else if (diff > 0) {
          this.currentMorphWeights[k] = this.targetMorphWeights[k];
          morphDirty = true;
        }
      }
      if (morphDirty) {
        this.applyMorphWeightsToTree(this.mannequinRoot);
        this.applyMorphWeightsToTree(this.garmentRoot);
      }

      if (this.camGoalPos && this.camGoalTarget) {
        const alpha = 1 - Math.exp(-8 * dt);
        this.camera.position.lerp(this.camGoalPos, alpha);
        this.controls.target.lerp(this.camGoalTarget, alpha);
        if (
          this.camera.position.distanceTo(this.camGoalPos) < 0.01 &&
          this.controls.target.distanceTo(this.camGoalTarget) < 0.01
        ) {
          this.camera.position.copy(this.camGoalPos);
          this.controls.target.copy(this.camGoalTarget);
          this.camGoalPos = null;
          this.camGoalTarget = null;
        }
      }

      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public requestRender(): void {
    if (this.disposed || !this.isSoftwareGl || this.renderScheduled) return;
    this.renderScheduled = true;
    requestAnimationFrame(() => {
      this.renderScheduled = false;
      if (this.disposed) return;
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    });
  }

  private disposeObjectTree(root: THREE.Object3D): void {
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.geometry) mesh.geometry.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (mat) mat.dispose();
      }
    });
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver.disconnect();
    this.controls.dispose();

    if (this.mannequinRoot) this.disposeObjectTree(this.mannequinRoot);
    if (this.garmentRoot) this.disposeObjectTree(this.garmentRoot);
    this.floorMesh.geometry.dispose();
    (this.floorMesh.material as THREE.Material).dispose();

    this.textureCache.forEach((tex) => tex.dispose());
    this.textureCache.clear();
    this.envTarget.dispose();
    this.pmremGenerator.dispose();
    this.dracoLoader.dispose();
    this.ktx2Loader.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
