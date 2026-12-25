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
      // only ends that look at each other are a gap; anything else is an overlap or simply close by
      if (Math.hypot(o.x - c.x, o.y - c.y) < 8 && angDiff(o.a, c.a + 180) < 40) gaps.push({ a: c, b: o })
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

/** How well a moving end matches a resting one: a joint, or in line with it at a whole number of straights. */
type Snap = { from: WorldConn; to: { x: number; y: number; a: number }; joint: WorldConn; score: number }

/**
 * Snap moved pieces (as one rigid group) to the rest of the track. An end within `radius` studs of an open
 * end is joined to it. Otherwise an end facing an open end is lined up with it, a whole number of straights
 * away, so that the hole can be filled exactly.
 */
export function snapGroup(moving: Piece[], rest: Piece[], radius = 5): { pieces: Piece[]; joint: WorldConn | null } {
  if (!moving.length || !rest.length) return { pieces: moving, joint: null }
  const targets = buildGraph(rest).open
  const ends = buildGraph(moving).open
  let best: Snap | null = null
  for (const c of ends)
    for (const o of targets) {
      const d = Math.hypot(o.x - c.x, o.y - c.y)
      const turn = angDiff(c.a, o.a + 180)
      if (d >= radius * 1.6 || turn >= 40) continue
      // a piece that fills a hole joins at both ends: prefer that over the end that happens to be nearer
      const to = { x: o.x, y: o.y, a: o.a + 180 }
      const joints = ends.filter((e) => {
        const m = toWorld({ x: to.x, y: to.y, rot: to.a - c.a }, { x: e.x - c.x, y: e.y - c.y })
        return targets.some((t) => Math.hypot(t.x - m.x, t.y - m.y) < MATCH_DIST && angDiff(t.a + 180, e.a + to.a - c.a) < MATCH_ANG)
      }).length
      if (d >= radius && joints < 2) continue
      const score = d + turn * 0.1 - 10 * joints
      if (!best || score < best.score) best = { from: c, to, joint: o, score }
    }
  if (!best)
    for (const c of ends)
      for (const o of targets) {
        if (angDiff(c.a, o.a + 180) > 1) continue
        const u = dir(o.a)
        const along = (c.x - o.x) * u.x + (c.y - o.y) * u.y
        const side = Math.abs(-(c.x - o.x) * u.y + (c.y - o.y) * u.x)
        const whole = Math.round(along / 16) * 16
        if (whole < 16 || whole > 320 || side >= radius) continue
        const score = side + Math.abs(along - whole) + whole / 100
        if (Math.abs(along - whole) < radius && (!best || score < best.score))
          best = { from: c, to: { x: o.x + u.x * whole, y: o.y + u.y * whole, a: c.a }, joint: o, score }
      }
  if (!best) return { pieces: moving, joint: null }
  const { from, to, joint } = best
  return { pieces: moving.map((p) => movePiece(p, from, to, to.a - from.a)), joint }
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
  const gapAt = new Map<string, Vec[]>()
  for (const { a, b } of g.gaps)
    for (const k of [`${a.pieceId}|${b.pieceId}`, `${b.pieceId}|${a.pieceId}`]) gapAt.set(k, [...(gapAt.get(k) ?? []), { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }])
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
              if (gapAt.get(`${a.id}|${b.id}`)?.some((m) => Math.hypot(m.x - a.x, m.y - a.y) < 12)) continue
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
  // try the other ways round in turn, but prefer one that keeps every joint (a switch inside a loop)
  let best: Piece[] | null = null
  let bestOpen = Infinity
  for (let k = 1; k < conns.length; k++) {
    const nci = (ci + k) % conns.length
    const flipped: Piece = { ...p, ...poseForAttach(p.type, nci, end, end.a) }
    const all = reattach(pieces, g, p, ci, [flipped], conns.map((_, i) => i).filter((i) => i !== nci).map((i) => connWorld(flipped, i)))
    const open = buildGraph(all).open.length
    if (open < bestOpen) [best, bestOpen] = [all, open]
  }
  return best
}

/**
 * Put `next` in the place of `p`. `p` hangs on its connector `ci`; track that only hangs on its other
 * connectors is carried along to `exits`, in order.
 */
