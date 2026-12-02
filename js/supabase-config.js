// Supabase project for Rehearsal's accounts and sync (see supabase/README.md).
// Both values are public by design: row-level security (supabase/schema.sql) limits every
// request to the signed-in user's own scripts and recordings. Never put the service_role key here.
window.REHEARSAL_SUPABASE = {
  url: 'https://qkhafhfqnhfyggxlqiqt.supabase.co',  // Project Settings → API → Project URL
  anonKey: 'sb_publishable_guEdVdKRljJ2w8L68UZCOw_s4HPToHJ',  // Project Settings → API → publishable (anon) key
};
