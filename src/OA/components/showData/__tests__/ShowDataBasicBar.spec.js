import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, shallowMount } from '@vue/test-utils'
import * as echarts from 'echarts'
import { http } from 'assets/js/http'
import { errorAlert } from 'assets/js/message.js'
import ShowDataBasicBar from '../ShowDataBasicBar.vue'

vi.mock('echarts', () => ({ init: vi.fn() }))
vi.mock('assets/js/http', () => ({ http: { post: vi.fn() } }))
vi.mock('assets/js/message.js', () => ({ errorAlert: vi.fn() }))

describe('ShowDataBasicBar member ranking', () => {
  let wrapper
  let setOption

  beforeEach(() => {
    vi.clearAllMocks()
    setOption = vi.fn()
    echarts.init.mockReturnValue({ setOption })
  })

  afterEach(() => {
    wrapper?.unmount()
  })

  async function renderRanking(records) {
    http.post.mockResolvedValue({ data: records })
    wrapper = shallowMount(ShowDataBasicBar)
    await flushPromises()
  }

  function expectRanking(labels, hours) {
    expect(http.post).toHaveBeenCalledWith('/GetTodayDuty/')
    expect(setOption).toHaveBeenCalledTimes(1)
    const option = setOption.mock.calls[0][0]
    expect(option.xAxis.data).toEqual(labels)
    expect(option.series[0].data).toEqual(hours)
    expect(errorAlert).not.toHaveBeenCalled()
  }

  it('NAME-01 aggregates multiple records for the same sdut_id', async () => {
    await renderRanking([
      { sdut_id: '001', name: '测试成员', department: '测试部门', total_time: 1800 },
      { sdut_id: '001', name: '测试成员', department: '测试部门', total_time: 3600 }
    ])

    expectRanking(['测试成员'], ['1.50'])
  })

  it('NAME-02 keeps different sdut_id values separate for identical names', async () => {
    await renderRanking([
      { sdut_id: '001', name: '同名成员', department: '测试部门', total_time: 1800 },
      { sdut_id: '002', name: '同名成员', department: '测试部门', total_time: 3600 }
    ])

    expectRanking(['同名成员（002）', '同名成员（001）'], ['1.00', '0.50'])
  })

  it.each(['部门甲', '部门乙'])(
    'NAME-03 separates same-name members within and across departments (%s)',
    async (department) => {
      await renderRanking([
        { sdut_id: '001', name: '同名成员', department: '部门甲', total_time: 3600 },
        { sdut_id: '002', name: '同名成员', department, total_time: 1800 }
      ])

      expectRanking(['同名成员（001）', '同名成员（002）'], ['1.00', '0.50'])
    }
  )

  it('NAME-04 aggregates by sdut_id even when record names differ', async () => {
    await renderRanking([
      { sdut_id: '001', name: '首次记录姓名', department: '部门甲', total_time: 1800 },
      { sdut_id: '001', name: '另一记录姓名', department: '部门甲', total_time: 3600 }
    ])

    expectRanking(['首次记录姓名'], ['1.50'])
  })

  it('normalizes string and numeric IDs without dropping leading zeroes', async () => {
    await renderRanking([
      { sdut_id: ' 123 ', name: '成员甲', total_time: '1800' },
      { sdut_id: 123, name: '成员甲', total_time: 1800 },
      { sdut_id: '00123', name: '成员乙', total_time: 1800 }
    ])

    expectRanking(['成员甲', '成员乙'], ['1.00', '0.50'])
  })

  it('sums seconds before rounding to hours', async () => {
    await renderRanking([
      { sdut_id: '001', name: '测试成员', total_time: 1810 },
      { sdut_id: '001', name: '测试成员', total_time: 1810 }
    ])

    expectRanking(['测试成员'], ['1.01'])
  })

  it('retains the top ten sorted by total seconds', async () => {
    await renderRanking(
      Array.from({ length: 11 }, (_, index) => ({
        sdut_id: String(index + 1),
        name: `成员${index + 1}`,
        total_time: (index + 1) * 3600
      }))
    )

    expectRanking(
      Array.from({ length: 10 }, (_, index) => `成员${11 - index}`),
      Array.from({ length: 10 }, (_, index) => (11 - index).toFixed(2))
    )
  })

  it('renders an empty ranking when there are no records', async () => {
    await renderRanking([])

    expectRanking([], [])
  })

  it.each([
    ['missing ID', { name: '测试成员', total_time: 1800 }],
    ['blank ID', { sdut_id: ' ', total_time: 1800 }],
    ['object ID', { sdut_id: {}, total_time: 1800 }],
    ['non-finite ID', { sdut_id: Infinity, total_time: 1800 }],
    ['missing duration', { sdut_id: '001' }],
    ['null duration', { sdut_id: '001', total_time: null }],
    ['blank duration', { sdut_id: '001', total_time: ' ' }],
    ['boolean duration', { sdut_id: '001', total_time: true }],
    ['invalid duration', { sdut_id: '001', total_time: 'invalid' }],
    ['negative duration', { sdut_id: '001', total_time: -1 }],
    ['non-finite duration', { sdut_id: '001', total_time: Infinity }],
    ['null record', null]
  ])('reports invalid data instead of rendering a partial ranking (%s)', async (_, record) => {
    await renderRanking([{ sdut_id: '002', name: '有效成员', total_time: 1800 }, record])

    expect(setOption).not.toHaveBeenCalled()
    expect(errorAlert).toHaveBeenCalledWith('获取值班排名失败，请稍后重试')
  })

  it('rejects a malformed response', async () => {
    await renderRanking({})

    expect(setOption).not.toHaveBeenCalled()
    expect(errorAlert).toHaveBeenCalledWith('获取值班排名失败，请稍后重试')
  })

  it('reports request failures', async () => {
    http.post.mockRejectedValue(new Error('Network error'))
    wrapper = shallowMount(ShowDataBasicBar)
    await flushPromises()

    expect(setOption).not.toHaveBeenCalled()
    expect(errorAlert).toHaveBeenCalledWith('获取值班排名失败，请稍后重试')
  })
})
