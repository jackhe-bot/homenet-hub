import copy
import importlib.util
import json
from pathlib import Path
import sys
import time
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('collector', Path(__file__).resolve().parents[1] / 'scripts/pve-filesystem-metrics.py')
collector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(collector)


def fixture():
    return [{'name': r'\\?\Volume{fixture}' + '\\', 'mountpoint': 'C:\\', 'type': 'NTFS',
             'total-bytes': 549754765312, 'used-bytes': 121234567890, 'disk': []},
            {'name': 'reserved', 'mountpoint': 'System Reserved', 'type': 'NTFS', 'disk': []},
            {'name': 'dvd', 'mountpoint': 'D:\\', 'type': 'CDFS', 'disk': []}]


class WindowsFilesystemTests(unittest.TestCase):
    def test_system_drive_only_no_reserved_and_lowercase_canonicalized(self):
        data = fixture()
        data[0]['mountpoint'] = 'c:\\'
        got = collector.parse_windows_fsinfo(data)
        row = got['rootFilesystem']
        self.assertEqual(got['sourceType'], 'qga-fsinfo')
        self.assertEqual(len(got['filesystems']), 1)
        self.assertEqual(row['mountpoint'], 'C:\\')
        self.assertEqual(row['totalBytes'], 549754765312)
        self.assertEqual(row['usedBytes'], 121234567890)
        self.assertEqual(row['freeBytes'], row['totalBytes'] - row['usedBytes'])
        self.assertEqual(row['freeBytes'], row['availableBytes'])

    def test_optional_missing_counters_never_become_zero(self):
        for field in ['total-bytes', 'used-bytes']:
            data = fixture()
            del data[0][field]
            self.assertIsNone(collector.parse_windows_fsinfo(data))

    def test_invalid_counters_and_strings_are_unknown(self):
        for value in [True, -1, 0.5, '1024', 2**53, None]:
            data = fixture()
            data[0]['used-bytes'] = value
            self.assertIsNone(collector.parse_windows_fsinfo(data))
        for field, value in [('total-bytes', 0), ('used-bytes', 549754765313), ('name', ''), ('type', 'NTFS\n')]:
            data = fixture()
            data[0][field] = value
            self.assertIsNone(collector.parse_windows_fsinfo(data))

    def test_strict_drive_path_no_duplicates_or_protocol_envelopes(self):
        for mount in ['C:', 'C:/', 'C:\\Windows', '\\\\server\\C$', '/', 'D:\\']:
            data = fixture()
            data[0]['mountpoint'] = mount
            self.assertIsNone(collector.parse_windows_fsinfo(data))
        self.assertIsNone(collector.parse_windows_fsinfo(fixture() + [fixture()[0]]))
        for data in [{'return': fixture()}, {'result': fixture()}, [], fixture() * 65]:
            self.assertIsNone(collector.parse_windows_fsinfo(data))

    def test_command_is_fixed_and_existing_four_guests_unchanged(self):
        self.assertEqual(collector.guest_args(103), ['/usr/sbin/qm', 'guest', 'cmd', '103', 'get-fsinfo'])
        for vmid in [100, 101, 102, 104]:
            args = collector.guest_args(vmid)
            self.assertEqual(args[0], 'ssh')
            self.assertIn('root@' + collector.GUESTS[vmid], args)
            self.assertIn('StrictHostKeyChecking=yes', args)
        for vmid in [0, 105, '103', '103;shutdown']:
            with self.assertRaises(KeyError):
                collector.guest_args(vmid)

    def test_qga_failure_does_not_hide_linux_and_istore(self):
        with patch.object(collector, 'read_guest', side_effect=lambda vmid: None if vmid == 103 else {'guest': vmid}):
            self.assertEqual(set(collector.collect_filesystems()), {100, 101, 102, 104})

    @unittest.skipIf(sys.platform == 'win32', 'selectors subprocess pipes require Linux (production platform)')
    def test_real_pipe_json_timeout_output_and_exit_limits(self):
        command = [sys.executable, '-c', 'import json; print(' + repr(json.dumps(fixture())) + ')']
        with patch.object(collector, 'guest_args', return_value=command):
            self.assertIsNotNone(collector.read_guest(103))
        cases = ['import time; time.sleep(5)', 'print("x" * 70000)', 'import sys; sys.exit(1)', 'print("not-json")']
        for source in cases:
            started = time.monotonic()
            with patch.object(collector, 'guest_args', return_value=[sys.executable, '-c', source]), patch.object(collector, 'TIMEOUT_SECONDS', 0.15):
                self.assertIsNone(collector.read_guest(103))
            self.assertLess(time.monotonic() - started, 1)

    def test_linux_and_istore_root_and_reserved_semantics_unchanged(self):
        row = dict(device='253:0', source='/dev/dm-0', mountpoint='/', fsType='ext4', totalBytes=100, usedBytes=40, freeBytes=60, availableBytes=55)
        sample = dict(ok=True, checkedAt=collector.datetime.datetime.now(collector.datetime.timezone.utc).isoformat(), rootFilesystem=row, filesystems=[row])
        self.assertEqual(collector.validate_sample(sample)['rootFilesystem']['availableBytes'], 55)
        data = 'HOMENET_ISTORE_DF_V1\nFilesystem 1024-blocks Used Available Capacity Mounted on\noverlayfs:/overlay 100 40 55 40% /\n/dev/sda3 100 40 55 40% /overlay\n'
        self.assertEqual(collector.parse_istore_df(data)['sourceType'], 'ssh-df')
        bad = copy.deepcopy(sample)
        bad['sourceType'] = 'qga-fsinfo'
        self.assertIsNone(collector.validate_sample(bad))


if __name__ == '__main__':
    unittest.main()
