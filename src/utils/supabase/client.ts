import { createClient } from '@supabase/supabase-js';

// Get Supabase URL and anon key from environment or use defaults
const SUPABASE_URL = (process.env.SUPABASE_URL || 
    'https://dlqubqbeemtjrqdbrvag.supabase.co') as string;

const SUPABASE_ANON_KEY = (process.env.SUPABASE_ANON_KEY || 
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRscXVicWJlZW10anJxZGJydmFnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMwMDc4MjEsImV4cCI6MjA5ODU4MzgyMX0.RHBSBQ-vqxoET41mPhiu69cVAn5rN6PMc0YQdbIg9Oc') as string;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    console.warn('Supabase URL or Anon Key not configured. Some features may not work.');
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

export { SUPABASE_URL, SUPABASE_ANON_KEY };
