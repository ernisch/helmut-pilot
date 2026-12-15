#!/usr/bin/env python3
"""Run the synthetic native-control boundary suite using only the standard library.

Run through scripts/lokal.js with: python3 -I -S -B
scripts/hetzner-native-automation-tests.py. No target, keys, database, API,
SSH or GPG process is used. The process-bound tests spawn local Python only.
"""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import os
from pathlib import Path
import stat
import subprocess
import sys
import types
import unittest

SCRIPTS = Path(__file__).resolve().parent
ROOT = SCRIPTS.parent
SOURCE_SHA256 = {
    'bootstrap': '740e7cd3218eec796abf9fe408db2db7ddeaeeade34ddc2363942d5fcf9a4f97',
    'server': 'a6d76b5eaadf1d8b0bd00f67447150caef5252089749f0e51d8123e8cfc6c90a',
    'client': '723823f10399b453c583a7dc03af6f7ecff44c31045317ab1f00a64ca827e716',
    'installer': 'f3512b1126ece5eb744db3f991c8c2c4d0b7703350c13ded52dd0c1c894d21d3',
}
RECIPIENT_SHA256 = '8e054d8d1c7ba5428b2fa9537462689fd0863621fd2d1eed16742fa2b3a49b10'
_sources = {}
_modules = {}


def read_noatime(path):
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NOATIME | os.O_CLOEXEC)
    try:
        before = os.fstat(descriptor)
        if not stat.S_ISREG(before.st_mode):
            raise RuntimeError('TEST_SOURCE_TYPE')
        chunks, total = [], 0
        while True:
            chunk = os.read(descriptor, 65536)
            if not chunk:
                break
            total += len(chunk)
            if total > 262144:
                raise RuntimeError('TEST_SOURCE_LIMIT')
            chunks.append(chunk)
        if before != os.fstat(descriptor):
            raise RuntimeError('TEST_SOURCE_CHANGED')
        return b''.join(chunks)
    finally:
        os.close(descriptor)


def source(name):
    if name not in _sources:
        if name == 'recipient':
            server = source('server')
            if server.count(b'# Deployment module:') != 1:
                raise RuntimeError('RECIPIENT_SOURCE_BOUNDARY')
            raw = server.split(b'# Deployment module:', 1)[0].rstrip()
            expected = RECIPIENT_SHA256
        else:
            raw = read_noatime(SCRIPTS / ('hetzner-native-automation-' + name + '.py'))
            expected = SOURCE_SHA256[name]
        if hashlib.sha256(raw).hexdigest() != expected:
            raise RuntimeError('TEST_SOURCE_SHA256_' + name.upper())
        _sources[name] = raw
    return _sources[name]


def load_source(name):
    if name not in _modules:
        filename = SCRIPTS / ('hetzner-native-automation-' +
                              ('server' if name == 'recipient' else name) + '.py')
        module = types.ModuleType('native_control_under_test_' + name)
        module.__file__ = str(filename)
        exec(compile(source(name), str(filename), 'exec'), module.__dict__)
        _modules[name] = module
    return _modules[name]


def test_groups():
    # Give the longest parallel groups a head start to keep the workers busy.
    groups = [(group, 'hetzner-native-' + group + '-test.py')
              for group in ('context-continuation-coordinator', 'setup-service',
                            'setup-successor', 'context-continuation-service')]
    groups.extend((group, 'hetzner-native-automation-' + group + '-test.py')
                  for group in ('bootstrap', 'server', 'client', 'recipient', 'installer',
                                'diagnostic', 'recovery', 'stage', 'stage-diagnostic', 'setup'))
    groups.append(('stage-restore', 'hetzner-native-stage-restore-test.py'))
    groups.append(('development-environment', 'hetzner-development-environment-test.py'))
    groups.append(('context-failure', 'hetzner-native-context-failure-test.py'))
    groups.append(('context-failure-transport', 'hetzner-native-context-failure-transport-test.py'))
    groups.extend((group, 'hetzner-native-' + group + '-test.py') for group in
                  ('public-checkout', 'context', 'budget-image-import', 'local-restore-recovery',
                   'setup-driver', 'setup-coordinator', 'setup-successor-preflight',
                   'setup-successor-client', 'setup-successor-server',
                   'runtime-metadata', 'runtime-metadata-client', 'runtime-metadata-server',
                   'daemon-binding', 'daemon-binding-transport', 'context-continuation',
                   'context-continuation-driver', 'context-continuation-image',
                   'context-continuation-transport'))
    return dict(groups)


TEST_GROUPS = test_groups()
# These readers check ancestor directory metadata, including shared checkout directories.
SERIAL_GROUPS = ('setup-successor-preflight', 'runtime-metadata')


def run_group(group):
    # Shared loaders and fixtures do not require adding the checkout to sys.path.
    support = types.ModuleType('helmut_native_test_support')
    for name in ('ROOT', 'SCRIPTS', 'SOURCE_SHA256', 'RECIPIENT_SHA256',
                 'read_noatime', 'source', 'load_source'):
        setattr(support, name, globals()[name])
    sys.modules[support.__name__] = support
    filename = SCRIPTS / TEST_GROUPS[group]
    module = types.ModuleType('native_control_tests_' + group)
    module.__file__ = str(filename)
    exec(compile(read_noatime(filename), str(filename), 'exec'), module.__dict__)
    tests = unittest.defaultTestLoader.loadTestsFromModule(module)
    count = tests.countTestCases()
    if not count:
        raise RuntimeError('No synthetic tests discovered for ' + group)
    print(group + ': ' + str(count) + ' synthetic tests', flush=True)
    result = unittest.TextTestRunner(verbosity=2).run(tests)
    return 0 if result.testsRun == count and result.wasSuccessful() else 1


def run_group_process(group):
    # Tests patch process state and some exercise signals against their own subprocesses.
    return subprocess.run(
        [sys.executable, '-I', '-S', '-B', str(Path(__file__).resolve()), '--group', group],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        start_new_session=True,
    )


def main():
    args = sys.argv[1:]
    if args:
        if len(args) == 2 and args[0] == '--group' and args[1] in TEST_GROUPS:
            return run_group(args[1])
        sys.exit('Usage: hetzner-native-automation-tests.py [--group GROUP]')

    for name, digest in SOURCE_SHA256.items():
        source(name)
        print(name + ' SHA256: ' + digest, flush=True)

    worker_count = min(4, os.cpu_count() or 1)
    results = {group: run_group_process(group) for group in SERIAL_GROUPS}
    parallel_groups = [group for group in TEST_GROUPS if group not in results]
    with ThreadPoolExecutor(max_workers=worker_count) as executor:
        results.update(zip(parallel_groups, executor.map(run_group_process, parallel_groups)))

    failed = []
    for group, process in results.items():
        print(process.stdout, end='', flush=True)
        if process.returncode:
            failed.append(group)
    if failed:
        print('Failed synthetic test groups: ' + ', '.join(failed), file=sys.stderr)
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
