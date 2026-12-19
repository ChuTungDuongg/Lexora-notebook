/**
 * High-resolution organic stipple point-cloud samplers for 13 scientific & academic silhouettes.
 * Each point includes normalized coordinates [-1, 1], volumetric depth z, accent weight,
 * and an articulated `part` ID so individual sub-components (turning book page, meshing gears,
 * swiveling telescope barrel, rising bubbles, spinning car wheels, orbiting electrons, etc.)
 * animate authentically in real time.
 */

export interface CloudPoint {
  x: number;
  y: number;
  z: number;
  accent: number;
  part: number;
  param: number;
}

export interface ScienceForm {
  id: string;
  shortLabel: string;
  label: string;
  field: string;
  samplePair: string;
}

export const SCIENCE_FORMS: ScienceForm[] = [
  // Row 1 — Khoa học Tự nhiên & Công nghệ lõi (11 ngành)
  {
    id: "dna",
    shortLabel: "Sinh học",
    label: "Xoắn kép DNA",
    field: "Sinh học phân tử",
    samplePair: "Base pair ↔ Cặp bazơ nitơ",
  },
  {
    id: "microscope",
    shortLabel: "Y sinh",
    label: "Kính hiển vi",
    field: "Y sinh & Vi sinh học",
    samplePair: "Biopsy margin ↔ Bờ diện sinh thiết",
  },
  {
    id: "botany",
    shortLabel: "Thực vật",
    label: "Cành lá thực vật",
    field: "Thực vật học & Sinh thái",
    samplePair: "Chlorophyll ↔ Diệp lục tố",
  },
  {
    id: "chemistry",
    shortLabel: "Hóa học",
    label: "Mạng phân tử Benzen 3D",
    field: "Hóa học hữu cơ",
    samplePair: "Aromatic ring ↔ Vòng thơm cộng hưởng",
  },
  {
    id: "math",
    shortLabel: "Toán học",
    label: "Tích phân & Đường cong hàm số",
    field: "Toán học & Giải tích",
    samplePair: "Eigenvalue ↔ Giá trị riêng",
  },
  {
    id: "atom",
    shortLabel: "Vật lý",
    label: "Mô hình nguyên tử",
    field: "Vật lý lượng tử",
    samplePair: "Wavelength ↔ Bước sóng (nm)",
  },
  {
    id: "telescope",
    shortLabel: "Thiên văn",
    label: "Kính thiên văn",
    field: "Thiên văn học",
    samplePair: "Redshift ↔ Dịch chuyển đỏ",
  },
  {
    id: "spacecraft",
    shortLabel: "Hàng không",
    label: "Vệ tinh quỹ đạo & Pin mặt trời",
    field: "Hàng không vũ trụ",
    samplePair: "Orbital apogee ↔ Điểm viễn địa quỹ đạo",
  },
  {
    id: "binary",
    shortLabel: "Tin học",
    label: "Mạng nơ-ron đa tầng",
    field: "Khoa học máy tính & AI",
    samplePair: "Attention weight ↔ Trọng số chú ý",
  },
  {
    id: "microchip",
    shortLabel: "Điện tử",
    label: "Vi mạch điện tử",
    field: "Điện tử & Bán dẫn",
    samplePair: "Gate leakage ↔ Dòng rò cổng",
  },
  {
    id: "gear",
    shortLabel: "Cơ khí",
    label: "Hệ bánh răng cơ khí",
    field: "Kỹ thuật cơ khí",
    samplePair: "Torque load ↔ Tải mô-men xoắn",
  },
  // Row 2 — Kỹ thuật ứng dụng, Kinh tế, Pháp lý, Xã hội & Nhân văn (11 ngành)
  {
    id: "automotive",
    shortLabel: "Ô tô",
    label: "Khí động học ô tô",
    field: "Kỹ thuật ô tô",
    samplePair: "Drag coefficient ↔ Hệ số cản khí động",
  },
  {
    id: "architecture",
    shortLabel: "Xây dựng",
    label: "Cầu dây văng & Công trình",
    field: "Kỹ thuật xây dựng",
    samplePair: "Tensile truss ↔ Giàn chịu kéo",
  },
  {
    id: "economics",
    shortLabel: "Kinh tế",
    label: "Quả cầu thương mại toàn cầu",
    field: "Kinh tế & Tài chính",
    samplePair: "Capital flow ↔ Dòng luân chuyển vốn",
  },
  {
    id: "law",
    shortLabel: "Luật học",
    label: "Cán cân công lý",
    field: "Luật học & Pháp lý",
    samplePair: "Due process ↔ Thủ tục tố tụng hợp pháp",
  },
  {
    id: "criminology",
    shortLabel: "Tội phạm",
    label: "Vân tay & Kính lúp pháp y",
    field: "Tội phạm học & Pháp y",
    samplePair: "Forensic trace ↔ Dấu vết pháp y",
  },
  {
    id: "military",
    shortLabel: "Quân sự",
    label: "Bản đồ tác chiến đột phá",
    field: "Khoa học quân sự",
    samplePair: "Deep envelopment ↔ Đột phá vu hồi chiến dịch",
  },
  {
    id: "psychology",
    shortLabel: "Tâm lý",
    label: "Mạng nơ-ron & Tâm trí",
    field: "Tâm lý học nhận thức",
    samplePair: "Cognitive bias ↔ Thiên kiến nhận thức",
  },
  {
    id: "journalism",
    shortLabel: "Báo chí",
    label: "Tháp phát sóng & Truyền thông",
    field: "Báo chí & Truyền thông",
    samplePair: "Fact-check ↔ Kiểm chứng sự kiện",
  },
  {
    id: "history",
    shortLabel: "Lịch sử",
    label: "Đồng hồ cát & Dòng thời gian",
    field: "Lịch sử & Khảo cổ học",
    samplePair: "Chronicle ↔ Biên niên sử",
  },
  {
    id: "book",
    shortLabel: "Nhân văn",
    label: "Sách mở & Bút lông ngỗng",
    field: "Khoa học xã hội & Nhân văn",
    samplePair: "Primary source ↔ Tư liệu gốc",
  },
  {
    id: "music",
    shortLabel: "Nghệ thuật",
    label: "Đàn Violin & Vĩ cầm",
    field: "Âm nhạc & Nghệ thuật",
    samplePair: "Harmonic overtone ↔ Bội âm hài",
  },
];

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function pushSegment(
  out: CloudPoint[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  count: number,
  spread: number,
  rng: () => number,
  accent = 0.3,
  part = 0,
  zBase = 0,
): void {
  for (let i = 0; i < count; i += 1) {
    const t = count <= 1 ? 0.5 : i / (count - 1);
    out.push({
      x: x1 + (x2 - x1) * t + (rng() - 0.5) * spread,
      y: y1 + (y2 - y1) * t + (rng() - 0.5) * spread,
      z: zBase + (rng() - 0.5) * 0.16,
      accent: Math.min(1, Math.max(0, accent + (rng() - 0.5) * 0.2)),
      part,
      param: t,
    });
  }
}

function pushArc(
  out: CloudPoint[],
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  a0: number,
  a1: number,
  count: number,
  spread: number,
  rng: () => number,
  accent = 0.35,
  rot = 0,
  part = 0,
): void {
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  for (let i = 0; i < count; i += 1) {
    const t = count <= 1 ? 0 : i / (count - 1);
    const a = a0 + (a1 - a0) * t;
    const lx = Math.cos(a) * rx;
    const ly = Math.sin(a) * ry;
    out.push({
      x: cx + lx * cosR - ly * sinR + (rng() - 0.5) * spread,
      y: cy + lx * sinR + ly * cosR + (rng() - 0.5) * spread,
      z: Math.sin(a) * 0.22 + (rng() - 0.5) * 0.12,
      accent: Math.min(1, Math.max(0, accent + (rng() - 0.5) * 0.2)),
      part,
      param: a,
    });
  }
}

function pushQuad(
  out: CloudPoint[],
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  count: number,
  spread: number,
  rng: () => number,
  accent = 0.38,
  part = 0,
): void {
  for (let i = 0; i < count; i += 1) {
    const t = count <= 1 ? 0.5 : i / (count - 1);
    const u = 1 - t;
    out.push({
      x: u * u * x0 + 2 * u * t * cx + t * t * x1 + (rng() - 0.5) * spread,
      y: u * u * y0 + 2 * u * t * cy + t * t * y1 + (rng() - 0.5) * spread,
      z: (rng() - 0.5) * 0.16,
      accent: Math.min(1, Math.max(0, accent + (rng() - 0.5) * 0.2)),
      part,
      param: t,
    });
  }
}

function rotatePoints(pts: CloudPoint[], angleRad: number): CloudPoint[] {
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return pts.map((p) => ({
    x: p.x * c - p.y * s,
    y: p.x * s + p.y * c,
    z: p.z,
    accent: p.accent,
    part: p.part,
    param: p.param,
  }));
}

function normalizeToCount(
  raw: CloudPoint[],
  totalCount: number,
  rng: () => number,
): CloudPoint[] {
  const out: CloudPoint[] = [];
  if (raw.length === 0) return out;
  for (let i = 0; i < totalCount; i += 1) {
    const src = raw[Math.floor((i / totalCount) * raw.length) % raw.length];
    const mist = i % 29 === 0 ? 0.042 : 0.008;
    out.push({
      x: src.x + (rng() - 0.5) * mist,
      y: src.y + (rng() - 0.5) * mist,
      z: src.z,
      accent: src.accent,
      part: src.part,
      param: src.param,
    });
  }
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

/* 1. DNA DOUBLE HELIX — Volumetric 3D strands + 16 base-pair rungs */
function sampleDna(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  const turns = 2.35;
  for (let s = 0; s < 2; s += 1) {
    const phase = s * Math.PI;
    for (let i = 0; i < 460; i += 1) {
      const t = i / 459;
      const y = (t - 0.5) * 1.66;
      const angle = t * turns * Math.PI * 2 + phase;
      const radius = 0.34 + Math.sin(t * Math.PI) * 0.08;
      // Store canonical helix phase in param so HeroInkCanvas twists it smoothly in 3D!
      pts.push({
        x: Math.sin(angle) * radius + (rng() - 0.5) * 0.036,
        y: y + (rng() - 0.5) * 0.022,
        z: Math.cos(angle) * radius + (rng() - 0.5) * 0.036,
        accent: s === 0 ? 0.78 : 0.48,
        part: s,
        param: angle,
      });
    }
  }
  for (let r = 0; r < 16; r += 1) {
    const t = 0.06 + (r / 15) * 0.88;
    const y = (t - 0.5) * 1.66;
    const angle = t * turns * Math.PI * 2;
    const radius = 0.34 + Math.sin(t * Math.PI) * 0.08;
    const x0 = Math.sin(angle) * radius;
    const z0 = Math.cos(angle) * radius;
    const x1 = Math.sin(angle + Math.PI) * radius;
    const z1 = Math.cos(angle + Math.PI) * radius;
    for (let k = 0; k < 24; k += 1) {
      const u = k / 23;
      pts.push({
        x: x0 + (x1 - x0) * u + (rng() - 0.5) * 0.018,
        y: y + (rng() - 0.5) * 0.016,
        z: z0 + (z1 - z0) * u + (rng() - 0.5) * 0.018,
        accent: u > 0.4 && u < 0.6 ? 0.92 : 0.45,
        part: 2,
        param: u,
      });
    }
  }
  return pts;
}

/* 2. MULTI-LAYER NEURAL NETWORK GRAPH (Computer Science & AI) —
   part=0: 4-layer volumetric neuron nodes (Input 3 -> Hidden 5 -> Hidden 5 -> Output 3)
   part=1: Weighted synaptic edges connecting layers with live forward-propagation pulses!
*/
function sampleBinary(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  const layers: { x: number; ys: number[] }[] = [
    { x: -0.74, ys: [-0.44, 0, 0.44] },
    { x: -0.25, ys: [-0.64, -0.32, 0, 0.32, 0.64] },
    { x: 0.25, ys: [-0.64, -0.32, 0, 0.32, 0.64] },
    { x: 0.74, ys: [-0.44, 0, 0.44] },
  ];

  // Build 3D neuron coordinates with gentle cylindrical depth curvature
  const nodes: { x: number; y: number; z: number; layer: number }[][] = layers.map(
    (layer, lIdx) =>
      layer.ys.map((y, nIdx) => ({
        x: layer.x,
        y,
        z: Math.sin((nIdx + lIdx * 1.3) * 1.4) * 0.24,
        layer: lIdx,
      })),
  );

  // part=1: Dense synaptic edges between adjacent layers (forward-propagation pathways)
  for (let l = 0; l < nodes.length - 1; l += 1) {
    const srcLayer = nodes[l];
    const dstLayer = nodes[l + 1];
    for (const a of srcLayer) {
      for (const b of dstLayer) {
        const edgeDots = 12;
        for (let k = 1; k < edgeDots; k += 1) {
          const t = k / edgeDots;
          const x = a.x + (b.x - a.x) * t + (rng() - 0.5) * 0.01;
          const y = a.y + (b.y - a.y) * t + (rng() - 0.5) * 0.01;
          const z = a.z + (b.z - a.z) * t + (rng() - 0.5) * 0.02;
          pts.push({
            x,
            y,
            z,
            accent: 0.42,
            part: 1,
            param: (x + 0.78) / 1.56,
          });
        }
      }
    }
  }

  // part=0: Luminous multi-ring stippled neuron nodes at each layer
  for (const layerNodes of nodes) {
    for (const node of layerNodes) {
      // Outer neuron halo ring
      for (let i = 0; i < 32; i += 1) {
        const ang = (i / 32) * Math.PI * 2;
        pts.push({
          x: node.x + Math.cos(ang) * 0.088 + (rng() - 0.5) * 0.01,
          y: node.y + Math.sin(ang) * 0.088 + (rng() - 0.5) * 0.01,
          z: node.z + Math.sin(ang) * 0.04,
          accent: 0.9,
          part: 0,
          param: (node.x + 0.78) / 1.56,
        });
      }
      // Dense core nucleus inside each neuron
      for (let i = 0; i < 18; i += 1) {
        const ang = rng() * Math.PI * 2;
        const rad = Math.sqrt(rng()) * 0.045;
        pts.push({
          x: node.x + Math.cos(ang) * rad,
          y: node.y + Math.sin(ang) * rad,
          z: node.z + (rng() - 0.5) * 0.05,
          accent: 1,
          part: 0,
          param: (node.x + 0.78) / 1.56,
        });
      }
    }
  }

  return pts;
}

/* 3. INTERLOCKING MECHANICAL GEARS — 3 meshing counter-rotating gears!
   part=0: Main 14-tooth gear centered at (-0.18, 0.12)
   part=1: Upper-right 9-tooth pinion centered at (0.43, -0.32)
   part=2: Lower-right 7-tooth idler centered at (0.5, 0.42)
*/
function pushGear(
  pts: CloudPoint[],
  cx: number,
  cy: number,
  rOuter: number,
  rRoot: number,
  rHub: number,
  teeth: number,
  spokes: number,
  part: number,
  rng: () => number,
): void {
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i += 1) {
    const a0 = i * step;
    const a1 = a0 + step * 0.18;
    const a2 = a0 + step * 0.28;
    const a3 = a0 + step * 0.64;
    const a4 = a0 + step * 0.74;
    const a5 = (i + 1) * step;
    const p = (r: number, a: number): [number, number] => [
      cx + Math.cos(a) * r,
      cy + Math.sin(a) * r,
    ];
    const [x0, y0] = p(rRoot, a0);
    const [x1, y1] = p(rRoot, a1);
    const [x2, y2] = p(rOuter, a2);
    const [x3, y3] = p(rOuter, a3);
    const [x4, y4] = p(rRoot, a4);
    const [x5, y5] = p(rRoot, a5);
    pushSegment(pts, x0, y0, x1, y1, 9, 0.012, rng, 0.45, part);
    pushSegment(pts, x1, y1, x2, y2, 12, 0.012, rng, 0.72, part);
    pushSegment(pts, x2, y2, x3, y3, 14, 0.012, rng, 0.88, part);
    pushSegment(pts, x3, y3, x4, y4, 12, 0.012, rng, 0.72, part);
    pushSegment(pts, x4, y4, x5, y5, 9, 0.012, rng, 0.45, part);
  }
  pushArc(pts, cx, cy, rRoot * 0.8, rRoot * 0.8, 0, Math.PI * 2, 120, 0.014, rng, 0.55, 0, part);
  pushArc(pts, cx, cy, rRoot * 0.68, rRoot * 0.68, 0, Math.PI * 2, 90, 0.012, rng, 0.4, 0, part);
  pushArc(pts, cx, cy, rHub, rHub, 0, Math.PI * 2, 74, 0.014, rng, 0.88, 0, part);
  pushArc(pts, cx, cy, rHub * 0.45, rHub * 0.45, 0, Math.PI * 2, 34, 0.01, rng, 0.95, 0, part);
  for (let s = 0; s < spokes; s += 1) {
    const a = (s / spokes) * Math.PI * 2;
    const perp = a + Math.PI / 2;
    for (const side of [-0.018, 0.018]) {
      pushSegment(
        pts,
        cx + Math.cos(a) * rHub + Math.cos(perp) * side,
        cy + Math.sin(a) * rHub + Math.sin(perp) * side,
        cx + Math.cos(a) * rRoot * 0.68 + Math.cos(perp) * side,
        cy + Math.sin(a) * rRoot * 0.68 + Math.sin(perp) * side,
        16,
        0.012,
        rng,
        0.62,
        part,
      );
    }
  }
}

function sampleGear(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  pushGear(pts, -0.18, 0.12, 0.56, 0.45, 0.16, 14, 6, 0, rng);
  pushGear(pts, 0.44, -0.32, 0.31, 0.23, 0.09, 9, 4, 1, rng);
  pushGear(pts, 0.5, 0.42, 0.24, 0.17, 0.07, 7, 3, 2, rng);
  return pts;
}

/* 4. OPEN BOOK WITH LIVE PAGE-TURNING —
   part=0: Open book covers, stacked left/right pages & text lines
   part=1: Active turning page (x in [0, 0.74], y in [-0.34, 0.44]) that flips 180 deg across spine!
   part=2: Rising golden-emerald reading sparks above spine
*/
function sampleBook(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  // Spine & binding crease
  pushSegment(pts, 0, -0.34, 0, 0.5, 76, 0.016, rng, 0.9, 0);
  // Left & Right static page stacks + hardcover edges
  for (const dir of [-1, 1]) {
    pushQuad(pts, 0, -0.34, dir * 0.36, -0.5, dir * 0.78, -0.28, 100, 0.015, rng, 0.75, 0);
    pushQuad(pts, 0, 0.46, dir * 0.36, 0.3, dir * 0.78, 0.48, 100, 0.015, rng, 0.68, 0);
    pushSegment(pts, dir * 0.78, -0.28, dir * 0.78, 0.48, 70, 0.015, rng, 0.65, 0);
    // Stacked pages & hardcover base
    pushQuad(pts, 0, 0.53, dir * 0.4, 0.38, dir * 0.84, 0.54, 72, 0.014, rng, 0.48, 0);
    pushQuad(pts, 0, 0.59, dir * 0.42, 0.45, dir * 0.88, 0.6, 62, 0.014, rng, 0.38, 0);
    pushSegment(pts, dir * 0.84, -0.22, dir * 0.84, 0.54, 48, 0.014, rng, 0.48, 0);
    pushSegment(pts, dir * 0.88, -0.16, dir * 0.88, 0.6, 40, 0.014, rng, 0.36, 0);
    // 7 fine stippled lines of text on each open page
    for (let line = 0; line < 7; line += 1) {
      const ly = -0.2 + line * 0.095;
      pushQuad(
        pts,
        dir * 0.1,
        ly,
        dir * 0.38,
        ly - 0.055,
        dir * 0.68,
        ly + 0.01,
        24,
        0.011,
        rng,
        dir > 0 ? 0.6 : 0.48,
        0,
      );
    }
  }
  // part=1: Dedicated turning page starting flat on the right side (x in [0.02, 0.75])
  // HeroInkCanvas hinges this page around x=0 from angle 0 -> pi continuously!
  pushQuad(pts, 0.01, -0.34, 0.36, -0.46, 0.75, -0.28, 74, 0.014, rng, 0.95, 1);
  pushQuad(pts, 0.01, 0.46, 0.36, 0.34, 0.75, 0.48, 74, 0.014, rng, 0.92, 1);
  pushSegment(pts, 0.75, -0.28, 0.75, 0.48, 60, 0.014, rng, 0.95, 1);
  for (let line = 0; line < 6; line += 1) {
    const ly = -0.18 + line * 0.105;
    pushQuad(pts, 0.11, ly, 0.38, ly - 0.04, 0.66, ly + 0.01, 26, 0.01, rng, 0.85, 1);
  }
  // part=2: Rising bilingual reading motes above the spine
  for (let i = 0; i < 28; i += 1) {
    pts.push({
      x: (rng() - 0.5) * 0.45,
      y: -0.52 - rng() * 0.24,
      z: (rng() - 0.5) * 0.2,
      accent: 0.92,
      part: 2,
      param: rng(),
    });
  }
  // part=3: Graceful calligraphic quill feather pen writing above the right page!
  // Nib rests near (0.34, -0.02), quill shaft arches up-right to (0.86, -0.78)
  pushQuad(pts, 0.34, -0.02, 0.56, -0.44, 0.86, -0.78, 86, 0.012, rng, 0.96, 3);
  // Sweeping upper feather vane contour
  pushQuad(pts, 0.46, -0.22, 0.48, -0.64, 0.86, -0.78, 76, 0.014, rng, 0.88, 3);
  // Sweeping lower feather vane contour with classic notch
  pushQuad(pts, 0.48, -0.2, 0.78, -0.34, 0.86, -0.78, 76, 0.014, rng, 0.84, 3);
  // Fine diagonal feather barbs along the quill plume
  for (let b = 0; b < 7; b += 1) {
    const t = 0.25 + b * 0.1;
    const u = 1 - t;
    const qx = u * u * 0.34 + 2 * u * t * 0.56 + t * t * 0.86;
    const qy = u * u * -0.02 + 2 * u * t * -0.44 + t * t * -0.78;
    const span = (1 - Math.abs(t - 0.6) * 1.6) * 0.16;
    pushSegment(pts, qx, qy, qx - span * 0.8, qy - span * 0.9, 10, 0.008, rng, 0.78, 3);
    pushSegment(pts, qx, qy, qx + span * 0.9, qy + span * 0.45, 10, 0.008, rng, 0.74, 3);
  }
  // Sharp ink nib tip
  pushSegment(pts, 0.31, 0.04, 0.36, -0.06, 16, 0.008, rng, 1, 3);
  return pts;
}

/* 5. OPTICAL TELESCOPE — Swiveling barrel scanning the sky!
   part=0: Equatorial mount + 3-leg tripod + accessory tray (anchored)
   part=1: Optical tube + dew shield + finder scope + focus knobs (pivots smoothly around (-0.04, -0.04)!)
   part=2: Starfield & ringed planet/nebula glimmer in upper-right sky
*/
function sampleTelescope(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  const dirX = 0.82;
  const dirY = -0.57;
  const perpX = -dirY;
  const perpY = dirX;
  const pivX = -0.04;
  const pivY = -0.04;

  const addTube = (s0: number, s1: number, r0: number, r1: number, count: number, acc: number) => {
    const ax0 = pivX + s0 * dirX + r0 * perpX;
    const ay0 = pivY + s0 * dirY + r0 * perpY - 0.1;
    const ax1 = pivX + s1 * dirX + r1 * perpX;
    const ay1 = pivY + s1 * dirY + r1 * perpY - 0.1;
    const bx0 = pivX + s0 * dirX - r0 * perpX;
    const by0 = pivY + s0 * dirY - r0 * perpY - 0.1;
    const bx1 = pivX + s1 * dirX - r1 * perpX;
    const by1 = pivY + s1 * dirY - r1 * perpY - 0.1;
    pushSegment(pts, ax0, ay0, ax1, ay1, count, 0.014, rng, acc, 1);
    pushSegment(pts, bx0, by0, bx1, by1, count, 0.014, rng, acc, 1);
    pushSegment(pts, ax0, ay0, bx0, by0, Math.max(18, Math.floor(count * 0.35)), 0.012, rng, acc, 1);
    pushSegment(pts, ax1, ay1, bx1, by1, Math.max(18, Math.floor(count * 0.35)), 0.012, rng, acc, 1);
    // Internal cylindrical stipple ribs for high detail
    for (let k = 1; k <= 3; k += 1) {
      const f = k / 4;
      pushSegment(
        pts,
        ax0 + (ax1 - ax0) * f,
        ay0 + (ay1 - ay0) * f,
        bx0 + (bx1 - bx0) * f,
        by0 + (by1 - by0) * f,
        14,
        0.01,
        rng,
        acc * 0.78,
        1,
      );
    }
  };

  addTube(-0.66, -0.42, 0.055, 0.072, 48, 0.65); // Eyepiece & diagonal prism
  addTube(-0.42, 0.45, 0.098, 0.155, 130, 0.78); // Main optical barrel
  addTube(0.45, 0.68, 0.175, 0.195, 56, 0.92); // Objective dew shield
  // Finder scope & dual mounting rings on top of barrel
  pushSegment(pts, -0.14, -0.3, 0.24, -0.56, 48, 0.012, rng, 0.8, 1);
  pushSegment(pts, -0.02, -0.22, -0.07, -0.34, 14, 0.01, rng, 0.7, 1);
  pushSegment(pts, 0.15, -0.34, 0.1, -0.46, 14, 0.01, rng, 0.7, 1);
  // Focus wheel under eyepiece
  pushArc(pts, -0.4, 0.24, 0.055, 0.055, 0, Math.PI * 2, 26, 0.01, rng, 0.9, 0, 1);

  // part=0: Equatorial mount head & 3-leg tripod with brace tray
  pushArc(pts, pivX, pivY, 0.095, 0.095, 0, Math.PI * 2, 54, 0.012, rng, 0.88, 0, 0);
  pushSegment(pts, pivX - 0.04, 0.05, -0.54, 0.76, 100, 0.015, rng, 0.55, 0);
  pushSegment(pts, pivX + 0.04, 0.05, 0.46, 0.76, 100, 0.015, rng, 0.55, 0);
  pushSegment(pts, pivX, 0.05, pivX, 0.72, 84, 0.014, rng, 0.48, 0);
  pushSegment(pts, -0.34, 0.46, 0.26, 0.46, 48, 0.014, rng, 0.45, 0);
  pushSegment(pts, -0.26, 0.5, 0.18, 0.5, 34, 0.012, rng, 0.35, 0);

  // part=2: Twinkling stars & mini ringed planet ahead of objective lens
  const stars: [number, number, number][] = [
    [0.72, -0.68, 0.065],
    [0.52, -0.8, 0.048],
    [0.85, -0.44, 0.05],
    [0.34, -0.76, 0.036],
  ];
  for (const [sx, sy, sr] of stars) {
    pushSegment(pts, sx - sr, sy, sx + sr, sy, 12, 0.008, rng, 0.98, 2);
    pushSegment(pts, sx, sy - sr, sx, sy + sr, 12, 0.008, rng, 0.98, 2);
  }
  pushArc(pts, 0.68, -0.62, 0.12, 0.035, 0, Math.PI * 2, 34, 0.008, rng, 0.9, -0.35, 2);
  return pts;
}

/* 6. LABORATORY MICROSCOPE — Focus rack moving gently up & down + light cone!
   part=0: Weighted base, C-arm, stage, mirror
   part=1: Sliding optical body tube, eyepiece & objective lenses (moves along tube axis!)
   part=2: Glowing specimen illumination beam
*/
function sampleMicroscope(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  // Heavy horseshoe base
  pushSegment(pts, -0.6, 0.75, 0.58, 0.75, 96, 0.018, rng, 0.7, 0);
  pushSegment(pts, -0.54, 0.64, 0.5, 0.64, 84, 0.016, rng, 0.58, 0);
  pushSegment(pts, -0.6, 0.75, -0.54, 0.64, 18, 0.014, rng, 0.55, 0);
  pushSegment(pts, 0.58, 0.75, 0.5, 0.64, 18, 0.014, rng, 0.55, 0);
  // Sculpted C-arm + inner contour
  pushQuad(pts, 0.3, 0.64, 0.62, 0.18, 0.28, -0.38, 130, 0.02, rng, 0.68, 0);
  pushQuad(pts, 0.16, 0.64, 0.46, 0.18, 0.16, -0.32, 110, 0.018, rng, 0.54, 0);
  // Coaxial coarse & fine focus wheels
  pushArc(pts, 0.36, 0.14, 0.095, 0.095, 0, Math.PI * 2, 52, 0.012, rng, 0.9, 0, 0);
  pushArc(pts, 0.36, 0.14, 0.048, 0.048, 0, Math.PI * 2, 26, 0.01, rng, 0.95, 0, 0);
  // Specimen stage + clips + glass slide
  pushSegment(pts, -0.5, 0.26, 0.24, 0.26, 82, 0.016, rng, 0.78, 0);
  pushSegment(pts, -0.5, 0.31, 0.24, 0.31, 64, 0.014, rng, 0.55, 0);
  pushSegment(pts, -0.38, 0.21, 0.04, 0.21, 36, 0.012, rng, 0.92, 0);
  // Sub-stage condenser & mirror
  pushArc(pts, -0.18, 0.49, 0.14, 0.075, 0, Math.PI * 2, 58, 0.014, rng, 0.75, -0.15, 0);
  pushSegment(pts, -0.18, 0.56, -0.18, 0.64, 16, 0.012, rng, 0.6, 0);

  // part=1: Optical body tube, eyepiece, revolving nosepiece & triple objective lenses
  pushSegment(pts, 0.15, -0.68, -0.22, -0.02, 92, 0.016, rng, 0.82, 1);
  pushSegment(pts, 0.31, -0.59, -0.06, 0.07, 92, 0.016, rng, 0.82, 1);
  pushSegment(pts, 0.15, -0.68, 0.31, -0.59, 26, 0.014, rng, 0.88, 1);
  pushSegment(pts, 0.21, -0.8, 0.35, -0.72, 28, 0.014, rng, 0.95, 1);
  pushSegment(pts, 0.19, -0.66, 0.24, -0.78, 18, 0.012, rng, 0.85, 1);
  pushSegment(pts, 0.29, -0.6, 0.34, -0.72, 18, 0.012, rng, 0.85, 1);
  // Revolving turret + 2 visible objectives
  pushArc(pts, -0.14, 0.04, 0.115, 0.072, 0, Math.PI * 2, 48, 0.014, rng, 0.86, 0, 1);
  pushSegment(pts, -0.17, 0.1, -0.21, 0.19, 18, 0.012, rng, 0.95, 1);
  pushSegment(pts, -0.07, 0.09, -0.03, 0.17, 16, 0.012, rng, 0.75, 1);

  // part=2: Subtle vertical light beam from mirror through specimen stage
  pushSegment(pts, -0.21, 0.44, -0.19, 0.23, 28, 0.014, rng, 0.95, 2);
  pushSegment(pts, -0.15, 0.44, -0.17, 0.23, 28, 0.014, rng, 0.95, 2);
  return pts;
}

/* 7. INTEGRATED MICROCHIP — 40-pin QFP with glowing signal pulses radiating from core! */
function sampleMicrochip(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  const box = (s: number, perSide: number, acc: number, part: number) => {
    pushSegment(pts, -s, -s, s, -s, perSide, 0.014, rng, acc, part);
    pushSegment(pts, s, -s, s, s, perSide, 0.014, rng, acc, part);
    pushSegment(pts, s, s, -s, s, perSide, 0.014, rng, acc, part);
    pushSegment(pts, -s, s, -s, -s, perSide, 0.014, rng, acc, part);
  };
  box(0.48, 76, 0.75, 0); // Outer QFP package
  box(0.41, 56, 0.48, 0); // Bevel frame
  box(0.24, 48, 0.9, 1); // Silicon die
  // Pin-1 orientation marker dot
  pushArc(pts, -0.34, -0.34, 0.035, 0.035, 0, Math.PI * 2, 18, 0.008, rng, 0.98, 0, 1);
  // Micro-logic core matrix inside die
  for (const offset of [-0.12, 0, 0.12]) {
    pushSegment(pts, -0.17, offset, 0.17, offset, 22, 0.009, rng, 0.9, 1);
    pushSegment(pts, offset, -0.17, offset, 0.17, 22, 0.009, rng, 0.9, 1);
  }
  // 9 pins on each of 4 sides (36 pins) + internal gold bond wires
  for (let i = 0; i < 9; i += 1) {
    const pos = -0.36 + (i / 8) * 0.72;
    pushSegment(pts, pos, -0.48, pos, -0.76, 16, 0.011, rng, 0.72, 1);
    pushSegment(pts, pos, 0.48, pos, 0.76, 16, 0.011, rng, 0.72, 1);
    pushSegment(pts, -0.48, pos, -0.76, pos, 16, 0.011, rng, 0.72, 1);
    pushSegment(pts, 0.48, pos, 0.76, pos, 16, 0.011, rng, 0.72, 1);
    if (i % 2 === 0) {
      pushSegment(pts, pos * 0.52, -0.24, pos, -0.48, 12, 0.01, rng, 0.55, 1);
      pushSegment(pts, pos * 0.52, 0.24, pos, 0.48, 12, 0.01, rng, 0.55, 1);
      pushSegment(pts, -0.24, pos * 0.52, -0.48, pos, 12, 0.01, rng, 0.55, 1);
      pushSegment(pts, 0.24, pos * 0.52, 0.48, pos, 12, 0.01, rng, 0.55, 1);
    }
  }
  return rotatePoints(pts, -0.1);
}

/* 8. CABLE-STAYED BRIDGE & ARCHITECTURE — Detailed truss + pylons + animated water ripples */
function sampleArchitecture(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  // Roadway deck + lower truss girder
  pushSegment(pts, -0.88, 0.26, 0.88, 0.26, 150, 0.015, rng, 0.82, 0);
  pushSegment(pts, -0.88, 0.35, 0.88, 0.35, 120, 0.014, rng, 0.58, 0);
  for (let i = -8; i <= 8; i += 1) {
    const x = i * 0.1;
    pushSegment(pts, x, 0.26, x + 0.05, 0.35, 9, 0.009, rng, 0.5, 0);
    pushSegment(pts, x + 0.05, 0.35, x + 0.1, 0.26, 9, 0.009, rng, 0.5, 0);
  }
  // Twin diamond A-frame pylons + crossbeams + piers
  for (const px of [-0.38, 0.38]) {
    pushSegment(pts, px - 0.11, 0.64, px, -0.66, 92, 0.015, rng, 0.88, 0);
    pushSegment(pts, px + 0.11, 0.64, px, -0.66, 92, 0.015, rng, 0.88, 0);
    pushSegment(pts, px - 0.075, 0.05, px + 0.075, 0.05, 18, 0.012, rng, 0.72, 0);
    pushSegment(pts, px - 0.045, -0.26, px + 0.045, -0.26, 14, 0.012, rng, 0.72, 0);
    // 6 pairs of stay cables fanning out from each pylon
    for (let k = 1; k <= 6; k += 1) {
      const topY = -0.6 + k * 0.072;
      const span = 0.065 + k * 0.072;
      pushSegment(pts, px, topY, px - span, 0.26, 22, 0.01, rng, 0.62, 0);
      pushSegment(pts, px, topY, px + span, 0.26, 22, 0.01, rng, 0.62, 0);
    }
  }
  // part=1: Shimmering water surface & inverted bridge reflection ripples
  for (let w = 0; w < 3; w += 1) {
    const wy = 0.64 + w * 0.085;
    pushSegment(pts, -0.82 + w * 0.1, wy, 0.82 - w * 0.1, wy, 68 - w * 14, 0.014, rng, 0.42, 1);
  }
  return pts;
}

/* 9. AERODYNAMIC AUTOMOTIVE — Spinning spoked wheels + flowing wind-tunnel streamlines!
   part=0: Sculpted coupe body, cabin, headlights, sill
   part=1: Front 6-spoke wheel spinning around (-0.48, 0.26)
   part=2: Rear 6-spoke wheel spinning around (0.50, 0.26)
   part=3: Flowing aerodynamic wind-tunnel streamlines
*/
function sampleAutomotive(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  // Sculpted fastback silhouette
  pushQuad(pts, -0.84, 0.22, -0.8, 0.0, -0.44, -0.03, 76, 0.015, rng, 0.78, 0);
  pushQuad(pts, -0.44, -0.03, -0.18, -0.34, 0.15, -0.34, 96, 0.015, rng, 0.9, 0);
  pushQuad(pts, 0.15, -0.34, 0.5, -0.31, 0.8, 0.01, 88, 0.015, rng, 0.85, 0);
  pushSegment(pts, 0.8, 0.01, 0.84, 0.23, 34, 0.014, rng, 0.74, 0);
  // Headlight, taillight & aerodynamic rocker panel
  pushSegment(pts, -0.81, 0.09, -0.68, 0.06, 18, 0.01, rng, 0.98, 0);
  pushSegment(pts, 0.74, 0.06, 0.82, 0.08, 16, 0.01, rng, 0.95, 0);
  pushSegment(pts, -0.84, 0.22, -0.67, 0.26, 24, 0.014, rng, 0.62, 0);
  pushSegment(pts, -0.29, 0.26, 0.31, 0.26, 74, 0.015, rng, 0.7, 0);
  pushSegment(pts, 0.69, 0.26, 0.84, 0.23, 24, 0.014, rng, 0.62, 0);
  // Cabin glasshouse, B-pillar & door character line
  pushQuad(pts, -0.34, -0.03, -0.11, -0.26, 0.15, -0.26, 62, 0.013, rng, 0.58, 0);
  pushQuad(pts, 0.15, -0.26, 0.38, -0.23, 0.5, -0.03, 48, 0.013, rng, 0.58, 0);
  pushSegment(pts, -0.34, -0.03, 0.5, -0.03, 66, 0.013, rng, 0.52, 0);
  pushSegment(pts, 0.05, -0.26, 0.01, -0.03, 22, 0.011, rng, 0.55, 0);
  pushQuad(pts, -0.4, 0.08, 0.05, 0.05, 0.62, 0.04, 62, 0.012, rng, 0.45, 0);

  // part=1 & part=2: Front & rear spinning wheels with 6 spokes + brake rotor ring
  const wheels: [number, number][] = [
    [-0.48, 1],
    [0.5, 2],
  ];
  for (const [wx, wPart] of wheels) {
    pushArc(pts, wx, 0.26, 0.195, 0.195, 0, Math.PI * 2, 96, 0.015, rng, 0.86, 0, wPart);
    pushArc(pts, wx, 0.26, 0.125, 0.125, 0, Math.PI * 2, 58, 0.013, rng, 0.68, 0, wPart);
    pushArc(pts, wx, 0.26, 0.045, 0.045, 0, Math.PI * 2, 22, 0.01, rng, 0.95, 0, wPart);
    for (let s = 0; s < 6; s += 1) {
      const a = (s / 6) * Math.PI * 2;
      pushSegment(
        pts,
        wx + Math.cos(a) * 0.045,
        0.26 + Math.sin(a) * 0.045,
        wx + Math.cos(a) * 0.125,
        0.26 + Math.sin(a) * 0.125,
        12,
        0.009,
        rng,
        0.82,
        wPart,
      );
    }
  }

  // part=3: Flowing aerodynamic wind-tunnel streamlines
  pushQuad(pts, -0.88, -0.2, -0.1, -0.58, 0.88, -0.2, 82, 0.014, rng, 0.65, 3);
  pushQuad(pts, -0.82, -0.35, -0.04, -0.7, 0.86, -0.35, 68, 0.014, rng, 0.48, 3);
  pushQuad(pts, -0.74, -0.5, 0.02, -0.8, 0.8, -0.5, 52, 0.014, rng, 0.36, 3);
  return pts;
}

/* 10. QUANTUM ATOM — Pulsing nucleus + 3 tilted orbital shells + actively orbiting electrons!
   part=0: Dense proton-neutron nucleus
   part=1: Static orbital shell paths (rotates gently in 3D)
   part=2, 3, 4: Three luminous electron clusters actively orbiting along each shell!
*/
function sampleAtom(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  for (let i = 0; i < 190; i += 1) {
    const a = rng() * Math.PI * 2;
    const rad = Math.sqrt(rng()) * 0.16;
    pts.push({
      x: Math.cos(a) * rad,
      y: Math.sin(a) * rad,
      z: (rng() - 0.5) * 0.32,
      accent: 0.94,
      part: 0,
      param: a,
    });
  }
  const angles = [0.2, 0.2 + Math.PI / 3, 0.2 + (2 * Math.PI) / 3];
  angles.forEach((rot, idx) => {
    pushArc(pts, 0, 0, 0.8, 0.29, 0, Math.PI * 2, 290, 0.015, rng, 0.55, rot, 1);
    // Electron dot-cloud tagged with part = 2 + idx so HeroInkCanvas orbits it continuously!
    for (let k = 0; k < 44; k += 1) {
      const ca = rng() * Math.PI * 2;
      const cr = Math.sqrt(rng()) * 0.068;
      pts.push({
        x: Math.cos(ca) * cr,
        y: Math.sin(ca) * cr,
        z: (rng() - 0.5) * 0.12,
        accent: 1,
        part: 2 + idx,
        param: rot,
      });
    }
  });
  return pts;
}

/* 11. CHEMISTRY — Razor-Sharp 3D Fused Benzene Molecular Lattice with Delocalized Pi-Rings!
   part=0: Fused hexagonal covalent bond scaffold + external functional substituent bonds
   part=1: Atomic vertex hubs (Carbon/Nitrogen nodes) pulsing cleanly
   part=2: Aromatic delocalized electron rings inside each benzene hexagon
*/
function sampleChemistry(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  const r = 0.34;
  // 3 fused aromatic hexagon centers forming a balanced academic polycyclic structure
  const dx = r * Math.sqrt(3);
  const centers: [number, number][] = [
    [-dx * 0.5, 0.16],
    [dx * 0.5, 0.16],
    [0, 0.16 - r * 1.5],
  ];

  const vertexMap = new Map<string, [number, number]>();
  const edgeSet = new Set<string>();

  for (const [cx, cy] of centers) {
    const verts: [number, number][] = [];
    for (let k = 0; k < 6; k += 1) {
      const ang = Math.PI / 6 + (k * Math.PI) / 3;
      const vx = cx + Math.cos(ang) * r;
      const vy = cy + Math.sin(ang) * r;
      verts.push([vx, vy]);
      const key = `${Math.round(vx * 50)},${Math.round(vy * 50)}`;
      if (!vertexMap.has(key)) vertexMap.set(key, [vx, vy]);
    }
    for (let k = 0; k < 6; k += 1) {
      const [x1, y1] = verts[k];
      const [x2, y2] = verts[(k + 1) % 6];
      const k1 = `${Math.round(x1 * 50)},${Math.round(y1 * 50)}`;
      const k2 = `${Math.round(x2 * 50)},${Math.round(y2 * 50)}`;
      const edgeKey = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
      if (!edgeSet.has(edgeKey)) {
        edgeSet.add(edgeKey);
        pushSegment(pts, x1, y1, x2, y2, 46, 0.006, rng, 0.88, 0);
      }
    }
    // part=2: Aromatic resonance circle inside each hexagon
    pushArc(pts, cx, cy, r * 0.56, r * 0.56, 0, Math.PI * 2, 74, 0.006, rng, 0.96, 0, 2);
  }

  // External substituent bonds sticking cleanly out of top/bottom-left/bottom-right vertices
  const tips: [number, number, number, number][] = [
    [0, -0.69, 0, -0.88],
    [-0.59, 0.33, -0.78, 0.44],
    [0.59, 0.33, 0.78, 0.44],
  ];
  for (const [x1, y1, x2, y2] of tips) {
    pushSegment(pts, x1, y1, x2, y2, 26, 0.006, rng, 0.82, 0);
    pushArc(pts, x2, y2, 0.048, 0.048, 0, Math.PI * 2, 22, 0.004, rng, 1, 0, 1);
  }

  // part=1: Crisp circular carbon atom hubs at every molecular vertex
  for (const [vx, vy] of vertexMap.values()) {
    pushArc(pts, vx, vy, 0.042, 0.042, 0, Math.PI * 2, 22, 0.004, rng, 1, 0, 1);
  }
  return pts;
}

/* 12. AEROSPACE — Razor-Sharp Orbital Satellite with Twin Gridded Solar Wings & Parabolic Dish!
   part=0: Central spacecraft bus + twin massive gridded solar panel wings + truss booms
   part=1: Parabolic high-gain dish antenna + tripod feed horn (tracks/sweeps gently!)
   part=2: Focused telemetry beam arcs pulsing cleanly from the parabolic dish tip
*/
function sampleSpacecraft(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];

  // 1) Central satellite bus (crisp beveled core: x in [-0.18, 0.18], y in [-0.24, 0.24])
  pushSegment(pts, -0.18, -0.24, 0.18, -0.24, 48, 0.006, rng, 0.95, 0);
  pushSegment(pts, 0.18, -0.24, 0.18, 0.24, 58, 0.006, rng, 0.95, 0);
  pushSegment(pts, 0.18, 0.24, -0.18, 0.24, 48, 0.006, rng, 0.95, 0);
  pushSegment(pts, -0.18, 0.24, -0.18, -0.24, 58, 0.006, rng, 0.95, 0);
  // Inner avionics bay frame & optical sensor lens
  pushSegment(pts, -0.11, -0.15, 0.11, -0.15, 28, 0.005, rng, 0.72, 0);
  pushSegment(pts, 0.11, -0.15, 0.11, 0.15, 34, 0.005, rng, 0.72, 0);
  pushSegment(pts, 0.11, 0.15, -0.11, 0.15, 28, 0.005, rng, 0.72, 0);
  pushSegment(pts, -0.11, 0.15, -0.11, -0.15, 34, 0.005, rng, 0.72, 0);
  pushArc(pts, 0, 0, 0.065, 0.065, 0, Math.PI * 2, 34, 0.005, rng, 1, 0, 0);

  // 2) Twin HUGE iconic gridded solar array wings extending left & right!
  for (const dir of [-1, 1]) {
    // Structural mounting truss boom connecting bus to solar wing
    pushSegment(pts, dir * 0.18, -0.04, dir * 0.27, -0.04, 16, 0.005, rng, 0.9, 0);
    pushSegment(pts, dir * 0.18, 0.04, dir * 0.27, 0.04, 16, 0.005, rng, 0.9, 0);
    const xIn = dir * 0.27;
    const xOut = dir * 0.9;
    const yTop = -0.21;
    const yBot = 0.21;
    // Outer wing frame (bold crisp border)
    pushSegment(pts, xIn, yTop, xOut, yTop, 72, 0.006, rng, 0.94, 0);
    pushSegment(pts, xIn, yBot, xOut, yBot, 72, 0.006, rng, 0.94, 0);
    pushSegment(pts, xIn, yTop, xIn, yBot, 48, 0.006, rng, 0.9, 0);
    pushSegment(pts, xOut, yTop, xOut, yBot, 48, 0.006, rng, 0.9, 0);
    // Horizontal photovoltaic cell dividers (2 inner rows -> 3 crisp strips)
    for (const gy of [-0.07, 0.07]) {
      pushSegment(pts, xIn, gy, xOut, gy, 54, 0.005, rng, 0.68, 0);
    }
    // Vertical solar cell dividers (3 inner columns -> 4 crisp cells per strip)
    for (let col = 1; col <= 3; col += 1) {
      const gx = xIn + (xOut - xIn) * (col / 4);
      pushSegment(pts, gx, yTop, gx, yBot, 38, 0.005, rng, 0.68, 0);
    }
  }

  // 3) part=1: Parabolic High-Gain Dish Antenna mounted on bottom/front of bus + feed tripod
  pushSegment(pts, 0, 0.24, 0, 0.34, 18, 0.005, rng, 0.9, 1); // Mast
  pushQuad(pts, -0.25, 0.42, 0, 0.26, 0.25, 0.42, 76, 0.006, rng, 0.96, 1); // Parabolic dish rim
  pushQuad(pts, -0.18, 0.4, 0, 0.3, 0.18, 0.4, 44, 0.005, rng, 0.72, 1); // Inner dish contour
  pushSegment(pts, -0.14, 0.37, 0, 0.52, 22, 0.005, rng, 0.85, 1); // Left tripod strut
  pushSegment(pts, 0.14, 0.37, 0, 0.52, 22, 0.005, rng, 0.85, 1); // Right tripod strut
  pushArc(pts, 0, 0.52, 0.032, 0.032, 0, Math.PI * 2, 20, 0.004, rng, 1, 0, 1); // Receiver horn tip

  // Small top telemetry mast & thruster nozzle on top of bus
  pushSegment(pts, 0, -0.24, 0, -0.44, 28, 0.005, rng, 0.88, 0);
  pushArc(pts, 0, -0.46, 0.034, 0.034, 0, Math.PI * 2, 20, 0.004, rng, 0.98, 0, 0);

  // 4) part=2: Clean focused downlink radio signal arcs beaming downward from the dish horn
  for (let w = 0; w < 3; w += 1) {
    const rad = 0.11 + w * 0.095;
    pushArc(pts, 0, 0.52, rad, rad, Math.PI * 0.22, Math.PI * 0.78, 32 + w * 10, 0.006, rng, 0.96 - w * 0.15, 0, 2);
  }

  return rotatePoints(pts, -0.42);
}

