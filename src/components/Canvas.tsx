import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type React from 'react'
import type { PointerEvent as RPE } from 'react'
import { PIECES, STUD_CM, ptsToD, toWorld } from '../lib/geometry'
import type { Graph, Piece, Route, WorldConn } from '../lib/layout'
import { key, routePoints, sectionOf, snapPiece, worldConnectors } from '../lib/layout'
import type { Editor, Layout } from '../lib/store'
import { FloorPatterns } from './FloorPatterns'
import { PieceHit, TrackPiece } from './TrackPiece'
import { TRACK_CSS } from '../lib/trackCss'

export const ROUTE_COLORS = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#42d4f4', '#f032e6', '#bfef45', '#469990', '#9a6324', '#800000', '#000075']

export type Camera = { cx: number; cy: number; z: number }
/** Screen pixels at each edge that are covered by panels. */
export type Insets = { l: number; t: number; r: number; b: number }
export type CanvasHandle = {
  fit: () => void
  /** Middle of the uncovered part of the canvas, in studs. */
  center: () => { x: number; y: number }
  /** Pan just enough that a point is comfortably in view. */
  reveal: (p: { x: number; y: number }) => void
  svg: () => SVGSVGElement | null
  zoom: (f: number) => void
}

const Z_MIN = 0.2
const Z_MAX = 40
const clampZ = (z: number) => Math.min(Z_MAX, Math.max(Z_MIN, z))

type Props = {
  ed: Editor
  graph: Graph
  outside: Set<string>
  overlap: Set<string>
  getInsets: () => Insets
  routes: Route[]
  showRoutes: boolean
  highlightRoute: number | null
  ghost: Piece[]
  onToggleSwitch: (id: string) => void
  moveAll?: boolean
  dimPieces?: boolean
  onBusy?: (busy: boolean) => void
  routeColors?: string[]
}

type Drag =
  /** `tap`: piece to select if the finger doesn't move */
  | { kind: 'pan'; sx: number; sy: number; cam: Camera; moved: boolean; tap?: string }
  | { kind: 'piece'; ids: string[]; sx: number; sy: number; orig: Layout; start: Map<string, Piece>; moved: boolean }
  | null

