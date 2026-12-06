import { describe, expect, it } from 'vitest'
import { flipToggleLine, parseToggleMarker } from './toggle'

describe('parseToggleMarker', () => {
  it('reads closed and open markers', () => {
    expect(parseToggleMarker('[>] Title')).toBe('closed')
    expect(parseToggleMarker('[v] Title')).toBe('open')
    expect(parseToggleMarker('[>]')).toBe('closed')
    expect(parseToggleMarker('[v]\ncontinued')).toBe('open')
  })
  it('ignores anything else', () => {
    expect(parseToggleMarker('[x] Title')).toBeUndefined()
    expect(parseToggleMarker('[>]Title')).toBeUndefined()
    expect(parseToggleMarker('[V] Title')).toBeUndefined()
    expect(parseToggleMarker(' [>] Title')).toBeUndefined()
  })
})

describe('flipToggleLine', () => {
  it('flips the toggle that starts the line', () => {
    expect(flipToggleLine('- [>] Title')).toBe('- [v] Title')
    expect(flipToggleLine('\t\t* [v] Title [>] x')).toBe('\t\t* [>] Title [>] x')
    expect(flipToggleLine('12. [>] Title')).toBe('12. [v] Title')
    expect(flipToggleLine('> - [v]')).toBe('> - [>]')
  })
  it('leaves other lines alone', () => {
    expect(flipToggleLine('[>] Title')).toBeUndefined()
    expect(flipToggleLine('- [ ] task')).toBeUndefined()
    expect(flipToggleLine('- text [>] later')).toBeUndefined()
  })
})
