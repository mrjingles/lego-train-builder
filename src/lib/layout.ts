import { PIECES, PIECE_ORDER, angDiff, dir, norm, pathIndex, pathPoints, poseForAttach, toWorld, R40, CURVE_DEG, STUD_CM } from './geometry'
import type { PieceType, Vec } from './geometry'

export type Piece = { id: string; type: PieceType; x: number; y: number; rot: number; state?: number }
export type EndRef = { pieceId: string; ci: number }
export type WorldConn = { pieceId: string; ci: number; x: number; y: number; a: number }

export const uid = () => Math.random().toString(36).slice(2, 10)

export function worldConnectors(p: Piece): WorldConn[] {
  return PIECES[p.type].connectors.map((c, ci) => {
    const w = toWorld(p, c)
    return { pieceId: p.id, ci, x: w.x, y: w.y, a: norm(c.a + p.rot) }
  })
}

const MATCH_DIST = 0.9
const MATCH_ANG = 4

export type Graph = {
  conns: WorldConn[]
  partner: Map<string, EndRef>
  open: WorldConn[]
  gaps: { a: WorldConn; b: WorldConn }[]
  byId: Map<string, Piece>
}

export const key = (r: EndRef) => `${r.pieceId}:${r.ci}`

export function buildGraph(pieces: Piece[]): Graph {
  const conns = pieces.flatMap(worldConnectors)
  const grid = new Map<string, WorldConn[]>()
  const cell = (x: number, y: number) => `${Math.floor(x / 4)},${Math.floor(y / 4)}`
  for (const c of conns) {
    const k = cell(c.x, c.y)
    if (!grid.has(k)) grid.set(k, [])
    grid.get(k)!.push(c)
  }
  const near = (c: WorldConn, r: number) => {
    const out: WorldConn[] = []
    const cx = Math.floor(c.x / 4)
    const cy = Math.floor(c.y / 4)
    const span = Math.ceil(r / 4)
    for (let dx = -span; dx <= span; dx++)
      for (let dy = -span; dy <= span; dy++) for (const o of grid.get(`${cx + dx},${cy + dy}`) ?? []) if (o.pieceId !== c.pieceId) out.push(o)
    return out
  }
  const partner = new Map<string, EndRef>()
  for (const c of conns) {
    if (partner.has(key(c))) continue
    for (const o of near(c, MATCH_DIST)) {
      if (partner.has(key(o))) continue
      if (Math.hypot(o.x - c.x, o.y - c.y) < MATCH_DIST && angDiff(o.a, c.a + 180) < MATCH_ANG) {
        partner.set(key(c), { pieceId: o.pieceId, ci: o.ci })
        partner.set(key(o), { pieceId: c.pieceId, ci: c.ci })
        break
      }
    }
  }
  const open = conns.filter((c) => !partner.has(key(c)))
  const gaps: { a: WorldConn; b: WorldConn }[] = []
  const seen = new Set<string>()
  for (const c of open) {
    for (const o of near(c, 8)) {
      if (partner.has(key(o)) || seen.has(key(o))) continue
      if (Math.hypot(o.x - c.x, o.y - c.y) < 8) gaps.push({ a: c, b: o })
    }
    seen.add(key(c))
  }
  return { conns, partner, open, gaps, byId: new Map(pieces.map((p) => [p.id, p])) }
}

export function connWorld(p: Piece, ci: number): WorldConn {
  return worldConnectors(p)[ci]
}

/** Place a new piece of `type` with its connector `ci` attached to an end. */
export function attachPiece(type: PieceType, ci: number, end: { x: number; y: number; a: number }): Piece {
  const pose = poseForAttach(type, ci, end, end.a)
  return { id: uid(), type, ...pose, state: PIECES[type].isSwitch ? 0 : undefined }
}

