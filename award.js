/* ==== AWARD BRIEFING KIT v1 BEGIN ====
   '계산자 Slide Rule' 어워드급 브리핑 — 에나멜 그린 / 베이클라이트 / 타이포 강약.
   award-briefing-preview.html의 파서·조판·복사 로직을 summary-kit의 안전장치
   (토큰별 이스케이프, 클립보드 폴백, 코드 접기, 상태 유지, 카드 클릭 분리)와 합쳤다.
   window.AwardKit.render(src, {id, date, label}) → 격리된 .aw 프래그먼트 HTML. */
var AwardKit = (function () {
  'use strict';

  /* ── 1. 공통 ── */
  function e(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function safeUrl(u) { return /^(https?:\/\/|mailto:)/i.test(u) ? u : null; }

  /* ── 2. 블록 파서: 원문 → AST (이 단계에서는 이스케이프하지 않음) ── */
  var RE = {
    fence: /^([ \t]*)(`{3,})[ \t]*([^`]*)$/,
    head: /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*$/,
    hr: /^[ \t]*([-*_])([ \t]*\1){2,}[ \t]*$/,
    quote: /^[ \t]*>[ \t]?/,
    item: /^([ \t]*)([-*+•·]|\d{1,3}[.)])[ \t]+(\S.*)$/,
    tsep: /^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/
  };
  var KW = '(?:주의(?:사항|점| 사항)?|유의(?:사항|점)?|경고|리스크|갈린 의견|의견 차이|이견|반대 의견|미확인(?: 사항)?|확인 필요(?: 사항)?|불확실(?:한 점|성)?)';
  var LABEL = new RegExp('^(?:[^\\w가-힣*]{1,4})?(?:\\*\\*)?(' + KW + '(?:\\s*[/·,]\\s*' + KW + ')*(?:\\s*\\(?\\d+(?:건|가지|개)\\)?)?)(?:\\*\\*)?\\s*(?:[:：](?:\\*\\*)?|[—–-](?=\\s)|$)\\s*');
  function tone(label) { return /미확인|확인 필요|불확실/.test(label) ? 'check' : /의견|이견/.test(label) ? 'split' : 'warn'; }
  function width(ws) { return ws.replace(/\t/g, '    ').length; }
  function cells(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').replace(/\\\|/g, '\u0001').split('|')
      .map(function (c) { return c.replace(/\u0001/g, '|').trim(); });
  }
  function isTable(L, i) {
    return L[i].indexOf('|') > -1 && i + 1 < L.length && L[i + 1].indexOf('|') > -1 && RE.tsep.test(L[i + 1]);
  }
  function startsBlock(L, i) {
    var s = L[i];
    return !s.trim() || RE.fence.test(s) || RE.head.test(s) || RE.hr.test(s) || RE.quote.test(s) || RE.item.test(s) || isTable(L, i);
  }
  function blocks(L) {
    var out = [], i = 0, m;
    while (i < L.length) {
      var s = L[i];
      if (!s.trim()) { i++; continue; }
      if ((m = RE.fence.exec(s))) {
        var ind = m[1].length, mark = m[2], lang = m[3].trim(), buf = [];
        for (i++; i < L.length; i++) {
          var t = L[i].trim();
          if (t.length >= mark.length && t === new Array(t.length + 1).join(mark[0])) { i++; break; }
          buf.push(L[i].slice(0, ind).trim() ? L[i] : L[i].slice(ind));
        }
        out.push({ t: 'code', lang: lang, v: buf.join('\n') }); continue;
      }
      if ((m = RE.head.exec(s))) { out.push({ t: 'h', n: m[1].length, v: m[2] }); i++; continue; }
      if (RE.hr.test(s)) { out.push({ t: 'hr' }); i++; continue; }
      if (RE.quote.test(s)) {
        var q = [];
        while (i < L.length && RE.quote.test(L[i])) q.push(L[i++].replace(RE.quote, ''));
        out.push({ t: 'quote', c: blocks(q) }); continue;
      }
      if (isTable(L, i)) {
        var head = cells(s), rows = [], al = cells(L[i + 1]).map(function (c) {
          return /^:.*:$/.test(c) ? 'center' : /:$/.test(c) ? 'right' : '';
        });
        for (i += 2; i < L.length && L[i].trim() && L[i].indexOf('|') > -1; i++) {
          var r = cells(L[i]);
          if (r.length > head.length) r = r.slice(0, head.length - 1).concat(r.slice(head.length - 1).join(' | '));
          while (r.length < head.length) r.push('');
          rows.push(r);
        }
        out.push({ t: 'table', head: head, rows: rows, al: al }); continue;
      }
      if (RE.item.test(s)) { var res = list(L, i); out.push(res.node); i = res.i; continue; }
      var p = [s.trim()];
      for (i++; i < L.length && !startsBlock(L, i); i++) p.push(L[i].trim());
      out.push({ t: 'p', v: p.join('\n') });
    }
    return out;
  }
  function list(L, i) {
    var m = RE.item.exec(L[i]), base = width(m[1]), ord = /\d/.test(m[2]);
    var node = { t: 'list', ord: ord, items: [] }, last = null;
    for (; i < L.length; i++) {
      if (!L[i].trim()) {
        var j = i + 1; while (j < L.length && !L[j].trim()) j++;
        var nx = j < L.length && RE.item.exec(L[j]);
        if (nx && !RE.hr.test(L[j]) && (width(nx[1]) > base + 1 || /\d/.test(nx[2]) === ord)) { i = j - 1; continue; }
        break;
      }
      if (RE.hr.test(L[i]) || RE.fence.test(L[i])) break;
      m = RE.item.exec(L[i]);
      if (m) {
        var isOrd = /\d/.test(m[2]), task = /^\[([ xX])\]\s+/.exec(m[3]);
        var it = { n: isOrd ? parseInt(m[2], 10) : null, v: task ? m[3].slice(task[0].length) : m[3], task: task ? task[1] !== ' ' : null, kids: [] };
        if (width(m[1]) > base + 1 && node.items.length) { node.items[node.items.length - 1].kids.push(it); last = it; continue; }
        if (isOrd !== ord) break;
        node.items.push(it); last = it; continue;
      }
      if (/^[ \t]{2,}\S/.test(L[i]) && last) { last.v += '\n' + L[i].trim(); continue; }
      break;
    }
    return { node: node, i: i };
  }
  /* 역할 부여: 콜아웃(주의·갈린 의견·미확인) 묶음 */
  function roles(bs) {
    var out = [], i = 0, m;
    var k = bs[0] && bs[0].t === 'h' && /결론|요약|종합|BLUF/i.test(bs[0].v) ? 1 : 0;
    if (bs[k] && bs[k].t === 'p' && !LABEL.test(bs[k].v)) bs[k].lead = true;
    while (i < bs.length) {
      var b = bs[i++];
      if ((b.t === 'p' || b.t === 'h') && (m = LABEL.exec(b.v)) && (b.t === 'p' || m[0].length === b.v.length)) {
        var c = { t: 'call', label: m[1], tone: tone(m[1]), c: [] }, rest = b.v.slice(m[0].length);
        if (rest.trim()) c.c.push({ t: 'p', v: rest });
        if (b.t === 'h') while (i < bs.length && bs[i].t !== 'h' && bs[i].t !== 'hr' && !(bs[i].t === 'p' && LABEL.test(bs[i].v))) c.c.push(bs[i++]);
        else {
          if (!rest.trim() && bs[i] && bs[i].t === 'p' && !LABEL.test(bs[i].v)) c.c.push(bs[i++]);
          while (bs[i] && bs[i].t === 'list') c.c.push(bs[i++]);
        }
        if (c.c.length) { out.push(c); continue; }
      }
      out.push(b);
    }
    return out;
  }
  function parse(src) { return roles(blocks(String(src == null ? '' : src).replace(/\r\n?/g, '\n').split('\n'))); }

  /* ── 3. 인라인: 토큰마다 "그 자리에서" 이스케이프. out(type, text, href)로 출력 형식만 바꿈 ── */
  function inline(s, out, depth) {
    var re = /(`+)([\s\S]*?[^`])\1(?!`)|\*\*(\S(?:[\s\S]*?\S)?)\*\*|~~(\S(?:[\s\S]*?\S)?)~~|\*([^\s*](?:[^*\n]*[^\s*])?)\*|!?\[([^\]\n]{1,300})\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"\n]*")?\)|https?:\/\/[!#-&(-;=?-_a-~]+/g;
    var r = '', at = 0, m; depth = depth || 0;
    function sub(t) { return depth > 3 ? out('text', t) : inline(t, out, depth + 1); }
    while ((m = re.exec(s))) {
      var a = s.charAt(m.index - 1), z = s.charAt(re.lastIndex), x = null, end = re.lastIndex;
      if (m[1]) x = out('code', m[2].replace(/^ (.*) $/, '$1'));
      else if (m[3] || m[5]) { if (!(/[A-Za-z0-9)]/.test(a) && /[A-Za-z0-9(]/.test(z))) x = out(m[3] ? 'b' : 'i', sub(m[3] || m[5])); }
      else if (m[4]) x = out('s', sub(m[4]));
      else if (m[6]) x = safeUrl(m[7]) ? out('a', sub(m[6]), m[7]) : null;
      else {
        var u = m[0].replace(/[.,;:!?*~]+$/, '');
        while (/\)$/.test(u) && u.split(')').length > u.split('(').length) u = u.slice(0, -1);
        end = m.index + u.length; x = out('url', u, u);
      }
      if (x === null) { re.lastIndex = m.index + 1; continue; }
      r += out('text', s.slice(at, m.index)) + x; at = re.lastIndex = end;
    }
    return r + out('text', s.slice(at));
  }
  function outHtml(t, v, href) {
    if (t === 'text') return e(v).replace(/\n/g, '<br>');
    if (t === 'code') return '<code>' + e(v) + '</code>';
    if (t === 'a' || t === 'url') return '<a href="' + e(href) + '" target="_blank" rel="noopener noreferrer">' + (t === 'url' ? e(v) : v) + '</a>';
    var tag = { b: 'strong', i: 'em', s: 's' }[t]; return '<' + tag + '>' + v + '</' + tag + '>';
  }
  function outPlain(t, v, href) { return t === 'a' && v !== href ? v + ' ( ' + href + ' )' : v; }
  function H(s) { return inline(s, outHtml); }
  function P(s) { return inline(s, outPlain); }

  /* ── 4. 출력기: 리치(HTML) / 일반 텍스트 ── */
  var PROSE = /^$|^(text|txt|plain|prompt|md|markdown)\b|[가-힣]/i; /* 글 성격의 코드블록은 가로 스크롤 대신 줄바꿈 */
  function codeName(l) { return /^(|text|txt|plain)$/i.test(l) ? '텍스트' : /^prompt$/i.test(l) ? '프롬프트' : l; }
  function itemsRich(L, f) {
    return L.map(function (x) {
      var kid = x.kids.length ? f({ ord: x.kids[0].n != null, items: x.kids }) : '';
      return '<li' + (x.n != null ? ' value="' + x.n + '"' : '') + '>' + (x.task == null ? '' : x.task ? '☑ ' : '☐ ') + H(x.v) + kid + '</li>';
    }).join('');
  }
  function listRich(b) { var t = b.ord ? 'ol' : 'ul'; return '<' + t + (b.ord && b.items[0].n > 1 ? ' start="' + b.items[0].n + '"' : '') + '>' + itemsRich(b.items, listRich) + '</' + t + '>'; }
  function toRich(src) {
    var bd = 'border:1px solid #999;padding:6px 10px;';
    function one(b) {
      switch (b.t) {
        case 'p': return '<p>' + H(b.v) + '</p>';
        case 'h': return '<h3>' + H(b.v) + '</h3>';
        case 'hr': return '<hr>';
        case 'quote': return '<blockquote>' + b.c.map(one).join('') + '</blockquote>';
        case 'call': return '<p><strong>' + e(b.label) + '</strong></p>' + b.c.map(one).join('');
        case 'list': return listRich(b);
        case 'code': return '<pre><code>' + e(b.v) + '</code></pre>';
        case 'table': return '<table style="border-collapse:collapse"><tr>' + b.head.map(function (c) { return '<th style="' + bd + 'text-align:left">' + H(c) + '</th>'; }).join('') + '</tr>' +
          b.rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td style="' + bd + '">' + H(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>';
      }
      return '';
    }
    return '<meta charset="utf-8">' + parse(src).map(one).join('');
  }
  function toPlain(src) {
    function li(x, pad) {
      var mark = x.task != null ? (x.task ? '☑ ' : '☐ ') : x.n != null ? x.n + '. ' : pad ? '- ' : '• ';
      return pad + mark + P(x.v).replace(/\n/g, '\n' + pad + '  ') + x.kids.map(function (k) { return '\n' + li(k, '   '); }).join('');
    }
    function one(b) {
      switch (b.t) {
        case 'p': return P(b.v);
        case 'h': return '■ ' + P(b.v);
        case 'hr': return '──────────';
        case 'quote': return b.c.map(one).join('\n').replace(/^/gm, '> ');
        case 'list': return b.items.map(function (x) { return li(x, ''); }).join('\n');
        case 'call':
          if (b.c.length === 1 && b.c[0].t === 'p') return '※ ' + b.label + ': ' + one(b.c[0]);
          return '※ ' + b.label + '\n' + b.c.map(one).join('\n');
        case 'code': return '─── ' + codeName(b.lang) + ' ───\n' + b.v + '\n──────────';
        case 'table':
          var two = b.head.length < 3, top = (two ? b.head.filter(Boolean).join(' / ') : b.head[0]);
          if (!b.rows.length) return P(b.head.join(' / '));
          return (top ? '[' + P(top) + ']\n' : '') + b.rows.map(function (r) {
            var rest = r.slice(1).map(function (c, k) { return c ? (two || !b.head[k + 1] ? '' : P(b.head[k + 1]) + ' ') + P(c) : ''; }).filter(Boolean);
            return '• ' + P(r[0]) + (rest.length ? (two ? ': ' : ' — ') + rest.join(' / ') : '');
          }).join('\n');
      }
      return '';
    }
    return parse(src).map(one).join('\n\n').trim();
  }

  /* ── 5. 클립보드: 리치 → 텍스트 → execCommand → 직접 선택 시트 ── */
  function legacyCopy(plain, html) {
    var ta = document.createElement('textarea'), act = document.activeElement, ok = false;
    ta.value = plain; ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px';
    function onCopy(ev) {
      if (!ev.clipboardData) return;
      ev.preventDefault(); ev.stopImmediatePropagation();
      ev.clipboardData.setData('text/plain', plain); if (html) ev.clipboardData.setData('text/html', html);
    }
    document.body.appendChild(ta); document.addEventListener('copy', onCopy, true);
    try { ta.focus({ preventScroll: true }); ta.select(); ta.setSelectionRange(0, plain.length); ok = document.execCommand('copy'); } catch (_) {}
    document.removeEventListener('copy', onCopy, true); ta.remove();
    if (act && act.focus) act.focus({ preventScroll: true });
    return ok;
  }
  function write(plain, html) { /* 반드시 click 핸들러 안에서 동기적으로 호출 */
    var c = window.isSecureContext && navigator.clipboard, p;
    function text() { return c && c.writeText ? c.writeText(plain) : Promise.reject(); }
    try {
      p = html && c && c.write && window.ClipboardItem
        ? c.write([new ClipboardItem({ 'text/plain': new Blob([plain], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]).catch(text)
        : text();
    } catch (_) { p = text(); }
    return p.then(function () { return true; }, function () { return legacyCopy(plain, html); });
  }
  function manual(text) { /* 최후 수단: 직접 선택해서 복사하는 시트 */
    var d = document.createElement('div'); d.className = 'aw-sheet'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-label', '직접 복사');
    d.innerHTML = '<div><p>이 브라우저가 자동 복사를 막았어요. 아래 글을 길게 눌러 복사해 주세요.</p><textarea readonly></textarea><button type="button">닫기</button></div>';
    var ta = d.querySelector('textarea'); ta.value = text;
    function close() { d.remove(); }
    d.addEventListener('click', function (ev) { if (ev.target === d || ev.target.tagName === 'BUTTON') close(); });
    d.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') close(); });
    document.body.appendChild(d); ta.focus(); ta.select();
  }

  /* ── 6. 화면 조판 (어워드급 브리핑) ── */
  function T(s) {
    var h = H(s);
    if (!/<a /.test(h)) h = h.replace(/\d+·\d+|[^\s<>·]{1,6}·/g, '<span class="aw-nb">$&</span>'); /* 가운뎃점이 줄 머리로 오지 않게 */
    return h.replace(/([^\s<>(]*)(\(?)<code>([^<]{1,30})<\/code>([^\s<>]*)/g, function (_, a, p, c, z) {
      return (a ? a + '<wbr>' : '') + '<span class="aw-nb">' + p + '<code>' + c + '</code>' + z + '</span>';
    });
  }
  var LAMP = {
    on: '<circle class="aw-on" cx="7" cy="7" r="4.5"/>',
    off: '<circle class="aw-off" cx="7" cy="7" r="4"/>',
    go: '<circle class="aw-halo" cx="7" cy="7" r="6.4"/><circle class="aw-go" cx="7" cy="7" r="3.6"/>',
    dash: '<path class="aw-dash" d="M3 7h8"/>'
  };
  function lamp(kind, cls) { return '<svg' + (cls ? ' class="' + cls + '"' : '') + ' viewBox="0 0 14 14" aria-hidden="true">' + LAMP[kind] + '</svg>'; }

  /* 상태: 원문은 store, 복사/펼침 표시는 copied·expanded → 폴링으로 DOM이 갈려도 유지 */
  var store = {}, codesById = {}, copied = {}, expanded = {}, HOLD = 1800, toast = function () {}, seq = 0, playRaf = 0, playRoot = null;

  function cpKey(id, kind, i) { return id + ':' + kind + (i == null ? '' : ':' + i); }
  function isOk(key) { return copied[key] > Date.now(); }
  function cp(id, kind, label, aria, i) {
    var key = cpKey(id, kind, i);
    return '<button type="button" class="aw-cp" data-aw-copy="' + kind + '"' + (i == null ? '' : ' data-aw-i="' + i + '"') +
      ' data-aw-key="' + e(key) + '" aria-label="' + e(aria) + '"><span class="aw-t"><span class="aw-n">' + e(label) +
      '</span><span class="aw-y" aria-hidden="true">복사됨</span></span><svg viewBox="0 0 22 22" aria-hidden="true"><g class="aw-sh"><path d="M8 7.5h8.5a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1z"/><path d="M4 14.5V5a1 1 0 0 1 1-1h8.5"/></g><path class="aw-ck" d="M4.5 11.5l4.5 4.5 9-10"/></svg></button>';
  }
  function paint(key) {
    var on = isOk(key);
    document.querySelectorAll('[data-aw-key]').forEach(function (b) {
      if (b.getAttribute('data-aw-key') !== key) return;
      b.classList.toggle('is-ok', on);
    });
  }
  /* DOM을 새로 넣은 뒤 호출: HTML은 상태를 담지 않으므로(폴링 캐시 비교용)
     복사 '복사됨'·코드 펼침 같은 UI 상태는 여기서 상태 저장소로부터 다시 입힌다. */
  function sync(root) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('[data-aw-key]').forEach(function (b) {
      if (!b.closest || !b.closest('.aw')) return;
      b.classList.toggle('is-ok', isOk(b.getAttribute('data-aw-key')));
    });
    root.querySelectorAll('.aw-more').forEach(function (more) {
      if (!more.closest || !more.closest('.aw')) return;
      var key = more.getAttribute('data-aw-more'), on = !!expanded[key], box = more.closest('.aw-cb');
      if (box) box.classList.toggle('is-clamped', !on);
      more.setAttribute('aria-expanded', on ? 'true' : 'false');
      var codeEl = box && box.querySelector('pre code');
      var n = codeEl ? codeEl.textContent.split('\n').length : 0;
      more.textContent = on ? '접기' : '전체 ' + n + '줄 보기';
    });
  }

  var HEADRE = /^(?:\*\*)?\s*(?:한 줄 결론|최종 결론|결론|요약|종합)\s*(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*([\s\S]+?)(?:\s+\/\s+(.+))?$/;
  function asHeadline(b) {
    if (!b || b.t !== 'p') return false;
    var v = String(b.v || '').trim();
    if (!v) return false;
    if (HEADRE.test(v)) return true;
    return v.length <= 110 && v.indexOf('\n') < 0;
  }
  function headline(p) {
    var raw = String(p.v || '').trim(), m = HEADRE.exec(raw), v = m ? m[1] : raw, st = m && m[2];
    v = v.replace(/\s*\*\*$/, '').trim();
    var parts = v.length <= 30 ? v.split(/,\s+/) : [v];
    return (st ? '<p class="aw-stat">' + lamp('go', 'aw-lamp') + e(st) + '</p>' : '') + '<h1' + (v.length > 30 ? ' class="aw-long"' : '') + '>' + parts.map(function (t, i) {
      return '<span' + (/(보류|대기|중단|미정)$/.test(t) ? ' class="aw-hold"' : '') + '>' + T(t) + (i < parts.length - 1 ? ',' : '') + '</span>';
    }).join(' ') + '</h1>';
  }
  /* ```지연 블록: 이름 | 평균 | 최대 (두 줄) → 같은 눈금 위아래 계산자 */
  function rule(b) {
    var r = b.v.split('\n').map(function (l) { var c = l.split('|'); return { n: String(c[0] || '').trim(), a: +c[1], m: +c[2] }; });
    if (r.length !== 2 || r.some(function (x) { return !(x.a > 0 && x.m >= x.a); })) return '';
    var N = Math.ceil(Math.max(r[0].m, r[1].m)), X = function (v) { return (v / N * 100).toFixed(3) + '%'; }, s = '', i;
    for (i = 0; i <= N * 2; i++) { var L = i % 2 ? 5 : 9; s += '<path class="aw-tick" d="M0 0v' + L + 'M0 ' + (38 - L) + 'v' + L + '" style="transform:translate(' + X(i / 2) + ',95px)"/>'; }
    var lab = ''; for (i = 0; i <= N; i++) lab += '<text class="aw-num" x="' + X(i) + '" y="119" text-anchor="middle">' + i + '</text>';
    function val(v, y, c, y1, y2) {
      var num = String(v);
      return '<line class="aw-ned ' + c + '" x1="' + X(v) + '" x2="' + X(v) + '" y1="' + y1 + '" y2="' + y2 + '"/><svg x="' + X(v) + '" y="' + y + '"><text x="-8" text-anchor="end" class="aw-lb ' + c + '">평균</text><text class="aw-num aw-big ' + c + '" x="7">' + e(num) + '<tspan class="aw-unit" dx="3">초</tspan></text></svg>';
    }
    return '<figure class="aw-rule"><svg role="img" aria-label="' + e(r.map(function (x) { return x.n + ' 평균 ' + x.a + '초, 최대 ' + x.m + '초'; }).join('. ')) + '">' +
      '<text class="aw-nm" x="0" y="64">' + e(r[0].n) + '</text>' + val(r[0].a, 64, '', 8, 95) +
      '<text x="100%" y="64" text-anchor="end">최대 ' + e(r[0].m) + '초</text>' +
      '<rect class="aw-old" x="0" y="77" width="' + X(r[0].m) + '" height="11"/><rect class="aw-run" data-s="' + r[0].m + '" x="0" y="77" width="0" height="11"/>' + s + lab +
      '<rect class="aw-new" data-s="' + r[1].m + '" data-full="' + X(r[1].m) + '" x="0" y="140" width="' + X(r[1].m) + '" height="11"/>' +
      '<svg x="' + X(r[1].m) + '" y="151"><text class="aw-cn" x="8">최대 ' + e(r[1].m) + '초</text></svg>' + val(r[1].a, 220, 'aw-c', 133, 221) +
      '<text class="aw-nm" x="100%" y="220" text-anchor="end">' + e(r[1].n) + '</text></svg>' +
      '<figcaption class="aw-cap"><span>계산값이며 실측 전입니다.</span><button type="button" class="aw-play"><svg viewBox="0 0 9 11" aria-hidden="true"><path d="M0 0l9 5.5L0 11z"/></svg><span>실제 속도로 보기</span></button></figcaption></figure>';
  }
  /* 조건 문장: "이름 0건, 이름 0건, 이름 최대 8초 이내(주석)입니다." → 값이 먼저 보이는 줄 */
  function gate(v) {
    var m = /^(.+?)(?:\(([^)]*)\))?입니다\.\s*([\s\S]*)$/.exec(v); if (!m) return null;
    var rows = m[1].split(/,\s+/).map(function (t) { return /^(.+?)\s+((?:최대\s+|최소\s+)?\d[\d.,]*\s*(?:건|초|분|시간|%|원|회|개)(?:\s*(?:이내|이하|이상|미만))?)$/.exec(t); });
    if (rows.length < 2 || rows.some(function (x) { return !x; })) return null;
    return '<div class="aw-gate">' + rows.map(function (x) { return '<div><span>' + T(x[1]) + '</span><span class="aw-num">' + e(x[2]) + '</span></div>'; }).join('') + (m[2] ? '<small>' + e(m[2]) + '</small>' : '') + '</div>' + (m[3] ? '<p>' + T(m[3]) + '</p>' : '');
  }
  function evidence(b) {
    return '<ol>' + b.items.map(function (it, i) {
      var first = true;
      return '<li class="aw-ev"><span class="aw-num" aria-hidden="true">' + (it.n || i + 1) + '</span><h2>' + T(it.v) + '</h2>' + (it.kids.length ? '<ul class="aw-kids">' + it.kids.map(function (k) {
        var m = /^([^:：]{1,14})[:：]\s+([\s\S]+)$/.exec(k.v), l = m && m[1], step = l && !/^(확인|미확인|근거|출처)$/.test(l), kind = !l ? 'dash' : /^미확인/.test(l) ? 'off' : !step ? 'on' : /^(오늘|지금)/.test(l) && first ? 'go' : 'off';
        if (kind === 'go') first = false;
        return '<li' + (step ? ' class="aw-step"' : '') + '><span class="aw-m">' + lamp(kind) + '</span><div class="aw-x">' + (step ? '<b>' + T(l) + '</b>' + (/조건|기준/.test(l) && gate(m[2]) || '<p>' + T(m[2]) + '</p>') : '<p>' + (l ? '<b>' + T(l) + '</b>' : '') + T(m ? m[2] : k.v) + '</p>') + '</div></li>';
      }).join('') + '</ul>' : '') + '</li>';
    }).join('') + '</ol>';
  }
  function generic(b, id, codes) {
    switch (b.t) {
      case 'p': return '<p>' + T(b.v) + '</p>';
      case 'h': return '<h2>' + T(b.v) + '</h2>';
      case 'hr': return '';
      case 'quote': return b.c.map(function (x) { return generic(x, id, codes); }).join('');
      case 'list': return '<ul class="aw-gen">' + b.items.map(function (x) { return '<li>' + T(x.v) + (x.kids.length ? generic({ t: 'list', items: x.kids }, id, codes) : '') + '</li>'; }).join('') + '</ul>';
      case 'table':
        return '<div class="aw-tb" tabindex="0" role="region" aria-label="비교표"><table><thead><tr>' + b.head.map(function (c, k) { return '<th scope="col"' + (b.al[k] === 'right' ? ' class="aw-r"' : '') + '>' + T(c) + '</th>'; }).join('') + '</tr></thead><tbody>' +
          b.rows.map(function (r) { return '<tr>' + r.map(function (c, k) { return '<td' + (b.al[k] === 'right' ? ' class="aw-r"' : '') + '>' + T(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
      case 'code':
        var i = codes.length; codes.push(b.v);
        var prose = PROSE.test(b.lang), name = codeName(b.lang).replace(/^python$/i, 'Python');
        var n = b.v.split('\n').length, long = n > 14, key = cpKey(id, 'code', i);
        return '<div class="aw-cb' + (prose ? ' aw-prose' : '') + (long ? ' is-clamped' : '') + '"><div class="aw-bar"><span>' + e(name) + '</span>' + cp(id, 'code', '복사', name + ' 코드 복사', i) + '</div><pre tabindex="0"><code>' +
          b.v.split('\n').map(function (l) { var m = prose ? null : /^(.*?)(\s*#\s.*)$/.exec(l); return m ? e(m[1]) + '<i>' + e(m[2]) + '</i>' : e(l); }).join('\n') + '</code></pre>' +
          (long ? '<button type="button" class="aw-more" data-aw-more="' + e(key) + '" aria-expanded="false">전체 ' + n + '줄 보기</button>' : '') + '</div>';
    }
    return '';
  }
  function shareOf(src) {
    var t = String(src == null ? '' : src).replace(/\r\n?/g, '\n');
    var out = t.replace(/^[ \t]*```지연[ \t]*\n[\s\S]*?\n[ \t]*```[ \t]*(?:\n+|$)/gm, '');
    return out.trim() ? out : t;
  }
  function renderInner(src, opts, id) {
    var bs = parse(src), fig = '', out = '', sec = null, secs = [], evDone = false, codes = [];
    var head = null;
    if (bs.length && asHeadline(bs[0])) head = bs.shift();
    bs = bs.filter(function (b) { if (b.t === 'code' && /^지연$/.test(String(b.lang || '').trim())) { fig = fig || rule(b); return false; } return true; });
    bs.forEach(function (b) {
      if (b.t === 'list' && !evDone) { evDone = true; sec = null; secs.push({ k: 'aw-body', h: evidence(b) }); return; }
      if (b.t === 'call') {
        sec = null;
        secs.push({ k: 'aw-band', h: '<h2>' + e(b.label.replace(/\s*·\s*/g, ', ')) + '</h2><div>' + b.c.map(function (c) {
          return c.t === 'p' ? c.v.replace(/([가-힣]\.)\s+/g, '$1\n').split('\n').map(function (t) { return '<p>' + T(t) + '</p>'; }).join('') : generic(c, id, codes);
        }).join('') + '</div>' });
        return;
      }
      if (b.t === 'h' || !sec) { sec = { k: 'aw-sec', h: '' }; secs.push(sec); }
      if (b.t === 'code') sec.k = 'aw-sec aw-field';
      sec.h += generic(b, id, codes);
    });
    codesById[id] = codes;
    var last = '<div class="aw-end">' + cp(id, 'rich', '브리핑 복사', '브리핑 전체 복사') + cp(id, 'md', '마크다운 원문', '마크다운 원문 복사') + '</div>';
    if (!secs.length) secs.push({ k: 'aw-sec', h: '' });
    secs.forEach(function (s, i) {
      out += '<section class="' + s.k + '"' + (s.k === 'aw-body' ? ' aria-label="핵심 근거"' : '') + '><div class="aw-w">' + s.h + (i === secs.length - 1 && s.k !== 'aw-band' ? last : '') + '</div></section>';
    });
    if (secs[secs.length - 1].k === 'aw-band') out += '<section class="aw-sec"><div class="aw-w">' + last + '</div></section>';
    var mastLabel = opts.label || '클로드 최종 브리핑';
    return '<header class="aw-top"><div class="aw-w"><div class="aw-mast"><b>' + e(mastLabel) + '</b>' + cp(id, 'rich', opts.date || '브리핑', '브리핑 전체 복사') + '</div>' + (head ? headline(head) : '') + fig + '</div></header>' + out;
  }
  function render(src, opts) {
    opts = opts || {};
    var id = String(opts.id || ('aw-' + (++seq)));
    var text = src == null ? '' : String(src);
    store[id] = text;
    codesById[id] = [];
    try {
      return '<div class="aw" data-aw-host="' + e(id) + '">' + renderInner(text, opts, id) + '</div>';
    } catch (_) {
      return '<div class="aw" data-aw-host="' + e(id) + '"><div class="aw-fallback"><p>' + e(text).replace(/\n/g, '<br>') + '</p></div></div>';
    }
  }

  /* ── 7. 동작: 문서 캡처 단계에서 가로채 카드 클릭(상세 열기·확인 등)과 분리 ── */
  function playRule(root, btn) {
    var run = root.querySelector('.aw-rule .aw-run'), nw = root.querySelector('.aw-rule .aw-new'), lab = btn.querySelector('span');
    if (!run || !nw) return;
    function done() {
      cancelAnimationFrame(playRaf); playRaf = 0; playRoot = null;
      run.setAttribute('width', 0);
      if (nw.getAttribute('data-full')) nw.setAttribute('width', nw.getAttribute('data-full'));
      if (lab) lab.textContent = '실제 속도로 보기';
    }
    if (playRaf) { var same = playRoot === root; done(); if (same) return; }
    var N = +run.getAttribute('data-s'), M = +nw.getAttribute('data-s'), full = nw.getAttribute('data-full'), t0 = performance.now();
    playRoot = root;
    (function step(t) {
      if (playRoot !== root || !run.isConnected) return;
      var s = Math.max(0, (t - t0) / 1000); if (s >= N + .8) return done();
      var k = 100 / Math.ceil(Math.max(N, M));
      run.setAttribute('width', Math.min(s, N) * k + '%');
      nw.setAttribute('width', Math.min(s, M) * k + '%');
      if (lab) lab.textContent = Math.min(s, N).toFixed(1) + '초';
      playRaf = requestAnimationFrame(step);
    })(t0);
  }
  function onClick(ev) {
    var t = ev.target; if (!t || !t.closest) return;
    var btn = t.closest('.aw-cp'), more = t.closest('.aw-more'), play = t.closest('.aw-play');
    if (!btn && !more && !play) return;
    var root = t.closest('.aw'); if (!root) return;
    ev.preventDefault(); ev.stopPropagation(); /* 카드 전체 클릭 핸들러와 충돌 방지 */
    var id = root.getAttribute('data-aw-host');
    if (play) { playRule(root, play); return; }
    if (more) {
      var mkey = more.getAttribute('data-aw-more'); var op = expanded[mkey] = !expanded[mkey];
      var box = more.closest('.aw-cb');
      if (box) {
        box.classList.toggle('is-clamped', !op);
        var codeEl = box.querySelector('pre code');
        var n = codeEl ? codeEl.textContent.split('\n').length : 0;
        more.setAttribute('aria-expanded', op ? 'true' : 'false');
        more.textContent = op ? '접기' : '전체 ' + n + '줄 보기';
      }
      return;
    }
    var kind = btn.getAttribute('data-aw-copy'), src = store[id], key = btn.getAttribute('data-aw-key'), plain, html, msg;
    if (!src) return toast('복사할 내용이 없습니다', 'error');
    if (kind === 'code') { plain = (codesById[id] || [])[+btn.getAttribute('data-aw-i')] || ''; msg = '코드를 복사했어요'; }
    else if (kind === 'md') { plain = shareOf(src); msg = '마크다운 원문을 복사했어요'; }
    else { var sh = shareOf(src); plain = toPlain(sh); html = toRich(sh); msg = '브리핑을 복사했어요'; }
    write(plain, html).then(function (ok) {
      if (!ok) return manual(plain);
      copied[key] = Date.now() + HOLD; paint(key);
      setTimeout(function () { paint(key); }, HOLD + 30);
      toast(msg, 'ok');
    });
  }
  var inited = false;
  var kit = {
    parse: parse, toPlain: toPlain, toRich: toRich, write: write, render: render, sync: sync,
    init: function (o) {
      if (o && o.toast) toast = o.toast;
      if (inited) return; inited = true;
      document.addEventListener('click', onClick, true);
    },
    _state: { copied: copied, expanded: expanded, store: store }
  };
  return kit;
})();
/* ==== AWARD BRIEFING KIT v1 END ==== */
