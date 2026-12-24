import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as RPE } from 'react'
import { PIECES, STUD_CM, dir, pathPoints, ptsToD, toWorld } from '../lib/geometry'
import type { Graph, Piece, Route, WorldConn } from '../lib/layout'
import { key, routePoints, sectionOf, snapGroup, worldConnectors } from '../lib/layout'
import type { Editor, Layout } from '../lib/store'
import { FloorPatterns } from './FloorPatterns'
import { PieceHit, PieceMark, TrackPiece } from './TrackPiece'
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
  /** Keep building in view: show everything as long as the user hasn't moved the view, else pan to `p`. */
  follow: (p: { x: number; y: number } | null) => void
  /** Screen position to studs. */
  toWorld: (x: number, y: number) => { x: number; y: number }
  /** How close (studs) an end has to come to another to snap. */
  snapRadius: () => number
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

/** What the pointer went down on. */
type Hit = { kind: 'piece' | 'lever'; id: string } | { kind: 'end'; id: string; conn: WorldConn }

type Drag =
  | { kind: 'pan'; sx: number; sy: number; cam: Camera; moved: boolean; hit?: Hit; shift: boolean }
  | { kind: 'box'; sx: number; sy: number; moved: boolean; shift: boolean; hit?: Hit }
  | { kind: 'piece'; ids: Set<string>; sx: number; sy: number; orig: Layout; moved: boolean; hit: Hit; shift: boolean }
  | null