/** Which connector to continue building from after attaching via ci. */
export function nextEnd(p: Piece, ci: number, g: Graph): EndRef | null {
  const def = PIECES[p.type]
  const prefer = [...(def.exits[ci] ?? []), ...def.connectors.map((_, i) => i)]
  for (const i of prefer) if (i !== ci && !g.partner.has(key({ pieceId: p.id, ci: i }))) return { pieceId: p.id, ci: i }
  return null
}

/** Try to snap a moved piece to the nearest open connector of another piece. */
export function snapPiece(p: Piece, pieces: Piece[]): Piece {
  const others = buildGraph(pieces.filter((o) => o.id !== p.id)).open
  let best: { d: number; ci: number; o: WorldConn } | null = null
  for (const c of worldConnectors(p)) {
    for (const o of others) {
      const d = Math.hypot(o.x - c.x, o.y - c.y)
      if (d < 5 && angDiff(c.a, o.a + 180) < 40 && (!best || d < best.d)) best = { d, ci: c.ci, o }
    }
  }
  if (!best) return p
  return { ...p, ...poseForAttach(p.type, best.ci, best.o, best.o.a) }
}

export function components(pieces: Piece[], g: Graph): string[][] {
  const seen = new Set<string>()
  const out: string[][] = []
  for (const p of pieces) {
    if (seen.has(p.id)) continue
    const comp: string[] = []
    const stack = [p.id]
    seen.add(p.id)
    while (stack.length) {
      const id = stack.pop()!
      comp.push(id)
      const q = g.byId.get(id)!
      PIECES[q.type].connectors.forEach((_, ci) => {
        const pr = g.partner.get(key({ pieceId: id, ci }))
        if (pr && !seen.has(pr.pieceId)) {
          seen.add(pr.pieceId)
          stack.push(pr.pieceId)
        }
      })
    }
    out.push(comp)
  }
  return out
}

/** Ids of all pieces connected to `id` (including itself), without walking through `except`. */
export function sectionOf(id: string, g: Graph, except?: string): Set<string> {
  const seen = new Set([id])
  const stack = [id]
  while (stack.length) {
    const cur = stack.pop()!
    PIECES[g.byId.get(cur)!.type].connectors.forEach((_, ci) => {
      const next = g.partner.get(key({ pieceId: cur, ci }))?.pieceId
      if (next && next !== except && !seen.has(next)) {
        seen.add(next)
        stack.push(next)
      }
    })
  }
  return seen
}

/** Closest distance (studs) between two centre lines before the pieces physically collide. */
const COLLIDE_DIST = 7

/** Ids of pieces that lie on top of another piece they are not joined to. */
export function overlappingPieces(pieces: Piece[], g: Graph): Set<string> {
  const joined = new Map(pieces.map((p) => [p.id, new Set([p.id])]))
  for (const [k, ref] of g.partner) joined.get(k.slice(0, k.lastIndexOf(':')))!.add(ref.pieceId)
  // a small gap between two ends is reported as a gap, not as a collision
  for (const { a, b } of g.gaps) {
    joined.get(a.pieceId)!.add(b.pieceId)
    joined.get(b.pieceId)!.add(a.pieceId)
  }
  const C = 8
  const grid = new Map<string, { id: string; x: number; y: number }[]>()
  for (const p of pieces)
    for (let pi = 0; pi < PIECES[p.type].paths.length; pi++)
      for (const q of pathPoints(p.type, pi).pts) {
        const w = toWorld(p, q)
        const k = `${Math.floor(w.x / C)},${Math.floor(w.y / C)}`
        if (!grid.has(k)) grid.set(k, [])
        grid.get(k)!.push({ id: p.id, ...w })
      }
  const hit = new Set<string>()
  for (const [k, list] of grid) {
    const [cx, cy] = k.split(',').map(Number)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const b of grid.get(`${cx + dx},${cy + dy}`) ?? [])
          for (const a of list) {
            if (joined.get(a.id)!.has(b.id) || (hit.has(a.id) && hit.has(b.id))) continue
            if (Math.hypot(a.x - b.x, a.y - b.y) < COLLIDE_DIST) {
              hit.add(a.id)
              hit.add(b.id)
            }
          }
  }
  return hit
}

