// Units: studs (1 stud = 8 mm). SVG coordinates, y points down.
// Angles in degrees; 0 = +x, 90 = +y (clockwise on screen).

export type Vec = { x: number; y: number }
export type Seg =
  | { kind: 'line'; len: number }
  | { kind: 'arc'; r: number; deg: number }
  /** smooth cubic curve to a point given relative to the current pose, ending with heading change dh */
  | { kind: 'bezier'; dx: number; dy: number; dh: number }
export type Connector = { x: number; y: number; a: number } // a = outward direction
export type PathDef = { from: number; to: number; segs: Seg[] }

export type PieceType = 'straight' | 'curve' | 'switchL' | 'switchR' | 'crossing' | 'crossover'

export type PieceDef = {
  type: PieceType
  name: string
  short: string
  connectors: Connector[]
  paths: PathDef[]
  /** exits[enterConnector] = possible exit connectors (switch: index 0 straight, 1 diverging) */
  exits: number[][]
  isSwitch?: boolean
  /** for switches: which switch state each path belongs to */
  pathState?: number[]
  hint: string
}

export const STUD_CM = 0.8
export const R40 = 40
export const CURVE_DEG = 22.5

const rad = (d: number) => (d * Math.PI) / 180
export const dir = (deg: number): Vec => ({ x: Math.cos(rad(deg)), y: Math.sin(rad(deg)) })
export const norm = (deg: number) => ((deg % 360) + 360) % 360
export const angDiff = (a: number, b: number) => {
  const d = Math.abs(norm(a) - norm(b))
  return Math.min(d, 360 - d)
}

/** Walk segments from point p with heading h. Returns sampled points and end pose. */
export function walk(p: Vec, h: number, segs: Seg[], step = 1): { pts: Vec[]; end: Vec; h: number; len: number } {
  const pts: Vec[] = [{ ...p }]
  let cur = { ...p }
  let head = h
  let len = 0
  for (const s of segs) {
    if (s.kind === 'line') {
      const d = dir(head)
      const n = Math.max(1, Math.ceil(s.len / (step * 4)))
      for (let i = 1; i <= n; i++) pts.push({ x: cur.x + (d.x * s.len * i) / n, y: cur.y + (d.y * s.len * i) / n })
      cur = { x: cur.x + d.x * s.len, y: cur.y + d.y * s.len }
      len += s.len
    } else if (s.kind === 'bezier') {
      const d0 = dir(head)
      const e = { x: cur.x + d0.x * s.dx - d0.y * s.dy, y: cur.y + d0.y * s.dx + d0.x * s.dy }
      const d1 = dir(head + s.dh)
      const k = Math.hypot(s.dx, s.dy) / 3
      const c1 = { x: cur.x + d0.x * k, y: cur.y + d0.y * k }
      const c2 = { x: e.x - d1.x * k, y: e.y - d1.y * k }
      const n = 24
      let prev = cur
      for (let i = 1; i <= n; i++) {
        const t = i / n
        const u = 1 - t
        const q = {
          x: u * u * u * cur.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * e.x,
          y: u * u * u * cur.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * e.y,
        }
        len += Math.hypot(q.x - prev.x, q.y - prev.y)
        pts.push(q)
        prev = q
      }
      cur = e
      head = head + s.dh
    } else {
      const sg = Math.sign(s.deg)
      const c = { x: cur.x + s.r * dir(head + sg * 90).x, y: cur.y + s.r * dir(head + sg * 90).y }
      const a0 = head - sg * 90
      const total = Math.abs(s.deg)
      const n = Math.max(2, Math.ceil(total / (step * 2)))
      for (let i = 1; i <= n; i++) {
        const a = a0 + (sg * total * i) / n
        pts.push({ x: c.x + s.r * dir(a).x, y: c.y + s.r * dir(a).y })
      }
      cur = pts[pts.length - 1]
      head = head + s.deg
      len += (rad(total) * s.r)
    }
  }
  return { pts, end: cur, h: head, len }
}

/** Parallel track spacing (centre to centre) produced by switch + counter-curve, as on the real LEGO City switch. */
export const PARALLEL_SPACING = 16

function switchDef(type: 'switchL' | 'switchR'): PieceDef {
  // LEGO City switch (set 60238): 32 studs long. Measured from photos: the diverging leg
  // ends level with the straight end, at 22.5°, so that one counter-curve (R40) gives a
  // parallel track 16 studs away (centre to centre).
  const sg = type === 'switchR' ? 1 : -1
  const curveDy = R40 * (1 - Math.cos(rad(CURVE_DEG)))
  const dy = PARALLEL_SPACING - curveDy
  // switch + counter-curve occupies 48 × 16 studs (= 3 straights long, like the 7996 crossover),
  // so passing loops line up with whole straights.
  const dx = 48 - R40 * Math.sin(rad(CURVE_DEG))
  const div: Seg[] = [{ kind: 'bezier', dx, dy: sg * dy, dh: sg * CURVE_DEG }]
  return {
    type,
    name: type === 'switchR' ? 'Weiche rechts' : 'Weiche links',
    short: type === 'switchR' ? 'Weiche R' : 'Weiche L',
    connectors: [
      { x: 0, y: 0, a: 180 },
      { x: 32, y: 0, a: 0 },
      { x: dx, y: sg * dy, a: norm(sg * CURVE_DEG) },
    ],
    paths: [
      { from: 0, to: 1, segs: [{ kind: 'line', len: 32 }] },
      { from: 0, to: 2, segs: div },
    ],
    exits: [[1, 2], [0], [0]],
    isSwitch: true,
    pathState: [0, 1],
    hint: 'Set 60238',
  }
}

