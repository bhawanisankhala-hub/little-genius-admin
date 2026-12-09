
/**
 * LITTLE GENIUS ADMIN PANEL
 * Firebase Configuration
 */

export const firebaseConfig = {
  apiKey: "AIzaSyDlxNzk6zoBJSeCThMArWejzUnQ-KTOpXU",
  authDomain: "little-genius-aa589.firebaseapp.com",
  projectId: "little-genius-aa589",
  messagingSenderId: "987157514807",
  appId: "1:987157514807:web:8e41ecc5a1ed204e7d0db2"
};


export const APP_CONFIG = {
  name: "Little Genius",
  version: "1.0.0",
  environment: "development",
  region: "asia-south1",

  // Local testing configuration
  useEmulators: false,

  emulator: {
    host: "127.0.0.1",
    authPort: 9099,
    firestorePort: 8080,
    functionsPort: 5001
  }
};
