import { createClient } from '@supabase/supabase-js';
import { createTeamDirectoryHandler } from './handler.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth });
const mail = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { auth });

Deno.serve(createTeamDirectoryHandler(admin, mail, Deno.env.get('APP_URL')));
