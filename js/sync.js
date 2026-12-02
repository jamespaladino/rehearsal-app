// Accounts and cloud sync (Supabase). Loaded after js/app.js; uses its globals (db, script, put,
// library, ...) and calls startApp() once the app may show the user's scripts.
//
// Offline-first: IndexedDB stays the app's only data source. This file copies changes to and from
// the signed-in user's Supabase account whenever the app is online:
//   - Scripts are rows in public.scripts (supabase/schema.sql). Recordings are files in the private
//     "recordings" bucket, named by the SHA-256 of the audio, and the row holds {hash, type} instead
//     of the audio itself. Identical takes upload once.
//   - js/app.js stamps updatedAt only when a script's content changes (contentSignature), so just
//     opening a script never pushes it. The newest edit wins, on the server (upsert_script) and here.
//   - Deletes are sent as tombstones, so they reach the other devices too.
// Sign-in (email + password) is required once the project is configured in js/supabase-config.js. Until then the app
// runs local-only, as it did before accounts existed.
(() => {
  const config = window.REHEARSAL_SUPABASE || {};
  const configured = !!(config.url && config.anonKey && window.supabase?.createClient);
  const BUCKET = 'recordings';
  const OWNER_KEY = 'rehearsal-sync-owner'; // which account the scripts on this device belong to

  const ls = {
    get(key, fallback) { try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch (e) { return fallback; } },
    set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} },
    remove(key) { try { localStorage.removeItem(key); } catch (e) {} },
  };

  let client = null;
  let user = null;          // {id, email} of the signed-in account
  let appStarted = false;
  let syncing = null;       // the sync run in progress
  let again = false;        // another sync was asked for while one was running
  let pushTimer = null;
  let lastSynced = null;    // Date of the last successful sync
  let lastError = null;

  // ---- Per-account state (localStorage) --------------------------------------------------------
  const stateKey = () => `rehearsal-sync:${user.id}`;
  const readState = () => ({ cursor: null, deleted: [], uploaded: [], ...ls.get(stateKey(), {}) });
  const writeState = (state) => ls.set(stateKey(), state);

  // ---- Local IndexedDB access that doesn't stamp updatedAt (app.js's put does) -----------------
  const idb = (mode, fn) => new Promise((ok, no) => {
    const tx = db.transaction('scripts', mode);
    const st = tx.objectStore('scripts');
    let result;
    fn(st, (r) => { result = r; });
    tx.oncomplete = () => ok(result);
    tx.onerror = () => no(tx.error);
    tx.onabort = () => no(tx.error);
  });
  const getLocal = (id) => idb('readonly', (st, done) => { const r = st.get(id); r.onsuccess = () => done(r.result); });
  const putLocal = (s) => idb('readwrite', (st) => st.put(s));
  const deleteLocal = (id) => idb('readwrite', (st) => st.delete(id));
  const clearLocal = () => idb('readwrite', (st) => st.clear());
  // Marks a script as synced at `updatedAt`, unless it was edited again in the meantime.
  const markSynced = (id, updatedAt) => idb('readwrite', (st) => {
    const r = st.get(id);
    r.onsuccess = () => { const s = r.result; if (s && s.updatedAt === updatedAt) { s._synced = updatedAt; st.put(s); } };
  });

  // ---- Recordings ------------------------------------------------------------------------------
  const hashes = new WeakMap(); // Blob → sha-256 hex
  async function hashBlob(blob) {
    if (!hashes.has(blob)) {
      hashes.set(blob, crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
        .then((buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')));
    }
    return hashes.get(blob);
  }
  const recordingPath = (hash) => `${user.id}/${hash}`;

  async function uploadRecording(blob, state) {
    const hash = await hashBlob(blob);
    if (state.uploaded.includes(hash)) return hash;
    const { error } = await client.storage.from(BUCKET).upload(recordingPath(hash), blob, {
      contentType: blob.type || 'audio/webm',
      upsert: false,
    });
    // Same audio already uploaded (from this or another device): nothing to do.
    if (error && !(String(error.statusCode) === '409' || /exist|duplicate/i.test(error.message || ''))) throw error;
    state.uploaded.push(hash);
    writeState(state);
    return hash;
  }

  async function downloadRecording(hash, type) {
    const { data, error } = await client.storage.from(BUCKET).download(recordingPath(hash));
    if (error) throw error;
    return new Blob([data], { type: type || data.type });
  }

  // ---- Script ⇄ row ----------------------------------------------------------------------------
  // Row data: the script without local bookkeeping, recordings replaced by {hash, type}.
  async function toRemote(s, state) {
    const data = structuredClone(s);
    for (const key of ['_sig', '_synced', 'newDraft', 'updatedAt']) delete data[key];
    for (const turn of data.turns || []) {
      if (turn.audio instanceof Blob) {
        const hash = await uploadRecording(turn.audio, state);
        turn.audioRef = { hash, type: turn.audio.type };
        turn.audio = null;
      }
    }
    return data;
  }

  // Local script from a row: recordings restored from this device's copy when the audio is the
  // same, otherwise downloaded. This device's lastUsed (sidebar order) is kept.
  async function fromRemote(row, local) {
    const s = row.data;
    s.id = row.id;
    const have = new Map();
    for (const turn of local?.turns || []) {
      if (turn.audio instanceof Blob) have.set(await hashBlob(turn.audio), turn.audio);
    }
    for (const turn of s.turns || []) {
      const ref = turn.audioRef;
      if (!ref?.hash) continue;
      const blob = have.get(ref.hash) || await downloadRecording(ref.hash, ref.type);
      hashes.set(blob, Promise.resolve(ref.hash));
      turn.audio = blob;
      delete turn.audioRef;
    }
    if (local?.lastUsed) s.lastUsed = local.lastUsed;
    s.updatedAt = row.updated_at;
    s._sig = contentSignature(s);
    s._synced = row.updated_at;
    return s;
  }

  // ---- Pull / push -----------------------------------------------------------------------------
  const rehearsing = () => !!(playing || playStart);
  const playPaneOpen = () => !$('playPane').classList.contains('hidden');

  // The open script changed on another device: show the new version (not while rehearsing).
  async function refreshOpenScript(s) {
    await loadRecordingsIntoMemory(s);
    s.lastUsed = script.lastUsed;
    script = s;
    $('title').value = s.title || '';
    updateScriptHeader();
    if (!$('workspace').classList.contains('hidden')) render();
    if (playPaneOpen()) {
      const all = scenes();
      selectScene(all.find((scene) => scene.start === sceneRange.start) || all[0]);
    } else if (!$('scriptHome').classList.contains('hidden')) {
      $('scriptHeading').textContent = s.title || 'Untitled script';
    }
  }

  async function pull(state) {
    // Overlap a few seconds so a row committed just before the last pull isn't missed; rows
    // already applied are skipped by the updatedAt comparison.
    const since = state.cursor ? new Date(new Date(state.cursor).getTime() - 5000).toISOString() : null;
    let changed = false;
    for (let from = 0; ; from += 500) {
      let query = client.from('scripts').select('id,data,updated_at,deleted,server_updated_at')
        .order('server_updated_at', { ascending: true }).range(from, from + 499);
      if (since) query = query.gt('server_updated_at', since);
      const { data: rows, error } = await query;
      if (error) throw error;
      for (const row of rows) {
        if (rehearsing()) return changed; // resume after the rehearsal; the cursor stays put
        const local = await getLocal(row.id);
        const localAt = local?.updatedAt || 0;
        if (row.deleted) {
          if (local && localAt <= row.updated_at) {
            if (script?.id === row.id) { clearTimeout(saveTimer); script = null; await returnToLibrary(); }
            await deleteLocal(row.id);
            changed = true;
          }
        } else if (!local || localAt < row.updated_at) {
          const s = await fromRemote(row, local);
          await putLocal(s);
          if (script?.id === row.id) await refreshOpenScript(s);
          changed = true;
        }
        if (!state.cursor || row.server_updated_at > state.cursor) { state.cursor = row.server_updated_at; writeState(state); }
      }
      if (rows.length < 500) break;
    }
    return changed;
  }

  async function push(state) {
    for (const id of [...state.deleted]) {
      const { error } = await client.rpc('upsert_script', { p_id: id, p_data: null, p_updated_at: Date.now(), p_deleted: true });
      if (error) throw error;
      state.deleted = state.deleted.filter((x) => x !== id);
      writeState(state);
    }
    for (let s of await getAll()) {
      if (s.newDraft) continue; // blank new scripts stay on the device until they have content
      if (!s.updatedAt) { await put(s); s = await getLocal(s.id); } // saved before sync existed
      if (!s || s._synced === s.updatedAt) continue;
      const data = await toRemote(s, state);
      const { error } = await client.rpc('upsert_script', { p_id: s.id, p_data: data, p_updated_at: s.updatedAt, p_deleted: false });
      if (error) throw error;
      // If the server kept a newer copy, the next pull brings it down; either way this one is done.
      await markSynced(s.id, s.updatedAt);
    }
  }

  const pending = async () => {
    if (!user) return false;
    if (readState().deleted.length) return true;
    return (await getAll()).some((s) => !s.newDraft && s._synced !== s.updatedAt);
  };

  function sync() {
    if (!client || !user || !db) return Promise.resolve();
    if (syncing) { again = true; return syncing; }
    syncing = (async () => {
      setStatus('syncing');
      try {
        do {
          again = false;
          if (!navigator.onLine) throw Object.assign(new Error('offline'), { offline: true });
          const state = readState();
          const changed = await pull(state);
          await push(state);
          if (changed && appStarted) await library();
        } while (again);
        lastSynced = new Date();
        lastError = null;
      } catch (error) {
        lastError = error;
        if (!error.offline) console.error('Sync failed', error);
      } finally {
        syncing = null;
        setStatus();
      }
    })();
    return syncing;
  }

  // ---- Hooks called from js/app.js -------------------------------------------------------------
  const changed = () => {
    if (!user) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(sync, 1500);
  };
  const deleted = (id) => {
    if (!user) return;
    const state = readState();
    if (!state.deleted.includes(id)) state.deleted.push(id);
    writeState(state);
    changed();
  };
  // After "Clear storage": download everything again from the account.
  const restore = () => {
    if (!user) return;
    const state = readState();
    state.cursor = null;
    writeState(state);
    sync();
  };

  // ---- Status (Settings → Account) -------------------------------------------------------------
  function setStatus(now) {
    const out = $('syncStatus');
    if (!out) return;
    let text;
    if (!configured) text = 'Sync isn\'t set up. Add your Supabase project to js/supabase-config.js.';
    else if (now === 'syncing') text = 'Syncing…';
    else if (!navigator.onLine || lastError?.offline) text = 'Offline. Changes sync when you\'re back online.';
    else if (lastError) text = `Couldn't sync: ${lastError.message || 'unknown error'}`;
    else if (lastSynced) text = `Synced at ${lastSynced.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`;
    else text = 'Not synced yet.';
    out.textContent = text;
    $('syncNow').disabled = !configured || !user || now === 'syncing';
  }

  // ---- Sign-in page ----------------------------------------------------------------------------
  // Email + password. Modes: 'signin', 'signup', 'reset' (email a reset link), 'newPassword'
  // (after opening that link, set a new one).
  const AUTH_MODES = {
    signin: { title: 'Sign in to Rehearsal', submit: 'Sign in', switchText: 'New to Rehearsal?', switchLabel: 'Create an account', to: 'signup' },
    signup: { title: 'Create your account', submit: 'Create account', switchText: 'Already have an account?', switchLabel: 'Sign in', to: 'signin' },
    reset: { title: 'Reset your password', submit: 'Email me a reset link', switchText: 'Remembered it?', switchLabel: 'Sign in', to: 'signin' },
  };
  let authMode = 'signin';
  let recovering = false; // opened a password-reset link: set a new password before using the app
  const redirectTo = () => location.origin + location.pathname;

  function showAuth(mode = authMode) {
    authMode = mode;
    document.body.classList.remove('auth-pending');
    document.body.classList.add('auth-required');
    $('authView').classList.remove('hidden');
    const newPassword = mode === 'newPassword';
    const m = AUTH_MODES[mode];
    $('authTitle').textContent = newPassword ? 'Set a new password' : m.title;
    $('authForm').classList.toggle('hidden', newPassword);
    $('authNewPasswordForm').classList.toggle('hidden', !newPassword);
    setAuthError('');
    setNotice('');
    if (newPassword) { $('authNewPassword').value = ''; $('authNewPassword').focus(); return; }
    $('authPasswordField').classList.toggle('hidden', mode === 'reset');
    $('authForgot').classList.toggle('hidden', mode !== 'signin');
    $('authPasswordHint').classList.toggle('hidden', mode !== 'signup');
    $('authPassword').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
    $('authSubmit').textContent = m.submit;
    $('authSwitchText').textContent = m.switchText;
    $('authSwitch').textContent = m.switchLabel;
    ($('authEmail').value ? (mode === 'reset' ? $('authSubmit') : $('authPassword')) : $('authEmail')).focus();
  }
  function hideAuth() {
    document.body.classList.remove('auth-pending', 'auth-required');
    $('authView').classList.add('hidden');
  }
  function setAuthError(message) {
    for (const field of $('authView').querySelectorAll('.field')) field.setAttribute('data-invalid', 'false');
    $('authError').textContent = message;
    $('authError').classList.toggle('hidden', !message);
  }
  function setNotice(message) {
    $('authNotice').textContent = message;
    $('authNotice').classList.toggle('hidden', !message);
  }
  function busy(button, on) { button.disabled = on; button.setAttribute('aria-busy', String(on)); }
  // Supabase's messages are fine to show, except the browser's bare network error.
  const friendly = (error, fallback) => (!error?.message ? fallback
    : /failed to fetch|network|load failed/i.test(error.message) ? 'Couldn\'t reach the server. Check your connection and try again.'
    : /email not confirmed/i.test(error.message) ? 'Confirm your email first: open the link in the email we sent when you created your account.'
    : error.message);

  async function submitAuth(e) {
    e.preventDefault();
    const email = $('authEmail').value.trim();
    const password = $('authPassword').value;
    if (!email) { setAuthError('Enter your email address.'); return; }
    if (authMode !== 'reset' && !password) { setAuthError('Enter your password.'); return; }
    busy($('authSubmit'), true);
    setAuthError('');
    setNotice('');
    try {
      if (authMode === 'signin') {
        const { error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
        // onAuthStateChange (SIGNED_IN) takes it from here.
      } else if (authMode === 'signup') {
        const { data, error } = await client.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo() } });
        if (error) throw error;
        // With "Confirm email" on (Supabase's default) there's no session until the link is opened.
        if (!data.session) {
          showAuth('signin');
          setNotice(`Check ${email} for a link to confirm your account, then sign in here.`);
        }
      } else if (authMode === 'reset') {
        const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: redirectTo() });
        if (error) throw error;
        setNotice(`If ${email} has an account, an email with a reset link is on its way. Open it on this device.`);
      }
    } catch (error) {
      setAuthError(friendly(error, 'That didn\'t work. Try again.'));
    } finally {
      busy($('authSubmit'), false);
    }
  }

  async function saveNewPassword(e) {
    e.preventDefault();
    const password = $('authNewPassword').value;
    if (!password) { setAuthError('Enter a new password.'); return; }
    busy($('authSaveNew'), true);
    try {
      const { data, error } = await client.auth.updateUser({ password });
      if (error) throw error;
      recovering = false;
      history.replaceState(null, '', redirectTo());
      signedIn(data.user);
    } catch (error) {
      setAuthError(friendly(error, 'Couldn\'t save the password. Try again.'));
    } finally {
      busy($('authSaveNew'), false);
    }
  }

  // ---- Signed in / out -------------------------------------------------------------------------
  async function signedIn(sessionUser) {
    if (user?.id === sessionUser.id) return;
    user = { id: sessionUser.id, email: sessionUser.email };
    $('accountEmail').textContent = user.email || '';
    await dbReady;
    // Scripts on this device belong to whoever signed in last. Unclaimed ones (made before
    // accounts) join this account; another account's copies are removed (they're in that account).
    const owner = ls.get(OWNER_KEY, null);
    if (owner && owner !== user.id) await clearLocal();
    ls.set(OWNER_KEY, user.id);
    hideAuth();
    // Bring the account's scripts down before showing the last one, but don't wait long offline.
    await Promise.race([sync(), new Promise((r) => setTimeout(r, 5000))]);
    start();
  }

  function start() {
    hideAuth();
    if (!appStarted) { appStarted = true; startApp(); }
    else library();
    setStatus();
  }

  async function signOut() {
    await Promise.race([sync(), new Promise((r) => setTimeout(r, 8000))]);
    if (await pending() && !confirm('Some changes on this device haven\'t synced yet and will be lost if you sign out now. Sign out anyway?')) return;
    stop();
    releaseMicrophone();
    await client.auth.signOut({ scope: 'local' }).catch(() => {});
    // This device's copies belong to the account; remove them so the next person starts clean.
    if (user) ls.remove(stateKey());
    ls.remove(OWNER_KEY);
    try { localStorage.removeItem('rehearsal-last-opened'); } catch (e) {}
    await clearLocal();
    location.reload();
  }

  // The session stays in localStorage, so a signed-in device opens offline too.
  function storedUser() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (/^sb-.+-auth-token$/.test(key)) return JSON.parse(localStorage.getItem(key))?.user || null;
      }
    } catch (e) {}
    return null;
  }

  // ---- Boot ------------------------------------------------------------------------------------
  const dbReady = new Promise((resolve) => {
    const check = () => (db ? resolve() : setTimeout(check, 20));
    check();
  });

  window.RehearsalSync = { changed, deleted, restore, sync, get signedIn() { return !!user; } };

  $('syncNow').onclick = () => sync();
  $('signOut').onclick = () => signOut();
  $('authForm').onsubmit = submitAuth;
  $('authNewPasswordForm').onsubmit = saveNewPassword;
  $('authSwitch').onclick = () => showAuth(AUTH_MODES[authMode].to);
  $('authForgot').onclick = () => showAuth('reset');

  if (!configured) {
    if (config.url || config.anonKey) console.warn('Supabase client failed to load; running without sync.');
    $('accountSection').classList.add('hidden');
    hideAuth();
    appStarted = true;
    startApp();
    return;
  }

  $('accountSection').classList.remove('hidden');
  // A password-reset link signs you in with type=recovery in the URL: ask for a new password first.
  recovering = /type=recovery/.test(location.hash + location.search);
  client = window.supabase.createClient(config.url, config.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });

  client.auth.onAuthStateChange((event, session) => {
    // Supabase calls back inside its auth lock; do the work afterwards.
    setTimeout(() => {
      if (event === 'PASSWORD_RECOVERY') recovering = true;
      if (recovering && session?.user) { showAuth('newPassword'); return; }
      if (session?.user) signedIn(session.user);
      else if (event === 'SIGNED_OUT' && user) location.reload();
    }, 0);
  });

  (async () => {
    let sessionUser = null;
    try { sessionUser = (await client.auth.getSession()).data.session?.user || null; } catch (e) {}
    sessionUser ||= storedUser(); // offline with an expired token: still this person's device
    if (recovering) { if (sessionUser) showAuth('newPassword'); return; } // onAuthStateChange follows
    if (sessionUser) signedIn(sessionUser);
    else showAuth('signin');
  })();

  addEventListener('online', () => sync());
  addEventListener('offline', () => setStatus());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
  addEventListener('focus', () => sync());
})();
