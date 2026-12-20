import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  setPersistence,
} from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
// Explicitly persist auth sessions in local storage so mobile Chrome reloads stay signed in.
void setPersistence(auth, browserLocalPersistence).catch(() => {
  // Ignore when browser strictly restricts storage (e.g. certain private webviews).
});

export const googleProvider = new GoogleAuthProvider();
// Always show the Google account picker so staff can switch accounts without signing out first
// (avoids async awaits before signInWithPopup that trigger mobile popup blockers).
googleProvider.setCustomParameters({ prompt: 'select_account' });
