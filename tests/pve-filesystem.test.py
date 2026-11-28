import datetime
import importlib.util
import os
import pathlib
import stat
import sys
import time
import types
import unittest

BASE = pathlib.Path(__file__).resolve().parents[1] / 'scripts'


def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, BASE / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


guest = load('guest', 'guest-filesystem-readonly.py')
pve = load('pve', 'pve-filesystem-metrics.py')


def sample():
    row = {'device':'253:0','source':'/dev/mapper/vg-root','mountpoint':'/','fsType':'ext4',
           'totalBytes':10000,'usedBytes':4000,'freeBytes':6000,'availableBytes':5500}
    return {'ok':True,'checkedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(), 'rootFilesystem':row,'filesystems':[row]}


class FilesystemTest(unittest.TestCase):
    def test_mounts_deduplicate_bind_and_ignore_network_overlay_loop(self):
        text = '''1 0 253:0 / / ext4 rw - ext4 /dev/mapper/vg-root rw
2 1 253:0 /var/lib /srv/bind ext4 rw - ext4 /dev/mapper/vg-root rw
3 1 7:0 / /snap/example squashfs ro - squashfs /dev/loop0 ro
4 1 0:50 / /mnt/network rw - nfs server:/share rw
5 1 0:51 / /var/lib/docker/overlay2 rw - overlay overlay rw
6 1 8:2 / /boot\\040disk rw - ext4 /dev/sda2 rw
'''
        rows = guest.mount_candidates(text)
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]['mountpoint'], '/')
        self.assertEqual(rows[1]['mountpoint'], '/boot disk')

    def test_filesystem_capacity_matches_df_used_free_and_reserved(self):
        mount = {'device':'253:0','source':'/dev/mapper/vg-root','mountpoint':'/','fsType':'ext4'}
        st = types.SimpleNamespace(st_mode=stat.S_IFBLK, st_rdev=os.makedev(253,0))
        counters = types.SimpleNamespace(f_frsize=4096,f_bsize=4096,f_blocks=1000,f_bfree=600,f_bavail=550)
        row = guest.filesystem_row(mount, lambda _p:counters, lambda _p:st)
        self.assertEqual(row['usedBytes'],400*4096)
        self.assertEqual(row['reservedBytes'],50*4096)
        st.st_mode=stat.S_IFREG
        with self.assertRaises(ValueError):guest.filesystem_row(mount,lambda _p:counters,lambda _p:st)

    def test_stale_and_inconsistent_samples_are_rejected(self):
        data = sample()
        self.assertIsNotNone(pve.validate_sample(data))
        data['checkedAt']='2000-01-01T00:00:00+00:00'
        self.assertIsNone(pve.validate_sample(data))
        data=sample();data['filesystems'][0]['freeBytes']=0
        self.assertIsNone(pve.validate_sample(data))

    def test_only_fixed_guests_and_existing_key_are_allowed(self):
        args = pve.ssh_args(102)
        self.assertEqual(args[-2],'root@192.168.31.12')
        self.assertEqual(args[-1],'/usr/bin/python3 -I /usr/local/sbin/homenet-filesystem-readonly.py')
        self.assertIn('/root/.ssh/id_rsa',args)
        self.assertIn('StrictHostKeyChecking=yes',args)
        with self.assertRaises(KeyError):pve.ssh_args(103)
        self.assertEqual(len([x for x in args if x.startswith('root@')]),1)

    @unittest.skipIf(os.name == 'nt', 'Linux selectors over SSH pipes')
    def test_ssh_reader_bounds_timeout_and_stdout(self):
        old_args, old_timeout, old_limit = pve.ssh_args, pve.TIMEOUT_SECONDS, pve.MAX_OUTPUT
        try:
            import json
            data=json.dumps(sample())
            pve.ssh_args=lambda _vm:[sys.executable,'-c','import sys;sys.stdout.write('+repr(data)+')']
            self.assertIsNotNone(pve.read_guest(102))
            pve.MAX_OUTPUT=128
            self.assertIsNone(pve.read_guest(102))
            pve.MAX_OUTPUT=65536;pve.TIMEOUT_SECONDS=0.15
            pve.ssh_args=lambda _vm:[sys.executable,'-c','import time;time.sleep(3)']
            before=time.monotonic();self.assertIsNone(pve.read_guest(102));self.assertLess(time.monotonic()-before,1)
        finally:
            pve.ssh_args, pve.TIMEOUT_SECONDS, pve.MAX_OUTPUT=old_args,old_timeout,old_limit


if __name__ == '__main__':
    unittest.main()
