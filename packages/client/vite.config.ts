import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    // 监听局域网地址，方便用手机访问同一个开发服务器做真机测试
    host: true,
    port: 5173,
  },
});