// ---------- Editing ----------

/**
 * Turn a piece around in place: attach it by its next connector to the end it already hangs on.
 * Track that only hangs on this piece moves along, so nothing comes apart.
 */
export function flipPiece(pieces: Piece[], g: Graph, id: string): Piece[] | null {
  const p = g.byId.get(id)
  if (!p || p.type === 'straight') return null
  const conns = PIECES[p.type].connectors
  const linked = conns.map((_, ci) => g.partner.get(key({ pieceId: id, ci })))
  // hold on to the earliest-placed neighbour: that is the side the user built from
  const order = new Map(pieces.map((q, i) => [q.id, i]))
  let ci = 0
  linked.forEach((l, i) => {
    if (l && (!linked[ci] || order.get(l.pieceId)! < order.get(linked[ci]!.pieceId)!)) ci = i
  })
  const anchor = linked[ci]
  const own = connWorld(p, ci)
  const end = anchor ? connWorld(g.byId.get(anchor.pieceId)!, anchor.ci) : { x: own.x, y: own.y, a: own.a + 180 }
  const nci = (ci + 1) % conns.length
  const flipped: Piece = { ...p, ...poseForAttach(p.type, nci, end, end.a) }
  const fixed = anchor ? sectionOf(anchor.pieceId, g, id) : new Set<string>()

  const oldExits = conns.map((_, i) => i).filter((i) => i !== ci)
  const newExits = conns.map((_, i) => i).filter((i) => i !== nci)
  const moved = new Map<string, Piece>([[id, flipped]])
  oldExits.forEach((o, n) => {
    const l = linked[o]
    if (!l || fixed.has(l.pieceId) || moved.has(l.pieceId)) return
    const from = connWorld(p, o)
    const to = connWorld(flipped, newExits[n])
    for (const m of sectionOf(l.pieceId, g, id)) moved.set(m, movePiece(g.byId.get(m)!, from, to, to.a - from.a))
  })
  return pieces.map((q) => moved.get(q.id) ?? q)
}

/** Rigid motion that carries point `from` to `to` and turns by `deg`. */
function movePiece(p: Piece, from: Vec, to: Vec, deg: number): Piece {
  const o = toWorld({ x: to.x, y: to.y, rot: deg }, { x: p.x - from.x, y: p.y - from.y })
  return { ...p, x: o.x, y: o.y, rot: norm(p.rot + deg) }
}

/** Rotate the whole connected section a piece belongs to around the section's centre. */
export function rotateSection(pieces: Piece[], g: Graph, id: string, deg = CURVE_DEG): Piece[] {
  const ids = sectionOf(id, g)
  const b = bounds(pieces.filter((p) => ids.has(p.id)))
  const c = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 }
  return pieces.map((p) => (ids.has(p.id) ? movePiece(p, c, c, deg) : p))
}

/** Shift the whole track so that it sits in the middle of the room. */
export function centerInRoom(pieces: Piece[], w: number, h: number): Piece[] {
  if (!pieces.length) return pieces
  const b = bounds(pieces)
  const dx = (w - b.minX - b.maxX) / 2
  const dy = (h - b.minY - b.maxY) / 2
  return pieces.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }))
}

// ---------- Routes ----------

export type Step = { pieceId: string; enter: number; exit: number }
export type Route = {
  key: string
  steps: Step[]
  loop: boolean
  lengthCm: number
  switchStates: Record<string, number>
}

function exitFor(p: Piece, enter: number): number | null {
  const opts = PIECES[p.type].exits[enter]
  if (!opts || !opts.length) return null
  if (opts.length > 1) return opts[p.state ?? 0] ?? opts[0]
  return opts[0]
}

