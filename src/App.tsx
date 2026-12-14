import { useState, useMemo, useRef, useEffect, Suspense } from 'react';
import { Canvas, useFrame, extend, useThree } from '@react-three/fiber';
import {
  OrbitControls,
  Environment,
  PerspectiveCamera,
  shaderMaterial,
  Float,
  Stars,
  Sparkles,
  useTexture
} from '@react-three/drei';
import { EffectComposer, Bloom, Vignette, ChromaticAberration } from '@react-three/postprocessing';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as THREE from 'three';
import { MathUtils } from 'three';
import * as random from 'maath/random';
import { GestureRecognizer, FilesetResolver, DrawingUtils } from "@mediapipe/tasks-vision";

// --- 动态生成照片列表 (top.jpg + 1.jpg 到 31.jpg) ---
const TOTAL_NUMBERED_PHOTOS = 31;
// 修改：将 top.jpg 加入到数组开头 
const bodyPhotoPaths = [
  '/photos/top.jpg',
  ...Array.from({ length: TOTAL_NUMBERED_PHOTOS }, (_, i) => `/photos/${i + 1}.jpg`)
];

// --- 视觉配置 ---
const CONFIG = {
  colors: {
    emerald: '#004225', // 纯正祖母绿 
    gold: '#FFD700',
    silver: '#ECEFF1',
    red: '#D32F2F',
    green: '#2E7D32',
    white: '#FFFFFF',   // 纯白色 
    warmLight: '#FFD54F',
    lights: ['#FFD37A', '#FFB27A', '#FF7FA8', '#9FE8FF', '#FFF3CC'], // 彩灯（暖金/玫瑰/冰蓝，避免糖果感）
    // 拍立得边框颜色池 (复古柔和色系)
    borders: ['#FFFAF0', '#F0E68C', '#E6E6FA', '#FFB6C1', '#98FB98', '#87CEFA', '#FFDAB9'],
    // 圣诞元素颜色
    giftColors: ['#B3261E', '#FFD37A', '#E8D5A8', '#7A1F2B'],
    candyColors: ['#FF0000', '#FFFFFF'],
    // 梦幻特效颜色池 
    fireworks: ['#FFD37A', '#FF7FA8', '#7FE3FF', '#C3A6FF', '#9BFFD0', '#FFF6E0'],
    bokeh: ['#FFD9A0', '#FFB3C8', '#A8E6FF', '#C9B8FF', '#B8FFD9'],
    glitter: ['#FFF3CC', '#FFD37A', '#BFEFFF', '#FFC3DA']
  },
  counts: {
    foliage: 12000,
    ornaments: 84,    // 拍立得照片数量（原来 300，适度减少让树更通透）
    elements: 170,    // 圣诞元素数量
    lights: 340       // 彩灯数量
  },
  tree: { height: 22, radius: 9 }, // 树体尺寸
  photos: {
    // top 属性不再需要，因为已经移入 body
    body: bodyPhotoPaths
  }
};

// 通用柔和光斑贴图（星芒 / 地面光晕用）
const glowTexture = (() => {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size; canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.14, 'rgba(255,255,255,0.70)');
  grad.addColorStop(0.38, 'rgba(255,255,255,0.20)');
  grad.addColorStop(0.70, 'rgba(255,255,255,0.05)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
})();

// --- Shader Material (Foliage) ---
const FoliageMaterial = shaderMaterial(
  { uTime: 0, uColor: new THREE.Color(CONFIG.colors.emerald), uProgress: 0, uPixelRatio: 1 },
  `uniform float uTime; uniform float uProgress; uniform float uPixelRatio; attribute vec3 aTargetPos; attribute float aRandom;
  varying vec2 vUv; varying float vMix; varying float vRandom;
  float cubicInOut(float t) { return t < 0.5 ? 4.0 * t * t * t : 0.5 * pow(2.0 * t - 2.0, 3.0) + 1.0; }
  void main() {
    vUv = uv;
    vRandom = aRandom;
    vec3 noise = vec3(sin(uTime * 1.5 + position.x), cos(uTime + position.y), sin(uTime * 1.5 + position.z)) * 0.15;
    float t = cubicInOut(uProgress);
    vec3 finalPos = mix(position, aTargetPos + noise, t);
    vec4 mvPosition = modelViewMatrix * vec4(finalPos, 1.0);
    gl_PointSize = (152.0 * (0.55 + aRandom * 0.9) * uPixelRatio) / -mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
    vMix = t;
  }`,
  `uniform vec3 uColor; uniform float uTime; varying float vMix; varying float vRandom;
  void main() {
    float r = distance(gl_PointCoord, vec2(0.5)); if (r > 0.5) discard;
    float twinkle = 0.88 + 0.12 * sin(uTime * 2.4 + vRandom * 43.0);
    vec3 base = mix(uColor * 0.24, uColor * 1.55, vMix);
    vec3 frost = vec3(0.40, 0.92, 0.86);
    vec3 finalColor = mix(base, frost, 0.035 * vRandom * vMix) * twinkle * 0.95;
    float a = pow(smoothstep(0.5, 0.1, r), 1.5);
    gl_FragColor = vec4(finalColor, a);
  }`
);
extend({ FoliageMaterial });

// --- Helper: Tree Shape ---
const getTreePosition = () => {
  const h = CONFIG.tree.height; const rBase = CONFIG.tree.radius;
  const y = (Math.random() * h) - (h / 2); const normalizedY = (y + (h/2)) / h;
  const currentRadius = rBase * (1 - normalizedY); const theta = Math.random() * Math.PI * 2;
  const r = Math.random() * currentRadius;
  return [r * Math.cos(theta), y, r * Math.sin(theta)];
};

// --- Component: Foliage ---
const Foliage = ({ state }: { state: 'CHAOS' | 'FORMED' }) => {
  const materialRef = useRef<any>(null);
  const { positions, targetPositions, randoms } = useMemo(() => {
    const count = CONFIG.counts.foliage;
    const positions = new Float32Array(count * 3); const targetPositions = new Float32Array(count * 3); const randoms = new Float32Array(count);
    const spherePoints = random.inSphere(new Float32Array(count * 3), { radius: 25 }) as Float32Array;
    for (let i = 0; i < count; i++) {
      positions[i*3] = spherePoints[i*3]; positions[i*3+1] = spherePoints[i*3+1]; positions[i*3+2] = spherePoints[i*3+2];
      const [tx, ty, tz] = getTreePosition();
      targetPositions[i*3] = tx; targetPositions[i*3+1] = ty; targetPositions[i*3+2] = tz;
      randoms[i] = Math.random();
    }
    return { positions, targetPositions, randoms };
  }, []);
  useFrame((rootState, delta) => {
    if (materialRef.current) {
      materialRef.current.uTime = rootState.clock.elapsedTime;
      materialRef.current.uPixelRatio = rootState.gl.getPixelRatio();
      const targetProgress = state === 'FORMED' ? 1 : 0;
      materialRef.current.uProgress = MathUtils.damp(materialRef.current.uProgress, targetProgress, 1.5, delta);
    }
  });
  return (
    <points>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
        <bufferAttribute attach="attributes-aTargetPos" args={[targetPositions, 3]} />
        <bufferAttribute attach="attributes-aRandom" args={[randoms, 1]} />
      </bufferGeometry>
      {/* @ts-ignore */}
      <foliageMaterial ref={materialRef} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
    </points>
  );
};

// --- Component: Photo Ornaments (Double-Sided Polaroid, 可点击放大) ---
type PhotoStyle = 'polaroid' | 'bare' | 'thin' | 'tape';
type PhotoPick = { src: string; color: string; style: PhotoStyle };

// 细边框照片的框色：金 / 米白 / 银 / 深炭
const THIN_FRAME_COLORS = ['#FFD37A', '#F4F1E8', '#DCE3E8', '#E8B84B', '#20201E'];

