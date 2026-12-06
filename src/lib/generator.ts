import { PIECES, STUD_CM, angDiff, pathPoints, toWorld } from './geometry'
import type { PieceType } from './geometry'
import type { Inventory, Piece } from './layout'
import { attachPiece, bounds, buildGraph, connWorld, countPieces, key } from './layout'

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

/** True if two pieces that are not directly connected come closer than a track width. */
function selfIntersects(pieces: Piece[]): boolean {
  const g = buildGraph(pieces)
  const neighbours = new Map<string, Set<string>>()
  for (const p of pieces) {
    const n = new Set<string>([p.id])
    PIECES[p.type].connectors.forEach((_, ci) => {
      const pr = g.partner.get(key({ pieceId: p.id, ci }))
      if (pr) n.add(pr.pieceId)
    })
    neighbours.set(p.id, n)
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
  for (const [k, list] of grid) {
    const [cx, cy] = k.split(',').map(Number)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const other = grid.get(`${cx + dx},${cy + dy}`)
        if (!other) continue
        for (const a of list)
          for (const b of other) {
            if (a.id === b.id || neighbours.get(a.id)!.has(b.id)) continue
            if (Math.hypot(a.x - b.x, a.y - b.y) < 7) return true
          }
      }
  }
  return false
}

function finalize(id: string, name: string, desc: string, pieces: Piece[], expectedOpen: number, roomW: number, roomH: number, inv: Inventory): Plan | null {
  const g = buildGraph(pieces)
  if (g.open.length !== expectedOpen) return null
  const used = countPieces(pieces)
  if (!fits(used, inv)) return null
  const b = bounds(pieces)
  const w = b.maxX - b.minX + 8
  const h = b.maxY - b.minY + 8
  if (w > roomW - 4 || h > roomH - 4) return null
  if (selfIntersects(pieces)) return null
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

/** Pick the plan using the most pieces (ties: closer to room aspect). */
function best(cands: Plan[], roomW: number, roomH: number): Plan | null {
  if (!cands.length) return null
  const r = roomW / roomH
  return cands.sort((a, b) => b.pieces.length - a.pieces.length || Math.abs(a.widthCm / a.depthCm - r) - Math.abs(b.widthCm / b.depthCm - r))[0]
}

/** Generate track proposals that use the pieces in the catalog and fit the room (sizes in studs). */
export function generatePlans(inv: Inventory, roomW: number, roomH: number): { plans: Plan[]; reason?: string } {
  if (inv.curve < 16) return { plans: [], reason: `Für einen Rundkurs brauchst du mindestens 16 Kurven, im Katalog stehen ${inv.curve}.` }
  const plans: Plan[] = []
  const maxA = Math.min(40, Math.floor(inv.straight / 2))

  // 1. Oval / rounded rectangle
  {
    const c: Plan[] = []
    for (let a = 0; a <= maxA; a++)
      for (let b = 0; 2 * a + 2 * b <= inv.straight && b <= 30; b++) {
        const seq: Tok[] = [...rep<Tok>('S', a), ...corner(), ...rep<Tok>('S', b), ...corner(), ...rep<Tok>('S', a), ...corner(), ...rep<Tok>('S', b), ...corner()]
        const p = finalize('oval', 'Großer Rundkurs', 'Ein Oval, so groß wie dein Bestand und der Raum es erlauben.', build(seq), 0, roomW, roomH, inv)
        if (p) c.push(p)
      }
    const b = best(c, roomW, roomH)
    if (b) plans.push(b)
  }

  // 2. Oval with passing loop (needs one left + one right switch, 2 extra curves)
  if (inv.switchL >= 1 && inv.switchR >= 1 && inv.curve >= 18) {
    const c: Plan[] = []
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
        const p = finalize('passing', 'Rundkurs mit Ausweichgleis', 'Zwei Züge können sich auf dem Ausweichgleis begegnen oder überholen.', build(seq), 0, roomW, roomH, inv)
        if (p) c.push(p)
      }
    const b = best(c, roomW, roomH)
    if (b) plans.push(b)
  }

  // 3. Passing loop + two sidings (needs 2 left + 2 right switches)
  if (inv.switchL >= 2 && inv.switchR >= 2 && inv.curve >= 20) {
    const c: Plan[] = []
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
          const p = finalize('yard', 'Rundkurs mit Ausweich- und Abstellgleisen', 'Ausweichgleis unten, zwei Abstellgleise oben zum Parken von Zügen.', build(seq), 2, roomW, roomH, inv)
          if (p) c.push(p)
        }
    const b = best(c, roomW, roomH)
    if (b) plans.push(b)
  }

  // 4. Single siding (any one switch)
  if ((inv.switchL >= 1 || inv.switchR >= 1) && inv.curve >= 17) {
    const c: Plan[] = []
    const sw: Tok = inv.switchR >= 1 ? { sw: 'switchR', ci: 0, branch: ['P', 'S', 'S'] } : { sw: 'switchL', ci: 1, branch: ['P', 'S', 'S'] }
    for (let a = 2; a <= maxA; a++)
      for (let b = 0; b <= 20; b++) {
        const seq: Tok[] = [...rep<Tok>('S', a), ...corner(), ...rep<Tok>('S', b), ...corner(), sw, ...rep<Tok>('S', a - 2), ...corner(), ...rep<Tok>('S', b), ...corner()]
        const p = finalize('siding', 'Rundkurs mit Abstellgleis', 'Ein Oval mit einem Abstellgleis zum Parken eines Zuges. Braucht nur eine Weiche.', build(seq), 1, roomW, roomH, inv)
        if (p) c.push(p)
      }
    const b = best(c, roomW, roomH)
    if (b && !plans.some((x) => x.id === 'yard')) plans.push(b)
  }

  // 5. Two passing loops (top and bottom)
  if (inv.switchL >= 2 && inv.switchR >= 2 && inv.curve >= 20) {
    const c: Plan[] = []
    for (let m = 2; m <= maxA; m++)
      for (let b = 0; b <= 20; b++) {
        const loop: Tok[] = [{ sw: 'switchR', ci: 0, branch: ['P', ...rep<BTok>('S', m - 2), 'B'] }, ...rep<Tok>('S', m), { sw: 'switchL', ci: 1 }]
        const seq: Tok[] = [...loop, ...corner(), ...rep<Tok>('S', b), ...corner(), ...loop, ...corner(), ...rep<Tok>('S', b), ...corner()]
        const p = finalize('double', 'Rundkurs mit zwei Ausweichgleisen', 'Zwei Bahnhöfe: oben und unten je ein Ausweichgleis. Ideal für zwei oder drei Züge.', build(seq), 0, roomW, roomH, inv)
        if (p) c.push(p)
      }
    const b = best(c, roomW, roomH)
    if (b) plans.push(b)
  }

  // 6. Dog bone: narrow middle, wide loops at both ends (32 curves)
  if (inv.curve >= 32) {
    const c: Plan[] = []
    for (let a = 2; a <= maxA; a++)
      for (let e = 0; e <= 4; e++) {
        const end: Tok[] = ['R', 'R', ...rep<Tok>('S', e), ...rep<Tok>('L', 12), ...rep<Tok>('S', e), 'R', 'R']
        const seq: Tok[] = [...rep<Tok>('S', a), ...end, ...rep<Tok>('S', a), ...end]
        const p = finalize('dogbone', 'Hundeknochen', 'Zwei lange, eng beieinanderliegende Geraden mit großen Schleifen an den Enden. Sieht nach echter zweigleisiger Strecke aus.', build(seq), 0, roomW, roomH, inv)
        if (p) c.push(p)
      }
    const b = best(c, roomW, roomH)
    if (b) plans.push(b)
  }

  // 7. Peanut: oval with an inward bend on both long sides (32 curves)
  if (inv.curve >= 32) {
    const c: Plan[] = []
    for (let p0 = 0; p0 <= Math.min(10, maxA); p0++)
      for (let d = 0; d <= 3; d++)
        for (let b = 0; b <= 12; b++) {
          const dent: Tok[] = ['L', 'L', ...rep<Tok>('S', d), 'R', 'R', 'R', 'R', ...rep<Tok>('S', d), 'L', 'L']
          const side: Tok[] = [...rep<Tok>('S', p0), ...dent, ...rep<Tok>('S', p0)]
          const seq: Tok[] = [...side, ...corner(), ...rep<Tok>('S', b), ...corner(), ...side, ...corner(), ...rep<Tok>('S', b), ...corner()]
          const p = finalize('peanut', 'Erdnuss', 'Ein Rundkurs mit zwei Einbuchtungen, schön kurvig. Braucht 32 Kurven.', build(seq), 0, roomW, roomH, inv)
          if (p) c.push(p)
        }
    const b = best(c, roomW, roomH)
    if (b) plans.push(b)
  }

  if (!plans.length) return { plans, reason: 'Mit deinem Bestand passt keine Strecke in den Raum. Mach den Raum größer oder trag mehr Teile ein.' }
  return { plans }
}
