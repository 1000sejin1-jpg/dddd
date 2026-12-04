/* 나의 하루 — 모바일 우선 PWA
   ES2017 이하 문법만 사용합니다(optional chaining / nullish / object spread 금지).
   모든 API 키는 localStorage에만 저장하고 화면에는 마스킹해서 보여줍니다. */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * 0. 상수
   * ------------------------------------------------------------------ */
  var PLACE = { name: '인덕원', lat: 37.3997, lon: 126.9766, nx: 60, ny: 123 };

  var KEY = {
    settings: 'myday.settings.v1',
    weather: 'myday.weather.v1',
    news: 'myday.news.v1',
    support: 'myday.support.v1',
    station: 'myday.station.v1',
    notified: 'myday.notified.v1'
  };

  var DEFAULTS = {
    govKey: '',
    openaiKey: '',
    model: 'gpt-4o-mini',
    pm25: 36,
    pm10: 81,
    gap: 10,
    rain: 60,
    keywords: ['육아', '주거', '청년'],
    notify: true
  };

  var DUST_GRADE_LABEL = { 1: '좋음', 2: '보통', 3: '나쁨', 4: '매우나쁨' };

  var NEWS_FEEDS = {
    main: { label: '주요', url: 'https://news.google.com/rss?hl=ko&gl=KR&ceid=KR:ko' },
    biz: { label: '경제', url: 'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=ko&gl=KR&ceid=KR:ko' },
    tech: { label: '기술', url: 'https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=ko&gl=KR&ceid=KR:ko' },
    world: { label: '세계', url: 'https://news.google.com/rss/headlines/section/topic/WORLD?hl=ko&gl=KR&ceid=KR:ko' },
    sports: { label: '스포츠', url: 'https://news.google.com/rss/headlines/section/topic/SPORTS?hl=ko&gl=KR&ceid=KR:ko' }
  };

  var QUICK_QUESTIONS = [
    '오늘 어떻게 입고 나가면 좋을까?',
    '미세먼지 심한데 실내 활동 추천해줘',
    '이번 주에 비 오는 날 알려줘',
    '나에게 맞는 지원사업 3개만 골라줘',
    '오늘 주요 뉴스 3줄로 요약해줘'
  ];

  var WEATHER_TTL = 15 * 60 * 1000;
  var NEWS_TTL = 15 * 60 * 1000;
  var SUPPORT_TTL = 12 * 60 * 60 * 1000;

  /* ------------------------------------------------------------------ *
   * 1. 작은 도구들
   * ------------------------------------------------------------------ */
  function $(id) {
    return document.getElementById(id);
  }

  function on(el, ev, fn) {
    if (el) el.addEventListener(ev, fn, false);
  }

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toNum(v) {
    if (v === null || v === undefined) return null;
    var s = String(v).replace(/,/g, '').replace(/[^0-9.\-]/g, '');
    if (!s || s === '-' || s === '.') return null;
    var n = parseFloat(s);
    return isFinite(n) ? n : null;
  }

  function round1(n) {
    return Math.round(n * 10) / 10;
  }

  function toArray(v) {
    if (!v) return [];
    return Array.isArray(v) ? v : [v];
  }

  function readJSON(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  function dayKey(d) {
    return '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());
  }

  function timeAgo(then) {
    if (!then) return '';
    var diff = Math.floor((Date.now() - then.getTime()) / 1000);
    if (diff < 60) return '방금';
    if (diff < 3600) return Math.floor(diff / 60) + '분 전';
    if (diff < 86400) return Math.floor(diff / 3600) + '시간 전';
    return Math.floor(diff / 86400) + '일 전';
  }

  function maskKey(k) {
    var s = String(k || '');
    if (!s) return '';
    if (s.length <= 8) return '••••••';
    return s.slice(0, 4) + '••••' + s.slice(-4);
  }

  /* data.go.kr 인증키: Encoding/Decoding 어느 쪽이든 동작하도록 */
  function authKey(raw) {
    var k = String(raw || '').trim();
    if (!k) return '';
    if (k.indexOf('%') >= 0) return k;
    return encodeURIComponent(k);
  }

  /* ------------------------------------------------------------------ *
   * 2. 상태
   * ------------------------------------------------------------------ */
  var state = {
    settings: null,
    weather: null,
    newsCat: 'main',
    news: {},
    support: {
      items: [],
      total: 0,
      loadedPages: 0,
      ts: 0,
      loading: false,
      error: '',
      field: '전체'
    },
    chat: [],
    chatBusy: false,
    tab: 'home',
    supportLoaded: false,
    newsLoaded: false
  };

  function loadSettings() {
    var saved = readJSON(KEY.settings, {});
    var out = {};
    var k;
    for (k in DEFAULTS) {
      if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) out[k] = DEFAULTS[k];
    }
    if (saved && typeof saved === 'object') {
      for (k in saved) {
        if (Object.prototype.hasOwnProperty.call(saved, k) && saved[k] !== undefined) {
          out[k] = saved[k];
        }
      }
    }
    out.pm25 = toNum(out.pm25);
    out.pm10 = toNum(out.pm10);
    out.gap = toNum(out.gap);
    out.rain = toNum(out.rain);
    if (!isFinite(out.pm25) || out.pm25 === null) out.pm25 = DEFAULTS.pm25;
    if (!isFinite(out.pm10) || out.pm10 === null) out.pm10 = DEFAULTS.pm10;
    if (!isFinite(out.gap) || out.gap === null) out.gap = DEFAULTS.gap;
    if (!isFinite(out.rain) || out.rain === null) out.rain = DEFAULTS.rain;
    if (!Array.isArray(out.keywords)) out.keywords = DEFAULTS.keywords.slice();
    return out;
  }

  function saveSettings() {
    writeJSON(KEY.settings, state.settings);
  }

  /* ------------------------------------------------------------------ *
   * 3. 네트워크
   * ------------------------------------------------------------------ */
  function fetchText(url, timeoutMs) {
    var opts = { cache: 'no-store' };
    var ctrl = null;
    var timer = null;
    if (typeof window.AbortController === 'function') {
      ctrl = new window.AbortController();
      opts.signal = ctrl.signal;
      timer = window.setTimeout(function () {
        ctrl.abort();
      }, timeoutMs || 12000);
    }
    return window
      .fetch(url, opts)
      .then(function (res) {
        if (timer) window.clearTimeout(timer);
        if (!res.ok) {
          var err = new Error('HTTP ' + res.status);
          err.status = res.status;
          throw err;
        }
        return res.text();
      })
      .catch(function (err) {
        if (timer) window.clearTimeout(timer);
        throw err;
      });
  }

  function fetchJSON(url, timeoutMs) {
    return fetchText(url, timeoutMs).then(function (text) {
      try {
        return JSON.parse(text);
      } catch (e) {
        throw new Error('응답이 JSON이 아닙니다');
      }
    });
  }

  /* ------------------------------------------------------------------ *
   * 4. 날씨 — 분류/아이콘
   * ------------------------------------------------------------------ */
  function wmoText(code) {
    var c = toNum(code);
    if (c === null) return '정보 없음';
    if (c === 0) return '맑음';
    if (c === 1) return '대체로 맑음';
    if (c === 2) return '구름 조금';
    if (c === 3) return '흐림';
    if (c === 45 || c === 48) return '안개';
    if (c >= 51 && c <= 57) return '이슬비';
    if (c >= 61 && c <= 67) return '비';
    if (c >= 71 && c <= 77) return '눈';
    if (c >= 80 && c <= 82) return '소나기';
    if (c >= 85 && c <= 86) return '눈 소나기';
    if (c >= 95 && c <= 99) return '천둥·번개';
    return '흐림';
  }

  function wmoIcon(code, isNight) {
    var c = toNum(code);
    if (c === null) return '🌡️';
    if (c === 0) return isNight ? '🌙' : '☀️';
    if (c === 1) return isNight ? '🌙' : '🌤️';
    if (c === 2) return '⛅';
    if (c === 3) return '☁️';
    if (c === 45 || c === 48) return '🌫️';
    if (c >= 51 && c <= 57) return '🌦️';
    if (c >= 61 && c <= 67) return '🌧️';
    if (c >= 71 && c <= 77) return '❄️';
    if (c >= 80 && c <= 82) return '🌦️';
    if (c >= 85 && c <= 86) return '🌨️';
    if (c >= 95) return '⛈️';
    return '☁️';
  }

  function gradePM25(v) {
    var n = toNum(v);
    if (n === null) return null;
    if (n <= 15) return 1;
    if (n <= 35) return 2;
    if (n <= 75) return 3;
    return 4;
  }

  function gradePM10(v) {
    var n = toNum(v);
    if (n === null) return null;
    if (n <= 30) return 1;
    if (n <= 80) return 2;
    if (n <= 150) return 3;
    return 4;
  }

  function gradeLabel(g) {
    if (!g) return '정보 없음';
    return DUST_GRADE_LABEL[g] || '정보 없음';
  }

  /* 기상청 단기예보 격자 변환 (Lambert 정각원추도법, DFS 표준식) */
  function kmaToGrid(lat, lon) {
    var RE = 6371.00877;
    var GRID = 5.0;
    var SLAT1 = 30.0;
    var SLAT2 = 60.0;
    var OLON = 126.0;
    var OLAT = 38.0;
    var XO = 43.0;
    var YO = 136.0;
    var D = Math.PI / 180.0;
    var re = RE / GRID;
    var slat1 = SLAT1 * D;
    var slat2 = SLAT2 * D;
    var olon = OLON * D;
    var olat = OLAT * D;
    var sn = Math.tan(Math.PI * 0.25 + slat2 * 0.5) / Math.tan(Math.PI * 0.25 + slat1 * 0.5);
    sn = Math.log(Math.cos(slat1) / Math.cos(slat2)) / Math.log(sn);
    var sf = Math.tan(Math.PI * 0.25 + slat1 * 0.5);
    sf = Math.pow(sf, sn) * Math.cos(slat1) / sn;
    var ro = Math.tan(Math.PI * 0.25 + olat * 0.5);
    ro = (re * sf) / Math.pow(ro, sn);
    var ra = Math.tan(Math.PI * 0.25 + lat * D * 0.5);
    ra = (re * sf) / Math.pow(ra, sn);
    var theta = lon - OLON;
    if (theta > 180) theta -= 360;
    if (theta < -180) theta += 360;
    theta = theta * D * sn;
    return {
      nx: Math.floor(ra * Math.sin(theta) + XO + 0.5),
      ny: Math.floor(ro - ra * Math.cos(theta) + YO + 0.5)
    };
  }

  /* 단기예보 발표시각(02/05/08/11/14/17/20/23, 발표 10분 후 제공) */
  function kmaBaseTime(now) {
    var t = new Date(now.getTime() - 10 * 60 * 1000);
    var slots = [2, 5, 8, 11, 14, 17, 20, 23];
    var pick = -1;
    var h = t.getHours();
    for (var i = slots.length - 1; i >= 0; i--) {
      if (h >= slots[i]) {
        pick = slots[i];
        break;
      }
    }
    if (pick < 0) {
      t.setDate(t.getDate() - 1);
      pick = 23;
    }
    return {
      baseDate: '' + t.getFullYear() + pad2(t.getMonth() + 1) + pad2(t.getDate()),
      baseTime: pad2(pick) + '00'
    };
  }

  function kmaDesc(pty, sky) {
    var p = toNum(pty);
    var s = toNum(sky);
    if (p === 1) return '비';
    if (p === 2) return '비 또는 눈';
    if (p === 3) return '눈';
    if (p === 4) return '소나기';
    if (s === 1) return '맑음';
    if (s === 3) return '구름많음';
    if (s === 4) return '흐림';
    return '정보 없음';
  }

  function kmaIcon(pty, sky) {
    var p = toNum(pty);
    var s = toNum(sky);
    if (p === 1) return '🌧️';
    if (p === 2) return '🌨️';
    if (p === 3) return '❄️';
    if (p === 4) return '🌦️';
    if (s === 1) return '☀️';
    if (s === 3) return '⛅';
    if (s === 4) return '☁️';
    return '🌤️';
  }

  /* ------------------------------------------------------------------ *
   * 5. 날씨 — Open-Meteo (기본, 키 불필요)
   * ------------------------------------------------------------------ */
  function openMeteoUrls() {
    var base =
      'https://api.open-meteo.com/v1/forecast?latitude=' +
      PLACE.lat +
      '&longitude=' +
      PLACE.lon +
      '&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation' +
      '&hourly=temperature_2m,precipitation_probability,weather_code' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
      '&timezone=Asia%2FSeoul&forecast_days=7';
    var air =
      'https://air-quality-api.open-meteo.com/v1/air-quality?latitude=' +
      PLACE.lat +
      '&longitude=' +
      PLACE.lon +
      '&current=pm10,pm2_5&hourly=pm10,pm2_5&past_days=1&forecast_days=2&timezone=Asia%2FSeoul';
    return { base: base, air: air };
  }

  function findHourIndex(times, currentTime) {
    if (!times || !times.length) return -1;
    var target = String(currentTime || '').slice(0, 13);
    var i;
    for (i = times.length - 1; i >= 0; i--) {
      if (String(times[i]).slice(0, 13) <= target) return i;
    }
    return 0;
  }

  function mapOpenMeteo(fc, aq, now) {
    var cur = (fc && fc.current) || {};
    var hourly = (fc && fc.hourly) || {};
    var daily = (fc && fc.daily) || {};
    var idx = findHourIndex(hourly.time, cur.time);
    var hours = [];
    var i;
    if (idx >= 0) {
      for (i = idx; i < hourly.time.length && hours.length < 12; i++) {
        hours.push({
          label: String(hourly.time[i]).slice(11, 13) + '시',
          temp: toNum(hourly.temperature_2m ? hourly.temperature_2m[i] : null),
          pop: toNum(hourly.precipitation_probability ? hourly.precipitation_probability[i] : null),
          code: toNum(hourly.weather_code ? hourly.weather_code[i] : null)
        });
      }
    }

    var days = [];
    var names = ['일', '월', '화', '수', '목', '금', '토'];
    for (i = 0; i < (daily.time || []).length; i++) {
      var d = new Date(String(daily.time[i]) + 'T00:00:00');
      days.push({
        label: i === 0 ? '오늘' : names[d.getDay()] + '요일',
        short: String(daily.time[i]).slice(5).replace('-', '/'),
        min: toNum(daily.temperature_2m_min ? daily.temperature_2m_min[i] : null),
        max: toNum(daily.temperature_2m_max ? daily.temperature_2m_max[i] : null),
        pop: toNum(daily.precipitation_probability_max ? daily.precipitation_probability_max[i] : null),
        code: toNum(daily.weather_code ? daily.weather_code[i] : null)
      });
    }

    var dust = null;
    if (aq && aq.current) {
      var pm25 = toNum(aq.current.pm2_5);
      var pm10 = toNum(aq.current.pm10);
      var t25 = [];
      var t10 = [];
      var aIdx = findHourIndex(aq.hourly ? aq.hourly.time : [], aq.current.time);
      if (aIdx >= 0) {
        var start = Math.max(0, aIdx - 5);
        for (i = start; i <= aIdx; i++) {
          var v25 = toNum(aq.hourly.pm2_5 ? aq.hourly.pm2_5[i] : null);
          var v10 = toNum(aq.hourly.pm10 ? aq.hourly.pm10[i] : null);
          if (v25 !== null) t25.push(v25);
          if (v10 !== null) t10.push(v10);
        }
      }
      if (pm25 !== null || pm10 !== null) {
        dust = {
          pm25: pm25,
          pm10: pm10,
          g25: gradePM25(pm25),
          g10: gradePM10(pm10),
          trend25: t25,
          trend10: t10,
          station: 'Open-Meteo 모델값'
        };
      }
    }

    var today = days.length ? days[0] : null;
    var gap = today && today.min !== null && today.max !== null ? round1(today.max - today.min) : null;
    var hour = (now || new Date()).getHours();
    var isNight = hour >= 19 || hour < 6;

    return {
      source: 'open-meteo',
      sourceLabel: 'Open-Meteo',
      place: PLACE.name,
      updated: String(cur.time || '').slice(11, 16),
      now: {
        temp: toNum(cur.temperature_2m),
        feels: toNum(cur.apparent_temperature),
        humidity: toNum(cur.relative_humidity_2m),
        wind: toNum(cur.wind_speed_10m),
        precip: toNum(cur.precipitation),
        code: toNum(cur.weather_code),
        desc: wmoText(cur.weather_code),
        icon: wmoIcon(cur.weather_code, isNight)
      },
      hourly: hours,
      daily: days,
      dailyCaption: days.length + '일',
      dust: dust,
      gap: gap,
      rain: today ? today.pop : null
    };
  }

  /* ------------------------------------------------------------------ *
   * 6. 날씨 — 기상청 단기예보 + 에어코리아
   * ------------------------------------------------------------------ */
  function fetchKma() {
    var bt = kmaBaseTime(new Date());
    var url =
      'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst' +
      '?serviceKey=' +
      authKey(state.settings.govKey) +
      '&pageNo=1&numOfRows=1000&dataType=JSON' +
      '&base_date=' +
      bt.baseDate +
      '&base_time=' +
      bt.baseTime +
      '&nx=' +
      PLACE.nx +
      '&ny=' +
      PLACE.ny;
    return fetchJSON(url, 20000).then(function (j) {
      var header = j && j.response ? j.response.header : null;
      if (!header) throw new Error('기상청 응답 형식 오류');
      if (String(header.resultCode) !== '00') {
        throw new Error('기상청 오류: ' + (header.resultMsg || header.resultCode));
      }
      return toArray(j.response.body ? j.response.body.items.item : null);
    });
  }

  function fetchStation() {
    var cached = readJSON(KEY.station, null);
    if (cached && cached.name && Date.now() - (cached.ts || 0) < 24 * 60 * 60 * 1000) {
      return Promise.resolve(cached);
    }
    var url =
      'https://apis.data.go.kr/B552584/MsrstnInfoInqireSvc/getMsrstnList' +
      '?serviceKey=' +
      authKey(state.settings.govKey) +
      '&returnType=json&numOfRows=1000&pageNo=1';
    return fetchJSON(url, 20000).then(function (j) {
      var items = toArray(j && j.response && j.response.body ? j.response.body.items : null);
      var best = null;
      var bestD = Infinity;
      var i;
      for (i = 0; i < items.length; i++) {
        var it = items[i];
        var lat = toNum(it.dmX);
        var lon = toNum(it.dmY);
        if (lat === null || lon === null) continue;
        /* dmX=위도, dmY=경도. 혹시 뒤바뀐 응답이면 보정 */
        if (lat > 30 && lat < 40 && (lon < 120 || lon > 135)) {
          var tmp = lat;
          lat = lon;
          lon = tmp;
        }
        if (!(lat > 33 && lat < 39 && lon > 124 && lon < 132)) continue;
        var dLat = (lat - PLACE.lat) * 111.0;
        var dLon = (lon - PLACE.lon) * 111.0 * Math.cos((PLACE.lat * Math.PI) / 180);
        var dist = dLat * dLat + dLon * dLon;
        if (dist < bestD) {
          bestD = dist;
          best = { name: it.stationName, addr: it.addr, dist: Math.sqrt(dist) };
        }
      }
      if (!best) throw new Error('측정소를 찾지 못했습니다');
      best.ts = Date.now();
      writeJSON(KEY.station, best);
      return best;
    });
  }

  function fetchAirKorea(stationName) {
    var url =
      'https://apis.data.go.kr/B552584/ArpltnInforInqireSvc/getMsrstnAcctoRltmMesureDnsty' +
      '?serviceKey=' +
      authKey(state.settings.govKey) +
      '&returnType=json&numOfRows=24&pageNo=1&dataTerm=DAILY&ver=1.3' +
      '&stationName=' +
      encodeURIComponent(stationName);
    return fetchJSON(url, 20000).then(function (j) {
      var items = toArray(j && j.response && j.response.body ? j.response.body.items : null);
      if (!items.length) throw new Error('에어코리아 측정값이 없습니다');
      return items;
    });
  }

  function mapAirKorea(items, stationName) {
    if (!items || !items.length) return null;
    var latest = items[0];
    var pm25 = toNum(latest.pm25Value);
    var pm10 = toNum(latest.pm10Value);
    var g25 = toNum(latest.pm25Grade);
    var g10 = toNum(latest.pm10Grade);
    if (!g25 || g25 < 1 || g25 > 4) g25 = gradePM25(pm25);
    if (!g10 || g10 < 1 || g10 > 4) g10 = gradePM10(pm10);
    var t25 = [];
    var t10 = [];
    var i;
    for (i = 0; i < items.length && i < 6; i++) {
      var a = toNum(items[i].pm25Value);
      var b = toNum(items[i].pm10Value);
      if (a !== null) t25.unshift(a);
      if (b !== null) t10.unshift(b);
    }
    return {
      pm25: pm25,
      pm10: pm10,
      g25: g25,
      g10: g10,
      trend25: t25,
      trend10: t10,
      station: stationName || '에어코리아'
    };
  }

  function mapKma(items, air, now) {
    var slots = [];
    var byKey = {};
    var i;
    for (i = 0; i < items.length; i++) {
      var it = items[i];
      var k = String(it.fcstDate) + String(it.fcstTime);
      if (!byKey[k]) {
        byKey[k] = {
          key: k,
          date: String(it.fcstDate),
          time: String(it.fcstTime),
          cats: {}
        };
        slots.push(byKey[k]);
      }
      byKey[k].cats[it.category] = it.fcstValue;
    }
    slots.sort(function (a, b) {
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });
    slots = slots.filter(function (s) {
      return toNum(s.cats.TMP) !== null;
    });
    if (!slots.length) throw new Error('단기예보 항목이 비어 있습니다');

    var n = now || new Date();
    var nowKey = '' + n.getFullYear() + pad2(n.getMonth() + 1) + pad2(n.getDate()) + pad2(n.getHours()) + '00';
    var startIdx = slots.length - 1;
    for (i = 0; i < slots.length; i++) {
      if (slots[i].key >= nowKey) {
        startIdx = i;
        break;
      }
    }
    var cur = slots[startIdx];

    var hours = [];
    for (i = startIdx; i < slots.length && hours.length < 12; i++) {
      hours.push({
        label: slots[i].time.slice(0, 2) + '시',
        temp: toNum(slots[i].cats.TMP),
        pop: toNum(slots[i].cats.POP),
        code: null,
        desc: kmaDesc(slots[i].cats.PTY, slots[i].cats.SKY)
      });
    }

    var dayMap = {};
    var dayOrder = [];
    for (i = 0; i < slots.length; i++) {
      var s = slots[i];
      var dk = s.date;
      if (!dayMap[dk]) {
        dayMap[dk] = { date: dk, min: null, max: null, tmx: null, tmn: null, pop: 0, pty: 0, sky: null };
        dayOrder.push(dk);
      }
      var t = toNum(s.cats.TMP);
      if (t !== null) {
        if (dayMap[dk].min === null || t < dayMap[dk].min) dayMap[dk].min = t;
        if (dayMap[dk].max === null || t > dayMap[dk].max) dayMap[dk].max = t;
      }
      var pop = toNum(s.cats.POP);
      if (pop !== null && pop > dayMap[dk].pop) dayMap[dk].pop = pop;
      var pty = toNum(s.cats.PTY);
      if (pty !== null && pty > 0) dayMap[dk].pty = pty;
      if (s.cats.SKY && toNum(s.cats.SKY) !== null) dayMap[dk].sky = s.cats.SKY;
      if (toNum(s.cats.TMX) !== null) dayMap[dk].tmx = toNum(s.cats.TMX);
      if (toNum(s.cats.TMN) !== null) dayMap[dk].tmn = toNum(s.cats.TMN);
    }

    /* TMX/TMN(최고/최저 예보값)은 시간별 값보다 우선한다 — 루프 뒤에 한 번 더 적용 */
    for (i = 0; i < dayOrder.length; i++) {
      var dj = dayMap[dayOrder[i]];
      if (dj.tmx !== null && dj.tmx !== undefined) dj.max = dj.tmx;
      if (dj.tmn !== null && dj.tmn !== undefined) dj.min = dj.tmn;
    }

    var names = ['일', '월', '화', '수', '목', '금', '토'];
    var days = [];
    for (i = 0; i < dayOrder.length; i++) {
      var dm = dayMap[dayOrder[i]];
      var dd = new Date(dm.date.slice(0, 4) + '-' + dm.date.slice(4, 6) + '-' + dm.date.slice(6, 8) + 'T00:00:00');
      days.push({
        label: i === 0 ? '오늘' : names[dd.getDay()] + '요일',
        short: dm.date.slice(4, 6) + '/' + dm.date.slice(6, 8),
        min: dm.min,
        max: dm.max,
        pop: dm.pop,
        code: null,
        desc: kmaDesc(dm.pty, dm.sky)
      });
    }

    var today = days.length ? days[0] : null;
    var isNight = n.getHours() >= 19 || n.getHours() < 6;

    var dust = air || null;

    return {
      source: 'kma',
      sourceLabel: '기상청 단기예보' + (dust ? ' · 에어코리아' : ''),
      place: PLACE.name,
      updated: String(cur.time).slice(11, 16) + ' 예보',
      now: {
        temp: toNum(cur.cats.TMP),
        feels: null,
        humidity: toNum(cur.cats.REH),
        wind: toNum(cur.cats.WSD),
        precip: toNum(cur.cats.PCP),
        code: null,
        desc: kmaDesc(cur.cats.PTY, cur.cats.SKY),
        icon: kmaIcon(cur.cats.PTY, cur.cats.SKY)
      },
      hourly: hours,
      daily: days,
      dailyCaption: days.length + '일 (단기예보)',
      dust: dust,
      gap: today && today.min !== null && today.max !== null ? round1(today.max - today.min) : null,
      rain: today ? today.pop : null
    };
  }

  function loadWeather(force) {
    var cached = readJSON(KEY.weather, null);
    if (!force && cached && cached.ts && Date.now() - cached.ts < WEATHER_TTL && cached.data) {
      state.weather = cached.data;
      state.weatherTs = cached.ts;
      renderWeather();
      renderAlerts();
      return Promise.resolve(state.weather);
    }
    if (cached && cached.data && !state.weather) {
      state.weather = cached.data;
      renderWeather();
      renderAlerts();
    }
    setRefreshSpinning(true);
    return loadWeatherFresh()
      .then(function (w) {
        state.weather = w;
        state.weatherTs = Date.now();
        writeJSON(KEY.weather, { ts: Date.now(), data: w });
        renderWeather();
        renderAlerts();
        maybeNotify();
        setRefreshSpinning(false);
        return w;
      })
      .catch(function (err) {
        setRefreshSpinning(false);
        var msg = '날씨를 불러오지 못했습니다: ' + (err && err.message ? err.message : '알 수 없는 오류');
        if (!state.weather) {
          $('weatherDesc').textContent = msg;
          $('homeSource').textContent = '오류';
        }
        toast(msg);
        throw err;
      });
  }

  function loadWeatherFresh() {
    var key = state.settings.govKey;
    if (!key) return loadWeatherOpenMeteo();
    return fetchStation()
      .then(function (station) {
        var airP = fetchAirKorea(station.name).then(
          function (items) {
            return mapAirKorea(items, station.name);
          },
          function () {
            return null;
          }
        );
        return Promise.all([fetchKma(), airP]);
      })
      .then(function (res) {
        return mapKma(res[0], res[1], new Date());
      })
      .catch(function (err) {
        toast('공공데이터 호출 실패 — Open-Meteo로 대신 표시합니다');
        state.lastGovError = err && err.message ? err.message : String(err);
        return loadWeatherOpenMeteo().then(function (w) {
          w.sourceLabel = 'Open-Meteo (공공데이터 대체)';
          return w;
        });
      });
  }

  function loadWeatherOpenMeteo() {
    var urls = openMeteoUrls();
    return Promise.all([
      fetchJSON(urls.base, 15000),
      fetchJSON(urls.air, 15000).catch(function () {
        return null;
      })
    ]).then(function (res) {
      return mapOpenMeteo(res[0], res[1], new Date());
    });
  }

  /* ------------------------------------------------------------------ *
   * 7. 뉴스
   * ------------------------------------------------------------------ */
  function normalizeNewsItem(item, idx) {
    var title = String(item.title == null ? '' : item.title).replace(/&nbsp;/g, ' ').trim();
    var link = String(item.link || '');
    var src = String(item.author || '').trim();
    var cut = title.lastIndexOf(' - ');
    if (cut > 8) {
      if (!src) src = title.slice(cut + 3).trim();
      title = title.slice(0, cut).trim();
    }
    var when = null;
    if (item.pubDate) {
      var raw = String(item.pubDate).trim().replace(' ', 'T');
      var d = new Date(raw);
      if (!isNaN(d.getTime())) when = d;
    }
    return {
      id: String(item.guid || link || idx),
      title: title,
      link: link,
      source: src,
      when: when ? when.getTime() : null
    };
  }

  function parseRssXml(xml) {
    var doc = new window.DOMParser().parseFromString(xml, 'text/xml');
    if (!doc || doc.getElementsByTagName('parsererror').length) throw new Error('RSS 파싱 실패');
    var nodes = doc.getElementsByTagName('item');
    var out = [];
    var i;
    for (i = 0; i < nodes.length && out.length < 20; i++) {
      var n = nodes[i];
      var raw = {
        title: tagText(n, 'title'),
        link: tagText(n, 'link'),
        pubDate: tagText(n, 'pubDate'),
        guid: tagText(n, 'guid'),
        author: ''
      };
      if (!raw.title) continue;
      out.push(normalizeNewsItem(raw, i));
    }
    return out;
  }

  function tagText(node, name) {
    var el = node.getElementsByTagName(name)[0];
    if (!el) return '';
    return el.textContent || '';
  }

  function fetchNewsCategory(cat) {
    var feed = NEWS_FEEDS[cat] || NEWS_FEEDS.main;
    var proxyJson =
      'https://api.rss2json.com/v1/api.json?rss_url=' + encodeURIComponent(feed.url) + '&count=20';
    return fetchJSON(proxyJson, 12000)
      .then(function (j) {
        if (!j || j.status !== 'ok' || !j.items || !j.items.length) {
          throw new Error('rss2json 응답 없음');
        }
        return j.items.map(normalizeNewsItem);
      })
      .catch(function () {
        var raw = 'https://api.allorigins.win/raw?url=' + encodeURIComponent(feed.url);
        return fetchText(raw, 15000)
          .then(function (xml) {
            return parseRssXml(xml);
          })
          .catch(function () {
            var alt = 'https://corsproxy.io/?url=' + encodeURIComponent(feed.url);
            return fetchText(alt, 15000).then(function (xml) {
              return parseRssXml(xml);
            });
          });
      });
  }

  function loadNews(cat, force) {
    cat = cat || state.newsCat || 'main';
    var cached = state.news[cat];
    if (!force && cached && Date.now() - cached.ts < NEWS_TTL && cached.items) {
      renderNews();
      return Promise.resolve(cached.items);
    }
    $('newsStatus').textContent = '불러오는 중…';
    $('newsStatus').className = 'status-line';
    return fetchNewsCategory(cat)
      .then(function (items) {
        state.news[cat] = { ts: Date.now(), items: items };
        if (cat === state.newsCat) renderNews();
        return items;
      })
      .catch(function (err) {
        if (cat === state.newsCat) {
          $('newsStatus').textContent = '뉴스를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.';
          $('newsStatus').className = 'status-line is-error';
        }
        throw err;
      });
  }

  /* ------------------------------------------------------------------ *
   * 8. 정부지원사업 (보조금24)
   * ------------------------------------------------------------------ */
  function pickField(obj, keys) {
    var i;
    for (i = 0; i < keys.length; i++) {
      var v = obj[keys[i]];
      if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
    }
    return '';
  }

  function clip(s, n) {
    var t = String(s || '').replace(/\s+/g, ' ').trim();
    if (t.length <= n) return t;
    return t.slice(0, n) + '…';
  }

  function normalizeService(raw) {
    var id = pickField(raw, ['서비스ID', 'SVC_ID', 'svcId', 'serviceId']);
    var name = pickField(raw, ['서비스명', 'SVC_NM']);
    if (!id && !name) return null;
    var url = pickField(raw, ['온라인신청사이트URL', '상세조회URL']);
    if (!url && id) url = 'https://www.gov.kr/portal/rcvfvrSvc/dtlEx/' + id;
    return {
      id: id,
      name: name,
      field: pickField(raw, ['서비스분야']),
      purpose: clip(pickField(raw, ['서비스목적요약', '서비스목적']), 220),
      target: clip(pickField(raw, ['지원대상']), 160),
      content: clip(pickField(raw, ['지원내용']), 200),
      how: clip(pickField(raw, ['신청방법']), 120),
      deadline: pickField(raw, ['신청기한']),
      agency: pickField(raw, ['소관기관명', '소관기관']),
      dept: pickField(raw, ['부서명']),
      tel: pickField(raw, ['문의처전화번호', '전화문의']),
      type: pickField(raw, ['지원유형']),
      userType: pickField(raw, ['사용자구분']),
      url: url,
      updated: pickField(raw, ['수정일시'])
    };
  }

  function fetchSupportPage(page, perPage) {
    var url =
      'https://api.odcloud.kr/api/gov24/v3/serviceList?page=' +
      page +
      '&perPage=' +
      perPage +
      '&returnType=JSON&serviceKey=' +
      authKey(state.settings.govKey);
    return fetchJSON(url, 25000).then(function (j) {
      if (!j || j.data === undefined) {
        var msg = j && j.msg ? String(j.msg) : '응답 형식 오류';
        msg = msg.split(state.settings.govKey || '___').join('***');
        throw new Error(msg);
      }
      var items = [];
      var i;
      for (i = 0; i < j.data.length; i++) {
        var n = normalizeService(j.data[i]);
        if (n) items.push(n);
      }
      return { items: items, total: toNum(j.totalCount) || items.length, page: page };
    });
  }

  function loadSupport(force) {
    var cached = readJSON(KEY.support, null);
    if (!force && cached && cached.items && Date.now() - (cached.ts || 0) < SUPPORT_TTL) {
      state.support.items = cached.items;
      state.support.total = cached.total || cached.items.length;
      state.support.ts = cached.ts || 0;
      state.support.loadedPages = 1;
      state.support.error = '';
      renderSupport();
      return Promise.resolve(state.support.items);
    }
    if (!state.settings.govKey) {
      state.support.items = [];
      state.support.error = '';
      renderSupport();
      return Promise.resolve([]);
    }
    state.support.loading = true;
    $('supStatus').textContent = '지원사업을 불러오는 중…';
    $('supStatus').className = 'status-line';
    return fetchSupportPage(1, 1000)
      .then(function (res) {
        state.support.items = res.items;
        state.support.total = res.total;
        state.support.loadedPages = 1;
        state.support.ts = Date.now();
        state.support.error = '';
        state.support.loading = false;
        var kept = res.items.slice(0, 1000);
        writeJSON(KEY.support, { ts: Date.now(), items: kept, total: res.total });
        renderSupport();
        return res.items;
      })
      .catch(function (err) {
        state.support.loading = false;
        state.support.error = err && err.message ? err.message : '알 수 없는 오류';
        renderSupport();
        return [];
      });
  }

  function loadSupportAll() {
    if (!state.settings.govKey || state.support.loading) return;
    var perPage = 1000;
    var page = state.support.loadedPages + 1;
    var maxPage = Math.min(15, Math.ceil((state.support.total || 0) / perPage));
    if (page > maxPage) return;
    state.support.loading = true;
    var btn = $('supLoadAll');
    btn.disabled = true;
    btn.textContent = '불러오는 중… (' + page + '/' + maxPage + ')';
    var chain = Promise.resolve();
    var p;
    for (p = page; p <= maxPage; p++) {
      chain = chain.then(makePageLoader(p, maxPage));
    }
    chain
      .then(function () {
        state.support.loading = false;
        state.support.loadedPages = maxPage;
        renderSupport();
      })
      .catch(function () {
        state.support.loading = false;
        renderSupport();
        toast('일부 목록을 불러오지 못했습니다');
      });
  }

  function makePageLoader(page, maxPage) {
    return function () {
      var btn = $('supLoadAll');
      if (btn) btn.textContent = '불러오는 중… (' + page + '/' + maxPage + ')';
      return fetchSupportPage(page, 1000).then(function (res) {
        state.support.items = state.support.items.concat(res.items);
        state.support.loadedPages = page;
      });
    };
  }

  function supportFiltered() {
    var q = String(($('supSearch') && $('supSearch').value) || '')
      .trim()
      .toLowerCase();
    var field = state.support.field || '전체';
    var kwOnly = $('supKeywordOnly') ? $('supKeywordOnly').checked : false;
    var keywords = (state.settings.keywords || []).filter(function (k) {
      return String(k).trim();
    });
    var out = [];
    var i;
    for (i = 0; i < state.support.items.length; i++) {
      var it = state.support.items[i];
      var hay = (it.name + ' ' + it.purpose + ' ' + it.target + ' ' + it.content + ' ' + it.field).toLowerCase();
      if (q && hay.indexOf(q) < 0) continue;
      if (field !== '전체' && it.field !== field) continue;
      if (kwOnly && keywords.length) {
        var hit = false;
        var j;
        for (j = 0; j < keywords.length; j++) {
          if (hay.indexOf(String(keywords[j]).toLowerCase()) >= 0) {
            hit = true;
            break;
          }
        }
        if (!hit) continue;
      }
      out.push(it);
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   * 9. 알림 계산
   * ------------------------------------------------------------------ */
  function computeAlerts(w, settings) {
    var out = [];
    if (!w) return out;
    var s = settings || state.settings;
    if (w.dust) {
      if (w.dust.pm25 !== null && w.dust.pm25 !== undefined && w.dust.pm25 >= s.pm25) {
        out.push({
          key: 'pm25',
          text: '초미세먼지 ' + gradeLabel(w.dust.g25) + ' (' + round1(w.dust.pm25) + '㎍/㎥) — 마스크를 챙기세요'
        });
      }
      if (w.dust.pm10 !== null && w.dust.pm10 !== undefined && w.dust.pm10 >= s.pm10) {
        out.push({
          key: 'pm10',
          text: '미세먼지 ' + gradeLabel(w.dust.g10) + ' (' + round1(w.dust.pm10) + '㎍/㎥)'
        });
      }
    }
    if (w.gap !== null && w.gap !== undefined && w.gap >= s.gap) {
      out.push({ key: 'gap', text: '일교차 ' + round1(w.gap) + '℃ — 겉옷을 챙기세요' });
    }
    if (w.rain !== null && w.rain !== undefined && w.rain >= s.rain) {
      out.push({ key: 'rain', text: '강수확률 ' + Math.round(w.rain) + '% — 우산을 챙기세요' });
    }
    return out;
  }

  function maybeNotify() {
    if (!state.settings.notify) return;
    if (!('Notification' in window) || window.Notification.permission !== 'granted') return;
    var alerts = computeAlerts(state.weather);
    if (!alerts.length) return;
    var today = dayKey(new Date());
    var sig = alerts
      .map(function (a) {
        return a.key;
      })
      .join('|');
    var last = readJSON(KEY.notified, null);
    if (last && last.date === today && last.sig === sig) return;
    writeJSON(KEY.notified, { date: today, sig: sig });
    sendNotification(
      '나의 하루 · 오늘의 알림',
      alerts
        .map(function (a) {
          return a.text;
        })
        .join(' / ')
    );
  }

  function sendNotification(title, body) {
    if (!('Notification' in window) || window.Notification.permission !== 'granted') return;
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.ready
      .then(function (reg) {
        if (!reg || typeof reg.showNotification !== 'function') return null;
        return reg.showNotification(title, {
          body: body,
          icon: 'icon.svg',
          badge: 'icon.svg',
          tag: 'myday-daily',
          renotify: false,
          data: { url: './' }
        });
      })
      .catch(function () {
        /* 알림 실패는 조용히 무시 */
      });
  }

  /* ------------------------------------------------------------------ *
   * 10. AI 비서
   * ------------------------------------------------------------------ */
  function buildBrief(w) {
    if (!w) return '날씨를 불러오면 오늘 하루 요약을 보여드려요.';
    var bits = [];
    if (w.now && w.now.temp !== null) {
      bits.push('지금 ' + round1(w.now.temp) + '℃, ' + w.now.desc + '.');
    }
    if (w.gap !== null && w.gap !== undefined) {
      bits.push('일교차 ' + round1(w.gap) + '℃.');
    }
    if (w.rain !== null && w.rain !== undefined) {
      bits.push('강수확률 ' + Math.round(w.rain) + '%.');
    }
    if (w.dust && w.dust.pm25 !== null) {
      bits.push('초미세먼지 ' + gradeLabel(w.dust.g25) + '.');
    }
    var alerts = computeAlerts(w);
    if (alerts.length) {
      bits.push('알림 ' + alerts.length + '건이 있어요.');
    } else {
      bits.push('특별한 주의 알림은 없어요.');
    }
    return bits.join(' ');
  }

  function buildContext() {
    var w = state.weather;
    var now = new Date();
    var lines = [];
    var names = ['일', '월', '화', '수', '목', '금', '토'];
    lines.push(
      '[대시보드 데이터] ' +
        PLACE.name +
        ' · ' +
        now.getFullYear() +
        '년 ' +
        (now.getMonth() + 1) +
        '월 ' +
        now.getDate() +
        '일 (' +
        names[now.getDay()] +
        ') ' +
        pad2(now.getHours()) +
        ':' +
        pad2(now.getMinutes())
    );
    if (w) {
      var n = w.now || {};
      lines.push(
        '- 날씨(' +
          w.sourceLabel +
          '): ' +
          (n.temp === null ? '?' : round1(n.temp)) +
          '℃, ' +
          (n.desc || '') +
          ', 체감 ' +
          (n.feels === null ? '?' : round1(n.feels)) +
          '℃, 습도 ' +
          (n.humidity === null ? '?' : Math.round(n.humidity)) +
          '%, 바람 ' +
          (n.wind === null ? '?' : round1(n.wind)) +
          'km/h'
      );
      if (w.dust) {
        lines.push(
          '- 미세먼지: PM2.5 ' +
            (w.dust.pm25 === null ? '?' : round1(w.dust.pm25)) +
            '㎍/㎥(' +
            gradeLabel(w.dust.g25) +
            '), PM10 ' +
            (w.dust.pm10 === null ? '?' : round1(w.dust.pm10)) +
            '㎍/㎥(' +
            gradeLabel(w.dust.g10) +
            ') · 측정 ' +
            (w.dust.station || '-')
        );
      }
      if (w.gap !== null && w.gap !== undefined) lines.push('- 오늘 일교차: ' + round1(w.gap) + '℃');
      if (w.rain !== null && w.rain !== undefined) lines.push('- 오늘 최대 강수확률: ' + Math.round(w.rain) + '%');
      if (w.hourly && w.hourly.length) {
        lines.push(
          '- 시간별: ' +
            w.hourly
              .slice(0, 8)
              .map(function (h) {
                return h.label + ' ' + (h.temp === null ? '?' : round1(h.temp)) + '°' + (h.pop ? ' ' + h.pop + '%' : '');
              })
              .join(' · ')
        );
      }
      if (w.daily && w.daily.length) {
        lines.push(
          '- 주간: ' +
            w.daily
              .slice(0, 7)
              .map(function (d) {
                return (
                  d.label +
                  ' ' +
                  (d.max === null ? '?' : round1(d.max)) +
                  '/' +
                  (d.min === null ? '?' : round1(d.min)) +
                  '° ' +
                  (d.pop === null ? '' : d.pop + '%')
                );
              })
              .join(' · ')
        );
      }
    } else {
      lines.push('- 날씨: 아직 불러오지 못함');
    }
    var news = state.news[state.newsCat];
    if (news && news.items && news.items.length) {
      lines.push(
        '- 주요 뉴스: ' +
          news.items
            .slice(0, 5)
            .map(function (it, i) {
              return i + 1 + ') ' + it.title + ' (' + (it.source || '') + ')';
            })
            .join(' / ')
      );
    }
    var sup = supportFiltered();
    if (sup.length) {
      lines.push(
        '- 지원사업 후보(키워드 ' +
          (state.settings.keywords || []).join('/') +
          '): ' +
          sup
            .slice(0, 5)
            .map(function (s, i) {
              return i + 1 + ') ' + s.name + (s.agency ? ' - ' + s.agency : '');
            })
            .join(' / ')
      );
    } else if (!state.settings.govKey) {
      lines.push('- 지원사업: 공공데이터 키 미설정으로 비어 있음');
    }
    var alerts = computeAlerts(w);
    if (alerts.length) {
      lines.push(
        '- 기준 초과 알림: ' +
          alerts
            .map(function (a) {
              return a.text;
            })
            .join(' / ')
      );
    }
    return lines.join('\n');
  }

  function systemPrompt() {
    return (
      '너는 사용자의 개인 비서다. 이름은 "나의 하루"다.\n' +
      '아래 [대시보드 데이터]를 근거로 한국어 존댓말로 짧고 실용적으로 답한다.\n' +
      '규칙: 1) 데이터에 없는 값은 추측하지 말고 모른다고 말한다. 2) 답은 기본 3~6줄, 필요하면 목록. ' +
      '3) 숫자는 데이터의 값을 그대로 인용한다. 4) 의료·법률·투자 판단은 단정하지 않고 참고용임을 밝힌다.\n\n' +
      buildContext()
    );
  }

  function sendChat(text) {
    var msg = String(text || '').trim();
    if (!msg || state.chatBusy) return;
    if (!state.settings.openaiKey) {
      toast('설정 탭에서 OpenAI API 키를 먼저 저장해 주세요');
      switchTab('settings');
      return;
    }
    state.chat.push({ role: 'user', content: msg });
    state.chatBusy = true;
    renderChat();

    var history = state.chat
      .filter(function (m) {
        return m.role === 'user' || m.role === 'assistant';
      })
      .slice(-10)
      .map(function (m) {
        return { role: m.role, content: m.content };
      });
    var body = {
      model: state.settings.model || 'gpt-4o-mini',
      messages: [{ role: 'system', content: systemPrompt() }].concat(history),
      temperature: 0.6
    };

    window
      .fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + state.settings.openaiKey
        },
        body: JSON.stringify(body)
      })
      .then(function (res) {
        return res.text().then(function (t) {
          var j = null;
          try {
            j = JSON.parse(t);
          } catch (e) {
            j = null;
          }
          if (!res.ok) {
            var m = j && j.error && j.error.message ? j.error.message : 'HTTP ' + res.status;
            var err = new Error(m);
            err.status = res.status;
            throw err;
          }
          if (!j || !j.choices || !j.choices[0] || !j.choices[0].message) {
            throw new Error('응답 형식이 올바르지 않습니다');
          }
          return String(j.choices[0].message.content || '').trim();
        });
      })
      .then(function (answer) {
        state.chat.push({ role: 'assistant', content: answer || '(빈 응답)' });
        if (state.chat.length > 40) state.chat = state.chat.slice(-40);
        state.chatBusy = false;
        renderChat();
      })
      .catch(function (err) {
        state.chatBusy = false;
        state.chat.push({ role: 'error', content: chatErrorText(err) });
        renderChat();
      });
  }

  function chatErrorText(err) {
    var s = err && err.status;
    if (s === 401) return 'API 키가 올바르지 않습니다(401). 설정 탭에서 키를 확인해 주세요.';
    if (s === 403) return '이 키로는 해당 모델을 쓸 수 없습니다(403). 모델을 바꿔 보세요.';
    if (s === 404) return '모델을 찾을 수 없습니다(404). 모델 선택을 확인해 주세요.';
    if (s === 429) return '요청 한도 또는 결제 한도에 걸렸습니다(429). 잠시 후 다시 시도해 주세요.';
    if (s >= 500) return 'OpenAI 서버 오류(' + s + ')입니다. 잠시 후 다시 시도해 주세요.';
    return '연결 실패: ' + (err && err.message ? err.message : '알 수 없는 오류');
  }

  function testOpenAI() {
    var key = state.settings.openaiKey;
    if (!key) {
      toast('먼저 OpenAI API 키를 저장해 주세요');
      return;
    }
    $('chatStatus').textContent = '확인 중…';
    window
      .fetch('https://api.openai.com/v1/models', {
        headers: { Authorization: 'Bearer ' + key }
      })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (j) {
        var n = j && j.data ? j.data.length : 0;
        $('chatStatus').textContent = '연결됨';
        $('chatHint').textContent = '연결 테스트 성공 · 사용 가능한 모델 ' + n + '개. 아래에 질문을 입력해 보세요.';
        toast('OpenAI 연결 성공');
      })
      .catch(function (err) {
        $('chatStatus').textContent = '연결 실패';
        $('chatHint').textContent = '연결 테스트 실패: ' + chatErrorText(err);
        toast('연결 실패');
      });
  }

  /* ------------------------------------------------------------------ *
   * 11. 렌더링
   * ------------------------------------------------------------------ */
  var WEEK = ['일', '월', '화', '수', '목', '금', '토'];

  function setText(id, value) {
    var el = $(id);
    if (el) el.textContent = value === null || value === undefined ? '–' : String(value);
  }

  function renderHeader() {
    var now = new Date();
    setText('topbarDate', (now.getMonth() + 1) + '월 ' + now.getDate() + '일 (' + WEEK[now.getDay()] + ')');
    setText('topbarPlace', PLACE.name);
  }

  function renderWeather() {
    var w = state.weather;
    if (!w) return;
    var n = w.now || {};
    setText('weatherTemp', n.temp === null ? '–' : round1(n.temp));
    setText('weatherDesc', n.desc || '–');
    setText('weatherIcon', n.icon || '🌤️');
    setText('weatherFeels', n.feels === null || n.feels === undefined ? '–' : round1(n.feels) + '°');
    setText('weatherHumidity', n.humidity === null || n.humidity === undefined ? '–' : Math.round(n.humidity) + '%');
    setText('weatherWind', n.wind === null || n.wind === undefined ? '–' : round1(n.wind) + '㎞/h');
    setText('weatherGap', w.gap === null || w.gap === undefined ? '–' : round1(w.gap) + '℃');
    setText('homeSource', w.sourceLabel || '–');
    setText('homeUpdated', w.updated ? w.updated + ' 기준' : '–');
    setText('dailyCaption', w.dailyCaption || '');

    /* 미세먼지 */
    var d = w.dust;
    var box25 = $('dustBox25');
    var box10 = $('dustBox10');
    if (d) {
      setText('dustPM25', d.pm25 === null ? '–' : round1(d.pm25));
      setText('dustPM10', d.pm10 === null ? '–' : round1(d.pm10));
      setText('dustPM25Grade', gradeLabel(d.g25));
      setText('dustPM10Grade', gradeLabel(d.g10));
      setText('dustStation', d.station || '');
      box25.className = 'dust-box' + (d.g25 ? ' g' + d.g25 : '');
      box10.className = 'dust-box' + (d.g10 ? ' g' + d.g10 : '');
      renderSpark('dustTrend25', d.trend25);
      renderSpark('dustTrend10', d.trend10);
    } else {
      setText('dustPM25', '–');
      setText('dustPM10', '–');
      setText('dustPM25Grade', '정보 없음');
      setText('dustPM10Grade', '정보 없음');
      setText('dustStation', '');
      box25.className = 'dust-box';
      box10.className = 'dust-box';
      renderSpark('dustTrend25', []);
      renderSpark('dustTrend10', []);
    }

    /* 시간별 */
    var hEl = $('hourlyList');
    if (hEl) {
      var html = '';
      var i;
      for (i = 0; i < w.hourly.length; i++) {
        var h = w.hourly[i];
        var ico = h.code !== null && h.code !== undefined ? wmoIcon(h.code, false) : h.icon || '🌡️';
        if (h.desc) ico = kmaIconByDesc(h.desc);
        html +=
          '<div class="hour-item' +
          (i === 0 ? ' is-now' : '') +
          '">' +
          '<span class="hour-time">' +
          esc(i === 0 ? '지금' : h.label) +
          '</span>' +
          '<span class="hour-ico" aria-hidden="true">' +
          esc(ico) +
          '</span>' +
          '<span class="hour-temp">' +
          (h.temp === null ? '–' : Math.round(h.temp) + '°') +
          '</span>' +
          '<span class="hour-pop">' +
          (h.pop ? h.pop + '%' : '') +
          '</span>' +
          '</div>';
      }
      hEl.innerHTML = html;
    }

    /* 주간 */
    var dEl = $('dailyList');
    if (dEl) {
      var gMin = Infinity;
      var gMax = -Infinity;
      for (i = 0; i < w.daily.length; i++) {
        var dd = w.daily[i];
        if (dd.min !== null && dd.min < gMin) gMin = dd.min;
        if (dd.max !== null && dd.max > gMax) gMax = dd.max;
      }
      if (!isFinite(gMin)) gMin = 0;
      if (!isFinite(gMax)) gMax = 1;
      var span = Math.max(gMax - gMin, 0.1);
      var rows = '';
      for (i = 0; i < w.daily.length; i++) {
        var day = w.daily[i];
        var left = day.min === null ? 0 : ((day.min - gMin) / span) * 100;
        var width = day.min === null || day.max === null ? 6 : ((day.max - day.min) / span) * 100;
        if (width < 4) width = 4;
        rows +=
          '<li class="daily-row">' +
          '<span class="daily-day' +
          (i === 0 ? ' is-today' : '') +
          '">' +
          esc(day.label) +
          '</span>' +
          '<span class="daily-ico" aria-hidden="true">' +
          esc(day.code !== null && day.code !== undefined ? wmoIcon(day.code, false) : kmaIconByDesc(day.desc)) +
          '</span>' +
          '<span class="daily-pop">' +
          (day.pop ? day.pop + '%' : '') +
          '</span>' +
          '<span class="daily-track"><span class="daily-fill" style="left:' +
          left.toFixed(1) +
          '%;width:' +
          width.toFixed(1) +
          '%"></span></span>' +
          '<span class="daily-max">' +
          (day.max === null ? '–' : Math.round(day.max) + '°') +
          ' <span class="daily-min">' +
          (day.min === null ? '–' : Math.round(day.min) + '°') +
          '</span></span>' +
          '</li>';
      }
      dEl.innerHTML = rows;
    }

    setText('briefText', buildBrief(w));
  }

  function kmaIconByDesc(desc) {
    var s = String(desc || '');
    if (s.indexOf('비') >= 0 && s.indexOf('눈') >= 0) return '🌨️';
    if (s.indexOf('소나기') >= 0) return '🌦️';
    if (s.indexOf('비') >= 0) return '🌧️';
    if (s.indexOf('눈') >= 0) return '❄️';
    if (s.indexOf('구름많') >= 0) return '⛅';
    if (s.indexOf('흐림') >= 0) return '☁️';
    if (s.indexOf('맑음') >= 0) return '☀️';
    return '🌤️';
  }

  function renderSpark(id, values) {
    var el = $(id);
    if (!el) return;
    if (!values || !values.length) {
      el.innerHTML = '';
      return;
    }
    var max = Math.max.apply(null, values);
    var min = Math.min.apply(null, values);
    var span = Math.max(max - min, 1);
    var html = '';
    var i;
    for (i = 0; i < values.length; i++) {
      var h = 22 + Math.round(((values[i] - min) / span) * 78);
      html +=
        '<span class="spark-bar' +
        (i === values.length - 1 ? ' is-now' : '') +
        '" style="height:' +
        h +
        '%"></span>';
    }
    el.innerHTML = html;
  }

  function renderAlerts() {
    var alerts = computeAlerts(state.weather);
    var banner = $('alertBanner');
    var list = $('alertList');
    if (!banner || !list) return;
    if (!alerts.length) {
      banner.hidden = true;
      list.innerHTML = '';
      return;
    }
    var html = '';
    var i;
    for (i = 0; i < alerts.length; i++) {
      html += '<li>' + esc(alerts[i].text) + '</li>';
    }
    list.innerHTML = html;
    banner.hidden = false;
  }

  function renderNews() {
    var cats = $('newsCats');
    if (cats) {
      var html = '';
      var k;
      for (k in NEWS_FEEDS) {
        if (!Object.prototype.hasOwnProperty.call(NEWS_FEEDS, k)) continue;
        html +=
          '<button class="chip' +
          (k === state.newsCat ? ' is-active' : '') +
          '" type="button" data-cat="' +
          k +
          '" role="tab" aria-selected="' +
          (k === state.newsCat) +
          '">' +
          esc(NEWS_FEEDS[k].label) +
          '</button>';
      }
      cats.innerHTML = html;
    }
    setText('newsTitle', (NEWS_FEEDS[state.newsCat] || NEWS_FEEDS.main).label + ' 뉴스');
    var list = $('newsList');
    if (!list) return;
    var entry = state.news[state.newsCat];
    if (!entry || !entry.items || !entry.items.length) {
      list.innerHTML = '';
      return;
    }
    var out = '';
    var i;
    for (i = 0; i < entry.items.length; i++) {
      var it = entry.items[i];
      out +=
        '<li class="news-item">' +
        '<a class="news-link" href="' +
        esc(it.link) +
        '" target="_blank" rel="noopener noreferrer">' +
        '<span class="news-title">' +
        esc(it.title) +
        '</span>' +
        '<span class="news-meta"><span class="news-source">' +
        esc(it.source || 'Google 뉴스') +
        '</span><span>' +
        esc(it.when ? timeAgo(new Date(it.when)) : '') +
        '</span></span>' +
        '</a>' +
        '</li>';
    }
    list.innerHTML = out;
    $('newsStatus').textContent = entry.items.length + '건 · ' + timeAgo(new Date(entry.ts));
    $('newsStatus').className = 'status-line';
  }

  function renderSupport() {
    var notice = $('supKeyNotice');
    var list = $('supList');
    var status = $('supStatus');
    var btn = $('supLoadAll');
    if (!list) return;
    setText('supKeywordLabel', (state.settings.keywords || []).join(', '));

    if (!state.settings.govKey) {
      notice.hidden = false;
      if (btn) btn.hidden = true;
      list.innerHTML = exampleSupportHtml();
      status.textContent = '아래는 예시 카드입니다. 키를 넣으면 실제 공고가 표시됩니다.';
      status.className = 'status-line';
      setText('supCount', '예시');
      renderFieldChips([]);
      return;
    }
    notice.hidden = true;

    if (state.support.error) {
      status.textContent = '지원사업을 불러오지 못했습니다: ' + state.support.error;
      status.className = 'status-line is-error';
      list.innerHTML = '';
      setText('supCount', '오류');
      return;
    }
    if (state.support.loading && !state.support.items.length) {
      status.textContent = '불러오는 중…';
      status.className = 'status-line';
      return;
    }

    var filtered = supportFiltered();
    var shown = filtered.slice(0, 50);
    var out = '';
    var i;
    for (i = 0; i < shown.length; i++) {
      out += supportItemHtml(shown[i]);
    }
    if (!filtered.length) {
      out =
        '<li class="sup-item"><p class="sup-title">조건에 맞는 지원사업이 없습니다</p>' +
        '<p class="sup-purpose">검색어를 바꾸거나 ‘관심 키워드만 보기’를 해제해 보세요.</p></li>';
    }
    list.innerHTML = out;
    status.textContent =
      '조건에 맞는 ' +
      filtered.length +
      '건 · 불러온 목록 ' +
      state.support.items.length +
      '건 / 전체 ' +
      state.support.total +
      '건';
    status.className = 'status-line';
    setText('supCount', filtered.length + '건');
    renderFieldChips(state.support.items);

    if (btn) {
      var more = state.support.total > state.support.items.length && !state.support.loading;
      btn.hidden = !more;
      btn.disabled = state.support.loading;
      if (more) btn.textContent = '전체 목록 더 불러오기 (' + state.support.total + '건)';
    }
  }

  function renderFieldChips(items) {
    var el = $('supFields');
    if (!el) return;
    var seen = {};
    var fields = [];
    var i;
    for (i = 0; i < items.length; i++) {
      var f = items[i].field;
      if (f && !seen[f]) {
        seen[f] = true;
        fields.push(f);
      }
      if (fields.length >= 10) break;
    }
    var html = '<button class="chip' + (state.support.field === '전체' ? ' is-active' : '') + '" type="button" data-field="전체">전체</button>';
    for (i = 0; i < fields.length; i++) {
      html +=
        '<button class="chip' +
        (state.support.field === fields[i] ? ' is-active' : '') +
        '" type="button" data-field="' +
        esc(fields[i]) +
        '">' +
        esc(fields[i]) +
        '</button>';
    }
    el.innerHTML = html;
  }

  function supportItemHtml(it) {
    var tags = '';
    if (it.field) tags += '<span class="tag tag-field">' + esc(it.field) + '</span>';
    if (it.type) tags += '<span class="tag">' + esc(it.type) + '</span>';
    if (it.userType) tags += '<span class="tag">' + esc(it.userType) + '</span>';
    if (it.deadline) tags += '<span class="tag">' + esc(clip(it.deadline, 28)) + '</span>';
    return (
      '<li class="sup-item">' +
      '<div class="sup-top"><div>' +
      '<p class="sup-title">' +
      esc(it.name) +
      '</p>' +
      '<p class="sup-agency">' +
      esc([it.agency, it.dept].filter(Boolean).join(' · ')) +
      '</p>' +
      '</div></div>' +
      (it.purpose ? '<p class="sup-purpose">' + esc(it.purpose) + '</p>' : '') +
      (tags ? '<div class="sup-tags">' + tags + '</div>' : '') +
      (it.url
        ? '<a class="sup-link" href="' +
          esc(it.url) +
          '" target="_blank" rel="noopener noreferrer">자세히 보기 →</a>'
        : '') +
      '</li>'
    );
  }

  function exampleSupportHtml() {
    var samples = [
      {
        name: '청년 주거급여 분리지급 (예시)',
        agency: '국토교통부',
        field: '주거',
        purpose: '부모와 따로 사는 청년에게 주거급여를 별도로 지급하는 제도입니다. 실제 공고는 키를 넣으면 표시됩니다.',
        tags: ['주거', '청년']
      },
      {
        name: '아동수당 지급 (예시)',
        agency: '보건복지부',
        field: '보육·교육',
        purpose: '만 8세 미만 아동에게 매월 수당을 지급하는 제도입니다. 예시 카드입니다.',
        tags: ['육아', '아동']
      },
      {
        name: '청년도약계좌 (예시)',
        agency: '금융위원회',
        field: '일자리·창업',
        purpose: '청년의 중장기 자산 형성을 돕는 적립식 상품입니다. 예시 카드입니다.',
        tags: ['청년', '금융']
      }
    ];
    var out = '';
    var i;
    for (i = 0; i < samples.length; i++) {
      var s = samples[i];
      var tags = '<span class="tag tag-field">' + esc(s.field) + '</span>';
      var j;
      for (j = 0; j < s.tags.length; j++) tags += '<span class="tag">' + esc(s.tags[j]) + '</span>';
      out +=
        '<li class="sup-item is-example">' +
        '<p class="sup-title">' +
        esc(s.name) +
        '</p>' +
        '<p class="sup-agency">' +
        esc(s.agency) +
        '</p>' +
        '<p class="sup-purpose">' +
        esc(s.purpose) +
        '</p>' +
        '<div class="sup-tags">' +
        tags +
        '</div>' +
        '</li>';
    }
    return out;
  }

  function renderChat() {
    var log = $('chatLog');
    if (!log) return;
    var html = '';
    var i;
    for (i = 0; i < state.chat.length; i++) {
      var m = state.chat[i];
      var cls = m.role === 'user' ? 'msg msg-user' : m.role === 'error' ? 'msg msg-error' : 'msg msg-bot';
      html += '<div class="' + cls + '">' + esc(m.content) + '</div>';
    }
    if (state.chatBusy) {
      html += '<div class="msg msg-typing">답변을 작성하고 있어요…</div>';
    }
    log.innerHTML = html;
    window.scrollTo(0, document.body.scrollHeight);
  }

  function renderQuick() {
    var el = $('chatQuick');
    if (!el) return;
    var html = '';
    var i;
    for (i = 0; i < QUICK_QUESTIONS.length; i++) {
      html += '<button class="quick-btn" type="button" data-q="' + esc(QUICK_QUESTIONS[i]) + '">' + esc(QUICK_QUESTIONS[i]) + '</button>';
    }
    el.innerHTML = html;
  }

  function renderSettings() {
    var s = state.settings;
    setText('setGovState', s.govKey ? '저장됨: ' + maskKey(s.govKey) : '저장된 키 없음');
    setText('setOpenaiState', s.openaiKey ? '저장됨: ' + maskKey(s.openaiKey) : '저장된 키 없음');
    setText('setSourceInfo', s.govKey ? '현재: 기상청 단기예보 · 에어코리아 (키 설정됨)' : '현재: Open-Meteo (키 불필요)');
    var pm25 = $('setThPM25');
    if (pm25) pm25.value = s.pm25;
    var pm10 = $('setThPM10');
    if (pm10) pm10.value = s.pm10;
    var gap = $('setThGap');
    if (gap) gap.value = s.gap;
    var rain = $('setThRain');
    if (rain) rain.value = s.rain;
    var kw = $('setKeywords');
    if (kw) kw.value = (s.keywords || []).join(', ');
    var model = $('chatModel');
    if (model) model.value = s.model || 'gpt-4o-mini';
    setText('chatStatus', s.openaiKey ? '키 설정됨' : '키 없음');
    renderNotifyState();
  }

  function renderNotifyState() {
    var el = $('notifyState');
    if (!el) return;
    if (!('Notification' in window)) {
      el.textContent = '이 브라우저는 알림을 지원하지 않습니다';
      return;
    }
    var p = window.Notification.permission;
    var label = p === 'granted' ? '허용됨' : p === 'denied' ? '차단됨(브라우저 설정에서 변경)' : '아직 요청하지 않음';
    el.textContent = '알림 권한: ' + label + ' · 기준 초과 시 하루 1회';
    var btn = $('notifyBtn');
    if (btn) btn.textContent = p === 'granted' ? '테스트 알림 보내기' : '알림 허용하기';
  }

  /* ------------------------------------------------------------------ *
   * 12. 탭/토스트/기타 UI
   * ------------------------------------------------------------------ */
  function switchTab(name) {
    state.tab = name;
    var panels = ['home', 'news', 'support', 'assistant', 'settings'];
    var i;
    for (i = 0; i < panels.length; i++) {
      var p = $('tab-' + panels[i]);
      if (p) p.hidden = panels[i] !== name;
      var b = $('tabbtn-' + panels[i]);
      if (b) {
        if (panels[i] === name) {
          b.className = 'tab-btn is-active';
          b.setAttribute('aria-selected', 'true');
        } else {
          b.className = 'tab-btn';
          b.setAttribute('aria-selected', 'false');
        }
      }
    }
    window.scrollTo(0, 0);
    if (name === 'news' && !state.newsLoaded) {
      state.newsLoaded = true;
      loadNews(state.newsCat);
    }
    if (name === 'support' && !state.supportLoaded) {
      state.supportLoaded = true;
      loadSupport(false);
    }
  }

  var toastTimer = null;
  function toast(msg) {
    var el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      el.hidden = true;
    }, 3200);
  }

  function setRefreshSpinning(onOff) {
    var btn = $('refreshBtn');
    if (!btn) return;
    if (onOff) btn.classList.add('is-spinning');
    else btn.classList.remove('is-spinning');
  }

  function refreshCurrent() {
    var tab = state.tab;
    if (tab === 'news') {
      state.newsLoaded = true;
      loadNews(state.newsCat, true);
      return;
    }
    if (tab === 'support') {
      loadSupport(true);
      return;
    }
    loadWeather(true);
    loadNews(state.newsCat, true).catch(function () {});
  }

  /* ------------------------------------------------------------------ *
   * 13. 이벤트
   * ------------------------------------------------------------------ */
  function bindEvents() {
    var tabbar = $('tabbar');
    if (tabbar) {
      tabbar.addEventListener('click', function (e) {
        var t = e.target;
        var name = null;
        if (t && typeof t.closest === 'function') {
          var hit = t.closest('[data-tab]');
          if (hit) name = hit.getAttribute('data-tab');
        } else {
          while (t && t !== tabbar) {
            if (t.getAttribute) {
              name = t.getAttribute('data-tab');
              if (name) break;
            }
            t = t.parentNode;
          }
        }
        if (name) switchTab(name);
      });
    }

    on($('refreshBtn'), 'click', refreshCurrent);
    on($('alertClose'), 'click', function () {
      var b = $('alertBanner');
      if (b) b.hidden = true;
    });

    on($('briefAskBtn'), 'click', function () {
      switchTab('assistant');
      sendChat('오늘 날씨와 미세먼지를 보고 하루 계획을 짧게 짜줘');
    });

    var newsCats = $('newsCats');
    if (newsCats) {
      newsCats.addEventListener('click', function (e) {
        var t = e.target;
        while (t && t !== newsCats && !t.getAttribute) t = t.parentNode;
        if (!t || t === newsCats) return;
        var cat = t.getAttribute('data-cat');
        if (!cat) return;
        state.newsCat = cat;
        renderNews();
        loadNews(cat, false);
      });
    }
    on($('newsRefresh'), 'click', function () {
      loadNews(state.newsCat, true).catch(function () {});
    });

    var supFields = $('supFields');
    if (supFields) {
      supFields.addEventListener('click', function (e) {
        var t = e.target;
        while (t && t !== supFields && !t.getAttribute) t = t.parentNode;
        if (!t || t === supFields) return;
        var f = t.getAttribute('data-field');
        if (f === null) return;
        state.support.field = f;
        renderSupport();
      });
    }

    var searchTimer = null;
    on($('supSearch'), 'input', function () {
      if (searchTimer) window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(function () {
        renderSupport();
      }, 250);
    });
    on($('supSearchBtn'), 'click', function () {
      renderSupport();
    });
    on($('supKeywordOnly'), 'change', function () {
      renderSupport();
    });
    on($('supLoadAll'), 'click', loadSupportAll);

    on($('chatForm'), 'submit', function (e) {
      if (e && e.preventDefault) e.preventDefault();
      var input = $('chatInput');
      if (!input) return;
      var v = input.value;
      input.value = '';
      sendChat(v);
    });
    var quick = $('chatQuick');
    if (quick) {
      quick.addEventListener('click', function (e) {
        var t = e.target;
        while (t && t !== quick && !t.getAttribute) t = t.parentNode;
        if (!t || t === quick) return;
        var q = t.getAttribute('data-q');
        if (q) sendChat(q);
      });
    }
    on($('chatTest'), 'click', testOpenAI);

    on($('saveSettings'), 'click', function () {
      var g = $('setGovKey');
      var o = $('setOpenaiKey');
      var changedGov = false;
      var changedAi = false;
      if (g && g.value.trim()) {
        var gv = g.value.trim();
        if (gv !== state.settings.govKey) changedGov = true;
        state.settings.govKey = gv;
        g.value = '';
      }
      if (o && o.value.trim()) {
        var ov = o.value.trim();
        if (ov !== state.settings.openaiKey) changedAi = true;
        state.settings.openaiKey = ov;
        o.value = '';
      }
      saveSettings();
      renderSettings();
      toast('설정을 저장했습니다');
      if (changedGov) {
        try {
          window.localStorage.removeItem(KEY.weather);
          window.localStorage.removeItem(KEY.support);
          window.localStorage.removeItem(KEY.station);
        } catch (e) {}
        state.weather = null;
        state.support.items = [];
        state.support.ts = 0;
        loadWeather(true).catch(function () {});
        if (state.supportLoaded) loadSupport(true);
      }
      if (changedAi) setText('chatStatus', '키 설정됨');
    });

    on($('setGovClear'), 'click', function () {
      state.settings.govKey = '';
      saveSettings();
      renderSettings();
      try {
        window.localStorage.removeItem(KEY.weather);
        window.localStorage.removeItem(KEY.support);
        window.localStorage.removeItem(KEY.station);
      } catch (e) {}
      state.weather = null;
      loadWeather(true).catch(function () {});
      toast('공공데이터 키를 삭제했습니다');
    });

    on($('setOpenaiClear'), 'click', function () {
      state.settings.openaiKey = '';
      saveSettings();
      renderSettings();
      toast('OpenAI 키를 삭제했습니다');
    });

    on($('setGovToggle'), 'click', function () {
      var el = $('setGovKey');
      var btn = $('setGovToggle');
      if (!el || !btn) return;
      var show = el.type === 'password';
      el.type = show ? 'text' : 'password';
      btn.textContent = show ? '숨기기' : '보기';
    });
    on($('setOpenaiToggle'), 'click', function () {
      var el = $('setOpenaiKey');
      var btn = $('setOpenaiToggle');
      if (!el || !btn) return;
      var show = el.type === 'password';
      el.type = show ? 'text' : 'password';
      btn.textContent = show ? '숨기기' : '보기';
    });

    on($('saveAlerts'), 'click', function () {
      var pm25 = toNum($('setThPM25') ? $('setThPM25').value : null);
      var pm10 = toNum($('setThPM10') ? $('setThPM10').value : null);
      var gap = toNum($('setThGap') ? $('setThGap').value : null);
      var rain = toNum($('setThRain') ? $('setThRain').value : null);
      state.settings.pm25 = pm25 === null ? DEFAULTS.pm25 : pm25;
      state.settings.pm10 = pm10 === null ? DEFAULTS.pm10 : pm10;
      state.settings.gap = gap === null ? DEFAULTS.gap : gap;
      state.settings.rain = rain === null ? DEFAULTS.rain : rain;
      var kwRaw = $('setKeywords') ? $('setKeywords').value : '';
      state.settings.keywords = kwRaw
        .split(',')
        .map(function (k) {
          return k.trim();
        })
        .filter(function (k) {
          return k.length > 0;
        });
      saveSettings();
      renderSettings();
      renderAlerts();
      renderSupport();
      toast('알림 기준을 저장했습니다');
    });

    on($('notifyBtn'), 'click', function () {
      if (!('Notification' in window)) {
        toast('이 브라우저는 알림을 지원하지 않습니다');
        return;
      }
      if (window.Notification.permission === 'granted') {
        sendNotification('나의 하루', '알림이 잘 도착합니다. 기준을 넘으면 하루 1회 알려드릴게요.');
        toast('테스트 알림을 보냈습니다');
        return;
      }
      window.Notification.requestPermission().then(function (p) {
        renderNotifyState();
        if (p === 'granted') {
          toast('알림을 허용했습니다');
          maybeNotify();
        } else {
          toast('알림이 허용되지 않았습니다');
        }
      });
    });

    on($('clearCacheBtn'), 'click', function () {
      var keys = [KEY.weather, KEY.news, KEY.support, KEY.station, KEY.notified];
      var i;
      for (i = 0; i < keys.length; i++) {
        try {
          window.localStorage.removeItem(keys[i]);
        } catch (e) {}
      }
      state.weather = null;
      state.news = {};
      state.support.items = [];
      state.support.ts = 0;
      state.chat = [];
      renderChat();
      renderWeather();
      renderAlerts();
      renderSupport();
      toast('캐시를 비웠습니다');
      loadWeather(true).catch(function () {});
    });
  }

  /* ------------------------------------------------------------------ *
   * 14. 초기화
   * ------------------------------------------------------------------ */
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost') return;
    navigator.serviceWorker
      .register('sw.js')
      .catch(function () {
        /* 등록 실패는 앱 동작에 영향 없음 */
      });
  }

  function init() {
    state.settings = loadSettings();
    renderHeader();
    renderQuick();
    bindEvents();
    renderSettings();
    renderNews();
    renderSupport();
    renderChat();
    registerServiceWorker();

    var cached = readJSON(KEY.weather, null);
    if (cached && cached.data) {
      state.weather = cached.data;
      state.weatherTs = cached.ts || 0;
      renderWeather();
      renderAlerts();
    }
    loadWeather(false).catch(function () {});
    loadNews('main').catch(function () {});

    window.setInterval(function () {
      if (document.hidden) return;
      if (Date.now() - (state.weatherTs || 0) > WEATHER_TTL) {
        loadWeather(false).catch(function () {});
      }
    }, 15 * 60 * 1000);
  }

  /* 테스트용 노출(앱 동작에는 영향 없음) */
  window.MyDay = {
    PLACE: PLACE,
    gradePM25: gradePM25,
    gradePM10: gradePM10,
    gradeLabel: gradeLabel,
    kmaToGrid: kmaToGrid,
    kmaBaseTime: kmaBaseTime,
    wmoText: wmoText,
    wmoIcon: wmoIcon,
    mapOpenMeteo: mapOpenMeteo,
    mapKma: mapKma,
    mapAirKorea: mapAirKorea,
    normalizeNewsItem: normalizeNewsItem,
    normalizeService: normalizeService,
    computeAlerts: computeAlerts,
    buildBrief: buildBrief,
    buildContext: buildContext,
    authKey: authKey,
    maskKey: maskKey,
    parseRssXml: parseRssXml,
    __state: state,
    __maybeNotify: maybeNotify,
    __loadWeather: loadWeather,
    __loadSupport: loadSupport,
    __switchTab: switchTab,
    __setSettings: function (s) {
      state.settings = s;
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, false);
  } else {
    init();
  }
})();
