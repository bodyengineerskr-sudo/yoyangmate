/*!
 * app.js — 요양메이트 (YoyangMate) 공용 스크립트 (v1.2)
 * · 문의·입점 폼 제출 시 localStorage(cm_*)에 먼저 백업한 뒤 Supabase REST(care_leads · care_agencies)로 POST
 * · 전송 실패 시에만 "이 브라우저에만 임시 저장"으로 정직하게 안내 · 계산·체크리스트·테마는 localStorage 전용
 * · GA4는 gtag.js + 측정 ID(CFG.GA4_MEASUREMENT_ID)만 사용 · PII는 이벤트 파라미터로 보내지 않음
 */
(function () {
  'use strict';

  var R = window.YOYANGMATE_RATES || null;
  var CFG = window.YOYANGMATE_CONFIG || {};
  var SB_URL = String(CFG.SUPABASE_URL || '').replace(/\/+$/, '');
  var SB_KEY = CFG.SUPABASE_ANON_KEY || '';
  var GA4_ID = CFG.GA4_MEASUREMENT_ID || '';
  var MSG_OK = '접수 완료 · 서버에 안전하게 저장되었습니다';
  var MSG_LOCAL = '임시 저장됨 · 서버 전송에 실패해 이 브라우저에만 저장되었습니다 (다시 시도 가능)';

  var K_THEME = 'cm_theme';
  var K_LEADS = 'cm_leads';
  var K_CHECK = 'cm_checklist';
  var K_PLEDGE = 'cm_agency_pledge';
  var CAP_WELFARE = (R && R.welfareEquipmentAnnualCap) || 1600000;

  /* ---------------- utils ---------------- */
  function $(id) { return document.getElementById(id); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function fmt(n) { return Math.round(Number(n) || 0).toLocaleString('en-US'); }
  function won(n) { return fmt(n) + '원'; }
  function pct(r) { return (Math.round((Number(r) || 0) * 1000) / 10) + '%'; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function safeGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function safeSet(k, v) { try { window.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function safeRemove(k) { try { window.localStorage.removeItem(k); } catch (e) {} }
  function readJson(k, fallback) {
    var raw = safeGet(k);
    if (!raw) return fallback;
    try { var v = JSON.parse(raw); return v == null ? fallback : v; } catch (e) { return fallback; }
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function stamp() {
    var d = new Date();
    return todayStr() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function copyText(text, cb) {
    function fallback() {
      try {
        var ta = document.createElement('textarea');
        ta.value = text; ta.setAttribute('readonly', '');
        ta.style.position = 'fixed'; ta.style.top = '-1000px'; ta.style.left = '0';
        document.body.appendChild(ta); ta.select();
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
  function downloadJson(filename, obj) {
    try {
      var blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = filename; a.style.display = 'none';
      document.body.appendChild(a); a.click();
      setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 500);
      return true;
    } catch (e) { return false; }
  }
  function flash(el, type, text) {
    if (!el) return;
    el.className = 'form-msg ' + type;
    el.textContent = text;
    el.hidden = false;
  }

  /* ---------------- v1.2 GA4 이벤트 · Supabase 실연동 도우미 ---------------- */
  function trackEvent(name, params) {
    try {
      if (typeof window.gtag !== 'function') return;
      var p = {};
      if (params) {
        for (var k in params) {
          if (Object.prototype.hasOwnProperty.call(params, k)) p[k] = params[k];
        }
      }
      if (GA4_ID) p.send_to = GA4_ID;
      window.gtag('event', name, p);
    } catch (e) {}
  }

  function sbConfigured() { return !!(SB_URL && SB_KEY); }

  function sbInsert(table, payload) {
    if (!sbConfigured()) return Promise.resolve({ ok: false, status: 0, skipped: true });
    return fetch(SB_URL + '/rest/v1/' + table, {
      method: 'POST',
      headers: {
        'apikey': SB_KEY,
        'Authorization': 'Bearer ' + SB_KEY,
        'Content-Type': 'application/json',
        'Prefer': 'return=minimal'
      },
      body: JSON.stringify(payload)
    }).then(function (res) {
      var ok = res.status === 201 || res.status === 200 || res.status === 204;
      return { ok: ok, status: res.status };
    }).catch(function () {
      return { ok: false, status: 0 };
    });
  }

  function setConnBadge(mode) {
    var el = document.getElementById('conn-badge');
    if (!el) return;
    var live = mode !== 'local' && sbConfigured();
    el.textContent = live ? '서버 연결됨 · Supabase' : '로컬 임시 저장';
    el.className = 'conn-badge' + (live ? '' : ' is-local');
    el.setAttribute('data-state', live ? 'live' : 'local');
  }

  function initConnBadge() {
    var tools = document.querySelector('.header-tools');
    if (!tools) return;
    var el = document.getElementById('conn-badge');
    if (!el) {
      el = document.createElement('span');
      el.id = 'conn-badge';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      el.title = sbConfigured()
        ? '문의·입점 폼은 Supabase 서버에 안전하게 접수됩니다. 전송 실패 시에만 이 브라우저에 임시 저장됩니다.'
        : '서버 미연결 · 이 브라우저에만 임시 저장됩니다.';
      tools.insertBefore(el, tools.firstChild);
    }
    setConnBadge(sbConfigured() ? 'live' : 'local');
  }

  function initOutboundTracking() {
    document.addEventListener('click', function (ev) {
      var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
      if (!a) return;
      var href = a.getAttribute('href') || '';
      if (href.indexOf('tel:') === 0) {
        trackEvent('tel_click', { link_scope: a.closest('#help') ? 'help' : 'page' });
      } else if (/^https?:\/\//i.test(href) && a.getAttribute('target') === '_blank') {
        var host = '';
        try { host = new URL(href).hostname; } catch (e) {}
        trackEvent('portal_click', { domain: host });
      }
    });
  }

  /* ---------------- theme ---------------- */
  function initTheme() {
    var b = $('theme-toggle');
    if (!b) return;
    function isDark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }
    function paint() {
      b.textContent = isDark() ? '☀️' : '🌙';
      b.setAttribute('aria-pressed', isDark() ? 'true' : 'false');
      b.setAttribute('aria-label', isDark() ? '밝은 테마로 전환' : '다크모드로 전환');
      b.setAttribute('title', isDark() ? '밝은 테마로 전환' : '다크모드로 전환');
    }
    b.addEventListener('click', function () {
      if (isDark()) {
        document.documentElement.removeAttribute('data-theme');
        safeSet(K_THEME, 'light');
      } else {
        document.documentElement.setAttribute('data-theme', 'dark');
        safeSet(K_THEME, 'dark');
      }
      paint();
    });
    paint();
  }

  /* =====================================================================
     INDEX — 10초 무료 진단 계산기
     ===================================================================== */
  var calcState = null;

  function defaultCalcState() {
    return {
      year: '2026', grade: '1', copay: 'general',
      service: 'home', homeType: 'visit', visitMin: '60', visits: 20, days: 20,
      facility: 'nursingHome', facilityDays: 30,
      shortDays: 9, food: true, room: false
    };
  }

  function serviceAllowed(grade, service) {
    if (grade === 'cognitive') return service === 'home';
    return true;
  }

  function sanitizeCalc() {
    var s = calcState;
    if (!s) return;
    if (!serviceAllowed(s.grade, s.service)) {
      s.service = 'home';
    }
    if (s.grade === 'cognitive') {
      s.homeType = 'daycare';
    }
    if (s.service === 'home') {
      s.visits = clampInt(s.visits, 1, 62);
      s.days = clampInt(s.days, 1, 31);
      if (s.homeType === 'visit' && !R.visitCareMinutes['2026'][String(s.visitMin)]) s.visitMin = '60';
    } else if (s.service === 'facility') {
      s.facilityDays = clampInt(s.facilityDays, 1, 31);
    } else {
      s.shortDays = clampInt(s.shortDays, 1, 9);
    }
  }
  function clampInt(v, lo, hi) {
    v = parseInt(v, 10);
    if (isNaN(v)) v = lo;
    if (v < lo) v = lo;
    if (v > hi) v = hi;
    return v;
  }

  function copayLabel(key) {
    for (var i = 0; i < R.copayTypes.length; i++) if (R.copayTypes[i].key === key) return R.copayTypes[i].label;
    return key;
  }
  function copayDesc(key) {
    for (var i = 0; i < R.copayTypes.length; i++) if (R.copayTypes[i].key === key) return R.copayTypes[i].desc;
    return '';
  }
  function gradeLabel(key) {
    for (var i = 0; i < R.grades.length; i++) if (R.grades[i].key === key) return R.grades[i].label;
    return key;
  }

  function applyCap(out, benefit, cap, rate) {
    if (benefit <= cap) {
      out.copay = Math.round(benefit * rate);
      out.publicAmt = benefit - out.copay;
      out.overflow = 0;
      out.capPortion = out.copay;
    } else {
      var capCopay = Math.round(cap * rate);
      out.copay = capCopay + (benefit - cap);
      out.publicAmt = cap - capCopay;
      out.overflow = benefit - cap;
      out.capPortion = capCopay;
    }
  }

  function computeCalc() {
    var s = calcState, year = s.year;
    var isFacility = (s.service === 'facility');
    var rate = isFacility ? R.copay.facility[s.copay] : R.copay.home[s.copay];
    var cap = R.monthlyCap[year][s.grade] || 0;
    var o = {
      year: year, rate: rate, cap: cap, service: s.service,
      grade: s.grade, copayKey: s.copay,
      benefit: 0, copay: 0, publicAmt: 0, overflow: 0, capPortion: 0,
      capCopay: 0, unknownDetail: false, ref2026: null,
      unitLabel: '', nb: [], nbMin: 0, nbMax: 0, totalMin: 0, totalMax: 0, notes: []
    };

    if (s.service === 'home') {
      var unit26, cnt26, lbl26;
      if (s.homeType === 'visit') {
        unit26 = R.visitCareMinutes['2026'][String(s.visitMin)];
        cnt26 = s.visits;
        lbl26 = '방문요양 ' + s.visitMin + '분 1회 ' + won(unit26) + ' × 월 ' + cnt26 + '회';
      } else {
        unit26 = R.dayCareDaily['2026'][s.grade];
        cnt26 = s.days;
        lbl26 = '주야간보호 1일 ' + won(unit26) + ' × 월 ' + cnt26 + '일';
      }
      var benefit26 = unit26 * cnt26;
      if (year === '2026') {
        o.benefit = benefit26;
        o.unitLabel = lbl26;
        applyCap(o, benefit26, cap, rate);
      } else {
        o.unknownDetail = true;
        o.capCopay = Math.round(cap * rate);
        o.copay = o.capCopay;
        o.ref2026 = { benefit: benefit26, label: lbl26 };
        applyCap(o.ref2026, benefit26, cap, rate);
      }
    } else if (s.service === 'facility') {
      var unitF = R.facilityDaily[s.facility][year][s.grade];
      var benefitF = unitF * s.facilityDays;
      o.benefit = benefitF;
      o.unitLabel = R.facilityDaily[s.facility].label + ' 1일 ' + won(unitF) + ' × ' + s.facilityDays + '일';
      o.copay = Math.round(benefitF * rate);
      o.publicAmt = benefitF - o.copay;
      o.capPortion = o.copay;
    } else {
      var unitS = R.shortStayDaily[year][s.grade];
      var benefitS = unitS * s.shortDays;
      o.benefit = benefitS;
      o.unitLabel = '단기보호 1일 ' + won(unitS) + ' × ' + s.shortDays + '일';
      applyCap(o, benefitS, cap, rate);
    }

    // 비급여(식대·간식 / 상급침실) — 시설급여·단기보호만
    var nbDays = s.service === 'facility' ? s.facilityDays : (s.service === 'shortStay' ? s.shortDays : 0);
    if (s.service !== 'home') {
      if (s.food) {
        var f = R.nonBenefitReference.food, sc = nbDays / 30;
        var fmin = Math.round(f.min * sc), fmax = Math.round(f.max * sc);
        o.nb.push({ label: f.label, min: fmin, max: fmax });
        o.nbMin += fmin; o.nbMax += fmax;
      }
      if (s.service === 'facility' && s.room) {
        var pr = R.nonBenefitReference.premiumRoom, sc2 = s.facilityDays / 30;
        var rmin = Math.round(pr.min * sc2), rmax = Math.round(pr.max * sc2);
        o.nb.push({ label: pr.label, min: rmin, max: rmax });
        o.nbMin += rmin; o.nbMax += rmax;
      }
    }

    o.totalMin = o.copay + o.nbMin;
    o.totalMax = o.copay + o.nbMax;

    if (s.grade === 'cognitive') {
      o.notes.push('인지지원등급은 주야간보호(치매전담실 포함), 가족휴가제 단기보호·종일 방문요양, 기타재가급여만 이용할 수 있습니다.');
    }
    if (s.service === 'facility' && (s.grade === '3' || s.grade === '4' || s.grade === '5')) {
      o.notes.push('3~5등급은 원칙적으로 재가급여만 이용하며, 등급판정위원회가 시설급여가 필요하다고 인정한 경우에만 요양원 입소가 가능합니다.');
    }
    if (s.service === 'home' && s.homeType === 'visit' && s.grade === '5') {
      o.notes.push('5등급은 일반 방문요양 대신 인지활동형·종일 방문요양 또는 주야간보호를 이용합니다(급여 제공기준 고시).');
    }
    if (s.service === 'shortStay') {
      o.notes.push('단기보호는 월 9일 이내 이용이 원칙이며, 일정 사유가 있으면 연 4회 9일 범위에서 연장할 수 있습니다.');
    }
    if (s.service === 'facility' && s.facility === 'nursingHome') {
      o.notes.push(R.facilityDaily.nursingHome.note);
    }
    if (s.service === 'facility' && s.facility === 'groupHome' && s.room) {
      o.notes.push('공동생활가정의 상급침실 비용은 요양원보다 낮은 편이지만 기관별 차이가 크므로 직접 확인하세요.');
    }
    if (s.service === 'home') {
      o.notes.push('식사·간식, 이·미용, 기저귀 등 비급여는 기관별로 다르며 전액 본인부담입니다.');
    }
    return o;
  }

  function chipBtn(act, val, label, active, opts) {
    opts = opts || {};
    var attrs = 'type="button" class="chip' + (active ? ' is-active' : '') + '" data-act="' + act + '" data-val="' + esc(val) + '" aria-pressed="' + (active ? 'true' : 'false') + '"';
    if (opts.disabled) attrs += ' disabled title="' + esc(opts.title || '') + '"';
    return '<button ' + attrs + '>' + label + '</button>';
  }

  function stepperHtml(target, label, val, min, max, unit) {
    return '' +
      '<div class="row">' +
      '<span class="field-label">' + esc(label) + '</span>' +
      '<span class="stepper">' +
      '<button type="button" data-act="step" data-target="' + target + '" data-delta="-1" aria-label="' + esc(label) + ' 줄이기">−</button>' +
      '<input type="number" inputmode="numeric" min="' + min + '" max="' + max + '" step="1" value="' + val + '" data-inp="' + target + '" aria-label="' + esc(label) + '">' +
      '<button type="button" data-act="step" data-target="' + target + '" data-delta="1" aria-label="' + esc(label) + ' 늘리기">+</button>' +
      '</span>' +
      '<span class="stepper-unit">' + esc(unit) + '</span>' +
      '</div>';
  }

  function renderCalcControls() {
    var controls = $('calc-controls');
    if (!controls) return;
    var s = calcState;
    var html = '';

    // 1) 등급
    html += '<div class="step" data-step="1">';
    html += '<div class="step-head"><span class="step-num">1</span><span class="step-title">장기요양 등급</span></div>';
    html += '<div class="chips" role="group" aria-label="장기요양 등급 선택">';
    R.grades.forEach(function (g) { html += chipBtn('grade', g.key, g.label, s.grade === g.key); });
    html += '</div></div>';

    // 2) 본인부담 유형
    var rateFor = function (c) { return s.service === 'facility' ? c.facilityRate : c.homeRate; };
    html += '<div class="step" data-step="2">';
    html += '<div class="step-head"><span class="step-num">2</span><span class="step-title">본인부담 유형</span><span class="step-sub">' + (s.service === 'facility' ? '시설급여 기준' : '재가급여 기준') + '</span></div>';
    html += '<div class="chips" role="group" aria-label="본인부담 유형 선택">';
    R.copayTypes.forEach(function (c) {
      html += chipBtn('copay', c.key, esc(c.label) + ' <small>' + pct(rateFor(c)) + '</small>', s.copay === c.key);
    });
    html += '</div><p class="hint" style="margin-top:7px">' + esc(copayDesc(s.copay)) + ' · 감경은 공단이 직권으로 적용합니다.</p></div>';

    // 3) 서비스 유형
    var svc = [
      { key: 'home', label: '재가급여', sub: '방문요양·주야간보호' },
      { key: 'facility', label: '시설급여(요양원)', sub: '노인요양시설·공동생활가정' },
      { key: 'shortStay', label: '단기보호', sub: '월 9일 이내' }
    ];
    html += '<div class="step" data-step="3">';
    html += '<div class="step-head"><span class="step-num">3</span><span class="step-title">이용할 서비스 유형</span></div>';
    html += '<div class="chips" role="group" aria-label="서비스 유형 선택">';
    svc.forEach(function (v) {
      var allowed = serviceAllowed(s.grade, v.key);
      html += chipBtn('service', v.key, esc(v.label) + ' <small>' + esc(v.sub) + '</small>', s.service === v.key, {
        disabled: !allowed,
        title: allowed ? '' : '인지지원등급은 이용할 수 없습니다'
      });
    });
    html += '</div>';
    if (s.grade === 'cognitive') {
      html += '<p class="hint" style="margin-top:7px">인지지원등급은 주야간보호·가족휴가제 단기보호·종일 방문요양·기타재가급여만 이용할 수 있어 시설급여와 일반 단기보호는 선택할 수 없습니다.</p>';
    }
    html += '</div>';

    // 4) 세부 선택
    html += '<div class="step" data-step="4">';
    html += '<div class="step-head"><span class="step-num">4</span><span class="step-title">세부 선택</span><span class="step-sub">이용 방식·기간</span></div>';
    if (s.service === 'home') {
      html += '<div class="chips" role="group" aria-label="재가급여 세부 유형">';
      html += chipBtn('hometype', 'visit', '방문요양', s.homeType === 'visit', {
        disabled: s.grade === 'cognitive', title: '인지지원등급은 주야간보호를 이용합니다'
      });
      html += chipBtn('hometype', 'daycare', '주야간보호(8~10시간)', s.homeType === 'daycare');
      html += '</div>';
      if (s.homeType === 'visit') {
        html += '<div class="subctl">';
        html += '<span class="field-label">1회 이용 시간</span><div class="chips">';
        ['60', '120', '180', '240'].forEach(function (m) {
          html += chipBtn('visitmin', m, m + '분 <small>' + won(R.visitCareMinutes['2026'][m]) + '</small>', s.visitMin === m);
        });
        html += '</div>';
        html += stepperHtml('visits', '월 이용 횟수', s.visits, 1, 62, '회 / 월');
        html += '</div>';
      } else {
        html += '<div class="subctl">' + stepperHtml('days', '월 이용 일수', s.days, 1, 31, '일 / 월') + '</div>';
      }
      html += '<p class="hint" style="margin-top:8px">식사·간식·이·미용·기저귀 등 비급여는 별도(기관별 상이)입니다. 1회 비용·일수는 기본 예시값이니 실제 이용 계획에 맞게 조절하세요.</p>';
    } else if (s.service === 'facility') {
      html += '<div class="chips" role="group" aria-label="시설 유형">';
      html += chipBtn('facility', 'nursingHome', '노인요양시설(요양원)', s.facility === 'nursingHome');
      html += chipBtn('facility', 'groupHome', '노인요양공동생활가정', s.facility === 'groupHome');
      html += '</div>';
      html += '<div class="subctl">' + stepperHtml('facilityDays', '월 입소일수', s.facilityDays, 1, 31, '일 / 월') + '</div>';
      html += '<div class="subctl">';
      html += '<span class="field-label">비급여 포함 범위 <span class="hint">(전액 본인부담 · 기관별 상이)</span></span>';
      html += '<label class="check-row"><input type="checkbox" id="opt-food"' + (s.food ? ' checked' : '') + '><span><b>식대·간식(식재료비)</b> — 30일 기준 27만~36만 원 <span class="hint">(전국 중앙값 31.5만 원)</span></span></label>';
      html += '<label class="check-row"><input type="checkbox" id="opt-room"' + (s.room ? ' checked' : '') + '><span><b>상급침실(1·2인실)</b> — 30일 기준 15만~30만 원 <span class="hint">(2인실 중앙값 15만·1인실 중앙값 30만)</span></span></label>';
      html += '</div>';
    } else {
      html += '<p class="hint">단기보호 1일 급여비용 기준으로 계산합니다. 월 9일 이내 이용이 원칙입니다.</p>';
      html += '<div class="subctl">' + stepperHtml('shortDays', '월 이용 일수', s.shortDays, 1, 9, '일 / 월 (최대 9일)') + '</div>';
      html += '<div class="subctl">';
      html += '<label class="check-row"><input type="checkbox" id="opt-food"' + (s.food ? ' checked' : '') + '><span><b>식대·간식(식재료비)</b> — 30일 기준 27만~36만 원 범위를 이용일수에 비례해 반영</span></label>';
      html += '</div>';
    }
    html += '</div>';

    controls.innerHTML = html;
  }

  function renderCalcResult() {
    var el = $('calc-result');
    if (!el) return;
    var o = computeCalc();
    var s = calcState;
    var is2026 = o.year === '2026';
    var basisTxt = is2026
      ? '국민건강보험공단 2026년 고시'
      : '보건복지부 2027년 확정 발표(2026.10.30.)';
    var html = '';
    html += '<div class="res-basis" id="res-basis">📌 ' + esc(basisTxt) + ' · 기준일 ' + esc(R.meta.asOf) + '</div>';

    if (o.unknownDetail) {
      html += '<p class="res-label">월 한도액 전액 사용 시 최대 본인부담(급여)</p>';
      html += '<p class="res-big num" id="res-copay">' + won(o.capCopay) + '</p>';
      html += '<p class="res-sub">2027년 재가급여 월 한도액 ' + won(o.cap) + ' × 본인부담률 ' + pct(o.rate) + '<br>2027년 방문요양·주야간보호 세부 수가는 확정 발표 전이라 한도액 기준 상한으로 안내합니다.</p>';
      html += '<ul class="res-break">';
      html += resLi('2027년 재가급여 월 한도액', won(o.cap));
      html += resLi('본인부담률', pct(o.rate) + ' (' + esc(copayLabel(s.copay)) + ')');
      html += resLi('한도 내 최대 본인부담', won(o.capCopay));
      html += resLi('참고: 2026년 수가 기준 본인부담', won(o.ref2026.copay));
      if (o.ref2026.overflow > 0) html += resLi('참고: 2026년 수가 기준 한도 초과분', won(o.ref2026.overflow));
      html += '</ul>';
    } else {
      html += '<p class="res-label">월 예상 본인부담(급여)</p>';
      html += '<p class="res-big num" id="res-copay">' + won(o.copay) + '</p>';
      html += '<p class="res-sub">' + esc(o.unitLabel) + ' × 본인부담률 ' + pct(o.rate) + ' (' + esc(copayLabel(s.copay)) + ')</p>';
      html += '<ul class="res-break">';
      html += resLi('월 급여비용(공단부담+본인부담)', won(o.benefit));
      html += resLi('본인부담률', pct(o.rate) + ' (' + esc(copayLabel(s.copay)) + ')');
      if (o.overflow > 0) {
        html += resLi('급여 본인부담(한도 내)', won(o.capPortion));
        html += resLi('월 한도액 초과분(전액 본인부담)', won(o.overflow));
      } else {
        html += resLi('급여 본인부담', won(o.copay));
      }
      html += resLi('공단부담', won(o.publicAmt));
      o.nb.forEach(function (n) {
        var v = n.min === n.max ? won(n.min) : won(n.min) + ' ~ ' + won(n.max);
        html += resLi('비급여 · ' + n.label, v);
      });
      html += '</ul>';
    }

    var totalTxt = o.totalMin === o.totalMax ? won(o.totalMin) : won(o.totalMin) + ' ~ ' + won(o.totalMax);
    html += '<div class="res-total">';
    html += '<div class="t-label">비급여 포함 월 체감 총액</div>';
    html += '<div class="t-value num" id="res-total">' + totalTxt + '</div>';
    html += '<div class="hint">' + (o.unknownDetail
      ? '확정된 2027년 월 한도액 기준 상한 · 비급여 별도'
      : '급여 본인부담 ' + won(o.copay) + (o.nb.length ? ' + 비급여 ' + won(o.nbMin) + ' ~ ' + won(o.nbMax) : ' · 비급여 별도')) + '</div>';
    html += '</div>';

    html += '<div class="res-tip">💡 <b>복지용구 팁</b> — 복지용구(기타재가급여)는 이 월 한도액과 별도로 <b>연 160만 원</b> 한도가 있어요(달력연도가 아니라 최초 인정 유효기간 개시일부터 1년). <a href="welfare-equipment.html">잔여 한도 계산 →</a></div>';

    if (o.notes.length) {
      html += '<ul class="hint" style="margin:10px 0 0; padding-left:17px; display:flex; flex-direction:column; gap:4px">';
      o.notes.forEach(function (n) { html += '<li>' + esc(n) + '</li>'; });
      html += '</ul>';
    }
    html += '<p class="res-note">실제 청구 금액은 이용 시간·수가·비급여 항목에 따라 달라집니다. 최종 자격과 비용은 국민건강보험공단(1577-1000) 및 해당 기관에서 확인하세요.</p>';

    el.innerHTML = html;
    el.setAttribute('data-copay', String(o.copay));
    el.setAttribute('data-total-min', String(o.totalMin));
    el.setAttribute('data-total-max', String(o.totalMax));
    el.setAttribute('data-year', o.year);
  }

  function resLi(k, v) {
    return '<li><span class="k">' + esc(k) + '</span><span class="v">' + esc(v) + '</span></li>';
  }

  function paintYearButtons() {
    $$('#calc-app [data-year-btn]').forEach(function (b) {
      var on = b.getAttribute('data-year-btn') === calcState.year;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      if (!on) b.removeAttribute('aria-pressed'); // aria-pressed 유지
      if (on) b.setAttribute('aria-pressed', 'true'); else b.setAttribute('aria-pressed', 'false');
    });
    var badge = $('calc-year-badge');
    if (badge) {
      badge.textContent = calcState.year === '2026'
        ? '2026년 국민건강보험공단 고시 기준'
        : '2027년 보건복지부 확정(2026.10.30.) 반영';
    }
  }

  function renderCalc() {
    sanitizeCalc();
    renderCalcControls();
    renderCalcResult();
    paintYearButtons();
  }

  function initCalc() {
    if (!$('calc-app') || !R) return;
    calcState = defaultCalcState();
    var calcTracked = false;
    function trackCalcComplete() {
      if (calcTracked) return;
      calcTracked = true;
      trackEvent('calc_complete', { tool: 'copay_calc', calc_year: calcState.year, service: calcState.service });
    }

    var seg = $('calc-year-seg');
    if (seg) {
      seg.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-year-btn]');
        if (!b) return;
        calcState.year = b.getAttribute('data-year-btn');
        renderCalc();
        trackCalcComplete();
      });
    }

    var controls = $('calc-controls');
    if (controls) {
      controls.addEventListener('click', function (ev) { 
        var t = ev.target.closest('[data-act]');
        if (!t || t.disabled) return;
        var act = t.getAttribute('data-act');
        var val = t.getAttribute('data-val');
        if (act === 'grade') { calcState.grade = val; }
        else if (act === 'copay') { calcState.copay = val; }
        else if (act === 'service') { calcState.service = val; }
        else if (act === 'hometype') { calcState.homeType = val; }
        else if (act === 'visitmin') { calcState.visitMin = val; }
        else if (act === 'facility') { calcState.facility = val; }
        else if (act === 'step') {
          var tgt = t.getAttribute('data-target');
          var delta = parseInt(t.getAttribute('data-delta'), 10) || 0;
          var lim = { visits: [1, 62], days: [1, 31], facilityDays: [1, 31], shortDays: [1, 9] }[tgt];
          if (lim) calcState[tgt] = clampInt((parseInt(calcState[tgt], 10) || 0) + delta, lim[0], lim[1]);
        }
        renderCalc();
        trackCalcComplete();
      });
      controls.addEventListener('change', function (ev) {
        var id = ev.target && ev.target.id;
        trackCalcComplete();
        if (id === 'opt-food') { calcState.food = !!ev.target.checked; renderCalc(); }
        else if (id === 'opt-room') { calcState.room = !!ev.target.checked; renderCalc(); }
        else if (ev.target && ev.target.getAttribute && ev.target.getAttribute('data-inp')) {
          var tgt = ev.target.getAttribute('data-inp');
          calcState[tgt] = parseInt(ev.target.value, 10);
          renderCalc();
        }
      });
    }
    renderCalc();
  }

  /* =====================================================================
     INDEX — 3문항 비교 요청 폼 (로컬 저장)
     ===================================================================== */
  function initLeadForm() {
    var form = $('lead-form');
    if (!form) return;
    var msg = $('lead-msg');
    var out = $('lead-output');
    var summary = $('lead-summary');

    function validContact(type, value) {
      value = (value || '').trim();
      if (!value) return false;
      if (type === '이메일') return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
      return value.replace(/[^0-9]/g, '').length >= 8;
    }

    function summaryNote(lead) {
      if (lead.serverState === 'ok') return '※ 이 요청은 서버(Supabase)에 안전하게 접수·저장되었습니다.';
      if (lead.serverState === 'local') return '※ 서버 전송에 실패해 이 브라우저(localStorage)에만 임시 저장되었습니다. 다시 시도할 수 있습니다.';
      return '※ 이 요청은 이 브라우저(localStorage)에 먼저 백업 저장되었습니다.';
    }

    function buildSummary(lead) {
      var calcLine = '2026년 기준';
      if (calcState) {
        calcLine = calcState.year + '년 · ' + gradeLabel(calcState.grade) + ' · ' + copayLabel(calcState.copay);
      }
      return [
        '[요양메이트 비교 요청 요약]',
        '· 거주 지역: ' + lead.region,
        '· 희망 시기: ' + lead.when,
        '· 연락처: ' + lead.contactType + ' ' + lead.contactValue,
        '· 관심 계산: ' + calcLine,
        '· 저장 시각: ' + lead.createdAt,
        '',
        summaryNote(lead),
        '※ 요양메이트는 요양병원 입원 알선이나 본인부담금 할인·페이백을 제공하지 않습니다.'
      ].join('\n');
    }

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var region = ($('lead-region').value || '').trim();
      var when = $('lead-when').value;
      var ctype = $('lead-contact-type').value;
      var cval = ($('lead-contact-value').value || '').trim();
      var consent = $('lead-consent').checked;

      if (region.length < 2) { flash(msg, 'err', '거주 지역(시·군·구 정도)을 입력해 주세요.'); $('lead-region').focus(); return; }
      if (!when) { flash(msg, 'err', '희망 시기를 선택해 주세요.'); $('lead-when').focus(); return; }
      if (!validContact(ctype, cval)) {
        flash(msg, 'err', ctype === '이메일' ? '이메일 형식을 확인해 주세요.' : '연락처(숫자 8자리 이상)를 확인해 주세요.');
        $('lead-contact-value').focus(); return;
      }
      if (!consent) { flash(msg, 'err', '개인정보 최소 수집 동의에 체크해 주세요.'); $('lead-consent').focus(); return; }

      var leads = readJson(K_LEADS, []);
      if (!Array.isArray(leads)) leads = [];
      var lead = {
        id: 'L' + Date.now(),
        createdAt: stamp(),
        region: region,
        when: when,
        contactType: ctype,
        contactValue: cval,
        calc: calcState ? (calcState.year + ' / ' + calcState.grade + ' / ' + calcState.copay + ' / ' + calcState.service) : '',
        consent: true,
        serverState: 'pending'
      };
      leads.push(lead);
      var saved = safeSet(K_LEADS, JSON.stringify(leads));
      if (!saved) { flash(msg, 'err', '브라우저 저장소를 사용할 수 없어 저장하지 못했어요.'); return; }

      summary.value = buildSummary(lead);
      out.hidden = false;
      form.setAttribute('data-lead-count', String(leads.length));
      flash(msg, 'pending', '서버로 전송 중입니다…');
      var submitBtn = $('lead-submit');
      if (submitBtn) submitBtn.disabled = true;

      var calcLine = '2026년 기준';
      if (calcState) {
        calcLine = calcState.year + '년 · ' + gradeLabel(calcState.grade) + ' · ' + copayLabel(calcState.copay) +
          ' · ' + (calcState.service === 'facility' ? '시설급여' : '재가급여');
      }
      var payload = {
        region: region.slice(0, 60),
        preferred_when: String(when).slice(0, 60),
        contact_type: ctype,
        contact_value: cval.slice(0, 80),
        calc_summary: calcLine.slice(0, 300),
        consent: true,
        source: 'web'
      };
      sbInsert(CFG.TABLE_LEADS || 'care_leads', payload).then(function (r) {
        if (submitBtn) submitBtn.disabled = false;
        lead.serverState = r.ok ? 'ok' : 'local';
        var stored = readJson(K_LEADS, []);
        if (Array.isArray(stored)) {
          for (var i = 0; i < stored.length; i++) if (stored[i].id === lead.id) stored[i].serverState = lead.serverState;
          safeSet(K_LEADS, JSON.stringify(stored));
        }
        summary.value = buildSummary(lead);
        if (r.ok) {
          flash(msg, 'ok', MSG_OK);
          setConnBadge('live');
        } else {
          flash(msg, 'err', MSG_LOCAL);
          setConnBadge('local');
        }
        trackEvent('lead_submit', { form: 'care_leads', result: r.ok ? 'server' : (sbConfigured() ? 'fallback' : 'local') });
      });
    });

    var copyBtn = $('lead-copy');
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        copyText(summary.value || '', function (ok) {
          flash(msg, ok ? 'ok' : 'err', ok ? '요약을 클립보드에 복사했습니다.' : '복사가 차단되었어요. 요약 칸을 길게 눌러 직접 복사해 주세요.');
        });
      });
    }

    var jsonBtn = $('lead-json');
    if (jsonBtn) {
      jsonBtn.addEventListener('click', function () {
        var leads = readJson(K_LEADS, []);
        if (!Array.isArray(leads)) leads = [];
        if (!leads.length) { flash(msg, 'err', '저장된 요청이 아직 없습니다.'); return; }
        downloadJson('caremate_leads.json', { exportedAt: stamp(), source: 'localStorage', leads: leads });
        flash(msg, 'ok', '저장된 요청 ' + leads.length + '건을 caremate_leads.json 으로 내려받았습니다(내 기기에만 저장).');
      });
    }

    var clearBtn = $('lead-clear');
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        safeRemove(K_LEADS);
        if (summary) summary.value = '';
        if (out) out.hidden = true;
        form.setAttribute('data-lead-count', '0');
        flash(msg, 'ok', '브라우저에 저장된 비교 요청을 모두 삭제했습니다.');
      });
    }
  }

  /* =====================================================================
     FACILITY-VS-HOME — 연도 토글 + 체크리스트 저장
     ===================================================================== */
  function initYearPanels() {
    var seg = $('year-seg');
    if (!seg) return;
    function paint(year) {
      $$('[data-year-panel]').forEach(function (p) {
        p.hidden = p.getAttribute('data-year-panel') !== year;
      });
      $$('#year-seg [data-year-btn]').forEach(function (b) {
        var on = b.getAttribute('data-year-btn') === year;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      $$('[data-year-inline]').forEach(function (el) {
        el.textContent = el.getAttribute('data-year-inline') === '2026' ? el.getAttribute('data-y2026') : el.getAttribute('data-y2027');
      });
    }
    seg.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-year-btn]');
      if (!b) return;
      paint(b.getAttribute('data-year-btn'));
    });
    paint('2026');
  }

  function initChecklist() {
    var lists = $$('[data-checklist]');
    if (!lists.length) return;
    var saved = readJson(K_CHECK, []);
    if (!Array.isArray(saved)) saved = [];
    var set = {};
    saved.forEach(function (id) { set[id] = true; });

    function paintCount() {
      var n = 0;
      $$('[data-checklist] input[type="checkbox"]').forEach(function (c) { if (c.checked) n++; });
      $$('[data-check-count]').forEach(function (el) { el.textContent = n + '개 항목 확인됨'; });
    }
    $$('[data-checklist] input[type="checkbox"]').forEach(function (c) {
      if (set[c.getAttribute('data-check')]) c.checked = true;
      c.addEventListener('change', function () {
        var ids = [];
        $$('[data-checklist] input[type="checkbox"]').forEach(function (x) {
          if (x.checked) ids.push(x.getAttribute('data-check'));
        });
        safeSet(K_CHECK, JSON.stringify(ids));
        paintCount();
      });
    });
    paintCount();
  }

  /* =====================================================================
     WELFARE-EQUIPMENT — 연 160만 한도 잔여일·잔여한도 계산기
     ===================================================================== */
  function dayNumber(y, m, d) { return Math.floor(Date.UTC(y, m - 1, d) / 86400000); }
  function parseYmd(str) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str || '');
    if (!m) return null;
    var y = parseInt(m[1], 10), mo = parseInt(m[2], 10), d = parseInt(m[3], 10);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return { y: y, m: mo, d: d, n: dayNumber(y, mo, d) };
  }
  function ymdFromDay(n) {
    var dt = new Date(n * 86400000);
    return dt.getUTCFullYear() + '-' + pad2(dt.getUTCMonth() + 1) + '-' + pad2(dt.getUTCDate());
  }
  function endDayFor(start) {
    // 최초 인정 유효기간 개시일부터 1년 (시작일 포함 → 다음 해 같은 날 전날까지)
    var dt = new Date(Date.UTC(start.y + 1, start.m - 1, start.d));
    dt.setUTCDate(dt.getUTCDate() - 1);
    return Math.floor(dt.getTime() / 86400000);
  }
  function todayNumber() {
    var d = new Date();
    return dayNumber(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  function initWelfare() {
    var app = $('we-app');
    if (!app || !R) return;
    var today = new Date();
    var todayIso = today.getFullYear() + '-' + pad2(today.getMonth() + 1) + '-' + pad2(today.getDate());
    var startEl = $('we-start'), usedEl = $('we-used'), copayEl = $('we-copay'), priceEl = $('we-price'), outEl = $('we-result');
    if (!startEl) return;

    if (!startEl.value) startEl.value = todayIso;
    var todayBadge = $('we-today');
    if (todayBadge) todayBadge.textContent = '오늘 ' + todayIso + ' 기준';

    function compute() {
      var start = parseYmd(startEl.value);
      var used = Math.max(0, parseInt(String(usedEl.value).replace(/[^0-9]/g, ''), 10) || 0);
      var price = Math.max(0, parseInt(String(priceEl.value).replace(/[^0-9]/g, ''), 10) || 0);
      var copayKey = copayEl.value || 'general';
      var rate = R.copay.home[copayKey];
      if (rate == null) rate = 0.15;
      var tday = todayNumber();

      if (!start) {
        outEl.innerHTML = '<p class="res-label">인정 유효기간 개시일을 입력해 주세요.</p><p class="hint">장기요양인정서에 적힌 유효기간 개시일을 넣으면 잔여 일수와 잔여 한도를 계산합니다.</p>';
        return;
      }
      var endN = endDayFor(start);
      var endIso = ymdFromDay(endN);
      var status, remainDays;
      if (tday < start.n) {
        status = 'before'; remainDays = endN - start.n + 1;
      } else if (tday > endN) {
        status = 'expired'; remainDays = 0;
      } else {
        status = 'active'; remainDays = endN - tday;
      }
      var remainCap = Math.max(0, CAP_WELFARE - used);
      var usedPct = Math.min(100, Math.round((Math.min(used, CAP_WELFARE) / CAP_WELFARE) * 100));
      var remainPct = 100 - usedPct;

      var html = '';
      html += '<div class="res-basis" id="we-basis">📌 연 한도 ' + won(CAP_WELFARE) + ' · 기준일 ' + todayIso + '</div>';

      if (status === 'before') {
        html += '<p class="res-label">유효기간이 아직 시작되지 않았어요</p>';
        html += '<p class="res-big num" id="we-remain">' + won(remainCap) + '</p>';
        html += '<p class="res-sub">개시일 ' + startEl.value + ' 까지 ' + (start.n - tday) + '일 남았습니다. 유효기간은 ' + startEl.value + ' ~ ' + endIso + ' (총 ' + remainDays + '일).</p>';
      } else if (status === 'expired') {
        html += '<p class="res-label">유효기간이 종료되었어요</p>';
        html += '<p class="res-big num" id="we-remain">' + won(remainCap) + '</p>';
        html += '<p class="res-sub">유효기간 종료일 ' + endIso + ' · 갱신(재인정) 결과에 따라 새 유효기간이 시작되면 한도도 새로 산정됩니다.</p>';
      } else {
        html += '<p class="res-label">이번 유효기간 잔여 한도</p>';
        html += '<p class="res-big num" id="we-remain">' + won(remainCap) + '</p>';
        html += '<p class="res-sub">유효기간 ' + startEl.value + ' ~ ' + endIso + ' · 종료까지 <b id="we-days">' + remainDays + '일</b> 남음</p>';
      }
      html += '<div style="margin:12px 0 4px; height:10px; border-radius:999px; background:var(--surface-3); overflow:hidden" role="img" aria-label="한도 사용률 ' + usedPct + '%">';
      html += '<div style="width:' + usedPct + '%; height:100%; background:var(--brand)"></div></div>';
      html += '<p class="hint">사용 ' + won(Math.min(used, CAP_WELFARE)) + ' (' + usedPct + '%) · 잔여 ' + remainPct + '%</p>';

      html += '<ul class="res-break">';
      html += resLi('연 한도액(공단부담+본인부담 합산)', won(CAP_WELFARE));
      html += resLi('이번 유효기간 사용 금액', won(used));
      html += resLi('잔여 한도', won(remainCap));
      html += resLi('본인부담률(복지용구·재가급여)', pct(rate) + ' (' + esc(copayLabel(copayKey)) + ')');

      if (price > 0) {
        var covered = Math.min(price, remainCap);
        var excess = Math.max(0, price - remainCap);
        var publicShare = Math.round(covered * (1 - rate));
        var userShare = Math.round(covered * rate) + excess;
        html += resLi('구입·대여 예정 금액', won(price));
        html += resLi('공단부담 예상', won(publicShare));
        html += resLi('본인부담 예상', won(userShare));
        if (excess > 0) html += resLi('한도 초과분(전액 본인부담)', won(excess));

        html += '<div class="res-total"><div class="t-label">예정 금액 ' + won(price) + ' 기준 예상 본인부담</div>';
        html += '<div class="t-value num" id="we-user">' + won(userShare) + '</div>';
        html += '<div class="hint">품목별 기준금액 범위 안에서 산정 · 실제 공단부담은 기관 청구·공단 심사에 따릅니다</div></div>';
      } else {
        html += '</ul>';
        html += '<div class="res-total"><div class="t-label">잔여 한도</div><div class="t-value num" id="we-user">' + won(remainCap) + '</div><div class="hint">구입·대여 예정 금액을 입력하면 예상 본인부담을 함께 계산합니다</div></div>';
      }

      html += '<div class="res-tip">🧾 <b>별도 청구 불가</b> — 배송비, 설치·철거비, 수리비, 세정·소독비는 복지용구 급여와 별도로 청구할 수 없습니다. 초과분은 전액 본인부담입니다.</div>';
      html += '<p class="res-note">유효기간은 달력연도가 아니라 최초 인정 유효기간 개시일부터 매 1년이며, 월 한도액과도 별도입니다. 복지용구는 공단에 등록된 복지용구 사업소에서 구입·대여하세요. 최종 금액은 국민건강보험공단(1577-1000) 및 해당 사업소에서 확인하세요.</p>';
      outEl.innerHTML = html;
      outEl.setAttribute('data-remain-cap', String(remainCap));
      outEl.setAttribute('data-remain-days', String(remainDays));
      outEl.setAttribute('data-status', status);
    }

    var welfareTracked = false;
    [startEl, usedEl, copayEl, priceEl].forEach(function (el) {
      function onWelfareChange() {
        compute();
        if (!welfareTracked) {
          welfareTracked = true;
          trackEvent('calc_complete', { tool: 'welfare_cap' });
        }
      }
      el.addEventListener('input', onWelfareChange);
      el.addEventListener('change', onWelfareChange);
    });
    compute();
  }

  /* =====================================================================
     PARTNERS — 정액 입점 서약 (로컬 저장)
     ===================================================================== */
  function initPledge() {
    var form = $('pledge-form');
    if (!form) return;
    var msg = $('pledge-msg');
    var out = $('pledge-output');
    var summary = $('pledge-summary');

    function summaryNote(p) {
      if (p.serverState === 'ok') return '※ 이 신청은 서버(Supabase)에 안전하게 접수·저장되었습니다.';
      if (p.serverState === 'local') return '※ 서버 전송에 실패해 이 브라우저(localStorage)에만 임시 저장되었습니다. 다시 시도할 수 있습니다.';
      return '※ 이 신청은 이 브라우저(localStorage)에 먼저 백업 저장되었습니다.';
    }

    function buildSummary(p) {
      return [
        '[요양메이트 입점 신청·서약 요약]',
        '· 기관명: ' + p.name,
        '· 기관 유형: ' + p.orgType,
        '· 지정·등록번호: ' + (p.regno || '미입력'),
        '· 담당 연락처: ' + p.contactType + ' ' + p.contact,
        '· 서약: ' + p.pledges.length + '개 항목 모두 동의(할인·리베이트 연동 불가 포함)',
        '· 저장 시각: ' + p.createdAt,
        '',
        summaryNote(p),
        '※ 정식 입점 심사·결제는 별도 절차가 준비된 뒤 진행됩니다.'
      ].join('\n');
    }

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var name = ($('org-name').value || '').trim();
      var orgType = $('org-type').value;
      var regno = ($('org-regno').value || '').trim();
      var ctype = $('org-contact-type').value;
      var contact = ($('org-contact').value || '').trim();
      var checks = $$('.pledge-check', form);
      var pledges = [];
      checks.forEach(function (c) { if (c.checked) pledges.push(c.getAttribute('data-pledge')); });
      var consent = $('org-consent').checked;

      if (name.length < 2) { flash(msg, 'err', '기관명을 입력해 주세요.'); $('org-name').focus(); return; }
      if (pledges.length !== checks.length || pledges.length !== 4) { flash(msg, 'err', '할인·리베이트 연동 불가 서약을 포함해 모든 항목에 동의해 주세요.'); return; }
      if (contact.length < 3) { flash(msg, 'err', '담당 연락처를 입력해 주세요.'); $('org-contact').focus(); return; }
      if (!consent) { flash(msg, 'err', '개인정보 수집·서버 접수 동의에 체크해 주세요.'); $('org-consent').focus(); return; }

      var list = readJson(K_PLEDGE, []);
      if (!Array.isArray(list)) list = [];
      var rec = {
        id: 'A' + Date.now(),
        createdAt: stamp(),
        name: name, orgType: orgType, regno: regno,
        contactType: ctype, contact: contact,
        pledges: pledges, consent: true,
        serverState: 'pending'
      };
      list.push(rec);
      if (!safeSet(K_PLEDGE, JSON.stringify(list))) { flash(msg, 'err', '브라우저 저장소를 사용할 수 없어 저장하지 못했어요.'); return; }

      summary.value = buildSummary(rec);
      out.hidden = false;
      form.setAttribute('data-pledge-count', String(list.length));
      flash(msg, 'pending', '서버로 전송 중입니다…');
      var pbtn = $('pledge-submit');
      if (pbtn) pbtn.disabled = true;

      var payload = {
        org_name: name.slice(0, 80),
        org_type: orgType,
        reg_no: regno ? regno.slice(0, 60) : null,
        contact_type: ctype,
        contact_value: contact.slice(0, 80),
        pledges: pledges.slice(0, 4),
        consent: true,
        status: 'pending'
      };
      sbInsert(CFG.TABLE_AGENCIES || 'care_agencies', payload).then(function (r) {
        if (pbtn) pbtn.disabled = false;
        rec.serverState = r.ok ? 'ok' : 'local';
        var storedP = readJson(K_PLEDGE, []);
        if (Array.isArray(storedP)) {
          for (var j = 0; j < storedP.length; j++) if (storedP[j].id === rec.id) storedP[j].serverState = rec.serverState;
          safeSet(K_PLEDGE, JSON.stringify(storedP));
        }
        summary.value = buildSummary(rec);
        if (r.ok) {
          flash(msg, 'ok', MSG_OK);
          setConnBadge('live');
        } else {
          flash(msg, 'err', MSG_LOCAL);
          setConnBadge('local');
        }
        trackEvent('partner_submit', { form: 'care_agencies', result: r.ok ? 'server' : (sbConfigured() ? 'fallback' : 'local') });
      });
    });

    var copyBtn = $('pledge-copy');
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        copyText(summary.value || '', function (ok) {
          flash(msg, ok ? 'ok' : 'err', ok ? '요약을 클립보드에 복사했습니다.' : '복사가 차단되었어요. 요약 칸을 길게 눌러 직접 복사해 주세요.');
        });
      });
    }
    var clearBtn = $('pledge-clear');
    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        safeRemove(K_PLEDGE);
        if (summary) summary.value = '';
        if (out) out.hidden = true;
        form.setAttribute('data-pledge-count', '0');
        flash(msg, 'ok', '브라우저에 저장된 입점 신청을 삭제했습니다.');
      });
    }
  }

  /* ---------------- v1.1 바로 해결: 통화 질문 복사·체크 ---------------- */
  function initHelpCenter() {
    var root = $('help');
    if (!root) return;
    var statusEl = $('help-copy-status');
    var countEl = $('help-check-count');
    var qEls = $$('.help-q', root);
    function qText(q) {
      var t = q.querySelector('.help-q-text');
      return t ? t.textContent.replace(/\s+/g, ' ').trim() : '';
    }
    function allText() {
      return qEls.map(function (q, i) { return (i + 1) + '. ' + qText(q); }).join('\n');
    }
    function setStatus(msg) { if (statusEl) statusEl.textContent = msg; }
    function flash(btn, msg) {
      setStatus(msg);
      if (!btn) return;
      if (!btn.getAttribute('data-label')) btn.setAttribute('data-label', btn.textContent);
      btn.textContent = '복사됨 ✓';
      window.setTimeout(function () {
        btn.textContent = btn.getAttribute('data-label');
      }, 1500);
    }
    function onCopy(text, btn, okMsg) {
      copyText(text, function (ok) {
        if (ok) flash(btn, okMsg);
        else setStatus('복사가 차단되었어요. 질문을 길게 눌러 직접 복사해 주세요.');
      });
    }
    $$('.help-q-copy', root).forEach(function (btn, idx) {
      btn.addEventListener('click', function () {
        var q = btn.closest ? btn.closest('.help-q') : null;
        onCopy(q ? qText(q) : '', btn, '질문 1개를 복사했습니다.');
        trackEvent('help_copy_question', { question_index: idx + 1 });
      });
    });
    var allBtn = $('help-copy-all');
    if (allBtn) {
      allBtn.addEventListener('click', function () {
        onCopy(allText(), allBtn, '3질문 전체를 복사했습니다.');
        trackEvent('help_copy_all', { question_count: qEls.length });
      });
    }
    var checks = $$('.help-q-check', root);
    function updateCount() {
      var n = 0;
      checks.forEach(function (c) {
        if (c.checked) n += 1;
        var li = c.closest ? c.closest('.help-q') : null;
        if (li) li.classList.toggle('is-checked', !!c.checked);
      });
      if (countEl) countEl.textContent = n + ' / ' + checks.length;
    }
    checks.forEach(function (c) { c.addEventListener('change', updateCount); });
    updateCount();
  }

  /* ---------------- boot ---------------- */
  function boot() {
    initConnBadge();
    initOutboundTracking();
    initTheme();
    initCalc();
    initLeadForm();
    initYearPanels();
    initChecklist();
    initWelfare();
    initPledge();
    initHelpCenter();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // 테스트에서 확인할 수 있게 로컬 설정만 노출 (비밀값 없음)
  window.YOYANGMATE_DEBUG = {
    config: CFG,
    storageKeys: { theme: K_THEME, leads: K_LEADS, checklist: K_CHECK, pledge: K_PLEDGE }
  };
})();
