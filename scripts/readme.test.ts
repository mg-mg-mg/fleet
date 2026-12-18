import { expect, test } from 'bun:test'
import { updateReadme } from './readme'
import { verify } from './sync-web'
import { link } from './lib'

const start = '<!-- fleet:evidence:start -->'
const end = '<!-- fleet:evidence:end -->'

test('README regeneration preserves surrounding prose and lists every verified receipt once', () => {
  const text = updateReadme(['intro', start, 'stale', end, 'footer'].join('\n'))
  expect(text.startsWith('intro\n' + start)).toBe(true)
  expect(text.endsWith(end + '\nfooter')).toBe(true)
  expect(text).not.toContain('stale')
  expect(updateReadme(text)).toBe(text)
  expect(Array.from(text.match(/https:\/\/stellar\.expert\/explorer\/testnet\/tx\/[0-9a-f]{64}/g) ?? [])).toEqual(
    verify.txHashes.map(link),
  )
})

test('README regeneration rejects missing, duplicated and reversed markers', () => {
  for (const lines of [[], [start], [end], [start, start, end], [start, end, end], [end, start]]) {
    expect(() => updateReadme(lines.join('\n'))).toThrow()
  }
})
