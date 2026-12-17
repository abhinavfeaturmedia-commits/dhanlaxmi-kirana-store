import type { Client } from '@libsql/client/web';
import type { FirebaseAuthIdentity } from './firebaseAuth.ts';

export interface R2ObjectBodyLike {
  body: ReadableStream | Uint8Array | ArrayBuffer | string | null;
  httpMetadata?: { contentType?: string; cacheControl?: string };
  httpEtag?: string;
}

export interface R2BucketLike {
  put: (
    key: string,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob | null,
    options?: {
      httpMetadata?: { contentType?: string; cacheControl?: string };
    }
  ) => Promise<unknown>;
  get: (key: string) => Promise<R2ObjectBodyLike | null>;
}

export interface WorkerEnv {
  TURSO_DATABASE_URL?: string;
  TURSO_AUTH_TOKEN?: string;
  SESSION_SECRET?: string;
  RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  RAZORPAY_WEBHOOK_SECRET?: string;
  STORE_UPI_ID?: string;
  STORE_UPI_NAME?: string;
  SMS_API_KEY?: string;
  R2_PUBLIC_URL?: string;
  FIREBASE_WEB_API_KEY?: string;
  PRODUCT_IMAGES?: R2BucketLike;
  ASSETS?: { fetch: (req: Request) => Promise<Response> };
}

export type VerifyFirebaseTokenFn = (
  idToken: string,
  env: WorkerEnv
) => Promise<FirebaseAuthIdentity | null>;

export interface WorkerDeps {
  getDbClient?: (env: WorkerEnv) => Client;
  verifyFirebaseToken?: VerifyFirebaseTokenFn;
}
