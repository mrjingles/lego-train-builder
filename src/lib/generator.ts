import { PIECES, STUD_CM, angDiff } from './geometry'
import type { PieceType } from './geometry'
import type { Inventory, Piece } from './layout'
import { attachPiece, bounds, buildGraph, connWorld, countPieces } from './layout'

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

function finalize(id: string, name: string, desc: string, pieces: Piece[], expectedOpen: number, roomW: number, roomH: number, inv: Inventory): Plan | null {
  const g = buildGraph(pieces)
  if (g.open.length !== expectedOpen) return null
  const used = countPieces(pieces)
  if (!fits(used, inv)) return null
  const b = bounds(pieces)
  const w = b.maxX - b.minX + 8
  const h = b.maxY - b.minY + 8
  if (w > roomW - 4 || h > roomH - 4) return null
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

  if (!plans.length) return { plans, reason: 'Mit deinem Bestand passt keine Strecke in den Raum. Mach den Raum größer oder trag mehr Teile ein.' }
  return { plans }
}
