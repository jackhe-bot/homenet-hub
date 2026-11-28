import datetime
import fcntl
import importlib.util
import json
import os
import pathlib
import tempfile
import types
import unittest
from unittest.mock import patch

ROOT=pathlib.Path(__file__).resolve().parents[1]


def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module


c=load('collector',ROOT/'scripts/homenet-traffic-collector.py')
r=load('reader',ROOT/'scripts/read-vps-user-traffic.py')


class CollectorOrderTest(unittest.TestCase):
    def test_collector_keeps_source_time_instead_of_delayed_ssh_completion(self):
        source_time='2026-11-29T00:00:00.123456+00:00'
        response={'ok':True,'sourceEpoch':'fixture:1','uploadTotal':100,'downloadTotal':200,'observedAt':source_time}
        source={'credentialHash':'a'*64,'sourceKind':'xray-user','port':443,'nodeId':'node','host':'192.0.2.1','name':'fixture'}
        config={'sshKey':'/not-read/key','knownHosts':'/not-read/hosts','subscriptionId':'sub'}
        with patch.object(c.subprocess,'run',return_value=types.SimpleNamespace(returncode=0,stdout=json.dumps(response))):
            _name,payload=c.collect_node(config,source,'# fixture reader')
        self.assertEqual(payload['observedAt'],source_time)
        self.assertNotIn('available',payload)

    def test_source_marks_measurement_start_before_delayed_counter_read(self):
        before=datetime.datetime(2026,11,29,0,0,tzinfo=datetime.timezone.utc)
        after=before+datetime.timedelta(seconds=20)
        clock={'value':before}
        original=datetime.datetime
        class Clock(original):
            @classmethod
            def now(cls,tz=None):return clock['value']
        def read(_request):clock['value']=after;return {'sourceEpoch':'fixture:1','uploadTotal':100,'downloadTotal':200}
        with patch.object(r.datetime,'datetime',Clock),patch.object(r,'read_xray',side_effect=read):
            data=r.read_snapshot({'sourceKind':'xray-user'})
        self.assertEqual(data['observedAt'],before.isoformat())

    def test_mutating_config_variants_share_one_nonblocking_persistent_lock(self):
        with tempfile.TemporaryDirectory() as d:
            lock=pathlib.Path(d,'global.lock')
            with patch.object(c,'LOCK_FILE',str(lock)),patch.object(c,'_run_once',return_value=7) as work:
                fd=os.open(lock,os.O_CREAT|os.O_RDWR,0o600);fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
                inode=lock.stat().st_ino
                self.assertEqual(c.run('config-a'),0);self.assertEqual(c.run('config-b'),0);work.assert_not_called()
                os.close(fd)
                self.assertEqual(c.run('config-b'),7);work.assert_called_once_with('config-b',False)
                self.assertEqual(lock.stat().st_ino,inode)

    def test_readonly_check_never_posts_and_does_not_block_business_lock(self):
        with tempfile.TemporaryDirectory() as d:
            lock=pathlib.Path(d,'global.lock')
            fd=os.open(lock,os.O_CREAT|os.O_RDWR,0o600);fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
            try:
                with patch.object(c,'LOCK_FILE',str(lock)),patch.object(c,'_run_once',return_value=0) as work:
                    self.assertEqual(c.run('config',True),0);work.assert_called_once_with('config',True)
            finally:os.close(fd)

    def test_exception_releases_the_lock_without_unlinking_it(self):
        with tempfile.TemporaryDirectory() as d:
            lock=pathlib.Path(d,'global.lock')
            with patch.object(c,'LOCK_FILE',str(lock)),patch.object(c,'_run_once',side_effect=RuntimeError('fixture')):
                with self.assertRaises(RuntimeError):c.run('config')
            self.assertTrue(lock.exists())
            with patch.object(c,'LOCK_FILE',str(lock)),patch.object(c,'_run_once',return_value=0):self.assertEqual(c.run('config'),0)


if __name__=='__main__':unittest.main()
