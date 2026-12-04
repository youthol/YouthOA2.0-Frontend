<script setup>
import { ref, reactive, onMounted, onUnmounted } from 'vue'
import { errorAlert, successAlert, messageBox } from 'assets/js/message.js'
import { ElMessage } from 'element-plus'

import exhibitDutyInfo from '../components/exhibitDutyInfo.vue'
import applyDutyLeave from '../components/applyDutyLeave.vue'
import exhibitDutyCalendar from '../components/exhibitDutyCalendar.vue'

import { http } from 'assets/js/http'
import { useUserStore } from 'store/store'
import { getDutyPauseState, pausedFrom } from 'assets/js/oaApi.js'

let is_duty = ref(false)
let userStore = useUserStore()
let applyDutyDrawer = ref(false)
let exhibitDutyRecordDrawer = ref(false)
let waiting_duty = false
const currentRecordId = ref(null)
const photoFallback = ref(null)
const photoFile = ref(null)
const photoAttempt = ref(null)
const photoUploading = ref(false)

let nowDuty = reactive({
  start_time: '',
  duty_state: '不在值班时间内',
  pass_time: '00:00:00',
  timer: ''
})

function getLocation() {
  return new Promise((resolve, reject) => {
    if (!window.isSecureContext || !navigator.geolocation) {
      const error = new Error(
        !window.isSecureContext ? '请通过 HTTPS 安全连接获取位置' : '当前浏览器不支持定位'
      )
      error.isLocation = true
      reject(error)
      return
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const accuracy = pos.coords.accuracy
        if (!Number.isFinite(accuracy) || accuracy < 0) {
          const error = new Error('无法获取有效定位精度，请重试')
          error.isLocation = true
          reject(error)
          return
        }
        resolve({ lat: pos.coords.latitude, longt: pos.coords.longitude, accuracy })
      },
      (err) => {
        const error =
          err instanceof Error
            ? err
            : new Error(err?.message || '获取位置失败，请允许浏览器获取位置')
        error.isLocation = true
        if (err?.code === 2) error.photoReason = 'location_unavailable'
        if (err?.code === 3) error.photoReason = 'location_timeout'
        reject(error)
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    )
  })
}

function releaseWaiting() {
  waiting_duty = false
}

function offerPhotoFallback(error, action, location = null) {
  const reason =
    error?.photoReason ||
    (error?.response?.data?.error === 'LOCATION_INACCURATE' && location
      ? 'location_inaccurate'
      : null)
  if (!reason) return
  photoFallback.value = { action, reason, location }
  photoFile.value = null
  photoAttempt.value = null
}

function applyCheckIn(data) {
  clearInterval(nowDuty.timer)
  is_duty.value = true
  currentRecordId.value = data.record_id || null
  userStore.$patch({
    is_login: true,
    duty_start_time: data.start_time,
    duty_state: data.duty_state
  })
  nowDuty.start_time = data.start_time
  nowDuty.duty_state = data.duty_state
  nowDuty.timer = setInterval(() => {
    nowDuty.pass_time = getTime(nowDuty.start_time)
  }, 1000)
}

function applyCheckOut() {
  is_duty.value = false
  currentRecordId.value = null
  clearInterval(nowDuty.timer)
  userStore.$patch({ duty_start_time: '', duty_state: '' })
  nowDuty.start_time = ''
  nowDuty.duty_state = '已签退'
}

function selectPhoto(event) {
  if (photoUploading.value || photoAttempt.value) return
  const file = event.target.files?.[0]
  photoFile.value = null
  if (!file) return
  if (
    !/\.(jpe?g|png)$/i.test(file.name) ||
    (file.type && !['image/jpeg', 'image/png'].includes(file.type)) ||
    !file.size ||
    file.size > 10485760
  ) {
    event.target.value = ''
    errorAlert('请选择不超过 10 MiB 的 JPG 或 PNG 照片')
    return
  }
  photoFile.value = file
}