const PhotoOrnaments = ({ state, onSelect }: { state: 'CHAOS' | 'FORMED'; onSelect: (p: PhotoPick) => void }) => {
  const textures = useTexture(CONFIG.photos.body);
  const count = CONFIG.counts.ornaments;
  const groupRef = useRef<THREE.Group>(null);
  const gl = useThree((s) => s.gl);
  const hoverIdx = useRef(-1);
  const pointerStart = useRef<{ x: number; y: number; i: number } | null>(null);
  const lookTarget = useMemo(() => new THREE.Vector3(), []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dataRef = useRef<any[]>([]);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  // 窗口级 pointerup：按下与松开之间位移很小就判定为「点击照片」
  // （不依赖 r3f 在抬起瞬间是否仍命中同一物体，拖动旋转视角也不会误触发）
  useEffect(() => {
    const onUp = (e: PointerEvent) => {
      const start = pointerStart.current;
      pointerStart.current = null;
      if (!start) return;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) return;
      const item = dataRef.current[start.i];
      if (!item) return;
      document.body.style.cursor = '';
      hoverIdx.current = -1;
      onSelectRef.current({ src: item.src, color: item.borderColor, style: item.style });
    };
    window.addEventListener('pointerup', onUp);
    return () => window.removeEventListener('pointerup', onUp);
  }, []);

  // 让倾斜的拍立得也保持清晰（各向异性过滤 + 三线性）
  useEffect(() => {
    const maxAniso = gl.capabilities.getMaxAnisotropy();
    const list = Array.isArray(textures) ? textures : [textures];
    list.forEach((t: any) => {
      if (!t) return;
      t.anisotropy = Math.min(8, maxAniso);
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.needsUpdate = true;
    });
  }, [textures, gl]);

  const borderGeometry = useMemo(() => new THREE.PlaneGeometry(1.2, 1.5), []);
  const photoGeometry = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  // 细边框 / 胶带条：让照片有「拍立得 / 无框 / 细框 / 贴胶带」多种形式
  const thinFrameGeometry = useMemo(() => new THREE.PlaneGeometry(1.09, 1.09), []);
  const tapeGeometry = useMemo(() => new THREE.PlaneGeometry(0.46, 0.15), []);

  // 程序化生成「拍立得相纸」纹理：纸张渐变 + 颗粒 + 照片区域的内阴影
  const polaroidTexture = useMemo(() => {
    const w = 256;
    const h = 320;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.55, '#fbf7ee');
    grad.addColorStop(1, '#f0e7d6');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    // 纸纤维颗粒
    for (let i = 0; i < 1400; i++) {
      ctx.fillStyle = `rgba(120, 100, 70, ${Math.random() * 0.03})`;
      ctx.fillRect(Math.random() * w, Math.random() * h, 1.5, 1.5);
    }
    // 照片区域（与 photoGeometry 的 1×1 位置对应）四周的内阴影
    const px = (w * (1 - 1 / 1.2)) / 2;
    const pw = w / 1.2;
    const py = h * (0.1 / 1.5);
    const ph = h * (1 / 1.5);
    ctx.save();
    ctx.shadowColor = 'rgba(70, 55, 35, 0.38)';
    ctx.shadowBlur = 9;
    ctx.shadowOffsetY = 2;
    ctx.strokeStyle = 'rgba(70, 55, 35, 0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(px, py, pw, ph);
    ctx.restore();
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }, []);

  const data = useMemo(() => {
    return new Array(count).fill(0).map((_, i) => {
      const chaosPos = new THREE.Vector3((Math.random()-0.5)*70, (Math.random()-0.5)*70, (Math.random()-0.5)*70);
      const h = CONFIG.tree.height;
      // 85% 按圆周长度加权（底部密、顶部稀）+ 15% 均匀点缀：既有层次，顶部也不至于秃
      const p = Math.random() < 0.15 ? Math.random() : 1 - Math.sqrt(1 - Math.random());
      const y = -h / 2 + p * h;
      const rBase = CONFIG.tree.radius;
      const currentRadius = (rBase * (1 - p)) * 0.94 + 0.4;
      const theta = Math.random() * Math.PI * 2;
      const targetPos = new THREE.Vector3(currentRadius * Math.cos(theta), y, currentRadius * Math.sin(theta));

      // 越往下照片越大，往上收小 → 明显的层次感
      const heightScale = 1.12 - 0.5 * p;
      const isBig = Math.random() < 0.12;
      const weight = 0.8 + Math.random() * 1.2;
      const borderColor = CONFIG.colors.borders[Math.floor(Math.random() * CONFIG.colors.borders.length)];

      // 展示形式：拍立得相纸 / 无框 / 细边框 / 贴胶带
      const styleRoll = Math.random();
      let style: 'polaroid' | 'bare' | 'thin' | 'tape';
      let styleScale = 1;
      let frameColor = borderColor;
      if (styleRoll < 0.4) {
        style = 'polaroid';
      } else if (styleRoll < 0.68) {
        style = 'bare';
        styleScale = 1.14;              // 无框的照片会显得小，放大一点
      } else if (styleRoll < 0.86) {
        style = 'thin';
        frameColor = THIN_FRAME_COLORS[(Math.random() * THIN_FRAME_COLORS.length) | 0];
      } else {
        style = 'tape';
        styleScale = 1.06;
      }
      const baseScale = (isBig ? 2.0 : 0.78 + Math.random() * 0.5) * heightScale * styleScale;

      const rotationSpeed = {
        x: (Math.random() - 0.5) * 1.0,
        y: (Math.random() - 0.5) * 1.0,
        z: (Math.random() - 0.5) * 1.0
      };
      const chaosRotation = new THREE.Euler(Math.random()*Math.PI, Math.random()*Math.PI, Math.random()*Math.PI);

      return {
        chaosPos, targetPos, scale: baseScale, weight, style, frameColor,
        textureIndex: i % textures.length,
        src: CONFIG.photos.body[i % CONFIG.photos.body.length],
        borderColor,
        currentPos: chaosPos.clone(),
        chaosRotation,
        rotationSpeed,
        wobbleOffset: Math.random() * 10,
        wobbleSpeed: 0.5 + Math.random() * 0.5,
        floatPhase: Math.random() * Math.PI * 2,
        floatAmp: 0.04 + Math.random() * 0.1,
        tiltZ: (Math.random() - 0.5) * 0.26
      };
    });
  }, [textures, count]);

  dataRef.current = data;

  useFrame((stateObj, delta) => {
    const g = groupRef.current;
    if (!g) return;
    const isFormed = state === 'FORMED';
    const time = stateObj.clock.elapsedTime;
    // 与帧率无关的阻尼系数：悬停/呼吸放大过渡约 0.2 秒
    const damp = 1 - Math.pow(0.0015, Math.min(delta, 0.1));

    g.children.forEach((group, i) => {
      const objData = data[i];
      if (!objData) return;
      const target = isFormed ? objData.targetPos : objData.chaosPos;
      objData.currentPos.lerp(target, delta * (isFormed ? 0.8 * objData.weight : 0.5));
      const t = time + objData.floatPhase;

      if (isFormed) {
        // 漂浮 + 朝向树外 + 轻微摆动
        group.position.set(
          objData.currentPos.x + Math.sin(t * 0.7) * 0.05,
          objData.currentPos.y + Math.sin(t * 1.15) * objData.floatAmp,
          objData.currentPos.z + Math.cos(t * 0.62) * 0.05
        );
        lookTarget.set(group.position.x * 2, group.position.y + 0.5, group.position.z * 2);
        group.lookAt(lookTarget);
        group.rotateZ(objData.tiltZ + Math.sin(t * 0.85) * 0.05);
        group.rotateX(Math.cos(t * 0.95) * 0.04);

        // 呼吸 + 鼠标悬停放大
        const hover = hoverIdx.current === i ? 1.32 : 1;
        const breathe = 1 + Math.sin(t * 0.9) * 0.022;
        const targetScale = objData.scale * hover * breathe;
        group.scale.setScalar(THREE.MathUtils.lerp(group.scale.x, targetScale, damp));
      } else {
        group.position.copy(objData.currentPos);
        group.rotation.x += delta * objData.rotationSpeed.x;
        group.rotation.y += delta * objData.rotationSpeed.y;
        group.rotation.z += delta * objData.rotationSpeed.z;
        group.scale.setScalar(THREE.MathUtils.lerp(group.scale.x, objData.scale, damp));
      }
    });
  });

  return (
    <group ref={groupRef}>
      {data.map((obj, i) => (
        <group
          key={i}
          scale={[obj.scale, obj.scale, obj.scale]}
          rotation={state === 'CHAOS' ? obj.chaosRotation : [0, 0, 0]}
          onPointerOver={(e) => {
            e.stopPropagation();
            hoverIdx.current = i;
            document.body.style.cursor = 'pointer';
          }}
          onPointerOut={() => {
            if (hoverIdx.current === i) {
              hoverIdx.current = -1;
              document.body.style.cursor = '';
            }
          }}
          onPointerDown={(e) => {
            pointerStart.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY, i };
          }}
        >
          {/* 拍立得相纸：双面（背面就是纸背） */}
          {obj.style === 'polaroid' && (
            <mesh geometry={borderGeometry} position={[0, -0.15, 0]}>
              <meshStandardMaterial
                map={polaroidTexture}
                color={obj.borderColor}
                roughness={0.9}
                metalness={0}
                emissive={obj.borderColor}
                emissiveIntensity={0.2}
                side={THREE.DoubleSide}
              />
            </mesh>
          )}

          {/* 细边框：金属框/米白框 */}
          {obj.style === 'thin' && (
            <mesh geometry={thinFrameGeometry} position={[0, 0, -0.002]}>
              <meshStandardMaterial
                color={obj.frameColor}
                roughness={0.34}
                metalness={0.45}
                emissive={obj.frameColor}
                emissiveIntensity={0.32}
                side={THREE.DoubleSide}
              />
            </mesh>
          )}

          {/* 照片本体（无框形式就只有这一层） */}
          <mesh geometry={photoGeometry} position={[0, 0, 0.006]}>
            <meshBasicMaterial map={textures[obj.textureIndex]} toneMapped={false} side={THREE.FrontSide} />
          </mesh>

          {/* 贴胶带：顶部一条半透明胶带，像随手贴在树枝上 */}
          {obj.style === 'tape' && (
            <mesh geometry={tapeGeometry} position={[0.02, 0.47, 0.014]} rotation={[0, 0, -0.16]}>
              <meshStandardMaterial
                color="#FFF8E8"
                roughness={0.55}
                metalness={0}
                transparent
                opacity={0.8}
                emissive="#FFF8E8"
                emissiveIntensity={0.22}
              />
            </mesh>
          )}
        </group>
      ))}
    </group>
  );
};