/** Trackpads scroll in both directions and report exactly three wheel units per pixel; wheels come in steps. */
function isTrackpad(e: WheelEvent) {
  const wd = (e as { wheelDeltaY?: number }).wheelDeltaY
  return e.deltaMode === 0 && (e.deltaX !== 0 || (wd != null && wd === -3 * e.deltaY) || !Number.isInteger(e.deltaY) && Math.abs(e.deltaY) < 4)
}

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
  const autoFit = useRef(true)
  const lastTap = useRef({ id: '', t: 0 })
  const wheelKind = useRef({ pad: false, t: 0 })
  const [snap, setSnap] = useState<{ pieces: Piece[]; joint: WorldConn } | null>(null)
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const pinch = useRef<{ d: number; mx: number; my: number; cam: Camera } | null>(null)

  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])


  const fit = () => {
    autoFit.current = true
    let minX = 0, minY = 0, maxX = roomW, maxY = roomH
    for (const c of [...graph.conns, ...ghost.flatMap(worldConnectors)]) {
      minX = Math.min(minX, c.x); minY = Math.min(minY, c.y); maxX = Math.max(maxX, c.x); maxY = Math.max(maxY, c.y)
    }
    const i = getInsets()
    const vw = Math.max(80, size.w - i.l - i.r)
    const vh = Math.max(80, size.h - i.t - i.b)
    const margin = 36 // px, leaves room for the size labels
    const z = clampZ(Math.min((vw - 2 * margin) / (maxX - minX), (vh - 2 * margin) / (maxY - minY)))
    setCam({ cx: (minX + maxX) / 2 - (i.l - i.r) / 2 / z, cy: (minY + maxY) / 2 - (i.t - i.b) / 2 / z, z })
  }

  const worldAt = (x: number, y: number) => ({ x: cam.cx + (x - size.w / 2) / cam.z, y: cam.cy + (y - size.h / 2) / cam.z })
  // fingers need the same distance on screen no matter how far the view is zoomed out
  const snapRadius = Math.min(14, Math.max(5, 24 / cam.z))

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
  useLayoutEffect(fit, [ed.docId, size.w, size.h > 500]) // eslint-disable-line react-hooks/exhaustive-deps

  useImperativeHandle(ref, () => ({
    fit,
    reveal,
    center: () => {
      const i = getInsets()
      return { x: cam.cx + (i.l - i.r) / 2 / cam.z, y: cam.cy + (i.t - i.b) / 2 / cam.z }
    },
    svg: () => svgRef.current,
    zoom: (f: number) => {
      autoFit.current = false
      setCam((c) => ({ ...c, z: clampZ(c.z * f) }))
    },
    follow: (p) => {
      if (autoFit.current) fit()
      else if (p) reveal(p)
    },
    toWorld: worldAt,
    snapRadius: () => snapRadius,
  }))

  useEffect(() => {
    const el = svgRef.current!
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      autoFit.current = false
      // two fingers on a trackpad move the view, pinching (reported as Ctrl) or a mouse wheel zooms
      const now = Date.now()
      if (now - wheelKind.current.t > 250) wheelKind.current.pad = isTrackpad(e)
      wheelKind.current.t = now
      if (!e.ctrlKey && !e.metaKey && (wheelKind.current.pad || e.shiftKey)) {
        const [dx, dy] = e.shiftKey && !e.deltaX ? [e.deltaY, 0] : [e.deltaX, e.deltaY]
        setCam((c) => ({ ...c, cx: c.cx + dx / c.z, cy: c.cy + dy / c.z }))
        return
      }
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

  const onDown = (e: RPE, hit?: Hit) => {
    if (e.button > 0) return
    e.stopPropagation()
    svgRef.current?.setPointerCapture(e.pointerId)
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const d = drag.current
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, cam }
      autoFit.current = false
      // a second finger turns a drag into zooming: put the piece back
      cancelDrag(d)
      return
    }
    const shift = e.shiftKey
    const at = { sx: e.clientX, sy: e.clientY, moved: false, shift }
    // With a finger, a piece must be selected before it can be dragged. Otherwise it is
    // far too easy to tear the track apart while panning.
    const chosen = hit && ed.selection.includes(hit.id)
    if (hit && (moveAll || chosen || e.pointerType !== 'touch')) {
      const ids = moveAll ? new Set(layout.pieces.map((p) => p.id)) : chosen ? new Set(ed.selection) : shift ? sectionOf(hit.id, graph) : new Set([hit.id])
      drag.current = { kind: 'piece', ids, orig: layout, hit, ...at }
    } else if (shift && !hit) drag.current = { kind: 'box', ...at }
    else drag.current = { kind: 'pan', cam, hit, ...at }
  }

  const cancelDrag = (d: Drag) => {
    if (d?.kind === 'piece' && d.moved) ed.setLive((l) => ({ ...l, pieces: d.orig.pieces }))
    drag.current = null
    setSnap(null)
    setBox(null)
    onBusy?.(false)
  }

  /** Pieces of a drag at the pointer's position, before and after snapping. */
  const dragged = (d: Drag & { kind: 'piece' }, x: number, y: number) => {
    const dx = (x - d.sx) / cam.z
    const dy = (y - d.sy) / cam.z
    const raw = d.orig.pieces.filter((p) => d.ids.has(p.id)).map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }))
    return { raw, ...snapGroup(raw, d.orig.pieces.filter((p) => !d.ids.has(p.id)), snapRadius) }
  }
  const putBack = (all: Piece[], moved: Piece[]) => {
    const m = new Map(moved.map((p) => [p.id, p]))
    return all.map((p) => m.get(p.id) ?? p)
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
    if (!d.moved && Math.hypot(dx, dy) < (e.pointerType === 'touch' ? 7 : 4)) return
    if (!d.moved && d.kind === 'piece') onBusy?.(true)
    d.moved = true
    if (d.kind === 'pan') {
      autoFit.current = false
      setCam({ ...d.cam, cx: d.cam.cx - dx / d.cam.z, cy: d.cam.cy - dy / d.cam.z })
    } else if (d.kind === 'box') {
      const a = worldAt(d.sx, d.sy)
      const b = worldAt(e.clientX, e.clientY)
      setBox({ x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) })
    } else {
      const r = dragged(d, e.clientX, e.clientY)
      setSnap(r.joint && { pieces: r.pieces, joint: r.joint })
      ed.setLive((l) => ({ ...l, pieces: putBack(l.pieces, r.raw) }))
    }
  }

  const tap = (d: NonNullable<Drag>) => {
    let hit = d.hit
    if (hit?.kind === 'lever') return onToggleSwitch(hit.id)
    if (hit?.kind === 'end') {
      // ends of short pieces cover the piece itself on a small screen: a tap on the piece means the piece
      const p = worldAt(d.sx, d.sy)
      const c = hit.conn
      const u = dir(c.a)
      const inward = -((p.x - c.x) * u.x + (p.y - c.y) * u.y)
      const len = pathPoints(graph.byId.get(c.pieceId)!.type, 0).len
      if (inward <= Math.max(6 / cam.z, len * 0.25)) {
        ed.setSelected(null)
        return ed.setActiveEnd({ pieceId: c.pieceId, ci: c.ci })
      }
      hit = { kind: 'piece', id: c.pieceId }
    }
    if (!hit) {
      if (d.shift) return
      ed.setSelected(null)
      return ed.setActiveEnd(null)
    }
    const { id } = hit
    if (d.shift) return ed.setSelection(ed.selection.includes(id) ? ed.selection.filter((x) => x !== id) : [...ed.selection, id])
    const now = Date.now()
    if (lastTap.current.id === id && now - lastTap.current.t < 350 && PIECES[graph.byId.get(id)!.type].isSwitch) onToggleSwitch(id)
    lastTap.current = { id, t: now }
    ed.setSelected(id)
  }

  const onUp = (e: RPE) => {
    if (!pointers.current.delete(e.pointerId)) return
    if (pointers.current.size < 2) pinch.current = null
    const d = drag.current
    if (!d) return
    if (e.type === 'pointercancel') return cancelDrag(d)
    drag.current = null
    onBusy?.(false)
    setSnap(null)
    setBox(null)
    if (!d.moved) return tap(d)
    if (d.kind === 'box') {
      const a = worldAt(d.sx, d.sy)
      const b = worldAt(e.clientX, e.clientY)
      const within = (p: Piece) => {
        const q = pathPoints(p.type, 0).pts
        const m = toWorld(p, q[q.length >> 1])
        return m.x > Math.min(a.x, b.x) && m.x < Math.max(a.x, b.x) && m.y > Math.min(a.y, b.y) && m.y < Math.max(a.y, b.y)
      }
      ed.setSelection([...new Set([...ed.selection, ...layout.pieces.filter(within).map((p) => p.id)])])
    }
    if (d.kind !== 'piece') return
    const r = dragged(d, e.clientX, e.clientY)
    ed.setLive((l) => ({ ...l, pieces: putBack(l.pieces, r.pieces) }))
    ed.pushHistory(d.orig)
    if (!moveAll) ed.setSelection([...d.ids])
  }

  const vb = `${cam.cx - size.w / 2 / cam.z} ${cam.cy - size.h / 2 / cam.z} ${size.w / cam.z} ${size.h / cam.z}`
  const routeIdx = highlightRoute
  const activeKey = ed.activeEnd ? key(ed.activeEnd) : null
  const markerR = Math.max(1.6, Math.min(4, 7 / cam.z))
  const leverR = Math.max(3, Math.min(5.5, 9 / cam.z))
  const selSet = new Set(ed.selection)
  const at = (p: Piece) => `translate(${p.x} ${p.y}) rotate(${p.rot})`
  const marks = layout.pieces.flatMap((p) => {
    const m = selSet.has(p.id) ? 'm-sel' : overlap.has(p.id) ? 'm-over' : outside.has(p.id) ? 'm-warn' : ''
    return m ? [{ p, m }] : []
  })
  const label = 13 / cam.z
  const labelGap = 10 / cam.z

  const pieceProps = (p: Piece) => ({
    transform: at(p),
    onPointerDown: (e: RPE) => onDown(e, { kind: 'piece', id: p.id }),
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
      onPointerUp={onUp}
      onPointerCancel={onUp}
    >
      <style>{TRACK_CSS}</style>
      <FloorPatterns />
      <rect x={-100000} y={-100000} width={200000} height={200000} style={{ fill: 'var(--canvas-bg, #e8eaed)' }} />
      <GridLines cam={cam} size={size} />
      <g className="room">
        <rect x={0} y={0} width={roomW} height={roomH} fill="#fff" />
        <rect x={0} y={0} width={roomW} height={roomH} opacity={0.6} fill={`url(#floor-${layout.room.floor})`} />
        <rect x={0} y={0} width={roomW} height={roomH} fill="none" style={{ stroke: 'var(--room-line, #3c4043)' }} strokeWidth={Math.max(0.5, 2 / cam.z)} />
        <text x={roomW / 2} y={-labelGap} className="room-label" fontSize={label} textAnchor="middle">
          {layout.room.widthCm} cm
        </text>
        <text x={-labelGap} y={roomH / 2} className="room-label" fontSize={label} textAnchor="middle" transform={`rotate(-90 ${-labelGap} ${roomH / 2})`}>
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

      <g pointerEvents="none" opacity={dimPieces ? 0.15 : 1}>
        {marks.map(({ p, m }) => <g key={p.id} transform={at(p)}><PieceMark type={p.type} className={`rim ${m}`} /></g>)}
      </g>

      <g opacity={dimPieces ? 0.15 : 1}>
        {layout.pieces.map((p) => (
          <g key={p.id} className="piece" {...pieceProps(p)}>
            <TrackPiece type={p.type} state={p.state} />
          </g>
        ))}
        {marks.map(({ p, m }) => <g key={'t' + p.id} pointerEvents="none" transform={at(p)}><PieceMark type={p.type} className={`tint ${m}`} /></g>)}
      </g>

      {snap && (
        <g pointerEvents="none">
          {snap.pieces.map((p) => <g key={p.id} transform={at(p)}><TrackPiece type={p.type} ghost /></g>)}
          <circle cx={snap.joint.x} cy={snap.joint.y} r={12 / cam.z} className="joint-hint" strokeWidth={3 / cam.z} />
        </g>
      )}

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
      {!dimPieces && layout.pieces
        .filter((p) => PIECES[p.type].isSwitch)
        .map((p) => {
          const side = p.type === 'switchR' ? -1 : 1
          const cross = p.type === 'crossover'
          const pos = toWorld(p, cross ? { x: 24, y: 8 } : { x: 9, y: side * (6 + leverR) })
          const foot = toWorld(p, { x: 9, y: side * 4 })
          return (
            <g key={'lv' + p.id} className="lever" onPointerDown={(e) => onDown(e, { kind: 'lever', id: p.id })}>
              {!cross && <line x1={foot.x} y1={foot.y} x2={pos.x} y2={pos.y} className="stem" />}
              <g transform={`translate(${pos.x} ${pos.y})`}>
                <circle r={Math.max(leverR, Math.min(18 / cam.z, 8))} className="touch" />
                <circle r={leverR} className={p.state === 1 ? 'lever-bg div' : 'lever-bg'} />
                <text fontSize={leverR} textAnchor="middle" dominantBaseline="central">
                  {p.state === 1 ? (cross ? '✕' : '↗') : cross ? '=' : '→'}
                </text>
              </g>
            </g>
          )
        })}

      {/* gaps */}
      {graph.gaps.map((g, i) => (
        <line key={'gap' + i} x1={g.a.x} y1={g.a.y} x2={g.b.x} y2={g.b.y} className="gap" strokeWidth={Math.max(0.8, 3 / cam.z)} />
      ))}

      {/* open ends */}
      {!dimPieces && graph.open.map((c: WorldConn) => {
        const k = key(c)
        const active = k === activeKey
        return (
          <g
            key={'o' + k}
            className={active ? 'end active' : 'end'}
            transform={`translate(${c.x} ${c.y}) rotate(${c.a})`}
            onPointerDown={(e) => onDown(e, { kind: 'end', id: c.pieceId, conn: c })}
          >
            <circle r={Math.max(markerR, 16 / cam.z)} className="touch" />
            <circle r={active ? markerR * 1.4 : markerR} className="dot" />
            {active && <path d={`M${markerR * 0.2} ${-markerR * 0.7} L${markerR * 1.1} 0 L${markerR * 0.2} ${markerR * 0.7}`} className="end-arrow" strokeWidth={markerR * 0.3} />}
          </g>
        )
      })}
      {box && <rect x={box.x0} y={box.y0} width={box.x1 - box.x0} height={box.y1 - box.y0} className="box" strokeWidth={1.5 / cam.z} pointerEvents="none" />}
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
