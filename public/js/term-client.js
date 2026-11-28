/**
 * HomeNet Hub — Zero-Dependency Lightweight ANSI Web Terminal Client
 * Implements the Proxmox VE `termproxy` WebSocket framing protocol:
 *   - Input:     `0:${utf8ByteLen}:${text}`
 *   - Resize:    `1:${cols}:${rows}:`
 *   - Keepalive: `2` (every 25s)
 *
 * Strictly CSP-safe (script-src 'self', zero eval, zero inline handlers, zero external deps).
 */

const MAX_SCROLLBACK = 2000;
const KEEPALIVE_INTERVAL_MS = 25000;
const MIN_COLS = 40;
const MIN_ROWS = 12;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function defaultStyle() {
  return {
    fg: null,
    bg: null,
    bold: false,
    dim: false,
    italic: false,
    underline: false,
    inverse: false,
  };
}

function cloneStyle(st) {
  return {
    fg: st.fg,
    bg: st.bg,
    bold: st.bold,
    dim: st.dim,
    italic: st.italic,
    underline: st.underline,
    inverse: st.inverse,
  };
}

function sameStyle(a, b) {
  return (
    a.fg === b.fg &&
    a.bg === b.bg &&
    a.bold === b.bold &&
    a.dim === b.dim &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.inverse === b.inverse
  );
}

function styleToClasses(st) {
  const cls = [];
  if (st.bold) cls.push('ansi-bold');
  if (st.dim) cls.push('ansi-dim');
  if (st.italic) cls.push('ansi-italic');
  if (st.underline) cls.push('ansi-underline');
  if (st.inverse) cls.push('ansi-inverse');
  if (st.fg !== null) cls.push(`ansi-fg-${st.fg}`);
  if (st.bg !== null) cls.push(`ansi-bg-${st.bg}`);
  return cls.join(' ');
}

function map256To16(code) {
  const n = Number(code);
  if (!Number.isFinite(n) || n < 0) return null;
  if (n < 8) return 30 + n;
  if (n < 16) return 90 + (n - 8);
  if (n >= 232) {
    return n < 244 ? 90 : 37;
  }
  const idx = n - 16;
  const r = Math.floor(idx / 36);
  const g = Math.floor((idx % 36) / 6);
  const b = idx % 6;
  const bright = r >= 4 || g >= 4 || b >= 4;
  const bitR = r >= 2 ? 1 : 0;
  const bitG = g >= 2 ? 2 : 0;
  const bitB = b >= 2 ? 4 : 0;
  const colorIdx = bitR | bitG | bitB;
  return (bright ? 90 : 30) + colorIdx;
}

export class PveTermClient {
  constructor(containerEl, opts = {}) {
    this.containerEl = containerEl;
    this.opts = {
      wsUrl: '',
      demoMode: false,
      title: 'PVE Shell',
      cols: 96,
      rows: 28,
      onStatusChange: () => {},
      onResize: () => {},
      ...opts,
    };

    this.status = 'disconnected';
    this.ws = null;
    this.disconnected = false;
    this.gotInitialOk = false;
    this.keepaliveTimer = null;
    this.resizeObserver = null;
    this.renderRaf = null;
    this.cols = Math.max(MIN_COLS, Number(this.opts.cols) || 96);
    this.rows = Math.max(MIN_ROWS, Number(this.opts.rows) || 28);

    this.encoder = new TextEncoder();
    this.decoder = new TextDecoder('utf-8', { fatal: false });

    // Terminal screen buffer: array of lines; each line is array of { ch, style }
    this.lines = [[]];
    this.cursorRow = 0;
    this.cursorCol = 0;
    this.curStyle = defaultStyle();
    this.parserState = 'normal'; // normal | esc | csi | osc | osc_esc
    this.csiBuf = '';
    this.oscBuf = '';
    this.demoLineBuf = '';
    this.demoCwd = '~';

    this.boundListeners = [];
    this._buildDom();
  }

