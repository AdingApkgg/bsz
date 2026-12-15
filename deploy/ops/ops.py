"""Host-only Compose maintenance. No daemon, shell interpolation or default jobs."""
import argparse
import base64
import binascii
import datetime as dt
import fcntl
import hashlib
import http.client
import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

DEPLOY = Path(__file__).resolve().parents[1]
IMAGES = {'busuanzi': 'ghcr.io/adingapkgg/bsz', 'web': 'ghcr.io/adingapkgg/bsz-web'}
PG = 'postgres:19-alpine'
DIGEST = r'sha256:[a-f0-9]{64}'
FILES = ('live.json', 'postgres.dump')


class Failure(Exception):
    """Only fixed, non-sensitive labels may reach the console."""


def require(condition, label):
    if not condition:
        raise Failure(label)


def run(args, *, out=None, stdin=None, env=None, timeout=1800):
    # Never echo commands, docker inspect output, CLI errors, or response bodies.
    result = subprocess.run(args, check=False, cwd=DEPLOY, stdout=out or subprocess.PIPE,
                            stderr=subprocess.DEVNULL, stdin=stdin or subprocess.DEVNULL,
                            timeout=timeout, env={**os.environ, **(env or {})})
    require(result.returncode == 0, 'external command failed')
    return result.stdout


def endpoint(url):
    u = urlsplit(url)
    require(u.hostname and not u.username and not u.password and not u.fragment and
            (u.scheme == 'https' or (u.scheme == 'http' and u.hostname in ('127.0.0.1', '::1'))),
            'HTTPS or loopback required')
    return u


def request(url, *, token=None, body=None, timeout=10, limit=2**20):
    # Direct connections only: no redirects, proxy env, .netrc, or debug logging.
    u = endpoint(url)
    cls = http.client.HTTPSConnection if u.scheme == 'https' else http.client.HTTPConnection
    conn = cls(u.hostname, u.port, timeout=timeout)
    headers = {'User-Agent': 'bsz-ops'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    if body is not None:
        headers['Content-Type'] = 'application/json'
        body = json.dumps(body).encode()
    try:
        conn.request('POST' if body else 'GET', (u.path or '/') + ('?' + u.query if u.query else ''),
                     body=body, headers=headers)
        resp = conn.getresponse()
        data = resp.read(limit + 1)
        require(len(data) <= limit, 'response too large')
        return resp.status, {k.lower(): v for k, v in resp.getheaders()}, data
    finally:
        conn.close()


def save(path, obj):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(json.dumps(obj, sort_keys=True).encode())
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, path)


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def snapshot(raw):
    try:
        s = json.loads(raw)
        require(s['format'] == 'busuanzi-rs' and s['version'] == 3 and
                dt.datetime.fromisoformat(s['exported_at']).tzinfo, 'snapshot format')
        sites, pages = set(), set()
        for table in ('sites', 'pages', 'site_daily', 'page_daily'):
            require(isinstance(s[table], list), 'snapshot table')
            keys = set()
            for row in s[table]:
                site = row['site_key']
                require(re.fullmatch(r'[a-zA-Z0-9._:\[\]-]{1,253}', site), 'site key')
                key = [site]
                require(type(row['pv']) is int and 0 <= row['pv'] < 2**63, 'snapshot PV')
                if table == 'sites':
                    sites.add(site)
                    base = row['uv_base']
                    require(type(base) is int and -2**63 <= base < 2**63, 'snapshot UV')
                    if 'uv_hll' in row:
                        require(base64.b64decode(row['uv_hll'], validate=True), 'snapshot HLL')
                    else:
                        require(base >= 0, 'missing HLL')
                if table == 'pages':
                    require(site in sites and row['path'].startswith('/') and '\x00' not in row['path']
                            and row['page_key'] == site + ':' + row['path'], 'snapshot page')
                    pages.add((site, row['page_key']))
                if table.startswith('page'):
                    require(isinstance(row['page_key'], str), 'page key')
                    key.append(row['page_key'])
                if table.endswith('daily'):
                    require(site in sites and (table != 'page_daily' or tuple(key) in pages), 'orphan daily row')
                    key.append(dt.date.fromisoformat(row['day']))
                if table == 'site_daily':
                    require(type(row['uv']) is int and 0 <= row['uv'] < 2**63, 'daily UV')
                require(tuple(key) not in keys, 'duplicate row')
                keys.add(tuple(key))
        return s
    except (AttributeError, TypeError, ValueError, KeyError, binascii.Error) as exc:
        raise Failure('invalid live snapshot') from exc


