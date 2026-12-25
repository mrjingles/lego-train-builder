import { describe, expect, it } from 'vitest'
import { PIECES } from '../geometry'
import type { PieceType } from '../geometry'
import { attachPiece, autoClose, buildGraph, connWorld, findRoutes, flipPiece, insertStraight, movesToPieces, nudgeIntoRoom, outsideRoom, overlappingPieces, replacePiece, snapGroup, countPieces, emptyInventory } from '../layout'
import type { Piece } from '../layout'
import { generatePlans } from '../generator'
import { mergeDocs, defaultLayout } from '../store'
import type { Doc } from '../store'
import { findRuns } from '../planSvg'
import { setsFor } from '../sets'

type Seq = [PieceType, number][]
const rep = (t: PieceType, n: number, ci = 0): Seq => Array.from({ length: n }, () => [t, ci])
function chain(seq: Seq) {
  const out: Piece[] = []
  let end = { x: 0, y: 0, a: 0 }
  for (const [t, ci] of seq) {
    const p = attachPiece(t, ci, end)
    out.push(p)
    end = connWorld(p, PIECES[t].exits[ci][0])
  }
  return out
}
const oval = (n = 4) => chain([...rep('straight', n), ...rep('curve', 8), ...rep('straight', n), ...rep('curve', 8)])
const open = (ps: Piece[]) => buildGraph(ps).open.length
const inv = { ...emptyInventory(), straight: 60, curve: 40, switchL: 2, switchR: 2, crossover: 1 }
const passing = () => generatePlans(inv, 500, 400).plans.find((p) => p.id === 'passing')!.pieces

describe('replace', () => {
  it('puts a switch into a finished oval in place of two straights', () => {
    for (const i of [0, 1, 2, 3]) {
      const ps = oval()
      const r = replacePiece(ps, buildGraph(ps), ps[i].id, 'switchL', 0)!
      expect(countPieces(r.pieces)).toMatchObject({ straight: 6, switchL: 1 })
      expect(open(r.pieces)).toBe(1)
    }
  })
  it('turns the switch back into straights', () => {
    const ps = oval()
    const r = replacePiece(ps, buildGraph(ps), ps[1].id, 'switchR', 0)!
    const back = replacePiece(r.pieces, buildGraph(r.pieces), r.id, 'straight', 0)!
    expect(countPieces(back.pieces).straight).toBe(8)
    expect(open(back.pieces)).toBe(0)
  })
  it('carries the rest of an open track along', () => {
    const ps = chain(rep('straight', 3))
    const r = replacePiece(ps, buildGraph(ps), ps[1].id, 'curve', 0)!
    expect(open(r.pieces)).toBe(2)
    expect(r.pieces.length).toBe(3)
    const one = chain([['straight', 0], ['curve', 0], ['curve', 0]])
    expect(open(replacePiece(one, buildGraph(one), one[0].id, 'switchL', 0)!.pieces)).toBe(3)
  })
})

describe('insertStraight', () => {
  it('lengthens an oval on both sides', () => {
    const ps = oval()
    const r = insertStraight(ps, buildGraph(ps), ps[1].id)!
    expect(r.added.length).toBe(2)
    expect(open(r.pieces)).toBe(0)
    expect(overlappingPieces(r.pieces, buildGraph(r.pieces)).size).toBe(0)
  })
  it('keeps a passing loop closed', () => {
    const ps = passing()
    for (const p of ps.filter((q) => q.type === 'straight')) {
      const r = insertStraight(ps, buildGraph(ps), p.id)!
      expect(open(r.pieces)).toBe(0)
    }
  })
  it('adds one piece to an open track and none to a loose piece', () => {
    const ps = chain([...rep('straight', 2), ...rep('curve', 3)])
    const r = insertStraight(ps, buildGraph(ps), ps[0].id)!
    expect(r.added.length).toBe(1)
    expect(open(r.pieces)).toBe(2)
    expect(insertStraight([ps[0]], buildGraph([ps[0]]), ps[0].id)).toBeNull()
  })
})

describe('snapping and overlap', () => {
  it('lines up a pulled-apart half oval so that whole straights fit', () => {
    const ps = oval(3)
    const rightIds = new Set(ps.slice(2, 12).map((p) => p.id))
    const rest = ps.filter((p) => !rightIds.has(p.id) && p !== ps[12])
    const moving = ps.filter((p) => rightIds.has(p.id)).map((p) => ({ ...p, x: p.x + 17.5, y: p.y - 2 }))
    const s = snapGroup(moving, rest)
    expect(s.joint).not.toBeNull()
    expect(s.pieces[0].x - ps[2].x).toBeCloseTo(16)
    expect(s.pieces[0].y).toBeCloseTo(ps[2].y)
  })
  it('reports stacked pieces', () => {
    const a = attachPiece('straight', 0, { x: 0, y: 0, a: 0 })
    for (const [dx, dy] of [[0, 0], [3, 0], [0, 5]]) {
      const ps = [a, { ...a, id: 'b', x: a.x + dx, y: a.y + dy }]
      expect(overlappingPieces(ps, buildGraph(ps)).size).toBe(2)
    }
    const gap = [a, { ...a, id: 'b', x: a.x + 19 }]
    expect(overlappingPieces(gap, buildGraph(gap)).size).toBe(0)
    expect(buildGraph(gap).gaps.length).toBe(1)
  })
  it('nudges a track into the room', () => {
    const ps = oval().map((p) => ({ ...p, x: p.x - 100 }))
    expect(outsideRoom(nudgeIntoRoom(ps, 250, 200)!, 250, 200).size).toBe(0)
    expect(nudgeIntoRoom(ps, 50, 50)).toBeNull()
  })
})

