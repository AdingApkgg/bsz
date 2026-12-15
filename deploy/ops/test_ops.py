"""Offline only: block network and subprocesses even if a mock is missed."""
import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import ops

SNAP = {'format': 'busuanzi-rs', 'version': 3, 'exported_at': '2026-01-01T00:00:00Z',
        'sites': [{'site_key': 'a', 'pv': 1, 'uv_base': -1, 'uv_hll': 'YWJj'}],
        'pages': [], 'site_daily': [], 'page_daily': []}
DUMP = b'PGDMP-private'
TOC = b'1; 0 1 TABLE DATA public operation_logs bsz\n'
SECRET = 'never-print-this'
DIGEST = 'sha256:' + 'a'*64


class Offline(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.cfg = {'enabled': True, 'state': str(self.home), 'admin_token': SECRET}
        self.file = self.home/'test.json'
        self.file.write_text(json.dumps(self.cfg))
        self.file.chmod(0o600)
        self.enterContext(patch('subprocess.run', side_effect=AssertionError('external process')))
        self.enterContext(patch('socket.getaddrinfo', side_effect=AssertionError('network')))
        self.http = self.enterContext(patch('ops.request', side_effect=self.fake_http))
        self.run_cmd = self.enterContext(patch('ops.run', side_effect=self.fake_run))
        self.ops = ops.Ops(self.cfg)

    @staticmethod
    def fake_http(url, **kw):
        if url.endswith('/export'):
            return 200, {}, json.dumps(SNAP).encode()
        if url.endswith('/ready'):
            return 200, {}, b''
        if url.endswith('/status'):
            return 200, {}, b'{"success":true,"data":{"postgres":true,"valkey":true,"origin_degraded":false,"buffering":false,"oldest_dirty_secs":null}}'
        if url.endswith('/dash'):
            return 308, {'location':'/dash/'}, b''
        if url.endswith('/dash/'):
            return 200, {}, b'<script src="/dash/assets/main.js"></script>'
        if 'telegram.org' in url or 'hooks.invalid' in url:
            return 200, {}, b'{"ok":true}'
        raise AssertionError('unexpected HTTP')

    @staticmethod
    def fake_run(args, **kw):
        if any('pg_dump' in a for a in args):
            kw['out'].write(DUMP)
            return b''
        if 'pg_restore' in args:
            return TOC
        if 'imagetools' in args:
            return f'Digest: {DIGEST}\n'.encode()
        raise AssertionError('unexpected subprocess')

    def test_traffic_spike(self):
        self.cfg['webhook'] = 'https://hooks.invalid/'+SECRET
        def spike(url, **kw):
            if url.endswith('/status'):
                code, headers, raw = self.fake_http(url, **kw)
                value = json.loads(raw)
                value['data']['traffic'] = {'anomalous': True}
                return code, headers, json.dumps(value).encode()
            return self.fake_http(url, **kw)
        self.http.side_effect = spike
        self.assertFalse(self.ops.monitor())
        self.assertFalse(self.ops.monitor())
        self.assertTrue(any('traffic' in str(c.kwargs.get('body')) for c in self.http.call_args_list))

    def test_disabled_and_private(self):
        self.file.write_text('{}')
        self.assertNotEqual(ops.main([str(self.file), 'backup']), 0)
        self.file.write_text(json.dumps(self.cfg))
        self.file.chmod(0o644)
        self.assertNotEqual(ops.main([str(self.file), 'backup']), 0)
        self.http.assert_not_called()
        self.run_cmd.assert_not_called()

    def test_backup_reverify_and_tampering(self):
        path = self.ops.backup()
        self.assertEqual((path/'postgres.dump').read_bytes(), DUMP)
        self.assertEqual(ops.verify(path), SNAP)
        self.assertNotIn(SECRET, (path/'manifest.json').read_text())
        (path/'live.json').write_text('{}')
        with self.assertRaises(ops.Failure):
            ops.verify(path)

    def test_missing_logs_or_hll_never_published(self):
        self.run_cmd.side_effect = lambda args, **kw: b'' if 'pg_restore' in args else self.fake_run(args, **kw)
        with self.assertRaises(ops.Failure):
            self.ops.backup()
        self.assertFalse(list(self.home.glob('backups/*/manifest.json')))
        for hll in (None, 'not-base64', ''):
            bad = dict(SNAP, sites=[dict(SNAP['sites'][0], uv_hll=hll)])
            with self.assertRaises(ops.Failure):
                ops.snapshot(json.dumps(bad).encode())

    def test_s3_roundtrip_manifest_last_and_failure_local_preserved(self):
        self.cfg['s3'] = 's3://private/site'
        objects = {}
        def aws(args, **kw):
            if args[0] != 'aws':
                return self.fake_run(args, **kw)
            src, dst = args[-2:]
            if src.startswith('s3:'):
                Path(dst).write_bytes(b'corrupt')
            else:
                objects[dst] = Path(src).read_bytes()
        self.run_cmd.side_effect = aws
        with self.assertRaises(ops.Failure):
            self.ops.backup()
        self.assertFalse(any(k.endswith('manifest.json') for k in objects))
        self.assertEqual(len(list(self.home.glob('backups/*/manifest.json'))), 1)

    def test_no_leaks_and_backup_failure_alert(self):
        self.cfg['webhook'] = 'https://hooks.invalid/'+SECRET
        self.file.write_text(json.dumps(self.cfg))
        self.run_cmd.side_effect = RuntimeError(SECRET)
        logs = io.StringIO()
        with contextlib.redirect_stderr(logs), contextlib.redirect_stdout(logs):
            self.assertNotEqual(ops.main([str(self.file),'backup']), 0)
        self.assertNotIn(SECRET, logs.getvalue())
        payload = str(self.http.call_args.kwargs['body'])
        self.assertIn('backup', payload)
        self.assertNotIn(SECRET, payload)

    def test_debounce_and_recovery_per_channel(self):
        self.cfg.update(webhook='https://hooks.invalid/'+SECRET, telegram_token=SECRET, telegram_chat='123')
        for _ in range(4):
            self.ops.event('ready', True)
        self.assertEqual(self.http.call_count, 2)
        self.ops.event('ready', False)
        self.ops.event('ready', False)
        self.assertEqual(self.http.call_count, 4)
        self.assertIn('recovered', str(self.http.call_args.kwargs['body']))

    def test_health_rejects_spa_and_http_failure(self):
        self.assertTrue(self.ops.monitor())
        for code, data in [(200,b'<html>'), (503,b'{"ready":true}'), (200,b'{"ready":false}')]:
            self.http.return_value = (code, {}, data)
            self.http.side_effect = None
            self.assertFalse(self.ops.monitor())

    def test_status_detects_broken_dependencies_and_dirty_age(self):
        for field, value in [('postgres', False), ('valkey', False), ('origin_degraded', True),
                             ('buffering', True), ('oldest_dirty_secs', 121)]:
            payload = json.loads(self.fake_http('/status')[2])
            payload['data'][field] = value
            self.http.side_effect = None
            self.http.return_value = (200, {}, json.dumps(payload).encode())
            with self.assertRaises(ops.Failure):
                self.ops.status()

    def test_disabled_upgrade_and_downgrade_no_mutation(self):
        self.cfg['allow_upgrade'] = True
        old = ops.resolve('v1.0.0')
        with patch.object(self.ops, 'running', return_value=old):
            for tag, confirm in [('v1.0.1', False), ('v1.0.0', True), ('0.9.0', True)]:
                with self.assertRaises(ops.Failure):
                    self.ops.upgrade(tag, confirm)
        self.http.assert_not_called()
        self.assertFalse(any('up' in c.args[0] for c in self.run_cmd.call_args_list))

    def test_pair_and_guard(self):
        for invalid in ['latest','v1','1.0.0-rc.1','v1.2.3;bad','v1.02.3']:
            with self.assertRaises(ops.Failure):
                ops.version(invalid)
        pair = ops.resolve('v1.2.3')
        self.assertEqual(pair, {'busuanzi':f'ghcr.io/adingapkgg/bsz:v1.2.3@{DIGEST}',
                                'web':f'ghcr.io/adingapkgg/bsz-web:v1.2.3@{DIGEST}'})
        with self.assertRaises(ops.Failure):
            self.ops.upgrade('v1.2.3', True)
        self.assertFalse(any('up' in c.args[0] for c in self.run_cmd.call_args_list))

    def test_upgrade_stops_on_backup_or_bad_dash(self):
        self.cfg['allow_upgrade'] = True
        old = ops.resolve('v1.0.0')
        with (patch.object(self.ops, 'running', return_value=old),
              patch.object(self.ops, 'backup', side_effect=ops.Failure('backup')),
              self.assertRaises(ops.Failure)):
            self.ops.upgrade('v1.2.3',True)
        self.assertFalse(any('up' in c.args[0] for c in self.run_cmd.call_args_list))
        self.http.side_effect = lambda url, **kw: (200,{},b'<html>landing') if url.endswith('/dash/') else self.fake_http(url,**kw)
        with self.assertRaises(ops.Failure):
            self.ops.health()

    def test_normalized_digest_only_container_name_requires_matching_overlay(self):
        pair = ops.resolve('v1.2.3')
        ops.save(self.ops.pins, ops.overlay(pair))
        def docker(args, **kw):
            if 'ps' in args:
                return (('a' if args[-1] == 'web' else 'b') * 64).encode()
            repo = ops.IMAGES['web' if args[-1][-1] == 'a' else 'busuanzi']
            if 'image' in args:
                return json.dumps([repo+'@'+DIGEST]).encode()
            return (repo+'@'+DIGEST+' '+args[-1]+' true').encode()
        self.run_cmd.side_effect = docker
        self.assertEqual(self.ops.running(), pair)
        pair['web'] = pair['web'].replace(DIGEST, 'sha256:' + 'd'*64)
        ops.save(self.ops.pins, ops.overlay(pair))
        with self.assertRaises(ops.Failure):
            self.ops.running()

    def test_upgrade_journal_blocks_retry_after_bad_pair(self):
        self.cfg['allow_upgrade'] = True
        old = ops.resolve('v1.0.0')
        self.run_cmd.side_effect = lambda args, **kw: b'' if 'pull' in args or 'up' in args else self.fake_run(args, **kw)
        with patch.object(self.ops, 'running', return_value=old):
            with self.assertRaisesRegex(ops.Failure, 'pending'):
                self.ops.upgrade('v1.2.3', True)
            with self.assertRaisesRegex(ops.Failure, 'pending'):
                self.ops.upgrade('v1.2.3', True)
        self.assertFalse(self.ops.pins.exists())
        history = self.home/json.loads(self.ops.pending.read_bytes())['id']
        self.assertEqual(json.loads((history/'previous.json').read_bytes()), ops.overlay(old))
        calls = [c.args[0] for c in self.run_cmd.call_args_list if 'up' in c.args[0]]
        self.assertEqual(len(calls), 1)
        self.assertTrue({'--no-deps', '--no-build', 'never', '--wait', 'busuanzi', 'web'} <= set(calls[0]))

    def test_upgrade_commits_pins_only_after_probes(self):
        self.cfg['allow_upgrade'] = True
        old, new = ops.resolve('v1.0.0'), ops.resolve('v1.2.3')
        self.run_cmd.side_effect = lambda args, **kw: b'' if 'pull' in args or 'up' in args else self.fake_run(args, **kw)
        with patch.object(self.ops, 'running', side_effect=[old, old, new]):
            self.ops.upgrade('v1.2.3', True)
        self.assertEqual(json.loads(self.ops.pins.read_bytes()), ops.overlay(new))
        self.assertFalse(self.ops.pending.exists())
        self.assertEqual(len([c for c in self.http.call_args_list if c.args[0].endswith('/dash/')]), 2)

    def test_reject_orphan_daily(self):
        bad = dict(SNAP, site_daily=[{'site_key':'other', 'pv':1, 'uv':1, 'day':'2026-01-01'}])
        with self.assertRaises(ops.Failure):
            ops.snapshot(json.dumps(bad).encode())

    def test_bad_channel_does_not_spam_healthy_channel(self):
        self.cfg.update(webhook='https://hooks.invalid', telegram_token=SECRET, telegram_chat='123')
        self.http.side_effect = lambda url, **kw: (503, {}, b'') if 'telegram' in url else self.fake_http(url, **kw)
        for _ in range(3):
            self.assertFalse(self.ops.event('backup', True, immediate=True))
        self.assertEqual(len([c for c in self.http.call_args_list if 'hooks' in c.args[0]]), 1)

    def test_drill_success_cleans_only_created_resources(self):
        path = self.ops.backup()
        self.cfg['drill_backend'] = ops.resolve('v1.0.0')['busuanzi']
        ids = ['a'*64, 'b'*64, 'c'*64]
        started, logs = iter(ids), iter([b'12', b'14'])
        def docker(args, **kw):
            if '--list' in args:
                return TOC
            if '-d' in args and 'run' in args:
                return next(started).encode()
            if 'inspect' in args:
                return b'healthy'
            if 'psql' in args:
                return next(logs)
            if '--scan' in args:
                return b'drill:s:{a}:uv\n'
            if 'python' in args:
                compile(args[-1], 'client', 'exec')
                self.assertNotEqual(kw['env']['ADMIN_TOKEN'], SECRET)
            return b''
        self.run_cmd.side_effect = docker
        self.ops.drill(path)
        removed = [c.args[0][-1] for c in self.run_cmd.call_args_list if c.args[0][:2] == ['docker', 'rm']]
        self.assertEqual(removed, ids[::-1])

    def test_drill_no_ports_mounts_or_prod_compose(self):
        path = self.ops.backup()
        self.run_cmd.reset_mock()
        self.cfg['drill_backend'] = ops.resolve('v1.0.0')['busuanzi']
        self.run_cmd.side_effect = lambda args, **kw: TOC if 'pg_restore' in args else b'bad-id'
        with self.assertRaises(ops.Failure):
            self.ops.drill(path)
        calls = [c.args[0] for c in self.run_cmd.call_args_list]
        self.assertTrue(any('--internal' in a for a in calls))
        self.assertTrue(any('rm' in a and 'network' in a for a in calls))
        for a in calls:
            self.assertFalse({'-p','--publish','--volume','-v','compose'} & set(a))
            self.assertNotIn(SECRET, str(a))


if __name__ == '__main__':
    unittest.main()
