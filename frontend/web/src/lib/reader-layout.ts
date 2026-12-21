export type ReaderPanelKey = "en" | "vi" | "ai";

export type ReaderLayoutPresetId =
  | "en-vi-ai"
  | "en-vi"
  | "en-ai"
  | "vi-ai"
  | "en"
  | "vi"
  | "ai";

export interface ReaderPanelsState {
  en: boolean;
  vi: boolean;
  ai: boolean;
}

export interface ReaderLayoutRatios {
  /** Left panel fraction (0.24..0.76) when 2 panels are visible side by side. */
  split2: number;
  /** [en, vi, ai] fractions (sum = 1, each >= 0.18) when all 3 panels are visible. */
  split3: [number, number, number];
}

export interface PersistedReaderLayout {
  panels: ReaderPanelsState;
  ratios: ReaderLayoutRatios;
}

export const DEFAULT_READER_PANELS: ReaderPanelsState = {
  en: true,
  vi: true,
  ai: false,
};

export const DEFAULT_READER_RATIOS: ReaderLayoutRatios = {
  split2: 0.5,
  split3: [0.35, 0.35, 0.3],
};

export interface ReaderLayoutPresetMeta {
  id: ReaderLayoutPresetId;
  panels: ReaderPanelsState;
  shortLabel: string;
  labelVi: string;
  labelEn: string;
}

export const READER_LAYOUT_PRESETS: ReaderLayoutPresetMeta[] = [
  {
    id: "en-vi-ai",
    panels: { en: true, vi: true, ai: true },
    shortLabel: "EN + VI + AI",
    labelVi: "Song ngữ + Chat AI",
    labelEn: "Bilingual + AI Chat",
  },
  {
    id: "en-vi",
    panels: { en: true, vi: true, ai: false },
    shortLabel: "EN + VI",
    labelVi: "Song ngữ EN + VI",
    labelEn: "Bilingual EN + VI",
  },
  {
    id: "en-ai",
    panels: { en: true, vi: false, ai: true },
    shortLabel: "EN + AI",
    labelVi: "PDF gốc + Chat AI",
    labelEn: "Original PDF + AI",
  },
  {
    id: "vi-ai",
    panels: { en: false, vi: true, ai: true },
    shortLabel: "VI + AI",
    labelVi: "Bản dịch + Chat AI",
    labelEn: "Translation + AI",
  },
  {
    id: "en",
    panels: { en: true, vi: false, ai: false },
    shortLabel: "EN",
    labelVi: "Chỉ PDF gốc",
    labelEn: "Original PDF only",
  },
  {
    id: "vi",
    panels: { en: false, vi: true, ai: false },
    shortLabel: "VI",
    labelVi: "Chỉ bản dịch VI",
    labelEn: "Translation only",
  },
  {
    id: "ai",
    panels: { en: false, vi: false, ai: true },
    shortLabel: "AI",
    labelVi: "Chỉ Chat AI",
    labelEn: "AI Chat only",
  },
];

export function countOpenPanels(panels: ReaderPanelsState): number {
  return Number(panels.en) + Number(panels.vi) + Number(panels.ai);
}

export function normalizePanels(panels: ReaderPanelsState): ReaderPanelsState {
  if (!panels.en && !panels.vi && !panels.ai) {
    return { ...DEFAULT_READER_PANELS };
  }
  return { en: Boolean(panels.en), vi: Boolean(panels.vi), ai: Boolean(panels.ai) };
}

export function layoutIdFromPanels(
  panels: ReaderPanelsState,
): ReaderLayoutPresetId {
  const n = normalizePanels(panels);
  if (n.en && n.vi && n.ai) return "en-vi-ai";
  if (n.en && n.vi) return "en-vi";
  if (n.en && n.ai) return "en-ai";
  if (n.vi && n.ai) return "vi-ai";
  if (n.en) return "en";
  if (n.vi) return "vi";
  return "ai";
}

export function panelsFromLayoutId(
  id: ReaderLayoutPresetId,
): ReaderPanelsState {
  const found = READER_LAYOUT_PRESETS.find((p) => p.id === id);
  return found ? { ...found.panels } : { ...DEFAULT_READER_PANELS };
}

export function arePanelsEqual(
  a: ReaderPanelsState,
  b: ReaderPanelsState,
): boolean {
  return a.en === b.en && a.vi === b.vi && a.ai === b.ai;
}

export function togglePanelSafe(
  panels: ReaderPanelsState,
  key: ReaderPanelKey,
): ReaderPanelsState | null {
  const next: ReaderPanelsState = { ...panels, [key]: !panels[key] };
  if (countOpenPanels(next) === 0) return null;
  return next;
}

export function clampSplit2(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_READER_RATIOS.split2;
  return Math.max(0.24, Math.min(0.76, ratio));
}

export function clampSplit3(
  ratios: [number, number, number],
): [number, number, number] {
  const minEach = 0.2;
  const raw = ratios.map((r) => (Number.isFinite(r) && r > 0 ? r : 0.33));
  const sum = raw[0] + raw[1] + raw[2];
  if (sum <= 0) return [...DEFAULT_READER_RATIOS.split3];
  const norm = raw.map((r) => Math.max(minEach, r / sum));
  const normSum = norm[0] + norm[1] + norm[2];
  return [norm[0] / normSum, norm[1] / normSum, norm[2] / normSum];
}

function storageKeyForUser(userId: string): string {
  return `lexora:reader-layout:v1:${userId}`;
}

export function loadPersistedReaderLayout(
  userId: string,
): PersistedReaderLayout | null {
  if (typeof window === "undefined" || !userId) return null;
  try {
    const raw = window.localStorage.getItem(storageKeyForUser(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedReaderLayout>;
    if (!parsed || typeof parsed !== "object" || !parsed.panels) return null;
    const panels = normalizePanels({
      en: Boolean(parsed.panels.en),
      vi: Boolean(parsed.panels.vi),
      ai: Boolean(parsed.panels.ai),
    });
    const split2 = clampSplit2(
      typeof parsed.ratios?.split2 === "number"
        ? parsed.ratios.split2
        : DEFAULT_READER_RATIOS.split2,
    );
    const raw3 = parsed.ratios?.split3;
    const split3: [number, number, number] =
      Array.isArray(raw3) && raw3.length === 3
        ? clampSplit3([Number(raw3[0]), Number(raw3[1]), Number(raw3[2])])
        : [...DEFAULT_READER_RATIOS.split3];
    return { panels, ratios: { split2, split3 } };
  } catch {
    return null;
  }
}

export function savePersistedReaderLayout(
  userId: string,
  layout: PersistedReaderLayout,
): void {
  if (typeof window === "undefined" || !userId) return;
  try {
    window.localStorage.setItem(
      storageKeyForUser(userId),
      JSON.stringify({
        panels: normalizePanels(layout.panels),
        ratios: {
          split2: clampSplit2(layout.ratios.split2),
          split3: clampSplit3(layout.ratios.split3),
        },
      }),
    );
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}