async function submitPhoto() {
  if (waiting_duty || photoUploading.value || !photoFallback.value || !photoFile.value) return
  photoUploading.value = true
  try {
    if (!photoAttempt.value) {
      const { action, reason, location } = photoFallback.value
      if (action === 'check_out' && !currentRecordId.value) {
        throw new Error('缺少当前值班记录编号，请取消并刷新状态后重试')
      }
      const payload = { action, reason }
      const memberId = userStore.sdut_id
      if (location)
        Object.assign(payload, {
          latitude: location.lat,
          longitude: location.longt,
          accuracy: location.accuracy
        })
      if (action === 'check_out') payload.record_id = currentRecordId.value
      const response = await http.post('/duty/photo-permit/', payload)
      if (
        response.data?.ok !== true ||
        typeof response.data.data?.permit !== 'string' ||
        response.data.data.action !== action
      ) {
        throw new Error('照片上传许可响应无效，请重试')
      }
      const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
        byte.toString(16).padStart(2, '0')
      ).join('')
      photoAttempt.value = {
        action,
        permit: response.data.data.permit,
        key,
        file: photoFile.value,
        memberId
      }
    }
    const attempt = photoAttempt.value
    if (attempt.memberId !== userStore.sdut_id) throw new Error('账号已变化，请取消并刷新状态')
    const form = new FormData()
    form.append('permit', attempt.permit)
    form.append('photo', attempt.file)
    const endpoint = attempt.action === 'check_in' ? 'check-in' : 'check-out'
    const response = await http.post(`/duty/${endpoint}/photo/`, form, {
      headers: { 'Idempotency-Key': attempt.key }
    })
    const data = response.data?.data
    if (
      response.data?.ok !== true ||
      data?.action !== attempt.action ||
      !data.record_id ||
      data.status !== (attempt.action === 'check_in' ? 'active' : 'finished') ||
      (attempt.action === 'check_in' && !data.start_time)
    ) {
      throw new Error('上传结果尚未确认，请重试本次上传或取消并刷新状态')
    }
    if (attempt.action === 'check_in') applyCheckIn(data)
    else applyCheckOut()
    successAlert(attempt.action === 'check_in' ? '照片签到成功' : '照片签退成功')
    photoFallback.value = null
    photoFile.value = null
    photoAttempt.value = null
  } catch (error) {
    const code = error?.response?.data?.error
    const messages = {
      INVALID_PHOTO_PERMIT: '上传许可已过期或无效，请再次点击上传申请新许可',
      IMAGE_TOO_LARGE: '照片超过 10 MiB 或 2400 万像素限制，请重新选择',
      INVALID_IMAGE: '照片无效：仅支持 JPG/PNG，最短边至少 320 像素',
      PHOTO_FALLBACK_NOT_ALLOWED: '当前原因不允许照片兜底，请重新定位',
      RECORD_MISMATCH: '值班记录已变化，请取消并刷新状态',
      ALREADY_ON_DUTY: '已经签到，请取消并刷新状态',
      NOT_ON_DUTY: '当前没有进行中的值班，请取消并刷新状态',
      DUTY_PAUSED: '当前处于暂停值班状态，无法签到'
    }
    if (
      error?.response?.status >= 400 &&
      error.response.status < 500 &&
      error.response.status !== 429
    ) {
      photoAttempt.value = null
    }
    errorAlert(
      messages[code] ||
        (photoAttempt.value && !error?.response
          ? '上传结果未确认，请重试本次上传或取消并刷新状态'
          : error?.response || !error?.message
            ? '上传失败，请稍后重试'
            : error.message)
    )
  } finally {
    photoUploading.value = false
  }
}

function cancelPhoto() {
  if (photoUploading.value) return
  waiting_duty = true
  photoFallback.value = null
  photoFile.value = null
  photoAttempt.value = null
  checkDuty().finally(releaseWaiting)
}

