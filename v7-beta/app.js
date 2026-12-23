/* 知行 V7 正式版前端 · 移动优先 · 无外部依赖 · 全部相对 URL
 * 数据契约见 RELEASE.md：data.json（compare_page 的 DATA + days/market/扩展字段）
 * 与 charts/NN.json 分片（{节点id:{price,a,b}}，行 [YYYYMMDD,o,h,l,c,白,黄,K,D,J,多空]）。
 * 缺历史一律 null，禁止补 0；所有文本经 esc() 转义后写入 innerHTML。
 */
(function () {
  'use strict';

  var LEVELS = { sw: ['L1', 'L2', 'L3'], ts: ['L1', 'L2', 'L3', 'CONCEPT'] };
  var LVL_LABEL = { L1: '一级', L2: '二级', L3: '三级', CONCEPT: '概念' };
  var SIGNAL_ORDER = ['B1严格', 'B1课程', 'B1宽', 'B2', '首砖', '长单针', '单针'];
  var PERIODS = [1, 3, 5, 10, 20, 60];
  var CUSTOM_SPANS = [2, 4, 7, 15, 30, 45, 90, 120];
  var ZOOMS = [20, 40, 60, 90, 130, 180];
  var FLOW_MIN = 20;
  var MEMBER_PAGE = 30;
  var SERIES_LABEL = { price: '板块K线', a: '活跃市值A', b: '活跃市值B' };
  var SERIES_UNIT = { price: '', a: '亿元', b: '亿元' };

  // ---------- 基础工具 ----------
  function esc(s) {
    s = String(s == null ? '' : s);
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function num(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }
  function fmt(v, nd, suffix) {
    var n = num(v);
    if (n == null) return '—';
    return n.toFixed(nd == null ? 2 : nd) + (suffix || '');
  }
  function fmtSign(v, nd, suffix) {
    var n = num(v);
    if (n == null) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(nd == null ? 2 : nd) + (suffix || '');
  }
  function cls(v) {
    var n = num(v);
    if (n == null || n === 0) return 'num';
    return n > 0 ? 'num up' : 'num down';
  }
  function pctCls(v) {
    var n = num(v);
    if (n == null || n === 0) return 'mut';
    return n > 0 ? 'up' : 'down';
  }
  function dayDisp(d) {
    d = String(d || '');
    if (d.length !== 8) return d;
    return d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8);
  }
  function shortDay(d) { return String(d || '').slice(4); }
  function el(id) { return document.getElementById(id); }
  function byId(map, id) { return Object.prototype.hasOwnProperty.call(map || {}, id) ? map[id] : null; }
  // 仅允许相对分片路径，拒绝绝对 URL / 上跳
  function safeShard(shard) {
    if (typeof shard !== 'string') return null;
    if (!/^[A-Za-z0-9][A-Za-z0-9._\/-]*$/.test(shard)) return null;
    if (shard.indexOf('..') >= 0) return null;
    return shard;
  }
  function coord(v) { return Math.round(v * 100) / 100; }

  // ---------- 全局状态 ----------
  var D = null;           // data.json
  var DAYS = [];          // 升序交易日字符串
  var DAY_INDEX = {};     // day -> index
  var SHARDS = {};        // shard -> 解析后的分片对象
  var SHARD_ERR = {};     // shard -> 错误信息
  var SHARD_WAIT = {};    // shard -> [cb]
  var SHARD_LOADER = null; // 测试注入
  var READY = false;
  var S = {
    tab: 'sector',
    fam: 'sw',
    lvl: 'L1',
    q: '',
    sig: '',
    sortKey: 'flow',
    sortDir: -1,
    period: 1,
    range: null,
    rangeError: '',
    allCols: false,
    openId: null,
    dPeriod: 1,
    memberPage: 1,
    memberSort: 'sig',
    chartSeries: 'price',
    zoom: 0,
    hover: null,
    stockSig: '',
    stockSort: 'sig',
    stockDir: -1,
    openStock: null,
    loadError: ''
  };

  // 表格列定义：base 列常显，x 列需「全部列」；official 仅 TS 概念级
  var COLS = [
    { k: 'name', label: '名称', cls: 'namecol' },
    { k: 'flow', label: '资金(亿)' },
    { k: 'streak', label: '连续' },
    { k: 'inflow', label: '流入家数%' },
    { k: 'upr', label: '上涨%' },
    { k: 'limit', label: '涨/跌停' },
    { k: 'rs5', label: 'RS5' },
    { k: 'sig', label: '买点' },
    { k: 'amt', label: '净流/成交额', x: true },
    { k: 'cap', label: '净流/市值', x: true },
    { k: 'wyr', label: '白>黄', x: true },
    { k: 'gain', label: '自算%', x: true },
    { k: 'official', label: '官方%', x: true, official: true }
  ];
  // ---------- 数据访问 ----------
  function famObj(fam) { return D && D[fam] ? D[fam] : null; }
  function nodeById(id, fam) {
    var f = famObj(fam || S.fam);
    return f && f.nodes ? byId(f.nodes, id) : null;
  }
  function famNodes() {
    var f = famObj(S.fam);
    if (!f || !f.levels) return [];
    var ids = f.levels[S.lvl] || [];
    var out = [];
    for (var i = 0; i < ids.length; i++) {
      var n = byId(f.nodes, ids[i]);
      if (n) out.push(n);
    }
    return out;
  }
  function stockOf(code) { return D && D.stocks ? byId(D.stocks, code) : null; }
  function nodeSignals(n) { return n && n.signals && typeof n.signals === 'object' ? n.signals : {}; }
  function sigCount(n) {
    var s = nodeSignals(n), t = 0;
    for (var k in s) {
      if (Object.prototype.hasOwnProperty.call(s, k)) {
        var v = num(s[k]);
        if (v != null) t += v;
      }
    }
    return t;
  }
  function nodeShard(n) {
    if (!n) return null;
    if (n.shard != null) return safeShard(n.shard);
    // 兜底：缺 shard 字段时不下钻图表，避免猜路径
    return null;
  }
  function shardKey(node) { return node.id; }
  function getShard(node) {
    var sh = nodeShard(node);
    if (!sh) return null;
    return byId(SHARDS, sh);
  }

  // ---------- 资金窗口 ----------
  // span=1 表示当日；{start,end} 表示自定义起止交易日（YYYYMMDD，含端点）。
  // 窗口内缺数据的交易日不计 0，只计入有效值并标注部分。
  function normDay(d) {
    d = String(d == null ? '' : d).replace(/-/g, '');
    return /^\d{8}$/.test(d) ? d : '';
  }
  function isRangeSpec(spec) {
    return !!(spec && typeof spec === 'object' && (spec.start || spec.end));
  }
  function rangeIndexSpan(spec) {
    var from = normDay(spec && spec.start), to = normDay(spec && spec.end);
    if (from && to && from > to) { var t = from; from = to; to = t; }
    var start = DAYS.length, end = 0, n = 0;
    for (var i = 0; i < DAYS.length; i++) {
      var d = String(DAYS[i]);
      if (from && d < from) continue;
      if (to && d > to) continue;
      if (start === DAYS.length) start = i;
      end = i + 1; n += 1;
    }
    if (!n) { start = DAYS.length; end = DAYS.length; }
    return { start: start, end: end, days: n, from: from, to: to };
  }
  function tableSpec() { return S.range ? S.range : S.period; }
  function drillSpec() { return S.range ? S.range : S.dPeriod; }
  function windowDesc(spec) {
    if (isRangeSpec(spec)) {
      var rs = rangeIndexSpan(spec);
      var a = rs.from || normDay(spec.start), b = rs.to || normDay(spec.end);
      return '区间 ' + (a ? dayDisp(a) : '—') + '~' + (b ? dayDisp(b) : '—')
        + '（' + rs.days + ' 个交易日）';
    }
    var p = Math.max(1, Math.round(Number(spec) || 1));
    return p === 1 ? '当日' : '近 ' + p + ' 日';
  }
  function flowWindow(n, span) {
    var flows = n && Array.isArray(n.flows) ? n.flows : [];
    var total = DAYS.length;
    var start, end, reqSpan, from = '', to = '';
    if (isRangeSpec(span)) {
      var rs = rangeIndexSpan(span);
      start = rs.start; end = rs.end; reqSpan = rs.days;
      from = rs.from; to = rs.to;
    } else {
      reqSpan = Math.max(1, Math.round(Number(span) || 1));
      start = Math.max(0, total - reqSpan); end = total;
    }
    var sum = 0, cnt = 0, miss = Math.max(0, reqSpan - (total - start));
    for (var i = start; i < end; i++) {
      var v = num(flows[i]);
      if (v == null) miss += 1; else { sum += v; cnt += 1; }
    }
    return {
      span: reqSpan, start: start, end: end, count: cnt, missing: miss,
      from: from, to: to, isRange: !!from,
      sum: cnt ? sum : null,
      partial: cnt > 0 && miss > 0,
      full: cnt === reqSpan && reqSpan > 0
    };
  }
  // 最近 span 个交易日的净流入（当日=flows[last]）
  function flowCell(n, span) {
    var w = flowWindow(n, span);
    if (w.sum == null) return { html: '<span class="na">—</span>', val: null };
    var html = '<span class="' + (w.sum > 0 ? 'up' : (w.sum < 0 ? 'down' : '')) + '">' + fmtSign(w.sum, 2) + '</span>';
    if (w.partial) {
      html += '<span class="part" title="窗口 ' + w.span + ' 日中有 ' + w.missing + ' 日缺历史，不补 0">部分</span>';
    }
    return { html: html, val: w.sum };
  }
  function streakText(n) {
    var v = num(n ? n.streak : null);
    if (v == null) return '<span class="na">—</span>';
    var t = Math.abs(v);
    if (v > 0) return '<span class="up">+' + t + '天</span>';
    if (v < 0) return '<span class="down">-' + t + '天</span>';
    return '<span class="mut">0天</span>';
  }
  function pctCell(v, nd) {
    var n = num(v);
    if (n == null) return '<span class="na">—</span>';
    return '<span class="' + pctCls(n) + '">' + fmtSign(n, nd == null ? 2 : nd, '%') + '</span>';
  }
  function limitCell(n) {
    var u = num(n ? n.limitUp : null), d = num(n ? n.limitDown : null);
    if (u == null && d == null) return '<span class="na">—</span>';
    return '<span class="limit-cell"><span class="up">' + (u == null ? '—' : u) + '</span>'
      + '<span class="sep">/</span><span class="down">' + (d == null ? '—' : d) + '</span></span>';
  }

  // ---------- 排序（缺失永远置底，0 是合法值） ----------
  function sortVal(n, k) {
    switch (k) {
      case 'flow': return flowWindow(n, tableSpec()).sum;
      case 'streak': return num(n.streak);
      case 'inflow': return num(n.inflowPct);
      case 'amt': return num(n.flowAmountPct);
      case 'cap': return num(n.flowCapPct);
      case 'rs5': return num(n.rs5);
      case 'limit': {
        var u = num(n.limitUp), d = num(n.limitDown);
        if (u == null || d == null) return null;
        return u - d;
      }
      case 'upr': return n.m ? num(n.m.upr) : null;
      case 'wyr': return n.m ? num(n.m.wyr) : null;
      case 'gain': return n.m ? num(n.m.gain) : null;
      case 'official': return num(n.official);
      case 'sig': return nodeSignals(n) && S.sig ? (num(nodeSignals(n)[S.sig]) || 0) : sigCount(n);
      default: return null;
    }
  }
  function sortRows(rows, k, dir) {
    rows.sort(function (a, b) {
      if (k === 'name') {
        var na = String(a.name || '').toLowerCase(), nb = String(b.name || '').toLowerCase();
        if (na === nb) {
          var ca = String(a.code || ''), cb = String(b.code || '');
          return ca < cb ? -1 : (ca > cb ? 1 : 0);
        }
        return na < nb ? -dir : dir;
      }
      var x = sortVal(a, k), y = sortVal(b, k);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      if (x === y) return 0;
      return x < y ? -dir : dir;
    });
    return rows;
  }
  function matches(n, text) {
    if (!text) return true;
    var hay = (String(n.name || '') + ' ' + String(n.code || '')).toLowerCase();
    return hay.indexOf(text) >= 0;
  }
  // 当前 fam/lvl 下过滤 + 排序后的节点（搜索名称/代码、买点信号过滤）
  function rowsFor(text, key, dir) {
    var t = String(text == null ? S.q : text || '').trim().toLowerCase();
    var rows = [];
    famNodes().forEach(function (n) {
      if (!matches(n, t)) return;
      if (S.sig) {
        var v = num(nodeSignals(n)[S.sig]);
        if (!v || v <= 0) return;
      }
      rows.push(n);
    });
    return sortRows(rows, key, dir);
  }
  function sigOptions() {
    // 当前 fam/lvl 下各买点出现频次（节点数），按固定顺序
    var counts = {};
    famNodes().forEach(function (n) {
      var s = nodeSignals(n);
      for (var i = 0; i < SIGNAL_ORDER.length; i++) {
        var nm = SIGNAL_ORDER[i];
        if (num(s[nm]) > 0) counts[nm] = (counts[nm] || 0) + 1;
      }
    });
    var out = [];
    for (var i = 0; i < SIGNAL_ORDER.length; i++) {
      if (counts[SIGNAL_ORDER[i]]) out.push({ name: SIGNAL_ORDER[i], count: counts[SIGNAL_ORDER[i]] });
    }
    return out;
  }

  // ---------- 大势（market.a=量能口径主判 / market.b=活筹口径副判） ----------
  function seriesRows(rows) {
    if (!Array.isArray(rows)) return [];
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      if (Array.isArray(rows[i]) && rows[i].length >= 5) out.push(rows[i]);
    }
    return out;
  }
  function lastRegime(rows) {
    for (var i = rows.length - 1; i >= 0; i--) {
      var v = rows[i][10];
      if (v === '多' || v === '空') return { state: v, idx: i };
    }
    return { state: null, idx: -1 };
  }
  function regimeTurnDay(rows) {
    var lr = lastRegime(rows);
    if (!lr.state) return null;
    for (var i = lr.idx - 1; i >= 0; i--) {
      var v = rows[i][10];
      if ((v === '多' || v === '空') && v !== lr.state) return rows[i + 1][0];
    }
    return rows.length ? rows[0][0] : null;
  }
  function lastClose(rows) {
    for (var i = rows.length - 1; i >= 0; i--) {
      var c = num(rows[i][4]);
      if (c != null) return c;
    }
    return null;
  }
  function prevClose(rows, endIdx) {
    for (var i = endIdx - 1; i >= 0; i--) {
      var c = num(rows[i][4]);
      if (c != null) return c;
    }
    return null;
  }
  function marketLeg(rows) {
    rows = seriesRows(rows);
    var last = rows.length ? rows[rows.length - 1] : null;
    var lr = lastRegime(rows);
    var c = lastClose(rows);
    var pc = null;
    for (var i = rows.length - 1; i >= 0; i--) {
      if (num(rows[i][4]) != null) { pc = prevClose(rows, i); break; }
    }
    var chg = (c != null && pc != null && pc !== 0) ? (c / pc - 1) * 100 : null;
    return {
      rows: rows, last: last, state: lr.state, chg: chg,
      turnDay: regimeTurnDay(rows),
      white: last ? num(last[5]) : null, yellow: last ? num(last[6]) : null,
      k: last ? num(last[7]) : null, d: last ? num(last[8]) : null, j: last ? num(last[9]) : null,
      day: last ? last[0] : null
    };
  }
  function marketModel() {
    var m = (D && D.market) || {};
    return { a: marketLeg(m.a), b: marketLeg(m.b) };
  }
  function marketAlert(m) {
    if (!m || (!m.a.rows.length && !m.b.rows.length)) {
      return { cls: 'warn', ico: '⚠️', html: '<b>大势未确认</b>：缺少双口径活跃市值序列，无法判定多空。' };
    }
    var a = m.a.state, b = m.b.state;
    var turn = m.a.turnDay ? '（量能转态日 ' + esc(dayDisp(m.a.turnDay)) + '）' : '';
    if (a === '空' && b === '空') {
      return {
        cls: 'danger', ico: '🚨',
        html: '<b>空头提示 · 双口径共振</b>：量能口径（主判）与活筹口径同步转空' + turn + '。空头区间不接飞刀，等趋势修复再谈买点。'
      };
    }
    if (a === '空') {
      return {
        cls: 'danger', ico: '🚨',
        html: '<b>空头提示</b>：量能口径（主判）已转空' + turn + (b === '多' ? '，活筹口径仍多（口径分歧）' : '，活筹口径未确认') + '。以主判为准：降低仓位、只观察不追买。'
      };
    }
    if (a === '多' && b === '空') {
      return {
        cls: 'warn', ico: '⚠️',
        html: '<b>口径分歧</b>：量能口径（主判）多头，活筹口径转空。主判未转空前仍可做，但需减仓、收紧止损。'
      };
    }
    if (a === '多' && b === '多') {
      return { cls: 'calm', ico: '✅', html: '<b>双口径多头</b>（主判量能口径）：可操作，不追高、等回调 B1。' };
    }
    if (a === '多') {
      return { cls: 'warn', ico: '⚠️', html: '<b>量能口径（主判）多头</b>，活筹口径未确认：可按主判操作，但需留意副判未共振。' };
    }
    return { cls: 'warn', ico: '⚠️', html: '<b>大势未确认</b>：量能口径尚无多空状态读数，按观察处理。' };
  }

  // ---------- 顶栏 / 大势 / 提示 ----------
  function renderHeader() {
    var lbl = el('dayLabel');
    if (!lbl) return;
    var d = D && D.day ? D.day : (DAYS.length ? DAYS[DAYS.length - 1] : '');
    lbl.textContent = d ? dayDisp(d) : '—';
  }
  function pillHtml(state) {
    if (state === '多') return '<span class="pill bull">多头</span>';
    if (state === '空') return '<span class="pill bear">空头</span>';
    return '<span class="pill none">未确认</span>';
  }
  function mktCard(label, sub, leg, unit, sid) {
    var stateAttr = leg.state || '';
    var chg = leg.chg;
    var html = '<div class="mkt-item" data-state="' + esc(stateAttr) + '">'
      + '<div class="mkt-top"><div class="mkt-name">' + esc(label) + '<small>' + esc(sub) + '</small></div>' + pillHtml(leg.state) + '</div>'
      + '<div class="mkt-val"><b class="' + (chg == null ? '' : (chg > 0 ? 'up' : (chg < 0 ? 'down' : ''))) + '">' + fmt(leg.rows.length ? lastClose(leg.rows) : null, 2) + '</b>'
      + '<span class="unit">' + esc(unit) + '</span>'
      + '<span class="chg ' + (chg == null ? 'mut' : (chg > 0 ? 'up' : (chg < 0 ? 'down' : ''))) + '">' + fmtSign(chg, 2, '%') + '</span></div>';
    if (leg.last) {
      var wy = (leg.white != null && leg.yellow != null) ? (leg.white > leg.yellow ? '<b class="up">白&gt;黄</b>' : '<b class="down">白&lt;黄</b>') : '<b class="mut">白黄未足</b>';
      html += '<div class="mkt-sub">' + wy + ' · K <b>' + fmt(leg.k, 1) + '</b> D <b>' + fmt(leg.d, 1) + '</b> J <b>' + fmt(leg.j, 1) + '</b></div>';
      if (leg.yellow == null) html += '<div class="mkt-sub dim">黄线需满 114 根，历史不足时为 —（不补 0）</div>';
    } else {
      html += '<div class="mkt-sub dim">无活跃市值历史行</div>';
    }
    html += '<canvas class="spark" id="spark-' + esc(sid) + '" role="img" aria-label="' + esc(label) + '近 60 日走势"></canvas>';
    html += '</div>';
    return html;
  }
  function renderMarket() {
    var host = el('market');
    if (!host) return;
    if (!D) { host.innerHTML = ''; return; }
    var m = marketModel();
    var html = '<div class="mkt-head"><h2>双大势</h2><span class="mkt-hint">量能口径主判 · 活筹口径旁证</span></div>'
      + '<div class="mkt-grid">'
      + mktCard('量能口径', '主判', m.a, '亿', 'a')
      + mktCard('活筹口径', '旁证', m.b, '亿', 'b')
      + '</div>';
    host.innerHTML = html;
    // 迷你走势（缺日断开，不补 0）
    drawSpark('spark-a', m.a.rows, '#ff6b72');
    drawSpark('spark-b', m.b.rows, '#5cc8ff');
  }
  function renderAlert() {
    var box = el('alert');
    if (!box) return;
    if (!D) { box.className = 'alert hidden'; box.innerHTML = ''; return; }
    var a = marketAlert(marketModel());
    box.className = 'alert ' + a.cls;
    box.innerHTML = '<span class="ico" aria-hidden="true">' + a.ico + '</span><div>' + a.html + '</div>';
  }

  // ---------- Tabs / 控件 ----------
  function renderTabs() {
    var tabs = el('tabs');
    if (!tabs) return;
    var btns = tabs.querySelectorAll('button[data-tab]');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-tab') === S.tab;
      btns[i].className = 'tab' + (on ? ' active' : '');
      btns[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }
  function segHtml(items, activeVal, attr, labelOf) {
    var h = '';
    for (var i = 0; i < items.length; i++) {
      var v = items[i];
      h += '<button type="button" ' + attr + '="' + esc(v) + '" class="' + (v === activeVal ? 'active' : '') + '"'
        + ' aria-pressed="' + (v === activeVal ? 'true' : 'false') + '">' + esc(labelOf ? labelOf(v) : v) + '</button>';
    }
    return h;
  }
  function periodChips(attr, active) {
    var h = '';
    for (var i = 0; i < PERIODS.length; i++) {
      var p = PERIODS[i];
      var lbl = p === 1 ? '当日' : p + '日';
      h += '<button type="button" class="chip' + (p === active ? ' active' : '') + '" ' + attr + '="' + p + '">' + lbl + '</button>';
    }
    return h;
  }
  function isPreset(p) { return PERIODS.indexOf(p) >= 0; }
  function renderStockControls() {
    var host = el('controls');
    if (!host) return;
    var chips = '';
    var counts = stockSigCounts();
    if (counts.length) {
      chips = '<div class="chips sigchips" aria-label="买点筛选"><span class="lbl">买点</span>';
      for (var i = 0; i < counts.length; i++) {
        var on = S.stockSig === counts[i].name;
        chips += '<button type="button" class="chip' + (on ? ' active' : '') + '" data-stocksig="' + esc(counts[i].name) + '"'
          + ' aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(counts[i].name) + ' <span class="cnt">' + counts[i].count + '</span></button>';
      }
      if (S.stockSig) chips += '<button type="button" class="chip" data-stocksig="">清除筛选</button>';
      chips += '</div>';
    }
    host.innerHTML = '<div class="ctl">'
      + '<div class="search-row"><input id="searchInput" type="search" inputmode="search" autocomplete="off" placeholder="搜索个股名称 / 代码" value="' + esc(S.q) + '" aria-label="搜索个股"></div>'
      + chips + '</div>';
  }
  function renderControls() {
    if (S.tab === 'stocks') { renderStockControls(); return; }
    if (S.tab === 'help') { var h0 = el('controls'); if (h0) h0.innerHTML = ''; return; }
    var host = el('controls');
    if (!host) return;
    var lvls = LEVELS[S.fam] || [];
    var sigs = sigOptions();
    var sigHtml = '';
    if (sigs.length) {
      sigHtml = '<div class="chips sigchips" aria-label="买点筛选"><span class="lbl">买点</span>';
      for (var i = 0; i < sigs.length; i++) {
        var on = S.sig === sigs[i].name;
        sigHtml += '<button type="button" class="chip' + (on ? ' active' : '') + '" data-sig="' + esc(sigs[i].name) + '"'
          + ' aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(sigs[i].name) + ' <span class="cnt">' + sigs[i].count + '</span></button>';
      }
      if (S.sig) sigHtml += '<button type="button" class="chip" data-sig="">清除筛选</button>';
      sigHtml += '</div>';
    }
    var customOpts = '<option value="">自定</option>';
    for (var c = 0; c < CUSTOM_SPANS.length; c++) {
      var sp = CUSTOM_SPANS[c];
      customOpts += '<option value="' + sp + '"' + (!S.range && S.period === sp ? ' selected' : '') + '>' + sp + ' 日</option>';
    }
    var dMin = DAYS.length ? dayDisp(DAYS[0]) : '';
    var dMax = DAYS.length ? dayDisp(DAYS[DAYS.length - 1]) : '';
    var rFrom = S.range ? dayDisp(S.range.start) : (DAYS.length ? dayDisp(DAYS[Math.max(0, DAYS.length - Math.min(5, DAYS.length))]) : '');
    var rTo = S.range ? dayDisp(S.range.end) : dMax;
    host.innerHTML = '<div class="ctl">'
      + '<div class="seg-row"><div class="seg" id="famSeg" role="group" aria-label="分类">'
      + segHtml(['sw', 'ts'], S.fam, 'data-fam', function (v) { return v === 'sw' ? '申万行业 SW' : 'Tushare 概念 TS'; })
      + '</div><div class="seg" id="lvlSeg" role="group" aria-label="层级">'
      + segHtml(lvls, S.lvl, 'data-lvl', function (v) { return LVL_LABEL[v] || v; })
      + '</div></div>'
      + '<div class="search-row"><input id="searchInput" type="search" inputmode="search" autocomplete="off" placeholder="搜索名称 / 代码" value="' + esc(S.q) + '" aria-label="搜索名称或代码">'
      + '<button type="button" class="ghost-btn' + (S.allCols ? ' active' : '') + '" id="allColsBtn" aria-pressed="' + (S.allCols ? 'true' : 'false') + '">全部列</button></div>'
      + '<div class="period-row"><span class="lbl">资金窗口</span><div class="chips">' + periodChips('data-period', S.range ? 0 : S.period) + '</div></div>'
      + '<div class="custom-row"><span>自定义</span><select id="customSpan" aria-label="自定义资金窗口">' + customOpts + '</select>'
      + '<span class="dim">窗口内缺历史日不补 0，仅按有效日合计并标注「部分」。</span></div>'
      + '<div class="custom-row"><span>起止区间</span>'
      + '<input type="date" id="rangeStart" value="' + esc(rFrom) + '" min="' + esc(dMin) + '" max="' + esc(dMax) + '" aria-label="资金区间起始日">'
      + '<span class="dim">~</span>'
      + '<input type="date" id="rangeEnd" value="' + esc(rTo) + '" min="' + esc(dMin) + '" max="' + esc(dMax) + '" aria-label="资金区间结束日">'
      + '<button type="button" class="ghost-btn' + (S.range ? ' active' : '') + '" id="applyRange">应用</button>'
      + (S.range ? '<button type="button" class="ghost-btn" id="clearRange">清除</button>' : '')
      + (S.rangeError ? '<span class="warn-txt">' + esc(S.rangeError) + '</span>' : '<span class="dim">自选起止交易日；缺日不补 0 并标注「部分」。</span>')
      + '</div>'
      + sigHtml
      + '</div>';
  }
  // ---------- 板块表 ----------
  function visibleCols() {
    var out = [];
    var officialOk = (S.fam === 'ts' && S.lvl === 'CONCEPT');
    for (var i = 0; i < COLS.length; i++) {
      if (COLS[i].official && !officialOk) continue;
      out.push(COLS[i]);
    }
    return out;
  }
  function thHtml(cols) {
    var h = '<thead><tr>';
    for (var i = 0; i < cols.length; i++) {
      var c = cols[i];
      var sorted = S.sortKey === c.k;
      var arrow = sorted ? (S.sortDir === -1 ? '▼' : '▲') : '↕';
      var klass = 'th' + (c.cls ? ' ' + c.cls : '') + (c.x ? ' xcol' : '') + (sorted ? ' sorted' : '');
      var label = c.label;
      if (c.k === 'flow') {
        if (S.range) label = '资金区间(亿)';
        else if (S.period !== 1) label = '资金' + S.period + '日(亿)';
      }
      h += '<th class="' + klass + '" data-k="' + esc(c.k) + '" aria-sort="' + (sorted ? (S.sortDir === -1 ? 'descending' : 'ascending') : 'none') + '">'
        + esc(label) + '<span class="arrow">' + arrow + '</span></th>';
    }
    return h + '</tr></thead>';
  }
  function sigSpansForNode(n) {
    var s = nodeSignals(n), h = '';
    for (var i = 0; i < SIGNAL_ORDER.length; i++) {
      var nm = SIGNAL_ORDER[i];
      var v = num(s[nm]);
      if (v && v > 0) {
        h += '<span class="sig" data-nsig="' + esc(nm) + '" title="点击按 ' + esc(nm) + ' 筛选">' + esc(nm) + '<b>' + v + '</b></span>';
      }
    }
    return h ? '<div class="sig-cell">' + h + '</div>' : '<span class="na">—</span>';
  }
  function sigSpansForStock(sigArr) {
    var h = '';
    if (!Array.isArray(sigArr)) return '<span class="na">—</span>';
    for (var i = 0; i < sigArr.length; i++) {
      if (sigArr[i] == null) continue;
      h += '<span class="sig">' + esc(sigArr[i]) + '</span>';
    }
    return h ? '<div class="sig-cell">' + h + '</div>' : '<span class="na">—</span>';
  }
  function cellHtml(n, k) {
    var m = n.m || {};
    switch (k) {
      case 'name':
        return '<td class="namecol"><button type="button" class="namebtn" data-open="' + esc(n.id) + '">'
          + '<span class="tw">' + (S.openId === n.id ? '▾' : '▸') + '</span>' + esc(n.name || '') + '</button>'
          + '<span class="code">' + esc(n.code || '') + '</span></td>';
      case 'flow': return '<td class="' + cls(flowWindow(n, tableSpec()).sum) + '">' + flowCell(n, tableSpec()).html + '</td>';
      case 'streak': return '<td>' + streakText(n) + '</td>';
      case 'upr': return '<td>' + pctCell(m.upr, 2) + '</td>';
      case 'limit': return '<td>' + limitCell(n) + '</td>';
      case 'sig': return '<td>' + sigSpansForNode(n) + '</td>';
      case 'inflow': return '<td>' + pctCell(n.inflowPct, 2) + '</td>';
      case 'amt': return '<td class="xcol">' + pctCell(n.flowAmountPct, 2) + '</td>';
      case 'cap': return '<td class="xcol">' + pctCell(n.flowCapPct, 2) + '</td>';
      case 'rs5': return '<td class="' + cls(n.rs5) + '">' + fmtSign(n.rs5, 2) + '</td>';
      case 'wyr': return '<td class="xcol">' + pctCell(m.wyr, 2) + '</td>';
      case 'gain': return '<td class="xcol">' + pctCell(m.gain, 2) + '</td>';
      case 'official': return '<td class="xcol">' + pctCell(n.official, 2) + '</td>';
    }
    return '<td></td>';
  }
  function sectorNoteHtml() {
    var cov = D.coverage && D.coverage[S.fam] ? D.coverage[S.fam] : null;
    var bits = [];
    bits.push('<span>节点 <b>' + famNodes().length + '</b></span>');
    if (cov) {
      bits.push('<span>成分股并集 <b>' + esc(cov.total) + '</b></span>');
      bits.push('<span>当日有数据 <b>' + esc(cov.matched) + '</b></span>');
      bits.push('<span>缺失 <b>' + esc(cov.missing) + '</b>（不补 0）</span>');
      bits.push('<span>覆盖率 <b>' + fmt(cov.rate, 2, '%') + '</b></span>');
    }
    bits.push('<span class="legend">缺历史显示 —，排序恒置底</span>');
    bits.push('<span>资金窗口 <b>' + esc(windowDesc(tableSpec())) + '</b></span>');
    if (S.range) bits.push('<span class="warn-txt">自定义区间缺历史日不补 0，标注「部分」</span>');
    var line = '<div class="statline">' + bits.join('') + '</div>';
    var note;
    if (S.fam === 'ts') {
      note = '<div class="mini-note">TS 名称与层级采用 <b>当前分类回溯</b>；成分取 <b>逐日真实快照</b>，'
        + '分组父级=子概念成分<b>并集去重</b>，无快照日留空不补。概念成分大量重叠，'
        + '<span class="warn-txt">资金/广度主题重叠不可相加</span>；自算涨幅=成分等权，官方涨幅=Tushare 概念指数。</div>';
    } else {
      note = '<div class="mini-note">申万成分按日时点还原（<b>时点口径</b>，三级行业含 begin/end 区间）；'
        + '资金=成分主力净流入合计（亿元），广度=上涨/有数据家数；SW 价格为自建等权价格（高低近似）。</div>';
    }
    return line + note;
  }
  function renderSector() {
    var host = el('content');
    if (!host) return;
    var rows = rowsFor(S.q, S.sortKey, S.sortDir);
    var cols = visibleCols();
    var body = '';
    var opened = null;
    for (var i = 0; i < rows.length; i++) {
      var n = rows[i];
      var isOpen = S.openId === n.id;
      var cells = '';
      for (var c = 0; c < cols.length; c++) cells += cellHtml(n, cols[c].k);
      body += '<tr class="row' + (isOpen ? ' open' : '') + '" id="row-' + esc(n.id) + '" data-id="' + esc(n.id) + '">' + cells + '</tr>';
      if (isOpen) {
        opened = n;
        body += '<tr class="drillrow" id="drill-' + esc(n.id) + '"><td colspan="' + cols.length + '">'
          + '<div class="drill" id="drillbody-' + esc(n.id) + '"></div></td></tr>';
      }
    }
    if (!rows.length) {
      body = '<tr><td colspan="' + cols.length + '"><div class="no-result">' +
        (S.sig ? '当前买点筛选（' + esc(S.sig) + '）下无板块，可清除筛选。' : '没有匹配的板块，换个关键词试试。') + '</div></td></tr>';
    }
    var table = '<div class="tblwrap"><table class="tbl sector-tbl' + (S.allCols ? ' allcols' : '') + '">'
      + thHtml(cols) + '<tbody>' + body + '</tbody></table></div>';
    host.innerHTML = sectorNoteHtml() + table;
    if (opened) fillDrill(opened);
  }

  // ---------- 个股买点 tab ----------
  function stockSignalList(s) {
    var list = s && Array.isArray(s.signals) ? s.signals : [];
    var out = [];
    for (var i = 0; i < list.length; i++) if (list[i] != null) out.push(String(list[i]));
    return out;
  }
  function stockSigCounts() {
    var counts = {};
    if (!D || !D.stocks) return [];
    Object.keys(D.stocks).forEach(function (code) {
      var list = stockSignalList(D.stocks[code]);
      for (var i = 0; i < list.length; i++) counts[list[i]] = (counts[list[i]] || 0) + 1;
    });
    var out = [];
    for (var i = 0; i < SIGNAL_ORDER.length; i++) {
      if (counts[SIGNAL_ORDER[i]]) out.push({ name: SIGNAL_ORDER[i], count: counts[SIGNAL_ORDER[i]] });
    }
    Object.keys(counts).forEach(function (k) {
      if (SIGNAL_ORDER.indexOf(k) < 0) out.push({ name: k, count: counts[k] });
    });
    return out;
  }
  function stockSortVal(s, k) {
    switch (k) {
      case 'sig': return stockSignalList(s).length;
      case 'pct': return num(s.pct);
      case 'f': return num(s.f);
      case 'c': return num(s.c);
    }
    return null;
  }
  function stockRowsFor() {
    var t = String(S.q || '').trim().toLowerCase();
    var rows = [];
    Object.keys(D.stocks || {}).forEach(function (code) {
      var s = D.stocks[code];
      if (!s) return;
      var list = stockSignalList(s);
      if (!list.length) return;
      if (S.stockSig && list.indexOf(S.stockSig) < 0) return;
      var hay = (String(s.n || '') + ' ' + code).toLowerCase();
      if (t && hay.indexOf(t) < 0) return;
      rows.push({ code: code, s: s });
    });
    rows.sort(function (a, b) {
      if (S.stockSort === 'name') {
        var na = String(a.s.n || '').toLowerCase(), nb = String(b.s.n || '').toLowerCase();
        if (na === nb) return a.code < b.code ? -1 : (a.code > b.code ? 1 : 0);
        return na < nb ? -S.stockDir : S.stockDir;
      }
      var x = stockSortVal(a.s, S.stockSort), y = stockSortVal(b.s, S.stockSort);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      if (x === y) return 0;
      return x < y ? -S.stockDir : S.stockDir;
    });
    return rows;
  }
  function stockNodeRefs(code, fam) {
    var f = famObj(fam), out = [];
    if (!f || !f.nodes) return out;
    Object.keys(f.nodes).forEach(function (id) {
      var n = f.nodes[id];
      if (n && Array.isArray(n.members) && n.members.indexOf(code) >= 0) out.push(n);
    });
    return out;
  }
  function stockDrillHtml(row) {
    var code = row.code, s = row.s;
    var swRefs = stockNodeRefs(code, 'sw');
    var tsRefs = stockNodeRefs(code, 'ts');
    var h = '<div class="drill-title">' + esc(s.n || '') + ' <span class="code">' + esc(code) + '</span>'
      + ' <span class="badge">买点 ' + stockSignalList(s).length + ' 项</span></div>';
    h += '<div class="drill-kv">'
      + kv('收盘', fmt(s.c, 2)) + kv('涨跌', pctCell(s.pct, 2)) + kv('资金(亿)', fmtSign(s.f, 2))
      + kv('白>黄', (s.w != null && s.y != null) ? (s.w > s.y ? '<span class="up">是</span>' : '<span class="down">否</span>') : '—')
      + '</div>';
    h += '<div class="drill-block"><div class="drill-block-head"><h4>所属板块（最新快照日）</h4>'
      + '<span class="sub">SW ' + swRefs.length + ' 个 · TS ' + tsRefs.length + ' 个</span></div>';
    h += refListHtml('申万行业', swRefs.slice(0, 40), swRefs.length) + refListHtml('TS 概念', tsRefs.slice(0, 40), tsRefs.length) + '</div>';
    return h;
  }
  function refListHtml(title, refs, total) {
    if (!refs.length) return '<div class="missing-box">' + esc(title) + '：无</div>';
    var h = '<div class="missing-box"><b>' + esc(title) + '</b>（' + refs.length + '/' + total + '）<div class="missing-list">';
    for (var i = 0; i < refs.length; i++) {
      h += '<span class="badge">' + esc(LVL_LABEL[refs[i].level] || refs[i].level || '') + ' ' + esc(refs[i].name || '') + '</span> ';
    }
    return h + '</div></div>';
  }
  function renderStocks() {
    var host = el('content');
    if (!host) return;
    var rows = stockRowsFor();
    var body = '';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i], s = r.s;
      var open = S.openStock === r.code;
      body += '<tr class="row' + (open ? ' open' : '') + '" id="srow-' + esc(r.code) + '" data-stockid="' + esc(r.code) + '">'
        + '<td class="namecol"><button type="button" class="namebtn" data-openstock="' + esc(r.code) + '"><span class="tw">' + (open ? '▾' : '▸') + '</span>'
        + esc(s.n || '') + '</button><span class="code">' + esc(r.code) + '</span></td>'
        + '<td class="num">' + fmt(s.c, 2) + '</td>'
        + '<td class="' + cls(s.pct) + '">' + fmtSign(s.pct, 2, '%') + '</td>'
        + '<td class="' + cls(s.f) + '">' + fmtSign(s.f, 2) + '</td>'
        + '<td class="' + ((s.w != null && s.y != null) ? (s.w > s.y ? 'up' : 'down') : 'mut') + '">'
        + ((s.w != null && s.y != null) ? (s.w > s.y ? '是' : '否') : '—') + '</td>'
        + '<td>' + sigSpansForStock(s.signals) + '</td></tr>';
      if (open) {
        body += '<tr class="drillrow"><td colspan="6"><div class="drill" id="sd-' + esc(r.code) + '">' + stockDrillHtml(r) + '</div></td></tr>';
      }
    }
    if (!rows.length) {
      body = '<tr><td colspan="6"><div class="no-result">' +
        (stockSigTotal() ? '没有匹配的个股买点，换个关键词或清除买点筛选。' : '本期 data.json 中没有任何个股携带买点信号。') + '</div></td></tr>';
    }
    var arrows = function (k) { return S.stockSort === k ? (S.stockDir === -1 ? '▼' : '▲') : '↕'; };
    var th = '<thead><tr>'
      + '<th class="namecol' + (S.stockSort === 'name' ? ' sorted' : '') + '" data-sk="name">名称<span class="arrow">' + arrows('name') + '</span></th>'
      + '<th class="' + (S.stockSort === 'c' ? 'sorted' : '') + '" data-sk="c">收盘<span class="arrow">' + arrows('c') + '</span></th>'
      + '<th class="' + (S.stockSort === 'pct' ? 'sorted' : '') + '" data-sk="pct">涨跌%<span class="arrow">' + arrows('pct') + '</span></th>'
      + '<th class="' + (S.stockSort === 'f' ? 'sorted' : '') + '" data-sk="f">资金(亿)<span class="arrow">' + arrows('f') + '</span></th>'
      + '<th>白>黄</th>'
      + '<th class="' + (S.stockSort === 'sig' ? 'sorted' : '') + '" data-sk="sig">买点<span class="arrow">' + arrows('sig') + '</span></th>'
      + '</tr></thead>';
    host.innerHTML = '<div class="statline"><span>带买点个股 <b>' + rows.length + '</b></span>'
      + '<span class="legend">点个股看所属板块 · 点信号列头按买点数量排序</span></div>'
      + '<div class="tblwrap"><table class="tbl stock-tbl">' + th + '<tbody>' + body + '</tbody></table></div>'
      + '<div class="mini-note">买点分类口径：B1 三类互斥（严格&gt;课程&gt;宽）· 长单针&gt;单针 · B2/首砖可叠加 · ST/退市已剔除。</div>';
  }
  function stockSigTotal() {
    if (!D || !D.stocks) return 0;
    var n = 0;
    Object.keys(D.stocks).forEach(function (c) { if (stockSignalList(D.stocks[c]).length) n += 1; });
    return n;
  }

  // ---------- 说明 / 页脚 ----------
  function renderHelp() {
    var host = el('content');
    if (!host) return;
    var days = DAYS.length;
    host.innerHTML = '<div class="card prose">'
      + '<h3>这是什么</h3>'
      + '<p>V7 正式版：<b>双大势</b>（量能口径主判 / 活筹口径旁证）+ <b>申万 × Tushare 概念</b>板块资金、买点与成分下钻。数据全离线生成，页面无外部依赖。</p>'
      + '<h3>数据口径</h3>'
      + '<ul>'
      + '<li><span class="tag">快照日</span>截面指标（资金、广度、买点、占比）为最新快照日单日值；个股收盘/涨跌/资金为当日快照。</li>'
      + '<li><span class="tag">历史</span>交易日数组共 <b>' + days + '</b> 日（' + esc(days ? dayDisp(DAYS[0]) + ' ~ ' + dayDisp(DAYS[days - 1]) : '—') + '），逐日资金、活跃市值与 K 线按该轴对齐。</li>'
      + '<li><span class="tag">历史分类与成分</span>TS 的<b>名称与层级采用当前分类回溯</b>（历史沿用当前分类树，不是历史时点分类）；成分按各交易日快照<b>逐日真实还原</b>，分组父级=子概念成分<b>并集去重</b>；无快照的交易日缺 null、不补。申万三级为时点成分。</li>'
      + '<li><span class="tag">价格</span><b>SW 与 TS 上层（分组）</b>价格为自建<b>等权价格</b>，最高/最低为近似值；<b>TS 概念</b>价格采用 Tushare <b>官方概念指数</b>。K 线、白黄线与 KDJ 都基于当前所选价格序列计算。</li>'
      + '<li><span class="tag">双活跃市值</span>A=量能口径，B=活筹口径，均为板块成分活跃市值合计（亿元）；全市场同口径序列用于双大势。TS 的活跃市值与资金仅在有逐日成分快照的交易日有值，其余缺失。</li>'
      + '<li><span class="tag">资金</span>净流入单位亿元（主力大单+超大单）；窗口可选当日/3/5/10/20/60 日、自定义 N 日，或<b>自定义起止交易日区间</b>；区间内缺历史日不补 0，合计仅计有效日并标注「部分」。</li>'
      + '<li><span class="tag">标签</span><b>流入家数%</b>（净流入家数占比）=主力净流入为正的成分家数÷有资金数据的成分家数；<b>净流入/成交额（估算）</b>=主力净流入合计÷成分成交额合计；<b>净流入/市值</b>=主力净流入合计÷成分总市值合计（均×100）。<b>官方%</b>仅概念级，为 Tushare 概念指数当日涨跌幅。</li>'
      + '<li><span class="tag">广度 / RS</span>广度=上涨家数占比；涨跌停为涨停/跌停家数；<b>RS5 = 板块价格 5 日涨幅 − 本地全市场日等权 5 日复合涨幅（百分点）</b>，基准为全市场逐日等权涨幅连乘，不用活跃市值。</li>'
      + '</ul>'
      + '<h3>缺失值规则（重要）</h3>'
      + '<p>历史不足一律 <b>null</b>，页面显示 <code>—</code>，<b>绝不以 0 填充</b>：</p>'
      + '<ul>'
      + '<li>资金窗口（含自定义起止区间）内缺历史日：不计 0，只按有效日合计并标注 <span class="warn-txt">部分</span>；全缺显示 —。</li>'
      + '<li>累计曲线：缺日断开，不连线、不延续；读数显示缺日。</li>'
      + '<li>K 线 / 白黄线 / KDJ：缺日整行省略，白黄线在缺日处断开；黄线需 114 根，不足为 —。</li>'
      + '<li>排序：缺失值不论升降序恒置底，0 是合法值参与排序。</li>'
      + '</ul>'
      + '<h3>读图</h3>'
      + '<ul>'
      + '<li><b>K线图</b>：红涨绿跌蜡烛 + 白线（双重 EMA10）+ 黄线（MA14/28/57/114 均值）；下方 KDJ(9,3,3)，顶部细带为多空状态（红多/绿空）；右上 ＋/－ 缩放，「⟲」复位；点击/触摸/移动指针看逐日读数。SW 与 TS 上层为自建等权价格（高低近似），TS 概念为官方指数。</li>'
      + '<li><b>资金卡</b>：所选窗口累计净流入曲线（亿元），缺日断开；头部为所选窗口合计，可按当日/多日或自定义起止区间查看。</li>'
      + '<li><b>板块表</b>：点击行下钻成分股与买点；点击信号小标签按买点筛选；表头点击排序。</li>'
      + '</ul>'
      + '<div class="tip">示例：<code>B1宽 12</code> 表示该板块成分中有 12 只当日命中 B1宽；点击它可只看含该买点的板块。</div>'
      + '<h3>限制</h3>'
      + '<p>概念成分重叠，资金/广度<b>不可相加</b>；TS 只有部分交易日具备逐日成分快照，缺失日不补；快照样本仅观察，不构成投资建议。</p>'
      + '</div>';
  }
  function renderFooter() {
    var f = el('footer');
    if (!f) return;
    if (!D) { f.innerHTML = ''; return; }
    var days = DAYS.length;
    f.innerHTML = '<b>知行 V7 正式版</b> · 数据日 ' + esc(dayDisp(D.day || '')) + ' · 交易日 ' + days + ' 日'
      + ' · 资金单位：' + esc(D.flowUnit || '亿元') + '<br>'
      + '全离线生成 · URL 全部相对 · 缺历史不补 0 · TS 当前分类回溯 · 成分逐日真实 · 仅观察不构成投资建议';
  }
  function renderContent() {
    if (!D) return;
    if (S.tab === 'stocks') renderStocks();
    else if (S.tab === 'help') renderHelp();
    else renderSector();
  }

  // ---------- 下钻：资金卡 / 图表卡 / 成分股 ----------
  function kv(label, valHtml) {
    return '<div class="kv">' + esc(label) + '<b>' + valHtml + '</b></div>';
  }
  function flowCardHtml(n) {
    var spec = drillSpec();
    var w = flowWindow(n, spec);
    var headVal = w.sum == null ? '<span class="na">—</span>'
      : '<b class="' + (w.sum > 0 ? 'up' : (w.sum < 0 ? 'down' : '')) + '">' + fmtSign(w.sum, 2, ' 亿') + '</b>';
    var label = windowDesc(spec);
    var msg = '';
    if (w.missing > 0) {
      msg = '窗口内 ' + w.missing + ' 个交易日缺历史：不补 0，仅按 ' + w.count + ' 个有效日合计，累计曲线在缺日断开。';
    } else if (w.sum == null) {
      msg = '窗口内无任何有效历史：不补 0，显示 —。';
    }
    return '<div class="flow-card">'
      + '<div class="flow-head"><span>资金净流入 ' + headVal + '</span><span class="mut">' + esc(label) + '</span>'
      + '<div class="chips" style="margin-left:auto">' + periodChips('data-dperiod', S.range ? 0 : S.dPeriod) + '</div></div>'
      + '<div class="chart-wrap"><canvas class="flow-canvas" id="flowCanvas" role="img" aria-label="累计净流入曲线"></canvas></div>'
      + '<div class="flow-readout" id="flowReadout"></div>'
      + '<div class="flow-msg' + (msg ? '' : ' hidden') + '" id="flowMsg">' + esc(msg) + '</div>'
      + '</div>';
  }
  function chartCardHtml(n) {
    var tabs = '';
    var keys = ['price', 'a', 'b'];
    for (var i = 0; i < keys.length; i++) {
      tabs += '<button type="button" data-dseries="' + keys[i] + '" class="' + (S.chartSeries === keys[i] ? 'active' : '') + '"'
        + ' aria-pressed="' + (S.chartSeries === keys[i] ? 'true' : 'false') + '">' + SERIES_LABEL[keys[i]] + '</button>';
    }
    var src = n.priceSource ? String(n.priceSource) : '';
    return '<div class="chart-card">'
      + '<div class="chart-head"><div class="ctabs" role="group" aria-label="图表序列">' + tabs + '</div>'
      + '<div class="chart-tools">'
      + '<button type="button" class="icon-btn" data-zoom="in" title="放大（更少交易日）" aria-label="放大">＋</button>'
      + '<button type="button" class="icon-btn" data-zoom="out" title="缩小（更多交易日）" aria-label="缩小">－</button>'
      + '<button type="button" class="icon-btn" data-zoom="reset" title="重置缩放" aria-label="重置缩放">⟲</button>'
      + '</div></div>'
      + '<div class="chart-hint">' + esc(SERIES_LABEL[S.chartSeries]) + ' · 日线升序 · 红涨绿跌' + (src ? ' · 价格源：' + esc(src) : '') + '</div>'
      + '<div class="chart-legend"><span><i style="background:#ff6b72"></i>白线</span><span><i style="background:#f2c94c"></i>黄线</span>'
      + '<span><i style="background:#5cc8ff"></i>K</span><span><i style="background:#f2c94c"></i>D</span><span><i style="background:#b48cff"></i>J</span>'
      + '<span>顶部细带：多=红 / 空=绿</span></div>'
      + '<div class="chart-wrap"><canvas class="chart-canvas" id="chartCanvas" role="img" aria-label="板块K线与KDJ"></canvas></div>'
      + '<div class="chart-readout" id="chartReadout"></div>'
      + '<div class="chart-msg hidden" id="chartMsg"></div>'
      + '</div>';
  }
  function memberRowHtml(code, s) {
    return '<tr><td class="namecol">' + esc(s.n || '') + '<span class="code">' + esc(code) + '</span></td>'
      + '<td class="num">' + fmt(s.c, 2) + '</td>'
      + '<td class="' + cls(s.pct) + '">' + fmtSign(s.pct, 2, '%') + '</td>'
      + '<td class="' + cls(s.f) + '">' + fmtSign(s.f, 2) + '</td>'
      + '<td class="' + ((s.w != null && s.y != null) ? (s.w > s.y ? 'up' : 'down') : 'mut') + '">'
      + ((s.w != null && s.y != null) ? (s.w > s.y ? '是' : '否') : '—') + '</td>'
      + '<td>' + sigSpansForStock(s.signals) + '</td></tr>';
  }
  function memberSortVal(s, k) {
    if (k === 'pct') return num(s.pct);
    if (k === 'flow') return num(s.f);
    return stockSignalList(s).length;
  }
  function membersHtml(n) {
    var codes = Array.isArray(n.members) ? n.members : [];
    var have = [], missing = [];
    for (var i = 0; i < codes.length; i++) {
      var s = stockOf(codes[i]);
      if (!s || s.c == null) missing.push({ code: codes[i], s: s || {} });
      else have.push({ code: codes[i], s: s });
    }
    have.sort(function (a, b) {
      if (S.memberSort === 'name') {
        var na = String(a.s.n || '').toLowerCase(), nb = String(b.s.n || '').toLowerCase();
        return na < nb ? -1 : (na > nb ? 1 : 0);
      }
      var x = memberSortVal(a.s, S.memberSort), y = memberSortVal(b.s, S.memberSort);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      if (x === y) return num(b.s.pct) == null || num(a.s.pct) == null ? 0 : (num(b.s.pct) - num(a.s.pct));
      return y - x;
    });
    var sigTotal = 0;
    for (var j = 0; j < have.length; j++) sigTotal += stockSignalList(have[j].s).length;
    var limit = S.memberPage * MEMBER_PAGE;
    var shown = have.slice(0, limit);
    var rowsHtml = '';
    for (var k = 0; k < shown.length; k++) rowsHtml += memberRowHtml(shown[k].code, shown[k].s);
    var opts = [{ k: 'sig', l: '买点优先' }, { k: 'pct', l: '涨幅' }, { k: 'flow', l: '资金' }, { k: 'name', l: '名称' }];
    var seg = '<div class="seg" role="group" aria-label="成分排序">';
    for (var z = 0; z < opts.length; z++) {
      seg += '<button type="button" data-msort="' + opts[z].k + '" class="' + (S.memberSort === opts[z].k ? 'active' : '') + '">' + opts[z].l + '</button>';
    }
    seg += '</div>';
    var h = '<div class="drill-block">'
      + '<div class="drill-block-head"><h4>成分股 ' + codes.length + ' 只</h4>'
      + '<span class="sub">有数据 ' + have.length + ' · 缺失 ' + missing.length + ' · 买点 ' + sigTotal + ' 项</span>' + seg + '</div>';
    if (have.length) {
      h += '<div class="member-wrap"><table class="member-tbl"><thead><tr>'
        + '<th class="namecol">名称 / 代码</th><th>收盘</th><th>涨跌%</th><th>资金(亿)</th><th>白&gt;黄</th><th>买点</th>'
        + '</tr></thead><tbody>' + rowsHtml + '</tbody></table></div>';
    }
    if (have.length > shown.length) {
      h += '<div class="pager"><button type="button" class="ghost-btn" data-more="1">显示更多（剩余 ' + (have.length - shown.length) + ' 只）</button></div>';
    } else if (!have.length) {
      h += '<div class="missing-box">该板块当日无任何有数据的成分股（全部缺失，不补 0）。</div>';
    }
    if (missing.length) {
      var list = '';
      for (var q = 0; q < missing.length; q++) {
        list += esc(missing[q].s.n || missing[q].code) + '(' + esc(missing[q].code) + ') ';
      }
      h += '<details class="missing-box"><summary>缺失（无当日数据）' + missing.length + ' 只</summary>'
        + '<div class="missing-list">' + list + '</div></details>';
    }
    return h + '</div>';
  }
  function badgeHtml(n) {
    var h = '';
    if (n.priceSource) h += '<span class="badge of">价格源 ' + esc(n.priceSource) + '</span>';
    if (S.fam === 'ts') h += '<span class="badge">当前分类·逐日成分</span>';
    else if (S.lvl === 'L3') h += '<span class="badge self">时点成分</span>';
    if (!nodeShard(n)) h += '<span class="badge">无图表分片</span>';
    return h;
  }
  function drillHtml(n) {
    var m = n.m || {};
    var spec = drillSpec();
    var html = '<div class="drill-title">' + esc(n.name || '') + ' <span class="code">' + esc(n.code || '') + '</span> ' + badgeHtml(n) + '</div>';
    html += '<div class="drill-kv">'
      + kv('资金（' + (isRangeSpec(spec) ? '起止区间' : (S.dPeriod === 1 ? '当日' : S.dPeriod + '日')) + '）', flowCell(n, spec).html)
      + kv('连续净流入', streakText(n))
      + kv('净流入家数占比', pctCell(n.inflowPct, 2))
      + kv('净流入/成交额（估算）', pctCell(n.flowAmountPct, 2))
      + kv('净流入/总市值', pctCell(n.flowCapPct, 2))
      + kv('RS5', fmtSign(n.rs5, 2))
      + kv('涨停 / 跌停', limitCell(n))
      + kv('上涨广度', pctCell(m.upr, 2))
      + kv('白>黄占比', pctCell(m.wyr, 2))
      + kv('自算涨幅', pctCell(m.gain, 2))
      + kv('官方涨幅', pctCell(n.official, 2))
      + kv('成分股', esc(String(Array.isArray(n.members) ? n.members.length : 0)) + ' 只')
      + '</div>';
    var sigs = nodeSignals(n);
    var bits = '';
    for (var i = 0; i < SIGNAL_ORDER.length; i++) {
      var v = num(sigs[SIGNAL_ORDER[i]]);
      if (v && v > 0) bits += '<span class="badge self">' + esc(SIGNAL_ORDER[i]) + ' ' + v + '</span> ';
    }
    if (bits) html += '<div class="mini-note">板块买点：' + bits + '</div>';
    html += flowCardHtml(n);
    html += chartCardHtml(n);
    html += membersHtml(n);
    return html;
  }
  function fillDrill(n) {
    if (!n) return;
    var host = el('drillbody-' + n.id);
    if (!host) return;
    host.innerHTML = drillHtml(n);
    drawFlow(n);
    initChart(n);
  }
  function openNode(id) {
    if (S.openId === id) S.openId = null;
    else {
      S.openId = id;
      S.memberPage = 1;
      S.memberSort = 'sig';
      S.dPeriod = S.period;
      S.chartSeries = 'price';
      S.zoom = zoomDefault();
      S.hover = null;
    }
    renderSector();
  }

  // ---------- 画布基础 ----------
  var CHART = null;     // 当前图表几何（指针读数用）
  var FLOWG = null;     // 当前资金曲线几何
  function prepCanvas(cv) {
    if (!cv || typeof cv.getContext !== 'function') return null;
    var dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2);
    var w = cv.clientWidth || 320;
    var h = cv.clientHeight || 220;
    cv.width = Math.max(1, Math.round(w * dpr));
    cv.height = Math.max(1, Math.round(h * dpr));
    var ctx = cv.getContext('2d');
    if (!ctx) return null;
    if (ctx.setTransform) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (ctx.clearRect) ctx.clearRect(0, 0, w, h);
    return { ctx: ctx, w: w, h: h };
  }
  function line(ctx, pts, color, width) {
    if (!pts || pts.length < 2) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = width || 1.2;
    ctx.beginPath();
    var started = false;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (!p || p.y == null || !isFinite(p.y)) { started = false; continue; }
      if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
  }
  function hline(ctx, x1, x2, y, color, dash) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    if (dash && ctx.setLineDash) ctx.setLineDash(dash);
    ctx.beginPath(); ctx.moveTo(x1, y); ctx.lineTo(x2, y); ctx.stroke();
    ctx.restore();
  }

  // ---------- 图表几何（纯函数，便于离线测试） ----------
  function zoomDefault() {
    var n = DAYS.length || 1;
    for (var i = 0; i < ZOOMS.length; i++) if (ZOOMS[i] >= n) return i;
    return ZOOMS.length - 1;
  }
  function alignSeries(rows) {
    var map = {};
    if (Array.isArray(rows)) {
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        if (Array.isArray(r) && r.length >= 5) map[String(r[0])] = r;
      }
    }
    var out = new Array(DAYS.length);
    for (var d = 0; d < DAYS.length; d++) out[d] = Object.prototype.hasOwnProperty.call(map, DAYS[d]) ? map[DAYS[d]] : null;
    return out;
  }
  function chartGeom(aligned, span) {
    var total = aligned.length;
    span = Math.max(1, Math.min(Number(span) || total || 1, total || 1));
    var start = Math.max(0, total - span), end = total;
    var min = null, max = null, kmin = null, kmax = null;
    for (var i = start; i < end; i++) {
      var r = aligned[i];
      if (!r) continue;
      var vals = [num(r[2]), num(r[3]), num(r[4]), num(r[5]), num(r[6])];
      for (var a = 0; a < vals.length; a++) {
        var v = vals[a];
        if (v == null) continue;
        if (min == null || v < min) min = v;
        if (max == null || v > max) max = v;
      }
      for (var b = 7; b <= 9; b++) {
        var kv2 = num(r[b]);
        if (kv2 == null) continue;
        if (kmin == null || kv2 < kmin) kmin = kv2;
        if (kmax == null || kv2 > kmax) kmax = kv2;
      }
    }
    if (min != null && max === min) { min -= 1; max += 1; }
    if (kmin == null) { kmin = 0; kmax = 100; }
    if (kmin === kmax) { kmin -= 10; kmax += 10; }
    return { start: start, end: end, span: span, total: total, min: min, max: max, kmin: kmin, kmax: kmax };
  }
  function seriesOf(node, which) {
    var sh = getShard(node);
    if (!sh) return null;
    var pack = byId(sh, node.id);
    if (!pack) return null;
    var rows = byId(pack, which);
    return Array.isArray(rows) ? rows : null;
  }
  function readoutFor(aligned, idx) {
    if (!aligned || !aligned.length) return { row: null, day: null };
    for (var i = Math.min(idx, aligned.length - 1); i >= 0; i--) {
      if (aligned[i]) return { row: aligned[i], day: DAYS[i] };
    }
    return { row: null, day: null };
  }
  function chartReadoutHtml(aligned, idx) {
    var r = readoutFor(aligned, idx);
    if (!r.row) return '<span class="dim">无有效历史行</span>';
    var row = r.row;
    var reg = row[10];
    var regCls = reg === '多' ? 'bull' : (reg === '空' ? 'bear' : '');
    return '<span class="rd-day">' + esc(dayDisp(row[0])) + '</span>'
      + ' 开<b>' + fmt(row[1], 2) + '</b> 高<b>' + fmt(row[2], 2) + '</b> 低<b>' + fmt(row[3], 2) + '</b> 收<b>' + fmt(row[4], 2) + '</b>'
      + ' 白<b>' + fmt(row[5], 2) + '</b> 黄<b>' + fmt(row[6], 2) + '</b>'
      + ' K<b>' + fmt(row[7], 1) + '</b> D<b>' + fmt(row[8], 1) + '</b> J<b>' + fmt(row[9], 1) + '</b>'
      + (reg ? ' <span class="' + regCls + '">' + esc(reg) + '</span>' : ' <span class="dim">未确认</span>');
  }
  function paintChart(ctx, w, h, g, aligned, label) {
    var padL = 6, padR = 6, padT = 16, padB = 14;
    var innerW = Math.max(10, w - padL - padR);
    var mainTop = padT, mainH = Math.max(40, (h - padT - padB) * 0.66);
    var subTop = mainTop + mainH + 8, subH = Math.max(20, h - subTop - padB);
    var slot = innerW / Math.max(1, g.span);
    var xAt = function (i) { return padL + (i - g.start + 0.5) * slot; };
    var yMain = function (v) {
      return mainTop + mainH - (v - g.min) / (g.max - g.min) * mainH;
    };
    var ySub = function (v) {
      return subTop + subH - (v - g.kmin) / (g.kmax - g.kmin) * subH;
    };
    // 背景分区
    ctx.fillStyle = 'rgba(148,163,184,.04)';
    ctx.fillRect(padL, mainTop, innerW, mainH);
    ctx.fillRect(padL, subTop, innerW, subH);
    // 网格 + 最值
    ctx.fillStyle = '#6b7d96';
    ctx.font = '9px -apple-system,sans-serif';
    ctx.textAlign = 'left';
    if (g.max != null) {
      ctx.fillText(fmt(g.max, 2), padL + 3, mainTop + 9);
      ctx.fillText(fmt(g.min, 2), padL + 3, mainTop + mainH - 3);
    }
    ctx.fillText('KDJ ' + fmt(g.kmax, 0), padL + 3, subTop + 9);
    // 多空状态顶带
    for (var i = g.start; i < g.end; i++) {
      var rr = aligned[i];
      if (!rr) continue;
      var st = rr[10];
      if (st !== '多' && st !== '空') continue;
      ctx.fillStyle = st === '多' ? 'rgba(255,107,114,.85)' : 'rgba(49,196,141,.85)';
      ctx.fillRect(padL + (i - g.start) * slot, 4, Math.max(1, slot - 1), 4);
    }
    // 蜡烛
    var bw = Math.max(1, Math.min(9, slot * 0.62));
    for (var c = g.start; c < g.end; c++) {
      var r2 = aligned[c];
      if (!r2) continue;
      var o = num(r2[1]), hh = num(r2[2]), ll = num(r2[3]), cc = num(r2[4]);
      if (o == null || hh == null || ll == null || cc == null) continue;
      var up = cc >= o;
      var col = up ? '#ff6b72' : '#31c48d';
      var x = xAt(c);
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x, yMain(hh)); ctx.lineTo(x, yMain(ll)); ctx.stroke();
      var y1 = yMain(Math.max(o, cc)), y2 = yMain(Math.min(o, cc));
      ctx.fillRect(x - bw / 2, y1, bw, Math.max(1, y2 - y1));
    }
    // 白 / 黄
    var wp = [], yp = [];
    for (var a = g.start; a < g.end; a++) {
      var r3 = aligned[a];
      var wv = r3 ? num(r3[5]) : null, yv = r3 ? num(r3[6]) : null;
      wp.push({ x: xAt(a), y: wv == null ? null : yMain(wv) });
      yp.push({ x: xAt(a), y: yv == null ? null : yMain(yv) });
    }
    line(ctx, wp, '#f4f7fd', 1.3);
    line(ctx, yp, '#f2c94c', 1.3);
    // KDJ 参考线
    if (g.kmin < 80 && g.kmax > 80) hline(ctx, padL, padL + innerW, ySub(80), 'rgba(148,163,184,.25)', [3, 3]);
    if (g.kmin < 20 && g.kmax > 20) hline(ctx, padL, padL + innerW, ySub(20), 'rgba(148,163,184,.25)', [3, 3]);
    var kp = [], dp = [], jp = [];
    for (var b = g.start; b < g.end; b++) {
      var r4 = aligned[b];
      kp.push({ x: xAt(b), y: r4 && num(r4[7]) != null ? ySub(num(r4[7])) : null });
      dp.push({ x: xAt(b), y: r4 && num(r4[8]) != null ? ySub(num(r4[8])) : null });
      jp.push({ x: xAt(b), y: r4 && num(r4[9]) != null ? ySub(num(r4[9])) : null });
    }
    line(ctx, kp, '#5cc8ff', 1.1);
    line(ctx, dp, '#f2c94c', 1.1);
    line(ctx, jp, '#b48cff', 1.1);
    // 日期刻度
    ctx.fillStyle = '#6b7d96';
    ctx.textAlign = 'left';
    ctx.fillText(shortDay(DAYS[g.start] || ''), padL, h - 3);
    ctx.textAlign = 'right';
    ctx.fillText(shortDay(DAYS[g.end - 1] || ''), w - padR, h - 3);
    if (label) {
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(230,237,247,.55)';
      ctx.fillText(label, padL + 3, mainTop + mainH - 14);
    }
  }
  function setChartMsg(msg) {
    var elx = el('chartMsg');
    if (!elx) return;
    elx.innerHTML = msg ? esc(msg) : '';
    elx.className = 'chart-msg' + (msg ? '' : ' hidden');
  }
  function setReadout(html) {
    var elx = el('chartReadout');
    if (elx) elx.innerHTML = html || '';
  }
  function drawChart(n) {
    var cv = el('chartCanvas');
    if (!cv || !n) return;
    var sh = getShard(n);
    if (!sh) {
      CHART = null;
      setReadout('<span class="dim">图表未加载（无分片或加载失败）</span>');
      if (nodeShard(n)) setChartMsg('图表分片加载中…');
      else setChartMsg('无图表分片（shard 缺失），仅展示资金与成分。');
      var p0 = prepCanvas(cv);
      if (p0) {
        p0.ctx.fillStyle = '#6b7d96';
        p0.ctx.font = '12px -apple-system,sans-serif';
        p0.ctx.textAlign = 'center';
        p0.ctx.fillText(sh ? '' : '无 K 线分片', p0.w / 2, p0.h / 2);
      }
      return;
    }
    var rows = seriesOf(n, S.chartSeries);
    if (!rows) {
      setChartMsg('该节点分片缺少 ' + SERIES_LABEL[S.chartSeries] + ' 序列（数据不足显示 —，不补 0）。');
      setReadout('<span class="dim">无有效历史行</span>');
      return;
    }
    var aligned = alignSeries(rows);
    var g = chartGeom(aligned, ZOOMS[S.zoom]);
    CHART = { nodeId: n.id, series: S.chartSeries, geom: g, aligned: aligned };
    var p = prepCanvas(cv);
    if (!p) return;
    paintChart(p.ctx, p.w, p.h, g, aligned, SERIES_LABEL[S.chartSeries] + (rows.length ? ' · ' + rows.length + ' 根' : ''));
    var hoverIdx = (S.hover && S.hover.node === n.id && S.hover.series === S.chartSeries) ? S.hover.idx : g.end - 1;
    setReadout(chartReadoutHtml(aligned, hoverIdx));
    setChartMsg(rows.length ? '' : '该序列无有效历史行（数据不足显示 —，不补 0）。');
  }
  function setChartSeries(node, which) {
    S.chartSeries = which;
    S.hover = null;
    // 只更新按钮态与图，不整块重绘（避免滚动跳动）
    var cv = el('chartCanvas');
    if (!cv) return;
    var btns = document.querySelectorAll('[data-dseries]');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-dseries') === which;
      btns[i].className = on ? 'active' : '';
      btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    var hint = document.querySelector('.chart-hint');
    if (hint) hint.textContent = SERIES_LABEL[which] + ' · 日线升序 · 红涨绿跌' + (node && node.priceSource ? ' · 价格源：' + node.priceSource : '');
    drawChart(node);
  }
  function zoomBy(node, dir) {
    if (dir === 'reset') S.zoom = zoomDefault();
    else if (dir === 'in') S.zoom = Math.max(0, S.zoom - 1);
    else S.zoom = Math.min(ZOOMS.length - 1, S.zoom + 1);
    S.hover = null;
    drawChart(node);
  }

  // ---------- 分片加载 ----------
  function ensureShard(node, cb) {
    var sh = nodeShard(node);
    if (!sh) { cb(); return; }
    if (byId(SHARDS, sh) || byId(SHARD_ERR, sh)) { cb(); return; }
    if (SHARD_WAIT[sh]) { SHARD_WAIT[sh].push(cb); return; }
    SHARD_WAIT[sh] = [cb];
    var loader = SHARD_LOADER;
    var done = function (err, data) {
      var cbs = SHARD_WAIT[sh] || [];
      SHARD_WAIT[sh] = null;
      if (err || !data || typeof data !== 'object') {
        SHARD_ERR[sh] = (err && err.message) ? err.message : '分片数据无效';
      } else {
        SHARDS[sh] = data;
      }
      for (var i = 0; i < cbs.length; i++) { try { cbs[i](); } catch (e) { /* 单回调失败不影响其它 */ } }
    };
    if (typeof loader === 'function') {
      try { loader(sh, done); } catch (e) { done(e); }
      return;
    }
    fetchJson(sh).then(function (data) { done(null, data); }, function (e) { done(e); });
  }
  function loadShardCb(node) {
    return function () {
      if (!S.openId || S.openId !== node.id) return;
      drawChart(node);
      var err = byId(SHARD_ERR, node.shard);
      if (err) setChartMsg('分片加载失败：' + node.shard + '（' + err + '）。表格与资金不受影响。');
    };
  }
  function initChart(n) {
    CHART = null;
    if (!nodeShard(n)) { drawChart(n); return; }
    if (!getShard(n)) {
      setChartMsg('图表分片加载中…');
      ensureShard(n, loadShardCb(n));
      return;
    }
    drawChart(n);
  }

  // ---------- 资金累计曲线 ----------
  function flowCurve(n, span) {
    var flows = n && Array.isArray(n.flows) ? n.flows : [];
    var total = DAYS.length;
    var isRange = isRangeSpec(span);
    var start, end;
    if (isRange) {
      var rs = rangeIndexSpan(span);
      start = rs.start; end = rs.end;
    } else {
      var minSpan = Math.min(FLOW_MIN, total || 1);
      var want = Math.max(Number(span) || 1, minSpan);
      start = Math.max(0, total - Math.min(want, total));
      end = total;
    }
    var pts = [], gaps = [], cum = 0, valid = 0, cumVals = {};
    for (var i = start; i < end; i++) {
      var v = num(flows[i]);
      if (v == null) {
        gaps.push(i);
        pts.push({ i: i, day: DAYS[i], v: null, cum: null });
      } else {
        cum += v; valid += 1;
        cumVals[i] = cum;
        pts.push({ i: i, day: DAYS[i], v: v, cum: cum });
      }
    }
    return {
      start: start, end: end, span: end - start, pts: pts, gaps: gaps, isRange: isRange,
      total: cum, valid: valid, hasData: valid > 0
    };
  }
  function flowReadoutHtml(c, idx) {
    if (!c || !c.hasData) return '<span class="dim">窗口内无有效资金历史（不补 0）</span>';
    var i = idx == null ? c.end - 1 : Math.min(idx, c.end - 1);
    var p = null;
    for (var k = i; k >= c.start; k--) {
      if (c.pts[k - c.start]) { p = c.pts[k - c.start]; break; }
    }
    if (!p) return '<span class="dim">—</span>';
    var head = '<span class="rd-day">' + esc(dayDisp(p.day)) + '</span>';
    if (p.v == null) return head + ' <span class="dim">缺历史（不补 0，曲线断开）</span>';
    return head + ' 当日<b class="' + (p.v > 0 ? 'up' : (p.v < 0 ? 'down' : '')) + '">' + fmtSign(p.v, 2, '亿') + '</b>'
      + (c.isRange ? ' 区间累计' : ' 近' + c.span + '日累计') + '<b class="' + (p.cum > 0 ? 'up' : (p.cum < 0 ? 'down' : '')) + '">' + fmtSign(p.cum, 2, '亿') + '</b>';
  }
  function drawFlow(n) {
    var cv = el('flowCanvas');
    if (!cv || !n) return;
    var c = flowCurve(n, drillSpec());
    FLOWG = { curve: c, nodeId: n.id };
    var read = el('flowReadout');
    if (read) read.innerHTML = flowReadoutHtml(c, null);
    var msg = el('flowMsg');
    if (msg) {
      var t = '';
      if (c.gaps.length) t = '窗口内 ' + c.gaps.length + ' 日缺历史：不补 0，累计曲线断开，累计值仅按有效日相加。';
      msg.textContent = t;
      msg.className = 'flow-msg' + (t ? '' : ' hidden');
    }
    var p = prepCanvas(cv);
    if (!p) return;
    var ctx = p.ctx, w = p.w, h = p.h;
    var padL = 8, padR = 8, padT = 8, padB = 8;
    var innerW = Math.max(10, w - padL - padR), innerH = Math.max(10, h - padT - padB);
    var vals = [];
    for (var i = 0; i < c.pts.length; i++) if (c.pts[i].cum != null) vals.push(c.pts[i].cum);
    var lo = 0, hi = 0;
    for (var j = 0; j < vals.length; j++) { if (vals[j] < lo) lo = vals[j]; if (vals[j] > hi) hi = vals[j]; }
    if (lo === hi) { lo -= 1; hi += 1; }
    var yAt = function (v) { return padT + innerH - (v - lo) / (hi - lo) * innerH; };
    var slot = innerW / Math.max(1, c.span);
    var xAt = function (idx) { return padL + (idx - c.start + 0.5) * slot; };
    // 零轴
    hline(ctx, padL, padL + innerW, yAt(0), 'rgba(148,163,184,.3)', [3, 3]);
    // 分段（缺日断开）
    var segs = [], cur = [];
    for (var k = 0; k < c.pts.length; k++) {
      var pt = c.pts[k];
      if (pt.cum == null) { if (cur.length) { segs.push(cur); cur = []; } continue; }
      cur.push({ x: xAt(pt.i), y: yAt(pt.cum) });
    }
    if (cur.length) segs.push(cur);
    for (var s = 0; s < segs.length; s++) {
      var seg = segs[s];
      if (seg.length >= 2) {
        ctx.beginPath();
        ctx.moveTo(seg[0].x, yAt(0));
        for (var a = 0; a < seg.length; a++) ctx.lineTo(seg[a].x, seg[a].y);
        ctx.lineTo(seg[seg.length - 1].x, yAt(0));
        ctx.closePath();
        ctx.fillStyle = 'rgba(92,200,255,.12)';
        ctx.fill();
        line(ctx, seg.map(function (pp) { return { x: pp.x, y: pp.y }; }), '#5cc8ff', 1.4);
      }
      // 缺日位置画断点标记
    }
    for (var g = 0; g < c.gaps.length; g++) {
      var gx = xAt(c.gaps[g]);
      ctx.fillStyle = 'rgba(242,201,76,.5)';
      ctx.fillRect(gx, padT, 1, innerH);
    }
    if (!c.hasData) {
      ctx.fillStyle = '#6b7d96';
      ctx.font = '12px -apple-system,sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('窗口内无有效资金历史', w / 2, h / 2);
    }
  }
  function drawSpark(id, rows, color) {
    var cv = el(id);
    if (!cv || !cv.getContext) return;
    var p = prepCanvas(cv);
    if (!p) return;
    var ctx = p.ctx, w = p.w, h = p.h;
    var vals = [];
    for (var i = 0; i < rows.length; i++) {
      var c = num(rows[i][4]);
      vals.push(c);
    }
    vals = vals.slice(-60);
    var lo = null, hi = null;
    for (var j = 0; j < vals.length; j++) {
      if (vals[j] == null) continue;
      if (lo == null || vals[j] < lo) lo = vals[j];
      if (hi == null || vals[j] > hi) hi = vals[j];
    }
    if (lo == null) return;
    if (lo === hi) { lo -= 1; hi += 1; }
    var pad = 2, slot = (w - pad * 2) / Math.max(1, vals.length - 1);
    var pts = [];
    for (var k = 0; k < vals.length; k++) {
      pts.push({ x: pad + k * slot, y: vals[k] == null ? null : h - pad - (vals[k] - lo) / (hi - lo) * (h - pad * 2) });
    }
    // 面积（按连续段）
    ctx.beginPath();
    var started = false;
    for (var a = 0; a < pts.length; a++) {
      if (pts[a].y == null) { started = false; continue; }
      if (!started) { ctx.moveTo(pts[a].x, h - pad); ctx.lineTo(pts[a].x, pts[a].y); started = true; }
      else ctx.lineTo(pts[a].x, pts[a].y);
    }
    ctx.lineTo(w - pad, h - pad);
    ctx.closePath();
    ctx.fillStyle = 'rgba(92,200,255,.10)';
    ctx.fill();
    line(ctx, pts, color, 1.3);
  }

  // ---------- 事件 ----------
  function bindChartPointer(cv, node) {
    if (!cv || cv.__v7pt) return;
    cv.__v7pt = true;
    var onMove = function (ev) {
      var g = CHART;
      if (!g || typeof cv.getBoundingClientRect !== 'function') return;
      var rect = cv.getBoundingClientRect();
      var w = cv.clientWidth || rect.width || 320;
      var clientX = ev.clientX;
      if (clientX == null) return;
      var x = clientX - rect.left;
      var padL = 6, padR = 6;
      var innerW = Math.max(10, w - padL - padR);
      var slot = innerW / Math.max(1, g.geom.span);
      var idx = Math.floor((x - padL) / slot) + g.geom.start;
      idx = Math.max(g.geom.start, Math.min(g.geom.end - 1, idx));
      S.hover = { node: node.id, series: S.chartSeries, idx: idx };
      setReadout(chartReadoutHtml(g.aligned, idx));
      drawChart(node);
    };
    var onLeave = function () {
      S.hover = null;
      drawChart(node);
    };
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerdown', onMove);
    cv.addEventListener('pointerleave', onLeave);
    cv.addEventListener('mousemove', onMove);
    cv.addEventListener('mouseleave', onLeave);
  }
  function setTab(tab) {
    if (S.tab === tab) return;
    S.tab = tab;
    S.q = '';
    S.openId = null;
    S.openStock = null;
    renderTabs();
    renderControls();
    renderContent();
    renderFooter();
  }
  function setFam(fam) {
    if (!LEVELS[fam]) return;
    S.fam = fam;
    if ((LEVELS[fam] || []).indexOf(S.lvl) < 0) S.lvl = LEVELS[fam][0];
    S.sortKey = 'flow'; S.sortDir = -1;
    S.sig = ''; S.q = ''; S.openId = null; S.memberPage = 1;
    renderControls();
    renderContent();
  }
  function setLvl(lvl) {
    if ((LEVELS[S.fam] || []).indexOf(lvl) < 0) return;
    S.lvl = lvl;
    S.sortKey = 'flow'; S.sortDir = -1;
    S.sig = ''; S.openId = null; S.memberPage = 1;
    renderControls();
    renderContent();
  }
  function sortBy(k) {
    if (S.sortKey === k) S.sortDir = -S.sortDir;
    else { S.sortKey = k; S.sortDir = (k === 'name' || k === 'streak') ? 1 : -1; }
    S.openId = null;
    renderContent();
  }
  function sortStocks(k) {
    if (S.stockSort === k) S.stockDir = -S.stockDir;
    else { S.stockSort = k; S.stockDir = k === 'name' ? 1 : -1; }
    renderContent();
  }
  function setPeriod(p) {
    var n = num(p);
    if (n == null || n < 1) return;
    S.period = Math.round(n);
    S.range = null;
    S.rangeError = '';
    renderControls();
    renderContent();
  }
  function onClick(ev) {
    var t = ev && ev.target;
    if (!t || typeof t.closest !== 'function') return;
    var x;
    if ((x = t.closest('#tabs button[data-tab]'))) { setTab(x.getAttribute('data-tab')); return; }
    if ((x = t.closest('#famSeg button'))) { setFam(x.getAttribute('data-fam')); return; }
    if ((x = t.closest('#lvlSeg button'))) { setLvl(x.getAttribute('data-lvl')); return; }
    if ((x = t.closest('[data-period]'))) { setPeriod(x.getAttribute('data-period')); return; }
    if (t.closest('#applyRange')) {
      var rsEl = el('rangeStart'), reEl = el('rangeEnd');
      var rFrom = normDay(rsEl ? rsEl.value : '');
      var rTo = normDay(reEl ? reEl.value : '');
      S.rangeError = '';
      if (!rFrom || !rTo) {
        S.rangeError = '请选择有效的起止日期';
        renderControls();
        return;
      }
      if (rFrom > rTo) { var tmp = rFrom; rFrom = rTo; rTo = tmp; }
      if (!rangeIndexSpan({ start: rFrom, end: rTo }).days) {
        S.rangeError = '所选区间内没有交易日';
        renderControls();
        return;
      }
      S.range = { start: rFrom, end: rTo };
      renderControls();
      renderContent();
      return;
    }
    if (t.closest('#clearRange')) {
      S.range = null;
      S.rangeError = '';
      renderControls();
      renderContent();
      return;
    }
    if ((x = t.closest('[data-dperiod]'))) {
      if (!S.openId) return;
      S.range = null;
      S.dPeriod = Number(x.getAttribute('data-dperiod')) || 1;
      var node = nodeById(S.openId);
      if (!node) return;
      var body = el('drillbody-' + node.id);
      if (body) {
        body.innerHTML = drillHtml(node);
        drawFlow(node);
        initChart(node);
      }
      return;
    }
    if ((x = t.closest('[data-sig]'))) {
      var nm = x.getAttribute('data-sig') || '';
      S.sig = S.sig === nm ? '' : nm;
      S.openId = null;
      renderControls();
      renderContent();
      return;
    }
    if ((x = t.closest('[data-nsig]'))) {
      var nm2 = x.getAttribute('data-nsig') || '';
      S.sig = S.sig === nm2 ? '' : nm2;
      S.openId = null;
      renderControls();
      renderContent();
      return;
    }
    if (t.closest('#allColsBtn')) {
      S.allCols = !S.allCols;
      renderControls();
      renderContent();
      return;
    }
    if ((x = t.closest('th[data-k]'))) { sortBy(x.getAttribute('data-k')); return; }
    if ((x = t.closest('th[data-sk]'))) { sortStocks(x.getAttribute('data-sk')); return; }
    if ((x = t.closest('[data-stocksig]'))) {
      var sn = x.getAttribute('data-stocksig') || '';
      S.stockSig = S.stockSig === sn ? '' : sn;
      S.openStock = null;
      renderControls();
      renderContent();
      return;
    }
    if ((x = t.closest('[data-dseries]'))) {
      var node2 = nodeById(S.openId);
      if (node2) setChartSeries(node2, x.getAttribute('data-dseries'));
      return;
    }
    if ((x = t.closest('[data-zoom]'))) {
      var node3 = nodeById(S.openId);
      if (node3) zoomBy(node3, x.getAttribute('data-zoom'));
      return;
    }
    if ((x = t.closest('[data-msort]'))) {
      if (!S.openId) return;
      S.memberSort = x.getAttribute('data-msort') || 'sig';
      S.memberPage = 1;
      var node4 = nodeById(S.openId);
      var body2 = node4 ? el('drillbody-' + node4.id) : null;
      if (node4 && body2) {
        body2.innerHTML = drillHtml(node4);
        drawFlow(node4);
        initChart(node4);
      }
      return;
    }
    if (t.closest('[data-more]')) {
      if (!S.openId) return;
      S.memberPage += 1;
      var node5 = nodeById(S.openId);
      var body3 = node5 ? el('drillbody-' + node5.id) : null;
      if (node5 && body3) {
        body3.innerHTML = drillHtml(node5);
        drawFlow(node5);
        initChart(node5);
      }
      return;
    }
    if ((x = t.closest('[data-openstock]')) || (x = t.closest('tr[data-stockid]'))) {
      var code = x.getAttribute('data-openstock') || x.getAttribute('data-stockid');
      S.openStock = S.openStock === code ? null : code;
      renderStocks();
      return;
    }
    if ((x = t.closest('[data-open]')) || (x = t.closest('tr.row[data-id]'))) {
      var id = x.getAttribute('data-open') || x.getAttribute('data-id');
      if (id) openNode(id);
      return;
    }
    if (t.closest('.state .retry')) { start(); return; }
  }
  function onInput(ev) {
    var t = ev && ev.target;
    if (!t) return;
    var id = t.id || (t.getAttribute ? t.getAttribute('id') : '');
    if (id === 'searchInput') {
      S.q = t.value == null ? '' : String(t.value);
      S.openId = null;
      S.openStock = null;
      renderContent();
    }
  }
  function onChange(ev) {
    var t = ev && ev.target;
    if (!t) return;
    var id = t.id || (t.getAttribute ? t.getAttribute('id') : '');
    if (id === 'customSpan') {
      var v = Number(t.value);
      if (v) { S.period = v; S.range = null; S.rangeError = ''; renderControls(); renderContent(); }
    }
  }
  function bindEvents() {
    document.addEventListener('click', onClick);
    document.addEventListener('input', onInput);
    document.addEventListener('change', onChange);
    document.addEventListener('keydown', function (ev) {
      if (ev && (ev.key === 'Escape' || ev.keyCode === 27)) {
        if (S.openId) { S.openId = null; renderContent(); }
        else if (S.openStock) { S.openStock = null; renderContent(); }
      }
    });
    var rzTimer = null;
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', function () {
        if (rzTimer) clearTimeout(rzTimer);
        rzTimer = setTimeout(function () {
          if (!D) return;
          renderMarket();
          if (S.openId) {
            var n = nodeById(S.openId);
            if (n) { drawFlow(n); drawChart(n); }
          }
        }, 160);
      });
    }
  }

  // ---------- 启动 / 加载 ----------
  function fetchJson(url) {
    return new Promise(function (resolve, reject) {
      if (typeof fetch !== 'function') { reject(new Error('fetch 不可用')); return; }
      fetch(url, { cache: 'no-store' }).then(function (r) {
        if (!r || !r.ok) throw new Error('HTTP ' + (r ? r.status : '?'));
        return r.json();
      }).then(resolve, reject);
    });
  }
  function validate(data) {
    if (!data || typeof data !== 'object') return 'data.json 不是对象';
    if (!data.sw || !data.sw.nodes || !data.sw.levels) return 'data.json 缺少 sw 节点';
    if (!data.ts || !data.ts.nodes || !data.ts.levels) return 'data.json 缺少 ts 节点';
    if (!data.stocks || typeof data.stocks !== 'object') return 'data.json 缺少 stocks 映射';
    if (!Array.isArray(data.days) || !data.days.length) return 'data.json 缺少 days 交易日数组';
    if (!data.market || typeof data.market !== 'object') return 'data.json 缺少 market 双口径序列';
    return '';
  }
  function boot(data, opts) {
    opts = opts || {};
    var bad = validate(data);
    if (bad) { showError(new Error(bad)); return false; }
    SHARDS = {}; SHARD_ERR = {}; SHARD_WAIT = {};
    CHART = null; FLOWG = null;
    if (opts.shardLoader) SHARD_LOADER = opts.shardLoader;
    D = data;
    DAYS = data.days.map(function (d) { return String(d); });
    DAY_INDEX = {};
    for (var i = 0; i < DAYS.length; i++) DAY_INDEX[DAYS[i]] = i;
    S.tab = 'sector'; S.fam = 'sw'; S.lvl = 'L1'; S.q = ''; S.sig = '';
    S.sortKey = 'flow'; S.sortDir = -1; S.period = 1; S.allCols = false;
    S.range = null; S.rangeError = '';
    S.openId = null; S.dPeriod = 1; S.memberPage = 1; S.memberSort = 'sig';
    S.chartSeries = 'price'; S.zoom = zoomDefault(); S.hover = null;
    S.stockSig = ''; S.stockSort = 'sig'; S.stockDir = -1; S.openStock = null;
    S.loadError = '';
    READY = true;
    var alertBox = el('alert');
    if (alertBox) alertBox.className = 'alert hidden';
    renderHeader();
    renderMarket();
    renderAlert();
    renderTabs();
    renderControls();
    renderContent();
    renderFooter();
    return true;
  }
  function showError(err) {
    READY = false;
    var content = el('content');
    var msg = (err && err.message) ? err.message : String(err);
    if (content) {
      content.innerHTML = '<div class="state error"><div>数据加载失败：' + esc(msg) + '</div>'
        + '<div class="dim">请确认 data.json 与 index.html/app.js 同级，并通过本地 HTTP 服务打开。</div>'
        + '<button type="button" class="retry">重试</button></div>';
    }
    var alertBox = el('alert');
    if (alertBox) { alertBox.className = 'alert hidden'; alertBox.innerHTML = ''; }
    var market = el('market');
    if (market) market.innerHTML = '';
    var foot = el('footer');
    if (foot) foot.innerHTML = '';
  }
  function start() {
    var content = el('content');
    if (content) content.innerHTML = '<div class="state"><div class="spinner"></div>正在加载 data.json …</div>';
    fetchJson('data.json').then(function (data) {
      boot(data);
    }, function (err) {
      showError(err);
    });
  }
  // 分片指针绑定在绘制前执行
  var _drawChart = drawChart;
  drawChart = function (n) {
    _drawChart(n);
    var cv = el('chartCanvas');
    if (cv) bindChartPointer(cv, n);
  };

  function autoStart() {
    if (typeof window !== 'undefined' && window.__V7_MANUAL__) return;
    if (typeof document === 'undefined') return;
    start();
  }
  if (typeof document !== 'undefined') bindEvents();
  autoStart();

  // ---------- 测试钩子（离线回归用；不参与生产渲染分支） ----------
  window.__v7 = {
    boot: boot,
    start: start,
    state: function () { return S; },
    data: function () { return D; },
    days: function () { return DAYS; },
    rowsFor: rowsFor,
    sortRows: sortRows,
    sortVal: sortVal,
    flowWindow: flowWindow,
    flowCurve: flowCurve,
    marketModel: marketModel,
    marketAlert: marketAlert,
    alignSeries: alignSeries,
    chartGeom: chartGeom,
    chartReadoutHtml: chartReadoutHtml,
    flowReadoutHtml: flowReadoutHtml,
    drillHtml: drillHtml,
    membersHtml: membersHtml,
    stockRowsFor: stockRowsFor,
    stockSigCounts: stockSigCounts,
    sigCount: sigCount,
    esc: esc,
    openNode: openNode,
    onClick: onClick,
    fillDrill: fillDrill,
    setTab: setTab,
    setShardLoader: function (fn) { SHARD_LOADER = fn; }
  };
})();