function walkRoute(pieces: Map<string, Piece>, g: Graph, start: EndRef): Route | null {
  const seen = new Map<string, number>()
  const steps: Step[] = []
  let cur: EndRef | null = start
  let loop = false
  while (cur) {
    const k = key(cur)
    if (seen.has(k)) {
      steps.splice(0, seen.get(k)!)
      loop = true
      break
    }
    seen.set(k, steps.length)
    const p: Piece = pieces.get(cur.pieceId)!
    const ex = exitFor(p, cur.ci)
    if (ex == null) break
    steps.push({ pieceId: p.id, enter: cur.ci, exit: ex })
    cur = g.partner.get(key({ pieceId: p.id, ci: ex })) ?? null
    if (steps.length > 5000) break
  }
  if (!steps.length) return null
  const edgeKeys = [...new Set(steps.map((s) => `${s.pieceId}:${Math.min(s.enter, s.exit)}-${Math.max(s.enter, s.exit)}`))].sort()
  let len = 0
  const switchStates: Record<string, number> = {}
  for (const s of steps) {
    const p = pieces.get(s.pieceId)!
    len += pathPoints(p.type, pathIndex(p.type, s.enter, s.exit)).len
    if ((PIECES[p.type].exits[s.enter]?.length ?? 0) > 1) switchStates[p.id] = p.state ?? 0
  }
  return { key: edgeKeys.join('|'), steps, loop, lengthCm: len * STUD_CM, switchStates }
}

/** Enumerate distinct routes created by all switch combinations. */
export function findRoutes(pieces: Piece[], g: Graph): { routes: Route[]; truncated: boolean } {
  if (!pieces.length) return { routes: [], truncated: false }
  const switches = pieces.filter((p) => PIECES[p.type].isSwitch)
  const comps = components(pieces, g)
  const maxBits = 8
  const truncated = switches.length > maxBits
  const n = Math.min(switches.length, maxBits)
  const found = new Map<string, Route>()
  for (let mask = 0; mask < 1 << n; mask++) {
    const states = new Map<string, number>()
    switches.forEach((s, i) => states.set(s.id, i < n ? (mask >> i) & 1 : s.state ?? 0))
    const map = new Map(pieces.map((p) => [p.id, states.has(p.id) ? { ...p, state: states.get(p.id) } : p]))
    for (const comp of comps) {
      const starts = comp.filter((id, i) => i === 0 || PIECES[map.get(id)!.type].isSwitch)
      for (const id of starts) {
        const p = map.get(id)!
        for (let ci = 0; ci < PIECES[p.type].connectors.length; ci++) {
          const r = walkRoute(map, g, { pieceId: id, ci })
          if (r && !found.has(r.key)) found.set(r.key, r)
        }
      }
    }
  }
  // Drop routes that are strict subsets of others (non-loop fragments), keep loops & dead ends
  let routes = [...found.values()]
  const sets = routes.map((r) => new Set(r.key.split('|')))
  routes = routes.filter((r, i) => {
    if (r.loop) {
      // remove duplicates of same loop with different direction (same key already deduped)
      return true
    }
    // dead-end path: keep only if not contained in another route
    return !routes.some((_o, j) => j !== i && sets[j].size > sets[i].size && [...sets[i]].every((k) => sets[j].has(k)))
  })
  // one entry per dead end: keep the shortest way into each siding
  const byEnd = new Map<string, Route>()
  for (const r of routes.filter((x) => !x.loop)) {
    const last = r.steps[r.steps.length - 1]
    const k = `${last.pieceId}:${last.exit}`
    const cur = byEnd.get(k)
    if (!cur || r.steps.length < cur.steps.length) byEnd.set(k, r)
  }
  routes = [...routes.filter((x) => x.loop), ...byEnd.values()]
  routes.sort((a, b) => Number(b.loop) - Number(a.loop) || b.lengthCm - a.lengthCm)
  return { routes, truncated }
}

