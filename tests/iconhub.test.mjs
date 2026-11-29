import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.mjs';

const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('IconHub 集成：公开 /i/:slug 访问、SVG 净化、CRUD、SSRF 防护与 Portal 引用联动', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'homenet-iconhub-test-'));
  const options = {
    skipDotEnv: true,
    HOST: '127.0.0.1',
    PORT: 0,
    DATA_DIR: dir,
    DEMO_MODE: 'true',
    ADMIN_TOKEN: 'iconhub-test-only-token',
    ENABLE_SCHEDULER: 'false',
  };
  const app = createApp(options);
  const { port } = await app.start();
  const base = `http://127.0.0.1:${port}`;
  const authHeaders = { 'X-Admin-Token': options.ADMIN_TOKEN, 'Content-Type': 'application/json' };

  try {
    // 1. Public /i/:slug serves built-in ASCII and Chinese slugs without auth
    const embyRes = await fetch(`${base}/i/emby`);
    assert.equal(embyRes.status, 200);
    assert.equal(embyRes.headers.get('content-type'), 'image/png');
    assert.match(embyRes.headers.get('content-security-policy') || '', /sandbox/);
    const etag = embyRes.headers.get('etag');
    assert.ok(etag);

    const notMod = await fetch(`${base}/i/emby`, { headers: { 'If-None-Match': etag } });
    assert.equal(notMod.status, 304);

    const zhRes = await fetch(`${base}/i/${encodeURIComponent('飞牛相册')}`);
    assert.equal(zhRes.status, 200);
    assert.equal(zhRes.headers.get('content-type'), 'image/png');

    // 2. Management API requires auth
    assert.equal((await fetch(`${base}/api/iconhub/icons`)).status, 401);

    // 3. List includes all 31 built-in icons
    const listRes = await fetch(`${base}/api/iconhub/icons`, { headers: authHeaders });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.ok(listData.total >= 31);

    // 4. Upload PNG icon
    const createPng = await fetch(`${base}/api/iconhub/icons`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        slug: 'my-custom-app',
        name: '我的自定义应用',
        category: '常用应用',
        dataBase64: `data:image/png;base64,${TINY_PNG_B64}`,
      }),
    });
    assert.equal(createPng.status, 201);
    const created = await createPng.json();
    assert.equal(created.url, '/i/my-custom-app');

    // Duplicate slug rejected with 409
    const dupRes = await fetch(`${base}/api/iconhub/icons`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        slug: 'my-custom-app',
        name: '重复',
        dataBase64: TINY_PNG_B64,
      }),
    });
    assert.equal(dupRes.status, 409);

    // 5. Upload dirty SVG -> sanitized strips <script> and onload
    const dirtySvg = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><circle cx="12" cy="12" r="10"/></svg>`;
    const createSvg = await fetch(`${base}/api/iconhub/icons`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        slug: 'clean-svg-test',
        name: '净化测试',
        category: '创作与工具',
        dataBase64: Buffer.from(dirtySvg, 'utf8').toString('base64'),
        mimeType: 'image/svg+xml',
      }),
    });
    assert.equal(createSvg.status, 201);
    const servedSvg = await (await fetch(`${base}/i/clean-svg-test`)).text();
    assert.ok(servedSvg.includes('<circle'));
    assert.ok(!servedSvg.includes('<script'));
    assert.ok(!/onload=/i.test(servedSvg));

    // 6. Block SSRF loopback URL
    const ssrfRes = await fetch(`${base}/api/iconhub/icons`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        slug: 'ssrf-attempt',
        name: 'SSRF',
        sourceUrl: 'http://127.0.0.1:8080/secret.png',
      }),
    });
    assert.equal(ssrfRes.status, 400);

    // 7. Bind custom icon in /api/portal, rename slug, verify portal reference updates automatically
    const portal0 = await (await fetch(`${base}/api/portal`, { headers: authHeaders })).json();
    const putPortal = await fetch(`${base}/api/portal`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        ...portal0,
        services: [
          {
            id: 'svc-custom-1',
            name: 'Custom App',
            href: 'https://custom.example.com/',
            groupId: portal0.groups[0].id,
            icon: '/i/my-custom-app',
            description: '自托管图标测试',
            pinned: true,
          },
        ],
      }),
    });
    assert.equal(putPortal.status, 200);

    const renameRes = await fetch(`${base}/api/iconhub/icons/my-custom-app`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        newSlug: 'my-renamed-app',
        name: '已改名应用',
        category: '常用应用',
      }),
    });
    assert.equal(renameRes.status, 200);
    const renamed = await renameRes.json();
    assert.equal(renamed.portalUpdated, 1);

    const portalAfter = await (await fetch(`${base}/api/portal`, { headers: authHeaders })).json();
    assert.equal(portalAfter.services[0].icon, '/i/my-renamed-app');
    assert.equal(portalAfter.services[0].description, '自托管图标测试');

    // 8. Cannot delete un-overridden builtin; can delete custom icon
    const delBuiltin = await fetch(`${base}/api/iconhub/icons/emby`, { method: 'DELETE', headers: authHeaders });
    assert.equal(delBuiltin.status, 400);

    const delCustom = await fetch(`${base}/api/iconhub/icons/my-renamed-app`, { method: 'DELETE', headers: authHeaders });
    assert.equal(delCustom.status, 200);
    const delBody = await delCustom.json();
    assert.equal(delBody.portalCleared, 1);
    assert.equal((await fetch(`${base}/i/my-renamed-app`)).status, 404);
    const portalAfterDelete = await (await fetch(`${base}/api/portal`, { headers: authHeaders })).json();
    assert.equal(portalAfterDelete.services[0].icon, '');
  } finally {
    await app.stop();
  }
});