/* 13. BOTANICAL LEAF — Detailed venation + breeze sway + floating pollen motes! */
function sampleBotany(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  // Central petiole & midrib
  pushQuad(pts, -0.48, 0.76, -0.06, 0.16, 0.48, -0.7, 160, 0.015, rng, 0.88, 0);
  // Primary leaf blade contours
  pushQuad(pts, -0.24, 0.44, -0.66, -0.24, 0.48, -0.7, 190, 0.018, rng, 0.82, 0);
  pushQuad(pts, -0.24, 0.44, 0.62, 0.24, 0.48, -0.7, 190, 0.018, rng, 0.76, 0);
  // 7 pairs of curving secondary lateral veins
  for (let v = 1; v <= 7; v += 1) {
    const t = 0.18 + v * 0.105;
    const u = 1 - t;
    const mx = u * u * -0.48 + 2 * u * t * -0.06 + t * t * 0.48;
    const my = u * u * 0.76 + 2 * u * t * 0.16 + t * t * -0.7;
    const span = Math.max(0.06, (1 - Math.abs(t - 0.54) * 1.48) * 0.36);
    pushQuad(pts, mx, my, mx - span * 0.55, my - span * 0.15, mx - span * 0.96, my - span * 0.48, 24, 0.011, rng, 0.7, 0);
    pushQuad(pts, mx, my, mx + span * 0.42, my + span * 0.12, mx + span * 0.68, my + span * 0.34, 24, 0.011, rng, 0.65, 0);
  }
  // Fine organic cellular stippling inside leaf lamina
  for (let i = 0; i < 160; i += 1) {
    const t = 0.2 + rng() * 0.74;
    const u = 1 - t;
    const mx = u * u * -0.48 + 2 * u * t * -0.06 + t * t * 0.48;
    const my = u * u * 0.76 + 2 * u * t * 0.16 + t * t * -0.7;
    const spread = Math.max(0.04, (1 - Math.abs(t - 0.52) * 1.58) * 0.28);
    pts.push({
      x: mx + (rng() - 0.5) * spread * 1.55,
      y: my + (rng() - 0.5) * spread * 1.15,
      z: (rng() - 0.5) * 0.2,
      accent: 0.45 + rng() * 0.42,
      part: 0,
      param: t,
    });
  }
  // Secondary budding leaf + vein
  pushQuad(pts, -0.34, 0.54, -0.68, 0.48, -0.74, 0.16, 54, 0.014, rng, 0.68, 0);
  pushQuad(pts, -0.34, 0.54, -0.48, 0.24, -0.74, 0.16, 54, 0.014, rng, 0.64, 0);
  pushSegment(pts, -0.34, 0.54, -0.7, 0.2, 26, 0.01, rng, 0.75, 0);

  // part=1: Drifting botanical pollen / spore motes
  for (let i = 0; i < 42; i += 1) {
    pts.push({
      x: -0.6 + rng() * 1.3,
      y: -0.65 + rng() * 1.1,
      z: (rng() - 0.5) * 0.35,
      accent: 0.95,
      part: 1,
      param: rng(),
    });
  }
  return pts;
}