def verify(path):
    manifest = json.loads((path/'manifest.json').read_bytes())
    require(manifest['version'] == 1 and set(manifest['sha256']) == set(FILES), 'manifest format')
    for name in FILES:
        require(not (path/name).is_symlink() and digest(path/name) == manifest['sha256'][name],
                'checksum mismatch')
    s = snapshot((path/'live.json').read_bytes())
    # Use the same major version without needing access to a running stack.
    for mode in (['--list'], ['--exit-on-error', '--file=/dev/null']):
        with (path/'postgres.dump').open('rb') as f:
            result = run(['docker', 'run', '--pull=never', '--rm', '-i', '--network=none',
                          '--log-driver=none', PG, 'pg_restore', *mode], stdin=f)
        if '--list' in mode:
            require(b' TABLE DATA public operation_logs ' in result, 'operation_logs missing')
    return s


def version(tag):
    require(re.fullmatch(r'v?(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}', tag), 'stable tag required')
    return tuple(map(int, tag.removeprefix('v').split('.')))


def split_pin(service, ref):
    repo, sep, info = ref.partition(':')
    tag, marker, sha = info.partition('@')
    require(sep and repo == IMAGES[service] and (not marker or re.fullmatch(DIGEST, sha)), 'unexpected image')
    version(tag)
    return tag, sha


def resolve(tag):
    version(tag)
    pair = {}
    for service, repo in IMAGES.items():
        ref = repo + ':' + tag
        manifest = run(['docker', 'buildx', 'imagetools', 'inspect', ref], timeout=60)
        sha = re.search(r'^Digest:\s+(' + DIGEST + r')\s*$', manifest.decode(), re.MULTILINE)
        if sha is None:
            raise Failure('GHCR manifest unavailable')
        pair[service] = ref + '@' + sha[1]
    return pair


def overlay(pair):
    return {'services': {name: {'image': ref} for name, ref in pair.items()}}