function startDuty() {
  if (userStore.duty_paused) {
    errorAlert('当前处于暂停值班状态，无法签到')
    return
  }
  if (waiting_duty || photoUploading.value) return
  if (photoAttempt.value) return errorAlert('请先重试照片上传或取消并刷新状态')
  photoFallback.value = null
  waiting_duty = true
  ElMessage('正在签到，请稍后')
  let attemptedLocation = null
  getLocation()
    .then((location) => {
      attemptedLocation = location
      return http.post('/StartDuty/', {
        sdut_id: userStore.sdut_id,
        latitude: location.lat,
        longitude: location.longt,
        accuracy: location.accuracy
      })
    })
    .then((res) => {
      if (res.data == '签到失败') {
        errorAlert('签到失败')
        return
      }

      if (res.data == '不在签到范围位置内') {
        errorAlert('不在签到范围位置内，无法签到')
        return
      }

      if (res.data == '暂停值班中') {
        errorAlert('当前处于暂停值班状态，无法签到')
        return
      }

      const data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data
      applyCheckIn(data)
      successAlert('签到成功')
    })
    .catch((error) => {
      offerPhotoFallback(error, 'check_in', attemptedLocation)
      errorAlert(error?.isLocation ? error.message : '签到失败')
    })
    .finally(releaseWaiting)
}

function toSecond(time) {
  let timeParts = time.split(':')

  if (timeParts.length === 3) {
    // 如果有时、分、秒三个部分
    let hours = parseInt(timeParts[0], 10)
    let minutes = parseInt(timeParts[1], 10)
    let seconds = parseInt(timeParts[2], 10)

    // 计算总秒数
    let totalSeconds = hours * 3600 + minutes * 60 + seconds

    return totalSeconds
  }
}

function toSignOutState(lat, longt, accuracy) {
  return http
    .post('/FinishDuty/', {
      sdut_id: userStore.sdut_id,
      latitude: lat,
      longitude: longt,
      accuracy
    })
    .then((res) => {
      let data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data
      if (data.message == '不在签退范围位置内') {
        errorAlert('不在签退范围位置内，无法签退')
        return
      }

      if (data.message == '签退成功') {
        applyCheckOut()
        successAlert('签退成功')
      } else {
        errorAlert(data.message)
      }
    })
    .catch(function (error) {
      offerPhotoFallback(error, 'check_out', { lat, longt, accuracy })
      errorAlert('签退失败')
    })
}

function finishDuty() {
  if (photoUploading.value) return
  if (photoAttempt.value) return errorAlert('请先重试照片上传或取消并刷新状态')
  if (waiting_duty) {
    ElMessage('正在签退，请稍后')
    // console.log('is true')
    return
  }

  const success = () => {
    ElMessage('正在签退，请稍后')
    if (waiting_duty) return
    photoFallback.value = null
    waiting_duty = true
    getLocation()
      .then((location) => toSignOutState(location.lat, location.longt, location.accuracy))
      .catch((error) => {
        offerPhotoFallback(error, 'check_out')
        errorAlert(error?.message || '获取位置失败，请允许浏览器获取位置')
      })
      .finally(releaseWaiting)
  }

  const error = (action) => {
    waiting_duty = false
    if (action === 'cancel') {
      errorAlert('取消签退')
    } else {
      errorAlert('取消签退')
    }
  }

  let text = "'值班不足30分钟，不会计入总时长，确定签退吗？'"
  let title = '签退'
  let confirmText = '确认签退'
  let cancelText = '取消'

  if (toSecond(nowDuty.pass_time) < 1800) {
    messageBox(text, title, confirmText, cancelText, success, error)
    waiting_duty = false
  } else {
    success()
  }
}

function getTime(start_time) {
  let now = new Date()
  // 获取目标时间，假设目标时间是今天的 %H:%M:%S
  let targetTime = new Date(start_time)
  // 计算时间差（单位：毫秒）
  let timeDiff = now.getTime() - targetTime.getTime()
  // 将毫秒转换为秒
  let seconds = Math.floor(timeDiff / 1000)
  // 计算时、分、秒
  let hours = Math.floor(seconds / 3600)
  let minutes = Math.floor((seconds % 3600) / 60)
  let remainingSeconds = seconds % 60

  // 格式化输出
  var formattedTime =
    hours.toString().padStart(2, '0') +
    ':' +
    minutes.toString().padStart(2, '0') +
    ':' +
    remainingSeconds.toString().padStart(2, '0')

  return formattedTime
}

