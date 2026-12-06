// maru.js — A'まる型キャラクターを距離関数(SDF)から生成するThree.jsモジュール
// 使い方: const chara = createMaruCharacter(); scene.add(chara);
import * as THREE from 'three';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';

// ---- 確定パラメータ(スライダーで決めた値) ----
export const DEFAULT_PARAMS = {
  leg:  { length: 0.80 },                     // 股の高さ
  body: { scale: 0.95, teardrop: 0.50, topTaper: 1.00, width: 0.35, depthRatio: 1.00 },
  arm:  { gap: 0.06, blend: 0.00, spread: 0.20, shoulderDrop: 0.50, handRadius: 0.18 },
  head: { offsetY: -0.30, bottomBulge: 0.20, cheekRadius: 0.10, horn: 0.48 },
  foot: { scale: 1.40 },
  smoothK: 0.15,
  colors: { skin: '#ffe8d6', cheek: '#ffb8ad', ink: '#2a2128' },
};

export const COLOR_VARIANTS = {
  beige: '#ffe8d6', blue: '#c4e3f7', purple: '#ddd0f5', yellow: '#fbf0b0', green: '#d3f0bd',
};

function merge(base, over) {
  const out = { ...base };
  for (const k in over || {}) {
    const v = over[k];
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? merge(base[k] || {}, v) : v;
  }
  return out;
}

// ---- SDFの部品 ----
const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
const mix = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

function smin(a, b, k) {
  if (k < 5e-4) return Math.min(a, b);
  const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1);
  return mix(b, a, h) - k * h * (1 - h);
}
function ellipsoid(x, y, z, rx, ry, rz) {
  const k0 = Math.hypot(x / rx, y / ry, z / rz);
  const k1 = Math.hypot(x / (rx * rx), y / (ry * ry), z / (rz * rz));
  return k1 < 1e-9 ? -Math.min(rx, ry, rz) : k0 * (k0 - 1) / k1;
}
// 半径が r1→r2 に変わるカプセル
function capsule(px, py, pz, a, b, r1, r2) {
  const pax = px - a[0], pay = py - a[1], paz = pz - a[2];
  const bax = b[0] - a[0], bay = b[1] - a[1], baz = b[2] - a[2];
  const h = clamp((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz), 0, 1);
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - mix(r1, r2, h);
}

// ---- キャラクター全体のSDF ----
export function makeSDF(P) {
  const { gap: G, blend: M, spread: O, shoulderDrop: Y, handRadius: H } = P.arm;
  const { scale: S, teardrop: T, topTaper: Pt, width: W, depthRatio: Z } = P.body;
  const { offsetY: D, bottomBulge: B, cheekRadius: C, horn: HN } = P.head;
  const L = P.leg.length, F = P.foot.scale, K = P.smoothK;
  const bodyCenter = L + 0.5 * S;            // 体は y = L 〜 L+S
  const headY = L + S + 0.5 + D;              // 頭の中心
  const faceOffset = headY - 2.5;             // 顔パーツ座標(仕様書の y)からのずれ

  // 頭の下膨れ: 頭の下半分ほど横に広げる倍率
  const headWidth = (y) => 1 + B * smoothstep(0.25, -0.35, y - headY);
  // 雫型の体: 高さ u(-1〜1)ごとの半径
  const bodyRadius = (u) => {
    const c = clamp(u, -1.3, 1.3);
    return W * S * Math.exp(-T * c) * mix(1, clamp((1 - c) * 0.5, 0.06, 1.2), Pt);
  };
  // 高さ y での体の表面の x 座標(腕の配置に使う)
  const bodyMaxR = bodyRadius(-1) * Math.max(1, Z);
  const bodySurfaceX = (y) => { const u = clamp((y - bodyCenter) / (0.5 * S), -1, 1); return bodyRadius(u) * Math.sqrt(1 - u * u); };

  function head(x, y, z) {
    const s = headWidth(y);
    let d = (Math.hypot(x / s, y - headY, z / s) - 0.5) * 0.8;
    if (C > 0.005) d = smin(d, Math.hypot(Math.abs(x) - 0.36, y - faceOffset - 2.30, z - 0.10) - C, Math.max(K, 0.06));
    return d;
  }
  function body(x, y, z) {
    const u = (y - bodyCenter) / (0.5 * S), s = bodyRadius(u);
    const d = (Math.hypot(x / s, u, z / (s * Z)) - 1) * Math.min(s * Z, 0.5 * S) * 0.6;
    // 体の外側では上の式が距離を過小評価するので、体を包むカプセルの距離で下支えする
    const bound = Math.hypot(x, Math.max(Math.abs(y - bodyCenter) - 0.5 * S, 0), z) - bodyMaxR;
    return Math.max(d, bound);
  }

  // 腕: 肩・肘・手首を体の表面から gap だけ離して置く
  // 肩は体の上端から体の高さ×shoulderDrop 下、手首は体の下端付近
  const shoulderY = L + S - Y * S, wristY = L + 0.01 * S;
  const elbowR = mix(0.075, H, 0.4), elbowY = mix(shoulderY, wristY, 0.47);
  const shoulder = [bodySurfaceX(shoulderY) + G + 0.075, shoulderY, 0];
  const elbow = [bodySurfaceX(elbowY) + G + elbowR, elbowY, 0.01];
  const wrist = [elbow[0] + O, wristY, 0.02];
  const arm = (x, y, z) => smin(capsule(x, y, z, shoulder, elbow, 0.075, elbowR), capsule(x, y, z, elbow, wrist, elbowR, H), 0.04);

  const legTop = [0.15, L, 0], legBottom = [0.15, 0.16, 0];

  // ツノ(一本): 頭頂の中央から少し前傾させた先細りカプセル
  const hornBase = [0, headY + 0.20, 0.02];
  const hornTip = [0, headY + 0.20 + Math.cos(0.22) * HN, 0.02 + Math.sin(0.22) * HN];

  function map(x, y, z) {
    const qx = Math.abs(x); // 左右対称
    let d = smin(head(x, y, z), body(x, y, z), K);
    if (HN > 0.01) d = smin(d, capsule(x, y, z, hornBase, hornTip, 0.085, 0.020), K * 0.8);
    d = smin(d, capsule(qx, y, z, legBottom, legTop, 0.12, 0.12), K);
    d = smin(d, ellipsoid(qx - 0.16, y - 0.10 * F, z - 0.05, 0.16 * F, 0.10 * F, 0.20 * F), K);
    d = smin(d, arm(qx, y, z), M);
    return d;
  }

  const bounds = {
    min: [-(wrist[0] + H + 0.08), -0.05, -0.75],
    max: [wrist[0] + H + 0.08, Math.max(headY + 0.5, HN > 0.01 ? hornTip[1] + 0.02 : 0) + 0.08, 0.75],
  };
    // アニメーション用の関節位置(右側。左は x を反転)
  const joints = {
    shoulder: shoulder.slice(), elbow: elbow.slice(), wrist: wrist.slice(),
    hip: legTop.slice(), ankle: legBottom.slice(), neck: [0, L + S, 0], headCenter: [0, headY, 0],
  };
  return { map, head, headWidth, headY, faceOffset, bounds, joints, height: headY + 0.5 };
}

