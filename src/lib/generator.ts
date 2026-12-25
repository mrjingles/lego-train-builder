import { PIECES, STUD_CM, angDiff } from './geometry'
import type { PieceType } from './geometry'
import type { Inventory, Piece } from './layout'
import { attachPiece, bounds, buildGraph, centerInRoom, connWorld, countPieces, overlappingPieces, rotatePieces } from './layout'

/** Branch tokens: S = straight, P = curve that turns parallel to the main line, B = curve turning back. */
type BTok = 'S' | 'P' | 'B'
type Tok = 'S' | 'L' | 'R' | { sw: 'switchL' | 'switchR'; ci: number; branch?: BTok[] }

export type Plan = { id: string; name: string; desc: string; pieces: Piece[]; used: Inventory; widthCm: number; depthCm: number }

function build(seq: Tok[]): Piece[] {
  const pieces: Piece[] = []
  let end = { x: 0, y: 0, a: 0 }
  for (const t of seq) {
    if (t === 'S' || t === 'L' || t === 'R') {
      const type: PieceType = t === 'S' ? 'straight' : 'curve'
      const ci = t === 'L' ? 1 : 0
      const p = attachPiece(type, ci, end)
      pieces.push(p)
      end = connWorld(p, PIECES[type].exits[ci][0])
      continue
    }
    const sw = attachPiece(t.sw, t.ci, end)
    pieces.push(sw)
    const mainHeading = end.a
    end = connWorld(sw, PIECES[t.sw].exits[t.ci][0])
    if (t.branch) {
      let b = connWorld(sw, 2)
      let lastCi = 0
      for (const bt of t.branch) {
        if (bt === 'S') {
          const p = attachPiece('straight', 0, b)
          pieces.push(p)
          b = connWorld(p, 1)
        } else {
          let ci = 0
          if (bt === 'P') {
            // choose the curve direction that ends parallel to the main line
            const opts = [0, 1].map((c) => {
              const p = attachPiece('curve', c, b)
              const e = connWorld(p, 1 - c)
              return { c, d: Math.min(angDiff(e.a, mainHeading), angDiff(e.a, mainHeading + 180)) }
            })
            ci = opts.sort((x, y) => x.d - y.d)[0].c
          } else ci = lastCi // keep turning the same way to converge back
          lastCi = ci
          const p = attachPiece('curve', ci, b)
          pieces.push(p)
          b = connWorld(p, 1 - ci)
        }
      }
    }
  }
  return pieces
}

const rep = <T,>(t: T, n: number): T[] => Array.from({ length: Math.max(0, n) }, () => t)
const corner = (): Tok[] => rep<Tok>('L', 4)

function fits(used: Inventory, inv: Inventory) {
  return (Object.keys(used) as PieceType[]).every((k) => used[k] <= inv[k])
}

export function finalize(id: string, name: string, desc: string, pieces: Piece[], expectedOpen: number, roomW: number, roomH: number, inv: Inventory): Plan | null {
  const used = countPieces(pieces)
  if (!fits(used, inv)) return null
  const b = bounds(pieces)
  const w = b.maxX - b.minX + 8
  const h = b.maxY - b.minY + 8
  if (w > roomW - 4 || h > roomH - 4) return null
  const g = buildGraph(pieces)
  if (g.open.length !== expectedOpen) return null
  if (overlappingPieces(pieces, g).size) return null
  // centre in room
  const dx = (roomW - (b.maxX + b.minX)) / 2
  const dy = (roomH - (b.maxY + b.minY)) / 2
  return {
    id, name, desc,
    pieces: pieces.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })),
    used,
    widthCm: Math.round(w * STUD_CM),
    depthCm: Math.round(h * STUD_CM),
  }
}

/** Number of pieces a token sequence turns into. */
const size = (seq: Tok[]) => seq.reduce((n, t) => n + 1 + (typeof t === 'object' ? (t.branch?.length ?? 0) : 0), 0)

