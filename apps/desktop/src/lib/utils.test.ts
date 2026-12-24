import { describe, expect, test } from 'bun:test'
import { cn } from '@/lib/utils'

describe('cn', () => {
  test('keeps a colour next to a type-scale size', () => {
    expect(cn('text-muted-foreground', 'text-caption')).toBe(
      'text-muted-foreground text-caption',
    )
    expect(cn('text-mono-label', 'text-status-error-text')).toBe(
      'text-mono-label text-status-error-text',
    )
  })

  test('a later size replaces an earlier one', () => {
    expect(cn('text-sm', 'text-caption')).toBe('text-caption')
    expect(cn('text-body', 'text-mono-caption')).toBe('text-mono-caption')
  })

  test('an elevation replaces a stock shadow', () => {
    expect(cn('shadow-lg', 'shadow-popover')).toBe('shadow-popover')
  })
})
