import { describe, expect, it } from 'vitest'
import { seal, unseal } from '../src/secrets.js'

describe('sealed secrets (AES-256-GCM)', () => {
  const secret = 'cl3-s3cr3te-du-marchand'

  it('opens back to the same text, and seals differently each time', () => {
    const once = seal(secret, 'moncash:1')
    const twice = seal(secret, 'moncash:1')
    expect(unseal(once, 'moncash:1')).toBe(secret)
    expect(once.equals(twice)).toBe(false) // a fresh IV
    expect(once.includes(Buffer.from(secret))).toBe(false)
    expect(once.toString('latin1')).not.toContain('s3cr3te')
  })

  it('refuses a changed value, or one moved to another business', () => {
    const sealed = seal(secret, 'moncash:1')
    expect(() => unseal(sealed, 'moncash:2')).toThrow()
    const changed = Buffer.from(sealed)
    changed[changed.length - 1]! ^= 1
    expect(() => unseal(changed, 'moncash:1')).toThrow()
  })
})
