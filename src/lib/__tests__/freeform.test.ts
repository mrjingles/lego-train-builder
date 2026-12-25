import { describe, expect, it } from 'vitest'
import { suggestPlans } from '../freeform'
import type { Plan } from '../generator'
import { buildGraph, countPieces, emptyInventory, findRoutes, outsideRoom, overlappingPieces } from '../layout'
import type { Inventory } from '../layout'
import type { PieceType } from '../geometry'

const small = { ...emptyInventory(), straight: 16, curve: 16 }
const medium = { ...emptyInventory(), straight: 48, curve: 32, switchL: 2, switchR: 2, crossover: 1 }
const free = (plans: Plan[]) => plans.filter((p) => p.id.startsWith('free'))
const loops = (p: Plan) => findRoutes(p.pieces, buildGraph(p.pieces)).routes.filter((r) => r.loop).length

function check(p: Plan, inv: Inventory, w: number, h: number) {
  const g = buildGraph(p.pieces)
  const used = countPieces(p.pieces)
  for (const t of Object.keys(used) as PieceType[]) expect(used[t], `${p.name}: ${t}`).toBeLessThanOrEqual(inv[t])
  expect(overlappingPieces(p.pieces, g).size, p.name).toBe(0)
  expect(outsideRoom(p.pieces, w, h).size, p.name).toBe(0)
  expect(g.gaps.length, p.name).toBe(0)
  expect(loops(p), p.name).toBeGreaterThan(0)
}

describe('free-form proposals', () => {
  it('only uses the catalog, closes and stays in the room', async () => {
    const cases: [Inventory, number, number][] = [
      [small, 250, 190],
      [medium, 375, 250],
      [medium, 250, 375],
      [{ ...small, straight: 24, curve: 21, switchL: 2 }, 300, 220],
      [{ ...small, straight: 0 }, 130, 130],
    ]
    for (const [inv, w, h] of cases)
      for (const size of ['gross', 'klein'] as const) {
        const { plans } = await suggestPlans(inv, w, h, size)
        expect(plans.length).toBeGreaterThan(0)
        for (const p of plans) check(p, inv, w, h)
      }
  }, 60000)
  it('offers different kinds of track, with several ways round', async () => {
    const plans = free((await suggestPlans(medium, 375, 250)).plans)
    expect(plans.length).toBeGreaterThanOrEqual(5)
    expect(new Set(plans.map((p) => p.name)).size).toBe(plans.length)
    expect(plans.some((p) => p.name.includes('Abkürzung'))).toBe(true)
    expect(plans.some((p) => p.name.includes('Bahnhof'))).toBe(true)
    expect(Math.max(...plans.map(loops))).toBeGreaterThanOrEqual(4)
  }, 60000)
  it('has other ideas for another seed', async () => {
    const shape = (ps: Plan[]) => JSON.stringify(free(ps).map((p) => p.pieces.map((q) => [q.type, Math.round(q.x), Math.round(q.y)])))
    const [a, b] = [await suggestPlans(small, 250, 190, 'gross', 1), await suggestPlans(small, 250, 190, 'gross', 2)]
    expect(shape(a.plans)).not.toBe(shape(b.plans))
  }, 60000)
  it('explains when nothing is possible and stops when told to', async () => {
    expect((await suggestPlans({ ...small, curve: 8 }, 300, 300)).reason).toMatch(/16 Kurven/)
    expect((await suggestPlans(small, 250, 190, 'gross', 1, () => false)).plans).toEqual([])
  })
})
