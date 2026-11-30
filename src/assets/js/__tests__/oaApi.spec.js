import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { http } from '../http.js'
import * as mock from '../mockDuty.js'

vi.mock('../http.js', () => ({ http: { post: vi.fn() } }))
vi.mock('../mockDuty.js', () => ({ getSemesterCatalog: vi.fn() }))

describe('OA API mock opt-in', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each([undefined, '', 'false', 'TRUE', '1'])('uses real APIs for %s', async (value) => {
    vi.stubEnv('VITE_USE_MOCK', value)
    const { getSemesterCatalog, useMock } = await import('../oaApi.js')
    const response = { data: { items: [] } }
    http.post.mockResolvedValue(response)

    expect(useMock).toBe(false)
    await expect(getSemesterCatalog()).resolves.toBe(response)
    expect(http.post).toHaveBeenCalledWith('/GetSemesterCatalog/', {})
    expect(mock.getSemesterCatalog).not.toHaveBeenCalled()
  })

  it('uses mock APIs only for explicit true', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'true')
    const { getSemesterCatalog, useMock } = await import('../oaApi.js')
    const response = { data: { items: [] } }
    mock.getSemesterCatalog.mockResolvedValue(response)

    expect(useMock).toBe(true)
    await expect(getSemesterCatalog()).resolves.toBe(response)
    expect(mock.getSemesterCatalog).toHaveBeenCalledOnce()
    expect(http.post).not.toHaveBeenCalled()
  })

  it('does not fall back to mock data after a real request fails', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'false')
    const { getSemesterCatalog } = await import('../oaApi.js')
    const error = new Error('test network failure')
    http.post.mockRejectedValue(error)

    await expect(getSemesterCatalog()).rejects.toBe(error)
    expect(mock.getSemesterCatalog).not.toHaveBeenCalled()
  })
})
