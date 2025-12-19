/**
 * Supabase Client Initialization (Server-Side Only)
 * 
 * Uses service role key - NEVER expose this to the client
 */

import { createClient } from "@supabase/supabase-js";

let supabaseServiceClient = null;

/**
 * Get Supabase client with service role key
 * This has admin privileges and bypasses RLS
 */
export function getSupabaseServiceClient() {
  if (supabaseServiceClient) {
    return supabaseServiceClient;
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !supabaseServiceRoleKey) {
    throw new Error(
      'Missing Supabase credentials. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables.'
    );
  }

  supabaseServiceClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  return supabaseServiceClient;
}