// ===================================================================================
//  圣诞饰品：铃铛 / 彩球 / 礼物盒 / 星形挂饰 / 拐杖糖（合并几何 + 顶点色，单 mesh 单绘制）
// ===================================================================================

type OrnamentPart = { geo: THREE.BufferGeometry; color: string };

const paintPart = (geo: THREE.BufferGeometry, color: string) => {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  const c = new THREE.Color(color);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
};

const mergeParts = (parts: OrnamentPart[]) => {
  const geos = parts.map((p) => paintPart(p.geo, p.color));
  const merged = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  if (!merged) return new THREE.BufferGeometry();
  merged.computeBoundingSphere();
  return merged;
};

const GOLD = '#E9C46A';
const DARK_GOLD = '#C9A24B';

// 五角星轮廓（顶点朝上）
const starOutline = (outer: number, inner: number) => {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
};

// 彩球：玻璃球 + 金色吊帽 + 挂环
const makeBauble = (bodyColor: string) => {
  const parts: OrnamentPart[] = [];
  parts.push({ geo: new THREE.SphereGeometry(0.5, 28, 20), color: bodyColor });
  const cap = new THREE.CylinderGeometry(0.11, 0.13, 0.15, 18);
  cap.translate(0, 0.52, 0);
  parts.push({ geo: cap, color: GOLD });
  const loop = new THREE.TorusGeometry(0.08, 0.024, 8, 18);
  loop.rotateY(Math.PI / 2);
  loop.translate(0, 0.62, 0);
  parts.push({ geo: loop, color: GOLD });
  return mergeParts(parts);
};

// 铃铛：车削轮廓 + 铃舌 + 挂环
const makeBell = (color: string) => {
  const profile = [
    [0.00, 0.58], [0.08, 0.57], [0.13, 0.52], [0.16, 0.42],
    [0.19, 0.30], [0.25, 0.15], [0.35, 0.03], [0.43, -0.03],
    [0.41, -0.09], [0.22, -0.11], [0.11, -0.11], [0.00, -0.09]
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const parts: OrnamentPart[] = [];
  parts.push({ geo: new THREE.LatheGeometry(profile, 32), color });
  const clapper = new THREE.SphereGeometry(0.1, 16, 12);
  clapper.translate(0, -0.07, 0);
  parts.push({ geo: clapper, color: DARK_GOLD });
  const loop = new THREE.TorusGeometry(0.065, 0.02, 8, 16);
  loop.rotateY(Math.PI / 2);
  loop.translate(0, 0.63, 0);
  parts.push({ geo: loop, color: DARK_GOLD });
  return mergeParts(parts);
};

// 礼物盒：盒身 + 十字丝带 + 蝴蝶结
const makeGift = (boxColor: string, ribbonColor: string) => {
  const parts: OrnamentPart[] = [];
  parts.push({ geo: new THREE.BoxGeometry(0.72, 0.58, 0.72), color: boxColor });
  parts.push({ geo: new THREE.BoxGeometry(0.085, 0.6, 0.735), color: ribbonColor });
  parts.push({ geo: new THREE.BoxGeometry(0.735, 0.6, 0.085), color: ribbonColor });
  const bowL = new THREE.TorusGeometry(0.12, 0.042, 8, 18, Math.PI * 1.3);
  bowL.rotateZ(Math.PI * 0.28);
  bowL.translate(-0.12, 0.33, 0);
  parts.push({ geo: bowL, color: ribbonColor });
  const bowR = new THREE.TorusGeometry(0.12, 0.042, 8, 18, Math.PI * 1.3);
  bowR.rotateZ(Math.PI * 0.72);
  bowR.translate(0.12, 0.33, 0);
  parts.push({ geo: bowR, color: ribbonColor });
  const knot = new THREE.SphereGeometry(0.058, 12, 10);
  knot.translate(0, 0.33, 0);
  parts.push({ geo: knot, color: ribbonColor });
  return mergeParts(parts);
};

// 星形挂饰
const makeStarOrnament = (color: string) => {
  const geo = new THREE.ExtrudeGeometry(starOutline(0.42, 0.17), {
    depth: 0.11, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.03, bevelSegments: 2, curveSegments: 1
  });
  geo.translate(0, 0, -0.055);
  const parts: OrnamentPart[] = [{ geo, color }];
  const loop = new THREE.TorusGeometry(0.055, 0.018, 8, 16);
  loop.rotateY(Math.PI / 2);
  loop.translate(0, 0.48, 0);
  parts.push({ geo: loop, color: DARK_GOLD });
  return mergeParts(parts);
};

// 拐杖糖：弯钩管状几何 + 螺旋条纹（顶点色）
const makeCandyCane = (mainColor: string, lightColor: string) => {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.52, 0),
    new THREE.Vector3(0.0, -0.12, 0),
    new THREE.Vector3(0.0, 0.28, 0),
    new THREE.Vector3(0.03, 0.5, 0),
    new THREE.Vector3(0.15, 0.6, 0),
    new THREE.Vector3(0.29, 0.54, 0),
    new THREE.Vector3(0.31, 0.4, 0)
  ], false, 'catmullrom', 0.4);
  const tube = new THREE.TubeGeometry(curve, 90, 0.095, 10, false);
  const g = tube.index ? tube.toNonIndexed() : tube;
  const uv = g.attributes.uv;
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  const main = new THREE.Color(mainColor);
  const light = new THREE.Color(lightColor);
  for (let i = 0; i < n; i++) {
    const t = uv.getX(i);
    const band = Math.floor(t * 11) % 2 === 0;
    const c = band ? main : light;
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.computeBoundingSphere();
  return g;
};

// 雪花：三条长臂交叉 + 六根短枝 + 中心
const makeSnowflake = (color: string) => {
  const parts: OrnamentPart[] = [];
  for (let i = 0; i < 3; i++) {
    const arm = new THREE.BoxGeometry(1.02, 0.045, 0.05);
    arm.rotateZ((i * Math.PI) / 3);
    parts.push({ geo: arm, color });
  }
  for (let i = 0; i < 6; i++) {
    const branch = new THREE.BoxGeometry(0.19, 0.038, 0.044);
    branch.translate(0.29, 0, 0);
    branch.rotateZ((i * Math.PI) / 3 + Math.PI / 6);
    parts.push({ geo: branch, color });
  }
  const core = new THREE.SphereGeometry(0.075, 14, 10);
  parts.push({ geo: core, color });
  const loop = new THREE.TorusGeometry(0.05, 0.015, 8, 14);
  loop.rotateY(Math.PI / 2);
  loop.translate(0, 0.52, 0);
  parts.push({ geo: loop, color: DARK_GOLD });
  return mergeParts(parts);
};

// 糖果（糖纸卷）：中间糖体 + 两端锥形糖纸
const makeBonbon = (bodyColor: string, wrapColor: string) => {
  const parts: OrnamentPart[] = [];
  const body = new THREE.CylinderGeometry(0.19, 0.19, 0.36, 22);
  body.rotateZ(Math.PI / 2);
  parts.push({ geo: body, color: bodyColor });
  const coneL = new THREE.ConeGeometry(0.2, 0.28, 18);
  coneL.rotateZ(Math.PI / 2);
  coneL.translate(-0.3, 0, 0);
  parts.push({ geo: coneL, color: wrapColor });
  const coneR = new THREE.ConeGeometry(0.2, 0.28, 18);
  coneR.rotateZ(-Math.PI / 2);
  coneR.translate(0.3, 0, 0);
  parts.push({ geo: coneR, color: wrapColor });
  const loop = new THREE.TorusGeometry(0.05, 0.015, 8, 14);
  loop.rotateY(Math.PI / 2);
  loop.translate(0, 0.32, 0);
  parts.push({ geo: loop, color: DARK_GOLD });
  return mergeParts(parts);
};

const buildOrnamentLibrary = () => {
  const baubles = [
    '#C1121F', '#E9C46A', '#0B6B3A', '#F4F1E8', '#D64550', '#7FB3D5', '#B08BC9',
    '#E76F51', '#2A9D8F', '#FFD166', '#9B5DE5', '#FF6B9D', '#06D6A0', '#118AB2'
  ].map((c) => makeBauble(c));
  const bells = ['#E8B84B', '#DCE3E8', '#C1121F', '#B87333', '#F4F1E8'].map((c) => makeBell(c));
  const gifts = [
    ['#B3261E', GOLD], ['#0E5A34', GOLD], ['#E8D5A8', '#B3261E'], ['#7A1F2B', GOLD],
    ['#1F3A5F', '#DCE3E8'], ['#FF6B9D', '#F7F3E8'], ['#2A9D8F', '#B87333']
  ].map(([b, r]) => makeGift(b, r));
  const stars = ['#F4D06F', '#F4F1E8', '#E9C46A', '#FF6B6B'].map((c) => makeStarOrnament(c));
  const candy = [
    makeCandyCane('#C1121F', '#F7F3E8'),
    makeCandyCane('#0B6B3A', '#F7F3E8'),
    makeCandyCane('#E9C46A', '#FFF6E0'),
    makeCandyCane('#9B5DE5', '#F7F3E8')
  ];
  const snowflakes = ['#DCEBFF', '#F4F1E8', '#FFD166'].map((c) => makeSnowflake(c));
  const bonbons = [
    ['#C1121F', '#F7F3E8'], ['#E9C46A', '#FF6B9D'],
    ['#0B6B3A', '#E8D5A8'], ['#9B5DE5', '#F7F3E8']
  ].map(([b, w]) => makeBonbon(b, w));
  return { baubles, bells, gifts, stars, candy, snowflakes, bonbons };
};

