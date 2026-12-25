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
type Saved = { current?: string; docs: Doc[]; deleted: Record<string, number> }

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
    // absurd coordinates would make the drawing code choke
    if (Math.abs(p.x) > 1e5 || Math.abs(p.y) > 1e5 || Math.abs(p.rot) > 1e5) continue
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

/** False if the browser refused, e.g. because storage is full or switched off. */
function writeJson(k: string, v: unknown): boolean {
  try {
    localStorage.setItem(k, JSON.stringify(v))
    return true
  } catch {
    return false
  }
}

type Step = { layout: Layout; end: EndRef | null }

type State = {
  id: string
  updatedAt: number
  past: Step[]
  present: Layout
  /** Open end where the next piece goes, as chosen by the user. Part of undo. */
  end: EndRef | null
  future: Step[]
  /** All saved tracks except the open one. */
  others: Doc[]
  /** Deleted tracks and when, so that another tab doesn't bring them back. */
  deleted: Record<string, number>
}

const fromDoc = (d: Doc, others: Doc[], deleted: Record<string, number>): State => ({ id: d.id, updatedAt: d.updatedAt, past: [], present: d.layout, end: null, future: [], others, deleted })
const toDoc = (s: State): Doc => ({ id: s.id, updatedAt: s.updatedAt, layout: s.present })

function readSaved(): Saved | null {
  const saved = readJson(LS_DOCS)
  if (!isObj(saved) || !Array.isArray(saved.docs)) return null
  const docs = (saved.docs as unknown[]).flatMap((d): Doc[] => {
    const layout = isObj(d) ? parseLayout(d.layout) : null
    return isObj(d) && layout && typeof d.id === 'string' ? [{ id: d.id, updatedAt: isNum(d.updatedAt) ? d.updatedAt : 0, layout }] : []
  })
  const deleted = isObj(saved.deleted) ? (Object.fromEntries(Object.entries(saved.deleted).filter(([, t]) => isNum(t))) as Record<string, number>) : {}
  return { current: typeof saved.current === 'string' ? saved.current : undefined, docs, deleted }
}

/**
 * Join two lists of tracks, e.g. what this tab knows and what another tab has saved meanwhile:
 * the newer version of each track wins, deleted ones stay deleted.
 */
export function mergeDocs(a: Doc[], b: Doc[], deleted: Record<string, number>): Doc[] {
  const out = new Map<string, Doc>()
  for (const d of [...a, ...b]) {
    const cur = out.get(d.id)
    if ((!cur || d.updatedAt > cur.updatedAt) && !(deleted[d.id] >= d.updatedAt)) out.set(d.id, d)
  }
  return [...out.values()]
}

function loadState(): State {
  const saved = readSaved()
  if (saved) {
    const cur = saved.docs.find((d) => d.id === saved.current) ?? saved.docs[0]
    if (cur) return fromDoc(cur, saved.docs.filter((d) => d !== cur), saved.deleted)
  } else {
    // unreadable: keep a copy instead of overwriting it with an empty track
    try {
      const raw = localStorage.getItem(LS_DOCS)
      if (raw) localStorage.setItem(`${LS_DOCS}.broken`, raw)
    } catch {
      /* storage unavailable */
    }
  }
  return fromDoc({ id: uid(), updatedAt: Date.now(), layout: parseLayout(readJson(LS_LAYOUT_OLD)) ?? defaultLayout() }, [], saved?.deleted ?? {})
}

