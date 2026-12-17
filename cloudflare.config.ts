import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'dhanlaxmi-kirana-store',
    entrypoint: './src/worker/index.ts',
    compatibilityDate: '2026-12-10',
    compatibilityFlags: ['nodejs_compat'],
    placement: {
      mode: 'targeted',
      region: 'aws:ap-south-1',
    },
    observability: {
      enabled: true,
      logs: {
        enabled: true,
        headSamplingRate: 1,
      },
      traces: {
        enabled: true,
        headSamplingRate: 0.05,
      },
    },
    assets: {
      notFoundHandling: 'single-page-application',
      runWorkerFirst: ['/api/*'],
    },
    env: {
      ASSETS: bindings.assets(),
      PRODUCT_IMAGES: bindings.r2({ name: 'dhanlaxmi-kirana-media' }),
      R2_PUBLIC_URL: bindings.text('https://pub-491c7e83978e48cb9f06943a2c163e57.r2.dev'),
      STORE_UPI_ID: bindings.text('9665335269@ybl'),
      STORE_UPI_NAME: bindings.text('KARANDE AVDHUT DHANAJI'),
      TURSO_DATABASE_URL: bindings.secret(),
      TURSO_AUTH_TOKEN: bindings.secret(),
      SESSION_SECRET: bindings.secret(),
      RAZORPAY_KEY_ID: bindings.secret(),
      RAZORPAY_KEY_SECRET: bindings.secret(),
      RAZORPAY_WEBHOOK_SECRET: bindings.secret(),
      SMS_API_KEY: bindings.secret(),
      FIREBASE_WEB_API_KEY: bindings.secret(),
    },
  },
});
