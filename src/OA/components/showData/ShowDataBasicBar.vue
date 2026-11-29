<script setup>
import { onMounted, ref } from 'vue'
import * as echarts from 'echarts'
import { http } from 'assets/js/http'
import { errorAlert } from 'assets/js/message.js'

let propData = defineProps({
  title: {
    default: ''
  },
  xData: {},
  seriesData: {}
})

let _width = ref('65%')
let _height = ref('620px')
let showData = ref()

function initChart(xData, seriesData) {
  // output each xData element
  // 基于准备好的dom，初始化echarts实例
  let myChart = echarts.init(showData.value)
  // 绘制图表
  myChart.setOption({
    title: {
      text: propData.title
    },
    tooltip: {},
    xAxis: {
      // 这里要放人名
      data: xData
    },
    yAxis: {},
    series: [
      {
        name: '值班时间',
        type: 'bar', //这个表示图表类型
        data: seriesData
      }
    ]
  })
}

function getTodatDuty() {
  http
    .post('/GetTodayDuty/')
    .then((res) => {
      const data = res.data
      if (!Array.isArray(data)) {
        throw new Error('值班排名数据无效')
      }
      const members = new Map()
      for (const record of data) {
        const sdutId = String(record?.sdut_id ?? '').trim()
        const totalTime = Number(record?.total_time)
        if (
          !['string', 'number'].includes(typeof record?.sdut_id) ||
          !sdutId ||
          (typeof record.sdut_id === 'number' && !Number.isFinite(record.sdut_id)) ||
          !['string', 'number'].includes(typeof record.total_time) ||
          String(record.total_time).trim() === '' ||
          !Number.isFinite(totalTime) ||
          totalTime < 0
        ) {
          throw new Error('值班排名数据无效')
        }
        if (!members.has(sdutId)) {
          members.set(sdutId, { sdut_id: sdutId, name: record.name, total_time: 0 })
        }
        const member = members.get(sdutId)
        member.total_time += totalTime
        if (!Number.isFinite(member.total_time)) {
          throw new Error('值班排名数据无效')
        }
      }

      const nameCounts = new Map()
      for (const member of members.values()) {
        nameCounts.set(member.name, (nameCounts.get(member.name) || 0) + 1)
      }
      const ranking = [...members.values()]
        .sort((first, second) => second.total_time - first.total_time)
        .slice(0, 10)
      const xData = ranking.map((member) =>
        nameCounts.get(member.name) > 1 ? `${member.name}（${member.sdut_id}）` : member.name
      )
      const seriesData = ranking.map((member) => (member.total_time / 3600).toFixed(2))

      initChart(xData, seriesData)
    })
    .catch(function () {
      errorAlert('获取值班排名失败，请稍后重试')
    })
}
onMounted(() => {
  let width = window.innerWidth
  // let height = window.innerHeight
  if (width < 768) {
    _height.value = '400px'
    _width.value = '90%'
  }
  getTodatDuty()
})
</script>

<template>
  <div ref="showData" class="chart" :style="{ '--width': _width, '--height': _height }"></div>
</template>

<style scoped>
.chart {
  width: var(--width);
  height: var(--height);
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
}
</style>