// 三档自发光材质：让一部分挂饰更"亮"，配合缓慢脉动制造闪烁感
const makeOrnamentMaterial = (emissive: number) => {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    metalness: 0.2,
    roughness: 0.24,
    envMapIntensity: 2.4,
    emissive: new THREE.Color('#FFD9A0'),
    emissiveIntensity: emissive
  });
  m.userData.baseEmissive = emissive;
  return m;
};
const ornamentMaterials = [
  makeOrnamentMaterial(0.05),
  makeOrnamentMaterial(0.10),
  makeOrnamentMaterial(0.16)
];

// --- Component: Christmas Elements ---
const ChristmasElements = ({ state }: { state: 'CHAOS' | 'FORMED' }) => {
  const count = CONFIG.counts.elements;
  const groupRef = useRef<THREE.Group>(null);
  const library = useMemo(() => buildOrnamentLibrary(), []);

  const data = useMemo(() => {
    return new Array(count).fill(0).map(() => {
      const chaosPos = new THREE.Vector3((Math.random()-0.5)*60, (Math.random()-0.5)*60, (Math.random()-0.5)*60);
      const h = CONFIG.tree.height;
      // 85% 按周长加权（底部多、顶部少）+ 15% 均匀点缀
      const p = Math.random() < 0.15 ? Math.random() : 1 - Math.sqrt(1 - Math.random());
      const y = -h / 2 + p * h;
      const rBase = CONFIG.tree.radius;
      const currentRadius = (rBase * (1 - p)) * 0.95;
      const theta = Math.random() * Math.PI * 2;
      const targetPos = new THREE.Vector3(currentRadius * Math.cos(theta), y, currentRadius * Math.sin(theta));

      // 类型权重：彩球最多，其余均匀分布，雪花/糖果增加节日感
      const roll = Math.random();
      let type: 'bauble' | 'bell' | 'gift' | 'star' | 'candy' | 'snowflake' | 'bonbon';
      let pool: THREE.BufferGeometry[];
      let typeBase = 1;
      if (roll < 0.25) { type = 'bauble'; pool = library.baubles; }
      else if (roll < 0.41) { type = 'gift'; pool = library.gifts; }
      else if (roll < 0.55) { type = 'bell'; pool = library.bells; typeBase = 1.05; }
      else if (roll < 0.65) { type = 'star'; pool = library.stars; }
      else if (roll < 0.75) { type = 'candy'; pool = library.candy; }
      else if (roll < 0.88) { type = 'snowflake'; pool = library.snowflakes; typeBase = 1.18; }
      else { type = 'bonbon'; pool = library.bonbons; }

      // 大小分层：小件多、大件少 → 一眼看上去错落有致；越往下越大
      const sizeSeed = Math.random();
      let sizeMul: number;
      if (sizeSeed < 0.32) sizeMul = 0.40 + Math.random() * 0.30;        // 小
      else if (sizeSeed < 0.68) sizeMul = 0.78 + Math.random() * 0.35;   // 中
      else if (sizeSeed < 0.90) sizeMul = 1.18 + Math.random() * 0.35;   // 大
      else sizeMul = 1.58 + Math.random() * 0.52;                        // 特大
      const heightScale = 1.2 - 0.58 * p;   // 底部 ×1.2，顶部 ×0.62
      const scale = sizeMul * typeBase * heightScale;

      const geometry = pool[Math.floor(Math.random() * pool.length)];
      const matRoll = Math.random();
      const material = ornamentMaterials[matRoll < 0.6 ? 0 : (matRoll < 0.87 ? 1 : 2)];

      return {
        type, geometry, scale, material, chaosPos, targetPos,
        currentPos: chaosPos.clone(),
        chaosRotation: new THREE.Euler(Math.random()*Math.PI, Math.random()*Math.PI, Math.random()*Math.PI),
        rotationSpeed: {
          x: (Math.random() - 0.5) * 1.4,
          y: (Math.random() - 0.5) * 1.8,
          z: (Math.random() - 0.5) * 1.4
        },
        spin: 0.12 + Math.random() * 0.7,
        bobPhase: Math.random() * Math.PI * 2,
        bobAmp: 0.03 + Math.random() * 0.11
      };
    });
  }, [count, library]);

  useFrame((stateObj, delta) => {
    if (!groupRef.current) return;
    const isFormed = state === 'FORMED';
    const time = stateObj.clock.elapsedTime;

    groupRef.current.children.forEach((child, i) => {
      const mesh = child as THREE.Mesh;
      const objData = data[i];
      if (!objData) return;
      const target = isFormed ? objData.targetPos : objData.chaosPos;
      objData.currentPos.lerp(target, delta * (isFormed ? 1.5 : 1.1));
      const t = time + objData.bobPhase;

      if (isFormed) {
        // 悬浮 + 上下轻晃 + 缓慢自转，让挂饰“活”起来
        mesh.position.set(
          objData.currentPos.x + Math.sin(t * 0.7) * 0.06,
          objData.currentPos.y + Math.sin(t * 1.15) * objData.bobAmp,
          objData.currentPos.z + Math.cos(t * 0.62) * 0.06
        );
        mesh.rotation.set(
          Math.cos(t * 0.85) * 0.18,
          t * objData.spin,
          Math.sin(t * 1.25) * 0.28
        );
      } else {
        mesh.position.copy(objData.currentPos);
        mesh.rotation.x += delta * objData.rotationSpeed.x;
        mesh.rotation.y += delta * objData.rotationSpeed.y;
        mesh.rotation.z += delta * objData.rotationSpeed.z;
      }
    });

    // 三档自发光错开相位脉动 → 一树挂饰此起彼伏地闪
    for (let k = 0; k < ornamentMaterials.length; k++) {
      const m = ornamentMaterials[k];
      m.emissiveIntensity = (m.userData.baseEmissive || 0) + Math.sin(time * 1.7 + k * 2.1) * 0.045;
    }
  });

  return (
    <group ref={groupRef}>
      {data.map((obj, i) => (
        <mesh key={i} scale={[obj.scale, obj.scale, obj.scale]} geometry={obj.geometry} material={obj.material} rotation={obj.chaosRotation} />
      ))}
    </group>
  );
};

// --- Component: Fairy Lights ---
const FairyLights = ({ state }: { state: 'CHAOS' | 'FORMED' }) => {
  const count = CONFIG.counts.lights;
  const groupRef = useRef<THREE.Group>(null);
  const geometry = useMemo(() => new THREE.SphereGeometry(0.8, 14, 12), []);

  const data = useMemo(() => {
    return new Array(count).fill(0).map(() => {
      const chaosPos = new THREE.Vector3((Math.random()-0.5)*60, (Math.random()-0.5)*60, (Math.random()-0.5)*60);
      const h = CONFIG.tree.height; const rBase = CONFIG.tree.radius;
      // 同样按周长加权：底部灯多、顶部灯少
      const p = 1 - Math.sqrt(1 - Math.random());
      const y = -h / 2 + p * h;
      const currentRadius = (rBase * (1 - p)) + 0.3; const theta = Math.random() * Math.PI * 2;
      const targetPos = new THREE.Vector3(currentRadius * Math.cos(theta), y, currentRadius * Math.sin(theta));
      const color = CONFIG.colors.lights[Math.floor(Math.random() * CONFIG.colors.lights.length)];
      const speed = 2 + Math.random() * 3;
      return { chaosPos, targetPos, color, speed, currentPos: chaosPos.clone(), timeOffset: Math.random() * 100 };
    });
  }, []);

  useFrame((stateObj, delta) => {
    if (!groupRef.current) return;
    const isFormed = state === 'FORMED';
    const time = stateObj.clock.elapsedTime;
    groupRef.current.children.forEach((child, i) => {
      const objData = data[i];
      const target = isFormed ? objData.targetPos : objData.chaosPos;
      objData.currentPos.lerp(target, delta * 2.0);
      const mesh = child as THREE.Mesh;
      mesh.position.copy(objData.currentPos);
      const intensity = (Math.sin(time * objData.speed + objData.timeOffset) + 1) / 2;
      if (mesh.material) { (mesh.material as THREE.MeshStandardMaterial).emissiveIntensity = isFormed ? 1.5 + intensity * 1.9 : 0; }
    });
  });

  return (
    <group ref={groupRef}>
      {data.map((obj, i) => ( <mesh key={i} scale={[0.15, 0.15, 0.15]} geometry={geometry}>
          <meshStandardMaterial color={obj.color} emissive={obj.color} emissiveIntensity={0} toneMapped={false} />
        </mesh> ))}
    </group>
  );
};

