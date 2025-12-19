/**
 * Firebase ID Token Verification Middleware
 * 
 * Verifies Firebase ID tokens from client requests
 * Extracts firebase_uid and attaches to request
 */

import admin from 'firebase-admin';

import dotenv from 'dotenv';
dotenv.config();
// Initialize Firebase Admin (should be done once in server.js)
let firebaseAdmin = null;

export function initializeFirebaseAdmin() {
  if (firebaseAdmin) {
    return firebaseAdmin;
  }

  // Initialize Firebase Admin SDK
  // Option 1: Using service account JSON (recommended for production)
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    firebaseAdmin = admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
    });
  }
  // Option 2: Using individual environment variables
  else if (process.env.FIREBASE_PROJECT_ID) {
    firebaseAdmin = admin.initializeApp({
      credential: admin.credential.cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
      }),
    });
  }
  // Option 3: Using default credentials (for local development with gcloud)
  else {
    firebaseAdmin = admin.initializeApp();
  }

  return firebaseAdmin;
}

/**
 * Middleware to verify Firebase ID token
 * 
 * Usage:
 * app.get('/api/protected', verifyFirebaseToken, (req, res) => {
 *   const firebaseUid = req.firebaseUid;
 *   // ... use firebaseUid
 * });
 */
export function verifyFirebaseToken(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Missing or invalid authorization header. Expected: Bearer <token>',
    });
  }

  const idToken = authHeader.split('Bearer ')[1];

  if (!firebaseAdmin) {
    initializeFirebaseAdmin();
  }

  firebaseAdmin
    .auth()
    .verifyIdToken(idToken)
    .then((decodedToken) => {
      // Attach Firebase UID to request
      req.firebaseUid = decodedToken.uid;
      req.firebaseEmail = decodedToken.email;
      req.firebaseName = decodedToken.name;
      
      next();
    })
    .catch((error) => {
      console.error('Firebase token verification failed:', error);
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Invalid or expired Firebase ID token',
        details: error.message,
      });
    });
}
