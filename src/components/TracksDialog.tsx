import { useEffect, useRef, useState } from 'react'
import { defaultLayout } from '../lib/store'
import type { Doc, Editor } from '../lib/store'
import { Icon } from './Icon'
import { PlanThumb } from './PlanThumb'

type Props = { ed: Editor; onClose: () => void; onOpenFile: () => void }

const when = (t: number) => new Date(t).toLocaleString('de-DE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** "Meine Strecken": switch between saved tracks, create, copy and delete them. */
export function TracksDialog({ ed, onClose, onOpenFile }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  useEffect(() => ref.current?.showModal(), [])

  const create = () => {
    // same room as now: people plan several tracks for one room
    ed.createDoc({ ...defaultLayout(), name: `Strecke ${ed.docs.length + 1}`, room: ed.layout.room })
    onClose()
  }
  const open = (d: Doc) => {
    if (d.id !== ed.docId) ed.openDoc(d.id)
    onClose()
  }

  return (
    <dialog ref={ref} className="tracks" aria-label="Meine Strecken" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="tracks-in">
        <div className="tracks-head">
          <h2>Meine Strecken</h2>
          <button className="icon-btn" aria-label="Schließen" onClick={onClose}><Icon name="close" /></button>
        </div>
        <div className="btns">
          <button className="btn primary" onClick={create}><Icon name="plus" size={18} />Neue Strecke</button>
          <button className="btn" onClick={onOpenFile}><Icon name="folder" size={18} />Datei öffnen</button>
        </div>
        <ul>
          {ed.docs.map((d) => (
            <li key={d.id} className={d.id === ed.docId ? 'on' : ''}>
              <button className="track-open" onClick={() => open(d)}>
                <PlanThumb pieces={d.layout.pieces} />
                <span>
                  <b>{d.layout.name || 'Ohne Namen'}</b>
                  <span className="small">{d.layout.pieces.length} {d.layout.pieces.length === 1 ? 'Teil' : 'Teile'} · {d.id === ed.docId ? 'geöffnet' : when(d.updatedAt)}</span>
                </span>
              </button>
              {confirmId === d.id ? (
                <span className="confirm">
                  <button className="btn danger" onClick={() => { ed.deleteDoc(d.id); setConfirmId(null) }}>Löschen</button>
                  <button className="btn" onClick={() => setConfirmId(null)}>Behalten</button>
                </span>
              ) : (
                <>
                  <button className="icon-btn" title="Kopie anlegen" aria-label={`${d.layout.name} kopieren`} onClick={() => { ed.createDoc({ ...d.layout, name: `${d.layout.name} (Kopie)` }); onClose() }}><Icon name="copy" /></button>
                  <button className="icon-btn" title="Löschen" aria-label={`${d.layout.name} löschen`} onClick={() => setConfirmId(d.id)}><Icon name="trash" /></button>
                </>
              )}
            </li>
          ))}
        </ul>
        <p className="hint small">Alles wird automatisch in diesem Browser gespeichert. Für ein Backup oder ein anderes Gerät: Menü oben rechts, „Als Datei speichern“.</p>
      </div>
    </dialog>
  )
}