function reattach(pieces: Piece[], g: Graph, p: Piece, ci: number, next: Piece[], exits: WorldConn[], without: Set<string> = new Set()): Piece[] {
  const anchor = g.partner.get(key({ pieceId: p.id, ci }))
  const fixed = anchor ? sectionOf(anchor.pieceId, g, p.id) : new Set<string>()
  const moved = new Map<string, Piece>()
  PIECES[p.type].connectors.map((_, i) => i).filter((i) => i !== ci).forEach((o, n) => {
    const l = g.partner.get(key({ pieceId: p.id, ci: o }))
    if (!l || !exits[n] || fixed.has(l.pieceId) || moved.has(l.pieceId)) return
    const from = connWorld(p, o)
    for (const m of sectionOf(l.pieceId, g, p.id)) moved.set(m, movePiece(g.byId.get(m)!, from, exits[n], exits[n].a - from.a))
  })
  return pieces.flatMap((q) => (q.id === p.id ? next : without.has(q.id) ? [] : [moved.get(q.id) ?? q]))
}

/** Length of the straight way through a piece, or 0 if it has none. */
const straightLen = (t: PieceType) => (t === 'curve' ? 0 : pathPoints(t, 0).len)

/**
 * Swap a piece for another type. A longer piece also takes the place of the straights next to it, so that
 * e.g. a switch fits into a finished oval; a shorter one is topped up with straights.
 */
export function replacePiece(pieces: Piece[], g: Graph, id: string, type: PieceType, ci: number): { pieces: Piece[]; id: string } | null {
  const p = g.byId.get(id)
  if (!p) return null
  const order = new Map(pieces.map((q, i) => [q.id, i]))
  const link = (i: number) => g.partner.get(key({ pieceId: id, ci: i }))
  const through = straightLen(p.type) > 0
  // hold on to the neighbour that was there first
  const sides = PIECES[p.type].connectors.map((_, i) => i).filter((i) => link(i) && (!through || i < 2))
  const hold = sides.sort((a, b) => order.get(link(a)!.pieceId)! - order.get(link(b)!.pieceId)!)[0] ?? 0
  const gone = new Set<string>()
  let start = connWorld(p, hold)
  let total = straightLen(p.type)
  let last: { p: Piece; ci: number } = { p, ci: 1 - hold }
  const need = straightLen(type)
  if (through && need > total) {
    const grow = (from: { p: Piece; ci: number }, onStep: (q: Piece, far: number) => void) => {
      let cur = from
      while (total < need) {
        const n = g.partner.get(key({ pieceId: cur.p.id, ci: cur.ci }))
        const q = n && g.byId.get(n.pieceId)
        if (!q || q.type !== 'straight' || gone.has(q.id) || q.id === id) return
        gone.add(q.id)
        total += 16
        cur = { p: q, ci: 1 - n.ci }
        onStep(q, cur.ci)
      }
    }
    grow(last, (q, far) => { last = { p: q, ci: far } })
    if (total < need && g.partner.has(key({ pieceId: last.p.id, ci: last.ci }))) grow({ p, ci: hold }, (q, far) => { start = connWorld(q, far) })
  }
  const end = { x: start.x, y: start.y, a: start.a + 180 }
  const fresh = attachPiece(type, ci, end)
  const next = [fresh]
  let out = connWorld(fresh, PIECES[type].exits[ci][0])
  if (through && need) for (let l = need; l + 15 < total; l += 16) {
    const s = attachPiece('straight', 0, out)
    next.push(s)
    out = connWorld(s, 1)
  }
  // carry along what hung on the far side
  const farLink = g.partner.get(key({ pieceId: last.p.id, ci: last.ci }))
  const cut = pieces.filter((q) => q.id !== id && !gone.has(q.id))
  let result = cut
  if (farLink) {
    const cg = buildGraph(cut)
    const from = connWorld(last.p, last.ci)
    const far = sectionOf(farLink.pieceId, cg)
    const near = cut.some((q) => far.has(q.id) && worldConnectors(q).some((c) => Math.hypot(c.x - start.x, c.y - start.y) < MATCH_DIST))
    if (!near) result = cut.map((q) => (far.has(q.id) ? movePiece(q, from, out, out.a - from.a) : q))
  }
  const at = Math.min(order.get(id)!, result.length)
  return { pieces: [...result.slice(0, at), ...next, ...result.slice(at)], id: fresh.id }
}

/**
 * Lengthen the track by one straight next to a piece. In a loop the opposite side (and any parallel
 * tracks) get one too, so everything stays joined. Finds the fewest straights with a minimum cut:
 * joints in the direction of the straight can be pulled apart, all others are rigid.
 */
