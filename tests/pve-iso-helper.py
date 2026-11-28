from importlib.machinery import SourceFileLoader
import importlib.util, pathlib, tempfile, json, unittest, os
from unittest.mock import patch
spec=importlib.util.spec_from_loader('rename',SourceFileLoader('rename',str(pathlib.Path(__file__).resolve().parents[1] / 'scripts/pve-iso-rename.py')));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
with tempfile.TemporaryDirectory(prefix='homenet-iso-test-') as d:
 root=pathlib.Path(d);source=root/'old.iso';source.write_bytes(b'test ISO contents');oldstat=source.stat()
 def runner(args):return json.dumps({'content':'iso'}) if args[0]=='pvesh' else str(root/args[-1].split('/')[-1])
 with patch.object(m,'run',runner),patch.object(pathlib.Path,'glob',return_value=[]):
  r=m.rename_iso({'storage':'local','volid':'local:iso/old.iso','filename':'new.iso'})
  assert r['ok'] and (root/'new.iso').read_bytes()==b'test ISO contents' and (root/'new.iso').stat().st_ino==oldstat.st_ino
  for filename in ['../bad.iso','x.txt','bad;name.iso','new.iso']:
   try:m.rename_iso({'storage':'local','volid':'local:iso/new.iso','filename':filename})
   except (ValueError,FileExistsError):pass
   else:raise AssertionError(filename)
  os.symlink(root/'new.iso',root/'link.iso')
  try:m.rename_iso({'storage':'local','volid':'local:iso/link.iso','filename':'no.iso'})
  except ValueError:pass
  else:raise AssertionError('symlink')
 ref=root/'100.conf';ref.write_text('ide2: local:iso/new.iso,media=cdrom')
 with patch.object(m,'run',runner),patch.object(pathlib.Path,'glob',return_value=[ref]):
  try:m.rename_iso({'storage':'local','volid':'local:iso/new.iso','filename':'blocked.iso'})
  except ValueError:pass
  else:raise AssertionError('VM reference')
 print('PASS: atomic identity/contents, invalid names, no-overwrite, symlink rejection, VM reference refusal')
