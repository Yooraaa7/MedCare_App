import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.0.0/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js';
import { getFirestore } from 'https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js';

// This is the same Firebase web app configuration used by the Flutter project.
// Firebase web configuration is not an administrator password. Access is protected
// by Firebase Authentication and Firestore Security Rules.
const firebaseConfig = {
  apiKey: 'AIzaSyBeKE_pHqtvb5kfQBk9pL7hKnod0FSB9lY',
  authDomain: 'medcare-8dae3.firebaseapp.com',
  projectId: 'medcare-8dae3',
  storageBucket: 'medcare-8dae3.firebasestorage.app',
  messagingSenderId: '604134581967',
  appId: '1:604134581967:web:30ce631ec35a1dba7a79ba',
  measurementId: 'G-BS6KE6ZJG6'
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