export function insertStraight(pieces: Piece[], g: Graph, id: string): { pieces: Piece[]; added: Piece[] } | null {
  const joints: { rear: WorldConn; front: WorldConn }[] = []
  const options = g.conns.filter((c) => c.pieceId === id && g.partner.has(key(c)))
  let best: { pieces: Piece[]; added: Piece[] } | null = null
  const conn = new Map(g.conns.map((c) => [key(c), c]))
  for (const start of options) {
    joints.length = 0
    const cap = new Map<string, Map<string, number>>()
    const add = (a: string, b: string, n: number) => {
      if (!cap.has(a)) cap.set(a, new Map())
      cap.get(a)!.set(b, (cap.get(a)!.get(b) ?? 0) + n)
    }
    for (const c of g.conns) {
      const o = g.partner.get(key(c))
      if (!o) continue
      if (angDiff(c.a, start.a) < 1) {
        joints.push({ rear: c, front: conn.get(key(o))! })
        add(c.pieceId, o.pieceId, 1)
        add(o.pieceId, c.pieceId, Infinity)
      } else if (angDiff(c.a, start.a + 180) >= 1) add(c.pieceId, o.pieceId, Infinity)
    }
    const sink = g.partner.get(key(start))!.pieceId
    const reach = () => {
      const prev = new Map<string, string>([[id, '']])
      const queue = [id]
      for (const a of queue) for (const [b, n] of cap.get(a) ?? []) if (n > 0 && !prev.has(b)) { prev.set(b, a); queue.push(b) }
      return prev
    }
    let flow = 0
    let prev = reach()
    while (prev.has(sink) && flow <= 40) {
      let bottleneck = Infinity
      for (let b = sink; b !== id; b = prev.get(b)!) bottleneck = Math.min(bottleneck, cap.get(prev.get(b)!)!.get(b)!)
      if (bottleneck === Infinity) { flow = Infinity; break }
      for (let b = sink; b !== id; b = prev.get(b)!) { add(prev.get(b)!, b, -bottleneck); add(b, prev.get(b)!, bottleneck) }
      flow += bottleneck
      prev = reach()
    }
    if (flow > 40 || (best && best.added.length <= flow)) continue
    const v = dir(start.a)
    const added = joints.filter((j) => prev.has(j.rear.pieceId) && !prev.has(j.front.pieceId)).map((j) => attachPiece('straight', 0, j.rear))
    best = { pieces: [...pieces.map((p) => (prev.has(p.id) ? p : { ...p, x: p.x + v.x * 16, y: p.y + v.y * 16 })), ...added], added }
  }
  return best
}

/** Rigid motion that carries point `from` to `to` and turns by `deg`. */
function movePiece(p: Piece, from: Vec, to: Vec, deg: number): Piece {
  const o = toWorld({ x: to.x, y: to.y, rot: deg }, { x: p.x - from.x, y: p.y - from.y })
  return { ...p, x: o.x, y: o.y, rot: norm(p.rot + deg) }
}

/** Rotate the whole connected section a piece belongs to around the section's centre. */
export const rotateSection = (pieces: Piece[], g: Graph, id: string, deg = CURVE_DEG) => rotatePieces(pieces, sectionOf(id, g), deg)

/** Rotate some pieces together around their common centre. */
export function rotatePieces(pieces: Piece[], ids: Set<string>, deg = CURVE_DEG): Piece[] {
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

/** Shift the track just far enough to lie inside the room. Null if it doesn't fit or already does. */
export function nudgeIntoRoom(pieces: Piece[], w: number, h: number): Piece[] | null {
  if (!pieces.length) return null
  const b = bounds(pieces)
  const m = 4.5
  if (b.maxX - b.minX > w - 2 * m || b.maxY - b.minY > h - 2 * m) return null
  const push = (lo: number, hi: number, size: number) => (lo < m ? m - lo : hi > size - m ? size - m - hi : 0)
  const dx = push(b.minX, b.maxX, w)
  const dy = push(b.minY, b.maxY, h)
  return dx || dy ? pieces.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })) : null
}

// ---------- Routes ----------

export type Step = { pieceId: string; enter: number; exit: number }
export type Route = {
  key: string
  steps: Step[]
  loop: boolean
  lengthCm: number
  /** Position of every switch on the way, also of those entered from behind. */
  switchStates: Record<string, number>
  /** A switch is needed in both positions, so it has to be thrown on the way (reversing loop). */
  throws: boolean
}