/* 14. SCALES OF JUSTICE (LAW) — Pedestal stays anchored while beam & hanging pans balance!
   part=0: Central pillar, pedestal base & top finial
   part=1: Balance beam (pivots gently around (0, -0.44))
   part=2: Left hanging chain & pan (follows left beam tip vertically!)
   part=3: Right hanging chain & pan (follows right beam tip vertically!)
*/
function sampleLaw(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  // Pedestal base & central pillar
  pushSegment(pts, -0.46, 0.72, 0.46, 0.72, 86, 0.016, rng, 0.78, 0);
  pushSegment(pts, -0.34, 0.62, 0.34, 0.62, 66, 0.015, rng, 0.65, 0);
  pushSegment(pts, -0.46, 0.72, -0.34, 0.62, 16, 0.012, rng, 0.6, 0);
  pushSegment(pts, 0.46, 0.72, 0.34, 0.62, 16, 0.012, rng, 0.6, 0);
  pushSegment(pts, 0, -0.58, 0, 0.62, 140, 0.018, rng, 0.85, 0);
  pushArc(pts, 0, -0.62, 0.06, 0.06, 0, Math.PI * 2, 36, 0.01, rng, 0.95, 0, 0);
  pushArc(pts, 0, -0.44, 0.065, 0.065, 0, Math.PI * 2, 38, 0.01, rng, 0.92, 0, 0);

  // part=1: Sculpted balance beam
  pushQuad(pts, -0.64, -0.44, -0.32, -0.54, 0, -0.44, 78, 0.014, rng, 0.88, 1);
  pushQuad(pts, 0, -0.44, 0.32, -0.54, 0.64, -0.44, 78, 0.014, rng, 0.88, 1);
  pushSegment(pts, -0.64, -0.44, 0.64, -0.44, 96, 0.014, rng, 0.72, 1);

  // part=2 (Left pan) & part=3 (Right pan)
  const pans: [number, number][] = [
    [-0.6, 2],
    [0.6, 3],
  ];
  for (const [px, pPart] of pans) {
    // 3 suspension chains
    pushSegment(pts, px, -0.44, px - 0.21, 0.14, 54, 0.011, rng, 0.65, pPart);
    pushSegment(pts, px, -0.44, px + 0.21, 0.14, 54, 0.011, rng, 0.65, pPart);
    pushSegment(pts, px, -0.44, px, 0.14, 48, 0.01, rng, 0.52, pPart);
    // Pan rim & curved bowl
    pushSegment(pts, px - 0.23, 0.14, px + 0.23, 0.14, 54, 0.013, rng, 0.9, pPart);
    pushArc(pts, px, 0.14, 0.23, 0.13, 0, Math.PI, 84, 0.014, rng, 0.84, 0, pPart);
  }
  return pts;
}

