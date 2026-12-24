declare module "three" {
  export class WebGLRenderer {
    constructor(params?: Record<string, any>);
    setPixelRatio(value: number): void;
    setClearColor(color: number, alpha?: number): void;
    setSize(width: number, height: number, updateStyle?: boolean): void;
    render(scene: Scene, camera: Camera): void;
    dispose(): void;
  }
  export class Object3D {
    visible: boolean;
    position: Vector3;
    up: Vector3;
    matrix: Matrix4;
    matrixAutoUpdate: boolean;
    matrixWorldNeedsUpdate: boolean;
    frustumCulled: boolean;
    add(...objects: Object3D[]): this;
    lookAt(x: number, y: number, z: number): void;
  }
  export class Scene extends Object3D {}
  export class Group extends Object3D {}
  export class Camera extends Object3D {
    matrixWorldInverse: Matrix4;
  }
  export class PerspectiveCamera extends Camera {
    fov: number;
    aspect: number;
    constructor(fov?: number, aspect?: number, near?: number, far?: number);
    updateProjectionMatrix(): void;
  }
  export class Vector3 {
    x: number;
    y: number;
    z: number;
    constructor(x?: number, y?: number, z?: number);
    set(x: number, y: number, z: number): this;
    normalize(): this;
    clone(): Vector3;
    applyMatrix4(m: Matrix4): this;
    project(camera: Camera): this;
  }
  export class Matrix4 {
    set(
      n11: number, n12: number, n13: number, n14: number,
      n21: number, n22: number, n23: number, n24: number,
      n31: number, n32: number, n33: number, n34: number,
      n41: number, n42: number, n43: number, n44: number,
    ): this;
    copy(m: Matrix4): this;
  }
  export class BufferAttribute {
    constructor(array: ArrayLike<number>, itemSize: number);
  }
  export class Float32BufferAttribute extends BufferAttribute {}
  export class BufferGeometry {
    setAttribute(name: string, attribute: BufferAttribute): this;
    setFromPoints(points: Vector3[]): this;
    rotateX(angle: number): this;
  }
  export class SphereGeometry extends BufferGeometry {
    constructor(
      radius?: number,
      widthSegments?: number,
      heightSegments?: number,
      phiStart?: number,
      phiLength?: number,
      thetaStart?: number,
      thetaLength?: number,
    );
  }
  export class CircleGeometry extends BufferGeometry {
    constructor(radius?: number, segments?: number);
  }
  export class Material {}
  export class ShaderMaterial extends Material {
    uniforms: Record<string, { value: any }>;
    constructor(params?: Record<string, any>);
  }
  export class LineBasicMaterial extends Material {
    constructor(params?: Record<string, any>);
  }
  export class MeshBasicMaterial extends Material {
    constructor(params?: Record<string, any>);
  }
  export class Points extends Object3D {
    constructor(geometry?: BufferGeometry, material?: Material);
  }
  export class Line extends Object3D {
    constructor(geometry?: BufferGeometry, material?: Material);
  }
  export class LineSegments extends Line {}
  export class LineLoop extends Line {}
  export class Mesh extends Object3D {
    constructor(geometry?: BufferGeometry, material?: Material);
  }
  export const AdditiveBlending: number;
  export const BackSide: number;
  export const DoubleSide: number;
}
