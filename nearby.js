/*!
 * nearby.js — v1.4 "📍 내 주변 가장 가까운 3곳 찾기"
 * · v1.4: 전국 30,594곳 중 14,032곳(45.9%)에 지자체 공공데이터 전화번호(KOGL-1/제한없음, KOGL-4 제외) 탑재
 *   → phone 보유 카드는 고대비 '전화 걸기'(tel:) SVG 버튼 + '전화 있는 곳만' 필터 칩(기본 전체) 제공
 * · 전국 공공데이터 정적 JSON(data/geo/)을 시·도 샤드 단위로만 불러옵니다(유료 지도 API 없이 브라우저 내부 계산).
 * · 위치 좌표(GPS)는 이 브라우저 안에서 Haversine 직선거리 계산에만 쓰이며 서버로 전송·저장하지 않습니다.
 * · 결과는 거리순 Top 3(+ '3곳 더 보기' 1회)만 표시합니다.
 * · data/config.js 의 PARTNERS_LOCAL 배열에 정식 입점 업체가 들어오면 '정식 입점' 배지 + 우선 정렬됩니다(현재 빈 배열).
 */
(function () {
  'use strict';

  var NB = {
    dataset: 'care',
    indexFile: 'index_care.json',
    singleFile: '',
    phoneDefaultOnly: false,
    btnPrimarySm: 'btn btn-primary btn-sm',
    btnAltSm: 'btn btn-ghost btn-sm',
    portalUrl: 'https://www.longtermcare.or.kr/npbs/r/a/201/selectLtcoSrch.web?menuId=npe0000000650',
    portalLabel: '장기요양기관 상세 검색',
    mapLabel: '🗺️ 네이버지도 검색'
  };
  var GEO = 'data/geo/';
  var CFG = window.YOYANGMATE_CONFIG || {};
  var R_EARTH = 6371.0088;
  /* v1.3.1: 어두운 📞 컬러 이모지 대신 인라인 SVG 전화 아이콘(currentColor — 라이트=흰색) */
  var TEL_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" focusable="false"><path d="M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z"/></svg>';

  var state = {
    index: null,
    cache: {},
    candidates: [],
    mode: null,
    origin: null,
    shown: 3,
    phoneOnly: NB.phoneDefaultOnly,
    typeFilter: 'all'
  };
  var indexPromise = null;

  /* ---------------- 기본 도우미 ---------------- */
  function byId(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function rad(d) { return d * Math.PI / 180; }

  function haversine(lat1, lng1, lat2, lng2) {
    var dp = rad(lat2 - lat1), dl = rad(lng2 - lng1);
    var a = Math.sin(dp / 2) * Math.sin(dp / 2) +
            Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return 2 * R_EARTH * Math.asin(Math.sqrt(a));
  }

  function toObj(fields, arr) {
    var o = {};
    for (var i = 0; i < fields.length; i++) o[fields[i]] = arr[i];
    return o;
  }

  function track(name, params) {
    try {
      if (typeof window.gtag === 'function') window.gtag('event', name, params || {});
    } catch (e) {}
  }

  function setStatus(msg) {
    var el = byId('nearby-status');
    if (el) el.textContent = msg || '';
  }

  /* ---------------- 데이터 로드 ---------------- */
  function fillSido(idx) {
    var sel = byId('nearby-sido');
    if (!sel || sel.getAttribute('data-filled') === '1') return;
    var keys = idx.sidoKeys || {};
    Object.keys(keys).forEach(function (sido) {
      var o = document.createElement('option');
      o.value = sido;
      o.textContent = sido;
      sel.appendChild(o);
    });
    sel.setAttribute('data-filled', '1');
  }

  function loadIndex() {
    if (state.index) return Promise.resolve(state.index);
    if (indexPromise) return indexPromise;
    indexPromise = fetch(GEO + NB.indexFile, { cache: 'force-cache' }).then(function (res) {
      if (!res.ok) throw new Error('index');
      return res.json();
    }).then(function (j) {
      state.index = j;
      fillSido(j);
      return j;
    }).catch(function (e) {
      indexPromise = null;
      throw e;
    });
    return indexPromise;
  }

  function loadShard(file) {
    if (state.cache[file]) return Promise.resolve(state.cache[file]);
    return fetch(GEO + file, { cache: 'force-cache' }).then(function (res) {
      if (!res.ok) throw new Error('shard');
      return res.json();
    }).then(function (j) {
      state.cache[file] = j;
      return j;
    });
  }

  /* ---------------- 분야별 규칙 ---------------- */
  function partnerFor(r) {
    var list = (CFG && CFG.PARTNERS_LOCAL) || [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i] || {};
      if (p.code && r.code && p.code === r.code) return p;
      if (p.name && r.name && p.name === r.name) return p;
      if (p.match && r.name && String(r.name).indexOf(p.match) >= 0) return p;
    }
    return null;
  }

  function tagsFor(r) {
    var tags = [];
    var types = r.types || [];
    for (var i = 0; i < types.length; i++) tags.push(types[i]);
    if (r.cap) tags.push('정원 ' + r.cap + '명');
    if (r.dem && r.dem.length) tags.push('치매관련급여');
    return tags;
  }

  function matchType(r) {
    var f = state.typeFilter;
    if (!f || f === 'all') return true;
    var types = r.types || [];
    if (f === '치매전담') {
      for (var i = 0; i < types.length; i++) {
        if (String(types[i]).indexOf('치매전담') >= 0) return true;
      }
      return false;
    }
    return types.indexOf(f) >= 0;
  }

  function noteFor(r) {
    if (phoneOk(r)) return '';
    return '전화번호는 공식 검색·네이버지도에서 확인';
  }

  function phoneOk(r) {
    return !!(r.phone && /\d/.test(String(r.phone)));
  }

  function haystack(r) {
    var parts = [r.name, r.addr, r.sgg, r.dong, (r.types || []).join(' '), (r.offices || []).join(' ')];
    var tl = state.index && state.index.typeLabels;
    if (tl && r.type != null) parts.push(tl[String(r.type)] || '');
    return parts.join(' ').toLowerCase();
  }

  function typeLabel(r) {
    var tl = state.index && state.index.typeLabels;
    if (tl && r.type != null) return tl[String(r.type)] || '';
    return '';
  }

  function distText(d, acc, mode) {
    var km = Math.max(0.1, d).toFixed(1);
    if (acc === 'exact') {
      return mode === 'gps' ? ('직선 ' + km + 'km') : ('시·도 중심에서 직선 ' + km + 'km');
    }
    if (mode === 'gps') return '약 ' + km + 'km · 행정구역 중심 기준';
    return '시·도 중심에서 약 ' + km + 'km · 행정구역 중심 기준';
  }

  function phoneHref(p) {
    var first = String(p == null ? '' : p).split('~')[0];
    var digits = first.replace(/[^0-9+]/g, '');
    return digits.length >= 7 ? ('tel:' + digits) : '';
  }

  function mapHref(r) {
    return 'https://map.naver.com/p/search/' + encodeURIComponent((r.name || '') + ' ' + (r.addr || ''));
  }

  function cmpCand(a, b) {
    var pa = a.partner ? 0 : 1, pb = b.partner ? 0 : 1;
    if (pa !== pb) return pa - pb;
    return a.d - b.d;
  }

  function currentFiltered() {
    var out = [];
    for (var i = 0; i < state.candidates.length; i++) {
      var c = state.candidates[i];
      if (!matchType(c.r)) continue;
      if (state.phoneOnly && !phoneOk(c.r)) continue;
      out.push(c);
    }
    out.sort(cmpCand);
    return out;
  }

  /* ---------------- 렌더 ---------------- */
  function cardHtml(c, rank) {
    var r = c.r;
    var p = c.partner;
    var badgeCls = p ? 'nearby-badge is-partner' : 'nearby-badge';
    var badgeTxt = p ? '정식 입점' : '공개 참고 정보 (계약 전)';
    var tags = tagsFor(r);
    var tagHtml = '';
    for (var i = 0; i < tags.length; i++) tagHtml += '<span class="nearby-tag">' + esc(tags[i]) + '</span>';
    var acts = '';
    var tel = phoneHref(r.phone);
    if (tel) {
      acts += '<a class="' + NB.btnPrimarySm + ' nearby-tel" href="' + esc(tel) + '" data-nearby-tel="1">' +
        '<span class="tel-ico" aria-hidden="true">' + TEL_SVG + '</span>전화 걸기</a>';
    }
    acts += '<a class="' + NB.btnAltSm + ' nearby-map" href="' + esc(mapHref(r)) + '" target="_blank" rel="noopener noreferrer" data-nearby-map="1">' + esc(NB.mapLabel) + '</a>';
    if (NB.portalUrl) {
      acts += '<a class="' + NB.btnAltSm + ' nearby-portal" href="' + esc(NB.portalUrl) + '" target="_blank" rel="noopener noreferrer" data-nearby-portal="1">' + esc(NB.portalLabel) + ' ↗</a>';
    }
    acts += '<button type="button" class="' + NB.btnAltSm + ' nearby-copy" data-nearby-copy="1">3질문 복사</button>';
    var note = noteFor(r);
    return '<article class="nearby-card" data-rank="' + rank + '" data-acc="' + esc(c.acc) + '" data-partner="' + (p ? '1' : '0') + '">' +
      '<div class="nearby-card-top"><span class="' + badgeCls + '">' + badgeTxt + '</span>' +
      '<span class="nearby-dist">' + esc(distText(c.d, c.acc, state.mode)) + '</span></div>' +
      '<h3 class="nearby-name">' + esc(r.name || '') + '</h3>' +
      '<p class="nearby-addr">' + esc(r.addr || '주소 정보 없음') + '</p>' +
      (tagHtml ? '<div class="nearby-tags">' + tagHtml + '</div>' : '') +
      (note ? '<p class="nearby-note">' + esc(note) + '</p>' : '') +
      '<div class="nearby-actions">' + acts + '</div>' +
      '<span class="nearby-copy-status" role="status" aria-live="polite"></span>' +
      '</article>';
  }

  function render() {
    var res = byId('nearby-result');
    if (!res) return;
    var list = currentFiltered();
    if (!list.length) {
      res.innerHTML = '<p class="nearby-empty" id="nearby-empty">조건에 맞는 곳이 없습니다. 검색어나 필터를 바꿔 보세요.</p>';
      return;
    }
    var take = list.slice(0, state.shown);
    var html = '<div class="nearby-list" id="nearby-list">';
    for (var i = 0; i < take.length; i++) html += cardHtml(take[i], i + 1);
    html += '</div>';
    html += '<p class="hint nearby-count">조건에 맞는 ' + list.length + '곳 중 가까운 순서 ' + take.length + '곳</p>';
    if (list.length > take.length) {
      html += '<div class="nearby-more-row"><button type="button" class="' + NB.btnAltSm + ' nearby-more" id="nearby-more">3곳 더 보기</button></div>';
    }
    res.innerHTML = html;
  }

  /* ---------------- 3질문 복사 (#help 재사용) ---------------- */
  function helpQuestionsText() {
    var els = document.querySelectorAll('#help .help-q .help-q-text');
    var out = [];
    for (var i = 0; i < els.length; i++) {
      var t = (els[i].textContent || '').replace(/\s+/g, ' ').trim();
      if (t) out.push((out.length + 1) + '. ' + t);
    }
    return out.join('\n');
  }

  function copyText(text, cb) {
    function fallback() {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
      } catch (e) { return false; }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { cb(true); }, function () { cb(fallback()); });
    } else {
      cb(fallback());
    }
  }

  function handleCopy(btn, card) {
    var text = helpQuestionsText();
    var status = card ? card.querySelector('.nearby-copy-status') : null;
    if (!text) {
      if (status) status.textContent = '질문을 찾지 못했습니다.';
      return;
    }
    if (!btn.getAttribute('data-label')) btn.setAttribute('data-label', btn.textContent);
    copyText(text, function (ok) {
      if (ok) {
        btn.textContent = '복사됨 ✓';
        if (status) status.textContent = '3질문을 복사했습니다.';
        window.setTimeout(function () { btn.textContent = btn.getAttribute('data-label'); }, 1600);
      } else if (status) {
        status.textContent = '복사가 차단되었어요. 아래 통화 질문 3개를 길게 눌러 직접 복사해 주세요.';
      }
    });
  }

  /* ---------------- 결과 클릭(위임) ---------------- */
  function onResultClick(ev) {
    var t = ev.target;
    if (!t || !t.closest) return;
    var card = t.closest('.nearby-card');
    var rank = card ? Number(card.getAttribute('data-rank')) : 0;
    if (t.closest('[data-nearby-tel]')) {
      track('nearby_tel_click', { rank: rank });
      return;
    }
    if (t.closest('[data-nearby-map]')) {
      track('nearby_map_click', { rank: rank });
      return;
    }
    var copyBtn = t.closest('[data-nearby-copy]');
    if (copyBtn) {
      handleCopy(copyBtn, card);
      return;
    }
    var more = t.closest('#nearby-more');
    if (more) {
      state.shown += 3;
      render();
    }
  }

  /* ---------------- GPS 최근접 검색 ---------------- */
  function onGpsClick() {
    if (!navigator.geolocation || typeof navigator.geolocation.getCurrentPosition !== 'function') {
      setStatus('이 브라우저에서는 위치 기능을 쓸 수 없어요. 아래에서 시·도를 선택해 검색해 주세요.');
      var sel0 = byId('nearby-sido');
      if (sel0) sel0.focus();
      return;
    }
    setStatus('현재 위치를 확인하는 중…');
    navigator.geolocation.getCurrentPosition(function (pos) {
      var lat = pos.coords.latitude, lng = pos.coords.longitude;
      state.origin = { lat: lat, lng: lng };
      setStatus('가까운 지역 데이터를 불러오는 중…');
      loadIndex().then(function (idx) {
        var files = [];
        if (NB.singleFile) {
          files = [NB.singleFile];
        } else {
          var centers = idx.sidoCenters || {};
          var ranked = Object.keys(centers).map(function (sido) {
            var c = centers[sido];
            return { sido: sido, d: haversine(lat, lng, c[0], c[1]) };
          }).sort(function (a, b) { return a.d - b.d; }).slice(0, 2);
          ranked.forEach(function (x) {
            var shards = idx.shards || [];
            for (var i = 0; i < shards.length; i++) {
              if (shards[i].sido === x.sido) { files.push(shards[i].file); break; }
            }
          });
        }
        return Promise.all(files.map(loadShard)).then(function (shards) {
          var cand = [];
          for (var s = 0; s < shards.length; s++) {
            var fields = shards[s].fields, items = shards[s].items;
            for (var i = 0; i < items.length; i++) {
              var r = toObj(fields, items[i]);
              if (r.lat == null || r.lng == null) continue;
              cand.push({
                r: r,
                d: haversine(lat, lng, r.lat, r.lng),
                acc: r.acc || 'bjd',
                partner: !!partnerFor(r)
              });
            }
          }
          state.mode = 'gps';
          state.candidates = cand;
          state.shown = 3;
          render();
          var n = currentFiltered().length;
          setStatus(n
            ? ('내 위치 기준 가장 가까운 ' + Math.min(3, n) + '곳을 찾았습니다. (좌표는 기기 밖으로 전송되지 않음)')
            : '조건에 맞는 곳이 없습니다. 필터를 바꿔 보세요.');
          track('nearby_gps_used', { result_count: n });
        });
      }).catch(function () {
        setStatus('목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
      });
    }, function () {
      setStatus('위치 권한이 거부되었거나 위치를 확인할 수 없어요. 아래에서 시·도를 선택해 검색해 주세요.');
      var sel = byId('nearby-sido');
      if (sel) sel.focus();
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 0 });
  }

  /* ---------------- 시·도 선택 + 검색어 폴백 ---------------- */
  function onSearchClick() {
    var sidoSel = byId('nearby-sido');
    var qInput = byId('nearby-q');
    var sido = sidoSel ? sidoSel.value : '';
    if (!sido) {
      setStatus('시·도를 먼저 선택해 주세요.');
      if (sidoSel) sidoSel.focus();
      return;
    }
    var kw = qInput ? String(qInput.value || '').replace(/\s+/g, ' ').trim() : '';
    setStatus('목록을 불러오는 중…');
    loadIndex().then(function (idx) {
      var file = NB.singleFile;
      if (!file) {
        var shards = idx.shards || [];
        var shard = null;
        for (var i = 0; i < shards.length; i++) {
          if (shards[i].sido === sido) { shard = shards[i]; break; }
        }
        if (!shard) {
          setStatus('해당 시·도의 데이터가 없습니다. 다른 시·도를 선택해 주세요.');
          return;
        }
        file = shard.file;
      }
      return loadShard(file).then(function (sh) {
        var c = (idx.sidoCenters || {})[sido] || [0, 0];
        var lat = c[0], lng = c[1];
        var tokens = kw ? kw.toLowerCase().split(/\s+/) : [];
        var cand = [];
        var fields = sh.fields, items = sh.items;
        for (var i = 0; i < items.length; i++) {
          var r = toObj(fields, items[i]);
          if (r.lat == null || r.lng == null) continue;
          if (NB.singleFile && r.sido && r.sido !== sido) continue;
          if (tokens.length) {
            var hs = haystack(r);
            var ok = true;
            for (var k = 0; k < tokens.length; k++) {
              if (hs.indexOf(tokens[k]) < 0) { ok = false; break; }
            }
            if (!ok) continue;
          }
          cand.push({
            r: r,
            d: haversine(lat, lng, r.lat, r.lng),
            acc: r.acc || 'bjd',
            partner: !!partnerFor(r)
          });
        }
        state.mode = 'region';
        state.candidates = cand;
        state.shown = 3;
        render();
        var n = currentFiltered().length;
        if (kw) setStatus("'" + sido + "' · '" + kw + "' 검색 결과 " + n + "곳 중 가까운 " + Math.min(3, n) + '곳');
        else setStatus("'" + sido + "' 시·도 중심에서 가까운 " + Math.min(3, n) + '곳 (' + n + '곳 중)');
        track('nearby_region_search', { result_count: n });
      });
    }).catch(function () {
      setStatus('목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
    });
  }

  /* ---------------- 필터 칩 ---------------- */
  function bindChips(root) {
    var chips = root.querySelectorAll('.nearby-chip');
    Array.prototype.forEach.call(chips, function (chip) {
      chip.addEventListener('click', function () {
        var opt = chip.getAttribute('data-opt');
        var typ = chip.getAttribute('data-type');
        if (opt !== null) {
          state.phoneOnly = (opt === 'only');
          var group = root.querySelectorAll('.nearby-chip[data-opt]');
          Array.prototype.forEach.call(group, function (c) {
            var on = (c === chip);
            c.classList.toggle('is-active', on);
            c.setAttribute('aria-pressed', on ? 'true' : 'false');
          });
        }
        if (typ !== null) {
          state.typeFilter = typ;
          var group2 = root.querySelectorAll('.nearby-chip[data-type]');
          Array.prototype.forEach.call(group2, function (c) {
            var on = (c === chip);
            c.classList.toggle('is-active', on);
            c.setAttribute('aria-pressed', on ? 'true' : 'false');
          });
        }
        state.shown = 3;
        if (state.candidates.length) render();
      });
    });
  }

  function init() {
    var root = byId('nearby');
    if (!root) return;
    var gpsBtn = byId('nearby-gps-btn');
    var searchBtn = byId('nearby-search-btn');
    var qInput = byId('nearby-q');
    var res = byId('nearby-result');
    if (gpsBtn) gpsBtn.addEventListener('click', onGpsClick);
    if (searchBtn) searchBtn.addEventListener('click', onSearchClick);
    if (qInput) qInput.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); onSearchClick(); }
    });
    bindChips(root);
    if (res) res.addEventListener('click', onResultClick);
    loadIndex().catch(function () {});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
