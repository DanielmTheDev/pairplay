import { expect, test } from 'vitest'

import type { Conn } from '../../types'
import { connect, type Socket } from './ws'

class FakeSocket implements Socket {
  static all: FakeSocket[] = []
  sent: string[] = []
  closed = false
  onopen: (() => void) | null = null
  onmessage: ((e: { data: unknown }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  constructor(public url: string) {
    FakeSocket.all.push(this)
  }
  send(d: string) {
    this.sent.push(d)
  }
  close() {
    if (this.closed) return
    this.closed = true
    this.onclose?.()
  }
  /** The relay says something. */
  say(data: string) {
    this.onmessage?.({ data })
  }
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

test('lines reach the link (pongs do not); a drop resumes after the last id', async () => {
  FakeSocket.all = []
  const lines: string[] = []
  const conns: Conn[] = []
  let lastId: string | undefined
  const stop = connect({
    relay: 'https://r.example/',
    code: 'ABCD-EFGH',
    since: () => lastId,
    onLine: l => {
      lines.push(l)
      lastId = 'x9'
    },
    onConn: c => conns.push(c),
    makeSocket: url => new FakeSocket(url),
    backoffMs: 1,
    pingMs: 1000,
  })
  const first = FakeSocket.all[0]!
  first.onopen?.()
  first.say('{"event":"open"}')
  first.say('pong')
  first.say('{"event":"message"}')
  first.close()
  await wait(20)
  stop()
  expect(lines).toEqual(['{"event":"open"}', '{"event":"message"}'])
  expect(FakeSocket.all.map(s => s.url)).toEqual(['wss://r.example/wizard-duel-abcdefgh/ws', 'wss://r.example/wizard-duel-abcdefgh/ws?since=x9'])
  expect(conns).toEqual(['connecting', 'retrying', 'connecting'])
})

test('pings to stay alive; a silent link is closed and reopened', async () => {
  FakeSocket.all = []
  const stop = connect({
    relay: 'http://localhost:8787',
    code: 'ABCD-EFGH',
    since: () => undefined,
    onLine: () => {},
    onConn: () => {},
    makeSocket: url => new FakeSocket(url),
    backoffMs: 1,
    pingMs: 10,
  })
  const first = FakeSocket.all[0]!
  expect(first.url).toBe('ws://localhost:8787/wizard-duel-abcdefgh/ws')
  first.onopen?.()
  await wait(15)
  expect(first.sent).toContain('ping')
  // No pong ever comes back: dead.
  await wait(60)
  stop()
  expect(first.closed).toBe(true)
  expect(FakeSocket.all.length).toBeGreaterThan(1)
})

test('stop closes the socket and never reconnects', async () => {
  FakeSocket.all = []
  const stop = connect({
    relay: 'https://r.example',
    code: 'ABCD-EFGH',
    since: () => undefined,
    onLine: () => {},
    onConn: () => {},
    makeSocket: url => new FakeSocket(url),
    backoffMs: 1,
  })
  stop()
  await wait(20)
  expect(FakeSocket.all.length).toBe(1)
  expect(FakeSocket.all[0]!.closed).toBe(true)
})
