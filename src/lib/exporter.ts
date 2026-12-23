import { PIECES, PIECE_ORDER, STUD_CM } from './geometry'
import type { Inventory, Piece } from './layout'
import { bounds, countPieces, trackLengthCm } from './layout'
import { parseLayout } from './store'
import type { Layout } from './store'

/**
 * Inside a claude.ai artifact the frame blocks normal downloads and offers its own instead.
 * Requested once at startup because the answer can take a while.
 */
type ArtifactDownloads = { save(req: { filename: string; data: Blob }): Promise<unknown> }
const host = (window as { claude?: { use?: (name: 'downloads') => Promise<ArtifactDownloads | null> } }).claude
let artifactDownloads: ArtifactDownloads | null = null
host?.use?.('downloads').then((d) => { artifactDownloads = d }, () => {})

/** Offer a file to the user. Throws an Error with a German message if that isn't possible. */
async function download(name: string, blob: Blob) {
  if (host) {
    if (!artifactDownloads) throw new Error('Speichern als Datei ist in dieser Ansicht nicht verfügbar')
    try {
      await artifactDownloads.save({ filename: name, data: blob })
    } catch (e) {
      if ((e as { code?: string }).code === 'declined') return
      throw new Error('Datei konnte nicht gespeichert werden')
    }
    return
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

const safe = (s: string) => s.replace(/[^\wäöüÄÖÜß -]+/g, '').trim() || 'strecke'

export function saveFile(layout: Layout) {
  return download(`${safe(layout.name)}.lego-track.json`, new Blob([JSON.stringify(layout, null, 2)], { type: 'application/json' }))
}

export function openFile(): Promise<Layout> {
  return new Promise((res, rej) => {
    const i = document.createElement('input')
    i.type = 'file'
    i.accept = '.json,application/json'
    i.onchange = async () => {
      try {
        const f = i.files?.[0]
        if (!f) return rej(new Error('Keine Datei'))
        const layout = parseLayout(JSON.parse(await f.text()))
        if (!layout) throw new Error('keine Strecke')
        res(layout)
      } catch {
        rej(new Error('Das ist keine gültige Strecken-Datei'))
      }
    }
    i.click()
  })
}

/** Standalone SVG string framing room + track. */
export function layoutSvg(svgEl: SVGSVGElement, layout: Layout, cleanMarkers = true): { svg: string; w: number; h: number } {
  const clone = svgEl.cloneNode(true) as SVGSVGElement
  clone.querySelectorAll('.grid,.hits,.trk-sel').forEach((n) => n.remove())
  if (cleanMarkers) clone.querySelectorAll('.end,.lever,.gap,.trk-warn,.trk-over').forEach((n) => n.remove())
  // theme colours are CSS variables of the page, which a standalone SVG can't see
  const css = getComputedStyle(document.documentElement)
  for (const v of ['--accent', '--canvas-bg', '--room-line', '--room-label']) clone.style.setProperty(v, css.getPropertyValue(v))
  const rw = layout.room.widthCm / STUD_CM
  const rh = layout.room.depthCm / STUD_CM
  const b = layout.pieces.length ? bounds(layout.pieces) : { minX: 0, minY: 0, maxX: rw, maxY: rh }
  const minX = Math.min(0, b.minX) - 30
  const minY = Math.min(0, b.minY) - 30
  const w = Math.max(rw, b.maxX) + 30 - minX
  const h = Math.max(rh, b.maxY) + 30 - minY
  clone.setAttribute('viewBox', `${minX} ${minY} ${w} ${h}`)
  const scale = Math.min(4, 2400 / w)
  clone.setAttribute('width', String(Math.round(w * scale)))
  clone.setAttribute('height', String(Math.round(h * scale)))
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  return { svg: new XMLSerializer().serializeToString(clone), w: w * scale, h: h * scale }
}

export async function exportPng(svgEl: SVGSVGElement, layout: Layout) {
  const { svg, w, h } = layoutSvg(svgEl, layout)
  const img = new Image()
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await img.decode()
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(img, 0, 0, w, h)
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/png'))
  if (!blob) throw new Error('Bild konnte nicht erstellt werden')
  await download(`${safe(layout.name)}.png`, blob)
}

export function partsTable(pieces: Piece[], inv: Inventory) {
  const used = countPieces(pieces)
  return PIECE_ORDER.filter((t) => used[t] || inv[t]).map((t) => ({
    type: t,
    name: PIECES[t].name,
    used: used[t],
    owned: inv[t],
    missing: Math.max(0, used[t] - inv[t]),
  }))
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

/** Opens the printable plan. Returns false if the browser blocked the window. */
export function printLayout(svgEl: SVGSVGElement, layout: Layout, inv: Inventory): boolean {
  const { svg } = layoutSvg(svgEl, layout)
  const rows = partsTable(layout.pieces, inv)
  const w = window.open('', '_blank')
  if (!w) return false
  w.document.write(`<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${esc(layout.name)}</title>
  <style>body{font-family:system-ui,sans-serif;margin:24px;color:#202124}svg{width:100%;height:auto;max-height:70vh}
  table{border-collapse:collapse;margin-top:16px}td,th{border:1px solid #ccc;padding:6px 12px;text-align:left}.m{color:#c5221f;font-weight:600}</style></head><body>
  <h1>${esc(layout.name)}</h1>
  <p>Raum ${layout.room.widthCm} × ${layout.room.depthCm} cm · ${layout.pieces.length} Teile · ${(trackLengthCm(layout.pieces) / 100).toFixed(1)} m Gleis</p>
  ${svg}
  <h2>Teileliste</h2><table><tr><th>Teil</th><th>Benötigt</th><th>Vorhanden</th><th>Fehlt</th></tr>
  ${rows.map((r) => `<tr><td>${r.name}</td><td>${r.used}</td><td>${r.owned}</td><td class="${r.missing ? 'm' : ''}">${r.missing || '–'}</td></tr>`).join('')}
  </table><script>setTimeout(()=>print(),400)</script></body></html>`)
  w.document.close()
  return true
}
