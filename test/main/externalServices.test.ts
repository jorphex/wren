import store from '../../main/store'
import { cancelDisabledExternalRequests, externalFetch } from '../../main/externalServices'

jest.mock('../../main/store', () => jest.fn())

it('blocks both a disabled service and the master, aborts admitted calls, and restores choices', async () => {
  const read = jest.mocked(store)
  const selected = { enabled: true, choices: { earn: false } }
  read.mockReturnValue(selected)
  const transport = jest
    .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
    .mockResolvedValue(new Response())
  const prices = externalFetch('prices', transport)
  const earn = externalFetch('earn', transport)

  await expect(earn('https://example.test')).rejects.toHaveProperty('name', 'AbortError')
  await prices('https://example.test')
  const firstSignal = transport.mock.calls[0]?.[1]?.signal
  expect(firstSignal?.aborted).toBe(false)

  read.mockReturnValue({ ...selected, enabled: false })
  cancelDisabledExternalRequests()
  expect(firstSignal?.aborted).toBe(true)
  await expect(prices('https://example.test')).rejects.toHaveProperty('name', 'AbortError')
  expect(transport).toHaveBeenCalledTimes(1)

  read.mockReturnValue(selected)
  await prices('https://example.test')
  await expect(earn('https://example.test')).rejects.toHaveProperty('name', 'AbortError')
  expect(transport).toHaveBeenCalledTimes(2)
  expect(transport.mock.calls[1]?.[1]?.signal?.aborted).toBe(false)
})