// ---- Surface Nets(SDFのゼロ面をメッシュ化) ----
export function surfaceNets(f, min, max, res) {
  const nx = Math.ceil((max[0] - min[0]) / res) + 1;
  const ny = Math.ceil((max[1] - min[1]) / res) + 1;
  const nz = Math.ceil((max[2] - min[2]) / res) + 1;
  const V = new Float32Array(nx * ny * nz);
  for (let k = 0; k < nz; k++) {
    const z = min[2] + k * res;
    for (let j = 0; j < ny; j++) {
      const y = min[1] + j * res;
      for (let i = 0; i < nx; i++) V[i + nx * (j + ny * k)] = f(min[0] + i * res, y, z);
    }
  }
  const cx = nx - 1, cy = ny - 1, cz = nz - 1;
  const cellVert = new Int32Array(cx * cy * cz).fill(-1);
  const pos = [];
  const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const c = new Float32Array(8);

  for (let k = 0; k < cz; k++) for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
    let mask = 0;
    for (let b = 0; b < 8; b++) {
      const v = V[(i + (b & 1)) + nx * ((j + ((b >> 1) & 1)) + ny * (k + ((b >> 2) & 1)))];
      c[b] = v; if (v < 0) mask |= 1 << b;
    }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [e0, e1] of EDGES) {
      const a = c[e0], b = c[e1];
      if ((a < 0) === (b < 0)) continue;
      const t = a / (a - b);
      sx += (e0 & 1) + ((e1 & 1) - (e0 & 1)) * t;
      sy += ((e0 >> 1) & 1) + (((e1 >> 1) & 1) - ((e0 >> 1) & 1)) * t;
      sz += ((e0 >> 2) & 1) + (((e1 >> 2) & 1) - ((e0 >> 2) & 1)) * t;
      n++;
    }
    cellVert[i + cx * (j + cy * k)] = pos.length / 3;
    pos.push(min[0] + (i + sx / n) * res, min[1] + (j + sy / n) * res, min[2] + (k + sz / n) * res);
  }

  const idx = [];
  const cell = (p) => cellVert[p[0] + cx * (p[1] + cy * p[2])];
  for (let k = 0; k < cz; k++) for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
    const v0 = V[i + nx * (j + ny * k)];
    for (let a = 0; a < 3; a++) {
      const d = [0, 0, 0]; d[a] = 1;
      const v1 = V[(i + d[0]) + nx * ((j + d[1]) + ny * (k + d[2]))];
      if ((v0 < 0) === (v1 < 0)) continue;
      const u = (a + 1) % 3, w = (a + 2) % 3;
      const p0 = [i, j, k];
      if (p0[u] < 1 || p0[w] < 1) continue;
      const p1 = p0.slice(); p1[u]--;
      const p3 = p0.slice(); p3[w]--;
      const p2 = p1.slice(); p2[w]--;
      const q0 = cell(p0), q1 = cell(p1), q2 = cell(p2), q3 = cell(p3);
      if (v0 < 0) idx.push(q0, q1, q2, q0, q2, q3);
      else idx.push(q0, q2, q1, q0, q3, q2);
    }
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

