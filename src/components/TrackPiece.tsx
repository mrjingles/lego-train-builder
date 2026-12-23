import { memo } from 'react'
import { PIECES, offsetLine, pathPoints, ptsToD } from '../lib/geometry'
import type { PieceType } from '../lib/geometry'

type Props = {
  type: PieceType
  state?: number
  selected?: boolean
  /** outside the room */
  warn?: boolean
  /** lies on another piece */
  over?: boolean
  ghost?: boolean
}

const geomCache = new Map<string, { base: string; l: string; r: string }[]>()
function geom(type: PieceType) {
  let g = geomCache.get(type)
  if (!g) {
    g = PIECES[type].paths.map((_, i) => {
      const pts = pathPoints(type, i).pts
      return { base: ptsToD(pts), l: ptsToD(offsetLine(pts, -2.6)), r: ptsToD(offsetLine(pts, 2.6)) }
    })
    geomCache.set(type, g)
  }
  return g
}

/** Renders a track piece in local coordinates. */
export const TrackPiece = memo(function TrackPiece({ type, state = 0, selected, warn, over, ghost }: Props) {
  const def = PIECES[type]
  const g = geom(type)
  const isActive = (i: number) => !def.pathState || def.pathState[i] === state
  const idx = g.map((_, i) => i)
  const order = [...idx.filter((i) => !isActive(i)), ...idx.filter(isActive)]
  return (
    <g opacity={ghost ? 0.55 : 1}>
      {selected && g.map((p, i) => <path key={'s' + i} d={p.base} className="trk-sel" />)}
      {warn && g.map((p, i) => <path key={'w' + i} d={p.base} className="trk-warn" />)}
      {over && g.map((p, i) => <path key={'o' + i} d={p.base} className="trk-over" />)}
      {order.map((i) => (
        <g key={i} className={isActive(i) ? undefined : 'trk-inactive'}>
          <path d={g[i].base} className={ghost ? 'trk-base ghost' : 'trk-base'} />
          <path d={g[i].base} className="trk-ties" />
          <path d={g[i].l} className="trk-rail" />
          <path d={g[i].r} className="trk-rail" />
        </g>
      ))}
    </g>
  )
})

/** Invisible wide stroke along the piece, so that thin track is easy to hit with a finger. */
export const PieceHit = memo(function PieceHit({ type, width }: { type: PieceType; width: number }) {
  return geom(type).map((p, i) => <path key={i} d={p.base} strokeWidth={width} />)
})

/** Small icon for palette buttons. */
export function PieceIcon({ type, flip }: { type: PieceType; flip?: boolean }) {
  const def = PIECES[type]
  const g = geom(type)
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (let i = 0; i < def.paths.length; i++)
    for (const p of pathPoints(type, i).pts) {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y)
    }
  const pad = 5
  const w = maxX - minX + pad * 2
  const h = maxY - minY + pad * 2
  const s = Math.max(w, h)
  const vb = `${minX - pad - (s - w) / 2} ${minY - pad - (s - h) / 2} ${s} ${s}`
  return (
    <svg viewBox={vb} className="piece-icon" style={flip ? { transform: 'scaleY(-1)' } : undefined}>
      {g.map((p, i) => (
        <g key={i}>
          <path d={p.base} className="trk-base" />
          <path d={p.l} className="trk-rail" />
          <path d={p.r} className="trk-rail" />
        </g>
      ))}
    </svg>
  )
}
