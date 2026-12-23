import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas } from './components/Canvas'
import { THEMES, themeById, type ThemeId } from './lib/themes'
import type { CanvasHandle, Insets } from './components/Canvas'
import { PieceIcon } from './components/TrackPiece'
import { PIECES, PIECE_ORDER, STUD_CM } from './lib/geometry'
import type { PieceType } from './lib/geometry'
import {
  attachPiece, autoClose, buildGraph, centerInRoom, connWorld, countPieces, findRoutes, flipPiece, key, movesToPieces, nextEnd, outsideRoom,
  overlappingPieces, rotateSection, trackLengthCm,
} from './lib/layout'
import type { EndRef, Piece, WorldConn } from './lib/layout'
import { FLOORS, ROOM_MAX, ROOM_MIN, useEditor } from './lib/store'
import type { Floor } from './lib/store'
import { generatePlans } from './lib/generator'
import type { Plan } from './lib/generator'
import { exportPng, openFile, partsTable, printLayout, saveFile } from './lib/exporter'
import { FloorPatterns } from './components/FloorPatterns'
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

/** Same breakpoint as in index.css */
const PHONE = '(max-width: 700px)'

/** How much of the screen the panels cover, so the track can be kept in the free part. */
function getInsets(): Insets {
  const rect = (sel: string) => document.querySelector(sel)?.getBoundingClientRect()
  const side = rect('.side')
  if (window.matchMedia(PHONE).matches)
    return { l: 0, r: 0, t: rect('.status')?.bottom ?? 100, b: window.innerHeight - ((rect('.sel-pop, .ghost-bar') ?? side)?.top ?? window.innerHeight) }
  const docked = side && side.left < 40 && side.height > 120
  return { l: docked ? side.right : 0, r: 60, t: docked ? 60 : 120, b: 50 }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export default function App() {
  const ed = useEditor()
  const { layout, commit, settings } = ed
  const canvas = useRef<CanvasHandle>(null)
  const [tab, setTab] = useState<Tab>('build')
  const [collapsed, setCollapsed] = useState(false)
  const [menu, setMenu] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [showRoutes, setShowRoutes] = useState(true)
  const [hlRoute, setHlRoute] = useState<number | null>(null)
  const [ghost, setGhost] = useState<{ pieces: Piece[]; replace?: boolean; center?: boolean; label?: string } | null>(null)
  const [plans, setPlans] = useState<{ plans: Plan[]; reason?: string } | null>(null)
  const [busy, setBusy] = useState(false)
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
    document.documentElement.dataset.theme = themeId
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
  const routeInfo = useMemo(() => (tab === 'routes' || showRoutes ? findRoutes(layout.pieces, graph) : { routes: [], truncated: false }), [layout.pieces, graph, tab, showRoutes])
  const overlap = useMemo(() => overlappingPieces(layout.pieces, graph), [layout.pieces, graph])
  const used = useMemo(() => countPieces(layout.pieces), [layout.pieces])
  const inv = settings.inventory

  const toastTimer = useRef(0)
  const flash = useCallback((m: string) => {
    setToast(m)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 3200)
  }, [])
  const fitSoon = () => window.setTimeout(() => canvas.current?.fit(), 50)

  // Where the next piece goes: the chosen end, or else the newest open one
  const activeEnd: EndRef | null = useMemo(() => {
    const a = ed.activeEnd
    if (a && graph.byId.has(a.pieceId) && !graph.partner.has(key(a))) return a
    const o = graph.open.at(-1)
    return o ? { pieceId: o.pieceId, ci: o.ci } : null
  }, [ed.activeEnd, graph])

  const place = useCallback(
    (type: PieceType, ci: number) => {
      setGhost(null)
      if (settings.onlyInventory && used[type] >= inv[type]) {
        flash(`Keine ${PIECES[type].name} mehr im Bestand`)
        return
      }
      let piece: Piece
      let end: WorldConn | null = null
      if (activeEnd) {
        end = connWorld(graph.byId.get(activeEnd.pieceId)!, activeEnd.ci)
        piece = attachPiece(type, ci, end)
      } else if (!layout.pieces.length) {
        end = { pieceId: '', ci: 0, x: roomW / 2 - 16, y: roomH - 30, a: 0 }
        piece = attachPiece(type, ci, end)
      } else {
        const c = canvas.current!.center()
        end = { pieceId: '', ci: 0, x: c.x, y: c.y, a: 0 }
        piece = attachPiece(type, ci, end)
      }
      const pieces = [...layout.pieces, piece]
      commit((l) => ({ ...l, pieces }))
      const g = buildGraph(pieces)
      const next = nextEnd(piece, ci, g)
      ed.setActiveEnd(next)
      if (next) canvas.current?.reveal(connWorld(piece, next.ci))
      else if (!g.open.length) flash('Geschlossen! Die Strecke hat keine offenen Enden mehr.')
      ed.setSelected(null)
    },
    [activeEnd, graph, layout.pieces, commit, ed, roomW, roomH, settings.onlyInventory, used, inv, flash],
  )

  /** Piece that flip and "delete last" act on when nothing is selected. */
  const currentId = ed.selected ?? activeEnd?.pieceId ?? layout.pieces.at(-1)?.id

  const flip = useCallback(() => {
    if (!currentId) return
    const pieces = flipPiece(layout.pieces, graph, currentId)
    if (!pieces) {
      flash('Eine Gerade sieht andersherum gleich aus')
      return
    }
    commit((l) => ({ ...l, pieces }))
  }, [currentId, layout.pieces, graph, commit, flash])

  const removePiece = useCallback(
    (id: string) => {
      const p = graph.byId.get(id)
      if (!p) return
      // continue building from the neighbour
      const order = (e: EndRef) => layout.pieces.findIndex((x) => x.id === e.pieceId)
      const back = PIECES[p.type].connectors
        .flatMap((_, ci) => graph.partner.get(key({ pieceId: id, ci })) ?? [])
        .reduce<EndRef | null>((a, b) => (a && order(a) > order(b) ? a : b), null)
      commit((l) => ({ ...l, pieces: l.pieces.filter((x) => x.id !== id) }))
      ed.setActiveEnd(back)
      ed.setSelected(null)
    },
    [graph, layout.pieces, commit, ed],
  )

  const toggleSwitch = useCallback(
    (id: string) => {
      setHlRoute(null)
      commit((l) => ({ ...l, pieces: l.pieces.map((p) => (p.id === id ? { ...p, state: p.state === 1 ? 0 : 1 } : p)) }))
    },
    [commit],
  )

  const rotateSel = useCallback(() => {
    if (!ed.selected) return
    const pieces = rotateSection(layout.pieces, graph, ed.selected)
    commit((l) => ({ ...l, pieces }))
  }, [ed.selected, layout.pieces, graph, commit])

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
        flash(settings.onlyInventory ? 'Mit deinem restlichen Bestand gibt es keine Verbindung' : 'Von hier aus gibt es keine passende Verbindung. Probier ein anderes Ende.')
        return
      }
      const add = movesToPieces(from, res.moves)
      const all = [...layout.pieces, ...add]
      // sticks out here, but would fit if the whole track moved to the middle
      const center = outsideRoom(all, roomW, roomH).size > 0 && outsideRoom(centerInRoom(all, roomW, roomH), roomW, roomH).size === 0
      setGhost({ pieces: add, center })
      fitSoon()
    }, 30)
  }, [graph, activeEnd, settings.onlyInventory, inv, used, flash, layout.pieces, roomW, roomH])

  const clearAll = () => {
    if (!layout.pieces.length) return
    commit((l) => ({ ...l, pieces: [] }))
    ed.setActiveEnd(null)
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
    })
    setGhost(null)
    setPlans(null)
    ed.setActiveEnd(null)
    flash(replace ? 'Strecke übernommen. ↶ holt die alte zurück.' : `${plural(add.length, 'Teil', 'Teile')} eingefügt`)
    fitSoon()
  }

  const showPlans = () => {
    setTab('build')
    setCollapsed(false)
    setBusy(true)
    setGhost(null)
    setTimeout(() => {
      setPlans(generatePlans(inv, roomW, roomH))
      setBusy(false)
      document.querySelector('.plans')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 30)
  }

  const loadDemo = () => {
    const pieces = centerInRoom(demoLayout(), roomW, roomH)
    commit((l) => ({ ...l, pieces }))
    ed.setActiveEnd(null)
    fitSoon()
  }

  const importFile = () => {
    setTracksOpen(false)
    openFile().then(ed.createDoc, (e: Error) => flash(e.message))
  }

  const tryExport = (p: Promise<unknown>) => p.catch((e: Error) => flash(e.message))
  const print = () => {
    if (!printLayout(canvas.current!.svg()!, layout, inv)) flash('Drucken ist hier blockiert. Nimm stattdessen den Bild-Export.')
  }

  // on a phone the action bar opens over the track: keep the tapped piece in view
  useEffect(() => {
    const p = ed.selected ? graph.byId.get(ed.selected) : null
    if (p && window.matchMedia(PHONE).matches) canvas.current?.reveal(connWorld(p, 0))
    // only when the selection changes, not while the piece is being dragged
  }, [ed.selected]) // eslint-disable-line react-hooks/exhaustive-deps

  const applyRoute = (i: number) => {
    if (hlRoute === i) {
      setHlRoute(null)
      return
    }
    const r = routeInfo.routes[i]
    setHlRoute(i)
    setShowRoutes(true)
    const st = r.switchStates
    if (Object.keys(st).some((id) => graph.byId.get(id)?.state !== st[id]))
      commit((l) => ({ ...l, pieces: l.pieces.map((p) => (p.id in st ? { ...p, state: st[p.id] } : p)) }))
  }

  useEffect(() => {
    setHlRoute(null)
    setGhost(null)
  }, [layout.pieces.length, ed.docId])
  useEffect(() => setPlans(null), [inv, roomW, roomH])

  // keyboard
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.tagName === 'INPUT' || tracksOpen) return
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
      if (mod) return
      const item = PALETTE.find((p) => p.kbd === e.key)
      if (item) return place(item.type, item.ci)
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        if (currentId) removePiece(currentId)
      } else if (e.key === 'f' || (e.key === 'Tab' && !e.shiftKey && target.matches('body, .pal-btn') && currentId)) {
        e.preventDefault()
        flip()
      } else if (e.key === 'r') rotateSel()
      else if (e.key === 'Escape') {
        ed.setSelected(null)
        setGhost(null)
        setMenu(false)
      } else if (e.key === 'Enter' && ghost && target.tagName !== 'BUTTON') acceptGhost()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  })

  const sel = ed.selected ? graph.byId.get(ed.selected) : null
  const totalM = trackLengthCm(layout.pieces) / 100
  const parts = partsTable(layout.pieces, inv)
  const missing = parts.filter((p) => p.missing)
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
        showRoutes={showRoutes && (tab === 'routes' || hlRoute != null)}
        highlightRoute={hlRoute}
        ghost={ghost?.pieces ?? []}
        dimPieces={!!ghost?.replace}
        onToggleSwitch={toggleSwitch}
        moveAll={moveAll}
        onBusy={setCanvasBusy}
        routeColors={theme.routeColors}
      />
      {moveAll && <div className="mode-pill card">✥ Ganze Strecke verschieben ist an <button className="btn" onClick={() => setMoveAll(false)}>Fertig</button></div>}

      <div
        className={`float${seeThrough ? ' see' : ''}${canvasBusy ? ' busy' : ''}`}
        style={panelPos ? { left: panelPos.x, top: panelPos.y } : undefined}
      >
      <div className="topbar card">
        <div className="grip desk" title="Menü verschieben" onPointerDown={startPanelDrag} onPointerMove={movePanel} onPointerUp={endPanelDrag} onPointerCancel={endPanelDrag} onDoubleClick={() => setPanelPos(null)}>⠿</div>
        <div className="logo">LTB</div>
        <input className="name-input" value={layout.name} onChange={(e) => ed.setLive((l) => ({ ...l, name: e.target.value }))} aria-label="Name der Strecke" />
        <button className="icon-btn" title="Meine Strecken" aria-label="Meine Strecken" onClick={() => setTracksOpen(true)}>📁</button>
        <button className={`icon-btn desk${seeThrough ? ' on' : ''}`} title="Menü durchsichtig" onClick={() => setSeeThrough((v) => !v)}>◐</button>
        <button className="icon-btn desk" title={collapsed ? 'Seitenleiste öffnen' : 'Seitenleiste schließen'} onClick={() => setCollapsed((c) => !c)}>
          {collapsed ? '☰' : '‹'}
        </button>
      </div>

      <div className={`side card${collapsed ? ' collapsed' : ''}`}>
        <div className="tabs">
          {(
            [
              ['build', '🛤️', 'Bauen'],
              ['catalog', '📦', 'Katalog'],
              ['routes', '🔀', 'Routen'],
              ['room', '🏠', 'Raum'],
            ] as [Tab, string, string][]
          ).map(([t, i, l]) => (
            <button key={t} className={`tab${tab === t && !collapsed ? ' on' : ''}`} aria-pressed={tab === t && !collapsed} onClick={() => { setCollapsed(tab === t && !collapsed); setTab(t) }}>
              <span className="ti">{i}</span>
              {l}
            </button>
          ))}
        </div>
        <div className="side-body">
          {tab === 'build' && (
            <>
              {!layout.pieces.length && (
                <div className="start">
                  <b>So geht’s los</b>
                  <span className="small">Tipp unten auf ein Teil, oder starte mit einer fertigen Strecke:</span>
                  <div className="btns">
                    <button className="btn primary" disabled={busy} onClick={showPlans}>🪄 Aus meinem Bestand</button>
                    <button className="btn" onClick={loadDemo}>Beispiel laden</button>
                  </div>
                </div>
              )}
              <h3 className="desk">Teil anbauen</h3>
              <div className="palette">
                {PALETTE.map((p) => {
                  const free = inv[p.type] - used[p.type]
                  return (
                    <button key={p.label} className="pal-btn" onClick={() => place(p.type, p.ci)} title={`${p.label} (Taste ${p.kbd}) · ${PIECES[p.type].hint}`}>
                      <span className="kbd">{p.kbd}</span>
                      <span className={`badge${free <= 0 ? ' out' : ''}`}>{free < 0 ? `fehlt ${-free}` : free}</span>
                      <PieceIcon type={p.type} flip={p.flip} />
                      {p.label}
                    </button>
                  )
                })}
                <button className="pal-btn undo-piece" disabled={!currentId} onClick={() => currentId && removePiece(currentId)} title="Letztes Teil entfernen (Entf)">
                  <span className="big">⌫</span>
                  Entfernen
                </button>
              </div>
              <p className="hint desk">
                {activeEnd
                  ? 'Neue Teile werden am blauen Ende angebaut. Klick auf ein rotes Ende, um woanders weiterzubauen.'
                  : layout.pieces.length
                    ? 'Die Strecke ist geschlossen. Neue Teile landen einzeln in der Mitte.'
                    : 'Wähle ein Teil, um zu starten. Es wird in deinen Raum gelegt.'}
              </p>
              <div className="btns">
                <button className="btn" onClick={flip} disabled={!currentId} title="Taste F oder Tab">⇄ Andersherum</button>
                <button className="btn" onClick={runAutoClose} disabled={busy || graph.open.length < 2}>✨ {busy ? 'Suche …' : 'Auto-Schließen'}</button>
              </div>
              <h3>Strecke aus Katalog bauen</h3>
              <p className="hint small">Berechnet Vorschläge, die nur Teile aus deinem Bestand nutzen und in den Raum passen.</p>
              <button className="btn primary" disabled={busy} onClick={showPlans}>🪄 {busy ? 'Berechne …' : 'Vorschläge berechnen'}</button>
              {plans?.reason && <p className="hint missing">{plans.reason}</p>}
              <div className="plans">
              {plans?.plans.map((pl) => (
                <div key={pl.id} className={`route${ghost?.label === pl.name ? ' on' : ''}`} onClick={() => { setGhost({ pieces: pl.pieces, replace: true, label: pl.name }); fitSoon() }}>
                  <PlanThumb pieces={pl.pieces} />
                  <div style={{ flex: 1 }}>
                    <b>{pl.name}</b>
                    <div className="small">{pl.desc}</div>
                    <div className="small">{pl.pieces.length} Teile: {pl.used.straight} Geraden, {pl.used.curve} Kurven{pl.used.switchL + pl.used.switchR ? `, ${pl.used.switchL + pl.used.switchR} Weichen` : ''} · {pl.widthCm} × {pl.depthCm} cm</div>
                  </div>
                </div>
              ))}
              </div>
              <h3>Bedienung</h3>
              <p className="hint small">
                <span className="phone">
                  Tippe ein Teil an, um es zu verschieben, zu drehen oder zu löschen. Erst angetippte Teile lassen sich ziehen, sonst bewegst du die Ansicht.
                  Tippe auf ein rotes Ende, um dort weiterzubauen.{' '}
                </span>
                <span className="desk">
                  Teile ziehen zum Verschieben, beim Loslassen rasten sie ein. Mit gedrückter Umschalttaste ziehst du den ganzen verbundenen Abschnitt.
                  Klick auf ein rotes Ende, um dort weiterzubauen. Entf löscht, F dreht ein Teil um, R dreht den Abschnitt, Strg+Z macht rückgängig.{' '}
                </span>
                Der Pfeil an einer Weiche schaltet sie um. Rot markierte Teile überlappen sich, orange liegen außerhalb des Raums, rot gestrichelt sind Lücken.
              </p>
            </>
          )}

          {tab === 'catalog' && (
            <>
              <h3>Mein Bestand</h3>
              <table className="inv">
                <thead>
                  <tr><th>Teil</th><th>Vorhanden</th><th className="num">Verbaut</th><th className="num">Frei</th></tr>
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
                        <td className="num">{used[t]}</td>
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
                  <button className="btn" onClick={() => navigator.clipboard.writeText(missing.map((m) => `${m.missing} × LEGO City ${m.name}`).join('\n')).then(() => flash('Einkaufsliste kopiert'), () => flash('Kopieren hat nicht geklappt'))}>Kopieren</button>
                </div>
              ) : (
                <p className="hint ok">Alles da. Du kannst diese Strecke mit deinem Bestand bauen.</p>
              )}
              <h3>Sets schnell hinzufügen</h3>
              <p className="hint small">Zählt die Schienen eines Sets zu deinem Bestand dazu. Prüf die Anzahl bei Bedarf auf der Packung.</p>
              <div className="btns">
                <button className="btn" onClick={() => { ed.setInventory('straight', inv.straight + 16); ed.setInventory('curve', inv.curve + 4); flash('60205: 16 Geraden + 4 Kurven hinzugefügt') }}>+ 60205 Schienen</button>
                <button className="btn" onClick={() => { ed.setInventory('switchL', inv.switchL + 1); ed.setInventory('switchR', inv.switchR + 1); flash('60238: 1 Weiche links + 1 Weiche rechts hinzugefügt') }}>+ 60238 Weichen</button>
                <button className="btn" onClick={() => { ed.setInventory('curve', inv.curve + 16); ed.setInventory('straight', inv.straight + 4); flash('Zug-Set: 16 Kurven + 4 Geraden hinzugefügt') }}>+ Kreis aus Zug-Set</button>
              </div>
            </>
          )}

          {tab === 'routes' && (
            <>
              <h3>Routen über die Weichen</h3>
              {!routeInfo.routes.length && <p className="hint">Noch keine Strecke. Bau ein paar Teile, dann siehst du hier alle möglichen Fahrwege.</p>}
              {routeInfo.routes.map((r, i) => (
                <div key={r.key} className={`route${hlRoute === i ? ' on' : ''}`} onClick={() => applyRoute(i)}>
                  <span className="swatch" style={{ background: theme.routeColors[i % theme.routeColors.length] }} />
                  <div style={{ flex: 1 }}>
                    <b>Route {i + 1}</b> · {r.loop ? 'Rundkurs' : 'endet (Stumpfgleis)'}
                    <div className="small">{r.steps.length} Teile · {(r.lengthCm / 100).toFixed(2)} m · {Object.keys(r.switchStates).length} Weichen</div>
                  </div>
                </div>
              ))}
              {routeInfo.truncated && <p className="hint small">Mehr als 8 Weichen: Es werden nicht alle Kombinationen berechnet.</p>}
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
                <button className="btn" disabled={!layout.pieces.length} onClick={() => { commit((l) => ({ ...l, pieces: centerInRoom(l.pieces, roomW, roomH) })); fitSoon() }}>⌖ Strecke in die Mitte rücken</button>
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
        <button className={`icon-btn desk${moveAll ? ' on' : ''}`} title="Ganze Strecke verschieben: jedes gezogene Teil nimmt alle Teile mit" onClick={() => setMoveAll((v) => !v)}>✥</button>
        <button className="icon-btn desk" title="Strecke leeren (Strg+Z holt sie zurück)" disabled={!layout.pieces.length} onClick={clearAll}>🗑</button>
        <button className="icon-btn" title="Rückgängig (Strg+Z)" disabled={!ed.canUndo} onClick={ed.undo}>↶</button>
        <button className="icon-btn" title="Wiederholen (Strg+Y)" disabled={!ed.canRedo} onClick={ed.redo}>↷</button>
        <button className="icon-btn" title="Menü" onClick={() => setMenu((m) => !m)}>⋮</button>
        {menu && <div className="menu-back" onClick={() => setMenu(false)} />}
        {menu && (
          <div className="menu card" onClick={() => setMenu(false)}>
            <button onClick={() => setTracksOpen(true)}>📁 Meine Strecken</button>
            <button onClick={loadDemo}>🚂 Beispielstrecke laden</button>
            <button className="phone" disabled={!layout.pieces.length} onClick={() => setMoveAll((v) => !v)}>✥ Ganze Strecke verschieben</button>
            <button disabled={!layout.pieces.length} onClick={clearAll}>🗑 Strecke leeren</button>
            <hr />
            <button onClick={importFile}>📂 Datei öffnen …</button>
            <button onClick={() => tryExport(saveFile(layout))}>💾 Als Datei speichern</button>
            <button onClick={() => tryExport(exportPng(canvas.current!.svg()!, layout))}>🖼️ Als Bild (PNG) exportieren</button>
            <button onClick={print}>🖨️ Bauplan drucken / PDF</button>
            <hr />
            <div className="menu-label">🎨 Farbschema</div>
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
        <button className="icon-btn" title="Vergrößern" onClick={() => canvas.current?.zoom(1.3)}>＋</button>
        <button className="icon-btn" title="Verkleinern" onClick={() => canvas.current?.zoom(1 / 1.3)}>－</button>
        <button className="icon-btn" title="Alles anzeigen" onClick={() => canvas.current?.fit()}>⤢</button>
      </div>

      {sel && !ghost && (
        <div className="sel-pop card">
          <span className="t">{PIECES[sel.type].name}</span>
          {PIECES[sel.type].isSwitch && <button className="btn" onClick={() => toggleSwitch(sel.id)}>Umschalten</button>}
          {sel.type !== 'straight' && <button className="btn" onClick={flip}>⇄ Umdrehen</button>}
          <button className="btn" onClick={rotateSel} title="Dreht den verbundenen Abschnitt um 22,5° (Taste R)">⟳ Drehen</button>
          <button className="btn" onClick={() => removePiece(sel.id)}>🗑 Löschen</button>
          <button className="icon-btn desk" aria-label="Auswahl aufheben" onClick={() => ed.setSelected(null)}>✕</button>
        </div>
      )}

      {ghost && (
        <div className="ghost-bar card">
          <span className="ghost-text">
            <b>{ghost.label ?? 'Verbindung'}</b>: {plural(ghost.pieces.length, 'Teil', 'Teile')}{ghost.replace && layout.pieces.length ? ', ersetzt die aktuelle Strecke' : ''}
            <span className="small">{ghostNote}</span>
          </span>
          <button className="btn primary" onClick={acceptGhost}>Übernehmen</button>
          <button className="btn" onClick={() => setGhost(null)}>Verwerfen</button>
        </div>
      )}

      <div className="status card">
        <span>{plural(layout.pieces.length, 'Teil', 'Teile')}</span>
        <span className="desk">{totalM.toFixed(2).replace('.', ',')} m Gleis</span>
        <span className={graph.open.length ? 'warn' : ''}>{plural(graph.open.length, 'offenes Ende', 'offene Enden')}</span>
        {missingN > 0 && <span className="warn">{plural(missingN, 'Teil fehlt', 'Teile fehlen')}</span>}
        {overlap.size > 0 && <span className="warn">{overlap.size} überlappen</span>}
      </div>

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
