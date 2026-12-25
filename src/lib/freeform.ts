import { CURVE_DEG, PIECES, R40, dir, pathPoints, toWorld } from './geometry'
import type { PieceType } from './geometry'
import type { Plan, PlanSize } from './generator'
import { finalize, SHARE, generatePlans } from './generator'
import { attachPiece, buildGraph, centerInRoom, connWorld, countPieces, findRoutes, overlappingPieces } from './layout'
import type { Inventory, Piece, WorldConn } from './layout'

/*
 * Free-form track proposals.
 *
 * All pieces turn in steps of 22.5°, so a track runs along 16 headings. A curve from heading b to b+1 (or back)
 * always moves the train by the same vector, and heading b+8 is the exact opposite. A sequence that turns by
 * 360° is therefore closed as soon as every heading has as many straights as its opposite, and every curve step as
 * many curves as its opposite. The search below only makes changes that keep this balance: each candidate is
 * closed exactly, and the search can concentrate on what looks and plays well.
 */

/** Straight, left curve, right curve. The loop runs anticlockwise on screen, so its inside is on the left. */
type T = 0 | 1 | -1
const S = 0 as const
const L = 1 as const
const R = -1 as const

const H = 16
const mod = (h: number) => ((h % H) + H) % H
// heading index h points to -h * 22.5° (left turns are negative angles on screen)
const UX = Array.from({ length: H }, (_, h) => 16 * dir(-h * CURVE_DEG).x)
const UY = Array.from({ length: H }, (_, h) => 16 * dir(-h * CURVE_DEG).y)
const CHORD = 2 * R40 * Math.sin((CURVE_DEG * Math.PI) / 360)
const WX = Array.from({ length: H }, (_, h) => CHORD * dir(-(h + 0.5) * CURVE_DEG).x)
const WY = Array.from({ length: H }, (_, h) => CHORD * dir(-(h + 0.5) * CURVE_DEG).y)

