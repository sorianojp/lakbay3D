import { WallFrame, wallFrame } from './Facades';

/**
 * Where things are on the repeating wall pictures of larger buildings. The pictures (ProceduralTextures.ts), the
 * walls they are stretched over (TileBuilder.ts) and the solid parts close to the player (BuildingDetails.ts) all
 * read this, so they stay lined up. Shops and houses have their own sheets in Facades.ts.
 */
export type SheetKind = 'skyscraper' | 'condo' | 'mall' | 'heritage' | 'church' | 'school' | 'hospital' | 'industrial';
export type StripLook = 'curtain' | 'balcony' | 'window' | 'ribbon' | 'capiz' | 'arch' | 'shopfront' | 'loading';

/** A row of equal openings across the picture, in pixels from its top */
export interface Strip {
  look: StripLook;
  y: number;
  h: number;
  cols: number;
  /** Solid wall left and right of the opening within its column */
  left: number;
  right: number;
}

export interface WallSheet {
  size: number;
  strips: Strip[];
  /** Smallest piece of the picture a wall may end on, in meters, so nothing is cut at a corner or roof line */
  fit: { floorM: number; bayM: number };
}

const rows = (look: StripLook, size: number, count: number, cols: number, top: number, bottom: number, side: number): Strip[] =>
  Array.from({ length: count }, (_, i) => ({ look, y: (i * size) / count + top, h: size / count - top - bottom, cols, left: side, right: side }));

export const WALL_SHEETS: Record<SheetKind, WallSheet> = {
  skyscraper: { size: 1024, strips: rows('curtain', 1024, 8, 8, 31, 6, 7), fit: { floorM: 3.5, bayM: 3 } },
  condo: { size: 1024, strips: rows('balcony', 1024, 6, 6, 28, 20, 20), fit: { floorM: 3.5, bayM: 20 / 6 } },
  school: { size: 512, strips: rows('window', 512, 4, 8, 22, 26, 8), fit: { floorM: 3.5, bayM: 2.5 } },
  heritage: { size: 1024, strips: rows('capiz', 1024, 3, 6, 48, 60, 28), fit: { floorM: 4, bayM: 16 / 6 } },
  church: { size: 1024, strips: rows('arch', 1024, 2, 4, 84, 56, 54), fit: { floorM: 7.5, bayM: 4.5 } },
  hospital: { size: 512, strips: rows('ribbon', 512, 6, 8, 18, 18, 3), fit: { floorM: 3, bayM: 2.75 } },
  mall: {
    size: 512,
    strips: [
      { look: 'ribbon', y: 150, h: 130, cols: 10, left: 2, right: 2 },
      { look: 'shopfront', y: 355, h: 145, cols: 4, left: 5, right: 5 },
    ],
    fit: { floorM: 16, bayM: 14 },
  },
  industrial: {
    size: 512,
    strips: [
      { look: 'ribbon', y: 48, h: 46, cols: 6, left: 3, right: 3 },
      { look: 'loading', y: 266, h: 246, cols: 3, left: 37, right: 37 },
    ],
    fit: { floorM: 10, bayM: 20 / 3 },
  },
};

export const isSheetKind = (kind: string): kind is SheetKind => kind in WALL_SHEETS;

/** Every opening of a strip across the picture, left to right */
export function stripOpenings(size: number, s: Strip): Array<{ x: number; y: number; w: number; h: number; col: number }> {
  const step = size / s.cols;
  return Array.from({ length: s.cols }, (_, col) => ({ x: col * step + s.left, y: s.y, w: step - s.left - s.right, h: s.h, col }));
}

export interface WallSpan {
  edge: number;
  f: WallFrame;
  /** Piece of the picture on this wall, counted in whole pictures */
  u0: number;
  u1: number;
}

/** Lay the picture along the walls of an outline, stretched slightly so window bays come out whole */
export function wallSpans(ring: Array<{ x: number; z: number }>, area: number, pictureM: number, bayM?: number): WallSpan[] {
  const spans: WallSpan[] = [];
  let along = 0;
  for (let edge = 0; edge < ring.length; edge++) {
    const f = wallFrame(ring[edge], ring[(edge + 1) % ring.length], area);
    if (f.len < 0.2) continue;
    const u0 = along / pictureM;
    along += bayM ? Math.max(1, Math.round(f.len / bayM)) * bayM : f.len;
    spans.push({ edge, f, u0, u1: along / pictureM });
  }
  return spans;
}

/** How many pictures tall a wall is, with whole floors */
export function wallRise(height: number, pictureM: number, floorM?: number): number {
  return (floorM ? Math.max(1, Math.round(height / floorM)) * floorM : height) / pictureM;
}