export function routePoints(r: Route, byId: Map<string, Piece>): Vec[] {
  const out: Vec[] = []
  for (const s of r.steps) {
    const p = byId.get(s.pieceId)
    if (!p) continue
    const pi = pathIndex(p.type, s.enter, s.exit)
    let pts = pathPoints(p.type, pi).pts
    if (PIECES[p.type].paths[pi].from !== s.enter) pts = [...pts].reverse()
    for (const q of pts) out.push(toWorld(p, q))
  }
  return out
}

// ---------- Bill of materials ----------

export type Inventory = Record<PieceType, number>
export const emptyInventory = (): Inventory => Object.fromEntries(PIECE_ORDER.map((t) => [t, 0])) as Inventory

export function countPieces(pieces: Piece[]): Inventory {
  const c = emptyInventory()
  for (const p of pieces) c[p.type]++
  return c
}

export function trackLengthCm(pieces: Piece[]) {
  let l = 0
  for (const p of pieces) l += pathPoints(p.type, 0).len
  return l * STUD_CM
}

// ---------- Auto close ----------

type Move = 'S' | 'L' | 'R'
type Node = { x: number; y: number; h: number; moves: Move[]; f: number }

function applyMove(n: { x: number; y: number; h: number }, m: Move) {
  if (m === 'S') {
    const d = dir(n.h)
    return { x: n.x + d.x * 16, y: n.y + d.y * 16, h: n.h }
  }
  const s = m === 'R' ? 1 : -1
  const c = { x: n.x + R40 * dir(n.h + s * 90).x, y: n.y + R40 * dir(n.h + s * 90).y }
  const a = n.h - s * 90 + s * CURVE_DEG
  return { x: c.x + R40 * dir(a).x, y: c.y + R40 * dir(a).y, h: norm(n.h + s * CURVE_DEG) }
}

/**
 * Length of the shortest path between two poses that never bends tighter than R40 (Dubins path).
 * No track made of straights and curves can be shorter, which makes it a good search heuristic.
 */
function dubins(a: { x: number; y: number; h: number }, b: { x: number; y: number; h: number }): number {
  const rad = Math.PI / 180
  const mod = (v: number) => {
    const m = ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
    // a turn of just under 360° is really a tiny misfit the other way, which real track absorbs
    return m > 2 * Math.PI - 0.04 ? 0 : m
  }
  const d = Math.hypot(b.x - a.x, b.y - a.y) / R40
  const th = Math.atan2(b.y - a.y, b.x - a.x)
  const al = mod(a.h * rad - th)
  const be = mod(b.h * rad - th)
  const sa = Math.sin(al), sb = Math.sin(be), ca = Math.cos(al), cb = Math.cos(be), cab = Math.cos(al - be)
  let best = Infinity
  const lsl = 2 + d * d - 2 * cab + 2 * d * (sa - sb)
  if (lsl > -0.05) {
    const t = Math.atan2(cb - ca, d + sa - sb)
    best = Math.min(best, mod(t - al) + Math.sqrt(Math.max(0, lsl)) + mod(be - t))
  }
  const rsr = 2 + d * d - 2 * cab + 2 * d * (sb - sa)
  if (rsr > -0.05) {
    const t = Math.atan2(ca - cb, d - sa + sb)
    best = Math.min(best, mod(al - t) + Math.sqrt(Math.max(0, rsr)) + mod(t - be))
  }
  const lsr = d * d - 2 + 2 * cab + 2 * d * (sa + sb)
  if (lsr > -0.05) {
    const p = Math.sqrt(Math.max(0, lsr))
    const t = Math.atan2(-ca - cb, d + sa + sb) - Math.atan2(-2, p)
    best = Math.min(best, mod(t - al) + p + mod(t - be))
  }
  const rsl = d * d - 2 + 2 * cab - 2 * d * (sa + sb)
  if (rsl > -0.05) {
    const p = Math.sqrt(Math.max(0, rsl))
    const t = Math.atan2(ca + cb, d - sa - sb) - Math.atan2(2, p)
    best = Math.min(best, mod(al - t) + p + mod(be - t))
  }
  const rlr = (6 - d * d + 2 * cab + 2 * d * (sa - sb)) / 8
  if (Math.abs(rlr) <= 1) {
    const p = mod(2 * Math.PI - Math.acos(rlr))
    const t = mod(al - Math.atan2(ca - cb, d - sa + sb) + p / 2)
    best = Math.min(best, t + p + mod(al - be - t + p))
  }
  const lrl = (6 - d * d + 2 * cab + 2 * d * (sb - sa)) / 8
  if (Math.abs(lrl) <= 1) {
    const p = mod(2 * Math.PI - Math.acos(lrl))
    const t = mod(-al - Math.atan2(ca - cb, d + sa - sb) + p / 2)
    best = Math.min(best, t + p + mod(be - al - t + p))
  }
  return best * R40
}

