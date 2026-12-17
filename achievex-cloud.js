/* Accounts and the server copy. The phone stays the working copy: everything is written
   to the device first, then pushed to her Supabase project through the deployed function. */
(function (root) {
  'use strict';

  var CFG = root.ACHIEVEX_CONFIG || {};
  var SKEY = 'achievex.session.v1';
  var QKEY = 'achievex.queue.v1';

  function cfg() { return CFG; }
  function ready() { return !!(CFG.url && CFG.supabase && CFG.key); }

  function readSession() {
    try { return JSON.parse(root.localStorage.getItem(SKEY) || 'null'); } catch (e) { return null; }
  }
  function writeSession(s) {
    try {
      if (s) root.localStorage.setItem(SKEY, JSON.stringify(s));
      else root.localStorage.removeItem(SKEY);
    } catch (e) { /* private mode */ }
  }
  /* A stored session is still a session: the tokens may be an hour old, and rpc() renews
     them with the refresh token before it uses one. Returning null here used to throw her
     back to the start screen every hour. */
  function session() {
    var s = readSession();
    if (!s || !s.access_token) return null;
    return s;
  }
  function signedIn() { return !!session(); }
  function stale() {
    var s = readSession();
    return !!(s && s.access_token && s.expires_at && Date.now() > s.expires_at - 120000);
  }
  /* one renewal at a time, however many screens ask at once */
  var refreshing = null;
  function fresh() {
    var s = readSession();
    if (!s || !s.access_token) return Promise.reject(new Error('not signed in'));
    if (!stale()) return Promise.resolve(s);
    if (!s.refresh_token) return Promise.reject(new Error('not signed in'));
    if (refreshing) return refreshing;
    refreshing = refresh().then(function (n) { refreshing = null; return n; },
      function (e) { refreshing = null; throw e; });
    return refreshing;
  }

  function authPost(path, body) {
    return fetch(CFG.supabase + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: CFG.key },
      body: JSON.stringify(body || {})
    }).then(function (r) {
      return r.text().then(function (t) {
        var j = {};
        try { j = JSON.parse(t); } catch (e) { j = { raw: t }; }
        if (!r.ok) {
          var msg = j.error_description || j.msg || j.message || j.error || ('http ' + r.status);
          throw new Error(String(msg));
        }
        return j;
      });
    });
  }

  function keep(j) {
    var s = {
      access_token: j.access_token,
      refresh_token: j.refresh_token,
      /* Supabase reports expires_at in seconds; keep milliseconds here */
      expires_at: j.expires_at ? (j.expires_at * 1000) : (Date.now() + ((j.expires_in || 3600) * 1000)),
      email: (j.user && j.user.email) || '',
      id: (j.user && j.user.id) || ''
    };
    writeSession(s);
    return s;
  }

  function signUp(email, password) {
    return authPost('/auth/v1/signup', { email: email, password: password }).then(function (j) {
      if (!j.access_token) throw new Error('Check your email to confirm the account.');
      return keep(j);
    });
  }

  function signIn(email, password) {
    return authPost('/auth/v1/token?grant_type=password', { email: email, password: password }).then(keep);
  }

  function refresh() {
    var s = readSession();
    if (!s || !s.refresh_token) return Promise.reject(new Error('no session'));
    return authPost('/auth/v1/token?grant_type=refresh_token', { refresh_token: s.refresh_token }).then(keep);
  }

  function signOut() {
    var s = readSession();
    writeSession(null);
    if (!s || !s.access_token) return Promise.resolve();
    return fetch(CFG.supabase + '/auth/v1/logout', {
      method: 'POST',
      headers: { apikey: CFG.key, authorization: 'Bearer ' + s.access_token }
    }).catch(function () { /* offline sign-out still signs out here */ });
  }

  function rpcOnce(method, args) {
    var s = session();
    if (!s) return Promise.reject(new Error('not signed in'));
    return fetch(CFG.url + '/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: CFG.key, authorization: 'Bearer ' + s.access_token },
      body: JSON.stringify({ method: method, args: args || {} })
    }).then(function (r) {
      return r.text().then(function (t) {
        var j = {};
        try { j = JSON.parse(t); } catch (e) { j = {}; }
        if (r.status === 401) throw new Error('unauthorized');
        if (!r.ok || j.ok === false) throw new Error(j.error || ('http ' + r.status));
        return j.result;
      });
    });
  }
  /* renew first when the token is old, and renew-and-retry once if the server says no */
  function rpc(method, args) {
    return fresh().then(function () { return rpcOnce(method, args); })
      .catch(function (e) {
        if (String(e && e.message) !== 'unauthorized') throw e;
        return refresh().then(function () { return rpcOnce(method, args); });
      });
  }

  /* Rows she deleted. A pull that runs before the server has heard the delete must not
     bring the row back, so the id stays here until the server confirms it. */
  var DKEY = 'achievex.deleted.v1';
  function deletedList() {
    try { return JSON.parse(root.localStorage.getItem(DKEY) || '[]'); } catch (e) { return []; }
  }
  function setDeletedList(l) {
    try { root.localStorage.setItem(DKEY, JSON.stringify(l)); } catch (e) { /* full */ }
  }
  function markDeleted(entity, id) {
    var l = deletedList(), i;
    for (i = 0; i < l.length; i++) { if (l[i].entity === entity && l[i].id === id) return; }
    l.push({ entity: entity, id: id, at: Date.now() });
    setDeletedList(l);
  }
  function isDeleted(entity, id) {
    var l = deletedList(), i;
    for (i = 0; i < l.length; i++) { if (l[i].entity === entity && l[i].id === id) return true; }
    return false;
  }
  function dropDeleted(ids) {
    setDeletedList(deletedList().filter(function (x) { return !ids[x.id]; }));
  }

  /* what the device did while offline waits here until it can be pushed */
  function queue() {
    try { return JSON.parse(root.localStorage.getItem(QKEY) || '[]'); } catch (e) { return []; }
  }
  function setQueue(q) {
    try { root.localStorage.setItem(QKEY, JSON.stringify(q)); } catch (e) { /* full */ }
  }
  function push(items) {
    if (!items || !items.length) return Promise.resolve();
    items.forEach(function (it) {
      if (it.op === 'delete' && it.id) markDeleted(it.entity, it.id);
    });
    setQueue(queue().concat(items));
    return flush();
  }
  function flush() {
    var q = queue();
    if (!q.length || !signedIn()) return Promise.resolve();
    return rpc('syncPush', { items: q }).then(function (res) {
      var results = (res && res.results) || [], bad = {}, gone = {};
      results.forEach(function (r) {
        if (!r.ok) bad[r.id] = 1;
        else if (r.op === 'delete') gone[r.id] = 1;
      });
      /* what the server refused stays queued; the tombstone stays either way, because the
         other installed copy of this app would happily push the row back up again */
      setQueue(q.filter(function (it) { return bad[it.id]; }));
    }).catch(function () { /* stay queued */ });
  }
  function pull() { return signedIn() ? rpc('syncPull', {}) : Promise.resolve(null); }

  /* a request that never settles must not leave the screen waiting */
  function withTimeout(p, ms) {
    return Promise.race([
      p,
      new Promise(function (_, reject) { setTimeout(function () { reject(new Error('timeout')); }, ms || 8000); })
    ]);
  }

  root.AchieveXCloud = {
    ready: ready, config: cfg, session: session, signedIn: signedIn,
    signUp: signUp, signIn: signIn, signOut: signOut, refresh: refresh, fresh: fresh, stale: stale,
    rpc: rpc, push: push, flush: flush, pull: pull, queued: queue, withTimeout: withTimeout,
    deleted: deletedList, markDeleted: markDeleted, isDeleted: isDeleted, dropDeleted: dropDeleted
  };
}(typeof self !== 'undefined' ? self : this));
