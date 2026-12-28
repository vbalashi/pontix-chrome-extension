"""Offline release checks. All test writes go to a temporary directory."""
import io
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import release


class ChromeRelease(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            shutil.copyfile(release.ROOT / 'build-reader.cjs', root / 'build-reader.cjs')
            (root / 'src').symlink_to(release.ROOT / 'src', target_is_directory=True)
            cls.version = json.loads((root / 'src/reader/identity.json').read_bytes())['version']
            cls.bundles = {}
            for channel, args in [('store', ['--store']), ('reader', [])]:
                subprocess.run(['node', 'build-reader.cjs', *args], cwd=root, check=True,
                               stdout=subprocess.DEVNULL)
                cls.bundles[channel] = release.files(root / '.build' / ('reader-store' if args else 'reader'))

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name).resolve()
        local = patch.multiple(release, RELEASES=root / 'releases', STABLE=root / 'build')
        local.start()
        self.addCleanup(local.stop)
        self.dest = release.RELEASES / self.version

    def write(self, dest):
        return release.write_release(dest, 'a' * 40, self.version, self.bundles)

    def test_exact_package_bytes_and_zip_contents(self):
        index = self.write(self.dest)
        self.assertEqual(len(index['packages']), 4)
        for channel in release.CHANNELS:
            for env in ['production', 'staging']:
                folder = self.dest / env
                name = f'Pontix-{channel.title()}-{self.version}-{env}.zip'
                data = (folder / name).read_bytes()
                unpacked = release.files(folder / channel)
                with zipfile.ZipFile(io.BytesIO(data)) as archive:
                    self.assertEqual(len(archive.namelist()), len(unpacked))
                    self.assertEqual({n: archive.read(n) for n in archive.namelist()}, unpacked)
                self.assertEqual(index['packages'][name]['sha256'], release.digest(data))
        if self.version == '2.0.13':
            self.assertEqual({p['sha256'] for p in index['packages'].values()}, {
                '4f9a5f0bd1c06262753016346d912116f25a1066f419c7fa56be57005a955b76',
                '94581df28e598feb848515025839ebe4475165dea8e59fd20774faf869eaaf7a',
                '2324eeb1c317760bfea121965c457740e79576477ed65f92575d07e9741621dc',
                '5c49ee04058635b858f425dc3edaf26a5371714e9c7e60309946aa63acaeb7a0',
            })

    def test_modified_files_are_never_replaced(self):
        self.write(self.dest)
        expected = self.dest.parent / 'expected'
        self.write(expected)
        release.verify_release(self.dest, expected)
        path = self.dest / 'staging/store/platformClient.js'
        path.write_text('local edit')
        with self.assertRaises(ValueError):
            release.verify_release(self.dest, expected)
        self.assertEqual(path.read_text(), 'local edit')

    def test_different_release_source_is_rejected(self):
        self.write(self.dest)
        expected = self.dest.parent / 'expected'
        self.write(expected)
        record = self.dest / 'release.json'
        record.write_text(record.read_text().replace('a' * 40, 'b' * 40))
        with patch.object(release, 'git', side_effect=[b'commit', b'commit', b'different', b'sources']):
            with self.assertRaisesRegex(ValueError, 'Different release source'):
                release.verify_release(self.dest, expected)

    def test_mixed_channel_origin_or_connect_state_is_rejected(self):
        store = self.bundles['store']
        staged = release.staging(store)
        for name in ['manifest.json', 'platformClient.js', 'html/readingPremium.js', 'security.js']:
            with self.subTest(name=name), self.assertRaises(ValueError):
                release.validate({**staged, name: store[name]}, 'store', self.version, 'staging')
        with self.assertRaises(ValueError):
            release.validate(self.bundles['reader'], 'store', self.version, 'production')
        with self.assertRaises(ValueError):
            release.validate({**store, '.env': b''}, 'store', self.version, 'production')

    def test_stable_path_is_explicit_and_preserves_local_changes(self):
        self.write(self.dest)
        self.assertFalse(release.STABLE.exists())
        for channel in release.CHANNELS:
            target = release.prepare(self.dest, channel)
            self.assertEqual(release.files(target), self.bundles[channel])
            self.assertEqual(release.prepare(self.dest, channel), target)
            extra = target / 'unknown'
            extra.touch()
            with self.assertRaises(ValueError):
                release.prepare(self.dest, channel)
            self.assertTrue(extra.exists())

    def test_upgrade_keeps_rollback_and_rejects_new_permissions(self):
        self.write(self.dest)
        target = release.STABLE / 'reader-test'
        prior = release.RELEASES / '1.0.1/production/reader'
        shutil.copytree(self.dest / 'production/reader', prior)
        manifest = json.loads((prior / 'manifest.json').read_bytes())
        manifest['version'] = '1.0.1'
        for change in (True, False):
            manifest['optional_permissions'] = [] if change else ['clipboardRead']
            (prior / 'manifest.json').write_text(json.dumps(manifest))
            shutil.copytree(prior, target, dirs_exist_ok=True)
            if change:
                with self.assertRaises(ValueError):
                    release.prepare(self.dest, 'reader')
                self.assertEqual(release.files(target), release.files(prior))
        release.prepare(self.dest, 'reader')
        self.assertEqual(release.files(target), self.bundles['reader'])
        self.assertEqual(release.files(release.STABLE / 'rollback/reader-test/1.0.1'), release.files(prior))
