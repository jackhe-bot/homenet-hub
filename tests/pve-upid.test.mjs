import test from 'node:test';
import assert from 'node:assert/strict';
import { validateUpid } from '../server/adapters/pve.mjs';

test('task UPIDs accept API-token and regular PAM identities', () => {
  for (const user of ['root@pam!homenet', 'root@pam']) {
    const id = `UPID:pve:002C1405:1FD9ABDC:6B0AD87B:aptupdate::${user}:`;
    assert.equal(validateUpid(id), id);
  }
});

test('task UPIDs still reject injected query, fragment, control and escape characters', () => {
  for (const bad of ['?x=1', '#fragment', '\nBAD', '%2f', '<script>', ' ', '\\']) {
    assert.throws(() => validateUpid(`UPID:pve:00000001:00000001:00000001:aptupdate::root@pam!hub${bad}:`));
  }
});
