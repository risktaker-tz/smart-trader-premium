import { createClient } from '@supabase/supabase-js';

/**
 * Smart Traders Premium — dedicated Supabase project.
 * The embedded fallbacks point ONLY to the Premium project; the original
 * Smart Traders production database is never contacted by this build.
 * Production values are supplied at build time via SUPABASE_URL /
 * SUPABASE_ANON_KEY (both publishable by design).
 */
const PREMIUM_SUPABASE_URL = 'https://udbvdzrjufeiftyzngea.supabase.co';
const PREMIUM_SUPABASE_ANON_KEY =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVkYnZkenJqdWZlaWZ0eXpuZ2VhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4MTg0MzAsImV4cCI6MjExMTM5NDQzMH0.6iFLLQNo_LvjXbWb9_Hk169VDVNoWsDMPu-TyxU8kXE';

const SUPABASE_URL = (process.env.SUPABASE_URL || PREMIUM_SUPABASE_URL) as string;
const SUPABASE_ANON_KEY = (process.env.SUPABASE_ANON_KEY || PREMIUM_SUPABASE_ANON_KEY) as string;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    console.warn('Supabase URL or Anon Key not configured. Some features may not work.');
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
    },
});

export { SUPABASE_URL, SUPABASE_ANON_KEY };