// --- Component: Top Star (No Photo, Pure Gold 3D Star) ---
const TopStar = ({ state }: { state: 'CHAOS' | 'FORMED' }) => {
  const groupRef = useRef<THREE.Group>(null);

  const starShape = useMemo(() => {
    const shape = new THREE.Shape();
    const outerRadius = 1.3; const innerRadius = 0.7; const points = 5;
    for (let i = 0; i < points * 2; i++) {
      const radius = i % 2 === 0 ? outerRadius : innerRadius;
      const angle = (i / (points * 2)) * Math.PI * 2 + Math.PI / 2;
      i === 0 ? shape.moveTo(radius*Math.cos(angle), radius*Math.sin(angle)) : shape.lineTo(radius*Math.cos(angle), radius*Math.sin(angle));
    }
    shape.closePath();
    return shape;
  }, []);

  const starGeometry = useMemo(() => {
    return new THREE.ExtrudeGeometry(starShape, {
      depth: 0.4, // 增加一点厚度 
      bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.1, bevelSegments: 3,
    });
  }, [starShape]);

  // 纯金材质
  const goldMaterial = useMemo(() => new THREE.MeshStandardMaterial({
    color: CONFIG.colors.gold,
    emissive: CONFIG.colors.gold,
    emissiveIntensity: 0.62, // 适中亮度，既发光又有质感
    roughness: 0.1,
    metalness: 1.0,
  }), []);

  useFrame((rootState, delta) => {
    const g = groupRef.current;
    if (!g) return;
    // 星形始终朝向镜头 —— 避免旋转到侧面时变成一条黄线
    g.quaternion.copy(rootState.camera.quaternion);
    g.rotateZ(Math.sin(rootState.clock.elapsedTime * 0.6) * 0.10);
    const targetScale = state === 'FORMED' ? 1 : 0;
    g.scale.lerp(new THREE.Vector3(targetScale, targetScale, targetScale), delta * 3);
  });

  return (
    <group ref={groupRef} position={[0, CONFIG.tree.height / 2 + 1.8, 0]}>
      <sprite scale={[6, 6, 1]}>
        <spriteMaterial map={glowTexture} color="#FFDE9B" transparent opacity={0.12} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </sprite>
      <Float speed={2} rotationIntensity={0.2} floatIntensity={0.2}>
        <mesh geometry={starGeometry} material={goldMaterial} />
      </Float>
    </group>
  );
};

// ===================================================================================
//  梦幻特效层：流光飘带 / 烟火 / 树体闪烁 / 飘雪 / 光斑 / 星云 / 地面光晕
// ===================================================================================

const FIREWORK_COLORS = CONFIG.colors.fireworks.map((c) => new THREE.Color(c));
const BOKEH_COLORS = CONFIG.colors.bokeh.map((c) => new THREE.Color(c));
const GLITTER_COLORS = CONFIG.colors.glitter.map((c) => new THREE.Color(c));

// 通用柔和光斑贴图（星芒 / 地面光晕用）

// --- 流光飘带材质 ---
const RibbonMaterial = shaderMaterial(
  { uTime: 0, uPixelRatio: 1 },
  `uniform float uTime; uniform float uPixelRatio;
   attribute float aPhase; attribute float aTint; attribute float aSeed;
   varying vec3 vColor; varying float vAlpha;
   void main() {
     vec3 p = position;
     p.y += sin(uTime * 0.6 + aPhase * 6.2831) * 0.16;
     vec4 mv = modelViewMatrix * vec4(p, 1.0);
     gl_Position = projectionMatrix * mv;

     float flow = fract(aPhase * 0.85 - uTime * 0.11);
     float head = pow(max(0.0, 1.0 - abs(flow - 0.5) * 4.5), 2.0);
     float head2 = pow(max(0.0, 1.0 - abs(fract(flow + 0.5) - 0.5) * 8.0), 2.0);
     float trail = pow(max(0.0, 1.0 - abs(flow - 0.5) * 1.6), 1.2);
     float twinkle = 0.60 + 0.40 * sin(uTime * 3.1 + aSeed * 47.0);

     vec3 gold = vec3(1.0, 0.72, 0.30);
     vec3 ice  = vec3(0.45, 0.85, 1.0);
     vec3 rose = vec3(1.0, 0.48, 0.66);
     vec3 tint = aTint < 0.4 ? gold : (aTint < 0.7 ? ice : rose);

     vColor = tint * (0.35 + head * 4.0 + head2 * 1.4 + trail * 0.25) * twinkle;
     vAlpha = 0.10 + head * 0.80 + head2 * 0.28 + trail * 0.10;
     gl_PointSize = (0.9 + head * 6.5 + head2 * 2.2 + trail * 0.9) * uPixelRatio * (82.0 / -mv.z);
   }`,
  `varying vec3 vColor; varying float vAlpha;
   void main() {
     float d = length(gl_PointCoord - 0.5);
     if (d > 0.5) discard;
     float a = pow(smoothstep(0.5, 0.0, d), 1.7);
     gl_FragColor = vec4(vColor, a * vAlpha);
   }`
);
extend({ RibbonMaterial });

// --- 烟火材质 ---
const FireworkMaterial = shaderMaterial(
  { uTime: 0, uPixelRatio: 1 },
  `uniform float uTime; uniform float uPixelRatio;
   attribute vec3 aOrigin; attribute vec3 aVelocity; attribute float aBirth; attribute float aLife;
   attribute vec3 aColor; attribute float aSize; attribute float aSeed; attribute float aGravity;
   varying vec3 vColor; varying float vAlpha;
   void main() {
     float age = uTime - aBirth;
     float life = age / aLife;
     if (life < 0.0 || life > 1.0) {
       gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
       gl_PointSize = 0.0;
       vAlpha = 0.0;
       vColor = vec3(0.0);
       return;
     }
     float k = (1.0 - exp(-0.9 * age)) / 0.9;
     vec3 p = aOrigin + aVelocity * k;
     p.y -= aGravity * age * age;
     float wob = life * 1.1;
     p.x += sin(uTime * 5.0 + aSeed * 41.0) * wob * 0.35;
     p.y += cos(uTime * 4.2 + aSeed * 23.0) * wob * 0.35;

     vec4 mv = modelViewMatrix * vec4(p, 1.0);
     gl_Position = projectionMatrix * mv;

     float fade = pow(1.0 - life, 1.6);
     float flicker = 0.55 + 0.45 * sin(uTime * 26.0 + aSeed * 63.0);
     vAlpha = fade * flicker;
     vColor = aColor * (0.55 + 2.3 * fade);
     gl_PointSize = aSize * uPixelRatio * (60.0 / -mv.z) * (0.35 + 0.65 * (1.0 - life));
   }`,
  `varying vec3 vColor; varying float vAlpha;
   void main() {
     float d = length(gl_PointCoord - 0.5);
     if (d > 0.5) discard;
     float a = pow(smoothstep(0.5, 0.0, d), 1.4);
     gl_FragColor = vec4(vColor, a * vAlpha);
   }`
);
extend({ FireworkMaterial });

// --- 树体闪烁 / 飘雪 / 光斑 通用闪烁材质 ---
const GlitterMaterial = shaderMaterial(
  { uTime: 0, uPixelRatio: 1 },
  `uniform float uTime; uniform float uPixelRatio;
   attribute vec3 aColor; attribute float aSize; attribute float aSeed;
   varying vec3 vColor; varying float vAlpha;
   void main() {
     vec3 p = position;
     p.x += sin(uTime * 0.9 + aSeed * 31.0) * 0.10;
     p.y += cos(uTime * 0.8 + aSeed * 17.0) * 0.10;
     vec4 mv = modelViewMatrix * vec4(p, 1.0);
     gl_Position = projectionMatrix * mv;
     float tw = pow(abs(sin(uTime * 1.9 + aSeed * 39.0)), 3.0);
     vColor = aColor * (0.30 + 1.05 * tw);
     vAlpha = 0.14 + 0.55 * tw;
     gl_PointSize = aSize * uPixelRatio * (60.0 / -mv.z);
   }`,
  `varying vec3 vColor; varying float vAlpha;
   void main() {
     float d = length(gl_PointCoord - 0.5);
     if (d > 0.5) discard;
     float core = pow(smoothstep(0.5, 0.0, d), 2.2);
     float flare = pow(max(0.0, 1.0 - abs(gl_PointCoord.x - 0.5) * 9.0), 3.0) * pow(max(0.0, 1.0 - abs(gl_PointCoord.y - 0.5) * 9.0), 3.0);
     gl_FragColor = vec4(vColor, (core + flare * 0.55) * vAlpha);
   }`
);
extend({ GlitterMaterial });

// --- 飘雪材质 ---
const SnowMaterial = shaderMaterial(
  { uTime: 0, uPixelRatio: 1 },
  `uniform float uTime; uniform float uPixelRatio;
   attribute vec3 aColor; attribute float aSize; attribute float aSeed; attribute float aSpeed;
   varying vec3 vColor; varying float vAlpha;
   void main() {
     vec3 p = position;
     p.y = mod(p.y - uTime * aSpeed, 72.0) - 14.0;
     p.x += sin(uTime * 0.45 + aSeed * 27.0) * 2.2;
     p.z += cos(uTime * 0.35 + aSeed * 19.0) * 1.6;
     vec4 mv = modelViewMatrix * vec4(p, 1.0);
     gl_Position = projectionMatrix * mv;
     float tw = 0.6 + 0.4 * sin(uTime * 2.3 + aSeed * 33.0);
     vColor = aColor * (0.7 + 0.5 * tw);
     vAlpha = tw * 0.38;
     gl_PointSize = aSize * uPixelRatio * (55.0 / -mv.z);
   }`,
  `varying vec3 vColor; varying float vAlpha;
   void main() {
     float d = length(gl_PointCoord - 0.5);
     if (d > 0.5) discard;
     float a = pow(smoothstep(0.5, 0.0, d), 1.8);
     gl_FragColor = vec4(vColor, a * vAlpha);
   }`
);
extend({ SnowMaterial });

