"""Build both private Chrome channels from committed sources. Never open Chrome."""
import argparse
import base64
import hashlib
import io
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[2]
RELEASES = ROOT / 'releases/chrome'
STABLE = ROOT / 'browsers/chrome/build'
CHANNELS = {
    'store': ('ofmhmmhipihfilncknbacapjhdfhjnhn', 'pontix_chrome', 'store-production'),
    'reader': ('odbdniaogfjdkaalmomnjmlnpphhcnad', 'pontix_chrome_reader_test', 'reader-test'),
}
PROD = 'app.2000nl.app'
STAGE = 'staging-2000.dilum.io'
HOST_FILES = {'manifest.json', 'security.js', 'platformClient.js', 'html/readingPremium.js'}
SESSION_KEYS = ('pontix2000nlConnectSession', 'pontix2000nlPendingConnect')


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def regular(path):
    require(path == path.resolve(), f'Unexpected link in {path}')
    return path


def files(folder):
    require(regular(folder).is_dir(), f'Missing directory {folder}')
    result = {}
    for path in sorted(folder.rglob('*')):
        require(not path.is_symlink(), f'Unexpected link {path}')
        if not path.is_dir():
            require(path.is_file(), f'Unexpected entry {path}')
            result[path.relative_to(folder).as_posix()] = path.read_bytes()
    return result


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def build(tmp):
    # Ignored local files (including .env and pre-existing builds) cannot enter a release.
    inputs = ['src', 'build-reader.cjs']
    revision = git('rev-parse', 'HEAD').decode().strip()
    require(not git('status', '--porcelain', '--', *inputs, 'browsers/chrome/release.py'),
            'Commit changes to the Chrome build inputs before cutting a release')
    with zipfile.ZipFile(io.BytesIO(git('archive', '--format=zip', revision, '--', *inputs))) as snapshot:
        snapshot.extractall(tmp)
    version = json.loads((tmp / 'src/reader/identity.json').read_bytes())['version']
    require(re.fullmatch(r'\d+(?:\.\d+){2,3}', version), 'Invalid Chrome version')
    bundles = {}
    for channel in CHANNELS:
        args = ['--store'] if channel == 'store' else []
        subprocess.run(['node', 'build-reader.cjs', *args], cwd=tmp, check=True, stdout=subprocess.DEVNULL)
        bundles[channel] = files(tmp / '.build' / ('reader-store' if args else 'reader'))
    return revision, version, bundles


def staging(bundle):
    # Workers and pending PKCE state must stay separate even with the same Chrome ID.
    worker = json.loads(bundle['manifest.json'])['background']['service_worker']
    staged = worker.replace('reader-worker-', 'reader-staging-worker-')
    out = {}
    for name, data in bundle.items():
        data = data.replace(PROD.encode(), STAGE.encode())
        for key in SESSION_KEYS:
            data = data.replace(key.encode(), key.replace('2000nl', '2000nlStaging').encode())
        if name == 'manifest.json':
            data = data.replace(worker.encode(), staged.encode())
        out[staged if name == worker else name] = data
    return out


def validate(bundle, channel, version, env):
    ext_id, client, _ = CHANNELS[channel]
    prod = env == 'production'
    host, forbidden = (PROD, STAGE) if prod else (STAGE, PROD)
    m = json.loads(bundle['manifest.json'])
    key_hash = digest(base64.b64decode(m['key'], validate=True))
    require(''.join(chr(97 + int(c, 16)) for c in key_hash[:32]) == ext_id, 'Wrong Chrome ID')
    require(m['version'] == m['version_name'] == version, 'Version mismatch')
    worker = ('reader-worker-' if prod else 'reader-staging-worker-') + version + '.js'
    require(m['background']['service_worker'] == worker and worker in bundle, 'Wrong worker')
    require(m['permissions'] == ['activeTab', 'identity', 'storage', 'sidePanel', 'contextMenus']
            and m['optional_permissions'] == ['clipboardRead'], 'Review changed permissions')
    hosts = [host, 'translate.googleapis.com'] if channel == 'store' else [
        host, 'api.mymemory.translated.net', 'translate.googleapis.com',
        'api.openai.com', 'api-free.deepl.com', 'api.deepl.com']
    urls = ['https://' + domain for domain in hosts]
    require(m['host_permissions'] == [url + '/*' for url in urls], 'Wrong hosts')
    csp = "script-src 'self'; object-src 'none'; connect-src 'self' " + ' '.join(urls)
    require(m['content_security_policy']['extension_pages'] == csp, 'Wrong extension CSP')
    require({n for n, data in bundle.items() if host.encode() in data} == HOST_FILES, 'Review origin use')
    require(all(forbidden.encode() not in data for data in bundle.values()), 'Mixed environments')
    require(('https://' + host + '/?destination=billing').encode() in bundle['html/readingPremium.js'],
            'Wrong subscription destination')
    js = bundle['platformClient.js'].decode()
    require(f"DEFAULT_2000NL_CLIENT_ID = '{client}';" in js and
            f"DEFAULT_2000NL_BASE_URL = 'https://{host}';" in js, 'Wrong Connect client')
    expected = 'true' if channel == 'reader' else 'false'
    require(bundle['html/readerTarget.js'].decode().strip() ==
            f'export const legacyReaderProfiles = {expected};', 'Wrong profile mode')
    for key in SESSION_KEYS:
        scoped = key.replace('2000nl', '2000nlStaging')
        require((key in js) == prod and (scoped in js) != prod, 'Mixed Connect state')
    for name in bundle:
        require(not any(part.startswith('.') for part in Path(name).parts)
                and 'supabase' not in name.lower() and Path(name).suffix in
                {'.js', '.json', '.css', '.html', '.woff2', '.txt', '.svg', '.png'}, 'Unexpected file ' + name)


