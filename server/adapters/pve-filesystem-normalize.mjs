const validBytes = (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

export function normalizeGuestFilesystem(sample, now = Date.now()) {
  const age = now - Date.parse(sample?.checkedAt);
  if (!Number.isFinite(age) || Math.abs(age) > 120000 || !Array.isArray(sample.filesystems) || sample.filesystems.length > 64) return null;
  const qga = sample.sourceType === 'qga-fsinfo';
  const clean = [];
  for (const row of sample.filesystems) {
    if (!row || !['totalBytes', 'usedBytes', 'freeBytes', 'availableBytes'].every((key) => validBytes(row[key]))) return null;
    if (row.totalBytes <= 0 || row.usedBytes + row.freeBytes !== row.totalBytes || row.availableBytes > row.freeBytes) return null;
    if (!['source', 'mountpoint', 'fsType', 'device'].every((key) => typeof row[key] === 'string' && row[key].length <= 512)) return null;
    clean.push(Object.fromEntries(['source', 'mountpoint', 'fsType', 'device', 'totalBytes', 'usedBytes', 'freeBytes', 'availableBytes'].map((key) => [key, row[key]])));
  }
  if (qga && (clean.length !== 1 || sample.rootFilesystem?.mountpoint !== 'C:\\' || clean[0].availableBytes !== clean[0].freeBytes)) return null;
  const root = clean.find((row) => row.mountpoint === (qga ? 'C:\\' : '/') && row.device === sample.rootFilesystem?.device);
  if (!root) return null;
  return {...root, sourceType: qga ? 'qga-fsinfo' : sample.sourceType === 'ssh-df' ? 'ssh-df' : 'ssh-statvfs', checkedAt: sample.checkedAt, reservedBytes: root.freeBytes - root.availableBytes, filesystems: clean};
}