/* 15. ECONOMICS & FINANCE — 3D Global Trade Wireframe Globe with Orbital Capital Flow Arcs!
   part=0: Crisp 3D geodesic globe (5 latitude parallels + 6 rotating meridian great circles)
   part=1: Glowing arched capital/trade corridors looping around the globe!
   part=2: Major global financial exchange nodes pulsing on the surface
*/
function sampleEconomics(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  const R = 0.62;

  // part=0: 5 crisp 3D latitude circles (-56, -28, 0, +28, +56 deg)
  for (const latDeg of [-56, -28, 0, 28, 56]) {
    const lat = (latDeg * Math.PI) / 180;
    const y = Math.sin(lat) * R;
    const rRing = Math.cos(lat) * R;
    const count = Math.max(48, Math.round(rRing * 155));
    for (let i = 0; i < count; i += 1) {
      const lon = (i / count) * Math.PI * 2;
      pts.push({
        x: Math.cos(lon) * rRing + (rng() - 0.5) * 0.006,
        y: y + (rng() - 0.5) * 0.006,
        z: Math.sin(lon) * rRing,
        accent: latDeg === 0 ? 0.85 : 0.55,
        part: 0,
        param: lon,
      });
    }
  }

  // part=0: 6 crisp 3D meridian great circles (every 30 degrees)
  for (let m = 0; m < 6; m += 1) {
    const lon = (m * Math.PI) / 6;
    const cosL = Math.cos(lon);
    const sinL = Math.sin(lon);
    for (let i = 0; i < 96; i += 1) {
      const a = (i / 96) * Math.PI * 2;
      const rHoriz = Math.cos(a) * R;
      pts.push({
        x: rHoriz * cosL + (rng() - 0.5) * 0.006,
        y: Math.sin(a) * R + (rng() - 0.5) * 0.006,
        z: rHoriz * sinL,
        accent: 0.58,
        part: 0,
        param: a,
      });
    }
  }

  // part=1: Twin tilted orbital capital/trade flow rings circling the globe!
  const orbits: [number, number][] = [
    [0.42, 0.8],
    [-0.48, 0.76],
  ];
  for (const [tilt, rOrb] of orbits) {
    const cT = Math.cos(tilt);
    const sT = Math.sin(tilt);
    for (let i = 0; i < 120; i += 1) {
      const a = (i / 120) * Math.PI * 2;
      const ox = Math.cos(a) * rOrb;
      const oz = Math.sin(a) * rOrb;
      const oy = ox * sT;
      pts.push({
        x: ox * cT + (rng() - 0.5) * 0.006,
        y: oy + (rng() - 0.5) * 0.006,
        z: oz,
        accent: 0.96,
        part: 1,
        param: i / 120,
      });
    }
  }

  // part=2: 4 luminous financial hub nodes anchored on globe surface
  const hubs: [number, number][] = [
    [0.35, -0.35],
    [-0.42, -0.22],
    [0.48, 0.24],
    [-0.2, 0.42],
  ];
  for (const [hx, hy] of hubs) {
    const hz = Math.sqrt(Math.max(0.02, R * R - hx * hx - hy * hy));
    for (let k = 0; k < 22; k += 1) {
      const a = rng() * Math.PI * 2;
      const rad = Math.sqrt(rng()) * 0.048;
      pts.push({
        x: hx + Math.cos(a) * rad,
        y: hy + Math.sin(a) * rad,
        z: hz,
        accent: 1,
        part: 2,
        param: hx,
      });
    }
  }
  return pts;
}

