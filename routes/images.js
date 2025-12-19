/**
 * Image Generation and Storage API Routes
 * 
 * Handles image generation using Gemini and upload to Supabase Storage
 * All routes require Firebase ID token verification
 */

import express from 'express';
import { verifyFirebaseToken } from '../middleware/auth.js';
import { getSupabaseServiceClient } from '../middleware/supabase.js';
import { GoogleGenAI } from '@google/genai';

import dotenv from 'dotenv';
dotenv.config();

const router = express.Router();

// All routes require authentication
router.use(verifyFirebaseToken);

// Initialize Gemini AI
const geminiApiKey = process.env.GEMINI_API_KEY;
if (!geminiApiKey) {
  console.warn('⚠️ GEMINI_API_KEY not set. Image generation will fail.');
}
const ai = new GoogleGenAI({ apiKey: geminiApiKey || '' });

/**
 * POST /api/images/generate
 * Generate an image using Gemini and upload to Supabase Storage
 * 
 * Body: {
 *   story_id: UUID,
 *   page_index: number,
 *   illustration_description: string,
 *   image_style?: string (from account settings)
 * }
 */
router.post('/generate', async (req, res) => {
  try {
    const { firebaseUid } = req;
    const { story_id, page_index, illustration_description, image_style = 'cartoon' } = req.body;

    if (!story_id || page_index === undefined || !illustration_description) {
      return res.status(400).json({
        error: 'Missing required fields: story_id, page_index, illustration_description',
      });
    }

    // Verify story belongs to user
    const supabase = getSupabaseServiceClient();
    const { data: story, error: storyError } = await supabase
      .from('stories')
      .select('id, title')
      .eq('id', story_id)
      .eq('firebase_uid', firebaseUid)
      .single();

    if (storyError || !story) {
      return res.status(404).json({ error: 'Story not found or access denied' });
    }

    // Build image generation prompt
    const imagePrompt = buildImagePrompt(illustration_description, image_style);

    // Generate image using Gemini
    const modelId = 'gemini-2.0-flash-exp'; // Image generation model
    const response = await ai.models.generateContent({
      model: modelId,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: imagePrompt,
            },
          ],
        },
      ],
      config: {
        responseModalities: ['image'],
      },
    });

    // Extract image from response
    const imagePart = response.candidates[0]?.content?.parts?.find(
      (part) => part.inlineData?.mimeType?.startsWith('image/')
    );

    if (!imagePart?.inlineData) {
      return res.status(500).json({ error: 'Failed to generate image' });
    }

    // Convert base64 to buffer
    const imageBuffer = Buffer.from(imagePart.inlineData.data, 'base64');
    const mimeType = imagePart.inlineData.mimeType || 'image/png';

    // Upload to Supabase Storage
    const storagePath = `${firebaseUid}/${story_id}/page-${page_index}.png`;
    const bucketName = 'story-images';

    const { data: uploadData, error: uploadError } = await supabase.storage
      .from(bucketName)
      .upload(storagePath, imageBuffer, {
        contentType: mimeType,
        upsert: true,
      });

    if (uploadError) {
      console.error('Error uploading to Supabase Storage:', uploadError);
      return res.status(500).json({ error: 'Failed to upload image', details: uploadError.message });
    }

    // Get public URL
    const { data: urlData } = supabase.storage.from(bucketName).getPublicUrl(storagePath);
    const imageUrl = urlData.publicUrl;

    // Save image metadata to database
    const { data: imageRecord, error: dbError } = await supabase
      .from('story_images')
      .insert({
        firebase_uid: firebaseUid,
        story_id: story_id,
        page_index: page_index,
        image_url: imageUrl,
        storage_path: storagePath,
        storage_bucket: bucketName,
        prompt: imagePrompt,
        illustration_description: illustration_description,
        content_type: mimeType,
        file_size: imageBuffer.length,
      })
      .select()
      .single();

    if (dbError) {
      console.error('Error saving image metadata:', dbError);
      // Image is uploaded, but metadata failed - still return success with URL
      return res.json({
        image_url: imageUrl,
        storage_path: storagePath,
        warning: 'Image uploaded but metadata save failed',
      });
    }

    res.json({
      image_url: imageUrl,
      storage_path: storagePath,
      image_id: imageRecord.id,
      message: 'Image generated and uploaded successfully',
    });
  } catch (error) {
    console.error('Error generating image:', error);
    res.status(500).json({ error: 'Failed to generate image', details: error.message });
  }
});

