import firebaseConfig from '../../firebase-applet-config.json';
import type { WorkerEnv } from './types.ts';

export interface FirebaseAuthIdentity {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName?: string;
}

const DEFAULT_FIREBASE_API_KEY = String((firebaseConfig as { apiKey?: string }).apiKey || '').trim();

/**
 * Verifies a Firebase Auth ID token using Google Identity Toolkit over HTTPS `fetch()`.
 * Compatible with Cloudflare Workers V8 isolates with zero Node-only modules.
 */
export async function verifyFirebaseIdToken(
  idToken: string,
  env: WorkerEnv
): Promise<FirebaseAuthIdentity | null> {
  const apiKey = (env.FIREBASE_WEB_API_KEY || DEFAULT_FIREBASE_API_KEY).trim();
  if (!idToken || !apiKey) return null;

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
        displayName?: string;
      }>;
    };
    const u = data.users?.[0];
    if (!u?.localId) return null;
    return {
      uid: u.localId,
      email: (u.email || '').trim().toLowerCase(),
      emailVerified: Boolean(u.emailVerified),
      displayName: u.displayName,
    };
  } catch {
    return null;
  }
}
