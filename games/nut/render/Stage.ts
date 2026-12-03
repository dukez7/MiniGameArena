import {
  NeutralToneMapping,
  Box3,
  DirectionalLight,
  HemisphereLight,
  Object3D,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  Raycaster,
  Scene,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/** Camera pitch below the horizon, in radians. */
const PITCH = (48 * Math.PI) / 180;

/** Renderer, camera, lights and picking. Owns the render loop. */
export class Stage {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(32, 1, 0.1, 200);
  readonly renderer: WebGLRenderer;
  /** Called on every resize, after the camera aspect has been updated. */
  onResize: (() => void) | null = null;
  private readonly canvas: HTMLCanvasElement;
  private readonly raycaster = new Raycaster();
  private readonly observer: ResizeObserver;
  private fitBox: Box3 | null = null;
  private readonly light: DirectionalLight;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const r = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.outputColorSpace = SRGBColorSpace;
    r.toneMapping = NeutralToneMapping;
    // Neutral keeps the nut colours saturated; ACES washed the brights to pastel.
    r.toneMappingExposure = 0.95;
    r.shadowMap.enabled = true;
    r.shadowMap.type = PCFSoftShadowMap;
    this.renderer = r;

    const pmrem = new PMREMGenerator(r);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.85;
    pmrem.dispose();

    this.scene.add(new HemisphereLight(0xc9c2ff, 0x1a1440, 0.6));
    const light = new DirectionalLight(0xffffff, 1.6);
    light.position.set(4, 12, 7);
    light.castShadow = true;
    light.shadow.mapSize.set(2048, 2048);
    light.shadow.bias = -0.0004;
    light.shadow.normalBias = 0.02;
    this.scene.add(light, light.target);
    this.light = light;

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
    r.setAnimationLoop(() => r.render(this.scene, this.camera));
  }

  get aspect(): number {
    return this.camera.aspect;
  }

  /** Points the camera at the box from the front and above, as close as fits the viewport. */
  fit(box: Box3): void {
    this.fitBox = box.clone();
    const center = box.getCenter(new Vector3());
    const back = new Vector3(0, Math.sin(PITCH), Math.cos(PITCH)); // from target towards camera
    const up = new Vector3(0, Math.cos(PITCH), -Math.sin(PITCH));
    const right = new Vector3(1, 0, 0);
    const tanV = Math.tan((this.camera.fov * Math.PI) / 360);
    const tanH = tanV * this.camera.aspect;
    const margin = 1.08;
    let dist = 0;
    for (let i = 0; i < 8; i++) {
      const p = new Vector3(
        i & 1 ? box.max.x : box.min.x,
        i & 2 ? box.max.y : box.min.y,
        i & 4 ? box.max.z : box.min.z,
      ).sub(center);
      const z = p.dot(back);
      dist = Math.max(dist, z + (Math.abs(p.dot(right)) * margin) / tanH, z + (Math.abs(p.dot(up)) * margin) / tanV);
    }
    this.camera.position.copy(center).addScaledVector(back, dist);
    this.camera.lookAt(center);
    this.camera.updateProjectionMatrix();

    // Keep the shadow camera tight around the board.
    const size = box.getSize(new Vector3());
    const half = Math.max(size.x, size.z) * 0.75 + 1;
    const sc = this.light.shadow.camera;
    sc.left = -half;
    sc.right = half;
    sc.top = half;
    sc.bottom = -half;
    sc.far = 40;
    sc.updateProjectionMatrix();
    this.light.target.position.copy(center);
    this.light.position.copy(center).add(new Vector3(4, 12, 7));
  }

  /** First target hit under the given client point, or null. */
  pick(clientX: number, clientY: number, targets: Object3D[]): Object3D | null {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    // Meshes may have just been moved by Animator.finish(); world matrices only refresh on render.
    this.scene.updateMatrixWorld();
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    return hit ? hit.object : null;
  }

  /** Projects a world point to client pixels. */
  toClient(p: Vector3): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const v = p.clone().project(this.camera);
    return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
  }

  dispose(): void {
    this.observer.disconnect();
    this.renderer.setAnimationLoop(null);
    this.renderer.dispose();
  }

  private resize(): void {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.onResize?.();
    if (this.fitBox) this.fit(this.fitBox);
  }
}
