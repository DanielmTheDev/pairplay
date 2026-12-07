import { expect, test } from 'vitest'

import type { Conn } from '../../types'
import { subscribe } from './stream'

function body(chunks: string[]) {
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (const s of chunks) c.enqueue(new TextEncoder().encode(s))
      c.close()
    },
  })
}

test('splits chunks into lines, resumes from the last id after a drop', async () => {
  const urls: string[] = []
  const lines: string[] = []
  const conns: Conn[] = []
  let lastId: string | undefined
  let calls = 0
  const stop = subscribe({
    relay: 'https://r.example/',
    code: 'ABCD-EFGH',
    since: () => lastId,
    onLine: l => {
      lines.push(l)
      lastId = 'x9'
    },
    onConn: c => conns.push(c),
    fetch: async url => {
      urls.push(String(url))
      if (++calls === 1) return new Response(body(['{"a":', '1}\n{"b":2}\n']))
      return new Promise<Response>(() => {})
    },
    backoffMs: 1,
  })
  await new Promise(r => setTimeout(r, 30))
  stop()
  expect(lines).toEqual(['{"a":1}', '{"b":2}'])
  expect(urls).toEqual(['https://r.example/pairplay-abcdefgh/json', 'https://r.example/pairplay-abcdefgh/json?since=x9'])
  expect(conns).toEqual(['connecting', 'retrying', 'connecting'])
})

test('a failing status counts as a drop', async () => {
  const conns: Conn[] = []
  let calls = 0
  const stop = subscribe({
    relay: 'https://r.example',
    code: 'ABCD-EFGH',
    since: () => undefined,
    onLine: () => {},
    onConn: c => conns.push(c),
    fetch: async () => (++calls === 1 ? new Response('no', { status: 500 }) : new Promise<Response>(() => {})),
    backoffMs: 1,
  })
  await new Promise(r => setTimeout(r, 30))
  stop()
  expect(conns).toEqual(['connecting', 'retrying', 'connecting'])
})
