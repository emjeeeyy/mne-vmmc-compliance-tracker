import { describe, expect, it } from 'vitest'
import { departmentChoices, departmentLabel } from './department-choices'

describe('departmentChoices: the department dropdown in "Request a Change"', () => {
  const list = [
    { id: 'd2', name: 'Radiology', code: 'RAD' },
    { id: 'd1', name: 'Nursing Service', code: 'NUR' },
    { id: 'd3', name: 'Laboratory', code: 'LAB' },
  ]

  it('lists the departments by name, each showing its code', () => {
    expect(departmentChoices(list).map((c) => c.label)).toEqual(['Laboratory (LAB)', 'Nursing Service (NUR)', 'Radiology (RAD)'])
  })

  it('sends the code, which is what the server looks the department up by', () => {
    expect(departmentChoices(list).map((c) => c.value)).toEqual(['LAB', 'NUR', 'RAD'])
  })

  it('leaves out a department that has no code to ask for it by', () => {
    expect(departmentChoices([...list, { id: 'd4', name: 'Pharmacy', code: '' }]).map((c) => c.value)).toEqual(['LAB', 'NUR', 'RAD'])
  })

  it('is empty for an empty list', () => {
    expect(departmentChoices([])).toEqual([])
  })

  it('does not change the list it was given', () => {
    const before = list.map((d) => d.code)
    departmentChoices(list)
    expect(list.map((d) => d.code)).toEqual(before)
  })
})

describe("departmentLabel: a department request in the administrator's list", () => {
  const list = [
    { id: 'd1', name: 'Pulmonary Medicine', code: 'PUL' },
    { id: 'd2', name: 'Oncology', code: 'ONC' },
  ]

  it('shows the name with its code, the same way the dropdown does', () => {
    expect(departmentLabel('PUL', list)).toBe('Pulmonary Medicine (PUL)')
    expect(departmentLabel('ONC', list)).toBe('Oncology (ONC)')
  })

  it('finds the code however it was typed (an old request may be in lower case or have spaces)', () => {
    expect(departmentLabel(' onc ', list)).toBe('Oncology (ONC)')
  })

  it('shows the code as it was sent when the department is not in the list', () => {
    expect(departmentLabel('XYZ', list)).toBe('XYZ')
  })

  it('shows the code as it was sent when the list has not been read (or could not be)', () => {
    expect(departmentLabel('PUL', null)).toBe('PUL')
    expect(departmentLabel('PUL', undefined)).toBe('PUL')
    expect(departmentLabel('PUL', [])).toBe('PUL')
  })

  it('does not match a department that has no code, even for an empty value', () => {
    expect(departmentLabel('', [{ id: 'd3', name: 'Pharmacy', code: '' }])).toBe('')
  })
})