export function rng(seed: number) {
  let a = (seed * 2654435761) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
type Rand = () => number
const pick = <X,>(r: Rand, a: X[]): X => a[Math.floor(r() * a.length)]

/** What a proposal should become: how winding the loop is and which extras it gets. */
type Recipe = {
  id: string
  /** wanted number of inward bends */
  bends: number
  /** length of the straight a station needs, in straights */
  run: number
  /** curves and straights the loop has to leave for the extras */
  keepCurves: number
  keepStraights: number
  extras: Extra[]
  /** room to leave around the loop, for tracks on its outside */
  margin: number
  /** wanted number of straight sides, for loops without inward bends */
  sides?: number
}
type Extra = 'station' | 'station3' | 'shortcut' | 'reverse' | 'siding'

// ---------- Search for the loop ----------

const MIN_GAP = 15.5

type Shape = { seq: T[]; score: number; ok: boolean }

function headings(seq: T[]): number[] {
  const out: number[] = []
  let h = 0
  for (const t of seq) {
    out.push(h)
    h = mod(h + t)
  }
  return out
}

/** Number of inward bends, and how many bends are mere wiggles of a single curve. */
function bendsOf(seq: T[]): { bends: number; wiggles: number } {
  const turns = seq.filter((t) => t !== S)
  const start = turns.findIndex((t, i) => t !== turns.at(i - 1))
  if (start < 0) return { bends: 0, wiggles: 0 }
  let bends = 0
  let wiggles = 0
  let len = 0
  for (let i = 0; i < turns.length; i++) {
    const t = turns[(start + i) % turns.length]
    len++
    if (turns[(start + i + 1) % turns.length] !== t) {
      if (t === R) bends++
      if (len < 2) wiggles++
      len = 0
    }
  }
  return { bends, wiggles }
}

/** Lengths of the straight sections. */
function runsOf(seq: T[]): number[] {
  const at = seq.findIndex((t) => t !== S)
  const out: number[] = []
  let n = 0
  for (let i = 0; i <= seq.length; i++) {
    if (seq[(at + i) % seq.length] === S) n++
    else if (n) {
      out.push(n)
      n = 0
    }
  }
  return out.sort((a, b) => b - a)
}

function longestAlongWall(seq: T[], longest: number): boolean {
  let h = 0
  let n = 0
  for (let i = 0; i < 2 * seq.length; i++) {
    const t = seq[i % seq.length]
    n = t === S ? n + 1 : 0
    if (n && n === longest && h % 4 === 0) return true
    h = mod(h + t)
  }
  return false
}

function evaluate(seq: T[], w: number, h: number, maxS: number, maxC: number, rec: Recipe): { score: number; ok: boolean } {
  const n = seq.length
  const px = new Float64Array(2 * n)
  const py = new Float64Array(2 * n)
  let x = 0, y = 0, hd = 0, straights = 0
  let x0 = 0, y0 = 0, x1 = 0, y1 = 0
  const axis = new Set<number>()
  for (let i = 0; i < n; i++) {
    const t = seq[i]
    const b = t === R ? mod(hd - 1) : hd
    const dx = t === S ? UX[hd] : WX[b]
    const dy = t === S ? UY[hd] : WY[b]
    if (t === S) {
      straights++
      axis.add(hd % 8)
    }
    px[2 * i] = x + dx / 2
    py[2 * i] = y + dy / 2
    x += dx
    y += dy
    px[2 * i + 1] = x
    py[2 * i + 1] = y
    hd = mod(hd + t)
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  const curves = n - straights
  // pieces are 8 wide, and an arc bulges a little beyond its ends
  const over = Math.max(0, x1 - x0 + 13 - w) + Math.max(0, y1 - y0 + 13 - h)
  let hits = 0
  const N = 2 * n
  for (let i = 0; i < N; i++)
    for (let j = i + 7; j < N; j++) {
      if (i + N - j < 7) break
      const dx = px[i] - px[j]
      const dy = py[i] - py[j]
      if (dx * dx + dy * dy < MIN_GAP * MIN_GAP) hits++
    }
  const lack = Math.max(0, straights - maxS) + Math.max(0, curves - maxC)
  // how much of the room lies close to the track
  const C = 20
  const cols = Math.max(1, Math.floor(w / C))
  const rows = Math.max(1, Math.floor(h / C))
  const mark = new Uint8Array(cols * rows)
  let covered = 0
  const ox = (w - (x1 - x0)) / 2 - x0
  const oy = (h - (y1 - y0)) / 2 - y0
  for (let i = 1; i < N; i += 2) {
    const cx = Math.floor((px[i] + ox) / C)
    const cy = Math.floor((py[i] + oy) / C)
    for (let a = cx - 1; a <= cx + 1; a++)
      for (let b = cy - 1; b <= cy + 1; b++)
        if (a >= 0 && b >= 0 && a < cols && b < rows && !mark[a * rows + b]) {
          mark[a * rows + b] = 1
          covered++
        }
  }
  const { bends, wiggles } = bendsOf(seq)
  const runs = runsOf(seq)
  const longest = runs[0] ?? 0
  const score =
    40 * (covered / (cols * rows)) +
    14 * Math.min(1, straights / Math.max(1, maxS)) +
    14 * Math.min(1, curves / Math.max(1, maxC)) -
    7 * Math.abs(bends - rec.bends) -
    5 * wiggles +
    // a straight long enough for the station, but no endless ones
    18 * Math.min(1, longest / Math.max(1, rec.run)) -
    1.5 * Math.max(0, longest - Math.max(rec.run, 8)) +
    // tracks in several directions look less like a rectangle
    3 * Math.min(3, axis.size) +
    // the longest straight belongs along a wall
    // (a plain four-sided loop along the walls is already among the classics)
    (longestAlongWall(seq, longest) ? 8 : 0) -
    (rec.sides === 4 && axis.size === 2 && axis.has(0) && axis.has(4) ? 30 : 0) -
    // chopped-up straights look restless
    (rec.sides ? 6 * Math.abs(runs.length - rec.sides) : 2 * Math.max(0, runs.length - 4 - bends)) -
    2 * over - 4 * hits - 6 * lack
  return { score, ok: !over && !hits && !lack }
}

/** A random change that keeps the loop closed, or null if this one is not possible here. */
function mutate(seq: T[], r: Rand): T[] | null {
  const hs = headings(seq)
  const n = seq.length
  const at = (h: number) => hs.flatMap((x, i) => (x === h ? [i] : []))
  const insert = (list: [number, T[]][]) => {
    const out = [...seq]
    for (const [i, ts] of list.sort((a, b) => b[0] - a[0])) out.splice(i, 0, ...ts)
    return out
  }
  const i = Math.floor(r() * n)
  const k = r()
  if (k < 0.24) {
    // a straight here and one in the opposite direction
    const opp = at(mod(hs[i] + 8))
    if (!opp.length) return null
    const m = 1 + Math.floor(r() * 2)
    const s = Array.from({ length: m }, () => S)
    return insert([[i, s], [pick(r, opp), s]])
  }
  if (k < 0.36) {
    if (seq[i] !== S) return null
    const opp = at(mod(hs[i] + 8)).filter((j) => seq[j] === S)
    if (!opp.length) return null
    const j = pick(r, opp)
    return seq.filter((_, q) => q !== i && q !== j)
  }
  if (k < 0.52) {
    // an S-bend here and one in the opposite direction
    const left = r() < 0.5
    const bin = left ? hs[i] : mod(hs[i] - 1)
    const oppLeft = r() < 0.5
    const opp = at(oppLeft ? mod(bin + 8) : mod(bin + 9))
    if (!opp.length) return null
    return insert([[i, left ? [L, R] : [R, L]], [pick(r, opp), oppLeft ? [L, R] : [R, L]]])
  }
  if (k < 0.6) {
    // take out two opposite S-bends
    const bends = seq.flatMap((t, q) => (q + 1 < n && t !== S && seq[q + 1] === -t ? [{ q, bin: t === L ? hs[q] : mod(hs[q] - 1) }] : []))
    if (!bends.length) return null
    const a = pick(r, bends)
    const opp = bends.filter((b) => b.bin === mod(a.bin + 8))
    if (!opp.length) return null
    const b = pick(r, opp)
    return seq.filter((_, q) => q !== a.q && q !== a.q + 1 && q !== b.q && q !== b.q + 1)
  }
  // move a section that ends in the direction it started in to another place with that direction
  const same = at(hs[i])
  const j = pick(r, same)
  if (j <= i || j - i > n / 2) return null
  const part = seq.slice(i, j)
  const rest = [...seq.slice(0, i), ...seq.slice(j)]
  const spots = headings(rest).flatMap((x, q) => (x === hs[i] && q !== i ? [q] : []))
  if (!spots.length) return null
  rest.splice(pick(r, spots), 0, ...(r() < 0.3 ? balancedFlip(part) : part))
  return rest
}

/** Same section run through backwards: same pieces and end point, mirrored look. */
function balancedFlip(part: T[]): T[] {
  // reversing the order also swaps the turn direction of each curve
  return [...part].reverse().map((t) => (t === S ? S : t === L ? R : L))
}

function searchLoop(r: Rand, w: number, h: number, maxS: number, maxC: number, rec: Recipe, steps: number): T[] | null {
  const corner: T[] = [L, L, L, L]
  let cur: T[] = [...corner, ...corner, ...corner, ...corner]
  let now = evaluate(cur, w, h, maxS, maxC, rec)
  let best: Shape | null = now.ok ? { seq: cur, ...now } : null
  for (let k = 0; k < steps; k++) {
    const next = mutate(cur, r)
    if (!next || next.length > maxS + maxC + 8) continue
    const e = evaluate(next, w, h, maxS, maxC, rec)
    const temp = 7 * (1 - k / steps) ** 2 + 0.05
    if (e.score >= now.score || r() < Math.exp((e.score - now.score) / temp)) {
      cur = next
      now = e
      if (e.ok && (!best || e.score > best.score)) best = { seq: cur, ...e }
    }
  }
  return best?.seq ?? null
}

// ---------- Extras: stations, shortcuts, sidings ----------

type Pose = { x: number; y: number; a: number }
/** One piece of a line, with the pose it is entered at. */
type Item = { piece: Piece; enter: Pose; exit: Pose }
type Line = { items: Item[]; loop: boolean }
type Track = { lines: Line[]; stations: number; tracks: number; shortcuts: number; reverse: number; sidings: number }

function lay(seq: T[], start: Pose): Item[] {
  let end = start
  return seq.map((t) => {
    const piece = t === S ? attachPiece('straight', 0, end) : attachPiece('curve', t === L ? 1 : 0, end)
    const exit = connWorld(piece, t === L ? 0 : 1)
    const it = { piece, enter: end, exit }
    end = exit
    return it
  })
}

const allPieces = (t: Track) => [...new Set(t.lines.flatMap((l) => l.items.map((i) => i.piece)))]

/** Straight sections of a line as [first index, length]. */
function straightRuns(line: Line): [number, number][] {
  const out: [number, number][] = []
  let from = -1
  line.items.forEach((it, i) => {
    const s = it.piece.type === 'straight'
    if (s && from < 0) from = i
    if (from >= 0 && (!s || i === line.items.length - 1)) {
      out.push([from, (s ? i + 1 : i) - from])
      from = -1
    }
  })
  return out
}

/** Swap two straights of a line for a switch. `facing`: trains running along the line can choose. */
function withSwitch(line: Line, i: number, side: 'L' | 'R', facing: boolean): { line: Line; branch: WorldConn; piece: Piece } {
  const type: PieceType = (side === 'R') === facing ? 'switchR' : 'switchL'
  const piece = attachPiece(type, facing ? 0 : 1, line.items[i].enter)
  const item: Item = { piece, enter: line.items[i].enter, exit: line.items[i + 1].exit }
  return { line: { ...line, items: [...line.items.slice(0, i), item, ...line.items.slice(i + 2)] }, branch: connWorld(piece, 2), piece }
}

/** The curve that brings a branch back parallel to its line. */
const straighten = (side: 'L' | 'R', facing: boolean): T => ((side === 'R') === facing ? L : R)

type Limits = { inv: Inventory; w: number; h: number }

function valid(t: Track, lim: Limits, open: number): boolean {
  const pieces = allPieces(t)
  const used = countPieces(pieces)
  if ((Object.keys(used) as PieceType[]).some((k) => used[k] > lim.inv[k])) return false
  for (const p of pieces)
    for (let pi = 0; pi < PIECES[p.type].paths.length; pi++) {
      const pts = pathPoints(p.type, pi).pts
      for (let q = 0; q < pts.length; q += 4) {
        const v = toWorld(p, pts[q])
        if (v.x < 6 || v.y < 6 || v.x > lim.w - 6 || v.y > lim.h - 6) return false
      }
    }
  const g = buildGraph(pieces)
  return g.open.length === open && !overlappingPieces(pieces, g).size
}

const replaceLine = (t: Track, at: number, line: Line, ...more: Line[]): Track => ({ ...t, lines: [...t.lines.map((l, i) => (i === at ? line : l)), ...more] })
const openEnds = (t: Track) => t.sidings

/** Passing track along a straight section; the longer the better, up to a platform of `max` straights. */
function addStation(t: Track, lim: Limits, r: Rand, onLine: (i: number) => boolean, max = 14, near?: Pose): Track | null {
  const tries: { li: number; at: number; n: number; side: 'L' | 'R'; rank: number }[] = []
  t.lines.forEach((line, li) => {
    if (!onLine(li)) return
    for (const [from, len] of straightRuns(line)) {
      const e = line.items[from].enter
      if (near && Math.hypot(e.x - near.x, e.y - near.y) > 60) continue
      for (let n = Math.min(len, max); n >= 6; n -= 2)
        for (const side of ['L', 'R'] as const) tries.push({ li, at: from + Math.floor((len - n) / 2), n, side, rank: n + (side === 'L' ? 1 : 0) + r() })
    }
  })
  tries.sort((a, b) => b.rank - a.rank)
  for (const { li, at, n, side } of tries.slice(0, 16)) {
    const first = withSwitch(t.lines[li], at, side, true)
    const second = withSwitch(first.line, at + n - 3, side, false)
    const c = straighten(side, true)
    const branch: Line = { loop: false, items: lay([c, ...straights(n - 6), c], first.branch) }
    const next = { ...replaceLine(t, li, second.line, branch), stations: t.stations + 1, tracks: Math.max(t.tracks, 2) }
    if (valid(next, lim, openEnds(t))) return next
  }
  return null
}

/** A third platform track: on the other side of the main line, or beside the passing track. */
function addStation3(t: Track, lim: Limits, r: Rand): Track | null {
  const two = addStation(t, lim, r, (i) => i === 0, 18)
  if (!two) return null
  const passing = two.lines.at(-1)!.items[0].enter
  const last = two.lines.length - 1
  const three = addStation(two, lim, r, (i) => i === 0, 14, passing) ?? addStation(two, lim, r, (i) => i === last)
  if (three) return { ...three, stations: two.stations, tracks: 3 }
  return two
}

/** Dead-end track for parking, beside a straight section. */
function addSiding(t: Track, lim: Limits, r: Rand): Track | null {
  const tries: { li: number; at: number; side: 'L' | 'R'; facing: boolean; len: number; rank: number }[] = []
  t.lines.forEach((line, li) => {
    for (const [from, len] of straightRuns(line))
      for (let at = from; at + 2 <= from + len; at++)
        for (const side of ['L', 'R'] as const)
          for (const facing of [true, false]) {
            const beside = facing ? from + len - at - 3 : at - from - 1
            tries.push({ li, at, side, facing, len: Math.max(2, Math.min(5, beside)), rank: Math.min(4, beside) + r() * 2 })
          }
  })
  tries.sort((a, b) => b.rank - a.rank)
  for (const { li, at, side, facing, len } of tries.slice(0, 24)) {
    const sw = withSwitch(t.lines[li], at, side, facing)
    const branch: Line = { loop: false, items: lay([straighten(side, facing), ...straights(len)], sw.branch) }
    const next = { ...replaceLine(t, li, sw.line, branch), sidings: t.sidings + 1 }
    if (valid(next, lim, openEnds(next))) return next
  }
  return null
}

const turns = (n: number): T[] => Array.from({ length: Math.abs(n) }, () => (n > 0 ? L : R))
const straights = (n: number): T[] => Array.from({ length: n }, () => S)

const HEAD = Array.from({ length: H }, (_, h) => dir(-h * CURVE_DEG))

/** Where a bend of n curves ends, seen from its start heading +x. */
const BEND = new Map(Array.from({ length: 33 }, (_, i) => i - 16).map((n) => {
  const deg = n * CURVE_DEG
  const u = dir(-Math.abs(deg))
  return [n, { x: -R40 * u.y, y: -Math.sign(n) * R40 * (1 - u.x), a: -deg }]
}))

type Way = { a: number; n: number; b: number; m: number; x: number; y: number; turned: number }
/** Clean connections: bend, straight, bend, straight, and a last bend that follows from the target. */
const WAYS: Way[] = []
{
  const add = (a: number, n: number, b: number, m: number) => {
    let x = 0, y = 0, deg = 0
    const go = (dx: number, dy: number) => {
      const d = dir(deg)
      x += dx * d.x - dy * d.y
      y += dx * d.y + dy * d.x
    }
    for (const [bend, len] of [[a, n], [b, m]]) {
      const e = BEND.get(bend)!
      go(e.x, e.y)
      deg += e.a
      go(16 * len, 0)
    }
    WAYS.push({ a, n, b, m, x, y, turned: a + b })
  }
  for (let a = -6; a <= 6; a++)
    for (let n = 0; n <= 14; n++) {
      add(a, n, 0, 0)
      for (let b = -6; b <= 6; b++) if (b && n) for (let m = 0; m <= 8; m++) add(a, n, b, m)
    }
}

/**
 * Connect two places of the loop through its inside. With one facing and one trailing switch this is a
 * shortcut; with two facing ones a train comes back in the other direction.
 */
function addShortcut(t: Track, lim: Limits, r: Rand, reverse: boolean): Track | null {
  const loop = t.lines[0]
  const n = loop.items.length
  const have = countPieces(allPieces(t))
  const free = { straight: lim.inv.straight - have.straight + 4, curve: lim.inv.curve - have.curve }
  const spots = straightRuns(loop).flatMap(([from, len]) => Array.from({ length: len - 1 }, (_, i) => from + i))
  const near = t.lines.flatMap((l) => l.items.map((i) => i.exit))
  const ends = new Map<string, WorldConn>()
  const end = (i: number, facing: boolean) => {
    const k = `${i}${facing}`
    if (!ends.has(k)) ends.set(k, withSwitch(loop, i, 'L', facing).branch)
    return ends.get(k)!
  }
  const pairs: { a: number; b: number; fa: boolean; share: number }[] = []
  for (const a of spots)
    for (const b of spots) {
      const share = Math.min(b - a, n - (b - a)) / n
      if (b < a + 2 || share < 0.2) continue
      for (const fa of [true, false]) pairs.push({ a, b, fa, share: share + 0.15 * r() })
    }
  pairs.sort((x, y) => y.share - x.share)
  const tries: { a: number; b: number; fa: boolean; seq: T[]; rank: number }[] = []
  for (const { a, b, fa, share } of pairs.slice(0, 70)) {
    const fb = reverse ? fa : !fa
    const p = end(a, fa)
    const q = end(b, fb)
    // target seen from the start: position and the heading to arrive with
    const u = dir(p.a)
    const tx = (q.x - p.x) * u.x + (q.y - p.y) * u.y
    const ty = -(q.x - p.x) * u.y + (q.y - p.y) * u.x
    const need = Math.round(-(q.a + 180 - p.a) / CURVE_DEG)
    for (const w of WAYS) {
      let c = mod(need - w.turned)
      if (c > 8) c -= 16
      if (Math.abs(c) > 6 || w.n + w.m > free.straight) continue
      const bends = Math.abs(w.a) + Math.abs(w.b) + Math.abs(c)
      if (bends > free.curve) continue
      const e = BEND.get(c)!
      const d = HEAD[mod(w.turned)]
      if (Math.hypot(w.x + e.x * d.x - e.y * d.y - tx, w.y + e.x * d.y + e.y * d.x - ty) > 0.8) continue
      const seq = [...turns(w.a), ...straights(w.n), ...turns(w.b), ...straights(w.m), ...turns(c)]
      if (seq.length < 4) continue
      // a way right beside the loop is no real shortcut
      const mid = lay(seq, p).slice(1, -1).map((i) => Math.min(...near.map((o) => Math.hypot(o.x - i.exit.x, o.y - i.exit.y))))
      const away = mid.reduce((sum, d) => sum + d, 0) / mid.length
      if (away < 24) continue
      const wiggle = [w.a, w.b, c].filter((v, i, all) => v && all.some((o, j) => j !== i && o * v < 0)).length
      tries.push({ a, b, fa, seq, rank: Math.min(70, away) + 60 * share - 2 * bends - 5 * (w.b ? 1 : 0) - 4 * wiggle })
    }
  }
  tries.sort((x, y) => y.rank - x.rank)
  for (const { a, b, fa, seq } of tries.slice(0, 14)) {
    const two = withSwitch(loop, b, 'L', reverse ? fa : !fa)
    const one = withSwitch(two.line, a, 'L', fa)
    const next = { ...replaceLine(t, 0, one.line, { loop: false, items: lay(seq, one.branch) }), shortcuts: t.shortcuts + (reverse ? 0 : 1), reverse: t.reverse + (reverse ? 1 : 0) }
    if (valid(next, lim, openEnds(t))) return next
  }
  return null
}

const EXTRA: Record<Extra, (t: Track, lim: Limits, r: Rand) => Track | null> = {
  station: (t, lim, r) => addStation(t, lim, r, (i) => i === 0),
  station3: addStation3,
  shortcut: (t, lim, r) => addShortcut(t, lim, r, false),
  reverse: (t, lim, r) => addShortcut(t, lim, r, true),
  siding: addSiding,
}

// ---------- Recipes and names ----------

function recipes(inv: Inventory): Recipe[] {
  const pairs = Math.min(inv.switchL, inv.switchR)
  const any = inv.switchL + inv.switchR
  const twins = Math.max(inv.switchL, inv.switchR) >= 2
  const out: Recipe[] = []
  const add = (id: string, bends: number, extras: Extra[], run = 4, margin = 0, sides?: number) => {
    const cost = { station: [2, 0], station3: [4, 4], shortcut: [6, 5], reverse: [6, 5], siding: [1, 1] } as const
    const sum = (i: 0 | 1) => extras.reduce((n, e) => n + cost[e][i], 0)
    out.push({ id, bends, run, extras, margin, sides, keepCurves: sum(0), keepStraights: sum(1) })
  }
  const winding = Math.max(3, Math.min(6, Math.floor((inv.curve - 16) / 7)))
  if (pairs >= 4) add('grand', 2, ['station3', 'shortcut', 'station', 'siding', 'siding'], 13, 34)
  if (pairs >= 3) {
    add('station3-shortcut', 1, ['station3', 'shortcut', 'siding', 'siding'], 13, 34)
    add('station-two-shortcuts', 1, ['station', 'shortcut', 'shortcut', 'siding'], 10)
    add('winding-stations', winding, ['station', 'station', 'siding', 'siding'], 8)
  }
  if (pairs >= 2) {
    add('station-shortcut', 2, ['station', 'shortcut', 'siding', 'siding'], 8)
    add('station3', 1, ['station3', 'siding', 'siding'], 13, 34)
    add('two-shortcuts', 1, ['shortcut', 'shortcut', 'siding'], 6)
    add('two-stations', 3, ['station', 'station', 'siding', 'siding'], 8)
  }
  if (pairs >= 1) {
    add('shortcut', 1, ['shortcut', 'siding', 'siding'], 5)
    add('station', 2, ['station', 'siding', 'siding'], 8)
  }
  if (twins) add('reverse', 1, ['reverse', ...(pairs >= 2 ? (['station'] as const) : []), 'siding'], 8)
  if (any && pairs < 2) add('yard', 1, ['siding', 'siding', 'siding'], 6)
  if (inv.curve >= 20) {
    add('winding', winding, [])
    if (pairs < 2) add('bay', 1, [])
  }
  if (!any && inv.curve >= 32) add('clover', winding + 1, [])
  // without switches or bends the variety has to come from the outline
  if (!any || inv.curve < 20) for (const n of [4, 6, 8]) add(`sides${n}`, 0, [], 2, 0, n)
  return out
}

function nameOf(seq: T[], t: Track): string {
  const { bends } = bendsOf(seq)
  const diagonal = headings(seq).some((h, i) => seq[i] === S && h % 4 !== 0)
  const shape = ['', 'Bucht', 'Doppelbucht', 'Kurvenrunde'][bends] ?? 'Bergstrecke'
  const sides = t.lines.length === 1 ? { 4: 'Raute', 6: 'Sechseck', 8: 'Achteck' }[runsOf(seq).length] : undefined
  const base = bends === 0 ? (diagonal ? (sides ?? 'Schräge Runde') : 'Runde') : shape
  const extra = [
    t.tracks === 3 ? 'dreigleisigem Bahnhof' : t.stations > 1 ? 'zwei Bahnhöfen' : t.stations ? 'Bahnhof' : '',
    t.shortcuts > 1 ? 'zwei Abkürzungen' : t.shortcuts ? 'Abkürzung' : '',
    t.reverse ? 'Kehrschleife' : '',
  ].filter(Boolean)
  if (!extra.length && t.sidings) extra.push(t.sidings > 1 ? 'Abstellgleisen' : 'Abstellgleis')
  return extra.length ? `${base} mit ${extra.join(' und ')}` : base
}

function describe(t: Track, laps: number, longest: number): string {
  const s: string[] = []
  if (t.tracks === 3) s.push('Drei Gleise nebeneinander, damit Züge halten und überholen können.')
  else if (t.stations) s.push(t.stations > 1 ? 'An zwei Stellen können Züge halten und einander überholen.' : 'Im Bahnhof können Züge halten und einander überholen.')
  if (t.shortcuts) s.push('Die Verbindung durch die Mitte macht aus einer Runde mehrere.')
  if (t.reverse) s.push('Über die Kehrschleife kommt der Zug in der Gegenrichtung zurück.')
  if (t.sidings) s.push(t.sidings > 1 ? `${t.sidings} Abstellgleise zum Parken.` : 'Ein Abstellgleis zum Parken.')
  s.push(`${laps > 1 ? `${laps} verschiedene Runden, die längste` : 'Eine Runde ist'} ${(longest / 100).toFixed(1).replace('.', ',')} m${laps > 1 ? '' : ' lang'}.`)
  return s.join(' ')
}

// ---------- Putting it together ----------

type Scored = { plan: Plan; quality: number; recipe: string; look: string }

function cook(rec: Recipe, inv: Inventory, roomW: number, roomH: number, size: PlanSize, seed: number): Scored | null {
  const part = (v: number) => Math.min(v, Math.max(118, v * SHARE[size]))
  const w = part(roomW)
  const h = part(roomH)
  const r = rng(seed)
  const share = SHARE[size]
  const maxC = Math.max(16, Math.min(inv.curve - rec.keepCurves, Math.max(20, Math.round(inv.curve * share))))
  // a switch replaces two straights
  const swaps = 2 * Math.min(rec.extras.length, inv.switchL + inv.switchR)
  const maxS = Math.max(0, Math.min(80, Math.round((inv.straight - rec.keepStraights + swaps) * share)))
  const longSide = Math.floor((Math.max(w, h) - 100) / 16)
  const goal = { ...rec, bends: Math.min(rec.bends, Math.floor((maxC - 16) / 4)), run: Math.min(rec.run, Math.max(2, longSide), Math.max(1, Math.floor(maxS / 2))) }
  // only if the room is large enough for a circle inside the margin
  const margin = Math.min(w, h) - rec.margin > 120 ? rec.margin : 0
  const seq = searchLoop(r, w - 4 - margin, h - 4 - margin, maxS, maxC, goal, 9000)
  if (!seq) return null
  // start at a curve so that no straight section is cut in two
  const at = Math.max(0, seq.findIndex((t, i) => t !== S && seq.at(i - 1) === S))
  const turned: T[] = [...seq.slice(at), ...seq.slice(0, at)]
  const raw = lay(turned, { x: 0, y: 0, a: 0 }).map((i) => i.piece)
  const placed = centerInRoom(raw, w, h)
  const shift = { x: placed[0].x - raw[0].x, y: placed[0].y - raw[0].y }
  let track: Track = { lines: [{ loop: true, items: lay(turned, { ...shift, a: 0 }) }], stations: 0, tracks: 0, shortcuts: 0, reverse: 0, sidings: 0 }
  const lim: Limits = { inv, w, h }
  if (!valid(track, { ...lim, inv: { ...inv, straight: Infinity, curve: Infinity } }, 0)) return null
  for (const e of rec.extras) track = EXTRA[e](track, lim, r) ?? track
  const pieces = allPieces(track)
  const g = buildGraph(pieces)
  const { routes } = findRoutes(pieces, g)
  const laps = routes.filter((x) => x.loop)
  const plan = finalize('', nameOf(turned, track), describe(track, laps.length, laps[0]?.lengthCm ?? 0), pieces, track.sidings, roomW, roomH, inv)
  if (!plan) return null
  const { bends, wiggles } = bendsOf(turned)
  const quality =
    evaluate(turned, w - 4 - margin, h - 4 - margin, maxS, maxC, goal).score +
    16 * track.stations + 10 * Math.max(0, track.tracks - 2) + 22 * track.shortcuts + 20 * track.reverse + 5 * Math.min(2, track.sidings) - 6 * wiggles
  const look = `${bends}|${track.stations}|${track.tracks}|${track.shortcuts}|${track.reverse}|${Math.min(1, track.sidings)}|${rec.sides ?? ''}`
  return { plan: { ...plan, pieces: centerInRoom(plan.pieces, roomW, roomH) }, quality, recipe: rec.id, look }
}

const pause = () => new Promise<void>((done) => setTimeout(done, 0))

/**
 * Proposals from the catalog: free forms first, then the simple classics. `seed` picks another set of ideas.
 * Works in small steps so that the page stays usable, and reports each proposal found so far.
 */
export async function suggestPlans(
  inv: Inventory, roomW: number, roomH: number, size: PlanSize = 'gross', seed = 1,
  onProgress?: (plans: Plan[]) => boolean | void,
): Promise<{ plans: Plan[]; reason?: string; hint?: string }> {
  const classic = generatePlans(inv, roomW, roomH, size)
  if (!classic.plans.length) return classic
  const found: Scored[] = []
  const ranked = () => {
    const out: Scored[] = []
    for (const s of [...found].sort((a, b) => b.quality - a.quality)) if (!out.some((o) => o.look === s.look || o.plan.name === s.plan.name)) out.push(s)
    return out.slice(0, 8).map((s) => s.plan)
  }
  const list = recipes(inv)
  const started = Date.now()
  for (let round = 0; round < 3; round++)
    for (const [i, rec] of list.entries()) {
      await pause()
      // slow phones get fewer attempts instead of a long wait
      if (round && Date.now() - started > 6000) break
      const s = cook(rec, inv, roomW, roomH, size, seed * 1000 + round * 100 + i)
      // a plain oval is already among the classics
      if (!s || s.plan.name === 'Runde') continue
      s.plan.id = `free-${seed}-${round}-${i}`
      const old = found.findIndex((f) => f.recipe === s.recipe)
      if (old < 0) found.push(s)
      else if (s.quality > found[old].quality) found[old] = s
      if (onProgress?.(ranked()) === false) return { plans: [] }
    }
  const simple = ['twin', 'oval', 'yard', 'passing', 'siding'].flatMap((id) => classic.plans.filter((p) => p.id === id)).slice(0, 3)
  const hint = inv.curve < 24 ? 'Tipp: Ab 24 Kurven werden die Vorschläge viel abwechslungsreicher, weil die Strecke dann auch nach innen biegen kann.' : undefined
  return { plans: [...ranked(), ...simple], hint }
}
