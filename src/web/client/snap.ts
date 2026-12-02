// Smart guides: while a part is dragged, its edges and center stick to the canvas center,
// the canvas edges, the safe margin and the edges / centers of the other parts. Pure, tested in Node.

export interface Rect { x: number; y: number; w: number; h: number }
export interface SnapResult { dx: number; dy: number; guideX: number | null; guideY: number | null }

/** Lines (x and y values, canvas px) that a moving part can stick to. */
export function snapTargets(canvas: { w: number; h: number }, others: Rect[], margin = 72): { xs: number[]; ys: number[] } {
  const xs = [0, margin, canvas.w / 2, canvas.w - margin, canvas.w];
  const ys = [0, margin, canvas.h / 2, canvas.h - margin, canvas.h];
  for (const r of others) {
    xs.push(r.x, r.x + r.w / 2, r.x + r.w);
    ys.push(r.y, r.y + r.h / 2, r.y + r.h);
  }
  return { xs, ys };
}

function best(edges: number[], targets: number[], threshold: number): { shift: number; line: number } | null {
  let hit: { shift: number; line: number } | null = null;
  for (const e of edges) {
    for (const t of targets) {
      const d = t - e;
      if (Math.abs(d) <= threshold && (!hit || Math.abs(d) < Math.abs(hit.shift))) hit = { shift: d, line: t };
    }
  }
  return hit;
}

/** `start` = the box when the drag began; dx/dy = the mouse move in canvas px. */
export function snapMove(start: Rect, dx: number, dy: number, targets: { xs: number[]; ys: number[] }, threshold: number): SnapResult {
  const x = start.x + dx;
  const y = start.y + dy;
  const sx = best([x, x + start.w / 2, x + start.w], targets.xs, threshold);
  const sy = best([y, y + start.h / 2, y + start.h], targets.ys, threshold);
  return {
    dx: Math.round(dx + (sx?.shift ?? 0)),
    dy: Math.round(dy + (sy?.shift ?? 0)),
    guideX: sx ? sx.line : null,
    guideY: sy ? sy.line : null,
  };
}

/** Angle snapping: within 4° of a multiple of `step` (Shift = always the nearest step). */
export function snapAngle(deg: number, step = 45, force = false): number {
  const near = Math.round(deg / step) * step;
  const out = force || Math.abs(near - deg) <= 4 ? near : Math.round(deg);
  return ((out % 360) + 540) % 360 - 180;
}
