import { useCallback, useEffect, useRef, useState } from 'react'
import type { Piece, EndRef, Inventory } from './layout'
import { emptyInventory, uid } from './layout'
import { PIECES } from './geometry'
import type { PieceType } from './geometry'

export type Floor = 'parkett' | 'laminat' | 'teppich' | 'teppichBlau' | 'fliesen' | 'beton' | 'tisch' | 'grundplatte'
export const FLOORS: { id: Floor; name: string }[] = [
  { id: 'parkett', name: 'Parkett' },
  { id: 'laminat', name: 'Laminat hell' },
  { id: 'teppich', name: 'Teppich grau' },
  { id: 'teppichBlau', name: 'Teppich blau' },
  { id: 'fliesen', name: 'Fliesen' },
  { id: 'beton', name: 'Beton' },
  { id: 'tisch', name: 'Holztisch' },
  { id: 'grundplatte', name: 'Grüne Grundplatte' },
]

export type Room = { widthCm: number; depthCm: number; floor: Floor }
export const ROOM_MIN = 20
export const ROOM_MAX = 2000

export type Layout = {
  version: 1
  name: string
  pieces: Piece[]
  room: Room
}

export type Settings = { inventory: Inventory; onlyInventory: boolean }

/** A saved track. All tracks live in the browser's localStorage. */
export type Doc = { id: string; updatedAt: number; layout: Layout }

/** Pre-"Meine Strecken" key that held the only track. Read once for migration. */
const LS_LAYOUT_OLD = 'ltb.layout'
const LS_DOCS = 'ltb.docs'
const LS_SETTINGS = 'ltb.settings'

export const defaultLayout = (): Layout => ({
  version: 1,
  name: 'Meine Strecke',
  pieces: [],
  room: { widthCm: 200, depthCm: 150, floor: 'parkett' },
})

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Turn untrusted JSON (file, localStorage) into a layout the editor can render, or null if it isn't one. */
export function parseLayout(data: unknown): Layout | null {
  if (!isObj(data) || !Array.isArray(data.pieces)) return null
  const def = defaultLayout()
  const ids = new Set<string>()
  const pieces: Piece[] = []
  for (const p of data.pieces as unknown[]) {
    if (!isObj(p) || typeof p.type !== 'string' || !Object.hasOwn(PIECES, p.type)) continue
    if (!isNum(p.x) || !isNum(p.y) || !isNum(p.rot)) continue
    const type = p.type as PieceType
    const id = typeof p.id === 'string' && p.id && !ids.has(p.id) ? p.id : uid()
    ids.add(id)
    pieces.push({ id, type, x: p.x, y: p.y, rot: p.rot, state: PIECES[type].isSwitch ? (p.state === 1 ? 1 : 0) : undefined })
  }
  const room = isObj(data.room) ? data.room : {}
  const size = (v: unknown, fb: number) => (isNum(v) ? Math.min(ROOM_MAX, Math.max(ROOM_MIN, v)) : fb)
  return {
    version: 1,
    name: typeof data.name === 'string' ? data.name : def.name,
    pieces,
    room: {
      widthCm: size(room.widthCm, def.room.widthCm),
      depthCm: size(room.depthCm, def.room.depthCm),
      floor: FLOORS.find((f) => f.id === room.floor)?.id ?? def.room.floor,
    },
  }
}

function readJson(k: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(k) ?? 'null')
  } catch {
    return null
  }
}

function writeJson(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v))
  } catch {
    /* storage unavailable */
  }
}

type State = {
  id: string
  updatedAt: number
  past: Layout[]
  present: Layout
  future: Layout[]
  /** All saved tracks except the open one. */
  others: Doc[]
}

const fromDoc = (d: Doc, others: Doc[]): State => ({ id: d.id, updatedAt: d.updatedAt, past: [], present: d.layout, future: [], others })
const toDoc = (s: State): Doc => ({ id: s.id, updatedAt: s.updatedAt, layout: s.present })

function loadState(): State {
  const saved = readJson(LS_DOCS)
  if (isObj(saved) && Array.isArray(saved.docs)) {
    const docs = (saved.docs as unknown[]).flatMap((d): Doc[] => {
      const layout = isObj(d) ? parseLayout(d.layout) : null
      return isObj(d) && layout && typeof d.id === 'string' ? [{ id: d.id, updatedAt: isNum(d.updatedAt) ? d.updatedAt : 0, layout }] : []
    })
    const cur = docs.find((d) => d.id === saved.current) ?? docs[0]
    if (cur) return fromDoc(cur, docs.filter((d) => d !== cur))
  }
  return fromDoc({ id: uid(), updatedAt: Date.now(), layout: parseLayout(readJson(LS_LAYOUT_OLD)) ?? defaultLayout() }, [])
}

