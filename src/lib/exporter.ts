import { PIECES, PIECE_ORDER, STUD_CM } from './geometry'
import type { Inventory, Piece } from './layout'
import { bounds, countPieces, trackLengthCm } from './layout'
import type { Layout } from './store'

function download(name: string, blob: Blob) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

const safe = (s: string) => s.replace(/[^\wäöüÄÖÜß -]+/g, '').trim() || 'strecke'

export function saveFile(layout: Layout) {
  download(`${safe(layout.name)}.lego-track.json`, new Blob([JSON.stringify(layout, null, 2)], { type: 'application/json' }))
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
        const data = JSON.parse(await f.text())
        if (!Array.isArray(data.pieces)) throw new Error('Ungültige Datei')
        res(data)
      } catch (e) {
        rej(e)
      }
    }
    i.click()
  })
}

/** Standalone SVG string framing room + track. */
export function layoutSvg(svgEl: SVGSVGElement, layout: Layout, cleanMarkers = true): { svg: string; w: number; h: number } {
  const clone = svgEl.cloneNode(true) as SVGSVGElement
  if (cleanMarkers) clone.querySelectorAll('.end,.lever,.gap').forEach((n) => n.remove())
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
  // drop grid
  clone.querySelectorAll('path[stroke="#d2d5da"]').forEach((n) => n.remove())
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
  c.toBlob((b) => b && download(`${safe(layout.name)}.png`, b), 'image/png')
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

export function printLayout(svgEl: SVGSVGElement, layout: Layout, inv: Inventory) {
  const { svg } = layoutSvg(svgEl, layout)
  const rows = partsTable(layout.pieces, inv)
  const w = window.open('', '_blank')
  if (!w) return
  w.document.write(`<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${layout.name}</title>
  <style>body{font-family:system-ui,sans-serif;margin:24px;color:#202124}svg{width:100%;height:auto;max-height:70vh}
  table{border-collapse:collapse;margin-top:16px}td,th{border:1px solid #ccc;padding:6px 12px;text-align:left}.m{color:#c5221f;font-weight:600}</style></head><body>
  <h1>${layout.name}</h1>
  <p>Raum ${layout.room.widthCm} × ${layout.room.depthCm} cm · ${layout.pieces.length} Teile · ${(trackLengthCm(layout.pieces) / 100).toFixed(1)} m Gleis</p>
  ${svg}
  <h2>Teileliste</h2><table><tr><th>Teil</th><th>Benötigt</th><th>Vorhanden</th><th>Fehlt</th></tr>
  ${rows.map((r) => `<tr><td>${r.name}</td><td>${r.used}</td><td>${r.owned}</td><td class="${r.missing ? 'm' : ''}">${r.missing || '–'}</td></tr>`).join('')}
  </table><script>setTimeout(()=>print(),400)</script></body></html>`)
  w.document.close()
}
