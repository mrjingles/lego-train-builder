import { useState } from 'react'

type Props = { value: number; min: number; max: number; onChange: (n: number) => void; label: string }

/** Whole-number input that only applies the value once typing is finished (blur or Enter). */
export function NumberField({ value, min, max, onChange, label }: Props) {
  const [draft, setDraft] = useState<string | null>(null)
  const apply = () => {
    const n = Math.round(Number(draft))
    if (draft?.trim() && Number.isFinite(n)) {
      const v = Math.min(max, Math.max(min, n))
      if (v !== value) onChange(v)
    }
    setDraft(null)
  }
  return (
    <input
      type="text"
      inputMode="numeric"
      aria-label={label}
      value={draft ?? String(value)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
      onBlur={apply}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
    />
  )
}
