import { createClient } from '@supabase/supabase-js';

// Klucz publishable jest publiczny z założenia – dane chronią logowanie i RLS.
export const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://pcokxvhnouzskiwictxy.supabase.co';
export const SB_KEY = process.env.NEXT_PUBLIC_SUPABASE_KEY || 'sb_publishable_X6TBn1y2PNiCHc8ZUEaJHQ_N75-w0Pa';
export const supabase = createClient(SB_URL, SB_KEY);
