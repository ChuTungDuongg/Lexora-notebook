"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { useLocale } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import {
  buildAllScienceClouds,
  SCIENCE_FORMS,
  type CloudPoint,
} from "@/components/landing/sciencePointClouds";

interface MorphParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  size: number;
  baseAlpha: number;
  accent: number;
  shade: number;
  phase: number;
  speed: number;
  stagger: number;
}

interface RippleWave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
}

const PARTICLE_COUNT = 1550;
const CYCLE_INTERVAL_MS = 5800;

const FORM_EN_COPY: Record<
  string,
  { shortLabel: string; label: string; field: string; samplePair: string }
> = {
  dna: {
    shortLabel: "Biology",
    label: "DNA Double Helix",
    field: "Molecular Biology",
    samplePair: "Base pair ↔ Cặp bazơ nitơ",
  },
  binary: {
    shortLabel: "Comp Sci",
    label: "Multi-Layer Neural Network",
    field: "Computer Science & AI",
    samplePair: "Attention weight ↔ Trọng số chú ý",
  },
  gear: {
    shortLabel: "Mechanical",
    label: "Meshing Mechanical Gears",
    field: "Mechanical Engineering",
    samplePair: "Torque load ↔ Tải mô-men xoắn",
  },
  book: {
    shortLabel: "Humanities",
    label: "Open Book & Quill Pen",
    field: "Humanities & Social Sciences",
    samplePair: "Primary source ↔ Tư liệu gốc",
  },
  telescope: {
    shortLabel: "Astronomy",
    label: "Scanning Optical Telescope",
    field: "Astronomy & Astrophysics",
    samplePair: "Redshift ↔ Dịch chuyển đỏ",
  },
  microscope: {
    shortLabel: "Biomedicine",
    label: "Focusing Lab Microscope",
    field: "Biomedicine & Microbiology",
    samplePair: "Biopsy margin ↔ Bờ diện sinh thiết",
  },
  microchip: {
    shortLabel: "Electronics",
    label: "Integrated Microchip",
    field: "Electronics & Semiconductors",
    samplePair: "Gate leakage ↔ Dòng rò cổng",
  },
  architecture: {
    shortLabel: "Civil Eng",
    label: "Cable-Stayed Bridge",
    field: "Civil Engineering & Architecture",
    samplePair: "Tensile truss ↔ Giàn chịu kéo",
  },
  automotive: {
    shortLabel: "Automotive",
    label: "Aerodynamic Vehicle",
    field: "Automotive Engineering",
    samplePair: "Drag coefficient ↔ Hệ số cản khí động",
  },
  atom: {
    shortLabel: "Physics",
    label: "Quantum Orbital Atom",
    field: "Quantum Physics",
    samplePair: "Wavelength ↔ Bước sóng (nm)",
  },
  chemistry: {
    shortLabel: "Chemistry",
    label: "3D Benzene Molecular Lattice",
    field: "Organic Chemistry",
    samplePair: "Aromatic ring ↔ Vòng thơm cộng hưởng",
  },
  spacecraft: {
    shortLabel: "Aerospace",
    label: "Orbital Solar Satellite",
    field: "Aerospace Engineering",
    samplePair: "Orbital apogee ↔ Điểm viễn địa quỹ đạo",
  },
  botany: {
    shortLabel: "Botany",
    label: "Botanical Leaf Structure",
    field: "Botany & Ecology",
    samplePair: "Chlorophyll ↔ Diệp lục tố",
  },
  law: {
    shortLabel: "Law",
    label: "Scales of Justice",
    field: "Law & Jurisprudence",
    samplePair: "Due process ↔ Thủ tục tố tụng hợp pháp",
  },
  economics: {
    shortLabel: "Economics",
    label: "Global Trade & Capital Globe",
    field: "Economics & Finance",
    samplePair: "Capital flow ↔ Dòng luân chuyển vốn",
  },
  music: {
    shortLabel: "Arts",
    label: "Classical Violin & Bow",
    field: "Music & Performing Arts",
    samplePair: "Harmonic overtone ↔ Bội âm hài",
  },
  military: {
    shortLabel: "Military",
    label: "Tactical Breakthrough Map",
    field: "Military Science",
    samplePair: "Deep envelopment ↔ Đột phá vu hồi chiến dịch",
  },
  criminology: {
    shortLabel: "Criminology",
    label: "Fingerprint & Forensic Lens",
    field: "Criminology & Forensics",
    samplePair: "Forensic trace ↔ Dấu vết pháp y",
  },
  psychology: {
    shortLabel: "Psychology",
    label: "Neural Cortex & Cognition",
    field: "Cognitive Psychology",
    samplePair: "Cognitive bias ↔ Thiên kiến nhận thức",
  },
  journalism: {
    shortLabel: "Journalism",
    label: "Broadcast Tower & Press Waves",
    field: "Journalism & Media",
    samplePair: "Fact-check ↔ Kiểm chứng sự kiện",
  },
  math: {
    shortLabel: "Math",
    label: "Calculus & Harmonic Wave",
    field: "Mathematics & Analysis",
    samplePair: "Eigenvalue ↔ Giá trị riêng",
  },
  history: {
    shortLabel: "History",
    label: "Hourglass & Timeline",
    field: "History & Archaeology",
    samplePair: "Chronicle ↔ Biên niên sử",
  },
};

