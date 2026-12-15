import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas } from './components/Canvas'
import { THEMES, themeById, type ThemeId } from './lib/themes'
import type { CanvasHandle } from './components/Canvas'
import { PieceIcon } from './components/TrackPiece'
import { PIECES, PIECE_ORDER, STUD_CM, pathPoints, ptsToD, toWorld } from './lib/geometry'
import type { PieceType } from './lib/geometry'
import {
  attachPiece, autoClose, bounds, buildGraph, connWorld, countPieces, findRoutes, key, movesToPieces, nextEnd, outsideRoom, trackLengthCm,
} from './lib/layout'
import type { EndRef, Piece, WorldConn } from './lib/layout'
import { FLOORS, defaultLayout, useEditor } from './lib/store'
import type { Floor } from './lib/store'
import { generatePlans } from './lib/generator'
import type { Plan } from './lib/generator'
import { exportPng, openFile, partsTable, printLayout, saveFile } from './lib/exporter'
import { FloorPatterns } from './components/FloorPatterns'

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

type LastPlaced = { id: string; end: WorldConn; ci: number; type: PieceType }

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
  const [ghost, setGhost] = useState<{ pieces: Piece[]; endKey: string; replace?: boolean; label?: string } | null>(null)
  const [plans, setPlans] = useState<{ plans: Plan[]; reason?: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const lastPlaced = useRef<LastPlaced | null>(null)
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
  const used = useMemo(() => countPieces(layout.pieces), [layout.pieces])
  const inv = settings.inventory

  const flash = useCallback((m: string) => {
    setToast(m)
    window.clearTimeout((flash as unknown as { t?: number }).t)
    ;(flash as unknown as { t?: number }).t = window.setTimeout(() => setToast(null), 2800)
  }, [])

  // keep active end valid
  const activeEnd: EndRef | null = useMemo(() => {
    const a = ed.activeEnd
    if (a && graph.byId.has(a.pieceId) && !graph.partner.has(key(a))) return a
    return null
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
      } else if (graph.open.length) {
        const o = graph.open[graph.open.length - 1]
        end = o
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
      lastPlaced.current = { id: piece.id, end, ci, type }
      ed.setActiveEnd(nextEnd(piece, ci, buildGraph(pieces)))
      ed.setSelected(null)
    },
    [activeEnd, graph, layout.pieces, commit, ed, roomW, roomH, settings.onlyInventory, used, inv, flash],
  )

  const flipLast = useCallback(() => {
    const lp = lastPlaced.current
    if (!lp || layout.pieces[layout.pieces.length - 1]?.id !== lp.id) {
      flash('Andersherum geht nur direkt nach dem Anbauen')
      return
    }
    const n = PIECES[lp.type].connectors.length
    const ci = (lp.ci + 1) % n
    const p = { ...attachPiece(lp.type, ci, lp.end), id: lp.id }
    const pieces = layout.pieces.map((x) => (x.id === lp.id ? p : x))
    commit((l) => ({ ...l, pieces }))
    lastPlaced.current = { ...lp, ci }
    ed.setActiveEnd(nextEnd(p, ci, buildGraph(pieces)))
  }, [layout.pieces, commit, ed, flash])

  const removePiece = useCallback(
    (id: string) => {
      const p = graph.byId.get(id)
      if (!p) return
      // continue building from the neighbour
      let back: EndRef | null = null
      PIECES[p.type].connectors.forEach((_, ci) => {
        const pr = graph.partner.get(key({ pieceId: id, ci }))
        if (pr && !back) back = pr
      })
      commit((l) => ({ ...l, pieces: l.pieces.filter((x) => x.id !== id) }))
      ed.setActiveEnd(back)
      ed.setSelected(null)
    },
    [graph, commit, ed],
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
    commit((l) => ({ ...l, pieces: l.pieces.map((p) => (p.id === ed.selected ? { ...p, rot: (p.rot + 22.5) % 360 } : p)) }))
  }, [ed.selected, commit])

  const runAutoClose = useCallback(() => {
    const open = graph.open
    if (open.length < 2) {
      flash('Es gibt keine zwei offenen Enden zum Verbinden')
      return
    }
    const from = activeEnd ? connWorld(graph.byId.get(activeEnd.pieceId)!, activeEnd.ci) : open[0]
    const targets = open.filter((o) => !(o.pieceId === from.pieceId && o.ci === from.ci))
    const avail = settings.onlyInventory ? { straight: Math.max(0, inv.straight - used.straight), curve: Math.max(0, inv.curve - used.curve) } : null
    setBusy(true)
    setTimeout(() => {
      const res = autoClose(from, targets, avail, layout.pieces, { w: roomW, h: roomH }) ?? autoClose(from, targets, avail, layout.pieces, null)
      setBusy(false)
      if (!res) {
        flash('Keine Verbindung mit Geraden und Kurven gefunden')
        return
      }
      setGhost({ pieces: movesToPieces(from, res.moves), endKey: key(from) })
    }, 30)
  }, [graph, activeEnd, settings.onlyInventory, inv, used, flash, layout.pieces, roomW, roomH])

  const clearAll = () => {
    if (!layout.pieces.length) return
    commit((l) => ({ ...l, pieces: [] }))
    ed.setActiveEnd(null)
    ed.setSelected(null)
    setGhost(null)
    flash('Strecke geleert. Strg+Z oder ↶ holt sie zurück.')
  }

  const acceptGhost = () => {
    if (!ghost) return
    const add = ghost.pieces
    const replace = ghost.replace
    commit((l) => ({ ...l, pieces: replace ? add : [...l.pieces, ...add] }))
    setGhost(null)
    setPlans(null)
    ed.setActiveEnd(null)
    flash(replace ? 'Strecke übernommen. Strg+Z holt die alte zurück.' : `${add.length} Teile eingefügt`)
  }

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

  useEffect(() => setHlRoute(null), [layout.pieces.length])

  // keyboard
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return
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
        const id = ed.selected ?? lastPlaced.current?.id
        if (id) removePiece(id)
      } else if (e.key === 'Tab' || e.key === 'f') {
        e.preventDefault()
        flipLast()
      } else if (e.key === 'r') rotateSel()
      else if (e.key === 'Escape') {
        ed.setSelected(null)
        setGhost(null)
      } else if (e.key === 'Enter' && ghost) acceptGhost()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  })

  const sel = ed.selected ? graph.byId.get(ed.selected) : null
  const totalM = trackLengthCm(layout.pieces) / 100
  const parts = partsTable(layout.pieces, inv)
  const missing = parts.filter((p) => p.missing)

  return (
    <>
      <Canvas
        ref={canvas}
        ed={{ ...ed, activeEnd }}
        graph={graph}
        outside={outside}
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
      {moveAll && <div className="mode-pill card">✥ Ganze Strecke verschieben ist an: zieh ein Teil <button className="btn" onClick={() => setMoveAll(false)}>Fertig</button></div>}

      <div
        className={`float${seeThrough ? ' see' : ''}${canvasBusy ? ' busy' : ''}`}
        style={panelPos ? { left: panelPos.x, top: panelPos.y } : undefined}
      >
      <div className="topbar card">
        <div className="grip" title="Menü verschieben" onPointerDown={startPanelDrag} onPointerMove={movePanel} onPointerUp={endPanelDrag} onPointerCancel={endPanelDrag} onDoubleClick={() => setPanelPos(null)}>⠿</div>
        <div className="logo">LTB</div>
        <input className="name-input" value={layout.name} onChange={(e) => ed.setLive((l) => ({ ...l, name: e.target.value }))} aria-label="Name der Strecke" />
        <button className={`icon-btn${seeThrough ? ' on' : ''}`} title="Menü durchsichtig" onClick={() => setSeeThrough((v) => !v)}>◐</button>
        <button className="icon-btn" title={collapsed ? 'Seitenleiste öffnen' : 'Seitenleiste schließen'} onClick={() => setCollapsed((c) => !c)}>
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
            <button key={t} className={`tab${tab === t ? ' on' : ''}`} onClick={() => { setTab(t); setCollapsed(false) }}>
              <span className="ti">{i}</span>
              {l}
            </button>
          ))}
        </div>
        <div className="side-body">
          {tab === 'build' && (
            <>
              <h3>Teil anbauen</h3>
              <div className="palette">
                {PALETTE.map((p) => {
                  const free = inv[p.type] - used[p.type]
                  return (
                    <button key={p.label} className="pal-btn" onClick={() => place(p.type, p.ci)} title={`${p.label} (Taste ${p.kbd}) · ${PIECES[p.type].hint}`}>
                      <span className="kbd">{p.kbd}</span>
                      <span className={`badge${free <= 0 ? ' out' : ''}`}>{free}</span>
                      <PieceIcon type={p.type} flip={p.flip} />
                      {p.label}
                    </button>
                  )
                })}
              </div>
              <p className="hint">
                {activeEnd
                  ? 'Neue Teile werden am blauen Ende angebaut. Klick auf ein rotes Ende, um woanders weiterzubauen.'
                  : layout.pieces.length
                    ? 'Klick auf ein rotes offenes Ende, um dort weiterzubauen.'
                    : 'Wähle ein Teil, um zu starten. Es wird in deinen Raum gelegt.'}
              </p>
              <div className="btns">
                <button className="btn" onClick={flipLast} title="Taste Tab">⇄ Andersherum</button>
                <button className="btn" onClick={runAutoClose} disabled={busy}>✨ {busy ? 'Suche …' : 'Auto-Schließen'}</button>
              </div>
              <h3>Strecke aus Katalog bauen</h3>
              <p className="hint small">Berechnet Vorschläge, die nur Teile aus deinem Bestand nutzen und in den Raum passen.</p>
              <button className="btn primary" disabled={busy} onClick={() => { setBusy(true); setGhost(null); setTimeout(() => { setPlans(generatePlans(inv, roomW, roomH)); setBusy(false) }, 30) }}>🪄 {busy ? 'Berechne …' : 'Vorschläge berechnen'}</button>
              {plans?.reason && <p className="hint missing">{plans.reason}</p>}
              {plans?.plans.map((pl) => (
                <div key={pl.id} className={`route${ghost?.label === pl.name ? ' on' : ''}`} onClick={() => { setGhost({ pieces: pl.pieces, endKey: '', replace: true, label: pl.name }); setTimeout(() => canvas.current?.fit(), 30) }}>
                  <PlanThumb pieces={pl.pieces} />
                  <div style={{ flex: 1 }}>
                    <b>{pl.name}</b>
                    <div className="small">{pl.desc}</div>
                    <div className="small">{pl.pieces.length} Teile: {pl.used.straight} Geraden, {pl.used.curve} Kurven{pl.used.switchL + pl.used.switchR ? `, ${pl.used.switchL + pl.used.switchR} Weichen` : ''} · {pl.widthCm} × {pl.depthCm} cm</div>
                  </div>
                </div>
              ))}
              <h3>Bedienung</h3>
              <p className="hint small">
                Teile ziehen zum Verschieben, beim Loslassen rasten sie ein. Mit gedrückter Umschalttaste ziehst du den ganzen verbundenen Abschnitt.
                Klick auf ⟶ an einer Weiche schaltet sie um. Entf löscht, R dreht, Strg+Z macht rückgängig. Rot gestrichelt sind Lücken, orange Teile liegen außerhalb des Raums.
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
                            <button onClick={() => ed.setInventory(t, inv[t] - 1)}>−</button>
                            <input type="number" value={inv[t]} onChange={(e) => ed.setInventory(t, parseInt(e.target.value) || 0)} />
                            <button onClick={() => ed.setInventory(t, inv[t] + 1)}>+</button>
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
                  <button className="btn" onClick={() => { navigator.clipboard.writeText(missing.map((m) => `${m.missing} × LEGO City ${m.name}`).join('\n')); flash('Einkaufsliste kopiert') }}>Kopieren</button>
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
                <label className="field">Breite (cm)<input type="number" value={layout.room.widthCm} onChange={(e) => commit((l) => ({ ...l, room: { ...l.room, widthCm: Math.max(20, +e.target.value || 0) } }))} /></label>
                <label className="field">Tiefe (cm)<input type="number" value={layout.room.depthCm} onChange={(e) => commit((l) => ({ ...l, room: { ...l.room, depthCm: Math.max(20, +e.target.value || 0) } }))} /></label>
              </div>
              <div className="btns">
                {[[120, 80, 'Tisch 120×80'], [200, 150, 'Spielteppich 200×150'], [300, 250, 'Zimmer 3×2,5 m'], [400, 350, 'Wohnzimmer 4×3,5 m']].map(([w, d, n]) => (
                  <button key={n} className="btn" onClick={() => commit((l) => ({ ...l, room: { ...l.room, widthCm: +w, depthCm: +d } }))}>{n}</button>
                ))}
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
              {outside.size > 0 && <p className="hint missing">{outside.size} Teile liegen außerhalb der Fläche (orange markiert).</p>}
            </>
          )}
        </div>
      </div>
      </div>

      <div className="toolbar card">
        <button className={`icon-btn${moveAll ? ' on' : ''}`} title="Ganze Strecke verschieben: jedes gezogene Teil nimmt alle Teile mit" onClick={() => setMoveAll((v) => !v)}>✥</button>
        <button className="icon-btn" title="Strecke leeren (Strg+Z holt sie zurück)" disabled={!layout.pieces.length} onClick={clearAll}>🗑</button>
        <button className="icon-btn" title="Rückgängig (Strg+Z)" disabled={!ed.canUndo} onClick={ed.undo}>↶</button>
        <button className="icon-btn" title="Wiederholen (Strg+Y)" disabled={!ed.canRedo} onClick={ed.redo}>↷</button>
        <button className="icon-btn" title="Menü" onClick={() => setMenu((m) => !m)}>⋮</button>
        {menu && (
          <div className="menu card" onClick={() => setMenu(false)}>
            <button onClick={clearAll}>🗑 Strecke leeren</button>
            <button onClick={() => openFile().then((l) => { commit(() => ({ ...defaultLayout(), ...l })); ed.setActiveEnd(null); setTimeout(() => canvas.current?.fit(), 50) }).catch((e) => flash(String(e.message ?? e)))}>📂 Datei öffnen …</button>
            <button onClick={() => saveFile(layout)}>💾 Als Datei speichern</button>
            <hr />
            <button onClick={() => exportPng(canvas.current!.svg()!, layout)}>🖼️ Als Bild (PNG) exportieren</button>
            <button onClick={() => printLayout(canvas.current!.svg()!, layout, inv)}>🖨️ Bauplan drucken / PDF</button>
            <hr />
            <div className="menu-label">🎨 Farbschema</div>
            {THEMES.map((t) => (
              <button key={t.id} className={t.id === themeId ? 'on' : ''} onClick={() => setThemeId(t.id)}>
                <span className="theme-dots">{t.swatches.map((c) => <span key={c} style={{ background: c }} />)}</span>
                {t.name}
                {t.id === themeId && <span className="check">✓</span>}
              </button>
            ))}
            <hr />
            <button onClick={() => { const l = demoLayout(); commit((x) => ({ ...x, pieces: l })); setTimeout(() => canvas.current?.fit(), 50) }}>🚂 Beispielstrecke laden</button>
          </div>
        )}
      </div>

      <div className="zoom card">
        <button className="icon-btn" title="Vergrößern" onClick={() => canvas.current?.zoom(1.3)}>＋</button>
        <button className="icon-btn" title="Verkleinern" onClick={() => canvas.current?.zoom(1 / 1.3)}>－</button>
        <button className="icon-btn" title="Alles anzeigen" onClick={() => canvas.current?.fit()}>⤢</button>
      </div>

      {sel && (
        <div className="sel-pop card">
          <span className="t">{PIECES[sel.type].name}</span>
          {PIECES[sel.type].isSwitch && <button className="btn" onClick={() => toggleSwitch(sel.id)}>Umschalten</button>}
          <button className="btn" onClick={rotateSel}>⟳ Drehen</button>
          <button className="btn" onClick={() => removePiece(sel.id)}>🗑 Löschen</button>
          <button className="icon-btn" onClick={() => ed.setSelected(null)}>✕</button>
        </div>
      )}

      {ghost && (
        <div className="ghost-bar card">
          {ghost.label ? <>{ghost.label}: {ghost.pieces.length} Teile{layout.pieces.length ? ', ersetzt die aktuelle Strecke' : ''}</> : <>Vorschlag: {ghost.pieces.length} Teile ({ghost.pieces.filter((p) => p.type === 'straight').length} Geraden, {ghost.pieces.filter((p) => p.type === 'curve').length} Kurven)</>}
          <button className="btn primary" onClick={acceptGhost}>Übernehmen</button>
          <button className="btn" onClick={() => setGhost(null)}>Verwerfen</button>
        </div>
      )}

      <div className="status card">
        <span>{layout.pieces.length} Teile</span>
        <span>{totalM.toFixed(2)} m Gleis</span>
        <span className={graph.open.length ? 'warn' : ''}>{graph.open.length} offene Enden</span>
        {missing.length > 0 && <span className="warn">{missing.reduce((a, m) => a + m.missing, 0)} Teile fehlen</span>}
      </div>

      {toast && <div className="toast">{toast}</div>}
    </>
  )
}

function PlanThumb({ pieces }: { pieces: Piece[] }) {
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
