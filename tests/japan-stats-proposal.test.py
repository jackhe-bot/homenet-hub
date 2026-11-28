import copy
import importlib.util
import pathlib
import unittest

script=pathlib.Path(__file__).resolve().parents[1]/'scripts/propose-japan-stats.py'
spec=importlib.util.spec_from_file_location('proposal',script)
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

class ProposalTest(unittest.TestCase):
    def test_only_statistics_fields_change_and_private_auth_settings_are_preserved(self):
        original={'log':{'loglevel':'warning'},'inbounds':[{'protocol':'vless','port':443,'settings':{'clients':[{'id':'keep-this-uuid','flow':'xtls-rprx-vision'}]},'streamSettings':{'realitySettings':{'privateKey':'keep-private-key','shortIds':['keep-short-id']}}}],'outbounds':[{'tag':'direct','protocol':'freedom'}]}
        before=copy.deepcopy(original);candidate=m.propose(original)
        self.assertEqual(original,before)
        self.assertEqual(candidate['outbounds'],original['outbounds'])
        self.assertEqual(candidate['inbounds'][0]['streamSettings'],original['inbounds'][0]['streamSettings'])
        self.assertEqual(candidate['inbounds'][0]['settings']['clients'][0],{'id':'keep-this-uuid','flow':'xtls-rprx-vision','email':'homenet-main'})
        self.assertEqual(candidate['inbounds'][1]['listen'],'127.0.0.1')
        self.assertEqual(candidate['api']['services'],['StatsService'])
        with self.assertRaises(ValueError):m.propose(candidate)

if __name__=='__main__':unittest.main()
