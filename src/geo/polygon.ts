export type LocalPoint = { x: number; z: number };

/** Outer ring clockwise on screen, holes the other way. The mesh code relies on this. */
export function orientRings(rings: LocalPoint[][]): LocalPoint[][] {
  return rings.map((ring, i) => {
    let area = 0;
    ring.forEach((p, k) => {
      const q = ring[(k + 1) % ring.length];
      area += p.x * q.z - q.x * p.z;
    });
    return area > 0 === (i === 0) ? ring : [...ring].reverse();
  });
}

export function pointInPolygon(x: number, z: number, rings: LocalPoint[][]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i];
      const b = ring[j];
      if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
    }
  }
  return inside;
}

/** Positive or negative depending on winding; outer rings from map data are negative */
export function signedArea(ring: Array<{ x: number; z: number }>): number {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    area += (ring[j].x + ring[i].x) * (ring[j].z - ring[i].z);
  }
  return area * 0.5;
}
