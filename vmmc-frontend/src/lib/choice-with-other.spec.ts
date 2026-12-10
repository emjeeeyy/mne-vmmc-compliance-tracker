import { describe, expect, it } from 'vitest'
import { OTHER_CHOICE, choiceAfterPick, choiceSelection } from './choice-with-other'

const VACCINES = ['Influenza', 'Hepatitis B', 'BCG', 'COVID-19'] as const

describe('choiceSelection: what the dropdown shows for the text behind it', () => {
  it('shows nothing for an empty box', () => {
    expect(choiceSelection('', VACCINES, false)).toBe('')
    expect(choiceSelection('   ', VACCINES, false)).toBe('')
  })

  it('shows the usual answer by its name', () => {
    expect(choiceSelection('BCG', VACCINES, false)).toBe('BCG')
    expect(choiceSelection('Hepatitis B', VACCINES, false)).toBe('Hepatitis B')
  })

  it('finds the usual answer however it was typed, and shows it spelled the usual way', () => {
    expect(choiceSelection(' hepatitis b ', VACCINES, false)).toBe('Hepatitis B')
    expect(choiceSelection('covid-19', VACCINES, false)).toBe('COVID-19')
  })

  it('shows "Other" for any text that is not a usual answer (an older record, a file import)', () => {
    expect(choiceSelection('Tetanus', VACCINES, false)).toBe(OTHER_CHOICE)
  })

  it('keeps showing "Other" once it was chosen, even while its box is still empty', () => {
    expect(choiceSelection('', VACCINES, true)).toBe(OTHER_CHOICE)
    expect(choiceSelection('BCG', VACCINES, true)).toBe(OTHER_CHOICE)
  })
})

describe('choiceAfterPick: the text the box holds after a pick', () => {
  it('fills the box with a usual answer', () => {
    expect(choiceAfterPick('BCG', 'Tetanus', VACCINES)).toBe('BCG')
  })

  it('empties the box for the empty choice', () => {
    expect(choiceAfterPick('', 'BCG', VACCINES)).toBe('')
  })

  it('empties the box for "Other" when it held a usual answer, so the person types their own', () => {
    expect(choiceAfterPick(OTHER_CHOICE, 'BCG', VACCINES)).toBe('')
    expect(choiceAfterPick(OTHER_CHOICE, 'hepatitis b', VACCINES)).toBe('')
  })

  it("keeps the person's own text when they pick \"Other\" again", () => {
    expect(choiceAfterPick(OTHER_CHOICE, 'Tetanus', VACCINES)).toBe('Tetanus')
  })

  it('stays empty for "Other" on an empty box', () => {
    expect(choiceAfterPick(OTHER_CHOICE, '', VACCINES)).toBe('')
  })
})
