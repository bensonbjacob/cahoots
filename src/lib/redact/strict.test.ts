import { describe, expect, it } from 'vitest'
import { compilePrivateTerms, containsPrivateTerm } from './index'

const terms = compilePrivateTerms(['Bramblefold', 'Avery Quill'])

describe('containsPrivateTerm', () => {
  it.each([
    'Bramblefold',
    'Bramble-fold',
    'Bramble fold',
    'B r a m b l e f o l d',
    'Bramblef0ld',
    'Brambl\u0435fold',
    'Br\u00e4mblefold',
    'AVERY_QUILL',
    'avery-quill',
    'AveryQuill',
    'avery.quill',
    'Quill, Avery',
    'quill avery',
    'Av3ry Qu1ll',
  ])('catches %s', (text) => {
    expect(containsPrivateTerm(`You shipped ${text} this year`, terms)).toBe(true)
  })

  it('does not flag a clean sentence', () => {
    expect(containsPrivateTerm('You shipped the bramble fence and folded the docs', terms)).toBe(false)
  })

  it('falls back to redact for short terms', () => {
    const short = compilePrivateTerms(['Zed'])
    expect(containsPrivateTerm('ship it with Zed today', short)).toBe(true)
    expect(containsPrivateTerm('nothing here', short)).toBe(false)
  })

  it('null terms means none', () => {
    expect(containsPrivateTerm('Bramblefold', null)).toBe(false)
  })
})
