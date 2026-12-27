"""Use real Git HTTP requests to prove checkout/global auth cannot admit private tags."""
import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import threading
import unittest

ROOT = Path(__file__).resolve().parents[2]
GATE = ROOT / 'scripts/check-release-source.sh'
AUTH = 'Basic ' + base64.b64encode(b'fixture:checkout-token').decode()


def packet(data):
    return f'{len(data) + 4:04x}'.encode() + data


class ReleaseSourceTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.requests = []
        self.public = False
        fixture = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                authorization = self.headers.get('Authorization')
                fixture.requests.append(authorization)
                if not fixture.public and authorization != AUTH:
                    self.send_response(401)
                    self.send_header('WWW-Authenticate', 'Basic realm="private fixture"')
                    self.end_headers()
                    return
                self.send_response(200)
                self.send_header('Content-Type', 'application/x-git-upload-pack-advertisement')
                self.end_headers()
                self.wfile.write(packet(b'# service=git-upload-pack\n') + b'0000' +
                                 packet(b'a' * 40 + b' refs/tags/1.2.3\x00object-format=sha1\n') + b'0000')

            def log_message(self, *_args):
                pass

        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.stop_server)
        self.url = f'http://127.0.0.1:{self.server.server_port}/deck.git'
        self.checkout = self.root / 'checkout'
        self.checkout.mkdir()
        # Read-only Git operations do not need an operator. No release tag or
        # fixture commit is created; HTTP advertises a synthetic tag for ls-remote.
        # Use system Git for read-only fixture operations. A workspace Git shim
        # may rediscover our transport wrapper on PATH and recurse into it.
        self.git = shutil.which('git', path=os.defpath)
        self.assertIsNotNone(self.git, 'system Git is required for the HTTP fixture')
        subprocess.run([self.git, 'init', '--quiet', str(self.checkout)], check=True)
        subprocess.run([self.git, '-C', str(self.checkout), 'config', 'http.extraheader',
                        'Authorization: ' + AUTH], check=True)
        self.home = self.root / 'hostile-home'
        self.home.mkdir()
        (self.home / '.gitconfig').write_text('[http]\n\textraheader = Authorization: ' + AUTH + '\n')
        self.bin = self.root / 'bin'
        self.bin.mkdir()
        # Only substitute the transport endpoint. The actual Git executable,
        # arguments, working directory, environment and auth handling stay real.
        wrapper = self.bin / 'git'
        wrapper.write_text('#!/usr/bin/env python3\nimport os,sys\n' +
                           'args = [' + json.dumps(self.url) + ' if x == "https://github.com/wyrd-company/deck.git" else x for x in sys.argv[1:]]\n' +
                           'os.execv(' + json.dumps(self.git) + ', [' + json.dumps(self.git) + '] + args)\n')
        wrapper.chmod(0o755)
        self.environment = os.environ | {
            'PATH': str(self.bin) + os.pathsep + os.environ['PATH'],
            'HOME': str(self.home),
            'GIT_TERMINAL_PROMPT': '0',
            'GIT_CONFIG_COUNT': '1',
            'GIT_CONFIG_KEY_0': 'http.extraheader',
            'GIT_CONFIG_VALUE_0': 'Authorization: ' + AUTH,
        }

    def stop_server(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def gate(self, version='1.2.3'):
        sentinel = self.root / 'publish-reached'
        result = subprocess.run(['bash', '-c', 'bash "$1" "$2" && touch "$3"', '_',
                                 str(GATE), version, str(sentinel)], cwd=self.checkout,
                                env=self.environment, text=True, capture_output=True, timeout=15)
        return result, sentinel

    def test_private_source_never_reaches_publish_despite_checkout_and_inherited_auth(self):
        # Control: this private fixture admits ordinary authenticated Git.
        control = subprocess.run([self.git, 'ls-remote', '--exit-code', self.url, 'refs/tags/1.2.3'],
                                 cwd=self.checkout, env=self.environment, capture_output=True, timeout=15)
        self.assertEqual(control.returncode, 0, control.stderr)
        self.assertIn(AUTH, self.requests)
        self.requests.clear()
        result, sentinel = self.gate()
        self.assertFalse(sentinel.exists(), 'private source reached the publish sentinel')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('must be publicly accessible without credentials', result.stderr)
        self.assertTrue(self.requests, 'gate must make a real Git HTTP request')
        self.assertTrue(all(header is None for header in self.requests), self.requests)

    def test_public_tag_reaches_publish_anonymously(self):
        self.public = True
        result, sentinel = self.gate()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(sentinel.exists())
        self.assertIn('PASS release source tag 1.2.3 resolves anonymously', result.stdout)
        self.assertTrue(self.requests)
        self.assertTrue(all(header is None for header in self.requests), self.requests)

    def test_missing_public_tag_does_not_reach_publish(self):
        self.public = True
        result, sentinel = self.gate('1.2.4')
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(sentinel.exists())
        self.assertTrue(self.requests)

    def test_github_release_body_uses_intentional_notes(self):
        build_workflow = (ROOT / '.github/workflows/build.yml').read_text()
        self.assertIn('uses: ./.github/actions/intentional-release/describe', build_workflow)
        self.assertIn('release-notes.md', build_workflow)

    def test_snapshot_exercises_the_published_goreleaser_version(self):
        action = (ROOT / '.github/actions/build-release/action.yml').read_text()
        release_pin = re.search(
            r'uses: goreleaser/goreleaser-action@[^\n]+\n'
            r'\s+with:\n\s+distribution: goreleaser\n\s+version: (v[\d.]+)\s*$',
            action, re.MULTILINE,
        )
        taskfile = (ROOT / 'Taskfile.yml').read_text()
        snapshot_pin = re.search(
            r'^  GORELEASER: go run github\.com/goreleaser/goreleaser/v2@(v[\d.]+)\s*$',
            taskfile, re.MULTILINE,
        )
        self.assertIsNotNone(release_pin, 'build-release action must pin GoReleaser')
        self.assertIsNotNone(snapshot_pin, 'the snapshot task must pin GoReleaser')
        self.assertEqual(snapshot_pin[1], release_pin[1],
                         'update the Taskfile and build-release action GoReleaser pins together')

    def test_docs_publish_follows_release_or_a_manual_run_only(self):
        workflow = (ROOT / '.github/workflows/publish-docs.yml').read_text()
        triggers = workflow.split('\non:\n', 1)[1].split('\npermissions:', 1)[0]
        self.assertEqual(re.findall(r'^  ([a-z_]+):', triggers, re.MULTILINE), ['workflow_call', 'workflow_dispatch'],
                         'only a Release hook call or a manual run may publish docs')
        self.assertIn('      ref:\n', triggers)
        self.assertIn('WYRD_TOOLS_DOCS_PUBLISHER_APP_ID:', triggers)
        self.assertIn('WYRD_TOOLS_DOCS_PUBLISHER_PRIVATE_KEY:', triggers)
        self.assertIn('ref: ${{ inputs.ref || github.ref_name }}', workflow)

    def test_release_chain_plan_and_workflows_wired(self):
        toha = json.loads((ROOT / '.toha.json').read_text())
        app = toha['applications'][0]
        self.assertEqual(app['template_version'], '0.5.11')
        self.assertEqual(app['commit'], '94919af259c8f2869710d64a754523174e353681')
        plan = json.loads((ROOT / '.github/intentional/plan.json').read_text())
        self.assertEqual(
            set(plan['targets'].keys()),
            {'github-release', 'npm', 'homebrew', 'ghcr', 'linux-packages'},
        )
        self.assertEqual(set(plan['hooks'].keys()), {'product-page', 'docs'})
        self.assertFalse((ROOT / '.github/workflows/submit-package.yml').exists(),
                         'submit-package.yml must be retired in favor of release-chain linux-packages')

    def test_docs_only_release_stays_tag_only_without_github_release(self):
        # Run the real release_plan helper from cut.sh for a docs-only cut.
        cut_script = ROOT / '.github/actions/intentional-release/cut/cut.sh'
        plan_data = ROOT / '.github/intentional/plan.json'
        units = json.dumps([{'id': 'deck-docs', 'version': '1.2.3', 'tag': 'deck-docs@1.2.3'}])
        plan_proc = subprocess.run(
            [
                'bash', '-euo', 'pipefail', '-c',
                'here="$(dirname "$1")"; eval "$(sed -n "/^release_plan()/,/^}/p" "$1")"; release_plan "$2" "$3"',
                '_', str(cut_script), str(plan_data), units,
            ],
            capture_output=True,
            text=True,
            check=True,
        )
        docs_plan = json.loads(plan_proc.stdout)
        self.assertEqual(docs_plan['targets'], {})
        self.assertEqual(set(docs_plan['hooks'].keys()), {'docs'})
        self.assertEqual(docs_plan['hooks']['docs']['release_unit'], 'deck-docs')

        # build.yml must skip prepare (and therefore stage) when targets is empty, avoiding a draft GitHub Release.
        build_workflow = (ROOT / '.github/workflows/build.yml').read_text()
        prepare_section = build_workflow.split('\n  prepare:\n', 1)[1].split('\n  stage:\n', 1)[0]
        self.assertIn("needs.describe.outputs.targets != '[]'", prepare_section)

        # release.yml must skip publish-notes when the plan has no publish targets.
        release_workflow = (ROOT / '.github/workflows/release.yml').read_text()
        publish_notes_section = release_workflow.split('\n  publish-notes:\n', 1)[1].split('\n  end:\n', 1)[0]
        self.assertIn("contains(toJSON(fromJSON(inputs.plan).targets), '\"kind\"')", publish_notes_section)
        hook_docs_section = release_workflow.split('\n  hook-docs:\n', 1)[1].split('\n  publish-notes:\n', 1)[0]
        self.assertIn("fromJSON(inputs.plan).hooks['docs'].release_unit == 'deck-docs'", hook_docs_section)
