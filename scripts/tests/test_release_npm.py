"""Verify release-chain npm platform packaging and offline npm publish dry runs."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import threading
import unittest

ROOT = Path(__file__).resolve().parents[2]
BUILD_WORKFLOW = ROOT / '.github/workflows/build.yml'
PUBLISH_NPM_WORKFLOW = ROOT / '.github/workflows/publish-npm.yml'
BUILD_NPM_ACTION = ROOT / '.github/actions/build-npm/action.yml'
RELEASE_TAG = '1.2.3'
TARGETS = [
    ('linux_x86_64', 'wyrd-company-deck-linux-x64'),
    ('linux_aarch64', 'wyrd-company-deck-linux-arm64'),
    ('darwin_x86_64', 'wyrd-company-deck-darwin-x64'),
    ('darwin_aarch64', 'wyrd-company-deck-darwin-arm64'),
]


class ReleaseNpmPublishTest(unittest.TestCase):
    def setUp(self):
        self.requests = []
        requests = self.requests

        class Proxy(BaseHTTPRequestHandler):
            def refuse(self):
                requests.append(f'{self.command} {self.path}')
                self.send_response(403)
                self.end_headers()

            do_CONNECT = do_GET = do_HEAD = do_POST = do_PUT = refuse

            def log_message(self, *arguments):
                pass

        server = ThreadingHTTPServer(('127.0.0.1', 0), Proxy)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.proxy = f'http://127.0.0.1:{server.server_address[1]}'

    def environment(self, work):
        inherited = {key: value for key, value in os.environ.items()
                     if not key.lower().startswith('npm_config_')
                     and key.lower() not in {'no_proxy', 'node_auth_token'}}
        return {
            **inherited,
            'npm_config_cache': str(work / 'cache'),
            'npm_config_globalconfig': str(work / 'global.npmrc'),
            'npm_config_userconfig': os.devnull,
            'npm_config_offline': 'true',
            'npm_config_update_notifier': 'false',
            'CI': 'false',
            'npm_config_proxy': self.proxy,
            'npm_config_https_proxy': self.proxy,
            'HTTP_PROXY': self.proxy,
            'HTTPS_PROXY': self.proxy,
            'GIT_CONFIG_GLOBAL': os.devnull,
            'GIT_CONFIG_NOSYSTEM': '1',
            'GIT_SSH_COMMAND': 'false',
            'GIT_TERMINAL_PROMPT': '0',
        }

    def test_release_chain_wires_build_npm_and_trusted_publishing(self):
        build_text = BUILD_WORKFLOW.read_text()
        self.assertIn('uses: "./.github/actions/build-npm"', build_text)
        self.assertIn('files-directory:', build_text)
        self.assertIn('output-directory:', build_text)
        self.assertTrue(BUILD_NPM_ACTION.is_file(), 'build-npm composite action must exist')
        publish_text = PUBLISH_NPM_WORKFLOW.read_text()
        self.assertIn('id-token: write', publish_text)

    def test_build_npm_packages_and_offline_dry_run_publish(self):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            env = self.environment(work)
            files_dir = work / 'files'
            out_dir = work / 'out'
            files_dir.mkdir()
            out_dir.mkdir()

            checksums = []
            for suffix, _pkg in TARGETS:
                archive_name = f'deck_{RELEASE_TAG}_{suffix}.tar.gz'
                archive_path = files_dir / archive_name
                binary_path = work / f'deck-{suffix}'
                binary_path.write_text('#!/bin/sh\necho 1.2.3\n')
                binary_path.chmod(0o755)
                with tarfile.open(archive_path, 'w:gz') as tar:
                    tar.add(binary_path, arcname='deck')
                digest = hashlib.sha256(archive_path.read_bytes()).hexdigest()
                checksums.append(f'{digest}  {archive_name}')
            (files_dir / 'SHA256SUMS').write_text('\n'.join(checksums) + '\n')

            build = subprocess.run(
                [
                    'node',
                    str(ROOT / 'scripts/build-npm-packages.js'),
                    '--version', RELEASE_TAG,
                    '--files-dir', str(files_dir),
                    '--output-dir', str(out_dir),
                ],
                cwd=work,
                env=env,
                capture_output=True,
                text=True,
                timeout=120,
            )
            self.assertEqual(build.returncode, 0, f'build-npm-packages failed\n{build.stderr}')

            expected_tarballs = [
                f'{pkg}-{RELEASE_TAG}.tgz' for _, pkg in TARGETS
            ] + [f'wyrd-company-deck-{RELEASE_TAG}.tgz']

            npmrc = work / 'runner.npmrc'
            npmrc.write_text('//registry.npmjs.org/:_authToken=${NODE_AUTH_TOKEN}\n'
                             'registry=https://registry.npmjs.org/')
            env['npm_config_userconfig'] = str(npmrc)

            for tarball in expected_tarballs:
                tarball_path = out_dir / tarball
                self.assertTrue(tarball_path.is_file(), f'missing tarball {tarball}')
                result = subprocess.run(
                    ['npm', 'publish', f'./{tarball}', '--access', 'public', '--dry-run', '--loglevel', 'notice'],
                    cwd=out_dir,
                    env={**env, 'NODE_AUTH_TOKEN': 'deck-test-token'},
                    capture_output=True,
                    text=True,
                    timeout=120,
                )
                self.assertEqual(result.returncode, 0, f'npm publish dry-run failed for {tarball}\n{result.stderr}')
            self.assertEqual(self.requests, [], 'npm publish dry run must not reach the network')


if __name__ == '__main__':
    unittest.main()