/**
 * Find the shortest sequence of straights and curves from `from` (an open end, heading outward)
 * to any of the `targets` (open ends). A* search with admissible heuristic.
 */
export function autoClose(
  from: WorldConn,
  targets: WorldConn[],
  avail: { straight: number; curve: number } | null,
  obstacles: Piece[] = [],
  room: { w: number; h: number } | null = null,
  maxExpand = 120000,
): { moves: Move[]; target: WorldConn } | null {
  if (!targets.length) return null
  // occupancy grid of existing track centre lines
  const occ = new Set<string>()
  const C = 4
  for (const p of obstacles)
    for (let pi = 0; pi < PIECES[p.type].paths.length; pi++)
      for (const q of pathPoints(p.type, pi).pts) {
        const w = toWorld(p, q)
        occ.add(`${Math.floor(w.x / C)},${Math.floor(w.y / C)}`)
      }
  const free = (pt: Vec) => {
    if (Math.hypot(pt.x - from.x, pt.y - from.y) < 9) return true
    for (const t of targets) if (Math.hypot(pt.x - t.x, pt.y - t.y) < 9) return true
    if (room && (pt.x < 4 || pt.y < 4 || pt.x > room.w - 4 || pt.y > room.h - 4)) return false
    const cx = Math.floor(pt.x / C)
    const cy = Math.floor(pt.y / C)
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (occ.has(`${cx + dx},${cy + dy}`)) return false
    return true
  }
  // Checking each node against its own path would be costly, so a finished proposal is checked as a whole.
  const before = overlappingPieces(obstacles, buildGraph(obstacles)).size
  const collides = (moves: Move[]) => {
    const all = [...obstacles, ...movesToPieces(from, moves)]
    return overlappingPieces(all, buildGraph(all)).size > before
  }
  const goalH = (t: WorldConn) => norm(t.a + 180)
  const hFn = (n: { x: number; y: number; h: number }) => {
    let best = Infinity
    for (const t of targets) {
      const d = Math.hypot(t.x - n.x, t.y - n.y)
      const turns = angDiff(n.h, goalH(t)) / CURVE_DEG
      let h = Math.max(Math.ceil((d - 1) / 16), Math.ceil(turns - 0.1))
      // close to the target the allowed misfit matters more than the exact path
      if (d > 24) h = Math.max(h, Math.ceil((dubins(n, { x: t.x, y: t.y, h: goalH(t) }) - 4) / 16))
      best = Math.min(best, h)
    }
    return best
  }
  const heap: Node[] = []
  const push = (n: Node) => {
    heap.push(n)
    let i = heap.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (heap[p].f <= heap[i].f) break
      ;[heap[p], heap[i]] = [heap[i], heap[p]]
      i = p
    }
  }
  const pop = () => {
    const top = heap[0]
    const last = heap.pop()!
    if (heap.length) {
      heap[0] = last
      let i = 0
      for (;;) {
        const l = 2 * i + 1
        const r = l + 1
        let m = i
        if (l < heap.length && heap[l].f < heap[m].f) m = l
        if (r < heap.length && heap[r].f < heap[m].f) m = r
        if (m === i) break
        ;[heap[m], heap[i]] = [heap[i], heap[m]]
        i = m
      }
    }
    return top
  }
  const start = { x: from.x, y: from.y, h: from.a }
  push({ ...start, moves: [], f: hFn(start) })
  const seen = new Set<string>()
  let expanded = 0
  while (heap.length && expanded < maxExpand) {
    const n = pop()
    if (n.moves.length) {
      for (const t of targets) {
        if (Math.hypot(t.x - n.x, t.y - n.y) < 0.9 && angDiff(n.h, goalH(t)) < 2 && !collides(n.moves)) return { moves: n.moves, target: t }
      }
    }
    const k = `${Math.round(n.x * 2)},${Math.round(n.y * 2)},${Math.round(n.h * 4)}`
    if (seen.has(k)) continue
    seen.add(k)
    expanded++
    if (n.moves.length >= 40) continue
    const usedS = n.moves.filter((m) => m === 'S').length
    const usedC = n.moves.length - usedS
    for (const m of ['S', 'L', 'R'] as Move[]) {
      if (avail) {
        if (m === 'S' && usedS >= avail.straight) continue
        if (m !== 'S' && usedC >= avail.curve) continue
      }
      const nx = applyMove(n, m)
      const mid = m === 'S' ? { x: (n.x + nx.x) / 2, y: (n.y + nx.y) / 2 } : applyHalf(n, m)
      if (!free(mid) || !free(nx)) continue
      const moves = [...n.moves, m]
      push({ ...nx, moves, f: moves.length + hFn(nx) })
    }
  }
  return null
}

