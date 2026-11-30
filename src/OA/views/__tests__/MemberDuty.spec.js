import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, shallowMount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { http } from 'assets/js/http'
import { errorAlert, successAlert } from 'assets/js/message.js'
import { getDutyPauseState } from 'assets/js/oaApi.js'
import { useUserStore } from 'store/store'
import MemberDuty from '../MemberDuty.vue'

vi.mock('assets/js/http', () => ({ http: { post: vi.fn() } }))
vi.mock('assets/js/message.js', () => ({
  errorAlert: vi.fn(),
  successAlert: vi.fn(),
  messageBox: vi.fn((text, title, confirmText, cancelText, success) =>
    Promise.resolve().then(success)
  )
}))
vi.mock('element-plus', () => ({ ElMessage: vi.fn() }))
vi.mock('assets/js/oaApi.js', () => ({
  getDutyPauseState: vi.fn(),
  pausedFrom: () => false
}))
vi.mock('../../components/exhibitDutyInfo.vue', () => ({ default: { template: '<div />' } }))
vi.mock('../../components/applyDutyLeave.vue', () => ({ default: { template: '<div />' } }))
vi.mock('../../components/exhibitDutyCalendar.vue', () => ({ default: { template: '<div />' } }))

describe.each(['check-in', 'check-out'])('MemberDuty %s location', (action) => {
  let wrapper
  let store
  let getCurrentPosition
  const endpoint = action === 'check-in' ? '/StartDuty/' : '/FinishDuty/'

  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    setActivePinia(createPinia())
    store = useUserStore()
    store.$patch({ sdut_id: 'test-member', duty_state: 'initial' })
    getDutyPauseState.mockResolvedValue({ data: { paused: false } })
    getCurrentPosition = vi.fn()
    vi.stubGlobal('isSecureContext', true)
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition }, userAgent: 'vitest' })
    http.post.mockImplementation((path) => {
      if (path === '/CheckDuty/') {
        return Promise.resolve({
          data:
            action === 'check-in'
              ? { duty_state: '未值班' }
              : { duty_state: '值班中', start_time: '2026-11-06T08:00:00' }
        })
      }
      return Promise.resolve({
        data: {
          start_time: '2026-11-06T09:00:00',
          duty_state: '值班中',
          message: '签退成功'
        }
      })
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  async function renderDuty() {
    wrapper = shallowMount(MemberDuty, { global: { stubs: { 'el-divider': true } } })
    await flushPromises()
    http.post.mockClear()
    store.$patch = vi.fn(store.$patch)
  }

  async function clickDuty() {
    await wrapper.get('.sign-btn').trigger('click')
    await flushPromises()
  }

  it.each([
    ['insecure context', '请通过 HTTPS 安全连接获取位置'],
    ['missing geolocation', '当前浏览器不支持定位'],
    ['permission denied', '定位权限被拒绝'],
    ['timeout', '定位超时'],
    ['unavailable', '位置不可用']
  ])('blocks requests and permits retry after %s', async (failure, message) => {
    if (failure === 'insecure context') vi.stubGlobal('isSecureContext', false)
    else if (failure === 'missing geolocation') vi.stubGlobal('navigator', { userAgent: 'vitest' })
    else {
      const codes = { 'permission denied': 1, unavailable: 2, timeout: 3 }
      getCurrentPosition.mockImplementation((success, reject) => {
        reject({ code: codes[failure], message })
      })
    }
    await renderDuty()
    const previousState = store.duty_state
    const previousLabel = wrapper.get('.sign-btn').text()

    await clickDuty()

    expect(errorAlert).toHaveBeenCalledWith(message)
    expect(http.post).not.toHaveBeenCalled()
    expect(successAlert).not.toHaveBeenCalled()
    expect(store.$patch).not.toHaveBeenCalled()
    expect(store.duty_state).toBe(previousState)
    expect(wrapper.get('.sign-btn').text()).toBe(previousLabel)
    if (failure === 'insecure context' || failure === 'missing geolocation') {
      expect(getCurrentPosition).not.toHaveBeenCalled()
    }

    vi.stubGlobal('isSecureContext', true)
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition }, userAgent: 'vitest' })
    getCurrentPosition.mockImplementation((resolve) => {
      resolve({ coords: { latitude: 1.25, longitude: 2.5 } })
    })
    await clickDuty()

    expect(http.post).toHaveBeenCalledTimes(1)
    expect(http.post).toHaveBeenCalledWith(endpoint, {
      sdut_id: 'test-member',
      latitude: 1.25,
      longitude: 2.5
    })
    expect(successAlert).toHaveBeenCalledWith(action === 'check-in' ? '签到成功' : '签退成功')
  })

  it('preserves duty state and permits retry after a failed API request', async () => {
    getCurrentPosition.mockImplementation((resolve) => {
      resolve({ coords: { latitude: 1.25, longitude: 2.5 } })
    })
    await renderDuty()
    const previousState = store.duty_state
    const previousLabel = wrapper.get('.sign-btn').text()
    http.post.mockRejectedValueOnce({ response: { status: 503 } })

    await clickDuty()

    expect(errorAlert).toHaveBeenCalledWith(action === 'check-in' ? '签到失败' : '签退失败')
    expect(successAlert).not.toHaveBeenCalled()
    expect(store.$patch).not.toHaveBeenCalled()
    expect(store.duty_state).toBe(previousState)
    expect(wrapper.get('.sign-btn').text()).toBe(previousLabel)

    await clickDuty()

    expect(http.post).toHaveBeenCalledTimes(2)
    expect(successAlert).toHaveBeenCalledWith(action === 'check-in' ? '签到成功' : '签退成功')
  })

  it('sends only browser coordinates and prevents duplicate pending requests', async () => {
    let resolveLocation
    getCurrentPosition.mockImplementation((resolve) => {
      resolveLocation = resolve
    })
    await renderDuty()

    await clickDuty()
    await clickDuty()

    expect(http.post).not.toHaveBeenCalled()
    expect(getCurrentPosition).toHaveBeenCalledOnce()
    resolveLocation({ coords: { latitude: -12.5, longitude: 45.25 } })
    await flushPromises()

    expect(http.post).toHaveBeenCalledTimes(1)
    expect(http.post).toHaveBeenCalledWith(endpoint, {
      sdut_id: 'test-member',
      latitude: -12.5,
      longitude: 45.25
    })
  })
})
