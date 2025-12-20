/**
 * Photo Upload API Routes
 * 
 * Handles uploading character photos and scenery images to Supabase Storage
 * All routes require Firebase ID token verification
 */

import express from 'express';
import multer from 'multer';
import { verifyFirebaseToken } from '../middleware/auth.js';
import { getSupabaseServiceClient } from '../middleware/supabase.js';

import sharp from 'sharp';
import heicConvert from 'heic-convert';


import dotenv from 'dotenv';
dotenv.config();

const router = express.Router();

// All routes require authentication
router.use(verifyFirebaseToken);

// Configure multer for file uploads (memory storage)
// const upload = multer({
//   storage: multer.memoryStorage(),
//   limits: {
//     fileSize: 50 * 1024 * 1024, // 10MB limit
//   },
//   fileFilter: (req, file, cb) => {
//     // Accept only image files
//     if (file.mimetype.startsWith('image/')) {
//       cb(null, true);
//     } else {
//       cb(new Error('Only image files are allowed'), false);
//     }
//   },
// });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024, // 15MB (safe)
  },
  fileFilter: (req, file, cb) => {
    const allowedMimeTypes = [
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/heic',
      'image/heif',
      'application/octet-stream', // iOS HEIC fallback
    ];

    if (allowedMimeTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported file type: ${file.mimetype}`));
    }
  },
});

/**
 * POST /api/photos/upload
 * Upload a character photo
 * 
 * Body (multipart/form-data):
 * - file: Image file
 * - type: 'character' (optional, defaults to character)
 * - childId: Optional child profile ID
 */
// router.post('/upload', upload.single('file'), async (req, res) => {
//   try {
//     const { firebaseUid } = req;
//     const { childId } = req.body;
//     const file = req.file;
//     console.log(file, 'this is the file');
    

//     if (!file) {
//       return res.status(400).json({ error: 'No file provided' });
//     }

//     console.log(`[Photo Upload] User ${firebaseUid} uploading character photo (childId: ${childId || 'none'})`);
//     const supabase = getSupabaseServiceClient();
//     const timestamp = Date.now();
//     const fileName = childId
//       ? `${firebaseUid}/${childId}/${timestamp}.jpg`
//       : `${firebaseUid}/characters/${timestamp}.jpg`;

//     // Upload to Supabase Storage
//     const { data: uploadData, error: uploadError } = await supabase.storage
//       .from('user-photos')
//       .upload(fileName, file.buffer, {
//         contentType: file.mimetype,
//         upsert: false,
//       });

//     if (uploadError) {
//       console.error('Error uploading to Supabase Storage:', uploadError);
//       return res.status(500).json({ error: 'Failed to upload photo', details: uploadError.message });
//     }

//     // Get public URL
//     const { data: urlData } = supabase.storage.from('user-photos').getPublicUrl(fileName);
//     const imageUrl = urlData.publicUrl;

//     // Save metadata to database (optional, for tracking)
//     // Using service role key, so RLS should be bypassed
//     try {
//       const { error: dbError } = await supabase.from('user_photos').insert({
//         firebase_uid: firebaseUid,
//         image_url: imageUrl,
//         storage_path: fileName,
//         storage_bucket: 'user-photos',
//         content_type: file.mimetype,
//         file_size: file.size,
//         child_id: childId || null,
//       });

//       if (dbError) {
//         // Non-critical - image is uploaded, metadata save failed
//         console.warn('Failed to save photo metadata (non-critical):', dbError.message);
//         // Log full error in development for debugging
//         if (process.env.NODE_ENV === 'development') {
//           console.error('Full metadata insert error:', dbError);
//         }
//       } else {
//         console.log('Photo metadata saved successfully');
//       }
//     } catch (dbError) {
//       // Non-critical - image is uploaded, metadata save failed
//       console.warn('Failed to save photo metadata (non-critical):', dbError.message || dbError);
//     }

//     res.json({
//       image_url: imageUrl,
//       storage_path: fileName,
//       message: 'Photo uploaded successfully',
//     });
//   } catch (error) {
//     console.error('Error in photo upload:', error);
//     res.status(500).json({ error: 'Internal server error', details: error.message });
//   }
// });





async function normalizeImage(file) {
  let buffer = file.buffer;
  let contentType = file.mimetype;
  let ext = 'jpg';

  // 1️⃣ Convert HEIC / HEIF → JPEG
  if (
    file.mimetype === 'image/heic' ||
    file.mimetype === 'image/heif' ||
    file.mimetype === 'application/octet-stream'
  ) {
    buffer = await heicConvert({
      buffer: file.buffer,
      format: 'JPEG',
      quality: 0.8,
    });
    contentType = 'image/jpeg';
  }

  // 2️⃣ Resize + compress (CRITICAL)
  const outputBuffer = await sharp(buffer)
    .rotate() // fixes iPhone rotation
    .resize({
      width: 2000,            // max width
      withoutEnlargement: true,
    })
    .jpeg({
      quality: 80,
      mozjpeg: true,
    })
    .toBuffer();

  // 3️⃣ Safety check BEFORE Supabase upload
  const MAX_SIZE = 10 * 1024 * 1024; // 10MB
  if (outputBuffer.length > MAX_SIZE) {
    throw new Error('Image too large after processing');
  }

  return {
    buffer: outputBuffer,
    contentType: 'image/jpeg',
    ext,
    size: outputBuffer.length,
  };
}


router.post('/upload', upload.single('file'), async (req, res) => {
  try {
    const { firebaseUid } = req;
    const { childId } = req.body;
    const file = req.file;

    if (!file) {
      return res.status(400).json({ error: 'No file provided' });
    }

    console.log(`[Photo Upload] User ${firebaseUid} uploading character photo`);

    const supabase = getSupabaseServiceClient();

    // 🔥 NORMALIZE IMAGE FIRST
    const normalized = await normalizeImage(file);

    const timestamp = Date.now();
    const fileName = childId
      ? `${firebaseUid}/${childId}/${timestamp}.jpg`
      : `${firebaseUid}/characters/${timestamp}.jpg`;

    // ✅ Upload PROCESSED image
    const { error: uploadError } = await supabase.storage
      .from('user-photos')
      .upload(fileName, normalized.buffer, {
        contentType: normalized.contentType,
        upsert: false,
      });

    if (uploadError) {
      console.error('Supabase upload failed:', uploadError);
      return res.status(500).json({ error: uploadError.message });
    }

    // 🔐 Get signed URL (recommended)
    const { data: signed } = await supabase.storage
      .from('user-photos')
      .getPublicUrl(fileName);
      // .createSignedUrl(fileName, 60 * 60);

    // Save metadata (non-critical)
    await supabase.from('user_photos').insert({
      firebase_uid: firebaseUid,
      storage_bucket: 'user-photos',
      storage_path: fileName,
      content_type: normalized.contentType,
      file_size: normalized.size,
      child_id: childId || null,
    });
    console.log(data.publicUrl);
    
    return res.json({
      image_url: data.publicUrl,
      // image_url: signed.signedUrl,
      storage_path: fileName,
    });
  } catch (error) {
    console.error('Photo upload error:', error);
    res.status(500).json({ error: error.message });
  }
});











/**
 * POST /api/photos/upload-scenery
 * Upload a scenery image
 * 
 * Body (multipart/form-data):
 * - file: Image file
 * - sceneryId: Optional scenery ID
 */
router.post('/upload-scenery', upload.single('file'), async (req, res) => {
  try {
    const { firebaseUid } = req;
    const { sceneryId } = req.body;
    const file = req.file;

    if (!file) {
      return res.status(400).json({ error: 'No file provided' });
    }

    console.log(`[Photo Upload] User ${firebaseUid} uploading scenery image (sceneryId: ${sceneryId || 'none'})`);
    const supabase = getSupabaseServiceClient();
    const timestamp = Date.now();
    const fileName = sceneryId
      ? `${firebaseUid}/scenery/${sceneryId}/${timestamp}.jpg`
      : `${firebaseUid}/scenery/${timestamp}.jpg`;

    // Upload to Supabase Storage
    const { data: uploadData, error: uploadError } = await supabase.storage
      .from('scenery-images')
      .upload(fileName, file.buffer, {
        contentType: file.mimetype,
        upsert: false,
      });

    if (uploadError) {
      console.error('Error uploading to Supabase Storage:', uploadError);
      return res.status(500).json({ error: 'Failed to upload image', details: uploadError.message });
    }

    // Get public URL
    const { data: urlData } = supabase.storage.from('scenery-images').getPublicUrl(fileName);
    const imageUrl = urlData.publicUrl;

    // Save metadata to database (optional, for tracking)
    // Using service role key, so RLS should be bypassed
    try {
      const { error: dbError } = await supabase.from('scenery_images').insert({
        firebase_uid: firebaseUid,
        image_url: imageUrl,
        storage_path: fileName,
        storage_bucket: 'scenery-images',
        content_type: file.mimetype,
        file_size: file.size,
        scenery_id: sceneryId || null,
      });

      if (dbError) {
        // Non-critical - image is uploaded, metadata save failed
        console.warn('Failed to save scenery image metadata (non-critical):', dbError.message);
        // Log full error in development for debugging
        if (process.env.NODE_ENV === 'development') {
          console.error('Full metadata insert error:', dbError);
        }
      } else {
        console.log('Scenery image metadata saved successfully');
      }
    } catch (dbError) {
      // Non-critical - image is uploaded, metadata save failed
      console.warn('Failed to save scenery image metadata (non-critical):', dbError.message || dbError);
    }

    res.json({
      image_url: imageUrl,
      storage_path: fileName,
      message: 'Scenery image uploaded successfully',
    });
  } catch (error) {
    console.error('Error in scenery image upload:', error);
    res.status(500).json({ error: 'Internal server error', details: error.message });
  }
});

/**
 * GET /api/photos/:id
 * Get photo URL by ID (from database metadata)
 */
router.get('/:id', async (req, res) => {
  try {
    const { firebaseUid } = req;
    const { id } = req.params;
    const supabase = getSupabaseServiceClient();

    const { data, error } = await supabase
      .from('user_photos')
      .select('image_url')
      .eq('id', id)
      .eq('firebase_uid', firebaseUid)
      .single();

    if (error || !data) {
      return res.status(404).json({ error: 'Photo not found' });
    }

    res.json({ image_url: data.image_url });
  } catch (error) {
    console.error('Error getting photo:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