const curveEnd = walk({ x: 0, y: 0 }, 0, [{ kind: 'arc', r: R40, deg: CURVE_DEG }])

export const PIECES: Record<PieceType, PieceDef> = {
  straight: {
    type: 'straight',
    name: 'Gerade',
    short: 'Gerade',
    connectors: [
      { x: 0, y: 0, a: 180 },
      { x: 16, y: 0, a: 0 },
    ],
    paths: [{ from: 0, to: 1, segs: [{ kind: 'line', len: 16 }] }],
    exits: [[1], [0]],
    hint: '16 Noppen · Set 60205',
  },
  curve: {
    type: 'curve',
    name: 'Kurve',
    short: 'Kurve',
    connectors: [
      { x: 0, y: 0, a: 180 },
      { x: curveEnd.end.x, y: curveEnd.end.y, a: CURVE_DEG },
    ],
    paths: [{ from: 0, to: 1, segs: [{ kind: 'arc', r: R40, deg: CURVE_DEG }] }],
    exits: [[1], [0]],
    hint: 'R40, 16 Stück = Vollkreis · Set 60205',
  },
  switchL: switchDef('switchL'),
  switchR: switchDef('switchR'),
  crossing: {
    type: 'crossing',
    name: 'Kreuzung 90° (kein Lego-Teil)',
    short: 'Kreuzung 90°',
    connectors: [
      { x: -8, y: 0, a: 180 },
      { x: 8, y: 0, a: 0 },
      { x: 0, y: -8, a: 270 },
      { x: 0, y: 8, a: 90 },
    ],
    paths: [
      { from: 0, to: 1, segs: [{ kind: 'line', len: 16 }] },
      { from: 2, to: 3, segs: [{ kind: 'line', len: 16 }] },
    ],
    exits: [[1], [0], [3], [2]],
    hint: 'Gibt es für Lego City nicht original, nur von Fremdherstellern',
  },
  crossover: {
    type: 'crossover',
    name: 'Gleiswechsel (Set 7996)',
    short: 'Gleiswechsel',
    // two parallel tracks 16 studs apart, 48 studs long, with an X of diverging routes
    connectors: [
      { x: 0, y: 0, a: 180 },
      { x: 48, y: 0, a: 0 },
      { x: 0, y: 16, a: 180 },
      { x: 48, y: 16, a: 0 },
    ],
    paths: [
      { from: 0, to: 1, segs: [{ kind: 'line', len: 48 }] },
      { from: 2, to: 3, segs: [{ kind: 'line', len: 48 }] },
      { from: 0, to: 3, segs: [{ kind: 'bezier', dx: 48, dy: 16, dh: 0 }] },
      { from: 2, to: 1, segs: [{ kind: 'bezier', dx: 48, dy: -16, dh: 0 }] },
    ],
    exits: [[1, 3], [0, 2], [3, 1], [2, 0]],
    isSwitch: true,
    pathState: [0, 0, 1, 1],
    hint: 'Set 7996 Train Rail Crossing, 4 Teile, 48 Noppen lang, Gleise 16 Noppen auseinander',
  },
}

export const PIECE_ORDER: PieceType[] = ['straight', 'curve', 'switchL', 'switchR', 'crossover', 'crossing']

export type Pose = { x: number; y: number; rot: number }

export function toWorld(pose: Pose, p: Vec): Vec {
  const c = Math.cos(rad(pose.rot))
  const s = Math.sin(rad(pose.rot))
  return { x: pose.x + p.x * c - p.y * s, y: pose.y + p.x * s + p.y * c }
}

/** Pose so that local connector ci lands on world point `at` facing against outward angle `a`. */
export function poseForAttach(type: PieceType, ci: number, at: Vec, a: number): Pose {
  const c = PIECES[type].connectors[ci]
  const rot = norm(a + 180 - c.a)
  const off = toWorld({ x: 0, y: 0, rot }, c)
  return { x: at.x - off.x, y: at.y - off.y, rot }
}

/** Local sample points of a path (from connector `from`). Cached per type. */
const pathCache = new Map<string, { pts: Vec[]; len: number }>()
export function pathPoints(type: PieceType, pi: number) {
  const key = type + pi
  let v = pathCache.get(key)
  if (!v) {
    const def = PIECES[type]
    const p = def.paths[pi]
    const c = def.connectors[p.from]
    const w = walk({ x: c.x, y: c.y }, c.a + 180, p.segs, 0.5)
    v = { pts: w.pts, len: w.len }
    pathCache.set(key, v)
  }
  return v
}

export function pathIndex(type: PieceType, a: number, b: number) {
  return PIECES[type].paths.findIndex((p) => (p.from === a && p.to === b) || (p.from === b && p.to === a))
}

/** Offset a polyline sideways by d (positive = right). */
export function offsetLine(pts: Vec[], d: number): Vec[] {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)]
    const b = pts[Math.min(pts.length - 1, i + 1)]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const l = Math.hypot(dx, dy) || 1
    return { x: p.x - (dy / l) * d, y: p.y + (dx / l) * d }
  })
}

export const ptsToD = (pts: Vec[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join('')
