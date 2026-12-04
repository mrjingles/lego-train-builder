import { useCallback, useEffect, useRef, useState } from 'react'
import type { Piece, EndRef, Inventory } from './layout'
import { emptyInventory } from './layout'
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

export type Layout = {
  version: 1
  name: string
  pieces: Piece[]
  room: Room
}

export type Settings = { inventory: Inventory; onlyInventory: boolean }

const LS_LAYOUT = 'ltb.layout'
const LS_SETTINGS = 'ltb.settings'

export const defaultLayout = (): Layout => ({
  version: 1,
  name: 'Meine Strecke',
  pieces: [],
  room: { widthCm: 200, depthCm: 150, floor: 'parkett' },
})

function load<T>(k: string, fb: () => T): T {
  try {
    const v = localStorage.getItem(k)
    if (v) return { ...fb(), ...JSON.parse(v) }
  } catch {
    /* ignore */
  }
  return fb()
}

export function useEditor() {
  const [layout, setLayoutRaw] = useState<Layout>(() => load(LS_LAYOUT, defaultLayout))
  const [settings, setSettings] = useState<Settings>(() => {
    const s = load(LS_SETTINGS, () => ({
      inventory: { ...emptyInventory(), straight: 16, curve: 16 } as Inventory,
      onlyInventory: false,
    }))
    return { ...s, inventory: { ...emptyInventory(), ...s.inventory } }
  })
  const [activeEnd, setActiveEnd] = useState<EndRef | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const past = useRef<Layout[]>([])
  const future = useRef<Layout[]>([])
  const [, force] = useState(0)

  useEffect(() => {
    try { localStorage.setItem(LS_LAYOUT, JSON.stringify(layout)) } catch { /* storage unavailable */ }
  }, [layout])
  useEffect(() => {
    try { localStorage.setItem(LS_SETTINGS, JSON.stringify(settings)) } catch { /* storage unavailable */ }
  }, [settings])

  const commit = useCallback((fn: (l: Layout) => Layout) => {
    setLayoutRaw((l) => {
      const n = fn(l)
      if (n === l) return l
      past.current.push(l)
      if (past.current.length > 200) past.current.shift()
      future.current = []
      return n
    })
    force((x) => x + 1)
  }, [])

  /** Update without creating an undo step (e.g. while dragging). */
  const setLive = useCallback((fn: (l: Layout) => Layout) => setLayoutRaw(fn), [])

  const undo = useCallback(() => {
    const prev = past.current.pop()
    if (!prev) return
    setLayoutRaw((cur) => {
      future.current.push(cur)
      return prev
    })
    force((x) => x + 1)
  }, [])
  const redo = useCallback(() => {
    const nxt = future.current.pop()
    if (!nxt) return
    setLayoutRaw((cur) => {
      past.current.push(cur)
      return nxt
    })
    force((x) => x + 1)
  }, [])

  const setInventory = (t: PieceType, n: number) =>
    setSettings((s) => ({ ...s, inventory: { ...s.inventory, [t]: Math.max(0, n) } }))

  return {
    layout,
    commit,
    setLive,
    undo,
    redo,
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
    pushHistory: (l: Layout) => {
      past.current.push(l)
      future.current = []
    },
    settings,
    setSettings,
    setInventory,
    activeEnd,
    setActiveEnd,
    selected,
    setSelected,
  }
}

export type Editor = ReturnType<typeof useEditor>