// --- 光斑（Bokeh）材质 ---
const BokehMaterial = shaderMaterial(
  { uTime: 0, uPixelRatio: 1 },
  `uniform float uTime; uniform float uPixelRatio;
   attribute vec3 aColor; attribute float aSize; attribute float aSeed;
   varying vec3 vColor; varying float vAlpha;
   void main() {
     vec3 p = position;
     p.x += sin(uTime * 0.10 + aSeed * 31.0) * 3.0;
     p.y += cos(uTime * 0.08 + aSeed * 43.0) * 2.4;
     p.z += sin(uTime * 0.06 + aSeed * 23.0) * 2.0;
     vec4 mv = modelViewMatrix * vec4(p, 1.0);
     gl_Position = projectionMatrix * mv;
     float breathe = 0.55 + 0.45 * sin(uTime * 0.55 + aSeed * 51.0);
     vColor = aColor;
     vAlpha = 0.06 * breathe;
     gl_PointSize = aSize * uPixelRatio * (60.0 / -mv.z);
   }`,
  `varying vec3 vColor; varying float vAlpha;
   void main() {
     float d = length(gl_PointCoord - 0.5) * 2.0;
     if (d > 1.0) discard;
     float body = pow(smoothstep(1.0, 0.0, d), 2.6);
     float rim = smoothstep(0.55, 0.95, d) * (1.0 - smoothstep(0.95, 1.0, d));
     gl_FragColor = vec4(vColor * (0.6 + rim * 0.8), (body * 0.75 + rim * 0.25) * vAlpha);
   }`
);
extend({ BokehMaterial });

// --- 星云背景材质 ---
const NebulaMaterial = shaderMaterial(
  { uTime: 0 },
  `varying vec3 vDir;
   void main() {
     vDir = normalize(position);
     gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
   }`,
  `uniform float uTime; varying vec3 vDir;
   float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
   void main() {
     float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
     vec3 deep = vec3(0.0008, 0.0016, 0.0036);
     vec3 mid  = vec3(0.0022, 0.0055, 0.0075);
     vec3 top  = vec3(0.0040, 0.0024, 0.0072);
     vec3 col = mix(deep, mid, smoothstep(0.05, 0.55, h));
     col = mix(col, top, smoothstep(0.52, 1.0, h));

     float band = sin(vDir.x * 2.6 + vDir.z * 0.6 + uTime * 0.04) * 0.5 + 0.5;
     col += vec3(0.0016, 0.0055, 0.0048) * band * smoothstep(0.25, 0.95, h) * 0.8;

     float glow = pow(max(0.0, dot(vDir, normalize(vec3(0.0, 0.22, -1.0)))), 5.0);
     col += vec3(0.0085, 0.0060, 0.0026) * glow;

     float glow2 = pow(max(0.0, dot(vDir, normalize(vec3(0.35, -0.1, -0.9)))), 7.0);
     col += vec3(0.0018, 0.0036, 0.0072) * glow2;

     col += (hash(vDir.xy * 240.0) - 0.5) * 0.0007;
     gl_FragColor = vec4(col, 1.0);
   }`
);
extend({ NebulaMaterial });

