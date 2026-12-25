import { PIECES, PIECE_ORDER } from './geometry'
import { PLAN_COLORS, planSvg } from './planSvg'
import type { Inventory, Piece } from './layout'
import { countPieces, trackLengthCm } from './layout'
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
  // on phones the share sheet offers "save to Files/Photos", which a download link can't
  const file = new File([blob], name, { type: blob.type })
  if (window.matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
    }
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

/** Lets the user pick a saved track. `skipped`: number of pieces in the file that this app can't show. */
export function openFile(): Promise<{ layout: Layout; skipped: number }> {
  return new Promise((res, rej) => {
    const i = document.createElement('input')
    i.type = 'file'
    i.accept = '.json,application/json'
    i.onchange = async () => {
      try {
        const f = i.files?.[0]
        if (!f) return rej(new Error('Keine Datei'))
        const data = JSON.parse(await f.text())
        const layout = parseLayout(data)
        if (!layout) throw new Error('keine Strecke')
        res({ layout, skipped: data.pieces.length - layout.pieces.length })
      } catch {
        rej(new Error('Das ist keine gültige Strecken-Datei'))
      }
    }
    i.click()
  })
}

/** Save the track as a picture, as on screen or as a building plan with counts. */
export async function exportPng(svgEl: SVGSVGElement, layout: Layout, plan = false) {
  const css = getComputedStyle(document.documentElement)
  const v = (n: string) => css.getPropertyValue(n).trim()
  const defs = plan ? '' : new XMLSerializer().serializeToString(svgEl.querySelector('defs')!)
  const { svg, w, h } = planSvg(layout, { plan, defs, background: v('--canvas-bg'), ...(!plan && { line: v('--room-line'), label: v('--room-label') }) })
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
  await download(`${safe(layout.name)}${plan ? ' Bauplan' : ''}.png`, blob)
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
export function printLayout(layout: Layout, inv: Inventory): boolean {
  const { svg } = planSvg(layout, { plan: true })
  const rows = partsTable(layout.pieces, inv)
  const w = window.open('', '_blank')
  if (!w) return false
  w.document.write(`<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${esc(layout.name)}</title>
  <style>body{font-family:system-ui,sans-serif;margin:24px;color:#202124}svg{width:100%;height:auto;max-height:64vh}h1{margin:0}h2{font-size:16px;margin:16px 0 0}p{margin:4px 0 8px}
  i{display:inline-block;width:12px;height:12px;border-radius:3px;border:1px solid #30343a;margin-right:8px;vertical-align:-1px;print-color-adjust:exact;-webkit-print-color-adjust:exact}
  table{border-collapse:collapse;margin-top:16px}td,th{border:1px solid #ccc;padding:6px 12px;text-align:left}.m{color:#c5221f;font-weight:600}</style></head><body>
  <h1>${esc(layout.name)}</h1>
  <p>Raum ${layout.room.widthCm} × ${layout.room.depthCm} cm · ${layout.pieces.length} Teile · ${(trackLengthCm(layout.pieces) / 100).toFixed(1).replace('.', ',')} m Gleis. Raster: 10 cm. Die Zahl auf einem Abschnitt sagt, wie viele gleiche Teile dort hintereinander liegen.</p>
  ${svg}
  <h2>Teileliste</h2><table><tr><th>Teil</th><th>Benötigt</th><th>Vorhanden</th><th>Fehlt</th></tr>
  ${rows.filter((r) => r.used).map((r) => `<tr><td><i style="background:${PLAN_COLORS[r.type]}"></i>${r.name}</td><td>${r.used}</td><td>${r.owned}</td><td class="${r.missing ? 'm' : ''}">${r.missing || '–'}</td></tr>`).join('')}
  </table><script>setTimeout(()=>print(),400)</script></body></html>`)
  w.document.close()
  return true
}
