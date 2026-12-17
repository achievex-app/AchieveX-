/* A real map picker inside her place sheet. Tiles from OpenStreetMap, the pin is a real
   latitude and longitude, and the circle is her radius at this latitude. */
(function (root) {
  'use strict';

  var TILE = 'https://tile.openstreetmap.org/';
  var Z = 15;
  var state = null;

  function mpp(lat) { return 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, Z); }
  function toWorld(lat, lon) {
    var s = Math.sin(lat * Math.PI / 180);
    return {
      x: (lon + 180) / 360 * Math.pow(2, Z) * 256,
      y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * Math.pow(2, Z) * 256
    };
  }
  function toLatLon(x, y) {
    var n = Math.PI - 2 * Math.PI * y / (Math.pow(2, Z) * 256);
    return {
      lat: 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))),
      lon: x / (Math.pow(2, Z) * 256) * 360 - 180
    };
  }

  function draw() {
    var st = state;
    if (!st) return;
    var w = st.box.clientWidth, h = st.box.clientHeight;
    var c = toWorld(st.center.lat, st.center.lon);
    var left = c.x - w / 2, top = c.y - h / 2;
    var tx = Math.floor(left / 256), ty = Math.floor(top / 256);
    var html = '';
    for (var dx = -1; dx <= Math.ceil(w / 256); dx++) {
      for (var dy = -1; dy <= Math.ceil(h / 256); dy++) {
        var x = tx + dx, y = ty + dy;
        var max = Math.pow(2, Z);
        if (y < 0 || y >= max) continue;
        var xx = ((x % max) + max) % max;
        html += '<img src="' + TILE + Z + '/' + xx + '/' + y + '.png" style="position:absolute;left:' +
          (x * 256 - left) + 'px;top:' + (y * 256 - top) + 'px;width:256px;height:256px;pointer-events:none" alt="">';
      }
    }
    st.tiles.innerHTML = html;

    var p = toWorld(st.pin.lat, st.pin.lon);
    var px = p.x - left, py = p.y - top;
    st.pinEl.style.left = px + 'px';
    st.pinEl.style.top = py + 'px';
    st.pinEl.style.transform = 'translate(-50%,-100%)';
    var d = 2 * (st.radius() || 300) / mpp(st.pin.lat);
    st.ring.style.left = px + 'px';
    st.ring.style.top = py + 'px';
    st.ring.style.width = d + 'px';
    st.ring.style.height = d + 'px';
    st.ring.style.transform = 'translate(-50%,-50%)';
  }

  function pickAt(clientX, clientY) {
    var st = state;
    var r = st.box.getBoundingClientRect();
    var c = toWorld(st.center.lat, st.center.lon);
    var left = c.x - r.width / 2, top = c.y - r.height / 2;
    var ll = toLatLon(left + (clientX - r.left), top + (clientY - r.top));
    st.pin = ll;
    draw();
    if (st.onPick) st.onPick(ll.lat, ll.lon, null);
  }

  var seq = 0;
  function geocode(q, cb) {
    var id = 'geo' + (++seq);
    root.__geoWait = root.__geoWait || {};
    root.__geoWait[id] = cb;
    if (root.AchievexNative && root.AchievexNative.geocode) {
      root.AchievexNative.geocode(q, id);
    } else {
      cb([]);
    }
  }
  root.__geoResult = function (id, payload) {
    var cb = (root.__geoWait || {})[id];
    if (!cb) return;
    delete root.__geoWait[id];
    cb(Array.isArray(payload) ? payload : []);
  };

  /* Photon (photon.komoot.io): a search built for typing, multilingual, biased to a position.
     Through the app when it is there, which also names the app in the request, and straight
     from the page when the page runs in a browser. One request at a time. */
  var PHOTON = 'https://photon.komoot.io/api/?';
  var nomSeq = 0, nomWait = {}, nomChain = Promise.resolve(), nomLast = 0;

  /* Photon accepts only these result languages; anything else is left out and it answers
     with the local names, which for Egypt are the Arabic ones. */
  function uiLang() {
    var l = String((root.navigator && (root.navigator.language || root.navigator.userLanguage)) || '').toLowerCase().split('-')[0];
    return ['de', 'en', 'fr'].indexOf(l) >= 0 ? l : '';
  }

  root.__nomResult = function (id, payload) {
    var cb = nomWait[id];
    if (!cb) return;
    delete nomWait[id];
    cb(payload);
  };

  function tidy(j) {
    var feats = (j && j.features) || [];
    var seen = {};
    return feats.map(function (f) {
      var p = f.properties || {}, c = (f.geometry && f.geometry.coordinates) || [];
      var name = String(p.name || p.street || '');
      var line = [name, p.city || p.district || p.state, p.country].filter(function (x) { return !!x; }).join(', ');
      return { name: name, label: line || name, lat: parseFloat(c[1]), lon: parseFloat(c[0]) };
    }).filter(function (r) {
      if (!isFinite(r.lat) || !isFinite(r.lon) || !r.name) return false;
      /* the same name twice is one line in her list */
      if (seen[r.label]) return false;
      seen[r.label] = 1;
      return true;
    });
  }

  /* Arabic letters carry small marks and two spellings of the same letter, and a search
     for a full name should not lose to a street that shares one of its words. */
  function norm(s) {
    return String(s || '').toLowerCase()
      .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
      .replace(/[\u0623\u0625\u0622]/g, '\u0627')
      .replace(/\u0649/g, '\u064A')
      .replace(/\u0629/g, '\u0647');
  }

  function coverage(name, toks) {
    var n = norm(name), hit = 0;
    for (var i = 0; i < toks.length; i++) {
      if (n.indexOf(toks[i]) >= 0) hit++;
    }
    return toks.length ? hit / toks.length : 0;
  }

  /* the one result that matches more of the words she typed goes to the top; everything
     else keeps the order the service gave it */
  function preferName(list, q) {
    var toks = norm(q).split(/[\s,]+/).filter(function (t) { return t.length > 1; });
    if (toks.length < 1 || list.length < 2) return list;
    var best = -1, bestC = coverage(list[0].name, toks);
    for (var i = 1; i < list.length; i++) {
      var c = coverage(list[i].name, toks);
      if (c > bestC) { bestC = c; best = i; }
    }
    if (best < 0) return list;
    var out = list.slice();
    out.unshift(out.splice(best, 1)[0]);
    return out;
  }

  function nominate(q, here, cb) {
    var id = 'nom' + (++nomSeq), done = false;
    var finish = function (raw) {
      if (done) return;
      done = true;
      delete nomWait[id];
      cb(tidy(raw));
    };
    nomWait[id] = finish;
    var lat = here && isFinite(here.lat) ? here.lat : null;
    var lon = here && isFinite(here.lon) ? here.lon : null;
    var lang = uiLang();
    var n = root.AchievexNative;
    if (n && n.searchPlace) {
      /* the app answers even when the network is down; this is only a safety net */
      setTimeout(function () { finish(null); }, 12000);
      n.searchPlace(q, lat === null ? '' : String(lat), lon === null ? '' : String(lon), lang, id);
      return;
    }
    var url = PHOTON + 'q=' + encodeURIComponent(q) + '&limit=12&zoom=16' +
      (lat === null ? '' : '&lat=' + lat + '&lon=' + lon) + (lang ? '&lang=' + lang : '');
    nomChain = nomChain.then(function () {
      var gap = 1100 - (Date.now() - nomLast);
      return new Promise(function (res) { setTimeout(res, gap > 0 ? gap : 0); });
    }).then(function () {
      nomLast = Date.now();
      return fetch(url)
        .then(function (r) { return r.json(); })
        .then(function (j) { finish(j); })
        .catch(function () { finish(null); });
    });
  }

  function mount(box, pinEl, ring, opts) {
    if (!box || !pinEl || !ring) return;
    opts = opts || {};
    box.innerHTML = '';
    box.style.touchAction = 'none';
    var tiles = root.document.createElement('div');
    tiles.style.cssText = 'position:absolute;inset:0;overflow:hidden';
    box.appendChild(tiles);
    ring.style.position = 'absolute';
    ring.style.pointerEvents = 'none';
    box.appendChild(ring);
    box.appendChild(pinEl);

    var start = opts.start || null;
    state = {
      box: box, tiles: tiles, pinEl: pinEl, ring: ring,
      center: start || { lat: 30.0444, lon: 31.2357 },
      pin: start || { lat: 30.0444, lon: 31.2357 },
      home: null,
      radius: opts.radius || function () { return 300; },
      onPick: opts.onPick
    };

    var drag = null;
    box.addEventListener('pointerdown', function (e) {
      drag = { x: e.clientX, y: e.clientY, moved: 0, cx: state.center.lat, cl: state.center.lon };
      try { box.setPointerCapture(e.pointerId); } catch (x) { /* old webview */ }
    });
    box.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved = Math.max(drag.moved, Math.abs(dx) + Math.abs(dy));
      var c = toWorld(drag.cx, drag.cl);
      var ll = toLatLon(c.x - dx, c.y - dy);
      state.center = ll;
      draw();
    });
    box.addEventListener('pointerup', function (e) {
      var wasDrag = drag && drag.moved > 8;
      drag = null;
      if (!wasDrag) pickAt(e.clientX, e.clientY);
    });

    /* her own position, once, so the map opens where she is */
    if (opts.current && root.navigator && root.navigator.geolocation) {
      root.navigator.geolocation.getCurrentPosition(function (p) {
        if (!state) return;
        state.center = { lat: p.coords.latitude, lon: p.coords.longitude };
        state.pin = state.center;
        state.home = state.center;
        draw();
        if (state.onPick) state.onPick(state.pin.lat, state.pin.lon, null);
      }, function () { /* keep the default view */ }, { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 });
    }

    /* search: her own field in the sheet, resolved by the phone's own geocoder */
    var search = root.document.getElementById('npq');
    var list = root.document.createElement('div');
    list.id = 'npres';
    list.style.cssText = 'margin-top:8px';
    box.parentNode.insertBefore(list, box.nextSibling);

    var searchSeq = 0, searchTimer = 0;

    function show(res, q) {
      /* one clear match: move the map and the pin there straight away */
      if (res.length === 1) {
          var only = res[0];
          state.center = { lat: only.lat, lon: only.lon };
          state.pin = { lat: only.lat, lon: only.lon };
          draw();
          if (state.onPick) state.onPick(only.lat, only.lon, only.label);
          list.innerHTML = '<p style="color:var(--m);font-size:13px;margin:6px 2px">' +
            String(only.label || q) + '</p>';
          return;
        }
        list.innerHTML = res.map(function (r, i) {
          return '<div data-r="' + i + '" style="display:flex;align-items:center;gap:10px;padding:9px 2px;border-bottom:1px solid #eceaf4;cursor:pointer">' +
            '<div style="width:30px;height:30px;border-radius:50%;background:#e3f7ee;display:flex;align-items:center;justify-content:center;flex:none">' +
            '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="#2d2a55" stroke-width="2.4"><path d="M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 0 1 13 0c0 5.2-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/></svg></div>' +
            '<small style="font-size:13px;color:var(--n);font-weight:600">' + String(r.label || q) + '</small></div>';
        }).join('');
        Array.prototype.forEach.call(list.querySelectorAll('[data-r]'), function (el) {
          el.addEventListener('click', function () {
            var r = res[+el.getAttribute('data-r')];
            state.center = { lat: r.lat, lon: r.lon };
            state.pin = { lat: r.lat, lon: r.lon };
            draw();
            if (state.onPick) state.onPick(r.lat, r.lon, r.label);
            list.innerHTML = '';
          });
        });
    }

    function runSearch() {
      var q = search ? String(search.value || '').trim() : '';
      if (q.length < 2) { list.innerHTML = ''; return; }
      var mine = ++searchSeq;
      var here = state.home || root.__lastFix || state.center || null;
      list.innerHTML = '<p style="color:var(--m);font-size:13px;margin:6px 2px">Looking…</p>';
      nominate(q, here, function (res) {
        if (mine !== searchSeq) return;
        if (res.length) {
          show(preferName(res, q), q);
          return;
        }
        /* the map service found nothing: ask the phone's own geocoder */
        geocode(q, function (res2) {
          if (mine !== searchSeq) return;
          if (!res2 || !res2.length) {
            list.innerHTML = '<p style="color:#d0584c;font-size:13px;margin:6px 2px">Nothing found for that name.</p>';
            return;
          }
          show(res2, q);
        });
      });
    }

    if (search) {
      /* she should not have to press anything: search as she types, a short pause between */
      search.addEventListener('input', function () {
        clearTimeout(searchTimer);
        var v = String(search.value || '').trim();
        if (v.length < 2) { searchSeq++; list.innerHTML = ''; return; }
        searchTimer = setTimeout(runSearch, 600);
      });
      search.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); clearTimeout(searchTimer); runSearch(); }
      });
    }
    var credit = root.document.createElement('p');
    credit.style.cssText = 'color:var(--m);font-size:11px;margin:6px 2px 0';
    credit.textContent = 'Map and search © OpenStreetMap · search by Photon';
    box.parentNode.insertBefore(credit, list.nextSibling);

    setTimeout(draw, 30);
    return { redraw: draw, setPin: function (lat, lon) { state.pin = { lat: lat, lon: lon }; draw(); } };
  }

  root.AchieveXMap = { mount: mount };
}(typeof self !== 'undefined' ? self : this));
