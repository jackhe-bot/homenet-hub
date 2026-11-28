import importlib.util
import pathlib
import unittest

script = pathlib.Path(__file__).resolve().parents[1] / 'scripts' / 'pve-guest-metrics.py'
spec = importlib.util.spec_from_file_location('metrics', script)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class MetricsTest(unittest.TestCase):
    def test_attached_disks_exclude_unused_metadata_cdrom_and_snapshots(self):
        cfg = 'scsi0: local-lvm:vm-103-disk-3,size=512G\nunused0: local-lvm:vm-103-disk-1\nefidisk0: local-lvm:vm-103-disk-0\nide2: local:iso/x.iso,media=cdrom\n[snapshot]\nscsi0: local-lvm:vm-103-disk-1\n'
        disks = m.attached_volumes(cfg)
        self.assertEqual([d['lv'] for d in disks], ['vm-103-disk-3'])

    def test_storage_mapping_and_unknown_volume_do_not_produce_false_totals(self):
        row = {'segtype':'thin','pool_lv':'data','lv_size':str(512*1024**3),'data_percent':'33.48'}
        storages = {'local-lvm':{'vgname':'pve','thinpool':'data'}}
        lvs = {('pve','vm-103-disk-3'):row}
        cfg = 'scsi0: local-lvm:vm-103-disk-3,size=512G\n'
        result = m.thin_disk_usage(cfg, lvs, storages)
        self.assertAlmostEqual(result['mappedBytes']/1024**3, 171.4176, places=5)
        self.assertIsNone(m.thin_disk_usage(cfg+'scsi1: other:vm-103-disk-4,size=1G',lvs,storages))
        self.assertIsNone(m.thin_disk_usage(cfg,lvs,{'local-lvm':{'vgname':'other','thinpool':'data'}}))

    def test_balloon_unsupported_sentinel_and_stale_stats_are_unknown(self):
        data = {'stats':{'stat-total-memory':16*1024**3,'stat-available-memory':10*1024**3},'last-update':1000}
        self.assertEqual(m.memory_from_stats(data,1001)['availableBytes'],10*1024**3)
        self.assertIsNone(m.memory_from_stats(data,2000))
        data['stats']['stat-available-memory'] = 2**64-1
        self.assertIsNone(m.memory_from_stats(data,1001))


if __name__ == '__main__':
    unittest.main()
