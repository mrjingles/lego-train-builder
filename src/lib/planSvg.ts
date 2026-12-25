import { PIECES, STUD_CM, pathPoints, ptsToD, toWorld } from './geometry'
import type { PieceType } from './geometry'
import { bounds, buildGraph, key } from './layout'
import type { Graph, Piece } from './layout'
import type { Layout } from './store'

/** Colors of the piece types on the building plan. */
export const PLAN_COLORS: Record<PieceType, string> = {
  straight: '#b4bac1',
  curve: '#8fbcf5',
  switchL: '#f7cf57',
  switchR: '#f5a05f',
  crossover: '#c79af0',
  crossing: '#8fd3a2',
}

/** Same pieces in a row, e.g. four straights. Curves only count together while they bend the same way. */
export type Run = { type: PieceType; pieces: Piece[] }

export function findRuns(pieces: Piece[], g: Graph): Run[] {
  const seen = new Set<string>()
  const walk = (p: Piece, ci: number): Piece[] => {
    const out: Piece[] = []
    let cur = { p, ci }
    for (;;) {
      const n = g.partner.get(key({ pieceId: cur.p.id, ci: cur.ci }))
      const q = n && g.byId.get(n.pieceId)
      // a curve bending on joins start to end; end to end or start to start would be an S
      if (!n || !q || q.type !== p.type || seen.has(q.id) || (p.type === 'curve' && n.ci === cur.ci)) return out
      seen.add(q.id)
      out.push(q)
      cur = { p: q, ci: 1 - n.ci }
    }
  }
  return pieces.flatMap((p): Run[] => {
    if (seen.has(p.id)) return []
    seen.add(p.id)
    if (p.type !== 'straight' && p.type !== 'curve') return [{ type: p.type, pieces: [p] }]
    const back = walk(p, 0).reverse()
    return [{ type: p.type, pieces: [...back, p, ...walk(p, 1)] }]
  })
}

const f = (n: number) => n.toFixed(2)
const cm = (studs: number) => Math.round(studs * STUD_CM)

type Look = {
  /** Building plan: white floor, one color per type, counts and size of the track. */
  plan: boolean
  /** Pattern definitions of the floors, for the picture. */
  defs?: string
  background?: string
  line?: string
  label?: string
}

