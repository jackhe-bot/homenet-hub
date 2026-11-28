/**
 * HomeNet Hub — Native Zero-Dependency RFB 3.8 HTML5 Canvas VNC Client
 * Strictly CSP-safe (script-src 'self', zero inline eval/script), pure ES Module.
 *
 * Protocol support:
 *  - RFB 3.8 / 3.7 / 3.3 handshake
 *  - Security Type 1 (None) & Type 2 (VNC Authentication via standard FIPS 46-3 DES + RFB bit-reversed key)
 *  - Framebuffer encodings: Raw (0), CopyRect (1), Zlib (6 via native DecompressionStream), DesktopSize (-223)
 *  - Pointer (move / buttons / wheel) & X11 KeySym keyboard input + sendCtrlAltDel()
 *  - Adaptive aspect-ratio Canvas fitting & graceful Demo Mode rendering
 */

/* ============================================================================
 * 1. Pure-JS Standard FIPS 46-3 DES (ECB) for RFB VNC Authentication (Type 2)
 * ============================================================================ */
const DES_IP = [
  58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4,
  62, 54, 46, 38, 30, 22, 14, 6, 64, 56, 48, 40, 32, 24, 16, 8,
  57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3,
  61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7,
];

const DES_FP = [
  40, 8, 48, 16, 56, 24, 64, 32, 39, 7, 47, 15, 55, 23, 63, 31,
  38, 6, 46, 14, 54, 22, 62, 30, 37, 5, 45, 13, 53, 21, 61, 29,
  36, 4, 44, 12, 52, 20, 60, 28, 35, 3, 43, 11, 51, 19, 59, 27,
  34, 2, 42, 10, 50, 18, 58, 26, 33, 1, 41, 9, 49, 17, 57, 25,
];

const DES_E = [
  32, 1, 2, 3, 4, 5, 4, 5, 6, 7, 8, 9,
  8, 9, 10, 11, 12, 13, 12, 13, 14, 15, 16, 17,
  16, 17, 18, 19, 20, 21, 20, 21, 22, 23, 24, 25,
  24, 25, 26, 27, 28, 29, 28, 29, 30, 31, 32, 1,
];

const DES_P = [
  16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10,
  2, 8, 24, 14, 32, 27, 3, 9, 19, 13, 30, 6, 22, 11, 4, 25,
];

const DES_PC1 = [
  57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18,
  10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60, 52, 44, 36,
  63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22,
  14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 28, 20, 12, 4,
];

const DES_PC2 = [
  14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10,
  23, 19, 12, 4, 26, 8, 16, 7, 27, 20, 13, 2,
  41, 52, 31, 37, 47, 55, 30, 40, 51, 45, 33, 48,
  44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32,
];

const DES_SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];

const DES_S = [
  [
    14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7,
    0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8,
    4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0,
    15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13,
  ],
  [
    15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10,
    3, 13, 4, 7, 15, 2, 8, 14, 12, 0, 1, 10, 6, 9, 11, 5,
    0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15,
    13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9,
  ],
  [
    10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8,
    13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1,
    13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7,
    1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12,
  ],
  [
    7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15,
    13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9,
    10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4,
    3, 15, 0, 6, 10, 1, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14,
  ],
  [
    2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9,
    14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6,
    4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14,
    11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3,
  ],
  [
    12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11,
    10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8,
    9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6,
    4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13,
  ],
  [
    4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1,
    13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6,
    1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2,
    6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12,
  ],
  [
    13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7,
    1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2,
    7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8,
    2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11,
  ],
];

function reverseByteBits(b) {
  return (
    ((b & 0x01) << 7) |
    ((b & 0x02) << 5) |
    ((b & 0x04) << 3) |
    ((b & 0x08) << 1) |
    ((b & 0x10) >>> 1) |
    ((b & 0x20) >>> 3) |
    ((b & 0x40) >>> 5) |
    ((b & 0x80) >>> 7)
  );
}

function bytesToBits(bytes) {
  const bits = new Uint8Array(bytes.length * 8);
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    for (let j = 0; j < 8; j++) {
      bits[i * 8 + j] = (b >>> (7 - j)) & 1;
    }
  }
  return bits;
}

function bitsToBytes(bits) {
  const out = new Uint8Array(bits.length >>> 3);
  for (let i = 0; i < out.length; i++) {
    let v = 0;
    for (let j = 0; j < 8; j++) {
      v = (v << 1) | (bits[i * 8 + j] & 1);
    }
    out[i] = v;
  }
  return out;
}

