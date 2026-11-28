import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';

export class HeadscaleDnsAdapter {
  constructor(config) { this.settings = config.headscaleDns || {}; this.demo = config.demoMode; this._demo = { configured: true, managed: {}, effective: {}, globalNameservers: [], overrideLocalDns: false, revision: 'demo-0' }; }
  async call(payload) {
    if (this.demo) {
      if (payload.action === 'apply') {
        if (payload.revision !== this._demo.revision) throw Object.assign(new Error('DNS 配置已变更，请刷新'), { statusCode: 409 });
        this._demo = { ...this._demo, managed: payload.policies, effective: payload.policies, appliedAt: new Date().toISOString(), revision: createHash('sha256').update(JSON.stringify(payload.policies)).digest('hex') };
      }
      return structuredClone(this._demo);
    }
    const { host, keyFile, knownHostsFile } = this.settings;
    if (!host || !keyFile || !knownHostsFile) {
      if (payload.action === 'status') return { configured: false, managed: {}, effective: {}, revision: null, error: '尚未连接控制端 DNS 配置服务' };
      throw Object.assign(new Error('尚未连接控制端 DNS 配置服务，域名规则未应用'), { statusCode: 503 });
    }
    return new Promise((resolve, reject) => {
      const child = spawn('ssh', ['-T', '-i', keyFile, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=7', '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${knownHostsFile}`, `root@${host}`], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      let output = '', settled = false;
      const finish = (err, value) => { if (settled) return; settled = true; clearTimeout(timer); err ? reject(err) : resolve(value); };
      const timer = setTimeout(() => { child.kill(); finish(Object.assign(new Error('DNS 应用结果尚未确认，请刷新控制端状态后检查'), { statusCode: 504 })); }, 65000);
      child.stdout.on('data', (data) => { output += data.toString(); if (output.length > 256000) { child.kill(); finish(new Error('DNS 服务响应过大')); } });
      child.stderr.on('data', () => {});
      child.on('error', () => finish(Object.assign(new Error('无法连接 DNS 配置服务'), { statusCode: 503 })));
      child.stdin.on('error', () => {});
      child.on('close', (code) => {
        try { const data = JSON.parse(output); if (code !== 0 || data.error) throw Object.assign(new Error(data.error || 'DNS 服务操作失败'), { statusCode: 502 }); finish(null, data); }
        catch (err) { finish(err.statusCode ? err : Object.assign(new Error('DNS 服务不可用或返回无效结果'), { statusCode: 503 })); }
      });
      child.stdin.end(JSON.stringify(payload));
    });
  }
  status() { return this.call({ action: 'status' }); }
  apply(policies, revision) { return this.call({ action: 'apply', policies, revision }); }
}
