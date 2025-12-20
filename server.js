/**
 * Express API Server for LoomaSpark
 * 
 * Secure backend API with:
 * - Firebase ID token verification
 * - Supabase (Postgres + Storage) with service role key
 * - Story generation with Gemini
 * - Image generation and upload to Supabase Storage
 * 
 * Environment Variables Required:
 * - FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY (or FIREBASE_SERVICE_ACCOUNT JSON)
 * - SUPABASE_URL
 * - SUPABASE_SERVICE_ROLE_KEY (NEVER expose to client)
 * - GEMINI_API_KEY
 */

import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { initializeFirebaseAdmin } from './middleware/auth.js';
import accountRoutes from './routes/account.js';
import storiesRoutes from './routes/stories.js';
import imagesRoutes from './routes/images.js';
import photosRoutes from './routes/photos.js';

// Load environment variables
dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware

// app.use(cors({
//   origin: 'https://loomaspark.com' || 'http://localhost:3001',
//   methods: ['GET','POST','PUT','DELETE'],
//   credentials: true,
// }));
// app.use(cors({
//   origin: process.env.CLIENT_URL || 'http://localhost:3001',
//   credentials: true,
// }));

const allowedOrigins = [
  "http://localhost:3001",
  "http://localhost:3000",
  "https://loomaspark.com",
];

app.use(
  cors({
    origin: (origin, callback) => {
      // allow server-to-server & tools like curl/postman
      if (!origin) return callback(null, true);

      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(new Error("Not allowed by CORS"));
    },
    credentials: true,
  })
);
app.use(express.json({ limit: '50mb' })); // Large limit for image uploads
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Initialize Firebase Admin
try {
  initializeFirebaseAdmin();
  console.log('✅ Firebase Admin initialized');
} catch (error) {
  console.error('❌ Failed to initialize Firebase Admin:', error);
  process.exit(1);
}

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// API Routes
app.use('/api/account', accountRoutes);
app.use('/api/stories', storiesRoutes);
app.use('/api/images', imagesRoutes);
app.use('/api/photos', photosRoutes);

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({
    error: 'Internal server error',
    message: process.env.NODE_ENV === 'development' ? err.message : undefined,
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Start server
app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
  console.log(`📝 Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`🔐 Firebase Auth: ${process.env.FIREBASE_PROJECT_ID ? 'Configured' : 'Missing'}`);
  console.log(`🗄️  Supabase: ${process.env.SUPABASE_URL ? 'Configured' : 'Missing'}`);
  console.log(`🤖 Gemini: ${process.env.GEMINI_API_KEY ? 'Configured' : 'Missing'}`);
});