// --- 流光飘带：绕树螺旋上升的光带 ---
const LightRibbons = () => {
  const matRef = useRef<any>(null);
  const geometry = useMemo(() => {
    const strands = 3;
    const per = 820;
    const total = strands * per;
    const position = new Float32Array(total * 3);
    const phase = new Float32Array(total);
    const tint = new Float32Array(total);
    const seed = new Float32Array(total);
    const h = CONFIG.tree.height;
    const rBase = CONFIG.tree.radius;
    const tints = [0.2, 0.62, 0.86];
    let k = 0;
    for (let s = 0; s < strands; s++) {
      for (let i = 0; i < per; i++) {
        const p = i / (per - 1);
        const y = -h / 2 + p * h;
        const r = rBase * (1 - p) * (1.03 + 0.07 * s) + 0.6;
        const theta = s * ((Math.PI * 2) / strands) + p * Math.PI * 2 * 3.1;
        position[k * 3] = Math.cos(theta) * r;
        position[k * 3 + 1] = y;
        position[k * 3 + 2] = Math.sin(theta) * r;
        phase[k] = p;
        tint[k] = tints[s];
        seed[k] = Math.random();
        k++;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(position, 3));
    g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    g.setAttribute('aTint', new THREE.BufferAttribute(tint, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    return g;
  }, []);

  useFrame((state) => {
    if (matRef.current) {
      matRef.current.uTime = state.clock.elapsedTime;
      matRef.current.uPixelRatio = state.gl.getPixelRatio();
    }
  });

  return (
    <points geometry={geometry} frustumCulled={false}>
      {/* @ts-ignore */}
      <ribbonMaterial ref={matRef} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
    </points>
  );
};

// --- 烟火：循环绽放的烟花 ---
const FIREWORK_SLOTS = 6;
const FIREWORK_PARTICLES = 420;

const Fireworks = () => {
  const matRef = useRef<any>(null);
  const timer = useRef({ next: 0.4, slot: 0 });
  const scratchColor = useMemo(() => new THREE.Color(), []);
  const white = useMemo(() => new THREE.Color('#FFFFFF'), []);
  const dir = useMemo(() => new THREE.Vector3(), []);

  const fx = useMemo(() => {
    const total = FIREWORK_SLOTS * FIREWORK_PARTICLES;
    const geometry = new THREE.BufferGeometry();
    const position = new THREE.BufferAttribute(new Float32Array(total * 3), 3);
    const origin = new THREE.BufferAttribute(new Float32Array(total * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const velocity = new THREE.BufferAttribute(new Float32Array(total * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const birth = new THREE.BufferAttribute(new Float32Array(total).fill(-1e6), 1).setUsage(THREE.DynamicDrawUsage);
    const life = new THREE.BufferAttribute(new Float32Array(total).fill(1), 1).setUsage(THREE.DynamicDrawUsage);
    const color = new THREE.BufferAttribute(new Float32Array(total * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const size = new THREE.BufferAttribute(new Float32Array(total).fill(1), 1).setUsage(THREE.DynamicDrawUsage);
    const seed = new THREE.BufferAttribute(new Float32Array(total), 1);
    const gravity = new THREE.BufferAttribute(new Float32Array(total).fill(1.6), 1).setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < total; i++) (seed.array as Float32Array)[i] = Math.random();
    geometry.setAttribute('position', position);
    geometry.setAttribute('aOrigin', origin);
    geometry.setAttribute('aVelocity', velocity);
    geometry.setAttribute('aBirth', birth);
    geometry.setAttribute('aLife', life);
    geometry.setAttribute('aColor', color);
    geometry.setAttribute('aSize', size);
    geometry.setAttribute('aSeed', seed);
    geometry.setAttribute('aGravity', gravity);
    return { geometry, origin, velocity, birth, life, color, size, gravity };
  }, []);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    if (matRef.current) {
      matRef.current.uTime = t;
      matRef.current.uPixelRatio = state.gl.getPixelRatio();
    }
    if (t < timer.current.next) return;

    timer.current.next = t + 0.85 + Math.random() * 1.15;
    const slot = timer.current.slot;
    timer.current.slot = (slot + 1) % FIREWORK_SLOTS;
    const base = slot * FIREWORK_PARTICLES;

    const ox = (Math.random() - 0.5) * 120;
    const oy = 18 + Math.random() * 28;
    const oz = -8 - Math.random() * 42;
    const baseColor = FIREWORK_COLORS[(Math.random() * FIREWORK_COLORS.length) | 0];
    const type = Math.random();

    for (let i = 0; i < FIREWORK_PARTICLES; i++) {
      const idx = base + i;
      const i3 = idx * 3;
      let speed: number;
      let lifeSec: number;
      let psize: number;
      let grav: number;

      if (i < 6) {
        dir.set(0, 0, 0);
        speed = 0.6 + Math.random() * 1.4;
        lifeSec = 0.45 + Math.random() * 0.25;
        psize = 45 + Math.random() * 45;
        grav = 0.15;
      } else if (type < 0.26) {
        dir.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
        if (dir.lengthSq() < 1e-4) dir.set(1, 0, 0);
        dir.normalize();
        speed = 8 + Math.random() * 13;
        lifeSec = 2.4 + Math.random() * 1.3;
        psize = 10 + Math.random() * 12;
        grav = 1.4;
      } else if (type < 0.82) {
        const a = Math.random() * Math.PI * 2;
        const e = 0.3 + Math.random() * 0.8;
        dir.set(Math.cos(a) * (1 - e * 0.55), e, Math.sin(a) * (1 - e * 0.55)).normalize();
        speed = 7 + Math.random() * 12;
        lifeSec = 3.4 + Math.random() * 1.6;
        psize = 9 + Math.random() * 11;
        grav = 2.6;
      } else {
        const a = Math.random() * Math.PI * 2;
        dir.set(Math.cos(a), (Math.random() - 0.5) * 0.22, Math.sin(a)).normalize();
        speed = 9 + Math.random() * 10;
        lifeSec = 2.0 + Math.random() * 0.9;
        psize = 10 + Math.random() * 12;
        grav = 0.7;
      }

      scratchColor.copy(baseColor).lerp(white, Math.random() * 0.55);

      (fx.origin.array as Float32Array)[i3] = ox;
      (fx.origin.array as Float32Array)[i3 + 1] = oy;
      (fx.origin.array as Float32Array)[i3 + 2] = oz;
      (fx.velocity.array as Float32Array)[i3] = dir.x * speed;
      (fx.velocity.array as Float32Array)[i3 + 1] = dir.y * speed;
      (fx.velocity.array as Float32Array)[i3 + 2] = dir.z * speed;
      (fx.birth.array as Float32Array)[idx] = t;
      (fx.life.array as Float32Array)[idx] = lifeSec;
      (fx.color.array as Float32Array)[i3] = scratchColor.r;
      (fx.color.array as Float32Array)[i3 + 1] = scratchColor.g;
      (fx.color.array as Float32Array)[i3 + 2] = scratchColor.b;
      (fx.size.array as Float32Array)[idx] = psize;
      (fx.gravity.array as Float32Array)[idx] = grav;
    }

    fx.origin.needsUpdate = true;
    fx.velocity.needsUpdate = true;
    fx.birth.needsUpdate = true;
    fx.life.needsUpdate = true;
    fx.color.needsUpdate = true;
    fx.size.needsUpdate = true;
    fx.gravity.needsUpdate = true;
  });

  return (
    <points geometry={fx.geometry} frustumCulled={false}>
      {/* @ts-ignore */}
      <fireworkMaterial ref={matRef} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
    </points>
  );
};

// --- 树体闪烁：附着在树表面的细碎星芒 ---
const TreeGlitter = () => {
  const matRef = useRef<any>(null);
  const geometry = useMemo(() => {
    const count = 1300;
    const position = new Float32Array(count * 3);
    const color = new Float32Array(count * 3);
    const size = new Float32Array(count);
    const seed = new Float32Array(count);
    const h = CONFIG.tree.height;
    const rBase = CONFIG.tree.radius;
    for (let i = 0; i < count; i++) {
      const p = Math.pow(Math.random(), 1.25);
      const y = -h / 2 + p * h;
      const r = (rBase * (1 - p) * (0.55 + Math.random() * 0.5) + 0.35) * 1.02;
      const theta = Math.random() * Math.PI * 2;
      position[i * 3] = Math.cos(theta) * r;
      position[i * 3 + 1] = y;
      position[i * 3 + 2] = Math.sin(theta) * r;
      const c = GLITTER_COLORS[(Math.random() * GLITTER_COLORS.length) | 0];
      color[i * 3] = c.r; color[i * 3 + 1] = c.g; color[i * 3 + 2] = c.b;
      size[i] = 1.1 + Math.random() * 2.0;
      seed[i] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(position, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    return g;
  }, []);

  useFrame((state) => {
    if (matRef.current) {
      matRef.current.uTime = state.clock.elapsedTime;
      matRef.current.uPixelRatio = state.gl.getPixelRatio();
    }
  });

  return (
    <points geometry={geometry} frustumCulled={false}>
      {/* @ts-ignore */}
      <glitterMaterial ref={matRef} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
    </points>
  );
};

// --- 飘雪：金银雪粒缓缓落下 ---
const Snow = () => {
  const matRef = useRef<any>(null);
  const geometry = useMemo(() => {
    const count = 700;
    const position = new Float32Array(count * 3);
    const color = new Float32Array(count * 3);
    const size = new Float32Array(count);
    const seed = new Float32Array(count);
    const speed = new Float32Array(count);
    const palette = [new THREE.Color('#FFFFFF'), new THREE.Color('#FFE9B8'), new THREE.Color('#DCEBFF')];
    for (let i = 0; i < count; i++) {
      position[i * 3] = (Math.random() - 0.5) * 120;
      position[i * 3 + 1] = Math.random() * 72;
      position[i * 3 + 2] = (Math.random() - 0.5) * 120;
      const c = palette[(Math.random() * palette.length) | 0];
      color[i * 3] = c.r; color[i * 3 + 1] = c.g; color[i * 3 + 2] = c.b;
      size[i] = 1.0 + Math.random() * 2.2;
      seed[i] = Math.random();
      speed[i] = 1.4 + Math.random() * 2.6;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(position, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    g.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1));
    return g;
  }, []);

  useFrame((state) => {
    if (matRef.current) {
      matRef.current.uTime = state.clock.elapsedTime;
      matRef.current.uPixelRatio = state.gl.getPixelRatio();
    }
  });

  return (
    <points geometry={geometry} frustumCulled={false}>
      {/* @ts-ignore */}
      <snowMaterial ref={matRef} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
    </points>
  );
};

// --- 梦幻光斑：缓慢漂浮的焦外光圈 ---
const BokehLights = () => {
  const matRef = useRef<any>(null);
  const geometry = useMemo(() => {
    const count = 30;
    const position = new Float32Array(count * 3);
    const color = new Float32Array(count * 3);
    const size = new Float32Array(count);
    const seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      position[i * 3] = (Math.random() - 0.5) * 96;
      position[i * 3 + 1] = -18 + Math.random() * 48;
      position[i * 3 + 2] = -12 + Math.random() * 58;
      const c = BOKEH_COLORS[(Math.random() * BOKEH_COLORS.length) | 0];
      color[i * 3] = c.r; color[i * 3 + 1] = c.g; color[i * 3 + 2] = c.b;
      size[i] = 5 + Math.random() * 8;
      seed[i] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(position, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    return g;
  }, []);

  useFrame((state) => {
    if (matRef.current) {
      matRef.current.uTime = state.clock.elapsedTime;
      matRef.current.uPixelRatio = state.gl.getPixelRatio();
    }
  });

  return (
    <points geometry={geometry} frustumCulled={false}>
      {/* @ts-ignore */}
      <bokehMaterial ref={matRef} transparent depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
    </points>
  );
};

// --- 星云背景 ---
const Nebula = () => {
  const matRef = useRef<any>(null);
  useFrame((state) => {
    if (matRef.current) matRef.current.uTime = state.clock.elapsedTime;
  });
  return (
    <mesh frustumCulled={false} renderOrder={-10}>
      <sphereGeometry args={[420, 32, 24]} />
      {/* @ts-ignore */}
      <nebulaMaterial ref={matRef} side={THREE.BackSide} depthWrite={false} depthTest={false} toneMapped={false} />
    </mesh>
  );
};

// --- 地面光晕 ---
const GroundGlow = () => (
  <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -11.15, 0]}>
    <planeGeometry args={[40, 40]} />
    <meshBasicMaterial map={glowTexture} color="#2C8F6D" transparent opacity={0.24} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
  </mesh>
);

// --- 树后柔光（氛围光晕） ---
const TreeAura = () => (
  <sprite position={[0, 2, -16]} scale={[88, 88, 1]}>
    <spriteMaterial map={glowTexture} color="#2FA88A" transparent opacity={0.14} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
  </sprite>
);

// --- Main Scene Experience ---
const Experience = ({ sceneState, rotationSpeed, onPhotoSelect }: { sceneState: 'CHAOS' | 'FORMED', rotationSpeed: number, onPhotoSelect: (p: PhotoPick) => void }) => {
  const controlsRef = useRef<any>(null);
  const aberration = useMemo(() => new THREE.Vector2(0.00034, 0.00046), []);
  useFrame(() => {
    if (controlsRef.current) {
      controlsRef.current.setAzimuthalAngle(controlsRef.current.getAzimuthalAngle() + rotationSpeed);
      controlsRef.current.update();
    }
  });

  return (
    <>
      <PerspectiveCamera makeDefault position={[0, 5, 58]} fov={45} />
      <OrbitControls ref={controlsRef} enablePan={false} enableZoom={true} minDistance={30} maxDistance={120} autoRotate={rotationSpeed === 0 && sceneState === 'FORMED'} autoRotateSpeed={0.3} maxPolarAngle={Math.PI / 1.7} />

      <color attach="background" args={['#000300']} />
      <Nebula />
      <Stars radius={100} depth={50} count={5000} factor={4} saturation={0} fade speed={1} />
      <Environment files="/hdri/dikhololo_night_1k.hdr" background={false} />

      <BokehLights />
      <Snow />
      <Fireworks />

      <ambientLight intensity={0.4} color="#003311" />
      <pointLight position={[30, 30, 30]} intensity={100} color={CONFIG.colors.warmLight} />
      <pointLight position={[-30, 10, -30]} intensity={50} color={CONFIG.colors.gold} />
      <pointLight position={[0, -20, 10]} intensity={30} color="#ffffff" />
      {/* 贴近树的补光：让挂饰的颜色和金属高光更明显 */}
      <pointLight position={[17, 2, 17]} intensity={110} distance={48} decay={2} color="#FFE3B0" />
      <pointLight position={[-17, -3, 15]} intensity={85} distance={48} decay={2} color="#CFE8FF" />
      <group position={[0, -6, 0]}>
        {/* 树心暖光：让铃铛/彩球/礼物的颜色更亮更通透 */}
        <pointLight position={[0, -1, 0]} intensity={55} distance={30} decay={2} color="#FFD9A0" />
        <Foliage state={sceneState} />
        <Suspense fallback={null}>
           <PhotoOrnaments state={sceneState} onSelect={onPhotoSelect} />
           <ChristmasElements state={sceneState} />
           <FairyLights state={sceneState} />
           <TopStar state={sceneState} />
        </Suspense>
        <TreeGlitter />
        <LightRibbons />
        <GroundGlow />
        <TreeAura />
        <Sparkles count={900} scale={52} size={9} speed={0.35} opacity={0.45} color={CONFIG.colors.silver} />
      </group>

      <EffectComposer multisampling={8}>
        <Bloom luminanceThreshold={0.60} luminanceSmoothing={0.22} intensity={1.85} radius={0.7} mipmapBlur />
        <ChromaticAberration offset={aberration} radialModulation={false} modulationOffset={0} />
        <Vignette eskil={false} offset={0.1} darkness={1.15} />
      </EffectComposer>
    </>
  );
};

// --- Gesture Controller ---
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const GestureController = ({ onGesture, onMove, onStatus, debugMode }: any) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const camStyle = debugMode
    ? { position: 'fixed' as const, top: 0, right: 0, width: '320px', zIndex: 100, opacity: 0.62, pointerEvents: 'none' as const }
    : { position: 'fixed' as const, top: 0, right: 0, width: '1px', zIndex: -1, opacity: 0, pointerEvents: 'none' as const };

  useEffect(() => {
    let gestureRecognizer: GestureRecognizer;
    let requestRef: number;

    const setup = async () => {
      onStatus("正在请求摄像头…");
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          onStatus("无法使用摄像头 · 请用右下角按钮控制");
          return;
        }
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        onStatus("正在加载手势模型…");
        const vision = await FilesetResolver.forVisionTasks("/mediapipe/wasm");
        gestureRecognizer = await GestureRecognizer.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: "/mediapipe/gesture_recognizer.task",
            delegate: "GPU"
          },
          runningMode: "VIDEO",
          numHands: 1
        });
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play();
          onStatus("手势已就绪 · 张开手掌散开 / 握拳聚合");
          predictWebcam();
        }
      } catch (err: any) {
        const name = (err && err.name) || '';
        const message = (err && err.message) || '';
        if (name === 'NotFoundError' || name === 'OverconstrainedError' || /device not found|no camera/i.test(message)) {
          onStatus("未检测到摄像头 · 请用右下角按钮控制");
        } else if (name === 'NotAllowedError' || name === 'SecurityError') {
          onStatus("摄像头未授权 · 请在浏览器允许后刷新");
        } else {
          onStatus(`AI 不可用 (${message || '未知错误'}) · 按钮仍可控制`);
        }
      }
    };

    const predictWebcam = () => {
      if (gestureRecognizer && videoRef.current && canvasRef.current) {
        if (videoRef.current.videoWidth > 0) {
            const results = gestureRecognizer.recognizeForVideo(videoRef.current, Date.now());
            const ctx = canvasRef.current.getContext("2d");
            if (ctx && debugMode) {
                ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
                canvasRef.current.width = videoRef.current.videoWidth; canvasRef.current.height = videoRef.current.videoHeight;
                if (results.landmarks) for (const landmarks of results.landmarks) {
                        const drawingUtils = new DrawingUtils(ctx);
                        drawingUtils.drawConnectors(landmarks, GestureRecognizer.HAND_CONNECTIONS, { color: "#FFD700", lineWidth: 2 });
                        drawingUtils.drawLandmarks(landmarks, { color: "#FF0000", lineWidth: 1 });
                }
            } else if (ctx && !debugMode) ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);

            if (results.gestures.length > 0) {
              const name = results.gestures[0][0].categoryName; const score = results.gestures[0][0].score;
              if (score > 0.4) {
                 if (name === "Open_Palm") onGesture("CHAOS"); if (name === "Closed_Fist") onGesture("FORMED");
                 if (debugMode) onStatus(`识别到手势：${name}`);
              }
              if (results.landmarks.length > 0) {
                const speed = (0.5 - results.landmarks[0][0].x) * 0.15;
                onMove(Math.abs(speed) > 0.01 ? speed : 0);
              }
            } else { onMove(0); if (debugMode) onStatus("手势就绪 · 未检测到手"); }
        }
        requestRef = requestAnimationFrame(predictWebcam);
      }
    };
    setup();
    return () => cancelAnimationFrame(requestRef);
  }, [onGesture, onMove, onStatus, debugMode]);

  return (
    <>
      <video ref={videoRef} className={debugMode ? 'hud-cam' : ''} style={camStyle} playsInline muted autoPlay />
      <canvas ref={canvasRef} className={debugMode ? 'hud-cam' : ''} style={{ ...camStyle, height: debugMode ? 'auto' : '1px', zIndex: debugMode ? 101 : -1 }} />
    </>
  );
};

