"""Destructive import is confined to a new internal network, never the configured origin."""
import re
import secrets
import time
from contextlib import ExitStack

# Runs in the disposable client. The command line contains no credentials or data.
CLIENT = r'''
import http.client, json, os, sys
raw = sys.stdin.buffer.read()
boundary = 'bsz-drill-boundary'
body = (b'--bsz-drill-boundary\r\nContent-Disposition: form-data; name="file"; filename="live.json"\r\n'
        b'Content-Type: application/json\r\n\r\n' + raw + b'\r\n--bsz-drill-boundary--\r\n')
headers = {'Authorization': 'Bearer ' + os.environ['ADMIN_TOKEN']}

def api(method, path, data=None):
    conn = http.client.HTTPConnection('app', 12700, timeout=600)
    hdr = headers.copy()
    if data:
        hdr['Content-Type'] = 'multipart/form-data; boundary=' + boundary
    conn.request(method, '/api/admin/' + path, data, hdr)
    resp = conn.getresponse()
    if resp.status != 200:
        raise SystemExit(1)
    result = json.loads(resp.read())
    conn.close()
    return result

if api('POST', 'import', body).get('success') is not True:
    raise SystemExit(1)
old, new = json.loads(raw), api('GET', 'export')
for table in ('sites', 'pages', 'site_daily', 'page_daily'):
    def canonical(row):
        # PFCOUNT may change cached bits in the DUMP; also check live keys outside the client.
        if table == 'sites' and row.get('uv_hll'):
            row['uv_hll'] = True
        return json.dumps(row, sort_keys=True)
    if sorted(map(canonical, old[table])) != sorted(map(canonical, new[table])):
        raise SystemExit(1)
'''


def restore(path, snap, backend, tz, run, require, postgres):
    network = 'bsz-drill-' + secrets.token_hex(12)
    token = secrets.token_hex(32)
    password = secrets.token_hex(32)
    with ExitStack() as cleanup:
        run(['docker', 'network', 'create', '--internal', network], timeout=30)
        cleanup.callback(run, ['docker', 'network', 'rm', network], timeout=30)
        common = ['docker', 'run', '--pull=never', '--log-driver=none', '--network', network]

        def start(alias, image, options, env):
            args = [*common, '-d', '--network-alias', alias, *options]
            for name in env:
                args.extend(['--env', name])
            cid = run([*args, image], env=env, timeout=60).strip().decode()
            require(re.fullmatch('[a-f0-9]{64}', cid), 'drill container ID')
            cleanup.callback(run, ['docker', 'rm', '-f', '-v', cid], timeout=60)
            return cid

        def wait(cid):
            for _ in range(60):
                state = run(['docker', 'inspect', '--format', '{{.State.Health.Status}}', cid], timeout=10)
                if state.strip() == b'healthy':
                    return
                time.sleep(2)
            require(False, 'drill startup')

        pg = start('pg', postgres, ['--tmpfs', '/var/lib/postgresql', '--health-interval=2s',
                   '--health-cmd=pg_isready -h 127.0.0.1 -U postgres'], {'POSTGRES_PASSWORD': password})
        cache = start('cache', 'valkey/valkey:9-alpine', ['--tmpfs', '/data'], {})
        wait(pg)
        with (path/'postgres.dump').open('rb') as f:
            run(['docker', 'exec', '-i', pg, 'pg_restore', '--exit-on-error', '--no-owner', '--no-privileges',
                 '-U', 'postgres', '-d', 'postgres'], stdin=f)

        def logs():
            return int(run(['docker', 'exec', pg, 'psql', '-XAt', '-U', 'postgres', '-c',
                            'SELECT count(*) FROM operation_logs']))

        before = logs()
        app = start('app', backend, ['--health-interval=2s'], {
            'DATABASE_URL': f'postgres://postgres:{password}@pg:5432/postgres',
            'VALKEY_URL': 'valkey://cache:6379', 'VALKEY_PREFIX': 'drill', 'ADMIN_TOKEN': token,
            'MAX_BODY_SIZE': str((path/'live.json').stat().st_size + 4096),
            'LOG_RETENTION_DAYS': '0', 'STATS_TZ': tz})
        wait(app)
        with (path/'live.json').open('rb') as f:
            run([*common, '--rm', '-i', '--env', 'ADMIN_TOKEN', 'python:3.13-alpine', 'python', '-c', CLIENT],
                stdin=f, env={'ADMIN_TOKEN': token})
        stored = run(['docker', 'exec', cache, 'valkey-cli', '--scan', '--pattern', 'drill:s:*:uv'])
        expected = {'drill:s:{' + site['site_key'] + '}:uv' for site in snap['sites'] if site.get('uv_hll')}
        require(set(stored.decode().splitlines()) == expected, 'drill live HLL keys')
        require(logs() >= before + 2, 'drill operation logs')
