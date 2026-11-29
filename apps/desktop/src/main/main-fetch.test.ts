import { describe, expect, it, vi } from 'vitest'

const electronMock = vi.hoisted(() => {
  const partitionFetch = vi.fn(async () => new Response('ok'))
  return {
    partitionFetch,
    fromPartition: vi.fn(() => ({ fetch: partitionFetch })),
    netFetch: vi.fn(),
  }
})

vi.mock('electron', () => ({
  session: { fromPartition: electronMock.fromPartition },
  net: { fetch: electronMock.netFetch },
}))

const { MAIN_FETCH_PARTITION, mainProcessFetch } = await import('./main-fetch.js')

describe('mainProcessFetch', () => {
  it('đi qua session riêng, không qua net.fetch của defaultSession', async () => {
    const init = { method: 'GET', redirect: 'manual' } as const
    const response = await mainProcessFetch('https://sdp.corp.local/api', init)

    expect(await response.text()).toBe('ok')
    expect(electronMock.fromPartition).toHaveBeenCalledWith(MAIN_FETCH_PARTITION)
    expect(electronMock.partitionFetch).toHaveBeenCalledWith('https://sdp.corp.local/api', init)
    expect(electronMock.netFetch).not.toHaveBeenCalled()
  })

  it('partition không lưu xuống đĩa', () => {
    expect(MAIN_FETCH_PARTITION.startsWith('persist:')).toBe(false)
  })
})
