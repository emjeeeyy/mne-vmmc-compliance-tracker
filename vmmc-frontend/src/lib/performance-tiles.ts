export interface PerformanceStats {
  reviews: number
  approvals: number
  approvalRate: number
}

export interface PerformanceTile {
  label: string
  value: string
  color: string
}

const UNKNOWN = '—'

const whole = (n: number | null | undefined, suffix = ''): string => (typeof n === 'number' && Number.isFinite(n) ? `${n}${suffix}` : UNKNOWN)

/** The administrator's three review totals on Profile. When the totals could not be read (or have not arrived) every figure is a dash:
 * a failed read used to show 0 reviews, 0 approvals and 0%, which looks like an answer. A real zero is still shown as a zero. */
export function performanceTiles(stats: PerformanceStats | null | undefined): PerformanceTile[] {
  return [
    { label: 'Reviews', value: whole(stats?.reviews), color: '#1f3151' },
    { label: 'Approvals', value: whole(stats?.approvals), color: '#047857' },
    { label: 'Approval Rate', value: whole(stats?.approvalRate, '%'), color: '#047857' },
  ]
}
