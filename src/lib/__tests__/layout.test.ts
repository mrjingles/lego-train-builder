import { describe, expect, it } from 'vitest'
import { PIECES } from '../geometry'
import type { PieceType } from '../geometry'
import { attachPiece, autoClose, bounds, buildGraph, centerInRoom, connWorld, findRoutes, flipPiece, movesToPieces, overlappingPieces, rotateSection } from '../layout'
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

describe('editing', () => {
  const track = (seq: [PieceType, number][]) => {
    const pieces = chain(seq)
    return { pieces, g: buildGraph(pieces) }
  }
  it('flipping a piece in the middle keeps the track joined', () => {
    const { pieces, g } = track([['straight', 0], ['curve', 0], ['straight', 0], ['straight', 0]])
    const out = flipPiece(pieces, g, pieces[1].id)!
    expect(buildGraph(out).open.length).toBe(2)
    // curve now bends the other way: the far end is mirrored
    const far = (ps: Piece[]) => connWorld(ps[3], 1)
    expect(far(out).y).toBeCloseTo(-far(pieces).y)
    expect(far(out).x).toBeCloseTo(far(pieces).x)
  })
  it('flipping a switch cycles through its three ends and comes back', () => {
    const { pieces } = track([['straight', 0], ['switchR', 0]])
    let ps = pieces
    for (let i = 0; i < 3; i++) {
      ps = flipPiece(ps, buildGraph(ps), ps[1].id)!
      expect(buildGraph(ps).open.length).toBe(3)
    }
    expect(ps[1].x).toBeCloseTo(pieces[1].x)
    expect(ps[1].rot % 360).toBeCloseTo(pieces[1].rot % 360)
  })
  it('a straight cannot be flipped', () => {
    const { pieces, g } = track([['straight', 0]])
    expect(flipPiece(pieces, g, pieces[0].id)).toBeNull()
  })
  it('rotating a loop keeps it closed', () => {
    const { pieces, g } = track([...Array(16)].map(() => ['curve', 0]))
    expect(buildGraph(rotateSection(pieces, g, pieces[3].id)).open.length).toBe(0)
  })
  it('centres the track in the room', () => {
    const b = bounds(centerInRoom(track([['straight', 0], ['curve', 0]]).pieces, 200, 100))
    expect((b.minX + b.maxX) / 2).toBeCloseTo(100)
    expect((b.minY + b.maxY) / 2).toBeCloseTo(50)
  })
  it('reports pieces on top of each other, but not a proper loop or siding', () => {
    const { pieces, g } = track([['straight', 0], ['straight', 0]])
    expect(overlappingPieces(pieces, g).size).toBe(0)
    const across = attachPiece('straight', 0, { x: -8, y: -8, a: 90 })
    const all = [...pieces, across]
    expect(overlappingPieces(all, buildGraph(all)).has(across.id)).toBe(true)
    const siding = chain([['switchL', 0], ['straight', 0], ['straight', 0]])
    siding.push(attachPiece('curve', 0, connWorld(siding[0], 2)))
    expect(overlappingPieces(siding, buildGraph(siding)).size).toBe(0)
  })
  it('auto close never lays track over itself', () => {
    for (const seq of [[['straight', 0], ['curve', 0], ['curve', 0], ['straight', 0], ['curve', 1], ['straight', 0]], [['switchR', 0], ['straight', 0], ['curve', 0]]] as [PieceType, number][][]) {
      const { pieces, g } = track(seq)
      const [a, ...rest] = [...g.open].reverse()
      const res = autoClose(a, rest, null, pieces)
      expect(res).not.toBeNull()
      const all = [...pieces, ...movesToPieces(a, res!.moves)]
      expect(overlappingPieces(all, buildGraph(all)).size).toBe(0)
    }
  })
})

import { defaultLayout, parseLayout } from '../store'
describe('auto close search', () => {
  it('closes a long straight into an oval', () => {
    const pieces = chain([...Array(12)].map(() => ['straight', 0]))
    const g = buildGraph(pieces)
    const [a, b] = g.open
    const res = autoClose(a, [b], null, pieces)
    expect(res?.moves.length).toBe(28)
    const free = autoClose(a, [b], { straight: 12, curve: 16 }, pieces, null)
    expect(free?.moves.length).toBe(28)
  })
})
describe('parseLayout', () => {
  it('round-trips a saved track', () => {
    const l = { ...defaultLayout(), name: 'Test', pieces: chain([['straight', 0], ['switchL', 0]]) }
    expect(parseLayout(JSON.parse(JSON.stringify(l)))).toEqual(l)
  })
  it('rejects things that are not a track', () => {
    for (const x of [null, 5, 'a', {}, { pieces: 3 }]) expect(parseLayout(x)).toBeNull()
  })
  it('drops broken pieces and repairs the room instead of crashing', () => {
    const l = parseLayout({ pieces: [{ type: 'rocket', x: 0, y: 0, rot: 0 }, { type: 'toString', x: 0, y: 0, rot: 0 }, { type: 'curve', x: 'a', y: 0, rot: 0 }, { type: 'curve', x: 1, y: 0, rot: 0 }], room: { widthCm: -5, floor: 'lava' } })!
    expect(l.pieces.length).toBe(1)
    expect(l.pieces[0].id).toBeTruthy()
    expect(l.room).toEqual({ widthCm: 20, depthCm: 150, floor: 'parkett' })
  })
})
