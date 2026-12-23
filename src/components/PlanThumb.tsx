import { PIECES, pathPoints, ptsToD, toWorld } from '../lib/geometry'
import { bounds } from '../lib/layout'
import type { Piece } from '../lib/layout'

/** Small preview picture of a track. */
export function PlanThumb({ pieces }: { pieces: Piece[] }) {
  if (!pieces.length) return <div className="plan-thumb empty">leer</div>
  const b = bounds(pieces)
  const pad = 8
  const vb = `${b.minX - pad} ${b.minY - pad} ${b.maxX - b.minX + 2 * pad} ${b.maxY - b.minY + 2 * pad}`
  const d = pieces
    .flatMap((p) => PIECES[p.type].paths.map((_, i) => ptsToD(pathPoints(p.type, i).pts.map((q) => toWorld(p, q)))))
    .join('')
  return (
    <svg viewBox={vb} className="plan-thumb" preserveAspectRatio="xMidYMid meet">
      <path d={d} fill="none" stroke="#55585a" strokeWidth={8} />
      <path d={d} fill="none" stroke="#c9cdd1" strokeWidth={1.5} />
    </svg>
  )
}