  _buildDom() {
    if (!this.containerEl) return;
    this.containerEl.innerHTML = '';
    this.containerEl.classList.add('pve-term-host');
    this.containerEl.setAttribute('tabindex', '0');
    this.containerEl.setAttribute('role', 'application');
    this.containerEl.setAttribute('aria-label', `${this.opts.title || 'PVE Shell'} 终端输出区域`);

    this.screenEl = document.createElement('div');
    this.screenEl.className = 'pve-term-screen mono';
    this.containerEl.appendChild(this.screenEl);

    // Hidden measure span for accurate cols x rows calculation
    this.measureEl = document.createElement('span');
    this.measureEl.className = 'pve-term-measure mono';
    this.measureEl.setAttribute('aria-hidden', 'true');
    this.measureEl.textContent = 'MMMMMMMMMM';
    this.containerEl.appendChild(this.measureEl);
  }

  _setStatus(nextStatus, detail = '') {
    this.status = nextStatus;
    try {
      this.opts.onStatusChange(nextStatus, detail);
    } catch {
      // ignore listener error
    }
  }

  _resolveWsUrl(raw) {
    const str = String(raw || '').trim();
    if (!str) return '';
    if (str.startsWith('ws://') || str.startsWith('wss://')) return str;
    if (str.startsWith('/') && !str.startsWith('//') && !str.includes('\\')) {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${window.location.host}${str}`;
    }
    return '';
  }

  connect() {
    this.disconnected = false;
    this.gotInitialOk = false;
    this.decoder = new TextDecoder('utf-8', { fatal: false });
    this._bindEvents();
    this._bindResizeObserver();
    this._computeSizeFromDom();

    if (this.opts.demoMode) {
      this._setStatus('connecting', '正在初始化演示终端会话…');
      this.clear();
      this._writeAnsi(
        `\x1b[1;32mHomeNet Hub PVE Terminal (Demo Mode)\x1b[0m\r\n` +
          `\x1b[2mConnected to ${this.opts.title || 'pve-demo'} · 输入 help 查看可用演示命令\x1b[0m\r\n\r\n` +
          `\x1b[1;36mroot@pve-demo\x1b[0m:\x1b[1;34m~\x1b[0m# `
      );
      this._setStatus('connected', '演示模式');
      this.focus();
      return;
    }

    const wsUrl = this._resolveWsUrl(this.opts.wsUrl);
    if (!wsUrl) {
      this._setStatus('error', '无效的终端 WebSocket 代理地址');
      return;
    }

    this._setStatus('connecting', '正在建立 Proxmox 终端加密隧道…');

    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch (err) {
      this._setStatus('error', err?.message || '无法创建 WebSocket 连接');
      return;
    }

    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      if (this.disconnected) return;
      this._setStatus('connected', `${this.cols}×${this.rows}`);
      this._sendResizeFrame(this.cols, this.rows);
      this._startKeepalive();
      this.focus();
    };

    ws.onmessage = (evt) => {
      if (this.disconnected) return;
      if (typeof evt.data === 'string') {
        this._handleIncomingText(evt.data);
      } else if (evt.data instanceof ArrayBuffer) {
        const text = this.decoder.decode(new Uint8Array(evt.data), { stream: true });
        this._handleIncomingText(text);
      } else if (evt.data instanceof Blob) {
        evt.data
          .arrayBuffer()
          .then((buf) => {
            if (this.disconnected) return;
            const text = this.decoder.decode(new Uint8Array(buf), { stream: true });
            this._handleIncomingText(text);
          })
          .catch(() => {});
      }
    };

    ws.onerror = () => {
      if (this.disconnected) return;
      this._setStatus('error', 'WebSocket 终端连接异常或被拒绝');
    };

    ws.onclose = (evt) => {
      this._stopKeepalive();
      if (this.disconnected) return;
      const reason = evt.reason || (evt.code === 1000 ? '终端会话已正常关闭' : `连接已断开 (code ${evt.code})`);
      if (this.status !== 'error') {
        this._setStatus('disconnected', reason);
      }
      this._writeAnsi(`\r\n\x1b[2;33m[${reason}]\x1b[0m\r\n`);
    };
  }

  _handleIncomingText(text) {
    if (!text) return;
    // Ignore lone initial "OK" handshake response from PVE termproxy
    if (!this.gotInitialOk) {
      this.gotInitialOk = true;
      const trimmed = text.trim();
      if (trimmed === 'OK') return;
      if (text.startsWith('OK\n')) {
        text = text.slice(3);
      } else if (text.startsWith('OK\r\n')) {
        text = text.slice(4);
      }
    }
    if (text) this._writeAnsi(text);
  }

  _startKeepalive() {
    this._stopKeepalive();
    this.keepaliveTimer = setInterval(() => {
      if (this.disconnected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      try {
        this.ws.send('2');
      } catch {
        // ignore
      }
    }, KEEPALIVE_INTERVAL_MS);
  }

  _stopKeepalive() {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
  }

  _sendResizeFrame(cols, rows) {
    if (this.opts.demoMode) return;
    if (this.disconnected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const c = Math.max(MIN_COLS, Math.floor(Number(cols) || 80));
    const r = Math.max(MIN_ROWS, Math.floor(Number(rows) || 24));
    try {
      this.ws.send(`1:${c}:${r}:`);
    } catch {
      // ignore
    }
  }

  sendText(str) {
    const text = String(str ?? '');
    if (!text || this.disconnected) return false;

    if (this.opts.demoMode) {
      this._handleDemoInput(text);
      return true;
    }

    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    const utf8ByteLen = this.encoder.encode(text).length;
    try {
      this.ws.send(`0:${utf8ByteLen}:${text}`);
      return true;
    } catch {
      return false;
    }
  }

  sendCtrlC() {
    return this.sendText('\x03');
  }

  clear() {
    this.lines = [[]];
    this.cursorRow = 0;
    this.cursorCol = 0;
    this.curStyle = defaultStyle();
    this._scheduleRender();
  }

  resize(cols, rows) {
    const nextCols = Math.max(MIN_COLS, Math.floor(Number(cols) || this.cols));
    const nextRows = Math.max(MIN_ROWS, Math.floor(Number(rows) || this.rows));
    if (nextCols === this.cols && nextRows === this.rows) return;
    this.cols = nextCols;
    this.rows = nextRows;
    this._sendResizeFrame(this.cols, this.rows);
    try {
      this.opts.onResize({ cols: this.cols, rows: this.rows });
    } catch {
      // ignore
    }
  }

  focus() {
    try {
      this.containerEl?.focus({ preventScroll: true });
    } catch {
      // ignore
    }
  }

  disconnect() {
    if (this.disconnected) return;
    this.disconnected = true;
    this._stopKeepalive();
    if (this.renderRaf) {
      cancelAnimationFrame(this.renderRaf);
      this.renderRaf = null;
    }
    this._unbindEvents();
    this._unbindResizeObserver();
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
          this.ws.close(1000, 'Client closed');
        }
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  /* ==========================================================================
   * Resize Observer & Character Cell Measurement
   * ========================================================================== */
  _computeSizeFromDom() {
    if (!this.containerEl || !this.measureEl) return;
    const rect = this.containerEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const mRect = this.measureEl.getBoundingClientRect();
    const charW = mRect.width > 0 ? mRect.width / 10 : 7.8;
    const lineH = mRect.height > 0 ? mRect.height : 19;
    const usableW = Math.max(240, rect.width - 28);
    const usableH = Math.max(160, rect.height - 24);
    const cols = Math.max(MIN_COLS, Math.min(240, Math.floor(usableW / charW)));
    const rows = Math.max(MIN_ROWS, Math.min(80, Math.floor(usableH / lineH)));
    this.resize(cols, rows);
  }

  _bindResizeObserver() {
    this._unbindResizeObserver();
    if (typeof ResizeObserver !== 'function' || !this.containerEl) return;
    this.resizeObserver = new ResizeObserver(() => {
      if (!this.disconnected) this._computeSizeFromDom();
    });
    this.resizeObserver.observe(this.containerEl);
  }

  _unbindResizeObserver() {
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
  }

  /* ==========================================================================
   * Keyboard & Paste Event Handling
   * ========================================================================== */
  _addListener(target, type, fn, opts) {
    if (!target) return;
    target.addEventListener(type, fn, opts);
    this.boundListeners.push({ target, type, fn, opts });
  }

  _bindEvents() {
    this._unbindEvents();
    if (!this.containerEl) return;

    this._addListener(this.containerEl, 'click', () => {
      const sel = window.getSelection?.();
      if (sel && sel.toString().length > 0) return;
      this.focus();
    });

    this._addListener(this.containerEl, 'paste', (e) => {
      const text = e.clipboardData?.getData('text');
      if (text) {
        e.preventDefault();
        this.sendText(text.replace(/\r?\n/g, '\r'));
      }
    });

    this._addListener(this.containerEl, 'keydown', (e) => {
      if (this.disconnected) return;

      // Allow browser copy / paste shortcuts
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const low = String(e.key || '').toLowerCase();
        if (low === 'v') return; // let native paste event fire
        if (low === 'c' && e.shiftKey) return; // Ctrl+Shift+C copy
        if (low === 'c' && e.metaKey) return; // Cmd+C copy on macOS
        if (low === 'c' && window.getSelection?.().toString()) return; // copy active selection
      }

      // Ctrl + A..Z -> \x01..\x1a
      if (e.ctrlKey && !e.altKey && !e.metaKey && typeof e.key === 'string' && e.key.length === 1) {
        const code = e.key.toUpperCase().charCodeAt(0);
        if (code >= 65 && code <= 90) {
          e.preventDefault();
          e.stopPropagation();
          this.sendText(String.fromCharCode(code - 64));
          return;
        }
        if (e.key === '[') {
          e.preventDefault();
          this.sendText('\x1b');
          return;
        }
        if (e.key === '\\') {
          e.preventDefault();
          this.sendText('\x1c');
          return;
        }
        if (e.key === ']') {
          e.preventDefault();
          this.sendText('\x1d');
          return;
        }
      }

      // Special keys
      const specialMap = {
        Enter: '\r',
        Backspace: '\x7f',
        Tab: '\t',
        Escape: '\x1b',
        ArrowUp: '\x1b[A',
        ArrowDown: '\x1b[B',
        ArrowRight: '\x1b[C',
        ArrowLeft: '\x1b[D',
        Home: '\x1b[H',
        End: '\x1b[F',
        PageUp: '\x1b[5~',
        PageDown: '\x1b[6~',
        Insert: '\x1b[2~',
        Delete: '\x1b[3~',
      };

      if (specialMap[e.key]) {
        e.preventDefault();
        e.stopPropagation();
        this.sendText(specialMap[e.key]);
        return;
      }

      // Printable character
      if (!e.ctrlKey && !e.metaKey && typeof e.key === 'string' && e.key.length === 1) {
        e.preventDefault();
        e.stopPropagation();
        if (e.altKey) {
          this.sendText(`\x1b${e.key}`);
        } else {
          this.sendText(e.key);
        }
      }
    });
  }

  _unbindEvents() {
    for (const { target, type, fn, opts } of this.boundListeners) {
      try {
        target.removeEventListener(type, fn, opts);
      } catch {
        // ignore
      }
    }
    this.boundListeners = [];
  }

  /* ==========================================================================
   * ANSI VT100 / SGR Stream Parser & Buffer Engine
   * ========================================================================== */
  _ensureLine(row) {
    while (this.lines.length <= row) {
      this.lines.push([]);
    }
    if (this.lines.length > MAX_SCROLLBACK) {
      const overflow = this.lines.length - MAX_SCROLLBACK;
      this.lines.splice(0, overflow);
      this.cursorRow = Math.max(0, this.cursorRow - overflow);
    }
  }

  _putChar(ch) {
    this._ensureLine(this.cursorRow);
    const line = this.lines[this.cursorRow];
    while (line.length < this.cursorCol) {
      line.push({ ch: ' ', style: defaultStyle() });
    }
    line[this.cursorCol] = { ch, style: cloneStyle(this.curStyle) };
    this.cursorCol += 1;
  }

  _applySgr(paramStr) {
    const parts = (paramStr === '' ? '0' : paramStr).split(';').map((s) => Number.parseInt(s || '0', 10));
    for (let i = 0; i < parts.length; i++) {
      const p = Number.isFinite(parts[i]) ? parts[i] : 0;
      if (p === 0) {
        this.curStyle = defaultStyle();
      } else if (p === 1) {
        this.curStyle.bold = true;
      } else if (p === 2) {
        this.curStyle.dim = true;
      } else if (p === 3) {
        this.curStyle.italic = true;
      } else if (p === 4) {
        this.curStyle.underline = true;
      } else if (p === 7) {
        this.curStyle.inverse = true;
      } else if (p === 22) {
        this.curStyle.bold = false;
        this.curStyle.dim = false;
      } else if (p === 23) {
        this.curStyle.italic = false;
      } else if (p === 24) {
        this.curStyle.underline = false;
      } else if (p === 27) {
        this.curStyle.inverse = false;
      } else if ((p >= 30 && p <= 37) || (p >= 90 && p <= 97)) {
        this.curStyle.fg = p;
      } else if (p === 39) {
        this.curStyle.fg = null;
      } else if ((p >= 40 && p <= 47) || (p >= 100 && p <= 107)) {
        this.curStyle.bg = p;
      } else if (p === 49) {
        this.curStyle.bg = null;
      } else if (p === 38 || p === 48) {
        const isFg = p === 38;
        const mode = parts[i + 1];
        if (mode === 5 && parts[i + 2] !== undefined) {
          const mapped = map256To16(parts[i + 2]);
          if (mapped !== null) {
            if (isFg) this.curStyle.fg = mapped;
            else this.curStyle.bg = mapped + 10;
          }
          i += 2;
        } else if (mode === 2 && parts[i + 4] !== undefined) {
          i += 4;
        }
      }
    }
  }

  _handleCsi(finalChar, rawParams) {
    // Strip private mode prefix like '?' or '>'
    const isPrivate = rawParams.startsWith('?') || rawParams.startsWith('>');
    const cleanParams = isPrivate ? rawParams.slice(1) : rawParams;
    const nums = cleanParams
      ? cleanParams.split(';').map((s) => (s === '' ? 0 : Number.parseInt(s, 10) || 0))
      : [];

    if (finalChar === 'm' && !isPrivate) {
      this._applySgr(cleanParams);
      return;
    }

    if (isPrivate) {
      // Ignore private terminal modes (?2004h, ?25h, ?1049h, etc.) cleanly
      return;
    }

    if (finalChar === 'J') {
      const mode = nums[0] || 0;
      if (mode === 2 || mode === 3) {
        this.lines = [[]];
        this.cursorRow = 0;
        this.cursorCol = 0;
      } else if (mode === 0) {
        this._ensureLine(this.cursorRow);
        this.lines[this.cursorRow].length = Math.min(this.lines[this.cursorRow].length, this.cursorCol);
        this.lines.length = this.cursorRow + 1;
      }
      return;
    }

    if (finalChar === 'K') {
      const mode = nums[0] || 0;
      this._ensureLine(this.cursorRow);
      const line = this.lines[this.cursorRow];
      if (mode === 0) {
        line.length = Math.min(line.length, this.cursorCol);
      } else if (mode === 1) {
        for (let c = 0; c <= this.cursorCol && c < line.length; c++) {
          line[c] = { ch: ' ', style: defaultStyle() };
        }
      } else if (mode === 2) {
        line.length = 0;
      }
      return;
    }

    if (finalChar === 'H' || finalChar === 'f') {
      // If screen has few lines, move relative to viewport bottom or top
      const targetRow = Math.max(1, nums[0] || 1) - 1;
      const targetCol = Math.max(1, nums[1] || 1) - 1;
      if (targetRow === 0 && targetCol === 0 && this.lines.length <= this.rows) {
        this.cursorRow = 0;
        this.cursorCol = 0;
      } else {
        const base = Math.max(0, this.lines.length - this.rows);
        this.cursorRow = base + targetRow;
        this._ensureLine(this.cursorRow);
        this.cursorCol = targetCol;
      }
      return;
    }

    if (finalChar === 'G') {
      this.cursorCol = Math.max(0, (nums[0] || 1) - 1);
    } else if (finalChar === 'C') {
      this.cursorCol += Math.max(1, nums[0] || 1);
    } else if (finalChar === 'D') {
      this.cursorCol = Math.max(0, this.cursorCol - Math.max(1, nums[0] || 1));
    } else if (finalChar === 'A') {
      this.cursorRow = Math.max(0, this.cursorRow - Math.max(1, nums[0] || 1));
    } else if (finalChar === 'B') {
      this.cursorRow += Math.max(1, nums[0] || 1);
      this._ensureLine(this.cursorRow);
    } else if (finalChar === 'P') {
      // Delete N characters at cursor
      const n = Math.max(1, nums[0] || 1);
      this._ensureLine(this.cursorRow);
      this.lines[this.cursorRow].splice(this.cursorCol, n);
    }
  }

  _writeAnsi(text) {
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const code = text.charCodeAt(i);

      if (this.parserState === 'normal') {
        if (code === 0x1b) {
          this.parserState = 'esc';
        } else if (ch === '\r') {
          this.cursorCol = 0;
        } else if (ch === '\n') {
          this.cursorRow += 1;
          this.cursorCol = 0;
          this._ensureLine(this.cursorRow);
        } else if (ch === '\b' || code === 0x08) {
          this.cursorCol = Math.max(0, this.cursorCol - 1);
        } else if (ch === '\t') {
          const spaces = 8 - (this.cursorCol % 8);
          for (let s = 0; s < spaces; s++) this._putChar(' ');
        } else if (code === 0x07) {
          // BEL — ignore silently
        } else if (code >= 0x20 || code > 0x7f) {
          this._putChar(ch);
        }
      } else if (this.parserState === 'esc') {
        if (ch === '[') {
          this.parserState = 'csi';
          this.csiBuf = '';
        } else if (ch === ']') {
          this.parserState = 'osc';
          this.oscBuf = '';
        } else if (ch === '(' || ch === ')' || ch === '*' || ch === '+') {
          // Charset designation, skip 1 char
          this.parserState = 'skip1';
        } else {
          this.parserState = 'normal';
        }
      } else if (this.parserState === 'skip1') {
        this.parserState = 'normal';
      } else if (this.parserState === 'csi') {
        if (code >= 0x40 && code <= 0x7e) {
          this._handleCsi(ch, this.csiBuf);
          this.parserState = 'normal';
          this.csiBuf = '';
        } else {
          if (this.csiBuf.length < 64) this.csiBuf += ch;
        }
      } else if (this.parserState === 'osc') {
        if (code === 0x07) {
          this.parserState = 'normal';
          this.oscBuf = '';
        } else if (code === 0x1b) {
          this.parserState = 'osc_esc';
        } else if (this.oscBuf.length > 512) {
          this.parserState = 'normal';
          this.oscBuf = '';
        } else {
          this.oscBuf += ch;
        }
      } else if (this.parserState === 'osc_esc') {
        this.parserState = 'normal';
        this.oscBuf = '';
      }
    }

    this._scheduleRender();
  }

  _scheduleRender() {
    if (this.renderRaf || this.disconnected) return;
    this.renderRaf = requestAnimationFrame(() => {
      this.renderRaf = null;
      this._renderScreen();
    });
  }

  _renderLineHtml(line, isCursorLine) {
    const len = Math.max(line.length, isCursorLine ? this.cursorCol + 1 : 0);
    if (len === 0) return '&nbsp;';

    let html = '';
    let runText = '';
    let runStyle = null;

    const flush = () => {
      if (!runText) return;
      const cls = runStyle ? styleToClasses(runStyle) : '';
      html += cls ? `<span class="${cls}">${escapeHtml(runText)}</span>` : escapeHtml(runText);
      runText = '';
      runStyle = null;
    };

    for (let c = 0; c < len; c++) {
      const cell = line[c] || { ch: ' ', style: defaultStyle() };
      if (isCursorLine && c === this.cursorCol) {
        flush();
        const cls = styleToClasses(cell.style);
        html += `<span class="pve-term-cursor ${cls}">${escapeHtml(cell.ch || ' ')}</span>`;
        continue;
      }
      if (!runStyle) {
        runStyle = cell.style;
        runText = cell.ch;
      } else if (sameStyle(runStyle, cell.style)) {
        runText += cell.ch;
      } else {
        flush();
        runStyle = cell.style;
        runText = cell.ch;
      }
    }
    flush();
    return html || '&nbsp;';
  }

  _renderScreen() {
    if (!this.screenEl || !this.containerEl) return;
    const nearBottom =
      this.containerEl.scrollHeight - this.containerEl.scrollTop - this.containerEl.clientHeight < 48;

    const out = new Array(this.lines.length);
    for (let r = 0; r < this.lines.length; r++) {
      out[r] = `<div class="pve-term-line">${this._renderLineHtml(this.lines[r], r === this.cursorRow)}</div>`;
    }
    this.screenEl.innerHTML = out.join('');

    if (nearBottom) {
      this.containerEl.scrollTop = this.containerEl.scrollHeight;
    }
  }

  /* ==========================================================================
   * Interactive Demo Mode Shell Responder
   * ========================================================================== */
  _handleDemoInput(text) {
    for (const ch of text) {
      if (ch === '\x03') {
        this.demoLineBuf = '';
        this._writeAnsi(`^C\r\n\x1b[1;36mroot@pve-demo\x1b[0m:\x1b[1;34m${this.demoCwd}\x1b[0m# `);
      } else if (ch === '\x0c') {
        this.clear();
        this._writeAnsi(`\x1b[1;36mroot@pve-demo\x1b[0m:\x1b[1;34m${this.demoCwd}\x1b[0m# ${this.demoLineBuf}`);
      } else if (ch === '\x7f' || ch === '\b') {
        if (this.demoLineBuf.length > 0) {
          this.demoLineBuf = this.demoLineBuf.slice(0, -1);
          this._writeAnsi('\b \b');
        }
      } else if (ch === '\r' || ch === '\n') {
        const cmd = this.demoLineBuf.trim();
        this.demoLineBuf = '';
        this._writeAnsi('\r\n');
        this._execDemoCommand(cmd);
        this._writeAnsi(`\x1b[1;36mroot@pve-demo\x1b[0m:\x1b[1;34m${this.demoCwd}\x1b[0m# `);
      } else if (ch >= ' ') {
        this.demoLineBuf += ch;
        this._writeAnsi(ch);
      }
    }
  }

  _execDemoCommand(cmd) {
    if (!cmd) return;
    if (cmd === 'clear') {
      this.clear();
      return;
    }
    if (cmd === 'help') {
      this._writeAnsi(
        `\x1b[1;33mDemo Shell Commands:\x1b[0m uname -a, uptime, free -h, df -h, qm list, pct list, clear\r\n`
      );
      return;
    }
    if (cmd.startsWith('uname')) {
      this._writeAnsi(`Linux pve-demo 6.8.12-4-pve #1 SMP PREEMPT_DYNAMIC x86_64 GNU/Linux\r\n`);
      return;
    }
    if (cmd === 'uptime') {
      this._writeAnsi(` 13:42:08 up 16 days, 12:50,  1 user,  load average: 0.68, 0.74, 0.62\r\n`);
      return;
    }
    if (cmd.startsWith('free')) {
      this._writeAnsi(
        `               total        used        free      shared  buff/cache   available\r\n` +
          `Mem:            32Gi        20Gi       4.2Gi       248Mi       7.8Gi        11Gi\r\n` +
          `Swap:          8.0Gi       0.0Ki       8.0Gi\r\n`
      );
      return;
    }
    if (cmd.startsWith('df')) {
      this._writeAnsi(
        `Filesystem            Size  Used Avail Use% Mounted on\r\n` +
          `/dev/mapper/pve-root  100G   28G   72G  28% /\r\n` +
          `//nas.local/pve-bak   8.0T  3.1T  4.9T  39% /mnt/pve/nas-smb\r\n`
      );
      return;
    }
    if (cmd === 'qm list') {
      this._writeAnsi(
        `      VMID NAME                 STATUS     MEM(MB)    BOOTDISK(GB) PID\r\n` +
          `       100 router-gateway       running    2048              16.00 1842\r\n` +
          `       101 core-services        running    8192             120.00 2019\r\n` +
          `       103 nas-storage          running    16384             64.00 2451\r\n`
      );
      return;
    }
    if (cmd === 'pct list') {
      this._writeAnsi(
        `VMID       Status     Lock         Name\r\n` + `201        running                 media-runner\r\n`
      );
      return;
    }
    this._writeAnsi(`\x1b[2m[demo] executed: ${cmd}\x1b[0m\r\n`);
  }
}