/** Take over what another tab has saved. The open track only changes if the other version is newer. */
function adopt(s: State, saved: Saved): State {
  const deleted = { ...s.deleted, ...saved.deleted }
  const docs = mergeDocs([toDoc(s), ...s.others], saved.docs, deleted)
  const mine = docs.find((d) => d.id === s.id)
  const others = docs.filter((d) => d.id !== s.id)
  // deleted elsewhere: keep it open here, it is saved again with the next change
  if (!mine || mine.updatedAt <= s.updatedAt) return { ...s, others, deleted }
  return fromDoc(mine, others, deleted)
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
  const [selection, setSelection] = useState<string[]>([])
  const [saveFailed, setSaveFailed] = useState(false)
  const setActiveEnd = useCallback((end: EndRef | null) => setState((s) => ({ ...s, end })), [])
  const setSelected = useCallback((id: string | null) => setSelection(id ? [id] : []), [])

  // Save shortly after the last change, and right away when the page goes away.
  const latest = useRef(state)
  useEffect(() => {
    latest.current = state
    const t = window.setTimeout(() => setSaveFailed(!saveState(state)), 250)
    return () => window.clearTimeout(t)
  }, [state])
  useEffect(() => {
    const flush = () => saveState(latest.current)
    const onStorage = (e: StorageEvent) => {
      const saved = e.key === LS_DOCS ? readSaved() : null
      if (saved) setState((s) => adopt(s, saved))
      if (e.key === LS_SETTINGS) setSettings(loadSettings())
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', flush)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', flush)
    }
  }, [])
  useEffect(() => {
    if (localStorageText(LS_SETTINGS) !== JSON.stringify(settings)) writeJson(LS_SETTINGS, settings)
  }, [settings])

  /** Change the track as one undo step. `end`: where to build on afterwards, if that changes. */
  const commit = useCallback((fn: (l: Layout) => Layout, end?: EndRef | null) => {
    const now = Date.now()
    setState((s) => {
      const n = fn(s.present)
      return n === s.present ? s : { ...s, updatedAt: now, past: [...s.past, { layout: s.present, end: s.end }].slice(-MAX_UNDO), present: n, end: end === undefined ? s.end : end, future: [] }
    })
  }, [])

  /** Update without creating an undo step (e.g. while dragging). */
  const setLive = useCallback((fn: (l: Layout) => Layout) => {
    const now = Date.now()
    setState((s) => ({ ...s, updatedAt: now, present: fn(s.present) }))
  }, [])

  /** Record `l` as the undo step for live changes made since. */
  const pushHistory = useCallback((l: Layout) => {
    setState((s) => ({ ...s, past: [...s.past, { layout: l, end: s.end }].slice(-MAX_UNDO), future: [] }))
  }, [])

  // The name is not part of undo, so stepping back never renames the track.
  const undo = useCallback(() => {
    const now = Date.now()
    setState((s) => {
      const prev = s.past.at(-1)
      if (!prev) return s
      return { ...s, updatedAt: now, past: s.past.slice(0, -1), present: { ...prev.layout, name: s.present.name }, end: prev.end, future: [...s.future, { layout: s.present, end: s.end }] }
    })
  }, [])
  const redo = useCallback(() => {
    const now = Date.now()
    setState((s) => {
      const next = s.future.at(-1)
      if (!next) return s
      return { ...s, updatedAt: now, past: [...s.past, { layout: s.present, end: s.end }], present: { ...next.layout, name: s.present.name }, end: next.end, future: s.future.slice(0, -1) }
    })
  }, [])

  const createDoc = (layout: Layout) => {
    setSelection([])
    const id = uid()
    const now = Date.now()
    setState((s) => {
      // "Oval" next to an existing "Oval" becomes "Oval 2"
      const names = new Set([s.present.name, ...s.others.map((d) => d.layout.name)])
      let name = layout.name
      for (let n = 2; names.has(name); n++) name = `${layout.name} ${n}`
      return fromDoc({ id, updatedAt: now, layout: { ...layout, name } }, [toDoc(s), ...s.others], s.deleted)
    })
  }
  const openDoc = (id: string) => {
    setSelection([])
    setState((s) => {
      const doc = s.others.find((d) => d.id === id)
      return doc ? fromDoc(doc, [toDoc(s), ...s.others.filter((d) => d !== doc)], s.deleted) : s
    })
  }
  const deleteDoc = (id: string) => {
    const now = Date.now()
    const blank: Doc = { id: uid(), updatedAt: now, layout: defaultLayout() }
    if (id === state.id) setSelection([])
    setState((s) => {
      const deleted = Object.fromEntries([...Object.entries(s.deleted), [id, now] as const].slice(-200))
      if (s.id !== id) return { ...s, deleted, others: s.others.filter((d) => d.id !== id) }
      const [next, ...rest] = [...s.others].sort((a, b) => b.updatedAt - a.updatedAt)
      return fromDoc(next ?? blank, rest, deleted)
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
    activeEnd: state.end,
    setActiveEnd,
    /** Ids of all selected pieces. */
    selection,
    setSelection,
    /** The selected piece, if it is exactly one. */
    selected: selection.length === 1 ? selection[0] : null,
    setSelected,
    /** The browser refuses to store the tracks. */
    saveFailed,
  }
}

function localStorageText(k: string) {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}

/** Saves everything, but keeps newer tracks another tab has saved in the meantime. */
function saveState(s: State): boolean {
  const saved = readSaved()
  const deleted = { ...saved?.deleted, ...s.deleted }
  // fixed order, so that two tabs with the same tracks write the same text
  const docs = mergeDocs([toDoc(s), ...s.others], saved?.docs ?? [], deleted).sort((a, b) => (a.id < b.id ? -1 : 1))
  // each tab has its own open track; the one in front decides which opens next time
  const next = { current: document.hasFocus() ? s.id : (saved?.current ?? s.id), docs, deleted }
  if (localStorageText(LS_DOCS) === JSON.stringify(next)) return true
  return writeJson(LS_DOCS, next)
}

export type Editor = ReturnType<typeof useEditor>
