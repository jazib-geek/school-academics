import test from 'node:test'
import assert from 'node:assert/strict'
import { createFeeReceiveDateSession, validateFeeReceiveDate } from '../src/utils/feeReceiveDate.js'

const context = (today = '2026-12-16', canReceivePreviousDate = false, millisecondsUntilMidnight = 40_000) =>
  ({ today, canReceivePreviousDate, millisecondsUntilMidnight })
function fixture(initial = context()) {
  let response = initial
  let failure = false
  let state
  let timer
  let calls = 0
  const session = createFeeReceiveDateSession({
    loadContext: async () => { calls++; if (failure) throw new Error('Offline'); return response },
    onChange: (next) => { state = next },
    schedule: (fn, delay) => { timer = { fn, delay }; return timer }, cancel: () => {},
  })
  return { session, get state() { return state }, get timer() { return timer }, get calls() { return calls },
    reply: (value) => { response = value; failure = false }, fail: () => { failure = true } }
}

test('cashier date comes from server despite wrong browser clock; disabled date cannot be changed', async () => {
  const originalNow = Date.now
  Date.now = () => new Date('2040-01-01T00:00:00Z').getTime()
  try {
    const f = fixture()
    await f.session.refresh()
    assert.equal(f.state.date, '2026-12-16')
    assert.equal(f.state.canBackdate, false)
    f.session.select('2026-12-15')
    assert.equal(f.state.date, '2026-12-16')
    assert.equal(validateFeeReceiveDate(f.state), '')
    f.session.dispose()
  } finally { Date.now = originalNow }
})

test('untouched default rolls over for both cashier and authorized backdater', async () => {
  for (const canBackdate of [false, true]) {
    const f = fixture(context('2026-12-16', canBackdate, 1000))
    await f.session.refresh()
    assert.equal(f.timer.delay, 1050)
    const previouslyConfirmedDate = f.state.date
    f.reply(context('2026-12-17', canBackdate))
    await f.session.refresh()
    assert.equal(f.state.date, '2026-12-17')
    assert.notEqual(f.state.date, previouslyConfirmedDate, 'old confirmation cannot be submitted')
    f.session.dispose()
  }
})

test('only deliberately chosen backdate survives midnight and focus refresh', async () => {
  const f = fixture(context('2026-12-16', true))
  await f.session.refresh()
  f.session.select('2026-12-15')
  f.reply(context('2026-12-17', true))
  await f.session.refresh()
  assert.equal(f.state.date, '2026-12-15')
  assert.equal(validateFeeReceiveDate(f.state), '')
  f.session.select('2026-12-17')
  f.reply(context('2026-12-18', true))
  await f.session.refresh()
  assert.equal(f.state.date, '2026-12-18', 'choosing today restores automatic default')
  f.session.dispose()
})

test('fresh server permission overrides a cached backdating grant', async () => {
  const f = fixture(context('2026-12-16', true))
  await f.session.refresh()
  f.session.select('2026-12-15')
  f.reply(context('2026-12-16', false))
  await f.session.refresh()
  assert.equal(f.state.canBackdate, false)
  assert.equal(f.state.date, '2026-12-16')
  assert.equal(f.state.explicit, false)
  f.session.dispose()
})

test('offline or malformed context blocks payment instead of falling back to computer date', async () => {
  const f = fixture()
  f.fail()
  await f.session.refresh()
  assert.equal(f.state.ready, false)
  assert.equal(f.state.date, '')
  assert.ok(validateFeeReceiveDate(f.state))
  f.reply(context())
  await f.session.refresh()
  f.fail()
  await f.session.refresh()
  assert.equal(f.state.date, '2026-12-16')
  assert.equal(f.state.ready, false, 'previously valid context is invalidated on failed refresh')
  for (const broken of [null, context('2026-02-30'), { ...context(), canReceivePreviousDate: 'false' }, context('2026-12-16', false, -1)]) {
    f.reply(broken)
    await f.session.refresh()
    assert.equal(f.state.ready, false)
  }
  f.session.dispose()
})

test('date validation rejects missing, impossible and future dates, including authorized users', () => {
  const valid = { ready: true, date: '2026-12-16', today: '2026-12-16', canBackdate: false }
  for (const date of ['', '2026-02-30', '2026-12-16T00:00:00Z', '2026-12-17', '2026-12-15'])
    assert.ok(validateFeeReceiveDate({ ...valid, date }))
  assert.equal(validateFeeReceiveDate({ ...valid, canBackdate: true, date: '2026-12-15' }), '')
  assert.ok(validateFeeReceiveDate({ ...valid, canBackdate: true, date: '2026-12-17' }))
})

test('overlapping refreshes share a request and a closed modal ignores late responses', async () => {
  let resolve
  let updates = 0
  let calls = 0
  let schedules = 0
  const session = createFeeReceiveDateSession({
    loadContext: () => { calls++; return new Promise((done) => { resolve = done }) },
    onChange: () => { updates++ }, schedule: () => { schedules++ }, cancel: () => {},
  })
  const first = session.refresh()
  assert.equal(session.refresh(), first)
  assert.equal(calls, 1)
  session.dispose()
  const beforeResolve = updates
  resolve(context())
  assert.equal(await first, null)
  assert.equal(updates, beforeResolve)
  assert.equal(schedules, 0)
})
