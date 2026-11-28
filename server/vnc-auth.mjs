import crypto from 'node:crypto';

function answerChallenge(challenge, ticket) {
  const password = Buffer.from(ticket, 'utf8');
  const key = Buffer.alloc(8);
  for (let i = 0; i < 8; i++) {
    let value = password[i] || 0;
    for (let bit = 0; bit < 8; bit++) {
      key[i] = (key[i] << 1) | (value & 1);
      value >>>= 1;
    }
  }
  // EDE with three identical keys is DES; supported by Node's default provider.
  const cipher = crypto.createCipheriv('des-ede3', Buffer.concat([key, key, key]), null);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(challenge), cipher.final()]);
}

/** Observe the RFB handshake and replace only the client's challenge response.
 * The browser never receives a PVE ticket. WebSocket framing is handled outside.
 */
export class VncAuthHandshake {
  constructor(ticket, send) {
    this.ticket = ticket;
    this.send = send;
    this.stage = 'server-version';
    this.serverBuffer = Buffer.alloc(0);
    this.clientBuffer = Buffer.alloc(0);
    this.done = false;
  }

  server(data) {
    if (this.done) return;
    this.serverBuffer = Buffer.concat([this.serverBuffer, data]);
    if (this.serverBuffer.length > 65536) throw new Error('RFB handshake limit');
    this.pump();
  }

  client(data) {
    if (this.done) return this.send(data);
    this.clientBuffer = Buffer.concat([this.clientBuffer, data]);
    if (this.clientBuffer.length > 65536) throw new Error('RFB handshake limit');
    this.pump();
  }

  take(side, length) {
    const key = `${side}Buffer`;
    if (this[key].length < length) return null;
    const bytes = this[key].subarray(0, length);
    this[key] = this[key].subarray(length);
    return bytes;
  }

  finish() {
    this.done = true;
    this.ticket = '';
    this.challenge = null;
    this.serverBuffer = Buffer.alloc(0);
    if (this.clientBuffer.length) this.send(this.clientBuffer);
    this.clientBuffer = Buffer.alloc(0);
  }

  pump() {
    while (!this.done) {
      let bytes;
      switch (this.stage) {
        case 'server-version':
          bytes = this.take('server', 12);
          if (!bytes) return;
          if (!/^RFB 003\.00[378]\n$/.test(bytes.toString('ascii'))) throw new Error('Unsupported RFB version');
          this.stage = 'client-version';
          break;
        case 'client-version':
          bytes = this.take('client', 12);
          if (!bytes) return;
          if (!/^RFB 003\.00[378]\n$/.test(bytes.toString('ascii'))) throw new Error('Invalid RFB client version');
          this.minor = Number(bytes.toString('ascii').slice(8, 11));
          this.stage = 'security';
          this.send(bytes);
          break;
        case 'security':
          if (this.minor >= 7) {
            if (!this.serverBuffer.length) return;
            const count = this.serverBuffer[0];
            bytes = this.take('server', count + 1);
            if (!bytes) return;
            if (!count) return this.finish(); // Forward upstream's failure reason unchanged.
            this.offered = [...bytes.subarray(1)];
            this.stage = 'selection';
          } else {
            bytes = this.take('server', 4);
            if (!bytes) return;
            const type = bytes.readUInt32BE();
            if (type === 0 || type === 1) return this.finish();
            if (type !== 2) throw new Error('Unsupported RFB security type');
            this.stage = 'challenge';
          }
          break;
        case 'selection':
          bytes = this.take('client', 1);
          if (!bytes) return;
          if (!this.offered.includes(bytes[0]) || ![1, 2].includes(bytes[0])) throw new Error('Unsupported RFB security selection');
          this.send(bytes);
          if (bytes[0] === 1) return this.finish();
          this.stage = 'challenge';
          break;
        case 'challenge':
          bytes = this.take('server', 16);
          if (!bytes) return;
          this.challenge = bytes;
          this.stage = 'response';
          break;
        case 'response':
          bytes = this.take('client', 16);
          if (!bytes) return;
          if (!this.ticket) throw new Error('Missing server-side VNC ticket');
          this.send(answerChallenge(this.challenge, this.ticket));
          return this.finish();
      }
    }
  }
}