function inkColorFor(
  shade: number,
  accent: number,
  highlight: number,
  isDark: boolean,
): string {
  if (isDark) {
    if (highlight > 0.34 || accent > 0.9) {
      return highlight > 0.5 ? "#93C5FD" : "#818CF8";
    }
    if (shade < 0.28) return "#3B5BDB";
    if (shade < 0.62) return "#4F6EF7";
    if (shade < 0.85) return "#6384FF";
    return "#8DA2FB";
  }
  if (highlight > 0.34 || accent > 0.9) {
    return highlight > 0.5 ? "#38BDF8" : "#4F46E5";
  }
  if (shade < 0.28) return "#1E3A8A";
  if (shade < 0.62) return "#1D4ED8";
  if (shade < 0.85) return "#2563EB";
  return "#4338CA";
}

function rotateAround(
  x: number,
  y: number,
  cx: number,
  cy: number,
  angle: number,
): [number, number] {
  const dx = x - cx;
  const dy = y - cy;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}

export function HeroInkCanvas({ hideControls = false }: { hideControls?: boolean } = {}) {
  const { locale } = useLocale();
  const { theme } = useTheme();
  const isDarkRef = useRef(theme === "dark");
  useEffect(() => {
    isDarkRef.current = theme === "dark";
  }, [theme]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  const activeIndexRef = useRef(0);
  const pausedRef = useRef(false);
  const morphSwirlRef = useRef(0);
  const pointerRef = useRef<{ x: number; y: number; active: boolean }>({
    x: -999,
    y: -999,
    active: false,
  });
  const ripplesRef = useRef<RippleWave[]>([]);

  const clouds = useMemo(() => buildAllScienceClouds(PARTICLE_COUNT), []);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  const selectForm = useCallback((index: number, withRipple = false) => {
    const wrapped = (index + SCIENCE_FORMS.length) % SCIENCE_FORMS.length;
    if (wrapped !== activeIndexRef.current) {
      activeIndexRef.current = wrapped;
      setActiveIndex(wrapped);
      morphSwirlRef.current = 1;
    }
    if (withRipple && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      ripplesRef.current.push({
        x: rect.width * 0.5,
        y: rect.height * 0.44,
        radius: 14,
        maxRadius: Math.min(rect.width, rect.height) * 0.46,
        alpha: 0.48,
      });
    }
  }, []);

  useEffect(() => {
    if (paused || reducedMotion) return;
    const timer = window.setInterval(() => {
      if (pausedRef.current) return;
      selectForm(activeIndexRef.current + 1, false);
    }, CYCLE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [paused, reducedMotion, selectForm]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let width = container.clientWidth || 560;
    let height = container.clientHeight || 540;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = container.clientWidth || 560;
      height = container.clientHeight || 540;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const firstCloud: CloudPoint[] = clouds[SCIENCE_FORMS[0].id];
    const scaleFor = () =>
      hideControls ? Math.min(width, height) * 0.43 : Math.min(width * 0.4, height * 0.34);
    const centerFor = () => ({ cx: width * 0.5, cy: hideControls ? height * 0.5 : height * 0.37 });

    const { cx: initCx, cy: initCy } = centerFor();
    const initScale = scaleFor();
    const particles: MorphParticle[] = firstCloud.map((pt, i) => ({
      x: initCx + pt.x * initScale,
      y: initCy + pt.y * initScale,
      z: pt.z,
      vx: 0,
      vy: 0,
      size: 0.92 + ((i * 37) % 100) / 72,
      baseAlpha: 0.46 + ((i * 53) % 100) / 195,
      accent: pt.accent,
      shade: ((i * 29) % 100) / 100,
      phase: (i * 0.41) % (Math.PI * 2),
      speed: 0.55 + ((i * 17) % 100) / 140,
      stagger: 0.068 + ((i * 19) % 100) / 2000,
    }));

    let inViewport = true;
    const observer = new IntersectionObserver(
      (entries) => {
        inViewport = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 },
    );
    observer.observe(container);

    const handlePointerMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointerRef.current = {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
        active: true,
      };
    };

    const handlePointerLeave = () => {
      pointerRef.current.active = false;
    };

    const handleClick = (event: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      ripplesRef.current.push({
        x,
        y,
        radius: 12,
        maxRadius: Math.min(width, height) * 0.45,
        alpha: 0.52,
      });
      selectForm(activeIndexRef.current + 1, false);
    };

    canvas.addEventListener("pointermove", handlePointerMove);
    canvas.addEventListener("pointerleave", handlePointerLeave);
    canvas.addEventListener("click", handleClick);
    window.addEventListener("resize", resize);

    let rafId = 0;
    let frameTime = 0;

    const drawFrame = () => {
      ctx.clearRect(0, 0, width, height);
      const { cx, cy } = centerFor();
      const radiusScale = scaleFor();
      const activeForm = SCIENCE_FORMS[activeIndexRef.current];
      const targetCloud = clouds[activeForm.id];
      const formId = activeForm.id;

      // Subtle atmospheric ink-in-water watercolor halo behind the stippled sculpture.
      const isDark = isDarkRef.current;
      const halo = ctx.createRadialGradient(
        cx,
        cy,
        radiusScale * 0.06,
        cx,
        cy,
        radiusScale * 1.18,
      );
      if (isDark) {
        halo.addColorStop(0, "rgba(99, 132, 255, 0.16)");
        halo.addColorStop(0.45, "rgba(79, 70, 229, 0.08)");
        halo.addColorStop(0.8, "rgba(147, 197, 253, 0.03)");
        halo.addColorStop(1, "rgba(15, 23, 42, 0)");
      } else {
        halo.addColorStop(0, "rgba(37, 99, 235, 0.12)");
        halo.addColorStop(0.45, "rgba(79, 70, 229, 0.06)");
        halo.addColorStop(0.8, "rgba(56, 189, 248, 0.03)");
        halo.addColorStop(1, "rgba(248, 250, 252, 0)");
      }
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, width, height);

      const pointer = pointerRef.current;
      if (pointer.active && !reducedMotion) {
        const pGlow = ctx.createRadialGradient(
          pointer.x,
          pointer.y,
          4,
          pointer.x,
          pointer.y,
          105,
        );
        pGlow.addColorStop(0, "rgba(56, 189, 248, 0.15)");
        pGlow.addColorStop(0.5, "rgba(79, 70, 229, 0.08)");
        pGlow.addColorStop(1, "rgba(37, 99, 235, 0)");
        ctx.fillStyle = pGlow;
        ctx.beginPath();
        ctx.arc(pointer.x, pointer.y, 105, 0, Math.PI * 2);
        ctx.fill();
      }

      for (let i = ripplesRef.current.length - 1; i >= 0; i -= 1) {
        const wave = ripplesRef.current[i];
        wave.radius += 5.2;
        wave.alpha *= 0.94;
        if (wave.alpha < 0.015 || wave.radius > wave.maxRadius) {
          ripplesRef.current.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.strokeStyle = isDark
          ? `rgba(129, 140, 248, ${wave.alpha.toFixed(3)})`
          : `rgba(37, 99, 235, ${wave.alpha.toFixed(3)})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(wave.x, wave.y, wave.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      const breath = reducedMotion ? 0 : Math.sin(frameTime * 1.05) * 4.5;
      const swirl = morphSwirlRef.current;
      morphSwirlRef.current *= 0.92;

      // Global gentle 3D turntable camera rotation (shapes with strong articulated mechanics
      // gently sway so their internal mechanism is super crisp; sculptures spin smoothly in 3D!).
      const articulatedSet = new Set([
        "gear",
        "book",
        "telescope",
        "microscope",
        "automotive",
        "law",
        "binary",
        "military",
        "criminology",
        "psychology",
        "journalism",
        "music",
        "spacecraft",
        "math",
        "history",
      ]);
      const yaw = articulatedSet.has(formId)
        ? Math.sin(frameTime * 0.58) * 0.36
        : formId === "dna"
          ? 0
          : frameTime * 0.68;
      const pitch =
        formId === "atom"
          ? Math.sin(frameTime * 0.85) * 0.42
          : Math.sin(frameTime * 0.55) * 0.16;

      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const cosP = Math.cos(pitch);
      const sinP = Math.sin(pitch);

      // Precompute shared articulated cycle values once per frame.
      const pageFlipCycle = (frameTime * 0.46) % 1;
      const pageAngle =
        pageFlipCycle < 0.78
          ? (pageFlipCycle / 0.78) * Math.PI
          : Math.PI;
      const cosPage = Math.cos(pageAngle);
      const sinPage = Math.sin(pageAngle);

      const gearAngleMain = frameTime * 1.15;
      const telescopePan = Math.sin(frameTime * 1.1) * 0.28;
      const microscopeFocus = Math.sin(frameTime * 1.9) * 0.055;
      const scaleTilt = Math.sin(frameTime * 1.25) * 0.16;
      const wheelSpin = frameTime * 3.4;

      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];
        const target = targetCloud[i];

        let nx = target.x;
        let ny = target.y;
        let nz = target.z * 0.6 + Math.sin(p.phase * 2.3) * 0.05;
        let kineticSpark = 0;

        if (!reducedMotion) {
          /* ---- ARTICULATED PART-BY-PART LIVE PHYSICS ---- */
          if (formId === "dna") {
            // True 3D helical twist around its diagonal axis.
            const twist = frameTime * 1.7;
            const cT = Math.cos(twist);
            const sT = Math.sin(twist);
            const rx = nx * cT - nz * sT;
            const rz = nx * sT + nz * cT;
            const diag = -0.34;
            const cD = Math.cos(diag);
            const sD = Math.sin(diag);
            nx = rx * cD - ny * sD;
            ny = rx * sD + ny * cD;
            nz = rz;
          } else if (formId === "gear") {
            // 3 interlocking counter-rotating gears with authentic tooth ratios!
            if (target.part === 0) {
              [nx, ny] = rotateAround(nx, ny, -0.18, 0.12, gearAngleMain);
            } else if (target.part === 1) {
              [nx, ny] = rotateAround(nx, ny, 0.44, -0.32, -gearAngleMain * (14 / 9));
            } else if (target.part === 2) {
              [nx, ny] = rotateAround(nx, ny, 0.5, 0.42, -gearAngleMain * (14 / 7));
            }
          } else if (formId === "book") {
            // Page turning smoothly 180 deg across the central spine + writing quill pen!
            if (target.part === 1) {
              const r = nx; // distance from spine (x=0)
              nx = r * cosPage;
              ny = ny - Math.sin(pageAngle) * r * 0.24;
              nz = nz + r * sinPage * 0.72;
              kineticSpark = Math.sin(pageAngle) * 0.65;
            } else if (target.part === 2) {
              const lift = (frameTime * 0.26 + target.param) % 1;
              ny -= lift * 0.18;
              kineticSpark = 0.6;
            } else if (target.part === 3) {
              // Calligraphic quill gently writing rhythmic strokes over the right page!
              const writeX = Math.sin(frameTime * 2.6) * 0.07;
              const writeY = Math.sin(frameTime * 5.2) * 0.025;
              const tilt = Math.sin(frameTime * 2.6) * 0.08;
              [nx, ny] = rotateAround(nx, ny, 0.34, -0.02, tilt);
              nx += writeX;
              ny += writeY;
              kineticSpark = 0.45;
            }
          } else if (formId === "telescope") {
            // Optical barrel pivots & scans sky on fixed equatorial tripod!
            if (target.part === 1) {
              [nx, ny] = rotateAround(nx, ny, -0.04, -0.04, telescopePan);
            } else if (target.part === 2) {
              kineticSpark = 0.45 + Math.sin(frameTime * 4 + p.phase) * 0.45;
            }
          } else if (formId === "microscope") {
            // Optical body tube & objectives glide up/down focusing on specimen slide!
            if (target.part === 1) {
              nx -= microscopeFocus * 0.46;
              ny += microscopeFocus * 0.88;
            } else if (target.part === 2) {
              kineticSpark = 0.55 + Math.sin(frameTime * 3.2) * 0.35;
            }
          } else if (formId === "chemistry") {
            // Aromatic pi-electron rings resonating inside the 3D rotating benzene molecular lattice!
            if (target.part === 2) {
              const res = Math.sin(target.param * 3 - frameTime * 4.2);
              kineticSpark = res > 0.2 ? (res - 0.2) * 1.25 : 0.35;
            } else if (target.part === 1) {
              kineticSpark = 0.55;
            }
          } else if (formId === "automotive") {
            // Front & rear 6-spoke wheels spin continuously + aerodynamic airflow streams!
            if (target.part === 1) {
              [nx, ny] = rotateAround(nx, ny, -0.48, 0.26, wheelSpin);
            } else if (target.part === 2) {
              [nx, ny] = rotateAround(nx, ny, 0.5, 0.26, wheelSpin);
            } else if (target.part === 3) {
              const flow = ((nx + 0.9 + frameTime * 0.75) % 1.8) - 0.9;
              nx = flow;
              kineticSpark = 0.45;
            }
          } else if (formId === "atom") {
            // 3 luminous electron clusters actively orbit along their tilted 3D elliptical rings!
            if (target.part >= 2) {
              const idx = target.part - 2;
              const rot = target.param;
              const orbitAngle = frameTime * (2.3 + idx * 0.35) + idx * 2.1;
              const ex = Math.cos(orbitAngle) * 0.8;
              const ey = Math.sin(orbitAngle) * 0.29;
              nx += ex * Math.cos(rot) - ey * Math.sin(rot);
              ny += ex * Math.sin(rot) + ey * Math.cos(rot);
              nz += Math.sin(orbitAngle) * 0.35;
              kineticSpark = 0.85;
            } else if (target.part === 0) {
              const pulse = 1 + Math.sin(frameTime * 3.5) * 0.08;
              nx *= pulse;
              ny *= pulse;
              kineticSpark = 0.45;
            }
          } else if (formId === "spacecraft") {
            // Crisp orbital satellite gliding gently with tracking dish & rhythmic downlink waves!
            const glide = Math.sin(frameTime * 1.2) * 0.03;
            const bank = Math.sin(frameTime * 0.85) * 0.08;
            if (target.part === 2) {
              const pulse = Math.sin(Math.hypot(nx - 0.2, ny - 0.46) * 16 - frameTime * 4.8);
              kineticSpark = pulse > 0.2 ? (pulse - 0.2) * 1.3 : 0.2;
            } else if (target.part === 1) {
              kineticSpark = 0.45;
            }
            [nx, ny] = rotateAround(nx, ny + glide, 0, 0, bank);
          } else if (formId === "binary") {
            // Forward-propagation signal wave sweeping Input -> Hidden 1 -> Hidden 2 -> Output!
            const wavePos = (frameTime * 0.58) % 1.4 - 0.2;
            const dist = Math.abs(target.param - wavePos);
            if (dist < 0.22) {
              const intensity = 1 - dist / 0.22;
              kineticSpark = target.part === 0 ? intensity * 1.35 : intensity * 0.95;
              if (target.part === 0) {
                const swell = 1 + intensity * 0.03;
                nx *= swell;
                ny *= swell;
              }
            } else if (target.part === 0) {
              kineticSpark = 0.25;
            }
          } else if (formId === "microchip") {
            // Radial clock pulses zipping from silicon core out through all 36 pins!
            const distCore = Math.hypot(nx, ny);
            const pulse = Math.sin(distCore * 10 - frameTime * 4.5);
            kineticSpark = pulse > 0.55 ? (pulse - 0.55) * 1.6 : 0;
          } else if (formId === "architecture") {
            // Shimmering water reflection ripples underneath the cable-stayed bridge.
            if (target.part === 1) {
              nx += Math.sin(frameTime * 2.6 + ny * 18) * 0.03;
              kineticSpark = 0.32;
            }
          } else if (formId === "botany") {
            // Gentle botanical breeze sway & drifting floating pollen motes.
            const sway = Math.sin(frameTime * 1.35) * 0.13;
            if (target.part === 1) {
              nx += Math.sin(frameTime * 0.9 + target.param * 6) * 0.08;
              ny -= ((frameTime * 0.14 + target.param) % 0.25);
              kineticSpark = 0.7;
            } else {
              [nx, ny] = rotateAround(nx, ny, -0.45, 0.72, sway);
            }
          } else if (formId === "law") {
            // Scales of justice gently tilting and balancing around the fulcrum!
            const dyPan = Math.sin(scaleTilt) * 0.6;
            if (target.part === 1) {
              [nx, ny] = rotateAround(nx, ny, 0, -0.44, scaleTilt);
            } else if (target.part === 2) {
              ny -= dyPan;
            } else if (target.part === 3) {
              ny += dyPan;
            }
          } else if (formId === "economics") {
            // 3D global trade globe with glowing capital pulses orbiting along trade routes!
            if (target.part === 1) {
              const flowPos = (frameTime * 0.42) % 1;
              const diff = Math.min(
                Math.abs(target.param - flowPos),
                1 - Math.abs(target.param - flowPos),
              );
              kineticSpark = diff < 0.16 ? (1 - diff / 0.16) * 1.35 : 0.2;
            } else if (target.part === 2) {
              kineticSpark = 0.6 + Math.sin(frameTime * 3.8 + target.param * 5) * 0.4;
            }
          } else if (formId === "music") {
            // Violin bow smoothly gliding back & forth across strings + resonating soundwaves!
            if (target.part === 1) {
              const stroke = Math.sin(frameTime * 2.2) * 0.24;
              nx += stroke * 0.94;
              ny += stroke * 0.26;
              kineticSpark = 0.65;
            } else if (target.part === 2) {
              const beat = 1 + Math.sin(frameTime * 4.4 - Math.abs(nx) * 3) * 0.09;
              nx *= beat;
              ny *= beat;
              kineticSpark = 0.72;
            }
          } else if (formId === "military") {
            // Blitzkrieg breakthrough spearhead & pincer arrows surging dynamically forward!
            if (target.part === 1) {
              const surge = Math.sin(nx * 5.2 - frameTime * 4.8);
              const thrustPulse = Math.max(0, surge);
              nx += thrustPulse * 0.028;
              kineticSpark = thrustPulse > 0.35 ? thrustPulse * 1.15 : 0.25;
            } else if (target.part === 2) {
              const lockPulse = 0.5 + Math.sin(frameTime * 3.8) * 0.5;
              kineticSpark = lockPulse * 0.85;
            }
          } else if (formId === "criminology") {
            // Forensic magnifying glass smoothly inspecting the Ulnar-Loop fingerprint ridges!
            const scanDx = Math.cos(frameTime * 1.1) * 0.2 - 0.14;
            const scanDy = Math.sin(frameTime * 1.55) * 0.16 - 0.04;
            const lensX = 0.16 + scanDx;
            const lensY = 0.04 + scanDy;
            if (target.part === 1) {
              nx += scanDx;
              ny += scanDy;
              nz += 0.18;
              kineticSpark = 0.45;
            } else {
              const distLens = Math.hypot(nx - lensX, ny - lensY);
              if (distLens < 0.25) {
                const factor = 1 - distLens / 0.25;
                // Subtle optical magnification + glowing forensic scan highlight inside lens!
                nx += (nx - lensX) * factor * 0.15;
                ny += (ny - lensY) * factor * 0.15;
                kineticSpark = 0.55 + factor * 0.85;
              }
            }
          } else if (formId === "psychology") {
            // Neural synaptic thought pulses firing & traveling across both brain hemispheres!
            if (target.part === 1) {
              const pulse = Math.sin(frameTime * 4.4 - Math.hypot(nx, ny) * 6 + nx * 3);
              kineticSpark = pulse > 0.35 ? (pulse - 0.35) * 1.5 : 0.2;
            }
          } else if (formId === "journalism") {
            // Symmetrical broadcast waves pulsing outward from the lattice tower apex!
            if (target.part === 1) {
              kineticSpark = 0.7 + Math.sin(frameTime * 5) * 0.3;
            } else if (target.part === 2) {
              const dist = Math.hypot(nx, ny + 0.58);
              const wave = Math.sin(dist * 15 - frameTime * 5.2);
              kineticSpark = wave > 0.2 ? (wave - 0.2) * 1.35 : 0.18;
            }
          } else if (formId === "math") {
            // Live oscillating harmonic sine wave f(x, t) flowing smoothly along the X-axis!
            if (target.part === 2) {
              const phase = (target.param + 0.32) * 3.4 - frameTime * 2.2;
              const liveY = 0.12 - Math.sin(phase) * 0.42;
              const origY = 0.12 - Math.sin((target.param + 0.32) * 3.4) * 0.42;
              ny += (liveY - origY) * 0.65;
              const crest = Math.cos(phase);
              kineticSpark = crest > 0.35 ? (crest - 0.35) * 1.35 : 0.25;
            } else if (target.part === 1) {
              kineticSpark = 0.55;
            }
          } else if (formId === "history") {
            // Continuous stream of luminous sand grains falling through the hourglass waist!
            if (target.part === 2) {
              const fall = (target.param + frameTime * 0.95) % 1;
              ny = fall * 0.44;
              kineticSpark = 0.95;
            } else if (target.part === 1) {
              kineticSpark = 0.3 + Math.sin(frameTime * 2.4 + target.param * 5) * 0.25;
            }
          }

          // Smooth 3D turntable camera projection.
          const yx = nx * cosY - nz * sinY;
          const yz = nx * sinY + nz * cosY;
          const py = ny * cosP - yz * sinP;
          const pz = ny * sinP + yz * cosP;
          const persp = 2.7 / (2.7 - pz * 0.62);
          nx = yx * persp;
          ny = py * persp;
          nz = pz;
        } else if (formId === "dna") {
          const diag = -0.34;
          const cD = Math.cos(diag);
          const sD = Math.sin(diag);
          const rx = nx;
          nx = rx * cD - ny * sD;
          ny = rx * sD + ny * cD;
        }

        const driftX = reducedMotion
          ? 0
          : Math.cos(frameTime * p.speed + p.phase) * 1.4;
        const driftY = reducedMotion
          ? 0
          : Math.sin(frameTime * p.speed * 0.85 + p.phase) * 1.4;

        const tx = cx + nx * radiusScale + driftX;
        const ty = cy + ny * radiusScale + breath + driftY;

        if (reducedMotion) {
          p.x = tx;
          p.y = ty;
          p.z = target.z;
          p.accent = target.accent;
        } else {
          if (swirl > 0.03) {
            const dxC = p.x - cx;
            const dyC = p.y - cy;
            p.vx += (-dyC * 0.0085 + (p.shade - 0.5) * 1.4) * swirl;
            p.vy += (dxC * 0.0085 + (0.5 - p.shade) * 1.4) * swirl;
          }

          p.vx += (tx - p.x) * (p.stagger * 1.45);
          p.vy += (ty - p.y) * (p.stagger * 1.45);

          let cursorHighlight = 0;
          if (pointer.active) {
            const dx = p.x - pointer.x;
            const dy = p.y - pointer.y;
            const distSq = dx * dx + dy * dy;
            const interactR = 96;
            if (distSq < interactR * interactR && distSq > 1) {
              const dist = Math.sqrt(distSq);
              const force = (1 - dist / interactR) * 3.1;
              p.vx += (dx / dist) * force - (dy / dist) * force * 0.38;
              p.vy += (dy / dist) * force + (dx / dist) * force * 0.38;
              cursorHighlight = 1 - dist / interactR;
            }
          }

          p.vx *= 0.78;
          p.vy *= 0.78;
          p.x += p.vx;
          p.y += p.vy;
          p.z += (nz - p.z) * 0.16;
          p.accent += (target.accent - p.accent) * 0.12;

          const depthFactor = Math.max(0.54, 0.78 + p.z * 0.34);
          const combinedHighlight = Math.min(1, cursorHighlight + kineticSpark * 0.55);
          const drawRadius = Math.max(
            0.78,
            p.size * depthFactor + combinedHighlight * 1.05,
          );
          const alpha = Math.min(
            0.96,
            p.baseAlpha * depthFactor + combinedHighlight * 0.28,
          );

          ctx.globalAlpha = alpha;
          ctx.fillStyle = inkColorFor(p.shade, p.accent, combinedHighlight, isDark);
          ctx.beginPath();
          ctx.arc(p.x, p.y, drawRadius, 0, Math.PI * 2);
          ctx.fill();
          continue;
        }

        const depthFactor = 0.78 + (p.z + 1) * 0.18;
        ctx.globalAlpha = Math.min(0.92, p.baseAlpha * depthFactor);
        ctx.fillStyle = inkColorFor(p.shade, p.accent, 0, isDark);
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.82, p.size * depthFactor), 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalAlpha = 1;
    };

    const tick = () => {
      if (inViewport) {
        if (!pausedRef.current && !reducedMotion) {
          frameTime += 0.016;
        }
        drawFrame();
      }
      rafId = window.requestAnimationFrame(tick);
    };

    drawFrame();
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
      canvas.removeEventListener("pointermove", handlePointerMove);
      canvas.removeEventListener("pointerleave", handlePointerLeave);
      canvas.removeEventListener("click", handleClick);
      window.removeEventListener("resize", resize);
    };
  }, [clouds, hideControls, reducedMotion, selectForm]);

  const currentForm = SCIENCE_FORMS[activeIndex];
  const activeCopy =
    locale === "en" ? FORM_EN_COPY[currentForm.id] : currentForm;

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full select-none overflow-hidden rounded-3xl"
      aria-label={
        locale === "vi"
          ? "Minh họa hạt mực biến hình luân phiên qua 16 biểu tượng khoa học và học thuật đa ngành"
          : "Interactive ink-particle canvas morphing across 16 multidisciplinary academic emblems"
      }
    >
      <canvas
        ref={canvasRef}
        className="block h-full w-full cursor-pointer"
        aria-hidden="true"
      />

      {/* Active Discipline Caption & Interactive Morph Switcher */}
      {!hideControls && (
      <div className="pointer-events-none absolute inset-x-2 bottom-2 flex flex-col gap-2 sm:inset-x-3 sm:bottom-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="pointer-events-auto h-[78px] w-full max-w-[330px] rounded-2xl border border-primary/20 bg-surface/92 px-3.5 py-2.5 shadow-sm backdrop-blur-md">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 shrink-0 rounded-full bg-primary" />
              <span className="truncate text-[10px] font-medium tracking-[0.14em] text-primary uppercase">
                {activeCopy.field}
              </span>
              <span className="ml-auto shrink-0 font-mono text-[10px] tabular-nums text-ink-muted">
                {String(activeIndex + 1).padStart(2, "0")}/{SCIENCE_FORMS.length}
              </span>
            </div>
            <p className="mt-1 truncate text-xs font-medium text-ink">
              {activeCopy.label}
            </p>
            <p
              title={activeCopy.samplePair}
              className="mt-0.5 truncate font-mono text-[11px] text-ink-secondary"
            >
              {activeCopy.samplePair}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setPaused((v) => !v)}
            className="pointer-events-auto inline-flex w-[98px] shrink-0 items-center justify-center gap-1.5 rounded-full border border-border-strong bg-surface/92 px-3 py-1.5 text-[11px] font-medium text-ink-secondary shadow-xs backdrop-blur-md transition-colors hover:border-primary/40 hover:text-ink"
            aria-label={
              paused
                ? locale === "vi"
                  ? "Tiếp tục chuyển đổi biểu tượng"
                  : "Resume symbol morphing"
                : locale === "vi"
                  ? "Tạm dừng chuyển đổi biểu tượng"
                  : "Pause symbol morphing"
            }
          >
            {paused ? <Play className="h-3 w-3 shrink-0" /> : <Pause className="h-3 w-3 shrink-0" />}
            <span>
              {paused
                ? locale === "vi"
                  ? "Tiếp tục"
                  : "Play"
                : locale === "vi"
                  ? "Tạm dừng"
                  : "Pause"}
            </span>
          </button>
        </div>

        {/* Interactive 22-Discipline Bar: EXACTLY 2 equal rows x 11 equal columns on desktop */}
        <div
          className="pointer-events-auto grid grid-cols-4 gap-0.5 rounded-2xl border border-border/80 bg-surface/90 p-1.5 backdrop-blur-md sm:grid-cols-6 lg:grid-cols-11"
          role="tablist"
          aria-label={
            locale === "vi"
              ? "Chọn biểu tượng khoa học để biến hình hạt mực"
              : "Choose an academic symbol to morph the ink particles"
          }
        >
          {SCIENCE_FORMS.map((form, idx) => {
            const isActive = idx === activeIndex;
            const copy = locale === "en" ? FORM_EN_COPY[form.id] : form;
            return (
              <button
                key={form.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                title={`${copy.field} — ${copy.label}`}
                onMouseEnter={() => selectForm(idx, false)}
                onFocus={() => selectForm(idx, false)}
                onClick={() => selectForm(idx, true)}
                className={`truncate rounded-full px-1 py-1 text-center text-[10px] font-medium tracking-[-0.015em] transition-colors ${
                  isActive
                    ? "bg-primary text-on-primary"
                    : "text-ink-secondary hover:bg-primary-soft hover:text-primary"
                }`}
              >
                {copy.shortLabel}
              </button>
            );
          })}
        </div>
      </div>
      )}
    </div>
  );
}
