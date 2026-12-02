// Shared data shapes. Everything that is saved to disk or crosses the MCP boundary is typed here.

export type FormatId = '9:16' | '4:5' | '1:1' | '16:9';

export interface Skin {
  name: string;
  handle?: string;
  sector?: string;
  colors?: { primary?: string; accent?: string; background?: string; text?: string };
  fonts?: { heading?: string; body?: string };
  /** Path relative to the skin folder, absolute path, https: or data: URI. */
  logo?: string;
  formats?: FormatId[];
}

/** Move, scale, turn, fade or hide one data-layer-id part. Values in canvas px. */
export interface LayerAdjust {
  x?: number;
  y?: number;
  scale?: number;
  rotate?: number;
  opacity?: number;
  hidden?: boolean;
  /** Stacking order: higher = in front. */
  z?: number;
  /** Editor only: the part cannot be dragged (the AI must not move it either). */
  locked?: boolean;
}

/** An extra picture on top of the component (a logo, a sticker). */
export interface ExtraImage {
  src: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  fit?: 'contain' | 'cover';
  radius?: number;
  shadow?: boolean;
  rotate?: number;
  opacity?: number;
}

/**
 * Look of one field of the component (the element that shows {{field}}), set in the editor or by the AI.
 * Colors are a hex value (#ff5722) or a brand token (primary, accent, accent-text, text, muted, bg, surface),
 * so that a token follows the brand when its colors change.
 */
export interface FieldStyle {
  font?: string;
  /** Font size in canvas px. */
  size?: number;
  weight?: number;
  align?: 'left' | 'center' | 'right';
  lineHeight?: number;
  /** Letter spacing in px. */
  letterSpacing?: number;
  uppercase?: boolean;
  italic?: boolean;
  color?: string;
  /** Background color of the element (a button, a badge, a stamp). */
  fill?: string;
  // Photo fields: crop inside the frame.
  zoom?: number;
  /** Focus point of the photo, 0-100 %. */
  focusX?: number;
  focusY?: number;
  fit?: 'cover' | 'contain';
}

/** Brand look for one design or one slide: replaces the colors / fonts of the skin there. */
export interface ThemeOverride {
  colors?: { primary?: string; accent?: string; background?: string; text?: string };
  fonts?: { heading?: string; body?: string };
}

/** An extra text on top of the component, added in the editor or by the AI. */
export interface ExtraText {
  text: string;
  x?: number;
  y?: number;
  /** Width in px (the text wraps); default: as wide as the text. */
  w?: number;
  font?: string;
  size?: number;
  weight?: number;
  color?: string;
  fill?: string;
  align?: 'left' | 'center' | 'right';
  rotate?: number;
}

export interface Slide {
  component: string;
  props?: Record<string, string>;
  format?: FormatId;
  background?: string;
  backgroundTint?: string;
  adjust?: Record<string, LayerAdjust>;
  images?: ExtraImage[];
  /** Extra texts on top (a sticker text, a note, a second claim). */
  texts?: ExtraText[];
  css?: string;
  /** Look per field (text font, size, color; photo crop), keyed by the field name. */
  style?: Record<string, FieldStyle>;
  /** Brand colors / fonts only for this slide (on top of the design theme). */
  theme?: ThemeOverride;
}

export interface ComponentParam {
  key: string;
  label: string;
  type?: 'text' | 'image';
  example?: string;
  max?: number;
}

export type SlideRole = 'cover' | 'body' | 'cta';

export interface ComponentManifest {
  name: string;
  description: string;
  format: FormatId;
  category: string;
  tags: string[];
  params: ComponentParam[];
  // Gallery fields (required in the gallery repository, optional elsewhere):
  /** Short stable code, e.g. "OFR-003": 3 letters of the category + a number. The index resolves it to the folder. */
  code?: string;
  author?: string;
  /** Semantic version of the template, e.g. "1.0.0". */
  version?: string;
  license?: string;
  /** Business sectors from taxonomy.json, e.g. ["real-estate", "food"]. */
  sectors?: string[];
  /** Place in a carousel. */
  slideRole?: SlideRole;
  schemaVersion?: number;
}

export interface Component extends ComponentManifest {
  id: string;
  html: string;
  dir: string;
}

export interface LayerInfo {
  id: string;
  name: string;
  type: 'image' | 'text';
  x: number;
  y: number;
  w: number;
  h: number;
  visible: boolean;
  text?: string;
}

export interface RenderResult {
  file: string;
  width: number;
  height: number;
  format: FormatId;
  bytes: number;
  thumbnail?: string;
  review?: { layer: string; kind: string; message: string }[];
}

export interface ManualEdit {
  slide: number;
  layer: string;
  /** null = the user reset this layer. */
  adjust: LayerAdjust | null;
  at: string;
  /** Other manual change in words (text, color, photo…). When set, `adjust` is not used. */
  change?: string;
}

export interface Design {
  slides: Slide[];
  note?: string;
  /** Text of the post (copy + hashtags), for a carousel or a single image. */
  caption?: string;
  /** One background photo crosses all the slides (carousel). */
  seamless?: boolean;
  /** Brand colors / fonts for all the slides of this design. */
  theme?: ThemeOverride;
  /** Last automatic review per slide number ("1", "2"…), written by each render. */
  review?: Record<string, { layer: string; kind: string; message: string }[]>;
  /** This design was made from another one in a new format. */
  variantOf?: string;
  createdAt: string;
  updatedAt?: string;
  /** Set by the visual editor: the AI must keep these manual changes. */
  manualEditAt?: string;
  /** Manual edits that the AI has not seen yet, keyed "<slide>:<layer>". Cleared when a tool shows them. */
  pendingManual?: Record<string, ManualEdit>;
}

export interface Campaign {
  slug: string;
  title: string;
  playbook: string | null;
  references: string[];
  archived: boolean;
  renders: number;
  createdAt: string;
  updatedAt?: string;
  designs: Record<string, Design>;
}

export interface Playbook {
  id: string;
  title: string;
  description: string;
  component: string | null;
  format: FormatId | null;
  inputs: { key: string; label: string }[];
  instructions: string;
}

export interface Config {
  onboardingCompleted: boolean;
  activeSkin: string | null;
  renders: number;
  supportShownAt: string | null;
  /** Optional folder synced by Drive / OneDrive / iCloud: "Send to my cloud" copies the exports there. */
  exportFolder?: string | null;
  /** Last check of GitHub releases (ISO date) and the newest version seen. */
  updateCheckedAt?: string | null;
  latestVersion?: string | null;
}

/** One entry of the gallery index (index.json on GitHub Pages). */
export interface GalleryEntry {
  id: string;
  /** Short stable code, e.g. "OFR-003". */
  code: string;
  /** Folder in the gallery repository, e.g. "components/offer/offer-versus-4x5". */
  path: string;
  name: string;
  description: string;
  format: FormatId;
  category: string;
  tags: string[];
  sectors: string[];
  slideRole?: SlideRole;
  version: string;
  author: string;
  thumbnail: string;
  manifestUrl: string;
  templateUrl: string;
}

export interface GalleryCollection {
  id: string;
  name: string;
  description: string;
  codes: string[];
}
