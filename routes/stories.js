/**
 * Stories API Routes
 * 
 * Handles story generation, saving, and retrieval
 * All routes require Firebase ID token verification
 */

import express from 'express';
import { verifyFirebaseToken } from '../middleware/auth.js';
import { getSupabaseServiceClient } from '../middleware/supabase.js';
import { GoogleGenAI, Type } from '@google/genai';

import dotenv from 'dotenv';
dotenv.config();

const router = express.Router();

// All routes require authentication
router.use(verifyFirebaseToken);

// Initialize Gemini AI
const geminiApiKey = process.env.GEMINI_API_KEY;
if (!geminiApiKey) {
  console.warn('⚠️ GEMINI_API_KEY not set. Story generation will fail.');
}
const ai = new GoogleGenAI({ apiKey: geminiApiKey || '' });

/**
 * POST /api/stories/generate
 * Generate a new story using Gemini
 * 
 * Body: {
 *   selections: StorySelections,
 *   prompt_settings: { tone, readingLevel, imageStyle, language }
 * }
 */
router.post('/generate', async (req, res) => {
  try {
    const { firebaseUid } = req;
    const { selections, prompt_settings } = req.body;

    if (!selections || !selections.goal || !selections.characters?.length) {
      return res.status(400).json({
        error: 'Missing required fields: selections.goal and selections.characters',
      });
    }

    // Build story prompt (you can import your existing prompt builder)
    const prompt = buildStoryPrompt(selections, prompt_settings);

    // Generate story using Gemini
    const modelId = 'gemini-2.5-flash';
    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING, description: 'A catchy title for the story' },
        pages: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              text: { type: Type.STRING, description: 'The text for this page' },
              illustration: {
                type: Type.STRING,
                description: 'Visual description for this page image',
              },
            },
            required: ['text', 'illustration'],
          },
        },
        moral: { type: Type.STRING, description: 'The moral or summary' },
      },
      required: ['title', 'pages', 'moral'],
    };

    const response = await ai.models.generateContent({
      model: modelId,
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema,
      },
    });

    const storyData = JSON.parse(response.text);

    // Check if user is a guest (anonymous Firebase user)
    const isGuest = !req.firebaseEmail || req.firebaseEmail.includes('@anonymous.local');
    
    // Save story to Supabase
    const supabase = getSupabaseServiceClient();
    const { data: savedStory, error: saveError } = await supabase
      .from('stories')
      .insert({
        firebase_uid: firebaseUid,
        title: storyData.title,
        content: storyData.pages.map((p) => p.text).join('\n\n'),
        moral: storyData.moral,
        pages: storyData.pages,
        prompt: prompt,
        prompt_settings: prompt_settings || {},
        selections: selections,
        illustration: storyData.pages[0]?.illustration || '',
        is_guest: isGuest,
        is_public: isGuest, // Guest stories are public by default so others can see them
      })
      .select()
      .single();

    if (saveError) {
      console.error('Error saving story:', saveError);
      return res.status(500).json({ error: 'Failed to save story', details: saveError.message });
    }

    res.json({
      story: savedStory,
      message: 'Story generated and saved successfully',
    });
  } catch (error) {
    console.error('Error generating story:', error);
    res.status(500).json({ error: 'Failed to generate story', details: error.message });
  }
});

/**
 * GET /api/stories
 * Get all stories for the authenticated user
 */
router.get('/', async (req, res) => {
  try {
    const { firebaseUid } = req;
    const supabase = getSupabaseServiceClient();

    const { data, error } = await supabase
      .from('stories')
      .select('*')
      .eq('firebase_uid', firebaseUid)
      .order('created_at', { ascending: false });

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    res.json({ stories: data || [] });
  } catch (error) {
    console.error('Error getting stories:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/stories/public
 * Get all public guest stories (for browsing what guests have created)
 */
router.get('/public', async (req, res) => {
  try {
    const supabase = getSupabaseServiceClient();
    const limit = parseInt(req.query.limit) || 20;
    const offset = parseInt(req.query.offset) || 0;

    const { data, error } = await supabase
      .from('stories')
      .select('id, title, moral, illustration, pages, created_at, is_guest')
      .eq('is_guest', true)
      .eq('is_public', true)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    res.json({ 
      stories: data || [],
      limit,
      offset,
      count: data?.length || 0,
    });
  } catch (error) {
    console.error('Error getting public stories:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/stories/:id
 * Get a specific story
 */
router.get('/:id', async (req, res) => {
  try {
    const { firebaseUid } = req;
    const { id } = req.params;
    const supabase = getSupabaseServiceClient();

    const { data, error } = await supabase
      .from('stories')
      .select('*')
      .eq('id', id)
      .eq('firebase_uid', firebaseUid)
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return res.status(404).json({ error: 'Story not found' });
      }
      return res.status(500).json({ error: error.message });
    }

    res.json({ story: data });
  } catch (error) {
    console.error('Error getting story:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/stories/:id
 * Delete a story
 */
router.delete('/:id', async (req, res) => {
  try {
    const { firebaseUid } = req;
    const { id } = req.params;
    const supabase = getSupabaseServiceClient();

    const { error } = await supabase
      .from('stories')
      .delete()
      .eq('id', id)
      .eq('firebase_uid', firebaseUid);

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    res.json({ message: 'Story deleted successfully' });
  } catch (error) {
    console.error('Error deleting story:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PUT /api/stories/:id/favorite
 * Toggle favorite status
 */
router.put('/:id/favorite', async (req, res) => {
  try {
    const { firebaseUid } = req;
    const { id } = req.params;
    const { is_favorite } = req.body;
    const supabase = getSupabaseServiceClient();

    const { data, error } = await supabase
      .from('stories')
      .update({ is_favorite: is_favorite ?? true })
      .eq('id', id)
      .eq('firebase_uid', firebaseUid)
      .select()
      .single();

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    res.json({ story: data });
  } catch (error) {
    console.error('Error updating favorite status:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PUT /api/stories/:id/public
 * Toggle public visibility (for guest stories)
 */
router.put('/:id/public', async (req, res) => {
  try {
    const { firebaseUid } = req;
    const { id } = req.params;
    const { is_public } = req.body;
    const supabase = getSupabaseServiceClient();

    // Verify story belongs to user and is a guest story
    const { data: story, error: storyError } = await supabase
      .from('stories')
      .select('is_guest')
      .eq('id', id)
      .eq('firebase_uid', firebaseUid)
      .single();

    if (storyError || !story) {
      return res.status(404).json({ error: 'Story not found or access denied' });
    }

    if (!story.is_guest) {
      return res.status(400).json({ error: 'Only guest stories can be made public' });
    }

    const { data, error } = await supabase
      .from('stories')
      .update({ is_public: is_public ?? true })
      .eq('id', id)
      .eq('firebase_uid', firebaseUid)
      .select()
      .single();

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    res.json({ story: data });
  } catch (error) {
    console.error('Error updating public status:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Helper function to build story prompt
function buildStoryPrompt(selections, prompt_settings = {}) {
  const { tone = 'friendly', readingLevel = 'beginner', language = 'en' } = prompt_settings;
  
  const characters = selections.characters.map((c) => c.name).join(', ');
  const goal = selections.goal?.label || 'fun adventure';
  
  return `Create a ${tone} children's story for ${readingLevel} reading level in ${language}.
  
Characters: ${characters}
Learning Goal: ${goal}
${selections.customDetails ? `Custom Details: ${selections.customDetails}` : ''}

Create an engaging story with multiple pages. Each page should have text appropriate for ${readingLevel} level and a detailed illustration description.`;
}

export default router;
