/**
 * One page, two or more views, one pressed at a time: the unit head's "Staff Registry" / "My Clearance" on Clearance & Logs, and
 * the administrator's phone "Staff Directory" / "Health Modules". The group is named and each button says whether it is pressed,
 * so a screen reader hears "Clearance view, My Clearance, pressed". Every button is 44px tall (phone rule).
 */
export default function ViewSwitch<T extends string>({ label, options, value, onChange, maxWidth }: {
  label: string
  options: { value: T; label: string }[]
  value: T
  onChange: (next: T) => void
  /** On a wide screen the switch need not stretch across the page. */
  maxWidth?: number
}) {
  return (
    <div role="group" aria-label={label} style={{ display: 'flex', gap: 8, marginBottom: 16, maxWidth }}>
      {options.map(option => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            style={{ flex: 1, background: active ? '#1d3d93' : '#fff', color: active ? '#fff' : '#5a6678', border: 'none', borderRadius: 999, padding: '10px 12px', minHeight: 44, fontSize: 12, fontWeight: 800, letterSpacing: '0.02em', textTransform: 'uppercase', cursor: 'pointer', whiteSpace: 'nowrap', boxShadow: active ? 'none' : '0 2px 6px rgba(0,0,0,0.04)' }}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
