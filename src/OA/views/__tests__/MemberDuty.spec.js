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
              : {
                  duty_state: '值班中',
                  start_time: '2026-11-06T08:00:00',
                  record_id: 'legacy:now:17'
                }
        })
      }
      if (path === '/duty/photo-permit/') {
        return Promise.resolve({
          data: {
            ok: true,
            data: {
              permit: 'test-photo-permit',
              expires_in: 300,
              action: action === 'check-in' ? 'check_in' : 'check_out'
            }
          }
        })
      }
      if (path === '/duty/check-in/photo/' || path === '/duty/check-out/photo/') {
        return Promise.resolve({
          data: {
            ok: true,
            data: {
              action: action === 'check-in' ? 'check_in' : 'check_out',
              status: action === 'check-in' ? 'active' : 'finished',
              record_id: 'photo-session-17',
              start_time: '2026-11-06T09:00:00',
              duty_state: '值班中'
            }
          }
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

  async function showPhotoFallback() {
    getCurrentPosition.mockImplementation((resolve, reject) =>
      reject({ code: 3, message: '定位超时' })
    )
    await renderDuty()
    await clickDuty()
    expect(wrapper.find('.photo-fallback').exists()).toBe(true)
    expect(http.post).not.toHaveBeenCalled()
  }

  async function choosePhoto(file = new File(['test-photo'], 'proof.jpg', { type: 'image/jpeg' })) {
    const input = wrapper.get('.photo-input')
    Object.defineProperty(input.element, 'files', { configurable: true, value: [file] })
    await input.trigger('change')
    return file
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
    expect(wrapper.find('.photo-fallback').exists()).toBe(
      ['timeout', 'unavailable'].includes(failure)
    )
    if (failure === 'insecure context' || failure === 'missing geolocation') {
      expect(getCurrentPosition).not.toHaveBeenCalled()
    }

    vi.stubGlobal('isSecureContext', true)
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition }, userAgent: 'vitest' })
    getCurrentPosition.mockImplementation((resolve) => {
      resolve({ coords: { latitude: 1.25, longitude: 2.5, accuracy: 20 } })
    })
    await clickDuty()

    expect(http.post).toHaveBeenCalledTimes(1)
    expect(http.post).toHaveBeenCalledWith(endpoint, {
      sdut_id: 'test-member',
      latitude: 1.25,
      longitude: 2.5,
      accuracy: 20
    })
    expect(successAlert).toHaveBeenCalledWith(action === 'check-in' ? '签到成功' : '签退成功')
  })

  it('preserves duty state and permits retry after a failed API request', async () => {
    getCurrentPosition.mockImplementation((resolve) => {
      resolve({ coords: { latitude: 1.25, longitude: 2.5, accuracy: 20 } })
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
    resolveLocation({ coords: { latitude: -12.5, longitude: 45.25, accuracy: 48.75 } })
    await flushPromises()

    expect(http.post).toHaveBeenCalledTimes(1)
    expect(http.post).toHaveBeenCalledWith(endpoint, {
      sdut_id: 'test-member',
      latitude: -12.5,
      longitude: 45.25,
      accuracy: 48.75
    })
    expect(getCurrentPosition).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      expect.objectContaining({ enableHighAccuracy: true })
    )
  })

  it.each([undefined, null, -1, NaN, Infinity])(
    'blocks requests with invalid accuracy %s',
    async (accuracy) => {
      getCurrentPosition.mockImplementation((resolve) => {
        resolve({ coords: { latitude: 1.25, longitude: 2.5, accuracy } })
      })
      await renderDuty()
      const previousState = store.duty_state

      await clickDuty()

      expect(errorAlert).toHaveBeenCalledWith('无法获取有效定位精度，请重试')
      expect(http.post).not.toHaveBeenCalled()
      expect(store.$patch).not.toHaveBeenCalled()
      expect(store.duty_state).toBe(previousState)
    }
  )

  it('requires explicit file selection and consent, then binds permit and multipart upload', async () => {
    await showPhotoFallback()
    expect(wrapper.get('.photo-submit').element.disabled).toBe(true)
    const file = await choosePhoto()
    expect(http.post).not.toHaveBeenCalled()
    await wrapper.get('.photo-submit').trigger('click')
    await flushPromises()

    const payload = {
      action: action === 'check-in' ? 'check_in' : 'check_out',
      reason: 'location_timeout'
    }
    if (action === 'check-out') payload.record_id = 'legacy:now:17'
    expect(http.post.mock.calls[0]).toEqual(['/duty/photo-permit/', payload])
    const [url, form, config] = http.post.mock.calls[1]
    expect(url).toBe(`/duty/${action}/photo/`)
    expect(form.get('permit')).toBe('test-photo-permit')
    expect(form.get('photo')).toBe(file)
    expect(config.headers['Idempotency-Key']).toMatch(/^[a-f0-9]{32}$/)
    expect(successAlert).toHaveBeenCalledWith(
      action === 'check-in' ? '照片签到成功' : '照片签退成功'
    )
    expect(wrapper.find('.photo-fallback').exists()).toBe(false)
    expect(wrapper.get('.sign-btn').text()).toBe(action === 'check-in' ? '签退' : '签到')
  })

  it('offers precision fallback only after matching backend rejection and forwards real location', async () => {
    getCurrentPosition.mockImplementation((resolve) =>
      resolve({ coords: { latitude: 1.25, longitude: 2.5, accuracy: 60 } })
    )
    await renderDuty()
    http.post.mockRejectedValueOnce({
      response: { status: 403, data: { error: 'LOCATION_INACCURATE' } }
    })
    await clickDuty()
    expect(wrapper.find('.photo-fallback').exists()).toBe(true)
    await choosePhoto()
    await wrapper.get('.photo-submit').trigger('click')
    await flushPromises()
    expect(http.post).toHaveBeenCalledWith(
      '/duty/photo-permit/',
      expect.objectContaining({
        reason: 'location_inaccurate',
        latitude: 1.25,
        longitude: 2.5,
        accuracy: 60
      })
    )
  })

  it.each(['OUT_OF_RANGE', 'INVALID_ACCURACY', 'GEOFENCE_NOT_CONFIGURED'])(
    'does not offer photo bypass for %s',
    async (code) => {
      getCurrentPosition.mockImplementation((resolve) =>
        resolve({ coords: { latitude: 1.25, longitude: 2.5, accuracy: 20 } })
      )
      await renderDuty()
      http.post.mockRejectedValueOnce({ response: { status: 403, data: { error: code } } })
      await clickDuty()
      expect(wrapper.find('.photo-fallback').exists()).toBe(false)
      expect(successAlert).not.toHaveBeenCalled()
    }
  )

  it.each([
    new File(['gif'], 'proof.gif', { type: 'image/gif' }),
    new File([], 'proof.jpg', { type: 'image/jpeg' }),
    new File([new Uint8Array(10485761)], 'proof.jpg', { type: 'image/jpeg' })
  ])('rejects invalid or oversized files before requesting a permit', async (file) => {
    await showPhotoFallback()
    await choosePhoto(file)
    expect(wrapper.get('.photo-submit').element.disabled).toBe(true)
    expect(errorAlert).toHaveBeenCalledWith('请选择不超过 10 MiB 的 JPG 或 PNG 照片')
    expect(http.post).not.toHaveBeenCalled()
  })

  it('retries an uncertain result with the same file, permit and idempotency key', async () => {
    await showPhotoFallback()
    const file = await choosePhoto()
    const handler = http.post.getMockImplementation()
    let uploads = 0
    http.post.mockImplementation((path, ...args) => {
      if (path.endsWith('/photo/') && ++uploads === 1)
        return Promise.reject(new Error('Network Error'))
      return handler(path, ...args)
    })
    const previousState = store.duty_state
    await wrapper.get('.photo-submit').trigger('click')
    await flushPromises()
    expect(store.duty_state).toBe(previousState)
    expect(successAlert).not.toHaveBeenCalled()
    expect(wrapper.get('.photo-input').element.disabled).toBe(true)
    await wrapper.get('.photo-submit').trigger('click')
    await flushPromises()
    const calls = http.post.mock.calls.filter(([path]) => path.endsWith('/photo/'))
    expect(calls).toHaveLength(2)
    expect(calls[0][2]).toEqual(calls[1][2])
    expect(calls[0][1].get('photo')).toBe(file)
    expect(calls[1][1].get('photo')).toBe(file)
    expect(calls[1][1].get('permit')).toBe(calls[0][1].get('permit'))
    expect(http.post.mock.calls.filter(([path]) => path === '/duty/photo-permit/')).toHaveLength(1)
  })

  it('prevents duplicate uploads and normal actions while a photo request is pending', async () => {
    await showPhotoFallback()
    await choosePhoto()
    const handler = http.post.getMockImplementation()
    let completeUpload
    http.post.mockImplementation((path, ...args) =>
      path.endsWith('/photo/')
        ? new Promise((resolve) => {
            completeUpload = () => handler(path, ...args).then(resolve)
          })
        : handler(path, ...args)
    )
    await wrapper.get('.photo-submit').trigger('click')
    await flushPromises()
    await wrapper.get('.photo-submit').trigger('click')
    await clickDuty()
    expect(http.post).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.photo-cancel').element.disabled).toBe(true)
    completeUpload()
    await flushPromises()
    expect(successAlert).toHaveBeenCalledTimes(1)
  })

  it('allows a fresh permit after expiry without changing duty state on rejection', async () => {
    await showPhotoFallback()
    await choosePhoto()
    const handler = http.post.getMockImplementation()
    let uploads = 0
    http.post.mockImplementation((path, ...args) => {
      if (path.endsWith('/photo/') && ++uploads === 1) {
        return Promise.reject({
          response: { status: 403, data: { error: 'INVALID_PHOTO_PERMIT' } }
        })
      }
      return handler(path, ...args)
    })
    const previousState = store.duty_state
    await wrapper.get('.photo-submit').trigger('click')
    await flushPromises()
    expect(store.duty_state).toBe(previousState)
    expect(wrapper.get('.photo-input').element.disabled).toBe(false)
    await wrapper.get('.photo-submit').trigger('click')
    await flushPromises()
    expect(http.post.mock.calls.filter(([path]) => path === '/duty/photo-permit/')).toHaveLength(2)
    const calls = http.post.mock.calls.filter(([path]) => path.endsWith('/photo/'))
    expect(calls[0][2].headers['Idempotency-Key']).not.toBe(calls[1][2].headers['Idempotency-Key'])
  })

  it('cancels without uploading and refreshes the actual duty state', async () => {
    await showPhotoFallback()
    await choosePhoto()
    await wrapper.get('.photo-cancel').trigger('click')
    await flushPromises()
    expect(http.post).toHaveBeenCalledTimes(1)
    expect(http.post).toHaveBeenCalledWith('/CheckDuty/', { sdut_id: 'test-member' })
    expect(wrapper.find('.photo-fallback').exists()).toBe(false)
    expect(successAlert).not.toHaveBeenCalled()
  })

  it('does not upload or change state when the backend denies a permit', async () => {
    await showPhotoFallback()
    await choosePhoto()
    const previousState = store.duty_state
    http.post.mockRejectedValueOnce({
      response: { status: 403, data: { error: 'PHOTO_FALLBACK_NOT_ALLOWED' } }
    })
    await wrapper.get('.photo-submit').trigger('click')
    await flushPromises()
    expect(http.post).toHaveBeenCalledTimes(1)
    expect(store.duty_state).toBe(previousState)
    expect(store.$patch).not.toHaveBeenCalled()
    expect(successAlert).not.toHaveBeenCalled()
    expect(wrapper.find('.photo-fallback').exists()).toBe(true)
  })

  it('does not treat a malformed upload response as success', async () => {
    await showPhotoFallback()
    await choosePhoto()
    const handler = http.post.getMockImplementation()
    http.post.mockImplementation((path, ...args) =>
      path.endsWith('/photo/')
        ? Promise.resolve({ data: { ok: true, data: {} } })
        : handler(path, ...args)
    )
    const previousState = store.duty_state
    await wrapper.get('.photo-submit').trigger('click')
    await flushPromises()
    expect(store.duty_state).toBe(previousState)
    expect(store.$patch).not.toHaveBeenCalled()
    expect(successAlert).not.toHaveBeenCalled()
    expect(wrapper.get('.photo-input').element.disabled).toBe(true)
    expect(wrapper.get('.photo-submit').text()).toBe('重试本次上传')
  })

  it('does not send a photo under a different account while permit creation is pending', async () => {
    await showPhotoFallback()
    await choosePhoto()
    const handler = http.post.getMockImplementation()
    let completePermit
    http.post.mockImplementation((path, ...args) =>
      path === '/duty/photo-permit/'
        ? new Promise((resolve) => {
            completePermit = () => handler(path, ...args).then(resolve)
          })
        : handler(path, ...args)
    )
    await wrapper.get('.photo-submit').trigger('click')
    await flushPromises()
    store.sdut_id = 'another-member'
    completePermit()
    await flushPromises()
    expect(http.post).toHaveBeenCalledTimes(1)
    expect(successAlert).not.toHaveBeenCalled()
  })
})