/* 16. MUSIC & ARTS — Classical Violin with Moving Bow & Resonating Soundwaves!
   part=0: Sculpted violin hourglass body (upper/C/lower bouts, f-holes, bridge, neck, scroll, 4 strings)
   part=1: Violin bow smoothly drawing back & forth across the strings!
   part=2: Gentle harmonic soundwave arcs resonating from the violin body
*/
function sampleMusic(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  // Symmetrical violin hourglass outline (vertical before diagonal tilt)
  for (const dir of [-1, 1]) {
    // Upper bout curve (y: -0.26 -> 0.02)
    pushQuad(pts, dir * 0.06, -0.24, dir * 0.34, -0.22, dir * 0.29, 0.0, 74, 0.013, rng, 0.88, 0);
    // C-bout waist indentation (y: 0.0 -> 0.2)
    pushQuad(pts, dir * 0.29, 0.0, dir * 0.16, 0.1, dir * 0.36, 0.22, 66, 0.013, rng, 0.85, 0);
    // Lower bout wide resonance chamber (y: 0.22 -> 0.74)
    pushQuad(pts, dir * 0.36, 0.22, dir * 0.45, 0.68, 0, 0.74, 96, 0.014, rng, 0.88, 0);
    // Classic f-holes flanking the bridge
    pushQuad(pts, dir * 0.12, 0.12, dir * 0.19, 0.24, dir * 0.14, 0.36, 30, 0.01, rng, 0.95, 0);
    pushArc(pts, dir * 0.12, 0.12, 0.022, 0.022, 0, Math.PI * 2, 10, 0.006, rng, 0.95, 0, 0);
    pushArc(pts, dir * 0.14, 0.36, 0.024, 0.024, 0, Math.PI * 2, 10, 0.006, rng, 0.95, 0, 0);
  }
  // Fingerboard & neck extending upward to scroll
  pushSegment(pts, -0.045, -0.66, -0.055, 0.1, 74, 0.011, rng, 0.78, 0);
  pushSegment(pts, 0.045, -0.66, 0.055, 0.1, 74, 0.011, rng, 0.78, 0);
  // Pegbox, tuning pegs & iconic spiral scroll at top
  pushArc(pts, 0, -0.76, 0.068, 0.068, 0, Math.PI * 2, 42, 0.011, rng, 0.94, 0, 0);
  pushSegment(pts, -0.11, -0.69, 0.11, -0.69, 20, 0.009, rng, 0.82, 0);
  pushSegment(pts, -0.11, -0.62, 0.11, -0.62, 20, 0.009, rng, 0.82, 0);
  // Bridge, tailpiece & 4 crisp vertical strings
  pushSegment(pts, -0.1, 0.26, 0.1, 0.26, 22, 0.01, rng, 0.95, 0);
  pushSegment(pts, -0.045, 0.44, -0.025, 0.7, 26, 0.01, rng, 0.8, 0);
  pushSegment(pts, 0.045, 0.44, 0.025, 0.7, 26, 0.01, rng, 0.8, 0);
  pushSegment(pts, -0.045, 0.44, 0.045, 0.44, 14, 0.009, rng, 0.85, 0);
  for (const sx of [-0.03, -0.01, 0.01, 0.03]) {
    pushSegment(pts, sx, -0.64, sx, 0.44, 48, 0.006, rng, 0.72, 0);
  }
  // Chinrest curve on lower-left bout
  pushArc(pts, -0.18, 0.62, 0.13, 0.07, 0, Math.PI * 2, 34, 0.01, rng, 0.65, -0.3, 0);

  // part=1: Violin bow positioned across the strings (glides back & forth along bow axis!)
  pushSegment(pts, -0.68, 0.14, 0.68, 0.06, 130, 0.012, rng, 0.98, 1); // Bow stick
  pushSegment(pts, -0.64, 0.19, 0.66, 0.11, 108, 0.01, rng, 0.82, 1); // Horsehair ribbon
  pushSegment(pts, -0.68, 0.14, -0.64, 0.19, 12, 0.008, rng, 0.95, 1); // Frog
  pushSegment(pts, 0.68, 0.06, 0.66, 0.11, 12, 0.008, rng, 0.95, 1); // Tip

  // part=2: Resonating acoustic soundwaves radiating from both sides of the violin
  pushArc(pts, -0.34, 0.22, 0.22, 0.34, Math.PI * 0.7, Math.PI * 1.3, 44, 0.011, rng, 0.78, 0, 2);
  pushArc(pts, -0.44, 0.22, 0.32, 0.46, Math.PI * 0.72, Math.PI * 1.28, 44, 0.011, rng, 0.55, 0, 2);
  pushArc(pts, 0.34, 0.22, 0.22, 0.34, -Math.PI * 0.3, Math.PI * 0.3, 44, 0.011, rng, 0.78, 0, 2);
  pushArc(pts, 0.44, 0.22, 0.32, 0.46, -Math.PI * 0.28, Math.PI * 0.28, 44, 0.011, rng, 0.55, 0, 2);

  return rotatePoints(pts, 0.32);
}