export const Canvas = forwardRef<CanvasHandle, Props>(function Canvas(
  { ed, graph, outside, overlap, getInsets, routes, showRoutes, highlightRoute, ghost, onToggleSwitch, moveAll, onBusy, dimPieces, routeColors = ROUTE_COLORS },
  ref,
) {
  const svgRef = useRef<SVGSVGElement>(null)
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight })
  const { layout } = ed
  const roomW = layout.room.widthCm / STUD_CM
  const roomH = layout.room.depthCm / STUD_CM
  const [cam, setCam] = useState<Camera>(() => ({ cx: roomW / 2, cy: roomH / 2, z: Math.min(window.innerWidth / (roomW * 1.4), window.innerHeight / (roomH * 1.4)) }))
  const drag = useRef<Drag>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinch = useRef<{ d: number; mx: number; my: number; cam: Camera } | null>(null)

  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])


  const fit = () => {
    let minX = 0, minY = 0, maxX = roomW, maxY = roomH
    for (const c of [...graph.conns, ...ghost.flatMap(worldConnectors)]) {
      minX = Math.min(minX, c.x); minY = Math.min(minY, c.y); maxX = Math.max(maxX, c.x); maxY = Math.max(maxY, c.y)
    }
    const i = getInsets()
    const vw = Math.max(80, size.w - i.l - i.r)
    const vh = Math.max(80, size.h - i.t - i.b)
    const margin = 34 // px, leaves room for the size labels
    const z = clampZ(Math.min((vw - 2 * margin) / (maxX - minX), (vh - 2 * margin) / (maxY - minY)))
    setCam({ cx: (minX + maxX) / 2 - (i.l - i.r) / 2 / z, cy: (minY + maxY) / 2 - (i.t - i.b) / 2 / z, z })
  }

  const reveal = (p: { x: number; y: number }) => {
    const i = getInsets()
    setCam((c) => {
      const sx = (p.x - c.cx) * c.z + size.w / 2
      const sy = (p.y - c.cy) * c.z + size.h / 2
      const push = (v: number, lo: number, hi: number) => {
        const m = Math.min(70, (hi - lo) / 3)
        return v < lo + m ? v - lo - m : v > hi - m ? v - hi + m : 0
      }
      const dx = push(sx, i.l, size.w - i.r)
      const dy = push(sy, i.t, size.h - i.b)
      return dx || dy ? { ...c, cx: c.cx + dx / c.z, cy: c.cy + dy / c.z } : c
    })
  }

  // show the whole room when a track is opened or the screen is turned
  useLayoutEffect(fit, [ed.docId, size.w]) // eslint-disable-line react-hooks/exhaustive-deps

  useImperativeHandle(ref, () => ({
    fit,
    reveal,
    center: () => {
      const i = getInsets()
      return { x: cam.cx + (i.l - i.r) / 2 / cam.z, y: cam.cy + (i.t - i.b) / 2 / cam.z }
    },
    svg: () => svgRef.current,
    zoom: (f: number) => setCam((c) => ({ ...c, z: clampZ(c.z * f) })),
  }))

  useEffect(() => {
    const el = svgRef.current!
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))
      setCam((c) => {
        const z = clampZ(c.z * f)
        const rect = el.getBoundingClientRect()
        const sx = e.clientX - rect.left
        const sy = e.clientY - rect.top
        const wx = c.cx + (sx - size.w / 2) / c.z
        const wy = c.cy + (sy - size.h / 2) / c.z
        return { z, cx: wx - (sx - size.w / 2) / z, cy: wy - (sy - size.h / 2) / z }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [size])

  const onDown = (e: RPE, pieceId?: string) => {
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, cam }
      // a second finger turns a drag into zooming: put the piece back
      const d = drag.current
      if (d?.kind === 'piece' && d.moved) {
        ed.setLive((l) => ({ ...l, pieces: d.orig.pieces }))
        onBusy?.(false)
      }
      drag.current = null
      return
    }
    // With a finger, a piece must be selected before it can be dragged. Otherwise it is
    // far too easy to tear the track apart while panning.
    const grab = pieceId && (moveAll || e.pointerType !== 'touch' || ed.selected === pieceId)
    if (pieceId) e.stopPropagation()
    if (pieceId && grab) {
      const ids = moveAll ? layout.pieces.map((p) => p.id) : e.shiftKey ? [...sectionOf(pieceId, graph)] : [pieceId]
      drag.current = { kind: 'piece', ids, sx: e.clientX, sy: e.clientY, orig: layout, start: new Map(layout.pieces.filter((p) => ids.includes(p.id)).map((p) => [p.id, p])), moved: false }
    } else {
      drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, cam, moved: false, tap: pieceId }
    }
  }

  const onMove = (e: RPE) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      const d = Math.hypot(a.x - b.x, a.y - b.y)
      const c = pinch.current.cam
      const z = clampZ((c.z * d) / pinch.current.d)
      // keep the spot between the fingers under the fingers
      const wx = c.cx + (pinch.current.mx - size.w / 2) / c.z
      const wy = c.cy + (pinch.current.my - size.h / 2) / c.z
      setCam({ z, cx: wx - ((a.x + b.x) / 2 - size.w / 2) / z, cy: wy - ((a.y + b.y) / 2 - size.h / 2) / z })
      return
    }
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.sx
    const dy = e.clientY - d.sy
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    if (!d.moved && d.kind === 'piece') onBusy?.(true)
    d.moved = true
    if (d.kind === 'pan') {
      setCam({ ...d.cam, cx: d.cam.cx - dx / d.cam.z, cy: d.cam.cy - dy / d.cam.z })
    } else {
      ed.setLive((l) => ({
        ...l,
        pieces: l.pieces.map((p) => {
          const s = d.start.get(p.id)
          return s ? { ...p, x: s.x + dx / cam.z, y: s.y + dy / cam.z } : p
        }),
      }))
    }
  }

  const onUp = (e: RPE, pieceId?: string) => {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) pinch.current = null
    const d = drag.current
    drag.current = null
    onBusy?.(false)
    if (!d) return
    if (d.kind === 'pan') {
      if (!d.moved) ed.setSelected(d.tap ?? null)
      return
    }
    if (!d.moved) {
      ed.setSelected(pieceId ?? d.ids[0])
      return
    }
    // snap after drag
    ed.setLive((l) => {
      let pieces = l.pieces
      if (d.ids.length === 1) {
        const p = pieces.find((x) => x.id === d.ids[0])!
        const snapped = snapPiece(p, pieces)
        pieces = pieces.map((x) => (x.id === p.id ? snapped : x))
      } else {
        // snap the group: find best offset from any group connector to outside open end
        const moving = pieces.filter((x) => d.ids.includes(x.id))
        const rest = pieces.filter((x) => !d.ids.includes(x.id))
        let best: { dx: number; dy: number; dist: number } | null = null
        for (const p of moving) {
          const s = snapPiece(p, [...rest, p])
          if (s !== p) {
            const dist = Math.hypot(s.x - p.x, s.y - p.y)
            if (Math.abs(s.rot - p.rot) < 0.01 && (!best || dist < best.dist)) best = { dx: s.x - p.x, dy: s.y - p.y, dist }
          }
        }
        if (best) pieces = pieces.map((x) => (d.ids.includes(x.id) ? { ...x, x: x.x + best!.dx, y: x.y + best!.dy } : x))
      }
      return { ...l, pieces }
    })
    ed.pushHistory(d.orig)
    ed.setSelected(d.ids.length === 1 ? d.ids[0] : null)
  }

  const vb = `${cam.cx - size.w / 2 / cam.z} ${cam.cy - size.h / 2 / cam.z} ${size.w / cam.z} ${size.h / cam.z}`
  const routeIdx = highlightRoute
  const activeKey = ed.activeEnd ? key(ed.activeEnd) : null
  const markerR = Math.max(1.6, 7 / cam.z)

  const pieceProps = (p: Piece) => ({
    transform: `translate(${p.x} ${p.y}) rotate(${p.rot})`,
    onPointerDown: (e: RPE) => onDown(e, p.id),
    onPointerUp: (e: RPE) => {
      e.stopPropagation()
      onUp(e, p.id)
    },
    onDoubleClick: (e: React.MouseEvent) => {
      e.stopPropagation()
      if (PIECES[p.type].isSwitch) onToggleSwitch(p.id)
    },
  })

  return (
    <svg
      ref={svgRef}
      className="canvas"
      width={size.w}
      height={size.h}
      viewBox={vb}
      onPointerDown={(e) => onDown(e)}
      onPointerMove={onMove}
      onPointerUp={(e) => onUp(e)}
      onPointerCancel={(e) => onUp(e)}
    >
      <style>{TRACK_CSS}</style>
      <FloorPatterns />
      <rect x={-100000} y={-100000} width={200000} height={200000} style={{ fill: 'var(--canvas-bg, #e8eaed)' }} />
      <GridLines cam={cam} size={size} />
      <g className="room">
        <rect x={0} y={0} width={roomW} height={roomH} fill={`url(#floor-${layout.room.floor})`} />
        <rect x={0} y={0} width={roomW} height={roomH} fill="none" style={{ stroke: 'var(--room-line, #3c4043)' }} strokeWidth={Math.max(0.5, 2 / cam.z)} />
        <text x={roomW / 2} y={-6 / Math.min(1, cam.z) - 2} className="room-label" fontSize={Math.max(4, 13 / cam.z)} textAnchor="middle">
          {layout.room.widthCm} cm
        </text>
        <text x={-8 / Math.min(1, cam.z) - 2} y={roomH / 2} className="room-label" fontSize={Math.max(4, 13 / cam.z)} textAnchor="middle" transform={`rotate(-90 ${-8 / Math.min(1, cam.z) - 2} ${roomH / 2})`}>
          {layout.room.depthCm} cm
        </text>
      </g>

      <g className="hits">
        {layout.pieces.map((p) => (
          <g key={p.id} {...pieceProps(p)}>
            <PieceHit type={p.type} width={Math.max(8, 30 / cam.z)} />
          </g>
        ))}
      </g>

      <g opacity={dimPieces ? 0.15 : 1}>
        {layout.pieces.map((p) => (
          <g key={p.id} className="piece" {...pieceProps(p)}>
            <TrackPiece type={p.type} state={p.state} selected={ed.selected === p.id} warn={outside.has(p.id)} over={overlap.has(p.id)} />
          </g>
        ))}
      </g>

      {ghost.map((p) => (
        <g key={p.id} transform={`translate(${p.x} ${p.y}) rotate(${p.rot})`} pointerEvents="none">
          <TrackPiece type={p.type} ghost />
        </g>
      ))}

      {showRoutes && routes.length > 0 && (
        <g pointerEvents="none">
          {routes.map((r, i) => {
            if (routeIdx != null && routeIdx !== i) return null
            const pts = routePoints(r, graph.byId)
            const off = routeIdx != null ? 0 : (i - (routes.length - 1) / 2) * 1.1
            return (
              <path
                key={r.key}
                d={ptsToD(off ? shift(pts, off) : pts)}
                fill="none"
                stroke={routeColors[i % routeColors.length]}
                strokeWidth={routeIdx != null ? 2.2 : 1.1}
                strokeLinejoin="round"
                strokeLinecap="round"
                opacity={0.9}
              />
            )
          })}
        </g>
      )}

      {/* switch levers */}
      {layout.pieces
        .filter((p) => PIECES[p.type].isSwitch)
        .map((p) => {
          const pos = toWorld(p, p.type === 'crossover' ? { x: 24, y: 8 } : { x: 6, y: p.type === 'switchR' ? -11 : 11 })
          return (
            <g
              key={'lv' + p.id}
              className="lever"
              transform={`translate(${pos.x} ${pos.y})`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                onToggleSwitch(p.id)
              }}
            >
              <circle r={18 / cam.z} className="touch" />
              <circle r={Math.max(3, 9 / cam.z)} className={p.state === 1 ? 'lever-bg div' : 'lever-bg'} />
              <text fontSize={Math.max(3, 9 / cam.z)} textAnchor="middle" dominantBaseline="central">
                {p.state === 1 ? (p.type === 'crossover' ? '✕' : '↗') : (p.type === 'crossover' ? '=' : '→')}
              </text>
            </g>
          )
        })}

      {/* gaps */}
      {graph.gaps.map((g, i) => (
        <line key={'gap' + i} x1={g.a.x} y1={g.a.y} x2={g.b.x} y2={g.b.y} className="gap" strokeWidth={Math.max(0.8, 3 / cam.z)} />
      ))}

      {/* open ends */}
      {graph.open.map((c: WorldConn) => {
        const k = key(c)
        const active = k === activeKey
        return (
          <g
            key={'o' + k}
            className={active ? 'end active' : 'end'}
            transform={`translate(${c.x} ${c.y}) rotate(${c.a})`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              ed.setActiveEnd({ pieceId: c.pieceId, ci: c.ci })
            }}
          >
            <circle r={Math.max(markerR, 16 / cam.z)} className="touch" />
            <circle r={active ? markerR * 1.4 : markerR} className="dot" />
            {active && <path d={`M${markerR * 0.2} ${-markerR * 0.7} L${markerR * 1.1} 0 L${markerR * 0.2} ${markerR * 0.7}`} className="end-arrow" strokeWidth={markerR * 0.3} />}
          </g>
        )
      })}
    </svg>
  )
})

function shift(pts: { x: number; y: number }[], d: number) {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)]
    const b = pts[Math.min(pts.length - 1, i + 1)]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const l = Math.hypot(dx, dy) || 1
    return { x: p.x - (dy / l) * d, y: p.y + (dx / l) * d }
  })
}

function GridLines({ cam, size }: { cam: Camera; size: { w: number; h: number } }) {
  // 10 cm grid = 12.5 studs
  const step = cam.z < 1 ? 125 : 12.5
  const x0 = Math.floor((cam.cx - size.w / 2 / cam.z) / step) * step
  const y0 = Math.floor((cam.cy - size.h / 2 / cam.z) / step) * step
  const x1 = cam.cx + size.w / 2 / cam.z
  const y1 = cam.cy + size.h / 2 / cam.z
  let d = ''
  for (let x = x0; x <= x1; x += step) d += `M${x} ${y0}V${y1}`
  for (let y = y0; y <= y1; y += step) d += `M${x0} ${y}H${x1}`
  return <path className="grid" d={d} style={{ stroke: 'var(--grid, #d2d5da)' }} strokeWidth={1 / cam.z} pointerEvents="none" />
}