function permuteBits(src, table) {
  const out = new Uint8Array(table.length);
  for (let i = 0; i < table.length; i++) {
    out[i] = src[table[i] - 1];
  }
  return out;
}

function leftShift28(arr, count) {
  const out = new Uint8Array(28);
  for (let i = 0; i < 28; i++) {
    out[i] = arr[(i + count) % 28];
  }
  return out;
}

function generateDesSubkeys(key8) {
  const keyBits = bytesToBits(key8);
  const k56 = permuteBits(keyBits, DES_PC1);
  let c = k56.subarray(0, 28);
  let d = k56.subarray(28, 56);
  const subkeys = new Array(16);
  const cd = new Uint8Array(56);

  for (let round = 0; round < 16; round++) {
    c = leftShift28(c, DES_SHIFTS[round]);
    d = leftShift28(d, DES_SHIFTS[round]);
    cd.set(c, 0);
    cd.set(d, 28);
    subkeys[round] = permuteBits(cd, DES_PC2);
  }
  return subkeys;
}

export function desEncryptBlock(block8, key8) {
  const subkeys = generateDesSubkeys(key8);
  const ipBits = permuteBits(bytesToBits(block8), DES_IP);
  let L = ipBits.slice(0, 32);
  let R = ipBits.slice(32, 64);
  const sOut = new Uint8Array(32);

  for (let round = 0; round < 16; round++) {
    const exp = permuteBits(R, DES_E);
    const kn = subkeys[round];
    for (let i = 0; i < 48; i++) exp[i] ^= kn[i];

    for (let box = 0; box < 8; box++) {
      const off = box * 6;
      const row = (exp[off] << 1) | exp[off + 5];
      const col = (exp[off + 1] << 3) | (exp[off + 2] << 2) | (exp[off + 3] << 1) | exp[off + 4];
      const val = DES_S[box][row * 16 + col];
      const dst = box * 4;
      sOut[dst] = (val >>> 3) & 1;
      sOut[dst + 1] = (val >>> 2) & 1;
      sOut[dst + 2] = (val >>> 1) & 1;
      sOut[dst + 3] = val & 1;
    }

    const fOut = permuteBits(sOut, DES_P);
    const nextR = new Uint8Array(32);
    for (let i = 0; i < 32; i++) nextR[i] = L[i] ^ fOut[i];
    L = R;
    R = nextR;
  }

  const preFinal = new Uint8Array(64);
  preFinal.set(R, 0);
  preFinal.set(L, 32);
  return bitsToBytes(permuteBits(preFinal, DES_FP));
}

/**
 * Encrypt a 16-byte RFB challenge using the VNC password/ticket.
 * Per RFB 3.8 spec, password is truncated/padded to 8 bytes with per-byte bit reversal.
 */
export function encryptVncChallenge(challenge16, password = '') {
  const raw = new TextEncoder().encode(String(password ?? ''));
  const key = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    key[i] = reverseByteBits(i < raw.length ? raw[i] : 0);
  }
  const out = new Uint8Array(16);
  out.set(desEncryptBlock(challenge16.subarray(0, 8), key), 0);
  out.set(desEncryptBlock(challenge16.subarray(8, 16), key), 8);
  return out;
}

/* ============================================================================
 * 2. Async Byte Stream Queue & Persistent Zlib Decompressor
 * ============================================================================ */
class AsyncByteQueue {
  constructor() {
    this.chunks = [];
    this.headOffset = 0;
    this.buffered = 0;
    this.waiter = null;
    this.closed = false;
    this.closeError = null;
  }

  push(uint8) {
    if (this.closed || !uint8 || uint8.byteLength === 0) return;
    this.chunks.push(uint8);
    this.buffered += uint8.byteLength;
    this._checkWaiter();
  }

