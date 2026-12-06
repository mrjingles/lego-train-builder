import { describe, expect, it } from 'vitest'
import { PIECES } from '../geometry'
import type { PieceType } from '../geometry'
import { attachPiece, autoClose, buildGraph, connWorld, findRoutes, movesToPieces } from '../layout'
import type { Piece, WorldConn } from '../layout'

function chain(seq: [PieceType, number][], start: WorldConn = { pieceId: '', ci: 0, x: 0, y: 0, a: 180 }) {
  const pieces: Piece[] = []
  let end = start
  for (const [t, ci] of seq) {
    const p = attachPiece(t, ci, end)
    pieces.push(p)
    end = connWorld(p, PIECES[t].exits[ci][0])
  }
  return pieces
}

describe('geometry', () => {
  it('16 curves make a closed circle', () => {
    const pieces = chain([...Array(16)].map(() => ['curve', 0]))
    expect(buildGraph(pieces).open.length).toBe(0)
  })
  it('oval with straights closes', () => {
    const half: [PieceType, number][] = [...Array(8)].map(() => ['curve', 0])
    const pieces = chain([['straight', 0], ['straight', 0], ...half, ['straight', 0], ['straight', 0], ...half])
    expect(buildGraph(pieces).open.length).toBe(0)
    expect(findRoutes(pieces, buildGraph(pieces)).routes.length).toBe(1)
  })
  it('oval with a switch has 2 routes (loop + siding)', () => {
    const half: [PieceType, number][] = [...Array(8)].map(() => ['curve', 0])
    const pieces = chain([['switchL', 0], ['straight', 0], ['straight', 0], ...half, ['straight', 0], ['straight', 0], ['straight', 0], ['straight', 0], ...half])
    const g = buildGraph(pieces)
    expect(g.open.length).toBe(1)
    const r = findRoutes(pieces, g).routes
    expect(r.length).toBe(2)
    expect(r.filter((x) => x.loop).length).toBe(1)
  })
  it('auto close completes a half circle', () => {
    const pieces = chain([...Array(8)].map(() => ['curve', 0]))
    const g = buildGraph(pieces)
    const [a, b] = g.open
    const res = autoClose(a, [b], null)
    expect(res).not.toBeNull()
    const all = [...pieces, ...movesToPieces(a, res!.moves)]
    expect(buildGraph(all).open.length).toBe(0)
    expect(res!.moves.length).toBe(8)
  })
})

describe('switch geometry (from photos)', () => {
  it('switch + counter curve gives a parallel track 16 studs away', () => {
    const sw = attachPiece('switchR', 0, { x: 0, y: 0, a: 0 })
    const c = attachPiece('curve', 1, connWorld(sw, 2))
    const end = connWorld(c, 0)
    expect(Math.abs(end.y - 16)).toBeLessThan(0.01)
    expect(Math.round(end.a)).toBe(0)
  })
  it('crossover has 2 straight + 2 diverging routes', () => {
    const x = attachPiece('crossover', 0, { x: 0, y: 0, a: 0 })
    expect(connWorld(x, 3).y).toBeCloseTo(16)
  })
})

import { generatePlans } from '../generator'
import { emptyInventory } from '../layout'
describe('generator', () => {
  it('builds closed proposals from inventory', () => {
    const inv = { ...emptyInventory(), straight: 30, curve: 24, switchL: 2, switchR: 2 }
    const { plans } = generatePlans(inv, 400 / 0.8, 300 / 0.8)
    expect(plans.map((p) => p.id)).toEqual(['oval', 'passing', 'yard', 'double'])
    for (const p of plans) {
      const used = p.used
      expect(used.straight).toBeLessThanOrEqual(30)
      expect(used.curve).toBeLessThanOrEqual(24)
    }
  })
  it('explains when curves are missing', () => {
    expect(generatePlans({ ...emptyInventory(), straight: 10, curve: 8 }, 300, 300).reason).toMatch(/16 Kurven/)
  })
})
