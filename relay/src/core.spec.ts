import assert from 'node:assert/strict'
import { test } from 'node:test'

import { IDLE_MS, MAX_BODY, MAX_KEPT, Log, isActivity, isIdle, isTopic, line, type Kept } from './core.ts'

test('topics: ntfy-style names only', () => {
  assert.equal(isTopic('wizard-duel-abcd2345'), true)
  assert.equal(isTopic(''), false)
  assert.equal(isTopic('a/b'), false)
  assert.equal(isTopic('x'.repeat(65)), false)
})

test('log: messages get ids and ntfy fields, oldest first', () => {
  const log = new Log()
  const a = log.add('t', 'one', 1000).msg
  const b = log.add('t', 'two', 2000).msg
  assert.deepEqual(a, { id: a.id, time: 1, event: 'message', topic: 't', message: 'one' })
  assert.notEqual(a.id, b.id)
  assert.deepEqual(log.since(undefined, 2000).map(m => m.message), [])
  assert.deepEqual(log.since('all', 2000).map(m => m.message), ['one', 'two'])
})

test('log: since an id gives what came after it; an unknown id gives everything kept', () => {
  const log = new Log()
  const a = log.add('t', 'one', 0).msg
  log.add('t', 'two', 0)
  log.add('t', 'three', 0)
  assert.deepEqual(log.since(a.id, 0).map(m => m.message), ['two', 'three'])
  assert.deepEqual(log.since('nope', 0).map(m => m.message), ['one', 'two', 'three'])
})

test('log: keeps the newest MAX_KEPT, drops what is older than 12h', () => {
  const log = new Log()
  for (let i = 0; i < MAX_KEPT + 5; i++) log.add('t', String(i), 0)
  const all = log.since('all', 0)
  assert.equal(all.length, MAX_KEPT)
  assert.equal(all[0]!.message, '5')
  assert.equal(log.since('all', 13 * 3600_000).length, 0)
})

test('lines: one JSON object per line, open and keepalive events', () => {
  assert.equal(line({ event: 'open', topic: 't' }, 5000), '{"id":"open","time":5,"event":"open","topic":"t"}\n')
  assert.equal(JSON.parse(line({ event: 'keepalive', topic: 't' }, 0)).event, 'keepalive')
  assert.ok(MAX_BODY >= 4096)
})

test('activity: pings and here-replies keep nothing awake, anything else does', () => {
  const env = (type: string) => JSON.stringify({ v: 1, from: 'a', name: 'a', type })
  assert.equal(isActivity(env('ping')), false)
  assert.equal(isActivity(env('here')), false)
  for (const t of ['hello', 'say', 'intent', 'state', 'sync', 'bye']) assert.equal(isActivity(env(t)), true)
  assert.equal(isActivity('plain text'), true)
})

test('idle: a room nobody acted in for IDLE_MS', () => {
  assert.equal(isIdle(0, IDLE_MS), false)
  assert.equal(isIdle(0, IDLE_MS + 1), true)
  assert.equal(JSON.parse(line({ event: 'idle', topic: 't' }, 0)).event, 'idle')
})

/** A real clock: ids are fixed-width from 1973 on. */
const T0 = 1_800_000_000_000

test('log: survives a restart through what it hands to storage', () => {
  const log = new Log()
  const kept: Record<string, Kept> = {}
  for (let i = 0; i < MAX_KEPT + 3; i++) {
    const { msg, stored, dropped } = log.add('t', String(i), T0 + i)
    assert.equal(msg.message, String(i))
    kept[stored.id] = stored
    for (const id of dropped) delete kept[id]
  }
  assert.equal(Object.keys(kept).length, MAX_KEPT)
  const again = new Log()
  again.restore(Object.values(kept))
  assert.deepEqual(again.since('all', T0).map(m => m.message), log.since('all', T0).map(m => m.message))
  // New ids still sort after the restored ones.
  assert.ok(again.add('t', 'next', T0 + MAX_KEPT + 3).msg.id > log.since('all', T0).at(-1)!.id)
})