/** The track as a standalone picture, independent of what the screen shows right now. */
export function planSvg(layout: Layout, look: Look): { svg: string; w: number; h: number } {
  const { pieces, room } = layout
  const rw = room.widthCm / STUD_CM
  const rh = room.depthCm / STUD_CM
  const b = pieces.length ? bounds(pieces) : { minX: 0, minY: 0, maxX: rw, maxY: rh }
  const font = Math.max(7, Math.min(16, Math.max(rw, rh) / 34))
  const pad = font * 3.2
  const x = Math.min(0, b.minX - 4) - pad
  const y = Math.min(0, b.minY - 4) - pad
  const w = Math.max(rw, b.maxX + 4) + pad - x
  const h = Math.max(rh, b.maxY + 4) + pad - y
  const line = look.line || '#3c4043'
  const label = look.label || '#5f6368'
  const text = (px: number, py: number, s: string, extra = '') => `<text x="${f(px)}" y="${f(py)}" font-size="${f(font)}" text-anchor="middle" fill="${label}" ${extra}>${s}</text>`

  const out: string[] = []
  out.push(`<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${look.plan ? '#fff' : look.background || '#e8eaed'}"/>`)
  out.push(`<rect width="${f(rw)}" height="${f(rh)}" fill="#fff"/>`)
  if (look.plan) {
    // 10 cm grid
    let d = ''
    for (let gx = 12.5; gx < rw; gx += 12.5) d += `M${gx} 0V${f(rh)}`
    for (let gy = 12.5; gy < rh; gy += 12.5) d += `M0 ${gy}H${f(rw)}`
    out.push(`<path d="${d}" stroke="#e3e6ea" stroke-width=".5" fill="none"/>`)
  } else out.push(`<rect width="${f(rw)}" height="${f(rh)}" fill="url(#floor-${room.floor})" opacity=".6"/>`)
  out.push(`<rect width="${f(rw)}" height="${f(rh)}" fill="none" stroke="${line}" stroke-width="1"/>`)
  out.push(text(rw / 2, -font * 0.7, `${room.widthCm} cm`), text(-font * 0.7, rh / 2, `${room.depthCm} cm`, `transform="rotate(-90 ${f(-font * 0.7)} ${f(rh / 2)})"`))

  const g = buildGraph(pieces)
  const paths = (p: Piece) => PIECES[p.type].paths.map((_, i) => pathPoints(p.type, i).pts.map((q) => toWorld(p, q)))
  const side = (p: Piece, i: number, off: number) => {
    const pts = paths(p)[i]
    return ptsToD(pts.map((q, k) => {
      const a = pts[Math.max(0, k - 1)]
      const c = pts[Math.min(pts.length - 1, k + 1)]
      const l = Math.hypot(c.x - a.x, c.y - a.y) || 1
      return { x: q.x - ((c.y - a.y) / l) * off, y: q.y + ((c.x - a.x) / l) * off }
    }))
  }
  for (const p of pieces) {
    const all = paths(p).map((q) => ptsToD(q)).join('')
    if (look.plan) out.push(`<path d="${all}" stroke="#30343a" stroke-width="8.8" fill="none"/>`, `<path d="${all}" stroke="${PLAN_COLORS[p.type]}" stroke-width="7.6" fill="none"/>`)
    else out.push(`<path d="${all}" stroke="#5d6164" stroke-width="8" fill="none"/>`, `<path d="${all}" stroke="#4a4d50" stroke-width="8" stroke-dasharray="1.2 2.8" fill="none"/>`)
    const rails = PIECES[p.type].paths.map((_, i) => side(p, i, 2.6) + side(p, i, -2.6)).join('')
    out.push(`<path d="${rails}" stroke="${look.plan ? '#5f6670' : '#c9cdd1'}" stroke-width="${look.plan ? 0.5 : 0.9}" fill="none"/>`)
  }
  let joints = ''
  for (const c of g.conns) {
    const n = { x: -Math.sin((c.a * Math.PI) / 180) * 4, y: Math.cos((c.a * Math.PI) / 180) * 4 }
    joints += `M${f(c.x + n.x)} ${f(c.y + n.y)}L${f(c.x - n.x)} ${f(c.y - n.y)}`
  }
  out.push(`<path d="${joints}" stroke="#17181a" stroke-width="${look.plan ? 1.3 : 0.9}" fill="none"/>`)

  if (look.plan && pieces.length) {
    const short: Partial<Record<PieceType, string>> = { switchL: 'L', switchR: 'R', crossover: 'GW', crossing: '+' }
    for (const r of findRuns(pieces, g)) {
      const mid = r.pieces[r.pieces.length >> 1]
      const pts = pathPoints(mid.type, 0).pts
      // an even number has its middle at a joint
      const c = toWorld(mid, r.pieces.length % 2 ? pts[pts.length >> 1] : (() => {
        const prev = r.pieces[(r.pieces.length >> 1) - 1]
        const ci = PIECES[mid.type].connectors.findIndex((_, i) => g.partner.get(key({ pieceId: mid.id, ci: i }))?.pieceId === prev.id)
        return PIECES[mid.type].connectors[Math.max(0, ci)]
      })())
      const s = short[r.type] ?? `${r.pieces.length}×`
      const k = Math.max(1, font / 8)
      const bw = (5 + s.length * 4.6) * k
      out.push(`<rect x="${f(c.x - bw / 2)}" y="${f(c.y - 5 * k)}" width="${f(bw)}" height="${f(10 * k)}" rx="${f(5 * k)}" fill="#fff" stroke="#30343a" stroke-width=".7"/><text x="${f(c.x)}" y="${f(c.y + 2.6 * k)}" font-size="${f(7.4 * k)}" font-weight="700" text-anchor="middle" fill="#202124">${s}</text>`)
    }
    const by = Math.max(rh, b.maxY + 4) + font * 1.7
    out.push(`<text x="${f((b.minX + b.maxX) / 2)}" y="${f(by)}" font-size="${f(font * 0.9)}" text-anchor="middle" font-weight="600" fill="#202124">Strecke ${cm(b.maxX - b.minX + 8)} × ${cm(b.maxY - b.minY + 8)} cm</text>`)
  }
  const scale = Math.min(6, 2800 / Math.max(w, h))
  const W = Math.round(w * scale)
  const H = Math.round(h * scale)
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(x)} ${f(y)} ${f(w)} ${f(h)}" width="${W}" height="${H}" font-family="system-ui,-apple-system,Segoe UI,sans-serif">${look.defs ?? ''}${out.join('')}</svg>`,
    w: W,
    h: H,
  }
}
