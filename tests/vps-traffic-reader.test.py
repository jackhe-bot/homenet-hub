import importlib.util
import json
import pathlib
import unittest

script=pathlib.Path(__file__).resolve().parents[1]/'scripts/read-vps-user-traffic.py'
spec=importlib.util.spec_from_file_location('reader',script)
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class ReaderTest(unittest.TestCase):
    def test_credential_selection_never_uses_inbound_total_or_other_user(self):
        wanted='11111111-1111-4111-8111-111111111111'
        settings={'clients':[{'id':'other','email':'other'},{'id':wanted,'email':'main'}]}
        self.assertEqual(m.matching_client(settings,m.credential_hash(wanted))['email'],'main')
        with self.assertRaises(ValueError):m.matching_client(settings,m.credential_hash('absent'))
        with self.assertRaises(ValueError):m.matching_client({'clients':[{'id':wanted}]},m.credential_hash(wanted))

if __name__=='__main__':unittest.main()