/**
 * Pick the plan using the most pieces (ties: closer to room aspect). Checking a candidate is
 * expensive, so try the biggest first and stop once a size has produced a valid plan.
 */
function best(seqs: Tok[][], check: (seq: Tok[]) => Plan | null, roomW: number, roomH: number): Plan | null {
  const aspect = (p: Plan) => Math.abs(p.widthCm / p.depthCm - roomW / roomH)
  let top: Plan | null = null
  for (const seq of seqs.sort((a, b) => size(b) - size(a))) {
    if (top && size(seq) < top.pieces.length) break
    const p = check(seq)
    if (p && (!top || aspect(p) < aspect(top))) top = p
  }
  return top
}

export type PlanSize = 'gross' | 'mittel' | 'klein'
export const SHARE: Record<PlanSize, number> = { gross: 1, mittel: 0.72, klein: 0.5 }

/**
 * Track proposals that use the pieces in the catalog and fit the room (sizes in studs). Smaller sizes fill
 * only part of the room. The templates are wide, so in a portrait room they are planned lying and turned.
 */
export function generatePlans(inv: Inventory, roomW: number, roomH: number, size: PlanSize = 'gross'): { plans: Plan[]; reason?: string } {
  const portrait = roomH > roomW
  const [w, h] = portrait ? [roomH, roomW] : [roomW, roomH]
  // a circle needs 96 studs, with a passing loop next to it 112
  const part = (v: number) => Math.min(v, Math.max(118, v * SHARE[size]))
  const res = planWide(inv, part(w), part(h))
  const plans = res.plans.map((p) => {
    const pieces = portrait ? rotatePieces(p.pieces, new Set(p.pieces.map((q) => q.id)), 90) : p.pieces
    return { ...p, pieces: centerInRoom(pieces, roomW, roomH), ...(portrait && { widthCm: p.depthCm, depthCm: p.widthCm }) }
  })
  return { ...res, plans }
}

