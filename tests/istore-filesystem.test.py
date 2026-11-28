import importlib.util,pathlib,unittest,datetime
r=pathlib.Path(__file__).parent
spec=importlib.util.spec_from_file_location('pve',r.parent/'scripts/pve-filesystem-metrics.py')
pve=importlib.util.module_from_spec(spec);spec.loader.exec_module(pve)

DF='''HOMENET_ISTORE_DF_V1
Filesystem           1024-blocks    Used Available Capacity Mounted on
overlayfs:/overlay     1992552    617536   1354536  31% /
/dev/sda3              1992552    617536   1354536  31% /overlay
'''
class TestIStoreFilesystem(unittest.TestCase):
    def test_true_root_capacity_deduplicated_and_converted_to_bytes(self):
        sample=pve.parse_istore_df(DF)
        self.assertEqual(len(sample['filesystems']),1)
        self.assertEqual(sample['sourceType'],'ssh-df')
        row=sample['rootFilesystem']
        self.assertEqual(row['mountpoint'],'/')
        self.assertEqual(row['fsType'],'overlay')
        self.assertEqual(row['device'],'/dev/sda3')
        self.assertEqual(row['totalBytes'],1992552*1024)
        self.assertEqual(row['usedBytes'],617536*1024)
        self.assertEqual(row['availableBytes'],1354536*1024)
    def test_used_free_and_reserved_are_not_conflated(self):
        sample=pve.parse_istore_df(DF.replace('1354536','1300000'))
        row=sample['rootFilesystem']
        self.assertEqual(row['freeBytes'],1375016*1024)
        self.assertEqual(row['availableBytes'],1300000*1024)
    def test_rejects_malformed_wrong_mount_and_injected_input(self):
        for value in [DF.replace('HOMENET_ISTORE_DF_V1','wrong'),DF+'extra\n',DF.replace('/overlay\n','/etc\n'),DF.replace('617536','9999999'),DF.replace('31%','101%'),DF.replace('/dev/sda3','/dev/sda3;id'),DF.replace('1992552','-1'),DF.replace('overlayfs:/overlay','tmpfs')]:
            self.assertIsNone(pve.parse_istore_df(value),value)
    def test_no_new_guest_clock_dependency(self):
        self.assertIsNone(pve.parse_istore_df(DF,'2000-01-01T00:00:00Z'))
        self.assertIsNotNone(pve.parse_istore_df(DF,datetime.datetime.now(datetime.timezone.utc).isoformat()))
    def test_fixed_shell_command_and_pinned_key_only_for_100(self):
        args=pve.ssh_args(100)
        self.assertEqual(args[-2:],[ 'root@192.168.31.2','/usr/local/sbin/homenet-istore-filesystem-readonly.sh'])
        self.assertIn('StrictHostKeyChecking=yes',args)
        self.assertIn('PasswordAuthentication=no',args)
        self.assertIn('IdentityAgent=none',args)
        self.assertIn('/root/.ssh/homenet_guest_fs_known_hosts',str(args))
        self.assertEqual(pve.ssh_args(102)[-1],'/usr/bin/python3 -I /usr/local/sbin/homenet-filesystem-readonly.py')
        with self.assertRaises(KeyError):pve.ssh_args(103)

if __name__=='__main__':unittest.main()