function loadSettings(): Settings {
  const s = readJson(LS_SETTINGS)
  const inventory: Inventory = { ...emptyInventory(), straight: 16, curve: 16 }
  if (!isObj(s)) return { inventory, onlyInventory: false }
  if (isObj(s.inventory))
    for (const t of Object.keys(inventory) as PieceType[]) {
      const n = s.inventory[t]
      if (isNum(n)) inventory[t] = Math.max(0, Math.round(n))
    }
  return { inventory, onlyInventory: s.onlyInventory === true }
}

const MAX_UNDO = 200

export function useEditor() {
  const [state, setState] = useState<State>(loadState)
  const [settings, setSettings] = useState<Settings>(loadSettings)
  const [activeEnd, setActiveEnd] = useState<EndRef | null>(null)
  const [selected, setSelected] = useState<string | null>(null)

  // Save shortly after the last change, and right away when the page goes away.
  const latest = useRef(state)
  useEffect(() => {
    latest.current = state
    const t = window.setTimeout(() => saveState(state), 250)
    return () => window.clearTimeout(t)
  }, [state])
  useEffect(() => {
    const flush = () => saveState(latest.current)
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', flush)
    }
  }, [])
  useEffect(() => writeJson(LS_SETTINGS, settings), [settings])

  const commit = useCallback((fn: (l: Layout) => Layout) => {
    const now = Date.now()
    setState((s) => {
      const n = fn(s.present)
      return n === s.present ? s : { ...s, updatedAt: now, past: [...s.past, s.present].slice(-MAX_UNDO), present: n, future: [] }
    })
  }, [])

  /** Update without creating an undo step (e.g. while dragging). */
  const setLive = useCallback((fn: (l: Layout) => Layout) => {
    const now = Date.now()
    setState((s) => ({ ...s, updatedAt: now, present: fn(s.present) }))
  }, [])

  /** Record `l` as the undo step for live changes made since. */
  const pushHistory = useCallback((l: Layout) => {
    setState((s) => ({ ...s, past: [...s.past, l].slice(-MAX_UNDO), future: [] }))
  }, [])

  // The name is not part of undo, so stepping back never renames the track.
  const undo = useCallback(() => {
    const now = Date.now()
    setState((s) => {
      const prev = s.past.at(-1)
      if (!prev) return s
      return { ...s, updatedAt: now, past: s.past.slice(0, -1), present: { ...prev, name: s.present.name }, future: [...s.future, s.present] }
    })
  }, [])
  const redo = useCallback(() => {
    const now = Date.now()
    setState((s) => {
      const next = s.future.at(-1)
      if (!next) return s
      return { ...s, updatedAt: now, past: [...s.past, s.present], present: { ...next, name: s.present.name }, future: s.future.slice(0, -1) }
    })
  }, [])

  const resetCursor = () => {
    setActiveEnd(null)
    setSelected(null)
  }

  const createDoc = (layout: Layout) => {
    const doc: Doc = { id: uid(), updatedAt: Date.now(), layout }
    setState((s) => fromDoc(doc, [toDoc(s), ...s.others]))
    resetCursor()
  }
  const openDoc = (id: string) => {
    setState((s) => {
      const doc = s.others.find((d) => d.id === id)
      return doc ? fromDoc(doc, [toDoc(s), ...s.others.filter((d) => d !== doc)]) : s
    })
    resetCursor()
  }
  const deleteDoc = (id: string) => {
    const blank: Doc = { id: uid(), updatedAt: Date.now(), layout: defaultLayout() }
    if (id === state.id) resetCursor()
    setState((s) => {
      if (s.id !== id) return { ...s, others: s.others.filter((d) => d.id !== id) }
      const [next, ...rest] = [...s.others].sort((a, b) => b.updatedAt - a.updatedAt)
      return fromDoc(next ?? blank, rest)
    })
  }

  const setInventory = (t: PieceType, n: number) =>
    setSettings((s) => ({ ...s, inventory: { ...s.inventory, [t]: Math.max(0, n) } }))

  return {
    layout: state.present,
    commit,
    setLive,
    pushHistory,
    undo,
    redo,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    docId: state.id,
    docs: [toDoc(state), ...state.others].sort((a, b) => b.updatedAt - a.updatedAt),
    createDoc,
    openDoc,
    deleteDoc,
    settings,
    setSettings,
    setInventory,
    activeEnd,
    setActiveEnd,
    selected,
    setSelected,
  }
}

function saveState(s: State) {
  writeJson(LS_DOCS, { current: s.id, docs: [toDoc(s), ...s.others] })
}

export type Editor = ReturnType<typeof useEditor>