/* 17. MILITARY SCIENCE — Operational Maneuver / Blitzkrieg Breakthrough Tactical Map!
   part=0: Tactical map coordinate frame, curved defensive front line, topography & staging lines
   part=1: Deep-penetration spearhead & double-envelopment pincer arrows surging forward!
   part=2: Strategic objective pocket ring & armored unit NATO markers pulsing on impact
*/
function sampleMilitary(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  // Tactical map coordinate border & light grid ticks
  pushSegment(pts, -0.82, -0.68, 0.82, -0.68, 72, 0.012, rng, 0.42, 0);
  pushSegment(pts, 0.82, -0.68, 0.82, 0.68, 62, 0.012, rng, 0.42, 0);
  pushSegment(pts, 0.82, 0.68, -0.82, 0.68, 72, 0.012, rng, 0.42, 0);
  pushSegment(pts, -0.82, 0.68, -0.82, -0.68, 62, 0.012, rng, 0.42, 0);
  // Subtle map grid lines
  for (const gx of [-0.28, 0.28]) {
    pushSegment(pts, gx, -0.64, gx, 0.64, 34, 0.01, rng, 0.22, 0);
  }
  for (const gy of [-0.22, 0.22]) {
    pushSegment(pts, -0.78, gy, 0.78, gy, 38, 0.01, rng, 0.22, 0);
  }
  // Curved defensive front line (FEBA) running vertically across center-left with hash ticks
  pushQuad(pts, -0.22, -0.64, -0.02, -0.04, -0.24, 0.64, 110, 0.015, rng, 0.65, 0);
  for (let i = 0; i < 8; i += 1) {
    const t = 0.1 + (i / 7) * 0.8;
    const u = 1 - t;
    const fx = u * u * -0.22 + 2 * u * t * -0.02 + t * t * -0.24;
    const fy = u * u * -0.64 + 2 * u * t * -0.04 + t * t * 0.64;
    pushSegment(pts, fx, fy, fx + 0.08, fy - 0.03, 8, 0.008, rng, 0.55, 0);
  }
  // Mini compass north indicator in top-left corner of map
  pushSegment(pts, -0.66, -0.4, -0.66, -0.58, 18, 0.009, rng, 0.75, 0);
  pushSegment(pts, -0.72, -0.49, -0.6, -0.49, 14, 0.009, rng, 0.6, 0);
  pushSegment(pts, -0.66, -0.58, -0.7, -0.52, 8, 0.008, rng, 0.85, 0);
  pushSegment(pts, -0.66, -0.58, -0.62, -0.52, 8, 0.008, rng, 0.85, 0);

  // part=1: Main Blitzkrieg central breakthrough spearhead (thick double-line thrust arrow!)
  // Pierces straight through the defensive front line into the operational depth!
  pushQuad(pts, -0.74, 0.04, -0.08, -0.04, 0.54, -0.02, 130, 0.016, rng, 0.96, 1);
  pushQuad(pts, -0.74, 0.12, -0.08, 0.04, 0.54, 0.04, 110, 0.015, rng, 0.84, 1);
  // Large bold main spearhead chevron
  pushSegment(pts, 0.58, 0.01, 0.36, -0.15, 42, 0.014, rng, 1, 1);
  pushSegment(pts, 0.58, 0.01, 0.36, 0.17, 42, 0.014, rng, 1, 1);
  pushSegment(pts, 0.42, -0.1, 0.42, 0.12, 24, 0.012, rng, 0.9, 1);

  // Upper flanking pincer arrow (northern envelopment curving around the target!)
  pushQuad(pts, -0.64, -0.24, 0.04, -0.62, 0.58, -0.26, 120, 0.015, rng, 0.92, 1);
  pushSegment(pts, 0.6, -0.24, 0.43, -0.36, 30, 0.013, rng, 0.98, 1);
  pushSegment(pts, 0.6, -0.24, 0.46, -0.14, 30, 0.013, rng, 0.98, 1);

  // Lower flanking pincer arrow (southern envelopment closing the cauldron!)
  pushQuad(pts, -0.64, 0.36, 0.06, 0.64, 0.58, 0.28, 120, 0.015, rng, 0.92, 1);
  pushSegment(pts, 0.6, 0.26, 0.43, 0.38, 30, 0.013, rng, 0.98, 1);
  pushSegment(pts, 0.6, 0.26, 0.46, 0.16, 30, 0.013, rng, 0.98, 1);

  // part=2: Encirclement cauldron target ring + NATO armored unit box markers
  pushArc(pts, 0.58, 0.01, 0.19, 0.24, 0, Math.PI * 2, 92, 0.013, rng, 0.9, 0, 2);
  pushArc(pts, 0.58, 0.01, 0.07, 0.07, 0, Math.PI * 2, 34, 0.01, rng, 1, 0, 2);
  // NATO armored unit symbol on left staging area (rectangle + oval track inside)
  pushSegment(pts, -0.74, -0.12, -0.52, -0.12, 22, 0.01, rng, 0.85, 2);
  pushSegment(pts, -0.52, -0.12, -0.52, 0.0, 14, 0.01, rng, 0.85, 2);
  pushSegment(pts, -0.52, 0.0, -0.74, 0.0, 22, 0.01, rng, 0.85, 2);
  pushSegment(pts, -0.74, 0.0, -0.74, -0.12, 14, 0.01, rng, 0.85, 2);
  pushArc(pts, -0.63, -0.06, 0.075, 0.032, 0, Math.PI * 2, 28, 0.008, rng, 0.95, 0, 2);
  return pts;
}