class Ops:
    def __init__(self, cfg):
        require(cfg.get('enabled') is True, 'disabled')
        self.cfg = cfg
        self.state = Path(cfg['state'])
        require(self.state.is_absolute() and not self.state.resolve().is_relative_to(DEPLOY.parent),
                'use private state outside repository')
        self.state.mkdir(mode=0o700, exist_ok=True)
        private(self.state)
        self.base = cfg.get('origin', 'http://127.0.0.1:8873').rstrip('/')
        origin = endpoint(self.base)
        require(not origin.path and not origin.query, 'expected origin')
        self.pins = self.state/'pins.json'
        self.pending = self.state/'pending.json'

    def compose(self, *args, pins=None, **kw):
        files = ['-f', 'docker-compose.yml']
        if pins or self.pins.exists():
            files.extend(['-f', str(pins or self.pins)])
        return run(['docker', 'compose', *files, *args], **kw)

    def get(self, route):
        token = None
        if route.startswith('/api/admin/'):
            token = self.cfg.get('admin_token')
            require(token, 'admin token required')
        large = route.endswith('/export')
        code, _, body = request(self.base + route, token=token, timeout=300 if large else 10,
                                limit=self.cfg.get('max_export_bytes', 104857600) if large else 2**20)
        require(code == 200, 'HTTP ' + str(code))
        return body

    def event(self, name, failed, *, immediate=False):
        path = self.state/('event-' + name + '.json')
        rec = json.loads(path.read_bytes()) if path.exists() else {}
        rec['count'] = rec.get('count', 0) + 1 if failed else 0
        active = failed and (immediate or rec['count'] >= 2)
        if failed:
            print('bsz:', name, 'failed', file=sys.stderr)
        channels = {}
        message = 'bsz: ' + name + (' failed' if failed else ' recovered')
        if self.cfg.get('webhook'):
            channels['webhook'] = (self.cfg['webhook'], {'text': message})
        if self.cfg.get('telegram_token'):
            channels['telegram'] = ('https://api.telegram.org/bot' + self.cfg['telegram_token'] + '/sendMessage',
                                    {'text': message, 'chat_id': self.cfg.get('telegram_chat')})
        delivered = True
        for channel, (url, payload) in channels.items():
            if bool(rec.get(channel)) == active:
                continue
            try:
                code, _, data = request(url, body=payload)
                require(200 <= code < 300 and (channel != 'telegram' or json.loads(data)['ok'] is True),
                        'notification rejected')
                rec[channel] = active
            except (Failure, OSError, ValueError, TypeError, KeyError, http.client.HTTPException):
                print('bsz:', channel, 'delivery failed', file=sys.stderr)
                delivered = False
        save(path, rec)
        return delivered

    def upload(self, path):
        bucket = self.cfg['s3'].rstrip('/')
        require(re.fullmatch(r's3://[a-zA-Z0-9._/-]+', bucket), 'invalid S3 destination')
        args = ['aws', 's3', 'cp', '--only-show-errors']
        if self.cfg.get('s3_endpoint'):
            u = endpoint(self.cfg['s3_endpoint'])
            require(not u.path.strip('/') and not u.query, 'invalid S3 endpoint')
            args.extend(['--endpoint-url', self.cfg['s3_endpoint']])
        with tempfile.TemporaryDirectory(dir=self.state) as tmp:
            for name in (*FILES, 'manifest.json'):
                src = path/name
                remote = f'{bucket}/{path.name}/{name}'
                run([*args, str(src), remote])
                copy = Path(tmp)/name
                run([*args, remote, str(copy)])
                require(digest(src) == digest(copy), 'S3 readback mismatch')

    def backup(self):
        try:
            root = self.state/'backups'
            root.mkdir(mode=0o700, exist_ok=True)
            now = dt.datetime.now(dt.UTC)
            dest = root/(now.strftime('%Y%m%dT%H%M%SZ-') + secrets.token_hex(6))
            with tempfile.TemporaryDirectory(prefix='.partial-', dir=root) as tmp:
                stage = Path(tmp)
                raw = self.get('/api/admin/export')
                s = snapshot(raw)
                (stage/'live.json').write_bytes(raw)
                with (stage/'postgres.dump').open('wb') as out:
                    self.compose('exec', '-T', 'postgres', 'sh', '-ec',
                                 'exec pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"', out=out)
                save(stage/'manifest.json', {'version': 1, 'started': now.isoformat(),
                     'exported_at': s['exported_at'], 'sha256': {name: digest(stage/name) for name in FILES}})
                verify(stage)
                stage.rename(dest)
            print('local backup:', dest.name)
            if self.cfg.get('s3'):
                self.upload(dest)
            save(self.state/'last-backup.json', {'time': time.time(), 'id': dest.name})
        except Exception:
            self.event('backup', True, immediate=True)
            raise
        require(self.event('backup', False), 'notification failed')
        return dest

    def ready(self):
        raw = self.get('/ready').strip()
        # The public probe is an empty 200. A landing-page fallback is not readiness.
        require(raw in (b'', b'ok', b'ready'), 'not ready')

    def status(self):
        payload = json.loads(self.get('/api/admin/status'))
        data = payload.get('data')
        require(payload.get('success') is True and isinstance(data, dict) and
                data.get('postgres') is True and data.get('valkey') is True and
                data.get('origin_degraded') is False and data.get('buffering') is False,
                'admin unhealthy')
        age = data['oldest_dirty_secs']
        require(age is None or 0 <= age <= self.cfg.get('max_dirty_secs', 120), 'flush backlog')
        return data.get('traffic', {}).get('anomalous', False)

    def dash(self):
        code, headers, _ = request(self.base + '/dash')
        require(code == 308 and headers.get('location') in ('/dash/', self.base + '/dash/'), 'dash redirect')
        require(b'/dash/assets/' in self.get('/dash/'), 'dash assets missing')

    def health(self):
        self.ready()
        self.status()
        self.dash()

    def monitor(self):
        ok = True
        for name, probe in [('ready', self.ready), ('status', self.status), ('dash-http', self.dash)]:
            try:
                result = probe()
                if name == 'status':
                    ok = self.event('traffic', result, immediate=True) and not result and ok
                failed = False
            except (Failure, OSError, ValueError, TypeError, KeyError, AttributeError, http.client.HTTPException):
                failed = True
            ok = self.event(name, failed) and not failed and ok
        if self.pending.exists() or (self.state/'event-upgrade.json').exists():
            pending = self.pending.exists()
            ok = self.event('upgrade', pending, immediate=True) and not pending and ok
        if self.cfg.get('max_backup_hours'):
            marker = self.state/'last-backup.json'
            try:
                age = time.time() - json.loads(marker.read_bytes())['time']
                stale = not (0 <= age <= self.cfg['max_backup_hours'] * 3600)
            except (OSError, ValueError, KeyError):
                stale = True
            ok = self.event('backup-stale', stale) and not stale and ok
        return ok

    def running(self, pins=None):
        pair = {}
        source = pins or self.pins
        expected = json.loads(source.read_bytes())['services'] if source.exists() else {}
        for name, repo in IMAGES.items():
            cid = self.compose('ps', '-q', name, pins=pins).strip().decode()
            require(re.fullmatch('[a-f0-9]{12,64}', cid), 'one running container required')
            info = run(['docker', 'inspect', '--format', '{{.Config.Image}} {{.Image}} {{.State.Running}}', cid])
            ref, image, running = info.decode().split()
            if expected:
                # Engines may canonicalize tag@digest to just repo@digest.
                pinned = expected[name]['image']
                _, wanted = split_pin(name, pinned)
                require(wanted and ref in (pinned, repo + '@' + wanted), 'running image drift')
                ref = pinned
            tag, sha = split_pin(name, ref)
            digests = json.loads(run(['docker', 'image', 'inspect', '--format', '{{json .RepoDigests}}', image]))
            options = [d.split('@')[1] for d in digests if d.startswith(repo + '@')]
            if not sha:
                require(len(options) == 1, 'ambiguous local digest')
                sha = options[0]
            require(running == 'true' and sha in options and re.fullmatch(DIGEST, sha), 'image identity')
            pair[name] = repo + ':' + tag + '@' + sha
        require(len({split_pin(k, v)[0] for k, v in pair.items()}) == 1, 'mismatched running pair')
        return pair

    def check(self):
        code, _, raw = request('https://api.github.com/repos/AdingApkgg/bsz/releases/latest')
        require(code == 200, 'release lookup failed')
        tag = json.loads(raw)['tag_name']
        pair = resolve(tag)
        print('GHCR:', *pair.values())
        old = self.running()
        current = split_pin('busuanzi', old['busuanzi'])[0]
        print('running:', current, 'newer available:', version(tag) > version(current))

    def upgrade(self, tag, confirm):
        require(confirm and self.cfg.get('allow_upgrade') is True, 'upgrade disabled or not confirmed')
        require(not self.pending.exists(), 'pending upgrade: manual recovery required')
        target = resolve(tag)
        old = self.running()
        require(version(tag) > version(split_pin('busuanzi', old['busuanzi'])[0]), 'upgrade only')
        self.health()
        dest = self.backup()
        for service, ref in target.items():
            run(['docker', 'pull', IMAGES[service] + '@' + split_pin(service, ref)[1]])
        require(self.running() == old, 'running pair changed')
        history = self.state/dest.name
        history.mkdir(mode=0o700)
        save(history/'previous.json', overlay(old))
        save(history/'target.json', overlay(target))
        save(self.pending, {'id': dest.name})
        try:
            self.compose('up', '-d', '--no-deps', '--no-build', '--pull', 'never', '--wait',
                         '--wait-timeout', '180', 'busuanzi', 'web', pins=history/'target.json', timeout=240)
            require(self.running(history/'target.json') == target, 'unexpected running images')
            self.health()
            save(self.pins, overlay(target))
            self.pending.unlink()
        except Exception:  # noqa: BLE001 - mask subprocess details, keep recovery journal
            self.event('upgrade', True, immediate=True)
            raise Failure('upgrade interrupted: see pending.json; check database before rollback') from None
        require(self.event('upgrade', False), 'notification failed')

    def drill(self, path):
        from drill import restore
        snap = verify(path)
        ref = self.cfg['drill_backend']
        require(split_pin('busuanzi', ref)[1], 'pinned drill image required')
        restore(path, snap, ref, self.cfg.get('stats_tz', '+08:00'), run, require, PG)


