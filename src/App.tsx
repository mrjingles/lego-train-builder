import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas } from './components/Canvas'
import { THEMES, themeById, type ThemeId } from './lib/themes'
import type { CanvasHandle, Insets } from './components/Canvas'
import { PieceIcon } from './components/TrackPiece'
import { PIECES, PIECE_ORDER, STUD_CM, pathPoints, toWorld } from './lib/geometry'
import type { PieceType } from './lib/geometry'
import {
  attachPiece, autoClose, bounds, buildGraph, centerInRoom, connWorld, countPieces, findRoutes, flipPiece, insertStraight, key, movesToPieces, nextEnd,
  nudgeIntoRoom, outsideRoom, overlappingPieces, replacePiece, rotatePieces, rotateSection, sectionOf, trackLengthCm, uid,
} from './lib/layout'
import type { EndRef, Piece, WorldConn } from './lib/layout'
import { FLOORS, ROOM_MAX, ROOM_MIN, useEditor } from './lib/store'
import type { Floor } from './lib/store'
import { suggestPlans } from './lib/freeform'
import type { Plan, PlanSize } from './lib/generator'
import { exportPng, openFile, partsTable, printLayout, saveFile } from './lib/exporter'
import { setsFor, TRACK_SETS } from './lib/sets'
import { FloorPatterns } from './components/FloorPatterns'
import { Icon } from './components/Icon'
import type { IconName } from './components/Icon'
import { NumberField } from './components/NumberField'
import { PlanThumb } from './components/PlanThumb'
import { TracksDialog } from './components/TracksDialog'

type Tab = 'build' | 'catalog' | 'routes' | 'room'

type PaletteItem = { type: PieceType; ci: number; label: string; kbd: string; flip?: boolean }
const PALETTE: PaletteItem[] = [
  { type: 'straight', ci: 0, label: 'Gerade', kbd: '1' },
  { type: 'curve', ci: 1, label: 'Kurve links', kbd: '2', flip: true },
  { type: 'curve', ci: 0, label: 'Kurve rechts', kbd: '3' },
  { type: 'switchL', ci: 0, label: 'Weiche links', kbd: '4' },
  { type: 'switchR', ci: 0, label: 'Weiche rechts', kbd: '5' },
  { type: 'crossover', ci: 0, label: 'Gleiswechsel', kbd: '6' },
  { type: 'crossing', ci: 0, label: 'Kreuzung 90°', kbd: '7' },
]

/** Same breakpoints as in index.css: controls in a sheet at the bottom, or a narrow panel on a phone held sideways. */
const PHONE = '(max-width: 700px) and (min-height: 501px)'
const isPhone = () => window.matchMedia(PHONE).matches
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform)
const MOD = IS_MAC ? '⌘' : 'Strg+'