describe('routes', () => {
  it('sets both switches of a passing loop', () => {
    const ps = passing()
    const { routes } = findRoutes(ps, buildGraph(ps))
    expect(routes.length).toBe(2)
    expect(routes.map((r) => Object.values(r.switchStates).join()).sort()).toEqual(['0,0', '1,1'])
  })
  it('stays fast and complete with ten switches', () => {
    const loop: Seq = [['switchR', 0], ['straight', 0], ['straight', 0], ['switchL', 1]]
    const main = chain([...Array(5)].flatMap(() => loop).concat(rep('curve', 8), rep('straight', 30), rep('curve', 8)))
    const extra = main.filter((p) => p.type === 'switchR').flatMap((p) => {
      const c = attachPiece('curve', 1, connWorld(p, 2))
      return [c, attachPiece('curve', 1, connWorld(c, 0))].slice(0, 1)
    })
    const ps = [...main, ...extra, ...main.filter((p) => p.type === 'switchL').map((p) => attachPiece('curve', 0, connWorld(p, 2)))]
    expect(open(ps)).toBe(0)
    const t = performance.now()
    const { routes } = findRoutes(ps, buildGraph(ps))
    expect(performance.now() - t).toBeLessThan(400)
    expect(routes.length).toBe(32)
  })
})

describe('auto close and flip', () => {
  it('closes a 30-piece straight', () => {
    const ps = chain(rep('straight', 30))
    const [a, b] = buildGraph(ps).open
    const r = autoClose(a, [b], null, ps)!
    expect(r.moves.length).toBe(46)
    expect(open([...ps, ...movesToPieces(a, r.moves, r.target)])).toBe(0)
  })
  it('turns a switch in a loop without breaking it', () => {
    const ps = oval()
    let r = replacePiece(ps, buildGraph(ps), ps[1].id, 'switchL', 0)!.pieces
    for (let i = 0; i < 3; i++) {
      r = flipPiece(r, buildGraph(r), r.find((p) => p.type === 'switchL')!.id)!
      expect(open(r)).toBe(1)
    }
  })
})

describe('generator variants', () => {
  it('finds the same kinds of plan in a portrait room', () => {
    const ids = (w: number, h: number) => generatePlans(inv, w, h).plans.map((p) => p.id).sort()
    expect(ids(190, 500)).toEqual(ids(500, 190))
  })
  it('offers smaller sizes that are closed and inside the room', () => {
    const big = generatePlans(inv, 500, 400).plans
    const small = generatePlans(inv, 500, 400, 'klein').plans
    expect(small[0].pieces.length).toBeLessThan(big[0].pieces.length)
    for (const p of [...big, ...small]) expect(outsideRoom(p.pieces, 500, 400).size).toBe(0)
  })
  it('uses the crossover for a double track', () => {
    const p = generatePlans(inv, 500, 400).plans.find((x) => x.id === 'twin')!
    expect(p.used.crossover).toBe(1)
    expect(open(p.pieces)).toBe(0)
  })
})

describe('several tabs', () => {
  const doc = (id: string, updatedAt: number, name = id): Doc => ({ id, updatedAt, layout: { ...defaultLayout(), name } })
  it('keeps the newer version of each track and what only one tab knows', () => {
    const out = mergeDocs([doc('a', 5, 'neu'), doc('b', 1)], [doc('a', 2, 'alt'), doc('c', 3)], {})
    expect(out.map((d) => d.layout.name).sort()).toEqual(['b', 'c', 'neu'])
  })
  it('does not bring deleted tracks back unless they were changed later', () => {
    expect(mergeDocs([doc('a', 5)], [doc('b', 9)], { a: 6, b: 6 }).map((d) => d.id)).toEqual(['b'])
  })
})

describe('shopping', () => {
  it('turns missing pieces into sets', () => {
    expect(setsFor({ straight: 17, curve: 6, switchL: 1 }).sets.map((s) => [s.no, s.n])).toEqual([['60205', 2], ['60238', 1]])
    expect(setsFor({ curve: 4, switchR: 1 }).sets.map((s) => [s.no, s.n])).toEqual([['60238', 1]])
    expect(setsFor({ crossover: 1 })).toEqual({ sets: [], rest: ['crossover'] })
  })
})

describe('building plan', () => {
  it('counts pieces in a row', () => {
    const ps = oval()
    expect(findRuns(ps, buildGraph(ps)).map((r) => r.pieces.length).sort()).toEqual([4, 4, 8, 8])
    const s = chain([['curve', 0], ['curve', 0], ['curve', 1]])
    expect(findRuns(s, buildGraph(s)).map((r) => r.pieces.length)).toEqual([2, 1])
  })
})