function checkDuty() {
  return http
    .post('/CheckDuty/', {
      sdut_id: userStore.sdut_id
    })
    .then((res) => {
      // console.log(res.data)
      let data = res.data
      if (data.duty_state == '未值班') applyCheckOut()
      else applyCheckIn(data)
    })
    .catch(function () {
      // console.log(error)
      errorAlert('检查签到状态失败')
    })
}

function displayApplyDuty(res) {
  applyDutyDrawer.value = res
}

function displayRecord(res) {
  exhibitDutyRecordDrawer.value = res
}

function showMyRecord() {
  displayRecord(true)
}

onMounted(() => {
  getDutyPauseState()
    .then((res) => {
      userStore.$patch({ duty_paused: pausedFrom(res) })
    })
    .catch(() => {})
  checkDuty()
})

onUnmounted(() => {
  // 页面销毁前，清除定时器
  clearInterval(nowDuty.timer)
})
</script>
<template>
  <div class="main-layout">
    <div class="start-duty animate__animated animate__fadeInDown">
      <div class="sigb-btn-box">
        <div
          v-if="!is_duty"
          class="sign-btn"
          :class="{ disabled: userStore.duty_paused }"
          @click="startDuty"
        >
          {{ userStore.duty_paused ? '已暂停' : '签到' }}
        </div>
        <div v-else class="sign-btn" @click="finishDuty">签退</div>
      </div>
      <div class="now-duty">
        <div class="now-duty-time">{{ is_duty ? nowDuty.pass_time : '未值班' }}</div>
        <el-divider class="duty_divider" />
        <div class="now-duty-state">
          {{ userStore.duty_paused ? '暂停值班中' : is_duty ? '值班中' : '快来值班吧~~' }}
        </div>
      </div>
      <div class="my-duty">
        <div class="record-btn my-duty-btn" @click="showMyRecord">值班记录</div>
        <!-- <div class="leave-btn my-duty-btn" @click="applyLeave">值班请假</div> -->
      </div>
    </div>
    <section v-if="photoFallback" class="photo-fallback" aria-live="polite">
      <p>
        定位{{
          photoFallback.reason === 'location_inaccurate'
            ? '精度不足'
            : photoFallback.reason === 'location_timeout'
              ? '超时'
              : '不可用'
        }}，可选择照片{{ photoFallback.action === 'check_in' ? '签到' : '签退' }}，不会自动上传。
      </p>
      <p>
        JPG/PNG，最多 10 MiB、2400 万像素，最短边 320 像素；照片保留 30 天，上传许可有效 5 分钟。
      </p>
      <label>
        拍照或选择照片
        <input
          class="photo-input"
          type="file"
          accept="image/jpeg,image/png"
          capture="environment"
          :disabled="photoUploading || !!photoAttempt"
          @change="selectPhoto"
        />
      </label>
      <p v-if="photoFile">已选择：{{ photoFile.name }}</p>
      <p v-if="photoAttempt && !photoUploading">
        结果未确认：重试会使用相同照片和请求编号，不会重复记录。
      </p>
      <button
        class="photo-submit"
        type="button"
        :disabled="!photoFile || photoUploading"
        @click="submitPhoto"
      >
        {{
          photoUploading
            ? '上传中…'
            : photoAttempt
              ? '重试本次上传'
              : photoFallback.action === 'check_in'
                ? '上传照片签到'
                : '上传照片签退'
        }}
      </button>
      <button class="photo-cancel" type="button" :disabled="photoUploading" @click="cancelPhoto">
        取消并刷新状态
      </button>
    </section>
    <el-divider />
    <!-- <router-view name="Exhibition"></router-view> -->
    <exhibitDutyInfo> </exhibitDutyInfo>

    <exhibitDutyCalendar
      v-if="exhibitDutyRecordDrawer"
      :drawer="exhibitDutyRecordDrawer"
      @displayRecord="displayRecord"
    ></exhibitDutyCalendar>

    <applyDutyLeave
      v-if="applyDutyDrawer"
      :drawer="applyDutyDrawer"
      @displayApplyDuty="displayApplyDuty"
    ></applyDutyLeave>
  </div>