/** How much of the screen the panels cover, so the track can be kept in the free part. */
function getInsets(): Insets {
  const rect = (sel: string) => document.querySelector(sel)?.getBoundingClientRect()
  const side = rect('.side')
  if (isPhone())
    return { l: 0, r: 0, t: rect('.status')?.bottom ?? 100, b: window.innerHeight - ((rect('.sel-pop, .ghost-bar') ?? side)?.top ?? window.innerHeight) }
  const docked = side && side.left < 60 && side.height > 120
  const low = window.innerHeight <= 500
  return { l: docked ? side.right : 0, r: low ? 52 : 60, t: low || docked ? 60 : 120, b: low ? window.innerHeight - (rect('.ghost-bar')?.top ?? window.innerHeight - 36) : 50 }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Pieces copied with Ctrl/Cmd+C. Kept outside the component so that they can be pasted into another track. */
let clipboard: Piece[] = []

type Tool = { icon: IconName; label: string; title?: string; danger?: boolean; run: () => void }

export default function App() {
  const ed = useEditor()
  const { layout, commit, settings } = ed
  const canvas = useRef<CanvasHandle>(null)
  const [tab, setTab] = useState<Tab>('build')
  const [collapsed, setCollapsed] = useState(false)
  const [menu, setMenu] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [hlRoute, setHlRoute] = useState<number | null>(null)
  const [ghost, setGhost] = useState<{ pieces: Piece[]; replace?: boolean; center?: boolean; label?: string; plan?: string } | null>(null)
  const [plans, setPlans] = useState<{ plans: Plan[]; reason?: string; hint?: string } | null>(null)
  const [planSeed, setPlanSeed] = useState(1)
  /** Counts up with every search, so that an outdated one stops and can't overwrite newer results. */
  const planRun = useRef(0)
  const [planning, setPlanning] = useState(false)
  const [planSize, setPlanSize] = useState<PlanSize>('gross')
  const [busy, setBusy] = useState(false)
  /** Piece being dragged out of the palette. `apply` is what dropping it here does. */
  const [drop, setDrop] = useState<{ piece: Piece; apply: () => void } | null>(null)
  const [tracksOpen, setTracksOpen] = useState(false)
  const [moveAll, setMoveAll] = useState(false)
  const [canvasBusy, setCanvasBusy] = useState(false)
  const [themeId, setThemeId] = useState<ThemeId>(() => {
    try {
      return themeById(localStorage.getItem('ltb.theme')).id
    } catch {
      return 'standard'
    }
  })
  const theme = themeById(themeId)
  useEffect(() => {
    document.documentElement.dataset.look = themeId
    try {
      localStorage.setItem('ltb.theme', themeId)
    } catch {
      /* ignore */
    }
  }, [themeId])
  const [seeThrough, setSeeThrough] = useState(() => localStorage.getItem('ltb.see') === '1')
  const [panelPos, setPanelPos] = useState<{ x: number; y: number } | null>(() => {
    try {
      return JSON.parse(localStorage.getItem('ltb.panel') ?? 'null')
    } catch {
      return null
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('ltb.see', seeThrough ? '1' : '0')
      localStorage.setItem('ltb.panel', JSON.stringify(panelPos))
    } catch {
      /* ignore */
    }
  }, [seeThrough, panelPos])
  // a panel parked at the edge of a big window must not get lost in a small one
  useEffect(() => {
    const clamp = () => setPanelPos((p) => (p && (p.x > window.innerWidth - 120 || p.y > window.innerHeight - 60) ? null : p))
    clamp()
    window.addEventListener('resize', clamp)
    return () => window.removeEventListener('resize', clamp)
  }, [])
  const panelDrag = useRef<{ sx: number; sy: number; x: number; y: number } | null>(null)
  const startPanelDrag = (e: React.PointerEvent) => {
    const el = (e.currentTarget as HTMLElement).closest('.float') as HTMLElement
    const r = el.getBoundingClientRect()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    panelDrag.current = { sx: e.clientX, sy: e.clientY, x: r.left, y: r.top }
  }
  const movePanel = (e: React.PointerEvent) => {
    const d = panelDrag.current
    if (!d) return
    const x = Math.min(window.innerWidth - 120, Math.max(-300, d.x + e.clientX - d.sx))
    const y = Math.min(window.innerHeight - 60, Math.max(0, d.y + e.clientY - d.sy))
    setPanelPos({ x, y })
  }
  const endPanelDrag = () => {
    panelDrag.current = null
  }

  const graph = useMemo(() => buildGraph(layout.pieces), [layout.pieces])
  const roomW = layout.room.widthCm / STUD_CM
  const roomH = layout.room.depthCm / STUD_CM
  const outside = useMemo(() => outsideRoom(layout.pieces, roomW, roomH), [layout.pieces, roomW, roomH])
  const showRoutes = tab === 'routes' && !canvasBusy
  const routeInfo = useMemo(() => (showRoutes ? findRoutes(layout.pieces, graph) : { routes: [], truncated: false }), [layout.pieces, graph, showRoutes])
  const overlap = useMemo(() => overlappingPieces(layout.pieces, graph), [layout.pieces, graph])
  const used = useMemo(() => countPieces(layout.pieces), [layout.pieces])
  const inv = settings.inventory

  const toastTimer = useRef(0)
  const flash = useCallback((m: string) => {
    setToast(m)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), Math.max(2200, m.length * 60))
  }, [])
  const followSoon = useCallback((p: { x: number; y: number } | null) => window.setTimeout(() => canvas.current?.follow(p), 0), [])
  // the next tap dismisses a message, so that it never covers what comes next
  useEffect(() => {
    if (!toast) return
    const off = () => setToast(null)
    window.addEventListener('pointerdown', off, true)
    return () => window.removeEventListener('pointerdown', off, true)
  }, [toast])
  const fitSoon = () => window.setTimeout(() => canvas.current?.fit(), 50)

  const sel = ed.selected ? graph.byId.get(ed.selected) : null

  // Where the next piece goes: the selected piece's or the chosen end, or else the newest open one
  const activeEnd: EndRef | null = useMemo(() => {
    const free = (e: EndRef) => graph.byId.has(e.pieceId) && !graph.partner.has(key(e))
    const a = ed.activeEnd && free(ed.activeEnd) ? ed.activeEnd : null
    if (sel) return a?.pieceId === sel.id ? a : (PIECES[sel.type].connectors.map((_, ci) => ({ pieceId: sel.id, ci })).filter(free).at(-1) ?? null)
    if (a) return a
    const o = graph.open.at(-1)
    return o ? { pieceId: o.pieceId, ci: o.ci } : null
  }, [ed.activeEnd, graph, sel])
  /** The selected piece sits between others, so the palette swaps it instead of building on. */
  const swapping = !!sel && !activeEnd

  const inStock = (type: PieceType) => {
    if (!settings.onlyInventory || used[type] < inv[type]) return true
    flash(`Keine ${PIECES[type].name} mehr im Bestand`)
    return false
  }

  /** Store a changed track. If it now sticks out of the room but would fit, it is moved inside. */
  const commitInRoom = (pieces: Piece[], end?: EndRef | null) => {
    const moved = outside.size ? null : nudgeIntoRoom(pieces, roomW, roomH)
    commit((l) => ({ ...l, pieces: moved ?? pieces }), end)
    return moved ?? pieces
  }

  const swap = (id: string, type: PieceType, ci: number) => {
    const res = replacePiece(layout.pieces, graph, id, type, ci)
    if (!res) return
    const pieces = commitInRoom(res.pieces, null)
    ed.setSelected(res.id)
    const g = buildGraph(pieces)
    // a switch brings an open end of its own, a crossover two
    if (g.open.length > graph.open.length + PIECES[type].connectors.length - 2) flash('Passt hier nicht genau. Die Strecke ist jetzt offen, ↶ macht es rückgängig.')
    followSoon(null)
  }

  const place = (type: PieceType, ci: number) => {
    setGhost(null)
    if (!inStock(type)) return
    if (swapping) return swap(sel.id, type, ci)
    let end: { x: number; y: number; a: number }
    if (activeEnd) end = connWorld(graph.byId.get(activeEnd.pieceId)!, activeEnd.ci)
    else if (!layout.pieces.length) end = { x: roomW / 2 - 16, y: roomH / 2, a: 0 }
    else end = { ...canvas.current!.center(), a: 0 }
    const piece = attachPiece(type, ci, end)
    const pieces = [...layout.pieces, piece]
    const next = nextEnd(piece, ci, buildGraph(pieces))
    const done = commitInRoom(pieces, next)
    if (next) followSoon(connWorld(done.at(-1)!, next.ci))
    else if (!buildGraph(pieces).open.length) flash('Die Strecke ist geschlossen')
    ed.setSelected(null)
  }

  // ----- dragging a piece out of the palette -----
  const palDrag = useRef<{ item: PaletteItem; x: number; y: number; on: boolean; timer: number; el: HTMLElement; id: number } | null>(null)
  const palSkipClick = useRef(false)
  const dropAt = (item: PaletteItem, x: number, y: number) => {
    const over = [...document.querySelectorAll('.side,.topbar,.toolbar')].some((el) => {
      const b = el.getBoundingClientRect()
      return x > b.left && x < b.right && y > b.top && y < b.bottom
    })
    if (over) return null
    const c = canvas.current!
    const w = c.toWorld(x, y)
    const { type, ci } = item
    const dist = (p: { x: number; y: number }) => Math.hypot(p.x - w.x, p.y - w.y)
    const end = graph.open.reduce<WorldConn | null>((a, o) => (dist(o) < Math.min(c.snapRadius() + 8, a ? dist(a) : Infinity) ? o : a), null)
    if (end) {
      const piece = attachPiece(type, ci, end)
      const pieces = [...layout.pieces, piece]
      return { piece, apply: () => commit((l) => ({ ...l, pieces }), nextEnd(piece, ci, buildGraph(pieces))) }
    }
    const onto = layout.pieces.find((p) => PIECES[p.type].paths.some((_, i) => pathPoints(p.type, i).pts.some((q) => dist(toWorld(p, q)) < 6)))
    const res = onto && replacePiece(layout.pieces, graph, onto.id, type, ci)
    if (res) return { piece: res.pieces.find((p) => p.id === res.id)!, apply: () => swap(onto.id, type, ci) }
    const mid = pathPoints(type, 0).pts
    const m = mid[mid.length >> 1]
    const piece: Piece = { id: uid(), type, x: w.x - m.x, y: w.y - m.y, rot: 0, state: PIECES[type].isSwitch ? 0 : undefined }
    return { piece, apply: () => { commit((l) => ({ ...l, pieces: [...l.pieces, piece] }), null); ed.setSelected(piece.id) } }
  }
  const palStart = (e: React.PointerEvent, item: PaletteItem) => {
    palSkipClick.current = false
    if (e.button > 0) return
    const d = { item, x: e.clientX, y: e.clientY, on: false, timer: 0, el: e.currentTarget as HTMLElement, id: e.pointerId }
    const begin = () => { d.on = true; d.el.setPointerCapture(d.id); ed.setSelected(null); setGhost(null) }
    // a finger may also want to scroll the panel, so it has to rest on the piece for a moment
    if (e.pointerType === 'touch') d.timer = window.setTimeout(() => { begin(); setDrop(dropAt(item, d.x, d.y)); navigator.vibrate?.(10) }, 280)
    else d.el.setPointerCapture(d.id)
    palDrag.current = d
  }
  const palMove = (e: React.PointerEvent) => {
    const d = palDrag.current
    if (!d) return
    if (!d.on) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8) return
      if (e.pointerType === 'touch') return palEnd()
      d.on = true
      setGhost(null)
    }
    setDrop(dropAt(d.item, e.clientX, e.clientY))
  }
  const palEnd = (e?: React.PointerEvent) => {
    const d = palDrag.current
    palDrag.current = null
    if (!d) return
    window.clearTimeout(d.timer)
    setDrop(null)
    if (!d.on) return
    palSkipClick.current = true
    if (e?.type === 'pointerup' && inStock(d.item.type)) dropAt(d.item, e.clientX, e.clientY)?.apply()
  }
  // once a piece is picked up, the finger must not scroll the panel any more
  useEffect(() => {
    const stop = (e: TouchEvent) => { if (palDrag.current?.on) e.preventDefault() }
    document.addEventListener('touchmove', stop, { passive: false })
    return () => document.removeEventListener('touchmove', stop)
  }, [])

  /** Piece that flip and the "Entfernen" button act on when nothing is selected. */
  const currentId = ed.selected ?? activeEnd?.pieceId ?? layout.pieces.at(-1)?.id

  const flip = () => {
    if (!currentId) return
    const pieces = flipPiece(layout.pieces, graph, currentId)
    if (!pieces) return flash('Eine Gerade sieht andersherum gleich aus')
    commit((l) => ({ ...l, pieces }))
  }

  const removePiece = (id: string) => {
    const p = graph.byId.get(id)
    if (!p) return
    // continue building from the neighbour
    const order = (e: EndRef) => layout.pieces.findIndex((x) => x.id === e.pieceId)
    const back = PIECES[p.type].connectors
      .flatMap((_, ci) => graph.partner.get(key({ pieceId: id, ci })) ?? [])
      .reduce<EndRef | null>((a, b) => (a && order(a) > order(b) ? a : b), null)
    commit((l) => ({ ...l, pieces: l.pieces.filter((x) => x.id !== id) }), back)
    ed.setSelected(null)
  }
  const removeSelection = () => {
    if (ed.selection.length < 2) return ed.selected && removePiece(ed.selected)
    const ids = new Set(ed.selection)
    commit((l) => ({ ...l, pieces: l.pieces.filter((x) => !ids.has(x.id)) }), null)
    ed.setSelected(null)
  }

  const paste = (src: Piece[]) => {
    if (!src.length) return
    // beside the original if there is room, else below, else slightly shifted
    const b = bounds(src)
    const [w, h] = [b.maxX - b.minX + 16, b.maxY - b.minY + 16]
    const [dx, dy] = b.maxX + w < roomW ? [w, 0] : b.maxY + h < roomH ? [0, h] : [16, 16]
    const copies = src.map((p) => ({ ...p, id: uid(), x: p.x + dx, y: p.y + dy }))
    commit((l) => ({ ...l, pieces: [...l.pieces, ...copies] }), null)
    ed.setSelection(copies.map((p) => p.id))
    followSoon(connWorld(copies[0], 0))
  }
  const selected = () => layout.pieces.filter((p) => ed.selection.includes(p.id))

  const insert = () => {
    if (!sel) return
    if (!inStock('straight')) return
    const res = insertStraight(layout.pieces, graph, sel.id)
    if (!res) return flash('Hier lässt sich keine Gerade einfügen')
    commitInRoom(res.pieces)
    flash(res.added.length > 1 ? `${res.added.length} Geraden eingefügt, damit die Strecke geschlossen bleibt` : '1 Gerade eingefügt')
    followSoon(null)
  }

  const toggleSwitch = useCallback(
    (id: string) => {
      setHlRoute(null)
      commit((l) => ({ ...l, pieces: l.pieces.map((p) => (p.id === id ? { ...p, state: p.state === 1 ? 0 : 1 } : p)) }))
    },
    [commit],
  )

  const rotateSel = (deg = 22.5) => {
    if (!ed.selection.length) return
    const pieces = ed.selected ? rotateSection(layout.pieces, graph, ed.selected, deg) : rotatePieces(layout.pieces, new Set(ed.selection), deg)
    commit((l) => ({ ...l, pieces }))
  }

  const runAutoClose = useCallback(() => {
    const open = graph.open
    if (open.length < 2) {
      flash('Es gibt keine zwei offenen Enden zum Verbinden')
      return
    }
    const from = activeEnd ? connWorld(graph.byId.get(activeEnd.pieceId)!, activeEnd.ci) : open[0]
    const targets = open.filter((o) => !(o.pieceId === from.pieceId && o.ci === from.ci))
    // best first: owned parts inside the room, then parts to buy, then outside the room
    const free = { straight: Math.max(0, inv.straight - used.straight), curve: Math.max(0, inv.curve - used.curve) }
    const parts = settings.onlyInventory ? [free] : [free, null]
    const room = { w: roomW, h: roomH }
    const tries = [room, null].flatMap((area) => parts.map((avail) => ({ avail, area })))
    setBusy(true)
    setTimeout(() => {
      let res: ReturnType<typeof autoClose> = null
      for (const t of tries) if ((res ??= autoClose(from, targets, t.avail, layout.pieces, t.area))) break
      setBusy(false)
      if (!res) {
        flash(settings.onlyInventory ? 'Mit deinem restlichen Bestand habe ich keine Verbindung gefunden' : 'Keine passende Verbindung gefunden. Probier ein anderes Ende oder zieh die Enden näher zusammen.')
        return
      }
      const add = movesToPieces(from, res.moves, res.target)
      const all = [...layout.pieces, ...add]
      // sticks out here, but would fit if the whole track moved to the middle
      const center = outsideRoom(all, roomW, roomH).size > 0 && outsideRoom(centerInRoom(all, roomW, roomH), roomW, roomH).size === 0
      setGhost({ pieces: add, center })
      fitSoon()
    }, 30)
  }, [graph, activeEnd, settings.onlyInventory, inv, used, flash, layout.pieces, roomW, roomH])

  const clearAll = () => {
    if (!layout.pieces.length) return
    commit((l) => ({ ...l, pieces: [] }), null)
    ed.setSelected(null)
    setGhost(null)
    flash('Strecke geleert. ↶ holt sie zurück.')
  }

  const acceptGhost = () => {
    if (!ghost) return
    const add = ghost.pieces
    const { replace, center } = ghost
    commit((l) => {
      const pieces = replace ? add : [...l.pieces, ...add]
      return { ...l, pieces: center ? centerInRoom(pieces, roomW, roomH) : pieces }
    }, null)
    setGhost(null)
    setPlans(null)
    ed.setSelected(null)
    flash(replace ? 'Strecke übernommen. ↶ holt die alte zurück.' : `${plural(add.length, 'Teil', 'Teile')} eingefügt`)
    fitSoon()
  }

  const stopPlans = () => {
    planRun.current++
    setPlanning(false)
  }
  const showPlans = async (size = planSize, seed = planSeed) => {
    const run = ++planRun.current
    const current = () => planRun.current === run
    setPlanSize(size)
    setPlanSeed(seed)
    setTab('build')
    setCollapsed(false)
    setPlanning(true)
    setPlans(null)
    setGhost(null)
    window.setTimeout(() => document.querySelector('.plan-box')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
    try {
      const res = await suggestPlans(inv, roomW, roomH, size, seed, current)
      if (current()) setPlans(res)
    } finally {
      if (current()) setPlanning(false)
    }
  }
  const preview = (pl: Plan) => {
    ed.setSelected(null)
    setGhost({ pieces: pl.pieces, replace: true, label: pl.name, plan: pl.id })
    // the sheet would hide most of the proposal
    if (isPhone()) setCollapsed(true)
    fitSoon()
  }
  const cancelGhost = () => {
    if (ghost?.replace && isPhone()) setCollapsed(false)
    setGhost(null)
    fitSoon()
  }

  const loadDemo = () => {
    const pieces = centerInRoom(demoLayout(), roomW, roomH)
    if (layout.pieces.length) {
      ed.createDoc({ ...layout, name: 'Beispiel', pieces })
      flash('Beispiel als neue Strecke geöffnet. Deine alte liegt unter „Meine Strecken“.')
    } else commit((l) => ({ ...l, pieces }), null)
    fitSoon()
  }

  const importFile = () => {
    setTracksOpen(false)
    openFile().then(({ layout: l, skipped }) => {
      ed.createDoc(l)
      if (skipped) flash(`${plural(skipped, 'Teil', 'Teile')} in der Datei ${skipped === 1 ? 'ist' : 'sind'} unbekannt oder kaputt und ${skipped === 1 ? 'fehlt' : 'fehlen'} hier`)
    }, (e: Error) => flash(e.message))
  }

  const tryExport = (p: Promise<unknown>) => p.catch((e: Error) => flash(e.message))
  const print = () => {
    if (!printLayout(layout, inv)) flash('Drucken ist hier blockiert. Nimm stattdessen „Bauplan als Bild“.')
  }

  // on a phone the action bar opens over the track: keep the tapped piece in view
  useEffect(() => {
    const p = ed.selected ? graph.byId.get(ed.selected) : null
    if (p && isPhone()) canvas.current?.reveal(connWorld(p, 0))
    // only when the selection changes, not while the piece is being dragged
  }, [ed.selected]) // eslint-disable-line react-hooks/exhaustive-deps

  const applyRoute = (i: number) => {
    if (hlRoute === i) {
      setHlRoute(null)
      return
    }
    const r = routeInfo.routes[i]
    setHlRoute(i)
    const st = r.switchStates
    if (Object.keys(st).some((id) => graph.byId.get(id)?.state !== st[id]))
      commit((l) => ({ ...l, pieces: l.pieces.map((p) => (p.id in st ? { ...p, state: st[p.id] } : p)) }))
  }

  useEffect(() => {
    setHlRoute(null)
    setGhost(null)
  }, [layout.pieces.length, ed.docId, tab])
  const sideBody = useRef<HTMLDivElement>(null)
  useEffect(() => {
    sideBody.current?.scrollTo(0, 0)
  }, [tab])
  useEffect(() => {
    stopPlans()
    setPlans(null)
  }, [inv, roomW, roomH])

  // keyboard
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.matches('input:not([type=checkbox])') || tracksOpen) return
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) ed.redo()
        else ed.undo()
        return
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        ed.redo()
        return
      }
      if (mod) {
        const act = { a: () => ed.setSelection(layout.pieces.map((p) => p.id)), d: () => paste(selected()), c: () => (clipboard = selected()), x: () => { clipboard = selected(); removeSelection() }, v: () => paste(clipboard) }[e.key.toLowerCase()]
        // leave copying of text and pasting elsewhere alone
        if (!act || (/[cx]/i.test(e.key) && !ed.selection.length) || (/v/i.test(e.key) && !clipboard.length)) return
        e.preventDefault()
        return act()
      }
      const item = PALETTE.find((p) => p.kbd === e.key)
      if (item) return place(item.type, item.ci)
      const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
      if (arrow && ed.selection.length) {
        e.preventDefault()
        const [dx, dy] = arrow.map((v) => v * (e.shiftKey ? 16 : 1))
        commit((l) => ({ ...l, pieces: l.pieces.map((p) => (ed.selection.includes(p.id) ? { ...p, x: p.x + dx, y: p.y + dy } : p)) }))
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        // without a selection only while building, so that a finished track isn't torn open by accident
        if (ed.selection.length) removeSelection()
        else if (ed.activeEnd && activeEnd) removePiece(activeEnd.pieceId)
      } else if (e.key === 'f' || (e.key === 'Tab' && !e.shiftKey && target.matches('body, .pal-btn') && currentId)) {
        e.preventDefault()
        flip()
      } else if (e.key.toLowerCase() === 'r') rotateSel(e.shiftKey ? -22.5 : 22.5)
      else if (e.key === 'e') insert()
      else if (e.key === '0') canvas.current?.fit()
      else if (e.key === 'Escape') {
        ed.setSelected(null)
        if (ghost) cancelGhost()
        setMenu(false)
      } else if (e.key === 'Enter' && ghost && target.tagName !== 'BUTTON') acceptGhost()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  })

  const totalM = trackLengthCm(layout.pieces) / 100
  const parts = partsTable(layout.pieces, inv)
  const missing = parts.filter((p) => p.missing)
  const buy = setsFor(Object.fromEntries(missing.map((m) => [m.type, m.missing])))
  const missingN = missing.reduce((a, m) => a + m.missing, 0)
  // what accepting the shown proposal would mean
  const ghostNote = useMemo(() => {
    if (!ghost) return null
    const all = ghost.replace ? ghost.pieces : [...layout.pieces, ...ghost.pieces]
    const lack = partsTable(all, inv).reduce((a, m) => a + m.missing, 0)
    const out = outsideRoom(ghost.pieces, roomW, roomH).size
    const notes = [lack ? `${plural(lack, 'Teil fehlt', 'Teile fehlen')} dann im Bestand` : '', ghost.center ? 'die Strecke rückt dafür in die Raummitte' : out ? 'ragt aus dem Raum' : ''].filter(Boolean)
    return notes.length ? notes.join(', ') : 'Alles im Bestand, passt in den Raum'
  }, [ghost, layout.pieces, inv, roomW, roomH])

  const tools: Tool[] = sel
    ? [
        ...(PIECES[sel.type].isSwitch ? [{ icon: 'switch' as const, label: 'Schalten', title: 'Weiche umstellen', run: () => toggleSwitch(sel.id) }] : []),
        ...(sel.type !== 'straight' ? [{ icon: 'flip' as const, label: 'Umdrehen', title: 'Teil andersherum einbauen (F)', run: flip }] : []),
        ...(PIECES[sel.type].connectors.some((_, ci) => graph.partner.has(key({ pieceId: sel.id, ci })))
          ? [
              { icon: 'widen' as const, label: '+ Gerade', title: 'Strecke hier um eine Gerade verlängern, bei einem Rundkurs auch gegenüber (E)', run: insert },
              { icon: 'section' as const, label: 'Abschnitt', title: 'Alles auswählen, was mit diesem Teil verbunden ist', run: () => ed.setSelection([...sectionOf(sel.id, graph)]) },
            ]
          : []),
        { icon: 'rotate', label: 'Drehen', title: 'Dreht alles Verbundene um 22,5° (R)', run: () => rotateSel() },
        { icon: 'copy', label: 'Kopie', title: `Verdoppeln (${MOD}D)`, run: () => paste(selected()) },
        { icon: 'trash', label: 'Löschen', title: 'Löschen (Entf)', danger: true, run: removeSelection },
      ]
    : [
        { icon: 'rotate', label: 'Drehen', title: 'Auswahl um 22,5° drehen (R)', run: () => rotateSel() },
        { icon: 'copy', label: 'Kopie', title: `Verdoppeln (${MOD}D)`, run: () => paste(selected()) },
        { icon: 'trash', label: 'Löschen', title: 'Löschen (Entf)', danger: true, run: removeSelection },
      ]
  const outsideFits = outside.size > 0 && outsideRoom(centerInRoom(layout.pieces, roomW, roomH), roomW, roomH).size === 0

  return (
    <div className={`app${collapsed ? ' sheet-closed' : ''}`}>
      <Canvas
        ref={canvas}
        ed={{ ...ed, activeEnd }}
        graph={graph}
        outside={outside}
        overlap={overlap}
        getInsets={getInsets}
        routes={routeInfo.routes}
        showRoutes={showRoutes && !ghost}
        highlightRoute={hlRoute}
        ghost={drop ? [drop.piece] : (ghost?.pieces ?? [])}
        dimPieces={!!ghost?.replace}
        onToggleSwitch={toggleSwitch}
        moveAll={moveAll}
        onBusy={setCanvasBusy}
        routeColors={theme.routeColors}
      />
      {moveAll && <div className="mode-pill card">Ganze Strecke verschieben ist an <button className="btn" onClick={() => setMoveAll(false)}>Fertig</button></div>}

      <div
        className={`float${seeThrough ? ' see' : ''}${canvasBusy ? ' busy' : ''}`}
        style={panelPos ? { left: panelPos.x, top: panelPos.y } : undefined}
      >
      <div className="topbar card">
        <div className="grip desk" title="Menü verschieben" onPointerDown={startPanelDrag} onPointerMove={movePanel} onPointerUp={endPanelDrag} onPointerCancel={endPanelDrag} onDoubleClick={() => setPanelPos(null)}>⠿</div>
        <div className="logo">LTB</div>
        <input className="name-input" value={layout.name} onChange={(e) => ed.setLive((l) => ({ ...l, name: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} aria-label="Name der Strecke" />
        <button className="icon-btn" title="Meine Strecken" aria-label="Meine Strecken" onClick={() => setTracksOpen(true)}><Icon name="folder" /></button>
        <button className={`icon-btn desk${seeThrough ? ' on' : ''}`} title="Menü durchsichtig" onClick={() => setSeeThrough((v) => !v)}><Icon name="contrast" /></button>
        <button className="icon-btn desk" title={collapsed ? 'Seitenleiste öffnen' : 'Seitenleiste schließen'} onClick={() => setCollapsed((c) => !c)}>
          <Icon name={collapsed ? 'menu' : 'left'} />
        </button>
      </div>

      <div className={`side card${collapsed ? ' collapsed' : ''}`}>
        <div className="tabs">
          {(
            [
              ['build', 'track', 'Bauen'],
              ['catalog', 'box', 'Katalog'],
              ['routes', 'routes', 'Routen'],
              ['room', 'room', 'Raum'],
            ] as [Tab, IconName, string][]
          ).map(([t, i, l]) => (
            <button key={t} className={`tab${tab === t && !collapsed ? ' on' : ''}`} aria-pressed={tab === t && !collapsed} onClick={() => { setCollapsed(tab === t && !collapsed); setTab(t); if (isPhone()) window.setTimeout(() => canvas.current?.follow(null), 60) }}>
              <Icon name={i} size={22} />
              {l}
            </button>
          ))}
        </div>
        <div className="side-body" ref={sideBody}>
          {tab === 'build' && (
            <>
              {!layout.pieces.length && (
                <div className="start">
                  <b>So geht’s los</b>
                  <span className="small">Wähl unten ein Teil, oder starte mit einer fertigen Strecke:</span>
                  <div className="btns">
                    <button className="btn primary" disabled={planning} onClick={() => showPlans()}><Icon name="wand" size={18} />Aus meinem Bestand</button>
                    <button className="btn" onClick={loadDemo}>Beispiel laden</button>
                  </div>
                </div>
              )}
              <h3 className={swapping ? undefined : 'desk'}>{swapping ? `${PIECES[sel.type].name} ersetzen durch` : 'Teil anbauen'}</h3>
              <div className={`palette${swapping ? ' swap' : ''}`}>
                {PALETTE.map((p) => {
                  const free = inv[p.type] - used[p.type]
                  return (
                    <button key={p.label} className="pal-btn" onClick={() => (palSkipClick.current ? (palSkipClick.current = false) : place(p.type, p.ci))} onPointerDown={(e) => palStart(e, p)} onPointerMove={palMove} onPointerUp={palEnd} onPointerCancel={palEnd} onContextMenu={(e) => e.preventDefault()} title={`${p.label} (Taste ${p.kbd}) · ${PIECES[p.type].hint}`}>
                      <span className="kbd">{p.kbd}</span>
                      <span className={`badge${free <= 0 ? ' out' : ''}`}>{free < 0 ? `fehlt ${-free}` : free}</span>
                      <PieceIcon type={p.type} flip={p.flip} />
                      {p.label}
                    </button>
                  )
                })}
                <button className="pal-btn undo-piece" disabled={!currentId} onClick={() => (ed.selection.length ? removeSelection() : currentId && removePiece(currentId))} title="Ausgewähltes oder letztes Teil entfernen (Entf)">
                  <span className="big"><Icon name="back" size={26} /></span>
                  Entfernen
                </button>
              </div>
              <p className="hint desk">
                {swapping
                  ? 'Das neue Teil kommt an die Stelle des ausgewählten. Lange Teile wie Weichen ersetzen auch die Geraden daneben.'
                  : activeEnd
                    ? 'Klick baut am blauen Ende an. Oder zieh ein Teil an die gewünschte Stelle.'
                    : layout.pieces.length
                      ? 'Die Strecke ist geschlossen. Klick ein Teil der Strecke an, um es zu ersetzen, oder zieh ein neues darauf.'
                      : 'Klick auf ein Teil oder zieh es in den Raum.'}
              </p>
              <div className="btns">
                <button className="btn" onClick={flip} disabled={!currentId} title="Taste F oder Tab"><Icon name="flip" size={18} />Andersherum</button>
                <button className="btn" onClick={runAutoClose} disabled={busy || graph.open.length < 2}><Icon name="link" size={18} />{busy ? 'Suche …' : 'Auto-Schließen'}</button>
              </div>
              <h3 className="plan-box">Fertige Strecke vorschlagen</h3>
              <p className="hint small">Nur mit Teilen aus deinem Bestand und passend zum Raum.</p>
              <div className="row wrap">
                <div className="seg" role="group" aria-label="Größe der Vorschläge">
                  {(['gross', 'mittel', 'klein'] as PlanSize[]).map((z) => (
                    <button key={z} aria-pressed={planSize === z} className={planSize === z ? 'on' : ''} onClick={() => (plans || planning ? showPlans(z) : setPlanSize(z))}>{{ gross: 'Groß', mittel: 'Mittel', klein: 'Klein' }[z]}</button>
                  ))}
                </div>
                <button className="btn primary" disabled={planning} onClick={() => showPlans(planSize, plans?.plans.length ? planSeed + 1 : planSeed)}><Icon name="wand" size={18} />{planning ? 'Tüftle …' : plans?.plans.length ? 'Andere Ideen' : 'Vorschlagen'}</button>
              </div>
              <p className="hint small" role="status">{planning ? 'Ich probiere viele Strecken durch. Das dauert ein paar Sekunden.' : ''}</p>
              {plans?.reason && <p className="hint missing">{plans.reason}</p>}
              {plans?.hint && <p className="hint small">{plans.hint}</p>}
              <div className="plans">
              {plans?.plans.map((pl) => (
                <button key={pl.id} className={`route${ghost?.plan === pl.id ? ' on' : ''}`} onClick={() => preview(pl)}>
                  <PlanThumb pieces={pl.pieces} />
                  <div style={{ flex: 1 }}>
                    <b>{pl.name}</b>
                    <div className="small">{pl.desc}</div>
                    <div className="small">{pl.pieces.length} Teile: {pl.used.straight} Geraden, {pl.used.curve} Kurven{pl.used.switchL + pl.used.switchR ? `, ${plural(pl.used.switchL + pl.used.switchR, 'Weiche', 'Weichen')}` : ''}{pl.used.crossover ? ', 1 Gleiswechsel' : ''} · {pl.widthCm} × {pl.depthCm} cm</div>
                  </div>
                </button>
              ))}
              </div>
              <details className="help">
                <summary>Bedienung</summary>
                <ul className="phone">
                  <li><b>Anbauen:</b> Teil antippen, es kommt ans blaue Ende. Rotes Ende antippen, um dort weiterzubauen.</li>
                  <li><b>Platzieren:</b> Teil in der Leiste kurz halten, dann auf die Fläche ziehen.</li>
                  <li><b>Ändern:</b> Teil der Strecke antippen. Dann kannst du es ziehen oder unten ein Ersatzteil wählen.</li>
                  <li><b>Verlängern:</b> Teil antippen, dann „+ Gerade“.</li>
                  <li><b>Mehrere Teile:</b> Teil antippen, dann „Abschnitt“ und ziehen.</li>
                </ul>
                <ul className="desk">
                  <li><b>Bauen:</b> Tasten 1 bis 7 oder Teile auf die Fläche ziehen.</li>
                  <li><b>Ersetzen:</b> Teil anklicken, dann ein anderes aus der Palette wählen.</li>
                  <li><b>Verlängern:</b> Teil anklicken, dann E für eine zusätzliche Gerade.</li>
                  <li><b>Auswählen:</b> Umschalt-Klick für mehrere Teile, Umschalt und ziehen für einen Rahmen, {MOD}A für alles.</li>
                  <li><b>Bewegen:</b> ziehen oder Pfeiltasten. Umschalt und ziehen nimmt den ganzen Abschnitt mit.</li>
                  <li><b>Tasten:</b> F umdrehen, R drehen, Entf löschen, {MOD}D verdoppeln, {MOD}C und {MOD}V kopieren, {MOD}Z rückgängig, 0 alles zeigen.</li>
                  <li><b>Ansicht:</b> zwei Finger auf dem Trackpad verschieben, Mausrad oder Aufziehen zoomt.</li>
                </ul>
                <p className="hint small">Rot: Teile überlappen sich. Orange: außerhalb des Raums. Rot gestrichelt: kleine Lücke.</p>
              </details>
            </>
          )}

          {tab === 'catalog' && (
            <>
              <h3>Mein Bestand</h3>
              <table className="inv">
                <thead>
                  <tr><th>Teil</th><th>Vorhanden</th><th className="num used">Verbaut</th><th className="num">Frei</th></tr>
                </thead>
                <tbody>
                  {PIECE_ORDER.map((t) => {
                    const free = inv[t] - used[t]
                    return (
                      <tr key={t}>
                        <td>
                          <div className="row"><PieceIcon type={t} /> <div>{PIECES[t].name}<div className="small">{PIECES[t].hint}</div></div></div>
                        </td>
                        <td>
                          <span className="stepper">
                            <button aria-label={`${PIECES[t].name}: eins weniger`} onClick={() => ed.setInventory(t, inv[t] - 1)}>−</button>
                            <NumberField label={`${PIECES[t].name}: Anzahl`} value={inv[t]} min={0} max={999} onChange={(n) => ed.setInventory(t, n)} />
                            <button aria-label={`${PIECES[t].name}: eins mehr`} onClick={() => ed.setInventory(t, inv[t] + 1)}>+</button>
                          </span>
                        </td>
                        <td className="num used">{used[t]}</td>
                        <td className={`num ${free < 0 ? 'missing' : 'ok'}`}>{free}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              <label className="chk">
                <input type="checkbox" checked={settings.onlyInventory} onChange={(e) => ed.setSettings((s) => ({ ...s, onlyInventory: e.target.checked }))} />
                Nur Teile aus meinem Bestand verwenden
              </label>
              {missing.length > 0 ? (
                <div className="shop">
                  <b>Einkaufsliste</b> für diese Strecke:
                  <ul style={{ margin: '6px 0 6px 18px', padding: 0 }}>
                    {missing.map((m) => <li key={m.type}>{m.missing} × {m.name}</li>)}
                  </ul>
                  {buy.sets.length > 0 && <p className="small">Als Sets: {buy.sets.map((x) => `${x.n} × ${x.no} ${x.name}`).join(' und ')}</p>}
                  {buy.rest.length > 0 && <p className="small">{buy.rest.map((t) => PIECES[t].short).join(' und ')} gibt es nicht in aktuellen Sets, nur gebraucht oder von anderen Herstellern.</p>}
                  <button className="btn" onClick={() => navigator.clipboard.writeText([...missing.map((m) => `${m.missing} × ${m.type === 'crossing' ? '' : 'LEGO City '}${m.name}${m.type === 'crossing' ? ' (Fremdhersteller)' : m.type === 'crossover' ? ' (Set 7996)' : ''}`), ...(buy.sets.length ? [`Als Sets: ${buy.sets.map((x) => `${x.n} × ${x.no} ${x.name}`).join(', ')}`] : [])].join('\n')).then(() => flash('Einkaufsliste kopiert'), () => flash('Kopieren hat nicht geklappt'))}>Kopieren</button>
                </div>
              ) : (
                <p className="hint ok">Alles da. Du kannst diese Strecke mit deinem Bestand bauen.</p>
              )}
              <h3>Sets schnell hinzufügen</h3>
              <p className="hint small">Zählt die Schienen eines Sets zu deinem Bestand dazu. Prüf die Anzahl bei Bedarf auf der Packung.</p>
              <div className="btns">
                {TRACK_SETS.map((x) => (
                  <button key={x.no} className="btn" onClick={() => {
                    for (const [t, n] of Object.entries(x.parts)) ed.setInventory(t as PieceType, inv[t as PieceType] + n)
                    flash(`${x.no}: ${Object.entries(x.parts).map(([t, n]) => `${n} × ${PIECES[t as PieceType].name}`).join(', ')} hinzugefügt`)
                  }}>+ {x.no} {x.name}</button>
                ))}
                <button className="btn" onClick={() => { ed.setInventory('curve', inv.curve + 16); ed.setInventory('straight', inv.straight + 4); flash('Zug-Set: 16 Kurven + 4 Geraden hinzugefügt') }}>+ Kreis aus Zug-Set</button>
              </div>
            </>
          )}

          {tab === 'routes' && (
            <>
              <h3>Routen über die Weichen</h3>
              {!routeInfo.routes.length && <p className="hint">Noch keine Strecke. Bau ein paar Teile, dann siehst du hier alle möglichen Fahrwege.</p>}
              {routeInfo.routes.map((r, i) => (
                <button key={r.key} className={`route${hlRoute === i ? ' on' : ''}`} onClick={() => applyRoute(i)}>
                  <span className="swatch" style={{ background: theme.routeColors[i % theme.routeColors.length] }} />
                  <div style={{ flex: 1 }}>
                    <b>Route {i + 1}</b> · {r.loop ? 'Rundkurs' : 'endet (Stumpfgleis)'}
                    <div className="small">{plural(new Set(r.steps.map((s) => s.pieceId)).size, 'Teil', 'Teile')} · {(r.lengthCm / 100).toFixed(2).replace('.', ',')} m · {plural(Object.keys(r.switchStates).length, 'Weiche', 'Weichen')}{r.throws ? ', unterwegs umstellen' : ''}</div>
                  </div>
                </button>
              ))}
              {routeInfo.truncated && <p className="hint small">Bei so vielen Weichen siehst du nur einen Teil der möglichen Wege.</p>}
              <p className="hint small">Klick auf eine Route stellt die Weichen passend und zeigt nur diesen Weg. Nochmal klicken zeigt wieder alle.</p>
            </>
          )}

          {tab === 'room' && (
            <>
              <h3>Grundfläche</h3>
              <div className="row">
                <label className="field">Breite (cm)<NumberField label="Breite in cm" value={layout.room.widthCm} min={ROOM_MIN} max={ROOM_MAX} onChange={(n) => { commit((l) => ({ ...l, room: { ...l.room, widthCm: n } })); fitSoon() }} /></label>
                <label className="field">Tiefe (cm)<NumberField label="Tiefe in cm" value={layout.room.depthCm} min={ROOM_MIN} max={ROOM_MAX} onChange={(n) => { commit((l) => ({ ...l, room: { ...l.room, depthCm: n } })); fitSoon() }} /></label>
              </div>
              <div className="btns">
                {[[120, 80, 'Tisch 120×80'], [200, 150, 'Spielteppich 200×150'], [300, 250, 'Zimmer 3×2,5 m'], [400, 350, 'Wohnzimmer 4×3,5 m']].map(([w, d, n]) => (
                  <button key={n} className="btn" onClick={() => { commit((l) => ({ ...l, room: { ...l.room, widthCm: +w, depthCm: +d } })); fitSoon() }}>{n}</button>
                ))}
              </div>
              <div className="btns">
                <button className="btn" disabled={!layout.pieces.length} onClick={() => { commit((l) => ({ ...l, pieces: centerInRoom(l.pieces, roomW, roomH) })); fitSoon() }}>Strecke in die Mitte rücken</button>
              </div>
              <h3>Untergrund</h3>
              <div className="floors">
                {FLOORS.map((f) => (
                  <button key={f.id} className={`floor${layout.room.floor === f.id ? ' on' : ''}`} onClick={() => commit((l) => ({ ...l, room: { ...l.room, floor: f.id as Floor } }))}>
                    <svg viewBox="0 0 60 40"><FloorPatterns /><rect width="60" height="40" fill={`url(#floor-${f.id})`} /></svg>
                    {f.name}
                  </button>
                ))}
              </div>
              {outside.size > 0 && <p className="hint missing">{plural(outside.size, 'Teil liegt', 'Teile liegen')} außerhalb der Fläche (orange markiert).</p>}
            </>
          )}
        </div>
      </div>
      </div>

      <div className="toolbar card">
        <button className={`icon-btn desk${moveAll ? ' on' : ''}`} title="Ganze Strecke verschieben: jedes gezogene Teil nimmt alle Teile mit" onClick={() => setMoveAll((v) => !v)}><Icon name="move" /></button>
        <button className="icon-btn desk" title={`Strecke leeren (${MOD}Z holt sie zurück)`} disabled={!layout.pieces.length} onClick={clearAll}><Icon name="trash" /></button>
        <button className="icon-btn" title={`Rückgängig (${MOD}Z)`} disabled={!ed.canUndo} onClick={ed.undo}><Icon name="undo" /></button>
        <button className="icon-btn" title={`Wiederholen (${IS_MAC ? '⇧⌘Z' : 'Strg+Y'})`} disabled={!ed.canRedo} onClick={ed.redo}><Icon name="redo" /></button>
        <button className="icon-btn" title="Menü" onClick={() => setMenu((m) => !m)}><Icon name="more" /></button>
        {menu && <div className="menu-back" onClick={() => setMenu(false)} />}
        {menu && (
          <div className="menu card" onClick={() => setMenu(false)}>
            <button onClick={() => setTracksOpen(true)}><Icon name="folder" />Meine Strecken</button>
            <button onClick={loadDemo}><Icon name="train" />Beispielstrecke laden</button>
            <button className="phone" disabled={!layout.pieces.length} onClick={() => setMoveAll((v) => !v)}><Icon name="move" />Ganze Strecke verschieben</button>
            <button disabled={!layout.pieces.length} onClick={clearAll}><Icon name="trash" />Strecke leeren</button>
            <hr />
            <button onClick={importFile}><Icon name="folder" />Datei öffnen …</button>
            <button onClick={() => tryExport(saveFile(layout))}><Icon name="save" />Als Datei speichern</button>
            <button onClick={() => tryExport(exportPng(canvas.current!.svg()!, layout))}><Icon name="image" />Als Bild speichern (PNG)</button>
            <button onClick={() => tryExport(exportPng(canvas.current!.svg()!, layout, true))}><Icon name="image" />Bauplan als Bild</button>
            <button onClick={print}><Icon name="print" />Bauplan drucken / PDF</button>
            <hr />
            <div className="menu-label">Farbschema</div>
            {THEMES.map((t) => (
              <button key={t.id} className={t.id === themeId ? 'on' : ''} onClick={() => setThemeId(t.id)}>
                <span className="theme-dots">{t.swatches.map((c) => <span key={c} style={{ background: c }} />)}</span>
                {t.name}
                {t.id === themeId && <span className="check">✓</span>}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="zoom card">
        <button className="icon-btn" title="Vergrößern" onClick={() => canvas.current?.zoom(1.3)}><Icon name="plus" /></button>
        <button className="icon-btn" title="Verkleinern" onClick={() => canvas.current?.zoom(1 / 1.3)}><Icon name="minus" /></button>
        <button className="icon-btn" title="Alles anzeigen" onClick={() => canvas.current?.fit()}><Icon name="fit" /></button>
      </div>

      {ed.selection.length > 0 && !ghost && (
        <div className="sel-pop card" role="toolbar" aria-label="Ausgewählt">
          <span className="t">{sel ? PIECES[sel.type].short : plural(ed.selection.length, 'Teil', 'Teile')}</span>
          {tools.map((t) => (
            <button key={t.label} className={`tool${t.danger ? ' danger' : ''}`} title={t.title} onClick={t.run}><Icon name={t.icon} />{t.label}</button>
          ))}
          <button className="icon-btn" aria-label="Auswahl aufheben" onClick={() => ed.setSelected(null)}><Icon name="close" /></button>
        </div>
      )}

      {ghost && (
        <div className="ghost-bar card">
          <span className="ghost-text">
            <b>{ghost.label ?? 'Verbindung'}</b>: {plural(ghost.pieces.length, 'Teil', 'Teile')}{ghost.replace && layout.pieces.length ? ', ersetzt die aktuelle Strecke' : ''}
            <span className="small">{ghostNote}</span>
          </span>
          <button className="btn primary" onClick={acceptGhost}>Übernehmen</button>
          <button className="btn" onClick={cancelGhost}>Verwerfen</button>
        </div>
      )}

      <div className="status card">
        <span>{plural(layout.pieces.length, 'Teil', 'Teile')}</span>
        <span className="desk">{totalM.toFixed(2).replace('.', ',')} m Gleis</span>
        <span className={graph.open.length ? 'warn' : ''}>{plural(graph.open.length, 'offenes Ende', 'offene Enden')}</span>
        {missingN > 0 && <span className="warn">{plural(missingN, 'Teil fehlt', 'Teile fehlen')}</span>}
        {outside.size > 0 && (outsideFits
          ? <button className="fit-in" onClick={() => { commit((l) => ({ ...l, pieces: centerInRoom(l.pieces, roomW, roomH) })); fitSoon() }}>In den Raum rücken</button>
          : <span className="warn">größer als der Raum</span>)}
        {overlap.size > 0 && <span className="warn">{overlap.size} überlappen</span>}
      </div>

      {ed.saveFailed && (
        <div className="save-failed card" role="alert">Der Browser speichert gerade nicht. <button className="btn" onClick={() => tryExport(saveFile(layout))}>Als Datei sichern</button></div>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
      {tracksOpen && <TracksDialog ed={ed} onClose={() => setTracksOpen(false)} onOpenFile={importFile} />}
    </div>
  )
}

/** Oval with a passing siding as a demo. */
function demoLayout(): Piece[] {
  const seq: [PieceType, number][] = []
  const half: [PieceType, number][] = [...Array(8)].map(() => ['curve', 0] as [PieceType, number])
  seq.push(['switchL', 0], ['straight', 0], ['straight', 0], ...half, ['straight', 0], ['straight', 0], ['straight', 0], ['straight', 0], ...half)
  const pieces: Piece[] = []
  let end: WorldConn = { pieceId: '', ci: 0, x: 200, y: 140, a: 180 }
  for (const [t, ci] of seq) {
    const p = attachPiece(t, ci, end)
    pieces.push(p)
    end = connWorld(p, PIECES[t].exits[ci][0])
  }
  // siding off the switch's diverging leg
  const sw = pieces[0]
  let e2 = connWorld(sw, 2)
  const sid: [PieceType, number][] = [['curve', 0], ['straight', 0], ['straight', 0]]
  for (const [t, ci] of sid) {
    const p = attachPiece(t, ci, e2)
    pieces.push(p)
    e2 = connWorld(p, 1 - ci)
  }
  return pieces
}
