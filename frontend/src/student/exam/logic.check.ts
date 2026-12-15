// @ts-nocheck  (node:assert is not in the app tsconfig types)
// Run: node --experimental-strip-types src/student/exam/logic.check.ts
import assert from 'node:assert/strict'
import {
  agedRemaining, countStatuses, formatClock, keyFromEvent, keypadApply, lockRuleText, nextBatch, nextDelayMs,
  remainingNow, shouldFlushNow, statusOf, stepIndex,
} from './logic.ts'

// status derivation
assert.equal(statusOf(undefined), 'not_visited')
assert.equal(statusOf({ value: null, marked: false, visited: false }), 'not_visited')
assert.equal(statusOf({ value: null, marked: false, visited: true }), 'not_answered')
assert.equal(statusOf({ value: 2, marked: false, visited: true }), 'answered')
assert.equal(statusOf({ value: 0, marked: false, visited: true }), 'answered')
assert.equal(statusOf({ value: '-', marked: false, visited: true }), 'not_answered')
assert.equal(statusOf({ value: '12', marked: false, visited: true }), 'answered')
assert.equal(statusOf({ value: null, marked: true, visited: true }), 'marked')
assert.equal(statusOf({ value: 1, marked: true, visited: true }), 'answered_marked')
assert.deepEqual(countStatuses(['answered', 'answered', 'marked']), { not_visited: 0, not_answered: 0, answered: 2, marked: 1, answered_marked: 0 })

// clock math: counts down from the last server value, floors at zero
const base = { remaining: 100, at: 5000 }
assert.equal(remainingNow(base, 5000), 100)
assert.equal(remainingNow(base, 35000), 70)
assert.equal(remainingNow(base, 999999), 0)
assert.equal(remainingNow(null, 1), 0)
assert.equal(agedRemaining({ remaining: 60, savedAt: 1000 }, 21000), 40)
assert.equal(agedRemaining({ remaining: 60, savedAt: 1000 }, 500), 60) // clock moved backwards: no extra time
assert.equal(formatClock(5400), '01:30:00')
assert.equal(formatClock(59.2), '00:01:00')
assert.equal(formatClock(-3), '00:00:00')

// outbox batching
const ev = (i, inst) => ({ id: i, clientInstanceId: inst })
const q = [ev(1, 'a'), ev(2, 'a'), ev(3, 'b'), ev(4, 'a')]
assert.deepEqual(nextBatch(q).map((e) => e.id), [1, 2])
assert.deepEqual(nextBatch(q.slice(2)).map((e) => e.id), [3])
assert.equal(nextBatch([]).length, 0)
const big = Array.from({ length: 450 }, (_, i) => ev(i, 'a'))
assert.equal(nextBatch(big).length, 200)
assert.equal(nextBatch(big, 5).length, 5)
assert.equal(shouldFlushNow(25), false)
assert.equal(shouldFlushNow(26), true)

// backoff
assert.equal(nextDelayMs(0, 0.5), 5000)
assert.equal(nextDelayMs(1, 0.5), 2000)
assert.equal(nextDelayMs(2, 0.5), 4000)
assert.equal(nextDelayMs(10, 0.5), 30000)
assert.ok(nextDelayMs(10, 0.99) <= 30000)
assert.ok(nextDelayMs(1, 0) >= 1500 && nextDelayMs(1, 0.999) <= 2500)

// keypad rules
const type = (...keys) => keys.reduce(keypadApply, '')
assert.equal(type('1', '2'), '12')
assert.equal(type('0', '0', '5'), '5')
assert.equal(type('-', '0', '7'), '-7')
assert.equal(type('.'), '0.')
assert.equal(type('1', '.', '5', '.'), '1.5')
assert.equal(type('-', '.'), '-0.')
assert.equal(type('4', '-'), '-4')
assert.equal(type('-', '4', '-'), '4')
assert.equal(type('1', '2', 'back'), '1')
assert.equal(type('1', '2', 'clear'), '')
assert.equal(type('back'), '')
assert.equal(keypadApply('1'.repeat(12), '3'), '1'.repeat(12))
assert.equal(keyFromEvent('7'), '7')
assert.equal(keyFromEvent('Backspace'), 'back')
assert.equal(keyFromEvent('a'), null)

// copy and navigation
assert.equal(lockRuleText({ ordinal: 1, lock_on_exit: true }, true), 'Part 1 locks when you move to Part 2')
assert.equal(lockRuleText({ ordinal: 1, lock_on_exit: true }, false), 'Submitting ends the test')
assert.equal(stepIndex(0, 5, -1), 0)
assert.equal(stepIndex(4, 5, 1), 4)
assert.equal(stepIndex(2, 5, 1), 3)

console.log('logic.check: all assertions passed')
