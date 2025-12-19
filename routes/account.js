/**
 * Account Settings API Routes
 * 
 * Handles user account settings (tone, reading level, image style, language)
 * All routes require Firebase ID token verification
 */

import express from 'express';
import { verifyFirebaseToken } from '../middleware/auth.js';
import { getSupabaseServiceClient } from '../middleware/supabase.js';

const router = express.Router();

// All routes require authentication
router.use(verifyFirebaseToken);


/**
 * GET /api/account/settings
 * Get user account settings
 */
router.get('/settings', async (req, res) => {
  try {
    const { firebaseUid } = req;
    const supabase = getSupabaseServiceClient();

    const { data, error } = await supabase
      .from('users')
      .select('account_settings, preferences')
      .eq('id', firebaseUid)
      .single();

    if (error) {
      // User doesn't exist, create default
      if (error.code === 'PGRST116') {
        const isGuest = !req.firebaseEmail || req.firebaseEmail.includes('@anonymous.local');
        const { data: newUser, error: createError } = await supabase
          .from('users')
          .insert({
            id: firebaseUid,
            email: req.firebaseEmail || `guest-${firebaseUid}@anonymous.local`,
            name: isGuest ? 'Guest' : (req.firebaseName || 'User'),
            is_guest: isGuest,
            account_settings: {
              tone: 'friendly',
              readingLevel: 'beginner',
              imageStyle: 'cartoon',
              language: 'en',
            },
          })
          .select('account_settings, preferences, is_guest')
          .single();

        if (createError) {
          return res.status(500).json({ error: createError.message });
        }

        return res.json({
          account_settings: newUser.account_settings,
          preferences: newUser.preferences || {},
        });
      }

      return res.status(500).json({ error: error.message });
    }

    res.json({
      account_settings: data.account_settings || {
        tone: 'friendly',
        readingLevel: 'beginner',
        imageStyle: 'cartoon',
        language: 'en',
      },
      preferences: data.preferences || {},
    });
  } catch (error) {
    console.error('Error getting account settings:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PUT /api/account/settings
 * Update user account settings
 */
router.put('/settings', async (req, res) => {
  try {
    const { firebaseUid } = req;
    const { account_settings } = req.body;

    if (!account_settings) {
      return res.status(400).json({ error: 'account_settings is required' });
    }

    const supabase = getSupabaseServiceClient();

    // Validate settings structure
    const validSettings = {
      tone: account_settings.tone || 'friendly',
      readingLevel: account_settings.readingLevel || 'beginner',
      imageStyle: account_settings.imageStyle || 'cartoon',
      language: account_settings.language || 'en',
    };

    const { data, error } = await supabase
      .from('users')
      .upsert(
        {
          id: firebaseUid,
          email: req.firebaseEmail || '',
          name: req.firebaseName || 'User',
          account_settings: validSettings,
          updated_at: new Date().toISOString(),
        },
        {
          onConflict: 'id',
        }
      )
      .select('account_settings')
      .single();

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    res.json({ account_settings: data.account_settings });
  } catch (error) {
    console.error('Error updating account settings:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