  close(err = null) {
    if (this.closed) return;
    this.closed = true;
    this.closeError = err || new Error('连接已断开');
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w.reject(this.closeError);
    }
  }

  _consume(n) {
    if (n === 0) return new Uint8Array(0);
    const out = new Uint8Array(n);
    let written = 0;
    while (written < n) {
      const head = this.chunks[0];
      const avail = head.byteLength - this.headOffset;
      const take = Math.min(avail, n - written);
      out.set(head.subarray(this.headOffset, this.headOffset + take), written);
      written += take;
      this.headOffset += take;
      this.buffered -= take;
      if (this.headOffset >= head.byteLength) {
        this.chunks.shift();
        this.headOffset = 0;
      }
    }
    return out;
  }

  _checkWaiter() {
    if (!this.waiter) return;
    if (this.buffered >= this.waiter.need) {
      const w = this.waiter;
      this.waiter = null;
      w.resolve(this._consume(w.need));
    }
  }

  readExact(n) {
    if (n === 0) return Promise.resolve(new Uint8Array(0));
    if (this.buffered >= n) {
      return Promise.resolve(this._consume(n));
    }
    if (this.closed) {
      return Promise.reject(this.closeError || new Error('连接已断开'));
    }
    return new Promise((resolve, reject) => {
      this.waiter = { need: n, resolve, reject };
    });
  }

  async readU8() {
    const b = await this.readExact(1);
    return b[0];
  }

  async readU16() {
    const b = await this.readExact(2);
    return (b[0] << 8) | b[1];
  }

  async readU32() {
    const b = await this.readExact(4);
    return ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
  }

  async readI32() {
    const b = await this.readExact(4);
    return (b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3];
  }
}

class PersistentZlibInflater {
  constructor() {
    this.supported = typeof DecompressionStream === 'function';
    this.stream = null;
    this.writer = null;
    this.reader = null;
    this.outQueue = new AsyncByteQueue();
    this.pumpError = null;
    this.closed = false;

    if (this.supported) {
      this.stream = new DecompressionStream('deflate');
      this.writer = this.stream.writable.getWriter();
      this.reader = this.stream.readable.getReader();
      this._pump();
    }
  }

  async _pump() {
    try {
      while (!this.closed) {
        const { value, done } = await this.reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          this.outQueue.push(value);
        }
      }
      this.outQueue.close(new Error('Zlib 流已结束'));
    } catch (err) {
      this.pumpError = err;
      this.outQueue.close(err);
    }
  }

  async inflate(compressedBytes, expectedLength) {
    if (!this.supported || this.closed) {
      throw new Error('当前浏览器不支持原生 Zlib 解压流');
    }
    if (this.pumpError) throw this.pumpError;
    if (expectedLength === 0) return new Uint8Array(0);
    await this.writer.write(compressedBytes);
    return this.outQueue.readExact(expectedLength);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.outQueue.close(new Error('Zlib 已释放'));
    try {
      this.reader?.cancel().catch(() => {});
    } catch {
      // ignore
    }
    try {
      this.writer?.abort().catch(() => {});
    } catch {
      // ignore
    }
  }
}

/* ============================================================================
 * 3. X11 KeySym Mapping Table (DOM KeyboardEvent -> RFB X11 KeySym)
 * ============================================================================ */
const KEY_TO_KEYSYM = {
  Backspace: 0xff08,
  Tab: 0xff09,
  Enter: 0xff0d,
  Pause: 0xff13,
  ScrollLock: 0xff14,
  Escape: 0xff1b,
  Delete: 0xffff,
  Home: 0xff50,
  ArrowLeft: 0xff51,
  ArrowUp: 0xff52,
  ArrowRight: 0xff53,
  ArrowDown: 0xff54,
  PageUp: 0xff55,
  PageDown: 0xff56,
  End: 0xff57,
  PrintScreen: 0xff61,
  Insert: 0xff63,
  ContextMenu: 0xff67,
  NumLock: 0xff7f,
  F1: 0xffbe,
  F2: 0xffbf,
  F3: 0xffc0,
  F4: 0xffc1,
  F5: 0xffc2,
  F6: 0xffc3,
  F7: 0xffc4,
  F8: 0xffc5,
  F9: 0xffc6,
  F10: 0xffc7,
  F11: 0xffc8,
  F12: 0xffc9,
  Shift: 0xffe1,
  Control: 0xffe3,
  CapsLock: 0xffe5,
  Meta: 0xffe7,
  Alt: 0xffe9,
  AltGraph: 0xfe03,
};

const CODE_TO_KEYSYM = {
  ShiftLeft: 0xffe1,
  ShiftRight: 0xffe2,
  ControlLeft: 0xffe3,
  ControlRight: 0xffe4,
  MetaLeft: 0xffe7,
  MetaRight: 0xffe8,
  AltLeft: 0xffe9,
  AltRight: 0xffea,
  NumpadEnter: 0xff8d,
  Numpad0: 0xffb0,
  Numpad1: 0xffb1,
  Numpad2: 0xffb2,
  Numpad3: 0xffb3,
  Numpad4: 0xffb4,
  Numpad5: 0xffb5,
  Numpad6: 0xffb6,
  Numpad7: 0xffb7,
  Numpad8: 0xffb8,
  Numpad9: 0xffb9,
  NumpadMultiply: 0xffaa,
  NumpadAdd: 0xffab,
  NumpadSubtract: 0xffad,
  NumpadDecimal: 0xffae,
  NumpadDivide: 0xffaf,
};