def private(path):
    stat = path.stat()
    require(not path.is_symlink() and stat.st_uid == os.getuid() and not stat.st_mode & 0o077,
            'private, owner-only config and state required')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('config', type=Path)
    sub = parser.add_subparsers(dest='action', required=True)
    for name in ('backup', 'monitor', 'check', 'health', 'verify', 'drill', 'upgrade'):
        cmd = sub.add_parser(name)
        if name in ('verify', 'drill'):
            cmd.add_argument('directory', type=Path)
        if name == 'upgrade':
            cmd.add_argument('tag')
            cmd.add_argument('--confirm-writes-paused', action='store_true')
    a = parser.parse_args(argv)
    prev = os.umask(0o077)
    try:
        private(a.config)
        ops = Ops(json.loads(a.config.read_bytes()))
        with (ops.state/'lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if a.action == 'verify':
                verify(a.directory)
            elif a.action == 'drill':
                ops.drill(a.directory)
            elif a.action == 'upgrade':
                ops.upgrade(a.tag, a.confirm_writes_paused)
            elif getattr(ops, a.action)() is False:
                return 1
        print('bsz:', a.action, 'OK')
        return 0
    except Failure as exc:
        print('bsz:', a.action, str(exc), file=sys.stderr)
    except BlockingIOError:
        print('bsz: busy; retry later', file=sys.stderr)
    except Exception as exc:  # noqa: BLE001 - never print secrets from exception messages
        print('bsz:', a.action, 'failed:', type(exc).__name__, file=sys.stderr)
    finally:
        os.umask(prev)
    return 1


if __name__ == '__main__':
    sys.exit(main())
