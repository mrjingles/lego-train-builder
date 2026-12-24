import type { PieceType } from './geometry'

/** Sets on sale that contain track. */
export const TRACK_SETS: { no: string; name: string; parts: Partial<Record<PieceType, number>> }[] = [
  { no: '60205', name: 'Schienen', parts: { straight: 16, curve: 4 } },
  { no: '60238', name: 'Weichen', parts: { switchL: 1, switchR: 1, curve: 4 } },
]

/** How many sets cover the missing pieces, and what no current set contains. */
export function setsFor(missing: Partial<Record<PieceType, number>>): { sets: { no: string; name: string; n: number }[]; rest: PieceType[] } {
  const m = (t: PieceType) => missing[t] ?? 0
  const switches = Math.max(m('switchL'), m('switchR'))
  const tracks = Math.max(Math.ceil(m('straight') / 16), Math.ceil(Math.max(0, m('curve') - 4 * switches) / 4))
  const sets = [tracks, switches].map((n, i) => ({ no: TRACK_SETS[i].no, name: TRACK_SETS[i].name, n })).filter((s) => s.n)
  return { sets, rest: (['crossover', 'crossing'] as PieceType[]).filter((t) => m(t)) }
}
