import { describe, expect, it } from 'vitest'
import { departmentChoices } from './department-choices'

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
