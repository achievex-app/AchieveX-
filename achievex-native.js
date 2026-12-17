/* The bridge to the few things a web page cannot do on Android:
   alarms that fire when the app is closed, and the notification state. */
(function (root) {
  'use strict';

  function N() { return root.AchievexNative || null; }

  function available() { return !!N(); }

  function state(cb) {
    var n = N();
    if (n && n.notifState) return cb(n.notifState());
    if (root.Notification && root.Notification.permission) {
      var p = root.Notification.permission;
      return cb(p === 'granted' ? 'granted' : p === 'denied' ? 'denied' : 'prompt');
    }
    cb('web');
  }

  function ask() {
    var n = N();
    if (n && n.askNotif) { n.askNotif(); return; }
    if (root.Notification && root.Notification.requestPermission) root.Notification.requestPermission();
  }

  function exact() {
    var n = N();
    return n && n.exactState ? n.exactState() : 'web';
  }

  /* type is 'task', 'rhythm', 'session' or 'ai': it decides the channel, the colour and the
     icon of the card Android draws. actions adds Start break / Snooze / Done to a session. */
  function set(key, at, title, body, type, actions) {
    var n = N();
    if (n && n.setReminder) return n.setReminder(String(type || 'task'), key, at, title, body, !!actions);
    return 'web';
  }

  /* a notification now, while the page is open */
  function notify(type, title, body, key, actions, quiet) {
    var n = N();
    if (!n) return;
    if (quiet && n.notifyQuiet) {
      n.notifyQuiet(String(type || 'task'), String(title || ''), String(body || ''),
        String(key || ''), !!actions);
      return;
    }
    if (n.notify) n.notify(String(type || 'task'), String(title || ''), String(body || ''),
      String(key || ''), !!actions);
  }

  /* a button pressed on a notification, waiting for the page to be on screen */
  function takeAction() {
    var n = N();
    if (n && n.takeAction) {
      try { return String(n.takeAction() || ''); } catch (e) { return ''; }
    }
    return '';
  }

  function cancel(key) {
    var n = N();
    if (n && n.cancelReminder) n.cancelReminder(key);
  }

  function atTime(hhmm, dayOffset) {
    var p = String(hhmm || '09:00').split(':');
    var d = new Date();
    d.setDate(d.getDate() + (dayOffset || 0));
    d.setHours(parseInt(p[0], 10) || 0, parseInt(p[1], 10) || 0, 0, 0);
    return d.getTime();
  }

  function nextAt(hhmm) {
    var t = atTime(hhmm, 0);
    if (t <= Date.now()) t = atTime(hhmm, 1);
    return t;
  }

  function nextSundayEvening() {
    var d = new Date();
    d.setHours(18, 0, 0, 0);
    var add = (7 - d.getDay()) % 7;
    if (add === 0 && d.getTime() <= Date.now()) add = 7;
    d.setDate(d.getDate() + add);
    return d.getTime();
  }


  /* ---- the times she agreed with the assistant ---- */
  var AKEY = 'achievex.alarms.v1';

  function mins(hhmm) {
    var p = String(hhmm || '0:0').split(':');
    return (parseInt(p[0], 10) || 0) * 60 + (parseInt(p[1], 10) || 0);
  }

  function armed() {
    try { return JSON.parse(root.localStorage.getItem(AKEY) || '{}'); } catch (e) { return {}; }
  }

  function keep(o) {
    try { root.localStorage.setItem(AKEY, JSON.stringify(o)); } catch (e) { /* private mode */ }
  }

  /* one alarm at the start of a task and one when its time is up. Only what is still
     open and still ahead is armed; anything else is cancelled by key, so a task marked
     done, deleted or moved cannot fire later. */
  function taskAlarms(ST, T) {
    var ar = /arab/i.test(String((ST && ST.lang) || ''));
    var have = armed(), want = {}, now = Date.now();
    var midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    (T || []).forEach(function (t) {
      if (!t || t.c !== 'today' || t.done || !t.at || !t.id) return;
      var s = mins(t.at), e = t.en ? mins(t.en) : s + Math.round((parseFloat(t.h) || 0.75) * 60);
      var sAt = midnight.getTime() + s * 60000, eAt = midnight.getTime() + e * 60000;
      if (sAt > now + 20000) {
        want['task-' + t.id + '-s'] = { at: sAt, type: 'task',
          title: ar ? 'وقت «' + t.n + '»' : 'Time for "' + t.n + '"',
          body: ar ? 'ابدئي دلوقتي، وأنا معاكي خطوة بخطوة.' : 'Start now. I am with you, one step at a time.' };
      }
      if (eAt > now + 20000) {
        want['task-' + t.id + '-e'] = { at: eAt, type: 'task',
          title: ar ? 'خلص وقت «' + t.n + '»؟' : 'Is it time up for "' + t.n + '"?',
          body: ar ? 'لو خلصتيها علّمي عليها، ولو لسه كمّلي شوية — إنت أقرب مما تتخيلي 👏'
                   : 'Tick it off if you are done. If not, a little more. You are closer than you think.' };
      }
    });
    Object.keys(have).forEach(function (k) {
      if (!want[k]) { cancel(k); delete have[k]; }
    });
    Object.keys(want).forEach(function (k) {
      if (have[k] !== want[k].at) {
        set(k, want[k].at, want[k].title, want[k].body, want[k].type || 'task', false);
        have[k] = want[k].at;
      }
    });
    keep(have);
  }

  /* her task is finished: nothing of its own may ring again */
  function cancelTask(t) {
    if (!t || !t.id) return;
    var have = armed();
    ['task-' + t.id + '-s', 'task-' + t.id + '-e'].forEach(function (k) { cancel(k); delete have[k]; });
    keep(have);
  }

  /* arm exactly the reminders her settings describe */
  function sync(ST, T) {
    if (!ST || !ST.t) return;
    /* a task tied to a place is reminded by arriving at that place, never by the clock */
    var open = (T || []).filter(function (t) {
      return t.c === 'today' && !t.done && t.pl === undefined && t.plid === undefined;
    });
    if (ST.t.tr && open.length) {
      set('task-day', nextAt(ST.day), 'Tasks due today',
        open.length + (open.length === 1 ? ' task is waiting for you today' : ' tasks are waiting for you today'),
        'task', false);
    } else cancel('task-day');
    if (ST.t.rh) set('rhythm-day', nextAt(ST.rh), 'Rhythm', 'How did your day go?', 'rhythm', false);
    else cancel('rhythm-day');
    taskAlarms(ST, T);
    if (ST.t.ws) set('weekly', nextSundayEvening(), 'Rhythm', 'Your weekly summary is ready', 'rhythm', false);
    else cancel('weekly');
  }

  /* the alarm is armed once, for the moment the session actually ends */
  function breakAlert(minutes, breakMin, at) {
    set('break', at || (Date.now() + minutes * 60 * 1000), 'Session complete',
      minutes + ' min focused. Take a ' + (breakMin || 5) + ' min break.', 'session', true);
  }

  /* and the end of the break gets its own alarm, so a break cannot run on unheard */
  function breakEnd(breakMin, at) {
    set('breakend', at || (Date.now() + (breakMin || 5) * 60 * 1000), 'Break over',
      'Your break is over. Ready for the next session?', 'session', false);
  }

  /* When the arrival note is on her Places screen, leave the page enough room at the
     bottom so the last control never sits under the floating button. Spacing only. */
  function keepClear() {
    var bd = document.querySelector('.s.on .bd');
    if (!bd) return;
    var has = !!document.querySelector('#bgnote');
    var want = has ? '170px' : '';
    if (bd.style.paddingBottom !== want) bd.style.paddingBottom = want;
  }
  if (root.document) {
    root.document.addEventListener('DOMContentLoaded', keepClear);
    root.setInterval(keepClear, 400);
  }

  root.AchieveXReminders = {
    available: available, state: state, ask: ask, exact: exact,
    set: set, cancel: cancel, sync: sync, breakAlert: breakAlert, breakEnd: breakEnd, cancelTask: cancelTask,
    notify: notify, takeAction: takeAction
  };
}(typeof self !== 'undefined' ? self : this));
