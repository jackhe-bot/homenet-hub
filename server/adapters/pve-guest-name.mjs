// PVE QEMU name and LXC hostname both use PVE's dns-name format.
// Cap user input at LXC's documented 255 characters; never interpolate into a shell.
export function validateGuestRename(type, value) {
  if (!['qemu', 'lxc'].includes(type)) throw invalid('Unsupported PVE guest type');
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 255 || !/^(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\.)*[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(name)) {
    throw invalid('名称须为 1–255 个英文字母、数字、连字符或点，每段须以字母或数字开头和结尾');
  }
  return { name, field: type === 'lxc' ? 'hostname' : 'name' };
}

function invalid(message) {
  return Object.assign(new Error(message), { statusCode: 400, errorCode: 'invalid_guest_name' });
}