/* 18. CRIMINOLOGY & FORENSICS — Authentic Ulnar-Loop Biometric Fingerprint with Minutiae Breaks!
   Matches the classic swept thumbprint silhouette: rounded dome ridges, diagonal lower-left flow,
   crisp thumb-oval clipping, and authentic biometric ridge gaps illuminated by a live scan wave.
*/
function sampleCriminology(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  const coreX = 0.02;
  const coreY = -0.04;
  const ovalRx = 0.57;
  const ovalRy = 0.78;

  const insideThumbOval = (x: number, y: number): boolean =>
    (x / ovalRx) ** 2 + (y / ovalRy) ** 2 <= 1.0;

  // Deterministic minutiae gap helper (creates authentic short breaks along each ridge)
  const inGap = (ringIdx: number, u: number): boolean => {
    const g1 = 0.22 + ((ringIdx * 37) % 100) / 180;
    const g2 = 0.62 + ((ringIdx * 53) % 100) / 260;
    return Math.abs(u - g1) < 0.032 || (ringIdx >= 2 && Math.abs(u - g2) < 0.028);
  };

  // Sample a single sweeping ridge point inside the thumbprint oval
  const pushRidgePoint = (x: number, y: number, ringIdx: number, u: number) => {
    if (!insideThumbOval(x, y) || inGap(ringIdx, u)) return;
    pts.push({
      x: x + (rng() - 0.5) * 0.005,
      y: y + (rng() - 0.5) * 0.005,
      z: (1 - ((x / ovalRx) ** 2 + (y / ovalRy) ** 2)) * 0.16,
      accent: 0.72 + (ringIdx % 2) * 0.18,
      part: 0,
      param: y,
    });
  };

  // Central inner hook / core spine curving down-left
  for (let i = 0; i < 60; i += 1) {
    const t = i / 59;
    const y = coreY + t * 0.66;
    const x = coreX - Math.pow(t, 1.35) * 0.28;
    pushRidgePoint(x, y, 0, t);
  }

  // 10 concentric Ulnar-Loop ridges arching over core and sweeping gracefully down-left
  const spacing = 0.068;
  for (let ring = 1; ring <= 10; ring += 1) {
    const r = ring * spacing;
    const totalSteps = 135 + ring * 26;
    for (let i = 0; i <= totalSteps; i += 1) {
      const u = i / totalSteps;
      let x = 0;
      let y = 0;

      if (u < 0.34) {
        // Left descending leg sweeping smoothly down-left from (coreX - r, coreY)
        const s = 1 - u / 0.34; // 0 at dome start -> 1 at bottom-left exit
        const dy = s * 0.92;
        y = coreY + dy;
        x = coreX - r - Math.pow(dy, 1.32) * (0.34 + ring * 0.022);
      } else if (u <= 0.66) {
        // Smooth rounded upper dome arching from left (pi) over top (pi/2) to right (0)
        const domeT = (u - 0.34) / 0.32;
        const ang = Math.PI - domeT * Math.PI;
        x = coreX + Math.cos(ang) * r;
        y = coreY - Math.sin(ang) * (r * 1.12);
      } else {
        // Right descending leg curving gracefully downward and sweeping inward toward bottom-left!
        const s = (u - 0.66) / 0.34; // 0 at dome right -> 1 at bottom-left sweep
        const dy = s * 1.02;
        y = coreY + dy;
        const sweepIn = Math.pow(dy, 1.48) * (0.48 + ring * 0.015);
        x = coreX + r - sweepIn;
      }

      pushRidgePoint(x, y, ring, u);
    }
  }

  // Lower-right diagonal flow ridges filling the bottom-right curve seamlessly (just like the reference!)
  for (let k = 1; k <= 4; k += 1) {
    const offset = k * 0.088;
    for (let i = 0; i <= 75; i += 1) {
      const u = i / 75;
      const y = 0.18 + offset + u * 0.56;
      const x = 0.52 + offset * 0.35 - Math.pow(u, 1.15) * 0.68;
      pushRidgePoint(x, y, 10 + k, u);
    }
  }

  // Shift fingerprint slightly left so the forensic magnifying glass pairs cleanly on the right-foreground
  for (const pt of pts) {
    pt.x -= 0.14;
  }

  // part=1: Bold double-beveled forensic magnifying glass gliding over the Ulnar-Loop fingerprint!
  const lcx = 0.16;
  const lcy = 0.04;
  const rOut = 0.31;
  const rIn = 0.258;
  pushArc(pts, lcx, lcy, rOut, rOut, 0, Math.PI * 2, 145, 0.005, rng, 0.98, 0, 1);
  pushArc(pts, lcx, lcy, rIn, rIn, 0, Math.PI * 2, 115, 0.005, rng, 0.86, 0, 1);
  // Crisp glass highlight sheen inside upper-left of lens
  pushArc(pts, lcx, lcy, 0.19, 0.19, -Math.PI * 0.86, -Math.PI * 0.52, 28, 0.004, rng, 1, 0, 1);
  // Parallel beveled handle extending down-right at 45 degrees
  const hDir = Math.SQRT1_2;
  const pX = -hDir;
  const pY = hDir;
  const hx0 = lcx + rOut * hDir;
  const hy0 = lcy + rOut * hDir;
  const hx1 = hx0 + 0.42 * hDir;
  const hy1 = hy0 + 0.42 * hDir;
  const hw = 0.042;
  pushSegment(pts, hx0 + pX * hw, hy0 + pY * hw, hx1 + pX * hw, hy1 + pY * hw, 58, 0.005, rng, 0.96, 1);
  pushSegment(pts, hx0 - pX * hw, hy0 - pY * hw, hx1 - pX * hw, hy1 - pY * hw, 58, 0.005, rng, 0.96, 1);
  pushSegment(pts, hx0 + pX * hw, hy0 + pY * hw, hx0 - pX * hw, hy0 - pY * hw, 14, 0.004, rng, 0.92, 1);
  pushArc(pts, hx1, hy1, hw, hw, -Math.PI * 0.25, Math.PI * 0.75, 22, 0.004, rng, 0.96, 0, 1);
  for (const frac of [0.16, 0.82]) {
    const gx = hx0 + (hx1 - hx0) * frac;
    const gy = hy0 + (hy1 - hy0) * frac;
    pushSegment(pts, gx + pX * hw, gy + pY * hw, gx - pX * hw, gy - pY * hw, 12, 0.004, rng, 0.85, 1);
  }

  return pts;
}

/* 19. PSYCHOLOGY — Sculpted cerebral brain hemispheres + firing synaptic thought pulses!
   part=0: Twin cerebral cortex silhouettes, folds & brainstem
   part=1: Synaptic neural network nodes & pathways firing with glowing thought pulses!
*/
function samplePsychology(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  // Left & Right brain hemisphere outer contours + cortical sulci folds
  for (const dir of [-1, 1]) {
    // Upper frontal-parietal lobe arch
    pushQuad(pts, dir * 0.04, -0.58, dir * 0.58, -0.66, dir * 0.68, -0.14, 110, 0.018, rng, 0.82, 0);
    // Lateral temporal-occipital bulge
    pushQuad(pts, dir * 0.68, -0.14, dir * 0.76, 0.36, dir * 0.28, 0.5, 110, 0.018, rng, 0.78, 0);
    // Lower base connecting to medial fissure
    pushQuad(pts, dir * 0.28, 0.5, dir * 0.12, 0.52, dir * 0.04, 0.36, 48, 0.015, rng, 0.68, 0);
    // Longitudinal fissure wall
    pushSegment(pts, dir * 0.04, -0.58, dir * 0.04, 0.36, 72, 0.014, rng, 0.62, 0);
    // Cortical folds (gyri/sulci) inside each hemisphere
    pushQuad(pts, dir * 0.14, -0.38, dir * 0.44, -0.36, dir * 0.48, -0.12, 46, 0.014, rng, 0.7, 0);
    pushQuad(pts, dir * 0.16, -0.06, dir * 0.48, -0.02, dir * 0.54, 0.22, 48, 0.014, rng, 0.68, 0);
    pushQuad(pts, dir * 0.14, 0.2, dir * 0.34, 0.26, dir * 0.38, 0.4, 34, 0.013, rng, 0.62, 0);
  }
  // Brainstem at base
  pushSegment(pts, -0.09, 0.42, -0.06, 0.72, 34, 0.014, rng, 0.68, 0);
  pushSegment(pts, 0.09, 0.42, 0.06, 0.72, 34, 0.014, rng, 0.68, 0);
  pushSegment(pts, -0.06, 0.72, 0.06, 0.72, 16, 0.012, rng, 0.7, 0);

  // part=1: Glowing neural synaptic nodes & cross-hemisphere connections
  const nodes: [number, number][] = [
    [-0.36, -0.34],
    [-0.46, 0.04],
    [-0.24, 0.26],
    [0.36, -0.34],
    [0.46, 0.04],
    [0.24, 0.26],
    [0, -0.14],
  ];
  for (const [nx, ny] of nodes) {
    pushArc(pts, nx, ny, 0.05, 0.05, 0, Math.PI * 2, 26, 0.01, rng, 1, 0, 1);
  }
  const links: [number, number][] = [
    [0, 1],
    [1, 2],
    [0, 6],
    [6, 3],
    [3, 4],
    [4, 5],
    [2, 6],
    [6, 5],
  ];
  for (const [a, b] of links) {
    pushSegment(pts, nodes[a][0], nodes[a][1], nodes[b][0], nodes[b][1], 24, 0.012, rng, 0.9, 1);
  }
  return pts;
}