</template>

<style scoped>
.photo-fallback {
  margin: 16px;
  padding: 16px;
  border: 1px solid #dcdfe6;
  border-radius: 8px;
  overflow-wrap: anywhere;
}

.photo-fallback p {
  margin: 8px 0;
}

.photo-fallback button {
  margin: 8px 12px 0 0;
  padding: 8px 12px;
}

.start-duty {
  width: 100%;
  display: flex;
  justify-content: space-around;
  align-items: center;
}
.sigb-btn-box {
  width: 30%;
  /* width: 250px; */
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
}

.sign-btn.disabled {
  opacity: 0.55;
  cursor: not-allowed;
  color: #999;
  border-color: #999;
}
.sign-btn {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  color: #008aff;
  border-radius: 4000px;
  border: 3px solid #008aff;
  background-color: white;
  /* box-shadow: 0 0 10px 10px hsla(208, 80%, 61%, 0.498); */
  transition:
    box-shadow 0.25s,
    transform 0.5s;
}
.now-duty {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  font-size: 50px;
}

.record-btn {
  color: #008aff;
  background-color: white;
  border-radius: 30px;
  border: 3px solid #008aff;
}

.leave-btn {
  color: #008aff;
  background-color: white;
  border-radius: 30px;
  border: 3px solid #008aff;
}

.record-btn:hover {
  box-shadow: 0 0 10px 10px rgba(215, 215, 215, 0.694);
  transform: scale(1.05, 1.05);
}

.leave-btn:hover {
  box-shadow: 0 0 10px 10px rgba(215, 215, 215, 0.694);
  transform: scale(1.05, 1.05);
}

.main-layout {
  display: flex;
  flex-direction: column;
  justify-content: start;
  align-items: center;
}
.duty_divider {
  margin: 10px;
}
@media only screen and (min-width: 768px) {
  /* for dektop */
  .start-duty {
    height: 300px;
  }

  .sign-btn {
    width: 200px;
    height: 200px;
    font-size: 60px;
  }

  .sign-btn:hover {
    box-shadow: 0 0 10px 10px rgba(215, 215, 215, 0.694);
    transform: scale(1.05, 1.05);
  }

  .now-duty {
    width: 40%;
  }

  .now-duty-time {
    font-size: 30px;
  }
  .now-duty-state {
    border-radius: 25px;
    font-size: 50px;
    padding: 20px 20px;
    color: #008aff;
  }

  .my-duty {
    width: 30%;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
  }

  .my-duty-btn {
    font-size: 40px;
    padding: 20px;
    margin: 20px 0;
    transition:
      box-shadow 0.25s,
      transform 0.5s;
  }

  .record-btn {
    border-radius: 30px;
  }

  .leave-btn {
    border-radius: 30px;
  }
}
@media only screen and (max-width: 768px) {
  /* for phone */
  .start-duty {
    height: 320px;
    flex-direction: column;
  }

  .sign-btn {
    width: 120px;
    height: 120px;
    font-size: 35px;
  }

  .sign-btn:hover {
    box-shadow: 0 0 10px 10px rgba(215, 215, 215, 0.694);
    transform: scale(1.05, 1.05);
  }

  .now-duty {
    width: 100%;
  }

  .now-duty-time {
    font-size: 18px;
  }
  .now-duty-state {
    border-radius: 25px;
    font-size: 30px;
    color: #008aff;
  }

  .my-duty {
    width: 100%;
    display: flex;
    justify-content: center;
    align-items: center;
  }

  .my-duty-btn {
    font-size: 20px;
    padding: 15px;
    margin: 0 10px;
    transition:
      box-shadow 0.25s,
      transform 0.5s;
  }

  .record-btn {
    border-radius: 20px;
  }

  .leave-btn {
    border-radius: 20px;
  }
}
</style>
