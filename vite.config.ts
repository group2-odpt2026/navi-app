import { defineConfig, loadEnv } from 'vite';

// 開発中は、ブラウザ → Vite（localhost:5173）→ OTP（localhost:8080）と中継する。
// 同じ住所から呼ぶ形になるので、ブラウザのCORS制限を気にしなくてよい。
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    server: {
      proxy: {
        '/otp': { target: env.OTP_ORIGIN || 'http://localhost:8080', changeOrigin: true },
      },
    },
  };
});