function makeRoute(steps: Step[], loop: boolean, byId: Map<string, Piece>): Route {
  const edges = [...new Set(steps.map((s) => `${s.pieceId}:${Math.min(s.enter, s.exit)}-${Math.max(s.enter, s.exit)}`))].sort()
  let len = 0
  let throws = false
  const switchStates: Record<string, number> = {}
  for (const s of steps) {
    const p = byId.get(s.pieceId)!
    const pi = pathIndex(p.type, s.enter, s.exit)
    len += pathPoints(p.type, pi).len
    const st = PIECES[p.type].pathState?.[pi]
    if (st == null) continue
    if (p.id in switchStates && switchStates[p.id] !== st) throws = true
    else switchStates[p.id] = st
  }
  return { key: edges.join('|'), steps, loop, lengthCm: len * STUD_CM, switchStates, throws }
}

const MAX_WALKS = 4000
const MAX_ROUTES = 60

/** All distinct ways a train can take, branching at every switch it meets from the front. */
export function findRoutes(pieces: Piece[], g: Graph): { routes: Route[]; truncated: boolean } {
  const found = new Map<string, Route>()
  let walks = 0
  let truncated = false
  const walk = (start: EndRef) => {
    // each branch: the way so far and the choice made at each switch
    const stack: { cur: EndRef | null; steps: Step[]; seen: Map<string, number>; choice: Map<string, number> }[] = [
      { cur: start, steps: [], seen: new Map(), choice: new Map() },
    ]
    while (stack.length) {
      const b = stack.pop()!
      if (++walks > MAX_WALKS) {
        truncated = true
        return
      }
      let loop = false
      while (b.cur) {
        const k = key(b.cur)
        if (b.seen.has(k)) {
          b.steps = b.steps.slice(b.seen.get(k)!)
          loop = true
          break
        }
        b.seen.set(k, b.steps.length)
        const { pieceId, ci } = b.cur
        const opts = PIECES[g.byId.get(pieceId)!.type].exits[ci]
        let n = 0
        if (opts.length > 1) {
          if (!b.choice.has(k)) {
            const other = { pieceId, enter: ci, exit: opts[1] }
            stack.push({ cur: g.partner.get(key({ pieceId, ci: opts[1] })) ?? null, steps: [...b.steps, other], seen: new Map(b.seen), choice: new Map(b.choice).set(k, 1) })
            b.choice.set(k, 0)
          }
          n = b.choice.get(k)!
        }
        b.steps.push({ pieceId, enter: ci, exit: opts[n] })
        b.cur = g.partner.get(key({ pieceId, ci: opts[n] })) ?? null
      }
      if (!b.steps.length) continue
      const r = makeRoute(b.steps, loop, g.byId)
      if (!found.has(r.key)) found.set(r.key, r)
    }
  }
  // every way starts at an open end, passes a switch, or is a plain loop
  const reached = new Set<string>()
  for (const comp of components(pieces, g)) {
    const starts = comp.flatMap((id) => {
      const p = g.byId.get(id)!
      return PIECES[p.type].connectors.map((_, ci) => ({ pieceId: id, ci })).filter((e) => PIECES[p.type].isSwitch || !g.partner.has(key(e)))
    })
    for (const e of starts.length ? starts : comp.flatMap((id) => PIECES[g.byId.get(id)!.type].connectors.map((_, ci) => ({ pieceId: id, ci })))) {
      // in a plain loop one lap finds everything
      if (!starts.length && reached.has(e.pieceId + (e.ci >> 1))) continue
      walk(e)
      if (!starts.length) for (const r of found.values()) for (const s of r.steps) reached.add(s.pieceId + (s.enter >> 1))
    }
  }
  const all = [...found.values()]
  // one entry per dead end: keep the longest way there that isn't just part of another one
  const sets = new Map(all.map((r) => [r, new Set(r.key.split('|'))]))
  const ends = all.filter((r) => !r.loop)
  const whole = ends.filter((r) => !all.some((o) => o !== r && sets.get(o)!.size > sets.get(r)!.size && r.steps.length <= o.steps.length && [...sets.get(r)!].every((k) => sets.get(o)!.has(k))))
  const byEnd = new Map<string, Route>()
  for (const r of whole) {
    const last = r.steps.at(-1)!
    const k = `${last.pieceId}:${last.exit}`
    const cur = byEnd.get(k)
    if (!cur || r.steps.length < cur.steps.length) byEnd.set(k, r)
  }
  const routes = [...all.filter((r) => r.loop), ...byEnd.values()]
  routes.sort((a, b) => Number(b.loop) - Number(a.loop) || b.lengthCm - a.lengthCm)
  return { routes: routes.slice(0, MAX_ROUTES), truncated: truncated || routes.length > MAX_ROUTES }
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
  // Large ovals are too deep for the search, but follow a simple pattern
  const simple = closeByPattern(from, targets, avail, (moves) => {
    let n = { x: from.x, y: from.y, h: from.a }
    for (const m of moves) {
      const nx = applyMove(n, m)
      if (!free(m === 'S' ? { x: (n.x + nx.x) / 2, y: (n.y + nx.y) / 2 } : applyHalf(n, m)) || !free(nx)) return false
      n = nx
    }
    return !collides(moves)
  })
  if (simple && simple.moves.length > 24) return simple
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
  return simple
}