function sdfNormal(f, x, y, z, e = 0.002) {
  const nx = f(x + e, y, z) - f(x - e, y, z);
  const ny = f(x, y + e, z) - f(x, y - e, z);
  const nz = f(x, y, z + e) - f(x, y, z - e);
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

// ---- ジオメトリだけ作る(Node.jsでも動く) ----
export function buildMaruGeometry(params = {}, { resolution = 0.02 } = {}) {
  const P = merge(DEFAULT_PARAMS, params);
  const sdf = makeSDF(P);
  const { positions, indices } = surfaceNets(sdf.map, sdf.bounds.min, sdf.bounds.max, resolution);
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const n = sdfNormal(sdf.map, positions[i], positions[i + 1], positions[i + 2]);
    normals[i] = n[0]; normals[i + 1] = n[1]; normals[i + 2] = n[2];
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingSphere();
  return { geometry, sdf, params: P };
}

// ---- 見た目(ブラウザ用) ----
function toonRamp() {
  const t = new THREE.DataTexture(new Uint8Array([200, 232, 255]), 3, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}
function outlineMaterial(color, thickness) {
  return new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(color) }, thickness: { value: thickness } },
    side: THREE.BackSide,
    vertexShader: 'uniform float thickness;void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position+normal*thickness,1.0);}',
    fragmentShader: 'uniform vec3 color;void main(){gl_FragColor=vec4(color,1.0);\n#include <colorspace_fragment>\n}',
  });
}
function canvasTexture(draw) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  draw(cv.getContext('2d'));
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// 頭の正面から z 方向にレイを飛ばして表面の点と法線を求める
function surfacePoint(f, x, y) {
  let z = 1.2;
  for (let i = 0; i < 300; i++) { const d = f(x, y, z); if (d < 1e-4) break; z -= Math.max(d, 1e-3); }
  return { p: new THREE.Vector3(x, y, z), n: new THREE.Vector3(...sdfNormal(f, x, y, z)) };
}
function addDecal(group, target, sdf, hx, hy, w, h, material) {
  const y = hy + sdf.faceOffset, x = hx * sdf.headWidth(y);
  const { p, n } = surfacePoint(sdf.map, x, y);
  const o = new THREE.Object3D(); o.position.copy(p); o.lookAt(p.clone().add(n));
  const s = sdf.headWidth(y);
  const mesh = new THREE.Mesh(new DecalGeometry(target, p, o.rotation, new THREE.Vector3(w * s, h, 0.2)), material);
  group.add(mesh);
  return mesh;
}

// ---- キャラクター一式を作る ----
// options.resolution: メッシュの細かさ(小さいほど精細、0.015〜0.03)
// options.outline: 輪郭線の太さ(0で無し)
export function createMaruCharacter(params = {}, options = {}) {
  const { resolution = 0.02, outline = 0.012 } = options;
  const { geometry, sdf, params: P } = buildMaruGeometry(params, { resolution });

  const group = new THREE.Group(); group.name = 'Maru';
  const skin = new THREE.MeshToonMaterial({ color: P.colors.skin, gradientMap: toonRamp() });
  const body = new THREE.Mesh(geometry, skin); body.name = 'body';
  group.add(body);
  if (outline > 0) {
    const ol = new THREE.Mesh(geometry, outlineMaterial(P.colors.ink, outline)); ol.name = 'outline';
    group.add(ol);
  }
  body.updateMatrixWorld(true);

  const decal = (map) => new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
  const eyeMat = decal(canvasTexture((g) => { g.fillStyle = P.colors.ink; g.beginPath(); g.ellipse(64, 64, 60, 60, 0, 0, Math.PI * 2); g.fill(); }));
  const cheekMat = decal(canvasTexture((g) => {
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, P.colors.cheek); r.addColorStop(0.6, P.colors.cheek); r.addColorStop(1, P.colors.cheek + '00');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  }));
  for (const side of [-1, 1]) {
    addDecal(group, body, sdf, side * 0.36, 2.30, 0.30, 0.30, cheekMat).name = 'cheek';
    const eye = addDecal(group, body, sdf, side * 0.18, 2.34, 0.10, 0.14, eyeMat); eye.name = 'eye'; eye.renderOrder = 2;
  }

  group.userData = { params: P, height: sdf.height, joints: sdf.joints, skinMaterial: skin };
  return group;
}
