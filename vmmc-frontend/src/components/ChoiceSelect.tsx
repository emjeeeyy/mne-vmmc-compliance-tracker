'use client'

import { useState, type CSSProperties } from 'react'
import { ChevronDown } from 'lucide-react'
import { OTHER_CHOICE, choiceAfterPick, choiceSelection } from '@/lib/choice-with-other'

/**
 * A dropdown of the usual answers plus "Other…", which opens a text box for anything else (see `lib/choice-with-other.ts`). The
 * value is the plain text the form already held, so nothing that reads it changes. The caller supplies the label (`htmlFor={id}`),
 * the input look (`style`) and the focus ring (`className`); the text box is named by `otherLabel`.
 */
export function ChoiceSelect({ id, value, onChange, choices, emptyLabel = 'Choose…', otherLabel, otherPlaceholder, maxLength = 100, className, style }: {
  id: string
  value: string
  onChange: (value: string) => void
  choices: readonly string[]
  emptyLabel?: string
  /** The accessible name of the text box that opens for "Other…", e.g. "Other vaccine". */
  otherLabel: string
  otherPlaceholder?: string
  maxLength?: number
  className?: string
  style: CSSProperties
}) {
  // Text that is not a usual answer (an older record) starts in "Other"; the choice then stays until another one is picked, so
  // clearing the text box does not make it disappear.
  const [chosenOther, setChosenOther] = useState(() => choiceSelection(value, choices, false) === OTHER_CHOICE)
  const selected = choiceSelection(value, choices, chosenOther)

  return (
    <div>
      <div style={{ position: 'relative' }}>
        <select
          id={id}
          value={selected}
          onChange={(e) => {
            const pick = e.target.value
            setChosenOther(pick === OTHER_CHOICE)
            onChange(choiceAfterPick(pick, value, choices))
          }}
          className={className}
          style={{ ...style, padding: '0 44px 0 14px', appearance: 'none', cursor: 'pointer', color: selected ? style.color ?? '#1f2937' : '#5f6b7d' }}
        >
          <option value="">{emptyLabel}</option>
          {choices.map((c) => <option key={c} value={c}>{c}</option>)}
          <option value={OTHER_CHOICE}>Other…</option>
        </select>
        <ChevronDown size={18} color="#333" aria-hidden="true" style={{ position: 'absolute', right: 16, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
      </div>
      {selected === OTHER_CHOICE && (
        <input
          id={`${id}-other`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          maxLength={maxLength}
          placeholder={otherPlaceholder}
          aria-label={otherLabel}
          className={className}
          style={{ ...style, marginTop: 8 }}
        />
      )}
    </div>
  )
}
