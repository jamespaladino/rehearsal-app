# Accounts and sync (Supabase)

Rehearsal keeps every script on the device (IndexedDB) and syncs it to your Supabase account, so the same scripts and recordings are on your Mac and your phone. Sign-in (email and password) is required once the project is configured; until then the app runs local-only.

- **Scripts**: one row per script in `public.scripts`. Recordings are replaced by `{hash, type}` references.
- **Recordings**: files in the private `recordings` Storage bucket, at `<user id>/<sha-256 of the audio>`. The same take is only uploaded once.
- **Conflicts**: the newest edit wins (by the time the content last changed). Opening a script doesn't count as an edit.
- **Deletes** sync to the other devices. **Sign out** removes the scripts from that device (they stay in the account). **Settings → Storage → Clear storage** clears the device, and the account's copies download again.
- Code: `js/sync.js` (engine, sign-in page), hooks in `js/app.js` (`put`, `del`, `startApp`), client in `vendor/supabase-js-2.119.0/`.

## One-time setup

1. **Create a project** at [supabase.com](https://supabase.com) (the free plan is enough).
2. **Database**: SQL Editor → New query → paste [`schema.sql`](schema.sql) → Run. It creates the `scripts` table, the `upsert_script` function, the `recordings` bucket, and the row-level security that keeps each account's data private. Safe to run again.
3. **Sign-in**: email + password is on by default (Authentication → Sign In / Providers → Email).
   - **Confirm email** (on by default): new accounts must open a link in a confirmation email before they can sign in. Turn it off if it's just you and you'd rather skip that step.
   - **Forgot password?** emails a reset link that opens the app and asks for a new password (Supabase's default "Reset Password" email template works as is).
4. **URLs**: Authentication → URL Configuration.
   - **Site URL**: where the app is published, e.g. `https://<user>.github.io/rehearsal-app/`.
   - **Redirect URLs**: add `http://localhost:8000/**` (local development) and the Site URL followed by `**`.
5. **Keys**: Project Settings → API. Copy the **Project URL** and the **anon / public** key into [`js/supabase-config.js`](../js/supabase-config.js). Both are public by design; row-level security protects the data. Never use the `service_role` key in the app.

## Notes

- Supabase's built-in email service (confirmation and password-reset emails) is rate-limited to a few emails per hour and meant for testing. For more than personal use, add your own SMTP server under Authentication → Emails → SMTP Settings.
- Sign-in sessions are kept in the browser, so a signed-in device opens and works offline; changes sync when it's back online, and when the app comes back to the foreground.
- The first sign-in on a device uploads the scripts already on it to the account.
