import { createClient } from '@supabase/supabase-js';
import { readEmailConfirmation } from './authLinks';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    detectSessionInUrl: (url, params) =>
      !readEmailConfirmation(url) && Boolean(params.access_token || params.error_description),
  },
});
