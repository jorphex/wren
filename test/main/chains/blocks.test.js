import { EventEmitter } from 'events'
import BlockMonitor from '../../../main/chains/blocks'
import { flushPromises } from '../../util'

jest.mock('electron-log', () => ({
  verbose: jest.fn(),
  debug: jest.fn(),
  error: jest.fn()
}))

let monitor

const monitorConnection = (send) => {
  const connection = Object.assign(new EventEmitter(), { chainId: '0xa', send: jest.fn(send) })
  const data = jest.fn()
  const status = jest.fn()
  monitor = new BlockMonitor(connection)
  monitor.on('data', data)
  monitor.on('status', status)
  return { connection, data, status }
}

const pollingMonitor = () => {
  const polls = []
  const events = monitorConnection(({ method }) => {
    if (method === 'eth_subscribe') return Promise.reject(new Error('Subscriptions unavailable'))
    const poll = Promise.withResolvers()
    polls.push(poll)
    return poll.promise
  })
  return { ...events, polls }
}

beforeEach(() => jest.useFakeTimers())
afterEach(() => {
  monitor.stop()
  jest.useRealTimers()
})

it.each(['success', 'failure'])('ignores a late poll %s after a newer poll succeeds', async (outcome) => {
  const { polls, data, status } = pollingMonitor()
  monitor.start()
  await flushPromises()

  await jest.advanceTimersByTimeAsync(15_000)
  expect(polls).toHaveLength(2)
  const newer = { number: '0x2' }
  polls[1].resolve(newer)
  await flushPromises()

  if (outcome === 'success') polls[0].resolve({ number: '0x1' })
  else polls[0].reject(new Error('Request failed'))
  await flushPromises()
  expect(data.mock.calls).toEqual([[newer]])
  expect(status.mock.calls).toEqual([['connected']])

  // A lower head returned by a later request can represent a chain rewind.
  await jest.advanceTimersByTimeAsync(15_000)
  const rewind = { number: '0x1' }
  polls[2].resolve(rewind)
  await flushPromises()
  expect(data.mock.calls).toEqual([[newer], [rewind]])
})

it.each([
  ['an RPC error', (poll) => poll.reject(new Error('Request failed'))],
  ['a missing block', (poll) => poll.resolve(null)],
  ['a missing height', (poll) => poll.resolve({})]
])('publishes a usable head after a newer poll returns %s', async (_failure, failPoll) => {
  const { polls, data, status } = pollingMonitor()
  monitor.start()
  await flushPromises()
  await jest.advanceTimersByTimeAsync(15_000)
  failPoll(polls[1])
  await flushPromises()

  const head = { number: '0x1' }
  polls[0].resolve(head)
  await flushPromises()
  expect(data.mock.calls).toEqual([[head]])
  expect(status.mock.calls).toEqual([['degraded']])
})

it('keeps a subscription head when the initial block request returns late', async () => {
  const initial = Promise.withResolvers()
  const { connection, data } = monitorConnection(({ method }) =>
    method === 'eth_subscribe' ? Promise.resolve('head') : initial.promise
  )
  monitor.start()
  await flushPromises()

  const head = { number: '0x2' }
  connection.emit('message', { type: 'eth_subscription', data: { subscription: 'head', result: head } })
  initial.resolve({ number: '0x1' })
  await flushPromises()

  expect(data.mock.calls).toEqual([[head]])
})

it('ignores outstanding reads and subscription setup from a stopped run', async () => {
  const oldRead = Promise.withResolvers()
  const oldSubscription = Promise.withResolvers()
  const newRead = Promise.withResolvers()
  const reads = [oldRead.promise, newRead.promise]
  const subscriptions = [oldSubscription.promise, Promise.resolve('current')]
  const { connection, data } = monitorConnection(({ method }) =>
    method === 'eth_subscribe' ? subscriptions.shift() : (reads.shift() ?? Promise.resolve({ number: '0x3' }))
  )
  monitor.start()
  monitor.stop()
  monitor.start()
  await flushPromises()

  oldRead.resolve({ number: '0x1' })
  oldSubscription.reject(new Error('Retired subscription failed'))
  await flushPromises()
  expect(data).not.toHaveBeenCalled()
  expect(connection.listenerCount('message')).toBe(1)
  await jest.advanceTimersByTimeAsync(15_000)
  expect(connection.send).toHaveBeenCalledTimes(4)

  const head = { number: '0x2' }
  newRead.resolve(head)
  await flushPromises()
  expect(data.mock.calls).toEqual([[head]])
})