def archive(bundle):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w') as package:
        for name, data in sorted(bundle.items()):
            entry = zipfile.ZipInfo(name)  # fixed epoch, permissions and order
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            package.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=6)
    return buffer.getvalue()


def write_release(folder, revision, version, bundles):
    index = {'version': version, 'revision': revision, 'packages': {}}
    for env in ('production', 'staging'):
        sums = []
        for channel, original in bundles.items():
            bundle = original if env == 'production' else staging(original)
            validate(bundle, channel, version, env)
            for name, data in bundle.items():
                target = folder / env / channel / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
            name = f'Pontix-{channel.title()}-{version}-{env}.zip'
            data = archive(bundle)
            (folder / env / name).write_bytes(data)
            sums.append(f'{digest(data)}  {name}\n')
            extension, client, _ = CHANNELS[channel]
            index['packages'][name] = dict(sha256=digest(data), files=len(bundle), client=client,
                                          callback=f'https://{extension}.chromiumapp.org/')
        (folder / env / 'SHA256SUMS').write_text(''.join(sums))
    (folder / 'release.json').write_text(json.dumps(index, indent=2) + '\n')
    return index


def verify_release(actual, expected):
    for env in ('production', 'staging'):
        require(files(actual / env) == files(expected / env), f'Different {env} files, refusing to overwrite')
    record = json.loads(regular(actual / 'release.json').read_bytes())
    rebuilt = json.loads((expected / 'release.json').read_bytes())
    # A docs-only follow-up need not change the recorded build commit.
    require(re.fullmatch('[a-f0-9]{40}', record['revision']) and
            {**record, 'revision': rebuilt['revision']} == rebuilt, 'Different release metadata')
    if record['revision'] != rebuilt['revision']:
        inputs = ['src', 'build-reader.cjs', 'browsers/chrome/release.py']
        for ref in (record['revision'], rebuilt['revision']):
            require(git('cat-file', '-t', ref).strip() == b'commit', 'Unknown release commit')
        require(git('ls-tree', record['revision'], '--', *inputs) ==
                git('ls-tree', rebuilt['revision'], '--', *inputs), 'Different release source')
    return record


def prepare(release, channel):
    """Update only a recognized production folder, with the previous files kept for rollback."""
    source = release / 'production' / channel
    desired = files(source)
    target = regular(STABLE / CHANNELS[channel][2])
    target.parent.mkdir(parents=True, exist_ok=True)
    backup = None
    if target.exists():
        current = files(target)
        if current == desired:
            return target
        old = json.loads(current['manifest.json'])
        new = json.loads(desired['manifest.json'])
        previous = old['version']
        require(re.fullmatch(r'\d+(?:\.\d+){2,3}', previous), 'Invalid previous version')
        require(tuple(map(int, previous.split('.'))) < tuple(map(int, new['version'].split('.'))),
                'Refusing a downgrade or modified build with the same version')
        require(current == files(RELEASES / previous / 'production' / channel),
                'The current folder differs from the previous release')
        for field in ('key', 'permissions', 'optional_permissions', 'host_permissions', 'content_scripts',
                      'content_security_policy'):
            require(old.get(field) == new.get(field), f'Review changed {field} before updating Chrome')
        backup = regular(STABLE / 'rollback' / target.name / previous)
        require(not backup.exists(), 'Preserve the existing rollback folder')
        backup.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        prepared = Path(temp) / channel
        shutil.copytree(source, prepared)
        require(files(prepared) == desired, 'Incomplete copy')
        if backup:
            require(files(target) == current, 'Installation changed during copy')
            target.rename(backup)
        try:
            prepared.rename(target)
        except OSError:
            if backup:
                backup.rename(target)
            raise
    require(files(target) == desired, 'Verify the stable directory before reloading')
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--check', action='store_true', help='compare an existing release to a fresh build')
    modes.add_argument('--prepare', choices=CHANNELS, help='verify and copy production files to the stable path')
    args = parser.parse_args()
    regular(RELEASES).mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=RELEASES) as tmp:
        revision, version, bundles = build(Path(tmp))
        dest = regular(RELEASES / version)
        candidate = Path(tmp) / 'candidate'
        record = write_release(candidate, revision, version, bundles)
        if dest.exists() or args.check or args.prepare:
            record = verify_release(dest, candidate)
        else:
            candidate.rename(dest)
        print(dest, record['revision'])
        for name, info in record['packages'].items():
            print(info['sha256'], name)
        if args.prepare:
            print('Files ready. Confirm the loaded version separately in Chrome:', prepare(candidate, args.prepare))


if __name__ == '__main__':
    main()