function eventToKeysym(e) {
  if (CODE_TO_KEYSYM[e.code]) return CODE_TO_KEYSYM[e.code];
  if (KEY_TO_KEYSYM[e.key]) return KEY_TO_KEYSYM[e.key];
  if (typeof e.key === 'string' && e.key.length === 1) {
    const cp = e.key.codePointAt(0);
    if (cp >= 0x20 && cp <= 0x7e) return cp;
    if (cp >= 0xa0 && cp <= 0xff) return cp;
    if (cp > 0xff) return 0x01000000 | cp;
  }
  return 0;
}

/* ============================================================================
 * 4. VncClient Class
 * ============================================================================ */
export class VncClient {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.opts = {
      wsUrl: '',
      password: '',
      demoMode: false,
      vmLabel: '',
      onStateChange: () => {},
      onResize: () => {},
      onDesktopName: () => {},
      ...opts,
    };

    this.state = 'disconnected';
    this.ws = null;
    this.queue = null;
    this.inflater = null;
    this.disconnected = false;
    this.fbWidth = 1024;
    this.fbHeight = 640;
    this.desktopName = '';
    this.buttonMask = 0;
    this.lastX = 0;
    this.lastY = 0;
    this.resizeObserver = null;
    this.boundListeners = [];
    this.pixelFormat = {
      bpp: 32,
      bytesPerPixel: 4,
      bigEndian: false,
      trueColor: true,
      redMax: 255,
      greenMax: 255,
      blueMax: 255,
      redShift: 0,
      greenShift: 8,
      blueShift: 16,
    };
  }

  _setState(nextState, detail = '') {
    this.state = nextState;
    try {
      this.opts.onStateChange(nextState, detail);
    } catch {
      // ignore listener errors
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
    this._bindResizeObserver();

    if (this.opts.demoMode) {
      this._setState('connecting', '正在初始化演示控制台…');
      this.fbWidth = 1024;
      this.fbHeight = 640;
      this.canvas.width = this.fbWidth;
      this.canvas.height = this.fbHeight;
      this._renderDemoFrame();
      this._fitCanvas();
      this.opts.onResize({ width: this.fbWidth, height: this.fbHeight });
      this.opts.onDesktopName(this.opts.vmLabel || 'PVE Demo Console');
      this._setState('connected', '演示模式');
      return;
    }

    const wsUrl = this._resolveWsUrl(this.opts.wsUrl);
    if (!wsUrl) {
      this._setState('error', '无效的 VNC WebSocket 代理地址');
      return;
    }

    this._setState('connecting', '正在建立 RFB 3.8 隧道…');
    this.queue = new AsyncByteQueue();
    this.inflater = new PersistentZlibInflater();

    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch (err) {
      this._setState('error', err?.message || '无法创建 WebSocket 连接');
      return;
    }

    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      if (this.disconnected) return;
      this._runProtocolLoop().catch((err) => {
        if (this.disconnected) return;
        this._setState('error', err?.message || 'RFB 协议通信异常');
        this._cleanupConnection();
      });
    };

    ws.onmessage = (evt) => {
      if (this.disconnected || !this.queue) return;
      if (evt.data instanceof ArrayBuffer) {
        this.queue.push(new Uint8Array(evt.data));
      } else if (evt.data instanceof Blob) {
        evt.data.arrayBuffer().then((buf) => {
          if (!this.disconnected && this.queue) {
            this.queue.push(new Uint8Array(buf));
          }
        }).catch(() => {});
      }
    };

    ws.onerror = () => {
      if (this.disconnected) return;
      this.queue?.close(new Error('WebSocket 连接中断或被拒绝'));
    };

    ws.onclose = (evt) => {
      if (this.disconnected) return;
      const reason = evt.reason || (evt.code === 1000 ? '会话已关闭' : `连接断开 (code ${evt.code})`);
      this.queue?.close(new Error(reason));
      if (this.state !== 'error') {
        this._setState('disconnected', reason);
      }
      this._unbindInputListeners();
    };
  }

  _send(bytes) {
    if (this.disconnected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(bytes);
  }

  async _runProtocolLoop() {
    const q = this.queue;
    const dec = new TextDecoder();
    const enc = new TextEncoder();

    // 1. ProtocolVersion handshake (12 bytes)
    const verBytes = await q.readExact(12);
    const verStr = dec.decode(verBytes);
    if (!verStr.startsWith('RFB ')) {
      throw new Error(`非标准 VNC 服务器协议头: ${verStr.slice(0, 12)}`);
    }
    const minor = Number.parseInt(verStr.slice(8, 11), 10) || 8;
    const negotiatedMinor = minor >= 8 ? 8 : minor === 7 ? 7 : 3;
    this._send(enc.encode(`RFB 003.00${negotiatedMinor}\n`));

    // 2. Security negotiation
    let chosenSecType = 0;
    if (negotiatedMinor >= 7) {
      const count = await q.readU8();
      if (count === 0) {
        const reasonLen = await q.readU32();
        const reasonBytes = await q.readExact(Math.min(reasonLen, 4096));
        throw new Error(dec.decode(reasonBytes) || 'VNC 服务器拒绝握手');
      }
      const types = await q.readExact(count);
      const hasNone = types.includes(1);
      const hasVncAuth = types.includes(2);
      if (this.opts.password && hasVncAuth) {
        chosenSecType = 2;
      } else if (hasNone) {
        chosenSecType = 1;
      } else if (hasVncAuth) {
        chosenSecType = 2;
      } else {
        throw new Error(`服务器不支持可用的 VNC 认证类型 (${Array.from(types).join(', ')})`);
      }
      this._send(new Uint8Array([chosenSecType]));
    } else {
      chosenSecType = await q.readU32();
      if (chosenSecType === 0) {
        const reasonLen = await q.readU32();
        const reasonBytes = await q.readExact(Math.min(reasonLen, 4096));
        throw new Error(dec.decode(reasonBytes) || 'RFB 3.3 安全握手失败');
      }
      if (chosenSecType !== 1 && chosenSecType !== 2) {
        throw new Error(`不支持的 RFB 3.3 安全类型: ${chosenSecType}`);
      }
    }

    // 3. VNC Auth DES Challenge-Response (Type 2)
    if (chosenSecType === 2) {
      const challenge = await q.readExact(16);
      const response = encryptVncChallenge(challenge, this.opts.password || '');
      this._send(response);
    }

    // 4. SecurityResult (RFB 3.8 always sends it; RFB 3.3/3.7 sends it for Type 2)
    if (negotiatedMinor >= 8 || chosenSecType === 2) {
      const secResult = await q.readU32();
      if (secResult !== 0) {
        let reason = 'VNC Ticket 认证失败';
        if (negotiatedMinor >= 8) {
          try {
            const len = await q.readU32();
            const rBytes = await q.readExact(Math.min(len, 4096));
            reason = dec.decode(rBytes) || reason;
          } catch {
            // ignore
          }
        }
        throw new Error(reason);
      }
    }

    // 5. ClientInit (shared = 1)
    this._send(new Uint8Array([1]));

    // 6. ServerInit
    const width = await q.readU16();
    const height = await q.readU16();
    await q.readExact(16); // ServerPixelFormat (we override via SetPixelFormat below)
    const nameLen = await q.readU32();
    const nameBytes = await q.readExact(Math.min(nameLen, 4096));
    this.desktopName = dec.decode(nameBytes).trim();

    this._resizeFramebuffer(width || 800, height || 600);
    this.opts.onDesktopName(this.desktopName || this.opts.vmLabel || 'PVE VNC');

    // 7. Request 32-bit little-endian RGBX pixel format matching Canvas ImageData RGBA
    this._sendSetPixelFormat();

    // 8. Advertise supported encodings: Zlib (6), CopyRect (1), Raw (0), DesktopSize (-223)
    const encodings = this.inflater?.supported ? [6, 1, 0, -223] : [1, 0, -223];
    this._sendSetEncodings(encodings);

    // 9. Bind mouse & keyboard input and notify connected
    this._bindInputListeners();
    this._setState('connected', `${this.fbWidth}×${this.fbHeight}`);

    // 10. Request initial full framebuffer update
    this._sendFramebufferUpdateRequest(false, 0, 0, this.fbWidth, this.fbHeight);

    // 11. Main Server-to-Client Message Loop
    while (!this.disconnected) {
      const msgType = await q.readU8();
      if (msgType === 0) {
        // FramebufferUpdate
        await q.readU8(); // padding
        const numRects = await q.readU16();
        let resized = false;
        for (let i = 0; i < numRects; i++) {
          const x = await q.readU16();
          const y = await q.readU16();
          const w = await q.readU16();
          const h = await q.readU16();
          const encoding = await q.readI32();

          if (encoding === 0) {
            // Raw
            const raw = await q.readExact(w * h * 4);
            this._paintRgbxRect(x, y, w, h, raw);
          } else if (encoding === 1) {
            // CopyRect
            const srcX = await q.readU16();
            const srcY = await q.readU16();
            if (w > 0 && h > 0) {
              const imgData = this.ctx.getImageData(srcX, srcY, w, h);
              this.ctx.putImageData(imgData, x, y);
            }
          } else if (encoding === 6) {
            // Zlib
            const compLen = await q.readU32();
            const compBytes = await q.readExact(compLen);
            const raw = await this.inflater.inflate(compBytes, w * h * 4);
            this._paintRgbxRect(x, y, w, h, raw);
          } else if (encoding === -223) {
            // DesktopSize pseudo-encoding
            this._resizeFramebuffer(w, h);
            resized = true;
          } else {
            throw new Error(`收到不支持的 RFB 帧编码类型: ${encoding}`);
          }
        }
        this._sendFramebufferUpdateRequest(!resized, 0, 0, this.fbWidth, this.fbHeight);
      } else if (msgType === 1) {
        // SetColourMapEntries
        await q.readU8(); // padding
        await q.readU16(); // firstColour
        const numColours = await q.readU16();
        await q.readExact(numColours * 6);
      } else if (msgType === 2) {
        // Bell (no payload)
      } else if (msgType === 3) {
        // ServerCutText
        await q.readExact(3); // padding
        const len = await q.readU32();
        if (len > 0) {
          await q.readExact(len);
        }
      } else {
        throw new Error(`未知 RFB 服务端消息类型: ${msgType}`);
      }
    }
  }

  _paintRgbxRect(x, y, w, h, rawBytes) {
    if (w <= 0 || h <= 0) return;
    const img = this.ctx.createImageData(w, h);
    const dst = img.data;
    const total = w * h * 4;
    for (let i = 0; i < total; i += 4) {
      dst[i] = rawBytes[i];
      dst[i + 1] = rawBytes[i + 1];
      dst[i + 2] = rawBytes[i + 2];
      dst[i + 3] = 255;
    }
    this.ctx.putImageData(img, x, y);
  }

  _resizeFramebuffer(width, height) {
    const w = Math.max(1, Number(width) || 800);
    const h = Math.max(1, Number(height) || 600);
    this.fbWidth = w;
    this.fbHeight = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.ctx.fillStyle = '#0D0E12';
    this.ctx.fillRect(0, 0, w, h);
    this._fitCanvas();
    this.opts.onResize({ width: w, height: h });
  }

  _fitCanvas() {
    const parent = this.canvas.parentElement;
    if (!parent || !this.fbWidth || !this.fbHeight) return;
    const availW = Math.max(240, parent.clientWidth - 24);
    const availH = Math.max(180, parent.clientHeight - 24);
    const scale = Math.min(availW / this.fbWidth, availH / this.fbHeight, 2);
    const dispW = Math.max(1, Math.floor(this.fbWidth * scale));
    const dispH = Math.max(1, Math.floor(this.fbHeight * scale));
    this.canvas.style.width = `${dispW}px`;
    this.canvas.style.height = `${dispH}px`;
  }

  _bindResizeObserver() {
    this._unbindResizeObserver();
    if (typeof ResizeObserver === 'function' && this.canvas.parentElement) {
      this.resizeObserver = new ResizeObserver(() => this._fitCanvas());
      this.resizeObserver.observe(this.canvas.parentElement);
    }
    const onWinResize = () => this._fitCanvas();
    window.addEventListener('resize', onWinResize, { passive: true });
    this._winResizeHandler = onWinResize;
  }

  _unbindResizeObserver() {
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this._winResizeHandler) {
      window.removeEventListener('resize', this._winResizeHandler);
      this._winResizeHandler = null;
    }
  }

  _sendSetPixelFormat() {
    const buf = new Uint8Array(20);
    const dv = new DataView(buf.buffer);
    buf[0] = 0; // SetPixelFormat
    // padding 1..3 = 0
    buf[4] = 32; // bits-per-pixel
    buf[5] = 24; // depth
    buf[6] = 0; // big-endian-flag = 0 (little-endian)
    buf[7] = 1; // true-colour-flag = 1
    dv.setUint16(8, 255, false); // red-max
    dv.setUint16(10, 255, false); // green-max
    dv.setUint16(12, 255, false); // blue-max
    buf[14] = 0; // red-shift
    buf[15] = 8; // green-shift
    buf[16] = 16; // blue-shift
    // padding 17..19 = 0
    this._send(buf);
  }

  _sendSetEncodings(encodings) {
    const buf = new Uint8Array(4 + encodings.length * 4);
    const dv = new DataView(buf.buffer);
    buf[0] = 2; // SetEncodings
    buf[1] = 0; // padding
    dv.setUint16(2, encodings.length, false);
    encodings.forEach((encType, idx) => {
      dv.setInt32(4 + idx * 4, encType, false);
    });
    this._send(buf);
  }

  _sendFramebufferUpdateRequest(incremental, x, y, w, h) {
    const buf = new Uint8Array(10);
    const dv = new DataView(buf.buffer);
    buf[0] = 3; // FramebufferUpdateRequest
    buf[1] = incremental ? 1 : 0;
    dv.setUint16(2, x, false);
    dv.setUint16(4, y, false);
    dv.setUint16(6, w, false);
    dv.setUint16(8, h, false);
    this._send(buf);
  }

  _sendPointerEvent(mask, x, y) {
    if (this.opts.demoMode || this.state !== 'connected') return;
    const cx = Math.max(0, Math.min(this.fbWidth - 1, Math.round(x)));
    const cy = Math.max(0, Math.min(this.fbHeight - 1, Math.round(y)));
    this.lastX = cx;
    this.lastY = cy;
    const buf = new Uint8Array(6);
    const dv = new DataView(buf.buffer);
    buf[0] = 5; // PointerEvent
    buf[1] = mask & 0xff;
    dv.setUint16(2, cx, false);
    dv.setUint16(4, cy, false);
    this._send(buf);
  }

  sendKey(keysym, down) {
    if (this.opts.demoMode || this.state !== 'connected' || !keysym) return;
    const buf = new Uint8Array(8);
    const dv = new DataView(buf.buffer);
    buf[0] = 4; // KeyEvent
    buf[1] = down ? 1 : 0;
    buf[2] = 0;
    buf[3] = 0;
    dv.setUint32(4, keysym >>> 0, false);
    this._send(buf);
  }

  sendCtrlAltDel() {
    if (this.opts.demoMode) return false;
    if (this.state !== 'connected') return false;
    const CTRL_L = 0xffe3;
    const ALT_L = 0xffe9;
    const DEL = 0xffff;
    this.sendKey(CTRL_L, true);
    this.sendKey(ALT_L, true);
    this.sendKey(DEL, true);
    this.sendKey(DEL, false);
    this.sendKey(ALT_L, false);
    this.sendKey(CTRL_L, false);
    return true;
  }

  _clientToFbCoords(e) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: this.lastX, y: this.lastY };
    const x = ((e.clientX - rect.left) / rect.width) * this.fbWidth;
    const y = ((e.clientY - rect.top) / rect.height) * this.fbHeight;
    return { x, y };
  }

  _mouseButtonBit(button) {
    if (button === 0) return 1;
    if (button === 1) return 2;
    if (button === 2) return 4;
    return 0;
  }

  _addListener(target, event, handler, options) {
    target.addEventListener(event, handler, options);
    this.boundListeners.push({ target, event, handler, options });
  }

  _bindInputListeners() {
    this._unbindInputListeners();

    this._addListener(this.canvas, 'contextmenu', (e) => {
      e.preventDefault();
    });

    this._addListener(this.canvas, 'mousemove', (e) => {
      const { x, y } = this._clientToFbCoords(e);
      this._sendPointerEvent(this.buttonMask, x, y);
    });

    this._addListener(this.canvas, 'mousedown', (e) => {
      e.preventDefault();
      this.canvas.focus({ preventScroll: true });
      const bit = this._mouseButtonBit(e.button);
      if (bit) this.buttonMask |= bit;
      const { x, y } = this._clientToFbCoords(e);
      this._sendPointerEvent(this.buttonMask, x, y);
    });

    this._addListener(window, 'mouseup', (e) => {
      const bit = this._mouseButtonBit(e.button);
      if (!bit || !(this.buttonMask & bit)) return;
      this.buttonMask &= ~bit;
      const { x, y } = this._clientToFbCoords(e);
      this._sendPointerEvent(this.buttonMask, x, y);
    });

    this._addListener(
      this.canvas,
      'wheel',
      (e) => {
        e.preventDefault();
        const { x, y } = this._clientToFbCoords(e);
        const wheelBit = e.deltaY < 0 ? 8 : 16;
        this._sendPointerEvent(this.buttonMask | wheelBit, x, y);
        this._sendPointerEvent(this.buttonMask, x, y);
      },
      { passive: false }
    );

    this._addListener(this.canvas, 'keydown', (e) => {
      const keysym = eventToKeysym(e);
      if (!keysym) return;
      e.preventDefault();
      e.stopPropagation();
      this.sendKey(keysym, true);
    });

    this._addListener(this.canvas, 'keyup', (e) => {
      const keysym = eventToKeysym(e);
      if (!keysym) return;
      e.preventDefault();
      e.stopPropagation();
      this.sendKey(keysym, false);
    });
  }

  _unbindInputListeners() {
    for (const item of this.boundListeners) {
      item.target.removeEventListener(item.event, item.handler, item.options);
    }
    this.boundListeners = [];
    this.buttonMask = 0;
  }

  _renderDemoFrame() {
    const ctx = this.ctx;
    const w = this.fbWidth;
    const h = this.fbHeight;

    // Deep obsidian background with subtle ambient radial glow
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#0D1117');
    bg.addColorStop(0.55, '#121824');
    bg.addColorStop(1, '#0A0D13');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle grid lines
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Center terminal / desktop preview card
    const cardW = 720;
    const cardH = 310;
    const cx = Math.round((w - cardW) / 2);
    const cy = Math.round((h - cardH) / 2);

    ctx.fillStyle = 'rgba(24, 29, 41, 0.92)';
    ctx.strokeStyle = 'rgba(100, 181, 255, 0.28)';
    ctx.lineWidth = 1.5;
    this._roundRect(ctx, cx, cy, cardW, cardH, 20);
    ctx.fill();
    ctx.stroke();

    // Window traffic lights
    const dots = ['#FF5F56', '#FFBD2E', '#27C93F'];
    dots.forEach((color, idx) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(cx + 28 + idx * 20, cy + 26, 5.5, 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 13px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`RFB 3.8 CONSOLE · ${this.opts.vmLabel || 'PVE DEMO'}`, w / 2, cy + 31);

    // Divider
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.beginPath();
    ctx.moveTo(cx + 20, cy + 50);
    ctx.lineTo(cx + cardW - 20, cy + 50);
    ctx.stroke();

    // Status pill
    ctx.fillStyle = 'rgba(255, 159, 10, 0.16)';
    this._roundRect(ctx, w / 2 - 86, cy + 84, 172, 30, 15);
    ctx.fill();
    ctx.fillStyle = '#FFD166';
    ctx.font = '600 13px "Inter", -apple-system, sans-serif';
    ctx.fillText('DEMO 演示模拟控制台', w / 2, cy + 104);

    // Main message
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '600 17px "Inter", -apple-system, "PingFang SC", sans-serif';
    ctx.fillText('当前为演示模式，连接真实 PVE 并授予 VM.Console 权限后将直连实时桌面', w / 2, cy + 158);

    // Sub lines (mock tty)
    ctx.fillStyle = '#64748B';
    ctx.font = '400 13px "JetBrains Mono", monospace';
    ctx.fillText('Proxmox VE RFB 3.8 · Native Zero-Dependency HTML5 Canvas Engine', w / 2, cy + 202);
    ctx.fillStyle = '#38BDF8';
    ctx.fillText('Supported: Raw(0) · CopyRect(1) · Zlib(6) · DesktopSize(-223) · DES Auth(2)', w / 2, cy + 230);
    ctx.fillStyle = '#30D158';
    ctx.fillText('root@pve-guest:~# _', w / 2, cy + 266);
  }

  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  _cleanupConnection() {
    this._unbindInputListeners();
    if (this.inflater) {
      this.inflater.close();
      this.inflater = null;
    }
    if (this.queue) {
      this.queue.close(new Error('主动断开连接'));
      this.queue = null;
    }
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
          this.ws.close(1000, 'client disconnect');
        }
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  disconnect() {
    this.disconnected = true;
    this._cleanupConnection();
    this._unbindResizeObserver();
    this._setState('disconnected', '已断开连接');
  }
}