// --- App Entry ---
export default function GrandTreeApp() {
  const [sceneState, setSceneState] = useState<'CHAOS' | 'FORMED'>('FORMED');
  const [rotationSpeed, setRotationSpeed] = useState(0);
  const [aiStatus, setAiStatus] = useState("正在启动…");
  const [debugMode, setDebugMode] = useState(false);
  const [showHint, setShowHint] = useState(true);
  const [focused, setFocused] = useState<PhotoPick | null>(null);

  // 状态点配色：就绪=绿，提示=橙，异常=红
  const statusTone = /就绪/.test(aiStatus)
    ? 'live'
    : /不可用/.test(aiStatus)
      ? 'bad'
      : /未检测到|未授权|无法/.test(aiStatus)
        ? 'warn'
        : 'busy';

  useEffect(() => {
    const timer = setTimeout(() => setShowHint(false), 15000);
    return () => clearTimeout(timer);
  }, []);

  // Esc 关闭大图
  useEffect(() => {
    if (!focused) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFocused(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focused]);

  return (
    <div style={{ width: '100vw', height: '100vh', backgroundColor: '#000', position: 'relative', overflow: 'hidden' }}>
      <div style={{ width: '100%', height: '100%', position: 'absolute', top: 0, left: 0, zIndex: 1 }}>
        <Canvas dpr={[1.35, 2]} gl={{ antialias: true, powerPreference: 'high-performance', toneMapping: THREE.ReinhardToneMapping }} shadows>
            <Experience sceneState={sceneState} rotationSpeed={rotationSpeed} onPhotoSelect={setFocused} />
        </Canvas>
      </div>
      <GestureController onGesture={setSceneState} onMove={setRotationSpeed} onStatus={setAiStatus} debugMode={debugMode} />

      <div className="hud">
        {/* 品牌 */}
        <div className="hud-brand">
          <span className="hud-brand__mark">🎄</span>
          <div>
            <div className="hud-brand__title">圣诞树 · 记忆之树</div>
            <div className="hud-brand__sub">Grand Luxury · Interactive 3D Tree</div>
          </div>
        </div>

        {/* 手势状态 */}
        <div className={`hud-status is-${statusTone}`}>
          <span className="hud-status__dot" />
          <span>{aiStatus}</span>
        </div>

        {/* 数据 */}
        <div className="hud-stats">
          <div className="hud-stat">
            <div className="hud-stat__label">Memories</div>
            <div className="hud-stat__value">
              {CONFIG.counts.ornaments}
              <em>张照片</em>
            </div>
          </div>
          <span className="hud-stats__divider" />
          <div className="hud-stat">
            <div className="hud-stat__label">Foliage</div>
            <div className="hud-stat__value">
              {(CONFIG.counts.foliage / 1000).toFixed(0)}K
              <em>颗粒子</em>
            </div>
          </div>
        </div>

        {/* 首次提示 */}
        <div className={`hud-hint${showHint ? '' : ' is-hidden'}`}>
          <span>拖动旋转 · 滚轮缩放 · 点照片放大 · 右下角切换形态</span>
          <span>张开手掌 = 散开 · 握拳 = 聚合</span>
        </div>

        {/* 操作按钮 */}
        <div className="hud-actions">
          <button
            className={`hud-btn${debugMode ? ' is-on' : ''}`}
            onClick={() => setDebugMode((v) => !v)}
            title="查看摄像头画面与手势识别"
          >
            {debugMode ? '关闭调试' : '调试相机'}
          </button>
          <button
            className="hud-btn hud-btn--primary"
            onClick={() => setSceneState((s) => (s === 'CHAOS' ? 'FORMED' : 'CHAOS'))}
          >
            {sceneState === 'CHAOS' ? '聚合成树' : '让树散开'}
          </button>
        </div>
      </div>

      {/* 点击照片后的大图查看 */}
      {focused && (
        <div className="photo-viewer" onClick={() => setFocused(null)}>
          <div
            className={`photo-viewer__card is-${focused.style}`}
            style={focused.style === 'thin' ? { borderColor: focused.color } : undefined}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="photo-viewer__imgwrap">
              <img src={focused.src} alt="memory" draggable={false} />
            </div>
            {focused.style !== 'bare' && <div className="photo-viewer__caption">Merry Christmas</div>}
            {focused.style === 'tape' && <span className="photo-viewer__tape" />}
          </div>
          <div className="photo-viewer__hint">点击空白处 或 按 Esc 关闭</div>
        </div>
      )}
    </div>
  );
}