/** Straights, a bend, straights, a bend, straights: the shortest such way that passes `ok`. */
function closeByPattern(from: WorldConn, targets: WorldConn[], avail: { straight: number; curve: number } | null, ok: (moves: Move[]) => boolean) {
  const found: { moves: Move[]; target: WorldConn }[] = []
  const S = 60
  for (const target of targets)
    for (const m of ['L', 'R'] as Move[])
      for (const turn of [0, 16]) {
        const s = m === 'R' ? 1 : -1
        const need = Math.round((norm((target.a + 180 - from.a) * s)) / CURVE_DEG) + turn
        if (need > 16) continue
        for (let k1 = 0; k1 <= need; k1++) {
          if (avail && need > avail.curve) break
          const d0 = dir(from.a)
          const d1 = dir(from.a + s * CURVE_DEG * k1)
          const d2 = dir(target.a + 180)
          let n = { x: 0, y: 0, h: from.a }
          for (let i = 0; i < need; i++) n = applyMove(n, m)
          const rx = target.x - from.x - n.x
          const ry = target.y - from.y - n.y
          for (let a = 0; a <= S; a++)
            for (let b = 0; b <= (k1 === 0 || k1 === need ? 0 : S); b++) {
              const qx = rx - 16 * (a * d0.x + b * d1.x)
              const qy = ry - 16 * (a * d0.y + b * d1.y)
              const c = Math.round((qx * d2.x + qy * d2.y) / 16)
              if (c < 0 || c > S || Math.hypot(qx - 16 * c * d2.x, qy - 16 * c * d2.y) > 0.5) continue
              if (avail && a + b + c > avail.straight) continue
              const rep = (t: Move, k: number) => Array<Move>(k).fill(t)
              found.push({ target, moves: [...rep('S', a), ...rep(m, k1), ...rep('S', b), ...rep(m, need - k1), ...rep('S', c)] })
            }
        }
      }
  found.sort((a, b) => a.moves.length - b.moves.length)
  return found.slice(0, 60).find((f) => f.moves.length && ok(f.moves)) ?? null
}

function applyHalf(n: { x: number; y: number; h: number }, m: Move): Vec {
  const s = m === 'R' ? 1 : -1
  const c = { x: n.x + R40 * dir(n.h + s * 90).x, y: n.y + R40 * dir(n.h + s * 90).y }
  const a = n.h - s * 90 + (s * CURVE_DEG) / 2
  return { x: c.x + R40 * dir(a).x, y: c.y + R40 * dir(a).y }
}

/** Turn a move list into concrete pieces starting at an open end. */
export function movesToPieces(from: WorldConn, moves: Move[], target?: WorldConn): Piece[] {
  const out: Piece[] = []
  let end: { x: number; y: number; a: number } = from
  for (const m of moves) {
    const type: PieceType = m === 'S' ? 'straight' : 'curve'
    const ci = m === 'L' ? 1 : 0
    const p = attachPiece(type, ci, end)
    out.push(p)
    end = worldConnectors(p)[1 - ci]
  }
  // real track has a little play: share the misfit between all joints instead of leaving one visible step
  if (target) {
    const n = out.length + 1
    return out.map((p, i) => ({ ...p, x: p.x + ((target.x - end.x) * (i + 1)) / n, y: p.y + ((target.y - end.y) * (i + 1)) / n }))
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
