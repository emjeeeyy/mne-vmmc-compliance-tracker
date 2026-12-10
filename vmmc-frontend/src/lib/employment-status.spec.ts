import { describe, expect, it } from 'vitest'
import { displayChangeValue, EMPLOYMENT_STATUS_OPTIONS } from './employment-status'

describe('EMPLOYMENT_STATUS_OPTIONS', () => {
  it('offers exactly Active and Inactive, as the stored codes the backend expects', () => {
    expect(EMPLOYMENT_STATUS_OPTIONS.map((o) => o.value)).toEqual(['ACTIVE', 'INACTIVE'])
  })
})

describe('displayChangeValue', () => {
  it('shows an employment status by its label, not the stored code', () => {
    expect(displayChangeValue('employment_status', 'ACTIVE')).toBe('Active')
    expect(displayChangeValue('employment_status', 'INACTIVE')).toBe('Inactive')
    expect(displayChangeValue('employment_status', ' inactive ')).toBe('Inactive')
  })

  it('shows an old free-text status exactly as it was sent', () => {
    expect(displayChangeValue('employment_status', 'On leave')).toBe('On leave')
  })

  it('leaves every other field alone, even when the value looks like a status', () => {
    expect(displayChangeValue('job_title', 'ACTIVE')).toBe('ACTIVE')
    expect(displayChangeValue('department_code', 'RAD')).toBe('RAD')
  })

  it('shows a department by name and code when the departments are known, and by code alone when they are not', () => {
    const departments = [{ id: 'd1', name: 'Pulmonary Medicine', code: 'PUL' }]
    expect(displayChangeValue('department_code', 'PUL', departments)).toBe('Pulmonary Medicine (PUL)')
    expect(displayChangeValue('department_code', 'PUL', null)).toBe('PUL')
    expect(displayChangeValue('department_code', 'ONC', departments)).toBe('ONC')
  })

  it('does not turn another field into a department, even when its value is a department code', () => {
    const departments = [{ id: 'd1', name: 'Pulmonary Medicine', code: 'PUL' }]
    expect(displayChangeValue('job_title', 'PUL', departments)).toBe('PUL')
  })

  it('shows a dash for nothing', () => {
    expect(displayChangeValue('job_title', null)).toBe('—')
    expect(displayChangeValue('job_title', '')).toBe('—')
  })
})
