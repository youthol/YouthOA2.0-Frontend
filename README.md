# SDUT Database Systems Project Front End

axios 的配置信息位于 `src/assets/js/http.js`。默认使用同源的 `/youthol` 后端路径；需要接入其他后端时，设置构建环境变量 `VITE_API_BASE_URL`。
```js
import axios from 'axios'

export const http = axios // 导出 http， 这样在组件中就可以直接使用 http 了
http.defaults.withCredentials = true // 让 axios 携带 cookie
http.defaults.baseURL = 'api.example' //初始化基础地址


// 后端使用 token 鉴权，因此需要设置请求头，在这里进行判断
let accessToken = localStorage.getItem('YourToken')
// 判断是否为空
if (accessToken === null || accessToken === undefined || accessToken === '') {
  // YourToken 为空的情况
  console.log('暂未登录')
} else {
  // YourToken 不为空的情况
  http.defaults.headers.common['Authorization'] =
    'Bearer ' + localStorage.getItem('YourToken')
}

```

## 测试部署与定位

业务接口默认连接真实后端。只有显式设置 `VITE_USE_MOCK=true` 才启用模拟接口，
仅用于隔离的本地开发；请求失败不会自动回退模拟数据。部署构建时显式设置
`VITE_USE_MOCK=false`，避免继承旧的构建配置。

将下面的 `<task-id>` 替换为已确认的部署标识（仅允许 `[A-Za-z0-9_-]+`）：

```bash
npm ci
npm run test:unit -- --run
VITE_USE_MOCK=false VITE_APP_BASE=/<task-id>/ VITE_API_BASE_URL=/<task-id>/api/ npm run build
```

前端和 API 必须使用同源任务子路径，不能直连后端端口。定位签到、签退需要
浏览器安全上下文及定位权限；手机验收使用受信任的 HTTPS 入口。
定位失败时不自动发送签到或签退请求，不改变值班状态，也不使用固定坐标兜底。
非安全上下文、不支持定位、拒绝权限和范围外拒绝不能转为照片签到；
定位超时、定位不可用或后端返回 `LOCATION_INACCURATE` 时显示照片入口。
用户明确选图并点击上传后才申请 300 秒许可，再发送照片；精度不足时携带原始坐标和精度，
由后端验证原因。签到、签退采用相同策略，照片签退绑定当前记录编号。

`/youthol-oa/` 测试站采用西区 100 米、东区 200 米围栏，定位精度上限 50 米。
签到与签退均启用高精度定位，并原样传递浏览器的 `accuracy`（米），不伪造默认精度；
精度缺失、非有限数或负数时不发起请求，超过上限由后端拒绝。
照片入口只接受 JPG/PNG、最多 10 MiB；后端继续验证真实格式、2400 万像素和最短边 320。
提示照片滚动保留 30 天，使用原生文件选择器并建议后置相机；`capture` 仅是浏览器提示，
不保证所有手机强制打开相机，也不证明照片为即时拍摄。
网络中断或服务器错误后保留相同文件、许可和 `Idempotency-Key` 以安全重试，
不把未确认结果当作成功，不在浏览器持久化照片或许可；取消时重新查询值班状态。
首次许可过期后用户可重新申请；失败不改变值班状态，最终以服务器结果为准。
照片流程仍须使用受信任 HTTPS 和真实账号在 Android/iOS 真机验收；桌面模拟不能代替真机。