/* 20. JOURNALISM & MEDIA — Razor-Sharp Lattice Broadcast Tower & Symmetrical Radio Waves!
   part=0: Architectural tapered lattice broadcast tower with X-bracing, spire & studio base
   part=1: Glowing transmitter beacon tip at top of spire
   part=2: 4 pairs of crisp symmetrical radio broadcast arcs radiating left & right!
*/
function sampleJournalism(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];
  const apexY = -0.58;
  const baseY = 0.74;

  // part=0: Tapered twin lattice tower legs & horizontal studio ground line
  pushSegment(pts, 0, apexY, -0.36, baseY, 130, 0.007, rng, 0.92, 0);
  pushSegment(pts, 0, apexY, 0.36, baseY, 130, 0.007, rng, 0.92, 0);
  pushSegment(pts, 0, apexY - 0.16, 0, apexY, 26, 0.006, rng, 0.98, 0); // Spire needle
  pushSegment(pts, -0.56, baseY, 0.56, baseY, 92, 0.007, rng, 0.7, 0); // Ground baseline

  // 5 horizontal truss tiers + crisp X-bracing diagonals inside the tower!
  const tiers = [0.22, 0.42, 0.62, 0.82, 1.0];
  for (let i = 0; i < tiers.length; i += 1) {
    const t = tiers[i];
    const y = apexY + (baseY - apexY) * t;
    const halfW = 0.36 * t;
    if (i < tiers.length - 1) {
      pushSegment(pts, -halfW, y, halfW, y, Math.max(18, Math.round(halfW * 120)), 0.006, rng, 0.78, 0);
    }
    if (i > 0) {
      const prevT = tiers[i - 1];
      const prevY = apexY + (baseY - apexY) * prevT;
      const prevW = 0.36 * prevT;
      const diagDots = Math.max(20, Math.round((halfW + prevW) * 65));
      pushSegment(pts, -prevW, prevY, halfW, y, diagDots, 0.006, rng, 0.65, 0);
      pushSegment(pts, prevW, prevY, -halfW, y, diagDots, 0.006, rng, 0.65, 0);
    }
  }

  // part=1: Glowing broadcast transmitter beacon sphere at apex
  pushArc(pts, 0, apexY, 0.068, 0.068, 0, Math.PI * 2, 46, 0.006, rng, 1, 0, 1);
  pushArc(pts, 0, apexY, 0.032, 0.032, 0, Math.PI * 2, 22, 0.005, rng, 1, 0, 1);

  // part=2: 4 symmetrical pairs of crisp concentric broadcast radio waves left & right!
  const waveRadii = [0.2, 0.36, 0.52, 0.68];
  waveRadii.forEach((rad, idx) => {
    const count = 42 + idx * 14;
    const acc = 0.96 - idx * 0.14;
    // Right-propagating radio wave arc
    pushArc(pts, 0, apexY, rad, rad, -Math.PI * 0.24, Math.PI * 0.24, count, 0.007, rng, acc, 0, 2);
    // Left-propagating radio wave arc
    pushArc(pts, 0, apexY, rad, rad, Math.PI * 0.76, Math.PI * 1.24, count, 0.007, rng, acc, 0, 2);
  });

  return pts;
}

/* 21. MATHEMATICS — Crisp Cartesian Axes + Bold Integral (∫) & Pi (π) + Live Harmonic Wave!
   part=0: Cartesian coordinate axes, tick marks, crisp Sigma/Pi crest & geometric frame
   part=1: Bold central Integral symbol (∫) & Pi (π) mathematical typography
   part=2: Live oscillating harmonic sine wave f(x)=sin(x) & Riemann vertical area slices!
*/
function sampleMath(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];

  // part=0: Crisp Cartesian axes with arrowheads & graduation ticks
  pushSegment(pts, -0.84, 0.12, 0.84, 0.12, 130, 0.006, rng, 0.62, 0); // X-axis
  pushSegment(pts, 0.84, 0.12, 0.76, 0.07, 14, 0.005, rng, 0.75, 0);
  pushSegment(pts, 0.84, 0.12, 0.76, 0.17, 14, 0.005, rng, 0.75, 0);
  pushSegment(pts, -0.32, -0.74, -0.32, 0.76, 120, 0.006, rng, 0.62, 0); // Y-axis
  pushSegment(pts, -0.32, -0.74, -0.37, -0.66, 14, 0.005, rng, 0.75, 0);
  pushSegment(pts, -0.32, -0.74, -0.27, -0.66, 14, 0.005, rng, 0.75, 0);

  // part=1: Iconic bold Pi (π) on upper-left quadrant + tall graceful Integral (∫) on right!
  // Crisp Pi (π) around (-0.58, -0.36)
  pushQuad(pts, -0.78, -0.56, -0.58, -0.62, -0.38, -0.56, 52, 0.007, rng, 0.96, 1); // Top bar
  pushSegment(pts, -0.67, -0.56, -0.7, -0.18, 48, 0.007, rng, 0.94, 1); // Left leg
  pushQuad(pts, -0.5, -0.56, -0.5, -0.24, -0.42, -0.18, 50, 0.007, rng, 0.94, 1); // Right curved leg

  // Graceful tall Integral (∫) centered around (0.62, -0.34)
  pushQuad(pts, 0.74, -0.68, 0.63, -0.74, 0.61, -0.5, 44, 0.006, rng, 0.98, 1); // Upper hook
  pushSegment(pts, 0.61, -0.5, 0.57, -0.14, 52, 0.007, rng, 0.98, 1); // Spine
  pushQuad(pts, 0.57, -0.14, 0.55, 0.06, 0.44, 0.0, 44, 0.006, rng, 0.98, 1); // Lower hook

  // part=2: Live harmonic sine curve f(x) = A*sin(kx) + Riemann integration vertical bars!
  for (let i = 0; i < 260; i += 1) {
    const t = i / 259;
    const x = -0.8 + t * 1.6;
    const y = 0.12 - Math.sin((x + 0.32) * 3.4) * 0.42;
    pts.push({
      x,
      y,
      z: Math.cos((x + 0.32) * 3.4) * 0.18,
      accent: 0.95,
      part: 2,
      param: x,
    });
  }
  // Vertical Riemann sum bars under the wave
  for (let b = 0; b < 9; b += 1) {
    const bx = -0.68 + b * 0.17;
    const by = 0.12 - Math.sin((bx + 0.32) * 3.4) * 0.42;
    pushSegment(pts, bx, 0.12, bx, by, 18, 0.005, rng, 0.58, 2);
  }
  return pts;
}

/* 22. HISTORY & ARCHAEOLOGY — Razor-Sharp Classical Hourglass with Flowing Sand Grains!
   part=0: Ornate top & bottom wooden frames, twin side pillars & sculpted double glass bulbs
   part=1: Upper sand cone & lower accumulating sand mound
   part=2: Continuous falling stream of glowing ink sand grains pouring through the waist!
*/
function sampleHistory(rng: () => number): CloudPoint[] {
  const pts: CloudPoint[] = [];

  // part=0: Top & bottom ornate pedestal caps + 2 thin vertical side columns
  for (const sy of [-0.74, 0.74]) {
    const inner = sy < 0 ? sy + 0.08 : sy - 0.08;
    pushSegment(pts, -0.5, sy, 0.5, sy, 86, 0.006, rng, 0.95, 0);
    pushSegment(pts, -0.46, inner, 0.46, inner, 76, 0.006, rng, 0.85, 0);
    pushSegment(pts, -0.5, sy, -0.46, inner, 12, 0.005, rng, 0.85, 0);
    pushSegment(pts, 0.5, sy, 0.46, inner, 12, 0.005, rng, 0.85, 0);
  }
  // Vertical structural frame rods flanking the glass bulbs
  pushSegment(pts, -0.42, -0.66, -0.42, 0.66, 94, 0.006, rng, 0.65, 0);
  pushSegment(pts, 0.42, -0.66, 0.42, 0.66, 94, 0.006, rng, 0.65, 0);

  // Sculpted hourglass glass bulbs converging gracefully to narrow waist at (0, 0)
  for (const dir of [-1, 1]) {
    // Upper bulb curve (-0.66 -> 0)
    pushQuad(pts, dir * 0.34, -0.66, dir * 0.34, -0.22, dir * 0.045, 0, 96, 0.006, rng, 0.92, 0);
    // Lower bulb curve (0 -> 0.66)
    pushQuad(pts, dir * 0.045, 0, dir * 0.34, 0.22, dir * 0.34, 0.66, 96, 0.006, rng, 0.92, 0);
  }

  // part=1: Upper remaining sand inverted cone & lower growing sand pyramid
  pushSegment(pts, -0.24, -0.36, 0.24, -0.36, 42, 0.006, rng, 0.9, 1);
  for (let i = 0; i < 120; i += 1) {
    const f = rng();
    const y = -0.35 + f * 0.32;
    const halfW = (1 - f) * 0.23;
    pts.push({
      x: (rng() - 0.5) * halfW * 2,
      y,
      z: (rng() - 0.5) * 0.12,
      accent: 0.78,
      part: 1,
      param: f,
    });
  }
  // Lower mound cone
  pushQuad(pts, -0.3, 0.65, 0, 0.28, 0.3, 0.65, 58, 0.006, rng, 0.94, 1);
  for (let i = 0; i < 150; i += 1) {
    const f = rng();
    const y = 0.36 + f * 0.28;
    const halfW = f * 0.29;
    pts.push({
      x: (rng() - 0.5) * halfW * 2,
      y,
      z: (rng() - 0.5) * 0.12,
      accent: 0.85,
      part: 1,
      param: f,
    });
  }

  // part=2: Continuous falling stream of luminous sand grains from waist (0, 0) to mound (0, 0.44)
  for (let i = 0; i < 64; i += 1) {
    const t = i / 63;
    pts.push({
      x: (rng() - 0.5) * 0.028,
      y: t * 0.44,
      z: (rng() - 0.5) * 0.06,
      accent: 1,
      part: 2,
      param: t,
    });
  }
  return pts;
}

const SAMPLERS: Record<string, (rng: () => number) => CloudPoint[]> = {
  dna: sampleDna,
  binary: sampleBinary,
  gear: sampleGear,
  book: sampleBook,
  telescope: sampleTelescope,
  microscope: sampleMicroscope,
  microchip: sampleMicrochip,
  architecture: sampleArchitecture,
  automotive: sampleAutomotive,
  atom: sampleAtom,
  chemistry: sampleChemistry,
  spacecraft: sampleSpacecraft,
  botany: sampleBotany,
  law: sampleLaw,
  economics: sampleEconomics,
  music: sampleMusic,
  military: sampleMilitary,
  criminology: sampleCriminology,
  psychology: samplePsychology,
  journalism: sampleJournalism,
  math: sampleMath,
  history: sampleHistory,
};

export function buildAllScienceClouds(particleCount: number): Record<string, CloudPoint[]> {
  const clouds: Record<string, CloudPoint[]> = {};
  SCIENCE_FORMS.forEach((form, idx) => {
    const rng = createRng(20261219 + idx * 7919);
    const raw = SAMPLERS[form.id](rng);
    clouds[form.id] = normalizeToCount(raw, particleCount, rng);
  });
  return clouds;
}
