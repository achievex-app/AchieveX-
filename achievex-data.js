/* The data layer for her prototype, kept separate from the screens.
   It stores on the device today; the same calls are where her database plugs in.
   Row shapes are hers: task {n,c,h,d,i}, place {n,ad,x,y,ic,r,t}. */
(function (root) {
  'use strict';

  var KEY = 'achievex.state.v1';
  var mem = null;

  function ls() {
    try { if (root.localStorage) return root.localStorage; } catch (e) { /* private mode */ }
    return null;
  }
  function raw() { var s = ls(); return s ? s.getItem(KEY) : mem; }
  function put(v) { var s = ls(); if (s) s.setItem(KEY, v); else mem = v; }

  function uuid() {
    var b = '';
    for (var i = 0; i < 32; i++) b += Math.floor(Math.random() * 16).toString(16);
    return b.slice(0, 8) + '-' + b.slice(8, 12) + '-4' + b.slice(13, 16) + '-a' + b.slice(17, 20) + '-' + b.slice(20, 32);
  }

  function blank() { return { tasks: [], places: [], sessions: [], settings: null, rhythm: null }; }

  function read() {
    var r = raw();
    if (!r) return blank();
    try {
      var o = JSON.parse(r);
      if (!o || typeof o !== 'object') return blank();
      var b = blank();
      for (var k in b) if (!(k in o)) o[k] = b[k];
      return o;
    } catch (e) { return blank(); }
  }

  function write(o) { put(JSON.stringify(o)); }

  function cleanTask(t) {
    var o = {};
    ['n', 'c', 'h', 'd', 'i', 'fs', 'done', 'at', 'en'].forEach(function (k) { if (t[k] !== undefined) o[k] = t[k]; });
    o.id = t.id || uuid();
    o.created_at = t.created_at || new Date().toISOString();
    return o;
  }

  function cleanPlace(p) {
    return {
      id: p.id || uuid(),
      n: p.n, ad: p.ad, x: p.x, y: p.y, ic: p.ic, r: p.r,
      lat: p.lat === undefined ? null : p.lat,
      lon: p.lon === undefined ? null : p.lon,
      t: (p.t || []).map(function (x) {
        return { n: x.n, d: x.d || 0, ref_id: x.ref ? x.ref.id : (x.ref_id || null) };
      })
    };
  }

  /* read the whole app state and rebuild the links her screens expect:
     a task's place link (t.pl index + t.pt entry) and a place's task refs. */
  function load() {
    var st = read();
    var tasks = st.tasks.map(function (t) { return Object.assign({}, t); });
    var places = st.places.map(function (p) {
      var q = Object.assign({}, p);
      q.t = (p.t || []).map(function (x) { return { n: x.n, d: x.d || 0, ref_id: x.ref_id }; });
      return q;
    });
    places.forEach(function (p) {
      p.t.forEach(function (x) {
        x.ref = tasks.filter(function (t) { return t.id === x.ref_id; })[0] || null;
      });
    });
    tasks.forEach(function (t) {
      if (!t.plid) return;
      var idx = -1;
      places.forEach(function (p, k) { if (p.id === t.plid) idx = k; });
      if (idx < 0) return;
      t.pl = idx;
      places[idx].t.forEach(function (x) { if (x.ref === t) t.pt = x; });
      /* a row that came down from the server has no entry in the place yet: put it back,
         so the place shows its tasks and knows how many are waiting */
      if (!t.pt) {
        var row = { n: t.n, d: t.done ? 1 : 0, ref_id: t.id, ref: t };
        places[idx].t.push(row);
        t.pt = row;
      }
    });
    return { tasks: tasks, places: places, sessions: st.sessions || [], settings: st.settings, rhythm: st.rhythm };
  }

  /* write her whole in-memory state back, then hand back the reloaded copy */
  function saveAll(T, PL, extra) {
    var st = read();
    var tasks = (T || []).map(function (t) {
      var o = cleanTask(t);
      t.id = o.id;
      t.created_at = o.created_at;
      if (t.pl !== undefined && t.pl !== null && t.pl >= 0 && PL && PL[t.pl]) o.plid = PL[t.pl].id;
      /* a row that came down from the server carries the place id without an index yet */
      else if (t.plid) o.plid = t.plid;
      return o;
    });
    var places = (PL || []).map(function (p) {
      var o = cleanPlace(p);
      p.id = o.id;
      return o;
    });
    var next = {
      tasks: tasks,
      places: places,
      sessions: (extra && extra.sessions) || st.sessions || [],
      settings: (extra && extra.settings !== undefined) ? extra.settings : st.settings,
      rhythm: (extra && extra.rhythm !== undefined) ? extra.rhythm : st.rhythm
    };
    write(next);
    return load();
  }

  function saveState(extra) {
    var st = read();
    if (extra && extra.sessions !== undefined) st.sessions = extra.sessions;
    if (extra && extra.settings !== undefined) st.settings = extra.settings;
    if (extra && extra.rhythm !== undefined) st.rhythm = extra.rhythm;
    write(st);
    return st;
  }

  function addSession(row) {
    var st = read();
    st.sessions.push(Object.assign({ id: uuid(), at: new Date().toISOString() }, row));
    write(st);
    return st.sessions;
  }

  /* the same finished session can be reported twice (the page saw the timer end, and the
     next open finds the saved end time): the id decides, so it is counted once */
  function addSessionOnce(row) {
    var st = read();
    if (row && row.id) {
      for (var i = 0; i < st.sessions.length; i++) if (st.sessions[i].id === row.id) return st.sessions;
    }
    st.sessions.push(Object.assign({ id: uuid(), at: new Date().toISOString() }, row));
    write(st);
    return st.sessions;
  }

  function newId() { return uuid(); }
  function hasAny() { var st = read(); return !!(st.tasks.length || st.places.length || st.sessions.length); }
  function clear() { write(blank()); }

  root.AchieveXData = {
    load: load, saveAll: saveAll, saveState: saveState, addSession: addSession, addSessionOnce: addSessionOnce,
    newId: newId, hasAny: hasAny, clear: clear, _key: KEY
  };
}(typeof self !== 'undefined' ? self : this));
