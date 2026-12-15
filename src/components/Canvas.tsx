import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { PointerEvent as RPE } from 'react'
import { PIECES, STUD_CM, ptsToD, toWorld } from '../lib/geometry'
import type { Graph, Piece, Route, WorldConn } from '../lib/layout'
import { key, routePoints, snapPiece } from '../lib/layout'
import type { Editor, Layout } from '../lib/store'
import { FloorPatterns } from './FloorPatterns'
import { TrackPiece } from './TrackPiece'
import { TRACK_CSS } from '../lib/trackCss'

export const ROUTE_COLORS = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#42d4f4', '#f032e6', '#bfef45', '#469990', '#9a6324', '#800000', '#000075']

export type Camera = { cx: number; cy: number; z: number }
export type CanvasHandle = { fit: () => void; center: () => { x: number; y: number }; svg: () => SVGSVGElement | null; zoom: (f: number) => void }

type Props = {
  ed: Editor
  graph: Graph
  outside: Set<string>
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
  | { kind: 'pan'; sx: number; sy: number; cam: Camera; moved: boolean }
  | { kind: 'piece'; ids: string[]; sx: number; sy: number; orig: Layout; start: Map<string, Piece>; moved: boolean }
  | null

export const Canvas = forwardRef<CanvasHandle, Props>(function Canvas(
  { ed, graph, outside, routes, showRoutes, highlightRoute, ghost, onToggleSwitch, moveAll, onBusy, dimPieces, routeColors = ROUTE_COLORS },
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
  const pinch = useRef<{ d: number; cam: Camera } | null>(null)

  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])


  const fit = () => {
    let minX = 0, minY = 0, maxX = roomW, maxY = roomH
    for (const c of graph.conns) {
      minX = Math.min(minX, c.x); minY = Math.min(minY, c.y); maxX = Math.max(maxX, c.x); maxY = Math.max(maxY, c.y)
    }
    const w = maxX - minX + 40
    const h = maxY - minY + 40
    setCam({ cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, z: Math.min(size.w / (w * 1.25), size.h / (h * 1.25)) })
  }

  useImperativeHandle(ref, () => ({
    fit,
    center: () => ({ x: cam.cx, y: cam.cy }),
    svg: () => svgRef.current,
    zoom: (f: number) => setCam((c) => ({ ...c, z: Math.min(40, Math.max(0.2, c.z * f)) })),
  }))

  useEffect(() => {
    const el = svgRef.current!
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))
      setCam((c) => {
        const z = Math.min(40, Math.max(0.2, c.z * f))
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
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), cam }
      drag.current = null
      return
    }
    if (pieceId) {
      e.stopPropagation()
      let ids = [pieceId]
      if (moveAll) ids = layout.pieces.map((p) => p.id)
      else if (e.shiftKey) {
        // move the whole connected group
        const seen = new Set([pieceId])
        const stack = [pieceId]
        while (stack.length) {
          const id = stack.pop()!
          const p = graph.byId.get(id)!
          PIECES[p.type].connectors.forEach((_, ci) => {
            const pr = graph.partner.get(key({ pieceId: id, ci }))
            if (pr && !seen.has(pr.pieceId)) {
              seen.add(pr.pieceId)
              stack.push(pr.pieceId)
            }
          })
        }
        ids = [...seen]
      }
      drag.current = { kind: 'piece', ids, sx: e.clientX, sy: e.clientY, orig: layout, start: new Map(layout.pieces.filter((p) => ids.includes(p.id)).map((p) => [p.id, p])), moved: false }
    } else {
      drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, cam, moved: false }
    }
  }

  const onMove = (e: RPE) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pinch.current && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      const d = Math.hypot(a.x - b.x, a.y - b.y)
      const c = pinch.current.cam
      setCam({ ...c, z: Math.min(40, Math.max(0.2, (c.z * d) / pinch.current.d)) })
      return
    }
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.sx
    const dy = e.clientY - d.sy
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    if (!d.moved) onBusy?.(true)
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
      if (!d.moved) ed.setSelected(null)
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

      <g opacity={dimPieces ? 0.15 : 1}>
        {layout.pieces.map((p) => (
          <g
            key={p.id}
            transform={`translate(${p.x} ${p.y}) rotate(${p.rot})`}
            className="piece"
            onPointerDown={(e) => onDown(e, p.id)}
            onPointerUp={(e) => {
              e.stopPropagation()
              onUp(e, p.id)
            }}
            onDoubleClick={(e) => {
              e.stopPropagation()
              if (PIECES[p.type].isSwitch) onToggleSwitch(p.id)
            }}
          >
            <TrackPiece type={p.type} state={p.state} selected={ed.selected === p.id} warn={outside.has(p.id)} />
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
            <circle r={active ? markerR * 1.4 : markerR} />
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
  return <path d={d} style={{ stroke: 'var(--grid, #d2d5da)' }} strokeWidth={1 / cam.z} pointerEvents="none" />
}
