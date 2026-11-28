import { readJsonBody, safeDecodeURIComponent, sendError, sendJson } from '../http-utils.mjs';

export async function handlePveRoutes(ctx) {
  const { req, res, pathname, url, db, pve, vncProxy, user } = ctx;
  const method = req.method;
  if (!user) return false;

  // ==================== Multi-Host PVE Configuration ====================

  // GET /api/pve/hosts
  if (method === 'GET' && pathname === '/api/pve/hosts') {
    return sendJson(res, 200, {
      hosts: db.listPveHosts(),
    });
  }

  // POST /api/pve/hosts
  if (method === 'POST' && pathname === '/api/pve/hosts') {
    const body = await readJsonBody(req);
    const host = db.createPveHost(body);
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'create_host',
      target: `${host.name} (${host.id})`,
      detail: `Added PVE host ${host.url} (tlsInsecure=${host.tlsInsecure}, protectedVmids=[${host.protectedVmids.join(',')}])`,
      status: 'ok',
    });
    return sendJson(res, 201, { ok: true, host });
  }

  // POST /api/pve/hosts/test
  if (method === 'POST' && pathname === '/api/pve/hosts/test') {
    const body = await readJsonBody(req);
    const result = await pve.testHostConnection({
      id: body.id || '',
      url: body.url || '',
      apiToken: body.apiToken || '',
      tlsInsecure: body.tlsInsecure,
    });
    return sendJson(res, 200, result);
  }

  // PATCH / DELETE /api/pve/hosts/:id
  const hostIdMatch = pathname.match(/^\/api\/pve\/hosts\/([^/]+)$/);
  if (hostIdMatch) {
    const id = safeDecodeURIComponent(hostIdMatch[1]);
    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      const updated = db.updatePveHost(id, body);
      if (!updated) {
        return sendError(res, 404, 'PVE host not found');
      }
      const changedKeys = Object.keys(body).filter((k) => k !== 'apiToken');
      if (body.apiToken) changedKeys.push('apiToken(updated)');
      db.addAudit({
        actor: user.username,
        module: 'pve',
        action: 'update_host',
        target: `${updated.name} (${updated.id})`,
        detail: `Updated PVE host fields: ${changedKeys.join(', ') || 'none'}`,
        status: 'ok',
      });
      return sendJson(res, 200, { ok: true, host: updated });
    }
    if (method === 'DELETE') {
      const existing = db.getPveHost(id);
      const deleted = db.deletePveHost(id);
      if (!deleted) {
        return sendError(res, 404, 'PVE host not found');
      }
      db.addAudit({
        actor: user.username,
        module: 'pve',
        action: 'delete_host',
        target: `${existing?.name || id} (${id})`,
        detail: `Deleted PVE host ${existing?.url || id}`,
        status: 'ok',
      });
      return sendJson(res, 200, { ok: true });
    }
  }

  // ==================== Cluster Overview & Guest Operations ====================

  // GET /api/pve/overview?hostId=
  if (method === 'GET' && pathname === '/api/pve/overview') {
    const hostId = String(url.searchParams.get('hostId') || '').trim();
    const overview = await pve.getOverview({ hostId });
    return sendJson(res, 200, overview);
  }

  // GET /api/pve/cluster/nextid?hostId=
  if (method === 'GET' && pathname === '/api/pve/cluster/nextid') {
    const hostId = String(url.searchParams.get('hostId') || '').trim();
    const result = await pve.getNextId({ hostId });
    return sendJson(res, 200, result);
  }

  // ==================== Storage & External Disk Management ====================

  // GET /api/pve/storages/config?hostId=
  if (method === 'GET' && pathname === '/api/pve/storages/config') {
    const hostId = String(url.searchParams.get('hostId') || '').trim();
    const result = await pve.getStoragesConfig({ hostId });
    return sendJson(res, 200, result);
  }

  // POST /api/pve/storages
  if (method === 'POST' && pathname === '/api/pve/storages') {
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.createStorage({ ...body, hostId });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_storage_create',
      target: `${result.hostId}/${result.storage}`,
      detail: `Added PVE storage "${result.storage}" (type=${result.type}, content=${String(body.content || '')})`,
      status: 'ok',
    });
    return sendJson(res, 201, result);
  }

  // PATCH / DELETE /api/pve/storages/:storage
  const storageIdMatch = pathname.match(/^\/api\/pve\/storages\/([^/]+)$/);
  if (storageIdMatch) {
    const storage = safeDecodeURIComponent(storageIdMatch[1]);
    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
      const result = await pve.updateStorage(storage, { ...body, hostId });
      db.addAudit({
        actor: user.username,
        module: 'pve',
        action: 'pve_storage_update',
        target: `${result.hostId}/${result.storage}`,
        detail: `Updated PVE storage "${result.storage}" (content=${body.content ?? 'unchanged'}, disable=${body.disable ?? 'unchanged'})`,
        status: 'ok',
      });
      return sendJson(res, 200, result);
    }
    if (method === 'DELETE') {
      const hostId = String(url.searchParams.get('hostId') || '').trim();
      const result = await pve.deleteStorage(storage, { hostId });
      db.addAudit({
        actor: user.username,
        module: 'pve',
        action: 'pve_storage_delete',
        target: `${result.hostId}/${result.storage}`,
        detail: `Deleted PVE storage "${result.storage}"`,
        status: 'ok',
      });
      return sendJson(res, 200, result);
    }
  }

  // ==================== Scheduled Backup Jobs ====================

  // GET / POST /api/pve/backup-jobs
  if (pathname === '/api/pve/backup-jobs') {
    if (method === 'GET') {
      const hostId = String(url.searchParams.get('hostId') || '').trim();
      const result = await pve.getBackupJobs({ hostId });
      return sendJson(res, 200, result);
    }
    if (method === 'POST') {
      const body = await readJsonBody(req);
      const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
      const result = await pve.createBackupJob({ ...body, hostId });
      db.addAudit({
        actor: user.username,
        module: 'pve',
        action: 'pve_backup_job_create',
        target: `${result.hostId}/${result.id || body.storage || 'job'}`,
        detail: `Created PVE backup job (schedule=${body.schedule}, storage=${body.storage})`,
        status: 'ok',
      });
      return sendJson(res, 201, result);
    }
  }

  // PATCH / DELETE /api/pve/backup-jobs/:id
  const backupJobMatch = pathname.match(/^\/api\/pve\/backup-jobs\/([^/]+)$/);
  if (backupJobMatch) {
    const id = safeDecodeURIComponent(backupJobMatch[1]);
    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
      const result = await pve.updateBackupJob(id, { ...body, hostId });
      db.addAudit({
        actor: user.username,
        module: 'pve',
        action: 'pve_backup_job_update',
        target: `${result.hostId}/${id}`,
        detail: `Updated PVE backup job "${id}"`,
        status: 'ok',
      });
      return sendJson(res, 200, result);
    }
    if (method === 'DELETE') {
      const hostId = String(url.searchParams.get('hostId') || '').trim();
      const result = await pve.deleteBackupJob(id, { hostId });
      db.addAudit({
        actor: user.username,
        module: 'pve',
        action: 'pve_backup_job_delete',
        target: `${result.hostId}/${id}`,
        detail: `Deleted PVE backup job "${id}"`,
        status: 'ok',
      });
      return sendJson(res, 200, result);
    }
  }

  // ==================== Node-Level Monitoring, Storage, Backup, Maintenance & Terminal ====================

  // GET /api/pve/nodes/:node/rrd?timeframe=&hostId=
  const nodeRrdMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/rrd$/);
  if (method === 'GET' && nodeRrdMatch) {
    const node = safeDecodeURIComponent(nodeRrdMatch[1]);
    const timeframe = String(url.searchParams.get('timeframe') || 'hour').trim();
    const hostId = String(url.searchParams.get('hostId') || '').trim();
    const result = await pve.getNodeRrd(node, { timeframe, hostId });
    return sendJson(res, 200, result);
  }

  // GET /api/pve/nodes/:node/system?hostId=
  const nodeSystemMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/system$/);
  if (method === 'GET' && nodeSystemMatch) {
    const node = safeDecodeURIComponent(nodeSystemMatch[1]);
    const hostId = String(url.searchParams.get('hostId') || '').trim();
    const result = await pve.getNodeSystem(node, { hostId });
    return sendJson(res, 200, result);
  }

  // POST /api/pve/nodes/:node/scan-storage
  const scanStorageMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/scan-storage$/);
  if (method === 'POST' && scanStorageMatch) {
    const node = safeDecodeURIComponent(scanStorageMatch[1]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.scanStorage(node, { ...body, hostId });
    return sendJson(res, 200, result);
  }

  // POST /api/pve/nodes/:node/backup
  const nodeBackupMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/backup$/);
  if (method === 'POST' && nodeBackupMatch) {
    const node = safeDecodeURIComponent(nodeBackupMatch[1]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.runBackup(node, { ...body, hostId });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_backup_run',
      target: `${result.hostId}/${node}/${result.vmid}`,
      detail: `Started vzdump backup of VMID ${result.vmid} to storage "${result.storage}" (mode=${result.mode}, compress=${result.compress})`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // POST /api/pve/nodes/:node/backup/restore
  const nodeRestoreMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/backup\/restore$/);
  if (method === 'POST' && nodeRestoreMatch) {
    const node = safeDecodeURIComponent(nodeRestoreMatch[1]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.restoreBackup(node, { ...body, hostId });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_backup_restore',
      target: `${result.hostId}/${node}/${result.type}/${result.vmid}`,
      detail: `Restored backup "${result.archive}" into ${result.type}/${result.vmid} (force=${Boolean(body.force)})`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // POST /api/pve/nodes/:node/apt/refresh
  const aptRefreshMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/apt\/refresh$/);
  if (method === 'POST' && aptRefreshMatch) {
    const node = safeDecodeURIComponent(aptRefreshMatch[1]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.refreshNodeApt(node, { hostId });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_apt_refresh',
      target: `${result.hostId}/${node}`,
      detail: `Refreshed APT package lists on node ${node} (upid=${result.upid || 'n/a'})`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // POST /api/pve/nodes/:node/services/:service/restart
  const serviceRestartMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/services\/([^/]+)\/restart$/);
  if (method === 'POST' && serviceRestartMatch) {
    const node = safeDecodeURIComponent(serviceRestartMatch[1]);
    const service = safeDecodeURIComponent(serviceRestartMatch[2]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.restartNodeService(node, service, { hostId });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_service_restart',
      target: `${result.hostId}/${node}/${result.service}`,
      detail: `Restarted PVE core service "${result.service}" on node ${node}`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // POST /api/pve/nodes/:node/term-session
  const termSessionMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/term-session$/);
  if (method === 'POST' && termSessionMatch) {
    if (!user.sessionToken) {
      return sendError(
        res,
        403,
        'Terminal console requires an active browser login session cookie'
      );
    }
    const node = safeDecodeURIComponent(termSessionMatch[1]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const targetType = String(body.type || 'node').trim().toLowerCase();

    const proxyInfo = await pve.createTermProxy(node, {
      type: targetType,
      vmid: body.vmid,
      hostId,
    });
    const session = vncProxy.issueSession({
      kind: 'term',
      adminSessionToken: user.sessionToken,
      username: user.username,
      hostId: proxyInfo.hostId,
      node: proxyInfo.node,
      type: proxyInfo.type,
      vmid: proxyInfo.vmid,
      port: proxyInfo.port,
      vncTicket: proxyInfo.ticket,
      termUser: proxyInfo.termUser,
      isDemo: proxyInfo.isDemo,
    });

    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_term_open',
      target: `${proxyInfo.hostId}/${proxyInfo.node}/${proxyInfo.type}${proxyInfo.vmid ? `/${proxyInfo.vmid}` : ''}`,
      detail: `Issued single-use terminal WebSocket session for ${proxyInfo.title} (ttl=${session.expiresInSec}s)`,
      status: 'ok',
    });

    // Strictly return only ephemeral wsPath & display metadata (NEVER termTicket, termUser, apiToken, or internal PVE_URL)
    return sendJson(res, 200, {
      ok: true,
      wsPath: session.wsPath,
      expiresInSec: session.expiresInSec,
      hostId: proxyInfo.hostId,
      hostName: proxyInfo.hostName,
      node: proxyInfo.node,
      type: proxyInfo.type,
      vmid: proxyInfo.vmid,
      title: proxyInfo.title,
      isDemo: proxyInfo.isDemo,
    });
  }

  // GET /api/pve/nodes/:node/tasks/:upid/log?start=0&limit=200&hostId=
  const taskLogMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/tasks\/([^/]+)\/log$/);
  if (method === 'GET' && taskLogMatch) {
    const node = safeDecodeURIComponent(taskLogMatch[1]);
    const upid = safeDecodeURIComponent(taskLogMatch[2]);
    const start = url.searchParams.get('start') || '0';
    const limit = url.searchParams.get('limit') || '200';
    const hostId = String(url.searchParams.get('hostId') || '').trim();
    const result = await pve.getTaskLog(node, upid, { start, limit, hostId });
    return sendJson(res, 200, result);
  }

  // DELETE /api/pve/nodes/:node/tasks/:upid?hostId=  (MUST come before DELETE /nodes/:node/:type/:vmid)
  const taskStopMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/tasks\/([^/]+)$/);
  if (method === 'DELETE' && taskStopMatch) {
    const node = safeDecodeURIComponent(taskStopMatch[1]);
    const upid = safeDecodeURIComponent(taskStopMatch[2]);
    const hostId = String(url.searchParams.get('hostId') || '').trim();
    const result = await pve.stopTask(node, upid, { hostId });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_task_stop',
      target: `${result.hostId}/${node}/${upid}`,
      detail: `Stopped PVE task ${upid} on node ${node}`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // GET /api/pve/nodes/:node/storage/:storage/content?content=&hostId=
  const storageContentMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/storage\/([^/]+)\/content$/);
  if (method === 'GET' && storageContentMatch) {
    const node = safeDecodeURIComponent(storageContentMatch[1]);
    const storage = safeDecodeURIComponent(storageContentMatch[2]);
    const content = String(url.searchParams.get('content') || '').trim();
    const hostId = String(url.searchParams.get('hostId') || '').trim();
    const result = await pve.getStorageContent(node, storage, { content, hostId });
    return sendJson(res, 200, result);
  }

  // POST /api/pve/nodes/:node/storage/:storage/download-url
  const storageDownloadMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/storage\/([^/]+)\/download-url$/);
  if (method === 'POST' && storageDownloadMatch) {
    const node = safeDecodeURIComponent(storageDownloadMatch[1]);
    const storage = safeDecodeURIComponent(storageDownloadMatch[2]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.downloadStorageUrl(node, storage, { ...body, hostId });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_storage_download',
      target: `${result.hostId}/${node}/${storage}/${result.filename}`,
      detail: `Started URL download of "${result.filename}" to storage "${storage}"`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  const renameIsoMatch=pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/storage\/([^/]+)\/rename-iso$/);
  if(method==='POST' && renameIsoMatch){
    const body=await readJsonBody(req);
    const result=await pve.renameStorageIso(safeDecodeURIComponent(renameIsoMatch[1]),safeDecodeURIComponent(renameIsoMatch[2]),body.volid,body.filename,{hostId:body.hostId||''});
    db.addAudit({actor:user.username,module:'pve',action:'pve_iso_rename',target:result.volid,detail:'Renamed '+result.oldVolid+' to '+result.volid,status:'ok'});
    return sendJson(res,200,result);
  }

  // DELETE /api/pve/nodes/:node/storage/:storage/content/:volid?hostId=
  const storageDelContentMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/storage\/([^/]+)\/content\/(.+)$/);
  if (method === 'DELETE' && storageDelContentMatch) {
    const node = safeDecodeURIComponent(storageDelContentMatch[1]);
    const storage = safeDecodeURIComponent(storageDelContentMatch[2]);
    const volid = safeDecodeURIComponent(storageDelContentMatch[3]);
    const hostId = String(url.searchParams.get('hostId') || '').trim();
    const result = await pve.deleteStorageContent(node, storage, volid, { hostId });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_storage_content_delete',
      target: `${result.hostId}/${node}/${storage}`,
      detail: `Deleted storage volume "${result.volid}" from "${storage}"`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // ==================== Guest-Level Detail, RRD, Config, Resize, Clone, Destroy ====================

  // GET /api/pve/nodes/:node/:type/:vmid/rrd?timeframe=&hostId=
  const guestRrdMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)\/rrd$/);
  if (method === 'GET' && guestRrdMatch) {
    const node = safeDecodeURIComponent(guestRrdMatch[1]);
    const type = safeDecodeURIComponent(guestRrdMatch[2]);
    const vmid = safeDecodeURIComponent(guestRrdMatch[3]);
    const timeframe = String(url.searchParams.get('timeframe') || 'hour').trim();
    const hostId = String(url.searchParams.get('hostId') || '').trim();
    const result = await pve.getGuestRrd(node, type, vmid, { timeframe, hostId });
    return sendJson(res, 200, result);
  }

  // PATCH /api/pve/nodes/:node/:type/:vmid/name — name only, never resources or power.
  const renameMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)\/name$/);
  if (method === 'PATCH' && renameMatch) {
    const body = await readJsonBody(req);
    if (!body || Array.isArray(body) || typeof body !== 'object' ||
        Object.keys(body).some((key) => !['name', 'hostId'].includes(key))) {
      return sendError(res, 400, '重命名只允许 name 和 hostId 字段');
    }
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.renameGuest(
      safeDecodeURIComponent(renameMatch[1]), safeDecodeURIComponent(renameMatch[2]),
      safeDecodeURIComponent(renameMatch[3]), body.name, { hostId }
    );
    if (result.changed) db.addAudit({
      actor: user.username, module: 'pve', action: 'pve_guest_rename',
      target: `${result.hostId}/${result.node}/${result.type}/${result.vmid}`,
      detail: `Renamed ${result.previousName || result.vmid} to ${result.name}`, status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // PATCH /api/pve/nodes/:node/:type/:vmid/config
  const configMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)\/config$/);
  if (method === 'PATCH' && configMatch) {
    const node = safeDecodeURIComponent(configMatch[1]);
    const type = safeDecodeURIComponent(configMatch[2]);
    const vmid = safeDecodeURIComponent(configMatch[3]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.updateGuestConfig(node, type, vmid, { ...body, hostId });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_config_update',
      target: `${result.hostId}/${result.node}/${result.type}/${result.vmid}`,
      detail: `Updated config on ${result.vmName || vmid}: ${result.updatedFields.join(', ')}`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // POST /api/pve/nodes/:node/:type/:vmid/resize
  const resizeMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)\/resize$/);
  if (method === 'POST' && resizeMatch) {
    const node = safeDecodeURIComponent(resizeMatch[1]);
    const type = safeDecodeURIComponent(resizeMatch[2]);
    const vmid = safeDecodeURIComponent(resizeMatch[3]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.resizeGuestDisk(node, type, vmid, {
      disk: body.disk,
      size: body.size,
      hostId,
    });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_disk_resize',
      target: `${result.hostId}/${result.node}/${result.type}/${result.vmid}`,
      detail: `Expanded disk ${result.disk} by ${result.size} on ${result.vmName || vmid}`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // POST /api/pve/nodes/:node/:type/:vmid/clone
  const cloneMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)\/clone$/);
  if (method === 'POST' && cloneMatch) {
    const node = safeDecodeURIComponent(cloneMatch[1]);
    const type = safeDecodeURIComponent(cloneMatch[2]);
    const vmid = safeDecodeURIComponent(cloneMatch[3]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.cloneGuest(node, type, vmid, { ...body, hostId });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_guest_clone',
      target: `${result.hostId}/${result.node}/${result.type}/${result.sourceVmid}->${result.newid}`,
      detail: `Cloned ${result.type}/${result.sourceVmid} to new VMID ${result.newid} (${result.name})`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // DELETE /api/pve/nodes/:node/:type/:vmid
  const destroyMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)$/);
  if (method === 'DELETE' && destroyMatch) {
    const node = safeDecodeURIComponent(destroyMatch[1]);
    const type = safeDecodeURIComponent(destroyMatch[2]);
    const vmid = safeDecodeURIComponent(destroyMatch[3]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.destroyGuest(node, type, vmid, {
      confirmVmName: typeof body.confirmVmName === 'string' ? body.confirmVmName : '',
      forceProtected: body.forceProtected === true,
      purge: body.purge !== false,
      hostId,
    });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_guest_destroy',
      target: `${result.hostId}/${result.node}/${result.type}/${result.vmid}`,
      detail: `Destroyed ${result.type}/${result.vmid} (${result.vmName})`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // GET /api/pve/nodes/:node/:type/:vmid/detail
  const detailMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)\/detail$/);
  if (method === 'GET' && detailMatch) {
    const node = safeDecodeURIComponent(detailMatch[1]);
    const type = safeDecodeURIComponent(detailMatch[2]);
    const vmid = safeDecodeURIComponent(detailMatch[3]);
    const hostId = String(url.searchParams.get('hostId') || '').trim();
    const detail = await pve.getGuestDetail(node, type, vmid, { hostId });
    return sendJson(res, 200, detail);
  }

  // POST /api/pve/nodes/:node/:type/:vmid/power
  const powerMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)\/power$/);
  if (method === 'POST' && powerMatch) {
    const node = safeDecodeURIComponent(powerMatch[1]);
    const type = safeDecodeURIComponent(powerMatch[2]);
    const vmid = safeDecodeURIComponent(powerMatch[3]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.powerAction(node, type, vmid, body.action, {
      forceProtected: body.forceProtected === true,
      confirmVmName: typeof body.confirmVmName === 'string' ? body.confirmVmName : '',
      hostId,
    });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: `pve_power_${result.action}`,
      target: `${result.hostId}/${result.node}/${result.type}/${result.vmid}`,
      detail: `Executed ${result.action} on ${result.vmName} (upid=${result.upid || 'n/a'})`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // POST /api/pve/nodes/:node/:type/:vmid/snapshots
  const snapCreateMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)\/snapshots$/);
  if (method === 'POST' && snapCreateMatch) {
    const node = safeDecodeURIComponent(snapCreateMatch[1]);
    const type = safeDecodeURIComponent(snapCreateMatch[2]);
    const vmid = safeDecodeURIComponent(snapCreateMatch[3]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.createSnapshot(node, type, vmid, {
      snapname: body.snapname,
      description: body.description || '',
      vmstate: Boolean(body.vmstate),
      hostId,
    });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_snapshot_create',
      target: `${result.hostId}/${node}/${type}/${vmid}@${result.snapname}`,
      detail: `Created snapshot "${result.snapname}" on ${result.vmName}`,
      status: 'ok',
    });
    return sendJson(res, 201, result);
  }

  // POST /api/pve/nodes/:node/:type/:vmid/snapshots/:snapname/rollback
  const snapRollbackMatch = pathname.match(
    /^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)\/snapshots\/([^/]+)\/rollback$/
  );
  if (method === 'POST' && snapRollbackMatch) {
    const node = safeDecodeURIComponent(snapRollbackMatch[1]);
    const type = safeDecodeURIComponent(snapRollbackMatch[2]);
    const vmid = safeDecodeURIComponent(snapRollbackMatch[3]);
    const snapname = safeDecodeURIComponent(snapRollbackMatch[4]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();
    const result = await pve.rollbackSnapshot(node, type, vmid, snapname, {
      forceProtected: body.forceProtected === true,
      confirmVmName: typeof body.confirmVmName === 'string' ? body.confirmVmName : '',
      hostId,
    });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_snapshot_rollback',
      target: `${result.hostId}/${node}/${type}/${vmid}@${result.snapname}`,
      detail: `Rolled back ${result.vmName} to snapshot "${result.snapname}"`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // DELETE /api/pve/nodes/:node/:type/:vmid/snapshots/:snapname
  const snapDeleteMatch = pathname.match(
    /^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)\/snapshots\/([^/]+)$/
  );
  if (method === 'DELETE' && snapDeleteMatch) {
    const node = safeDecodeURIComponent(snapDeleteMatch[1]);
    const type = safeDecodeURIComponent(snapDeleteMatch[2]);
    const vmid = safeDecodeURIComponent(snapDeleteMatch[3]);
    const snapname = safeDecodeURIComponent(snapDeleteMatch[4]);
    const hostId = String(url.searchParams.get('hostId') || '').trim();
    const result = await pve.deleteSnapshot(node, type, vmid, snapname, { hostId });
    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_snapshot_delete',
      target: `${result.hostId}/${node}/${type}/${vmid}@${result.snapname}`,
      detail: `Deleted snapshot "${result.snapname}" from ${result.vmName}`,
      status: 'ok',
    });
    return sendJson(res, 200, result);
  }

  // POST /api/pve/nodes/:node/:type/:vmid/vnc-session
  const vncSessionMatch = pathname.match(/^\/api\/pve\/nodes\/([^/]+)\/([^/]+)\/([^/]+)\/vnc-session$/);
  if (method === 'POST' && vncSessionMatch) {
    if (!user.sessionToken) {
      return sendError(
        res,
        403,
        'VNC console requires an active browser login session cookie'
      );
    }
    const node = safeDecodeURIComponent(vncSessionMatch[1]);
    const type = safeDecodeURIComponent(vncSessionMatch[2]);
    const vmid = safeDecodeURIComponent(vncSessionMatch[3]);
    const body = await readJsonBody(req);
    const hostId = String(body.hostId || url.searchParams.get('hostId') || '').trim();

    const proxyInfo = await pve.createVncProxy(node, type, vmid, { hostId });
    const session = vncProxy.issueSession({
      adminSessionToken: user.sessionToken,
      username: user.username,
      hostId: proxyInfo.hostId,
      node: proxyInfo.node,
      type: proxyInfo.type,
      vmid: proxyInfo.vmid,
      port: proxyInfo.port,
      vncTicket: proxyInfo.ticket,
      isDemo: proxyInfo.isDemo,
    });

    db.addAudit({
      actor: user.username,
      module: 'pve',
      action: 'pve_vnc_open',
      target: `${proxyInfo.hostId}/${proxyInfo.node}/${proxyInfo.type}/${proxyInfo.vmid}`,
      detail: `Issued single-use VNC WebSocket session for ${proxyInfo.vmName} (ttl=${session.expiresInSec}s)`,
      status: 'ok',
    });

    // Strictly return only ephemeral wsPath & display metadata (NEVER PVE_API_TOKEN, vncTicket, or internal PVE_URL)
    return sendJson(res, 200, {
      ok: true,
      wsPath: session.wsPath,
      expiresInSec: session.expiresInSec,
      hostId: proxyInfo.hostId,
      hostName: proxyInfo.hostName,
      node: proxyInfo.node,
      type: proxyInfo.type,
      vmid: proxyInfo.vmid,
      vmName: proxyInfo.vmName,
      isDemo: proxyInfo.isDemo,
    });
  }

  return false;
}
