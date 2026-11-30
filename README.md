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
非安全上下文、不支持定位、拒绝权限、超时或位置不可用时，显示错误并允许重试，
不发送签到或签退请求，不改变值班状态，也不再使用固定坐标兜底。
真实位置仍由后端校验；本次修改不自动转入拍照签到流程。