function applyHalf(n: { x: number; y: number; h: number }, m: Move): Vec {
  const s = m === 'R' ? 1 : -1
  const c = { x: n.x + R40 * dir(n.h + s * 90).x, y: n.y + R40 * dir(n.h + s * 90).y }
  const a = n.h - s * 90 + (s * CURVE_DEG) / 2
  return { x: c.x + R40 * dir(a).x, y: c.y + R40 * dir(a).y }
}

/** Turn a move list into concrete pieces starting at an open end. */
export function movesToPieces(from: WorldConn, moves: Move[]): Piece[] {
  const out: Piece[] = []
  let end: { x: number; y: number; a: number } = from
  for (const m of moves) {
    const type: PieceType = m === 'S' ? 'straight' : 'curve'
    const ci = m === 'L' ? 1 : 0
    const p = attachPiece(type, ci, end)
    out.push(p)
    end = worldConnectors(p)[1 - ci]
  }
  return out
}

/** Which pieces lie (partly) outside the room rectangle. */
export function outsideRoom(pieces: Piece[], w: number, h: number): Set<string> {
  const s = new Set<string>()
  for (const p of pieces) {
    const def = PIECES[p.type]
    outer: for (let pi = 0; pi < def.paths.length; pi++) {
      for (const q of pathPoints(p.type, pi).pts) {
        const wq = toWorld(p, q)
        if (wq.x < 4 || wq.y < 4 || wq.x > w - 4 || wq.y > h - 4) {
          s.add(p.id)
          break outer
        }
      }
    }
  }
  return s
}

export function bounds(pieces: Piece[]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const p of pieces) {
    for (let pi = 0; pi < PIECES[p.type].paths.length; pi++)
      for (const q of pathPoints(p.type, pi).pts) {
        const w = toWorld(p, q)
        minX = Math.min(minX, w.x); minY = Math.min(minY, w.y); maxX = Math.max(maxX, w.x); maxY = Math.max(maxY, w.y)
      }
  }
  return { minX, minY, maxX, maxY }
}