function planWide(inv: Inventory, roomW: number, roomH: number): { plans: Plan[]; reason?: string } {
  if (inv.curve < 16) return { plans: [], reason: `Für einen Rundkurs brauchst du mindestens 16 Kurven, im Katalog stehen ${inv.curve}.` }
  const plans: Plan[] = []
  const maxA = Math.min(40, Math.floor(inv.straight / 2))

  // 1. Oval / rounded rectangle
  {
    const c: Tok[][] = []
    for (let a = 0; a <= maxA; a++)
      for (let b = 0; 2 * a + 2 * b <= inv.straight && b <= 30; b++) {
        const seq: Tok[] = [...rep<Tok>('S', a), ...corner(), ...rep<Tok>('S', b), ...corner(), ...rep<Tok>('S', a), ...corner(), ...rep<Tok>('S', b), ...corner()]
        c.push(seq)
      }
    const b = best(c, (seq) => finalize('oval', 'Großer Rundkurs', 'Ein Oval, so groß wie dein Bestand und der Raum es erlauben.', build(seq), 0, roomW, roomH, inv), roomW, roomH)
    if (b) plans.push(b)
  }

  // 2. Oval with passing loop (needs one left + one right switch, 2 extra curves)
  if (inv.switchL >= 1 && inv.switchR >= 1 && inv.curve >= 18) {
    const c: Tok[][] = []
    for (let m = 2; m <= maxA; m++)
      for (let b = 0; b <= 20; b++) {
        const seq: Tok[] = [
          { sw: 'switchR', ci: 0, branch: ['P', ...rep<BTok>('S', m - 2), 'B'] },
          ...rep<Tok>('S', m),
          { sw: 'switchL', ci: 1 },
          ...corner(), ...rep<Tok>('S', b), ...corner(),
          ...rep<Tok>('S', m + 4),
          ...corner(), ...rep<Tok>('S', b), ...corner(),
        ]
        c.push(seq)
      }
    const b = best(c, (seq) => finalize('passing', 'Rundkurs mit Ausweichgleis', 'Zwei Züge können sich auf dem Ausweichgleis begegnen oder überholen.', build(seq), 0, roomW, roomH, inv), roomW, roomH)
    if (b) plans.push(b)
  }

  // 3. Passing loop + two sidings (needs 2 left + 2 right switches)
  if (inv.switchL >= 2 && inv.switchR >= 2 && inv.curve >= 20) {
    const c: Tok[][] = []
    for (let m = 2; m <= maxA; m++)
      for (let b = 0; b <= 20; b++)
        for (const sp of [3, 2, 1]) {
          const seq: Tok[] = [
            { sw: 'switchR', ci: 0, branch: ['P', ...rep<BTok>('S', m - 2), 'B'] },
            ...rep<Tok>('S', m),
            { sw: 'switchL', ci: 1 },
            ...corner(), ...rep<Tok>('S', b), ...corner(),
            { sw: 'switchL', ci: 1, branch: ['P', ...rep<BTok>('S', sp)] },
            ...rep<Tok>('S', m),
            { sw: 'switchR', ci: 0, branch: ['P', ...rep<BTok>('S', sp)] },
            ...corner(), ...rep<Tok>('S', b), ...corner(),
          ]
          c.push(seq)
        }
    const b = best(c, (seq) => finalize('yard', 'Rundkurs mit Ausweich- und Abstellgleisen', 'Ausweichgleis unten, zwei Abstellgleise oben zum Parken von Zügen.', build(seq), 2, roomW, roomH, inv), roomW, roomH)
    if (b) plans.push(b)
  }

  // 4. Single siding (any one switch)
  if ((inv.switchL >= 1 || inv.switchR >= 1) && inv.curve >= 17) {
    const c: Tok[][] = []
    const sw: Tok = inv.switchR >= 1 ? { sw: 'switchR', ci: 0, branch: ['P', 'S', 'S'] } : { sw: 'switchL', ci: 1, branch: ['P', 'S', 'S'] }
    for (let a = 2; a <= maxA; a++)
      for (let b = 0; b <= 20; b++) {
        const seq: Tok[] = [...rep<Tok>('S', a), ...corner(), ...rep<Tok>('S', b), ...corner(), sw, ...rep<Tok>('S', a - 2), ...corner(), ...rep<Tok>('S', b), ...corner()]
        c.push(seq)
      }
    const b = best(c, (seq) => finalize('siding', 'Rundkurs mit Abstellgleis', 'Ein Oval mit einem Abstellgleis zum Parken eines Zuges. Braucht nur eine Weiche.', build(seq), 1, roomW, roomH, inv), roomW, roomH)
    if (b && !plans.some((x) => x.id === 'yard')) plans.push(b)
  }

  // 5. Two passing loops (top and bottom)
  if (inv.switchL >= 2 && inv.switchR >= 2 && inv.curve >= 20) {
    const c: Tok[][] = []
    for (let m = 2; m <= maxA; m++)
      for (let b = 0; b <= 20; b++) {
        const loop: Tok[] = [{ sw: 'switchR', ci: 0, branch: ['P', ...rep<BTok>('S', m - 2), 'B'] }, ...rep<Tok>('S', m), { sw: 'switchL', ci: 1 }]
        const seq: Tok[] = [...loop, ...corner(), ...rep<Tok>('S', b), ...corner(), ...loop, ...corner(), ...rep<Tok>('S', b), ...corner()]
        c.push(seq)
      }
    const b = best(c, (seq) => finalize('double', 'Rundkurs mit zwei Ausweichgleisen', 'Zwei Bahnhöfe: oben und unten je ein Ausweichgleis. Ideal für zwei oder drei Züge.', build(seq), 0, roomW, roomH, inv), roomW, roomH)
    if (b) plans.push(b)
  }

  // Double track: two ovals, 16 studs apart all the way round, joined by a crossover if there is one
  if (inv.curve >= 32) {
    let top: Plan | null = null
    const x = inv.crossover >= 1 ? 1 : 0
    const combos: [number, number][] = []
    for (let a = 3 * x; a <= 40; a++) for (let b = 0; b <= a && 4 * (a + b) + 8 - 6 * x <= inv.straight; b++) combos.push([a, b])
    combos.sort((p, q) => q[0] + q[1] - p[0] - p[1])
    for (const [a, b] of combos) {
      if (top && 4 * (a + b) + 8 - 6 * x + 32 + x < top.pieces.length) break
      const ring = (l: number, d: number, dx: number, dy: number, skip: number) => {
        const all = build([...rep<Tok>('S', l), ...corner(), ...rep<Tok>('S', d), ...corner(), ...rep<Tok>('S', l), ...corner(), ...rep<Tok>('S', d), ...corner()])
        // the crossover takes the place of three straights in the middle of the first side
        const at = Math.floor((a - 3) / 2) + (l - a) / 2
        return all.filter((_, i) => !skip || i < at || i >= at + 3).map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }))
      }
      const pieces = [...ring(a, b, 16, -16, x), ...ring(a + 2, b + 2, 0, 0, x)]
      if (x) pieces.push(attachPiece('crossover', 0, { x: 16 + 16 * Math.floor((a - 3) / 2), y: -16, a: 0 }))
      const plan = finalize('twin', x ? 'Zweigleisig mit Gleiswechsel' : 'Zwei Rundkurse ineinander', x ? 'Zwei Gleise nebeneinander rundherum. Über den Gleiswechsel kommen die Züge von einem aufs andere.' : 'Zwei Gleise nebeneinander rundherum, für zwei Züge gleichzeitig.', pieces, 0, roomW, roomH, inv)
      const aspect = (p: Plan) => Math.abs(p.widthCm / p.depthCm - roomW / roomH)
      if (plan && (!top || aspect(plan) < aspect(top))) top = plan
    }
    if (top) plans.push(top)
  }

  // 6. Dog bone: narrow middle, wide loops at both ends (32 curves)
  if (inv.curve >= 32) {
    const c: Tok[][] = []
    for (let a = 2; a <= maxA; a++)
      for (let e = 0; e <= 4; e++) {
        const end: Tok[] = ['R', 'R', ...rep<Tok>('S', e), ...rep<Tok>('L', 12), ...rep<Tok>('S', e), 'R', 'R']
        const seq: Tok[] = [...rep<Tok>('S', a), ...end, ...rep<Tok>('S', a), ...end]
        c.push(seq)
      }
    const b = best(c, (seq) => finalize('dogbone', 'Hundeknochen', 'Zwei lange Geraden dicht beieinander mit großen Schleifen an den Enden.', build(seq), 0, roomW, roomH, inv), roomW, roomH)
    if (b) plans.push(b)
  }

  // 7. Peanut: oval with an inward bend on both long sides (32 curves)
  if (inv.curve >= 32) {
    const c: Tok[][] = []
    for (let p0 = 0; p0 <= Math.min(10, maxA); p0++)
      for (let d = 0; d <= 3; d++)
        for (let b = 0; b <= 12; b++) {
          const dent: Tok[] = ['L', 'L', ...rep<Tok>('S', d), 'R', 'R', 'R', 'R', ...rep<Tok>('S', d), 'L', 'L']
          const side: Tok[] = [...rep<Tok>('S', p0), ...dent, ...rep<Tok>('S', p0)]
          const seq: Tok[] = [...side, ...corner(), ...rep<Tok>('S', b), ...corner(), ...side, ...corner(), ...rep<Tok>('S', b), ...corner()]
          c.push(seq)
        }
    const b = best(c, (seq) => finalize('peanut', 'Erdnuss', 'Ein Rundkurs mit zwei Einbuchtungen, schön kurvig. Braucht 32 Kurven.', build(seq), 0, roomW, roomH, inv), roomW, roomH)
    if (b) plans.push(b)
  }

  if (!plans.length) return { plans, reason: 'Mit deinem Bestand passt keine Strecke in den Raum. Mach den Raum größer oder trag mehr Teile ein.' }
  return { plans }
}