/**
 * POST /api/images/generate-batch
 * Generate images for all pages of a story
 * 
 * Body: {
 *   story_id: UUID
 * }
 */
router.post('/generate-batch', async (req, res) => {
  try {
    const { firebaseUid } = req;
    const { story_id } = req.body;

    if (!story_id) {
      return res.status(400).json({ error: 'story_id is required' });
    }

    // Get story and verify ownership
    const supabase = getSupabaseServiceClient();
    const { data: story, error: storyError } = await supabase
      .from('stories')
      .select('id, pages, prompt_settings')
      .eq('id', story_id)
      .eq('firebase_uid', firebaseUid)
      .single();

    if (storyError || !story) {
      return res.status(404).json({ error: 'Story not found or access denied' });
    }

    if (!story.pages || story.pages.length === 0) {
      return res.status(400).json({ error: 'Story has no pages' });
    }

    const imageStyle = story.prompt_settings?.imageStyle || 'cartoon';
    const results = [];

    // Generate images for each page
    for (let i = 0; i < story.pages.length; i++) {
      const page = story.pages[i];
      try {
        // Generate and upload image
        const imagePrompt = buildImagePrompt(page.illustration, imageStyle);
        const modelId = 'gemini-2.0-flash-exp';
        const response = await ai.models.generateContent({
          model: modelId,
          contents: [{ role: 'user', parts: [{ text: imagePrompt }] }],
          config: { responseModalities: ['image'] },
        });

        const imagePart = response.candidates[0]?.content?.parts?.find(
          (part) => part.inlineData?.mimeType?.startsWith('image/')
        );

        if (!imagePart?.inlineData) {
          results.push({ page_index: i, error: 'Failed to generate image' });
          continue;
        }

        const imageBuffer = Buffer.from(imagePart.inlineData.data, 'base64');
        const mimeType = imagePart.inlineData.mimeType || 'image/png';
        const storagePath = `${firebaseUid}/${story_id}/page-${i}.png`;

        const { error: uploadError } = await supabase.storage
          .from('story-images')
          .upload(storagePath, imageBuffer, {
            contentType: mimeType,
            upsert: true,
          });

        if (uploadError) {
          results.push({ page_index: i, error: uploadError.message });
          continue;
        }

        const { data: urlData } = supabase.storage.from('story-images').getPublicUrl(storagePath);

        // Save metadata
        await supabase.from('story_images').insert({
          firebase_uid: firebaseUid,
          story_id: story_id,
          page_index: i,
          image_url: urlData.publicUrl,
          storage_path: storagePath,
          storage_bucket: 'story-images',
          prompt: imagePrompt,
          illustration_description: page.illustration,
          content_type: mimeType,
          file_size: imageBuffer.length,
        });

        results.push({
          page_index: i,
          image_url: urlData.publicUrl,
          success: true,
        });
      } catch (error) {
        console.error(`Error generating image for page ${i}:`, error);
        results.push({ page_index: i, error: error.message });
      }
    }

    res.json({
      story_id,
      results,
      message: `Generated ${results.filter((r) => r.success).length} of ${story.pages.length} images`,
    });
  } catch (error) {
    console.error('Error in batch image generation:', error);
    res.status(500).json({ error: 'Failed to generate images', details: error.message });
  }
});

/**
 * GET /api/images/story/:story_id
 * Get all images for a story
 */
router.get('/story/:story_id', async (req, res) => {
  try {
    const { firebaseUid } = req;
    const { story_id } = req.params;
    const supabase = getSupabaseServiceClient();

    // Verify story ownership
    const { data: story } = await supabase
      .from('stories')
      .select('id')
      .eq('id', story_id)
      .eq('firebase_uid', firebaseUid)
      .single();

    if (!story) {
      return res.status(404).json({ error: 'Story not found or access denied' });
    }

    const { data, error } = await supabase
      .from('story_images')
      .select('*')
      .eq('story_id', story_id)
      .eq('firebase_uid', firebaseUid)
      .order('page_index', { ascending: true });

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    res.json({ images: data || [] });
  } catch (error) {
    console.error('Error getting story images:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Helper function to build image generation prompt
function buildImagePrompt(illustrationDescription, imageStyle = 'cartoon') {
  return `Generate a ${imageStyle} style illustration for a children's story: ${illustrationDescription}

The image should be:
- Appropriate for children
- Colorful and engaging
- Matches the ${imageStyle} style
- High quality and detailed`;
}

export default router;
