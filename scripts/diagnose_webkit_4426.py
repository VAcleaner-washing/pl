"""One WebKit 440 legacy-migration diagnostic; not a release or acceptance gate.

All production artifact bytes are verified before creating a separate,
instrumented candidate copy. Immutable 4346 is never modified. Telemetry is
best-effort to the same local synthetic QA origin and is NOT included in
activate event.waitUntil. Instrumentation can change timing, so even a
successful diagnostic does not certify the immutable production artifact.
"""
from __future__ import annotations

import argparse
from contextlib import contextmanager
from functools import partial
import hashlib
from http.server import ThreadingHTTPServer
import json
from pathlib import Path, PurePosixPath
import shutil
import sys
import tarfile
import threading
import time
from urllib.parse import parse_qs, urlsplit

CANDIDATE_HEAD = '0914dc90c72e7241b2f6a4f3c4d14e4ac4a54c3e'
CANDIDATE_TREE = 'a3ff1e03d6906b6aea2a9ca38c1a183f79511eac3b4084c43b26ef2143f4a157'
CANDIDATE_CSS = '9a30915a8c743192d8ec4765bbae89d06aec8841644b1bc4951b4ea586902bc9'
CANDIDATE_WORKER = '6c5a47f06507351ba634a5f97baa23acd378b03d521ac16663d393ff32044d78'
STABLE_HEAD = '15bf61dc4da4cf63405a25887353e6ec7178dce8'
STABLE_MANIFEST = '05c1095d9c513f07c9265ebe7fcce9cf13bbb6dc36664f33797e0126684ed3fd'

ORIGINAL_ACTIVATE = "self.addEventListener('activate',event=>{event.waitUntil(Promise.all([caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)))),self.clients.claim()]));});"
INSTRUMENTED_ACTIVATE = r"""function vaDiagMark(phase){
  try{
    const u=new URL('/__qa-sw-diag/',self.location.origin);
    u.searchParams.set('actor','worker');
    u.searchParams.set('phase',phase);
    u.searchParams.set('build',CACHE.slice('vacleaner-manager-'.length));
    u.searchParams.set('ts',String(Date.now()));
    // Best-effort observation only; no network promise extends activate.
    void fetch(u,{cache:'no-store'}).catch(()=>{});
  }catch{}
}
self.addEventListener('activate',event=>{
  vaDiagMark('activate-start');
  const cleanup=caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key))));
  const claim=self.clients.claim();
  const all=Promise.all([cleanup,claim]);
  cleanup.then(()=>vaDiagMark('cleanup-resolved'),()=>vaDiagMark('cleanup-rejected'));
  claim.then(()=>vaDiagMark('claim-resolved'),()=>vaDiagMark('claim-rejected'));
  all.then(()=>vaDiagMark('waituntil-resolved'),()=>vaDiagMark('waituntil-rejected'));
  event.waitUntil(all);
});"""
PAGE_DIAGNOSTIC = r"""
;(()=>{
  if(!('serviceWorker' in navigator))return;
  const seen=new WeakSet();
  const mark=(phase,target)=>{
    try{
      const worker=navigator.serviceWorker.controller;
      const asset=document.querySelector('script[src^="/assets/"]')?.src;
      const build=asset ? new URL(asset).searchParams.get('v') : '';
      const u=new URL('/__qa-sw-diag/',location.origin);
      u.searchParams.set('actor','page');
      u.searchParams.set('phase',phase);
      u.searchParams.set('build',build||'');
      const status=worker?.state||'none';
      u.searchParams.set('controller',status);
      u.searchParams.set('target',target?.state||'none');
      u.searchParams.set('ts',String(Date.now()));
      // No product requests or state mutations, no retries or delay.
      void fetch(u,{cache:'no-store',keepalive:true}).catch(()=>{});
    }catch{}
  };
  const watch=w=>{
    if(!w||seen.has(w))return;
    seen.add(w);
    w.addEventListener('statechange',()=>mark('statechange',w));
  };
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    watch(navigator.serviceWorker.controller);
    mark('controllerchange',navigator.serviceWorker.controller);
  });
  // Register observers only after the real document has loaded.
  addEventListener('DOMContentLoaded',()=>{
    mark('domcontentloaded',navigator.serviceWorker.controller);
    navigator.serviceWorker.getRegistration('/admin/').then(reg=>{
      if(!reg)return;
      watch(reg.installing);watch(reg.waiting);watch(reg.active);
      reg.addEventListener('updatefound',()=>{
        watch(reg.installing);mark('updatefound',reg.installing);
      });
    }).catch(()=>{});
  });
  addEventListener('beforeunload',()=>mark('beforeunload',navigator.serviceWorker.controller));
})();
"""
WORKER_PHASES = {
    'activate-start', 'cleanup-resolved', 'cleanup-rejected',
    'claim-resolved', 'claim-rejected', 'waituntil-resolved', 'waituntil-rejected',
}
PAGE_PHASES = {'statechange', 'controllerchange', 'domcontentloaded', 'updatefound', 'beforeunload'}
STATES = {'installing', 'installed', 'activating', 'activated', 'redundant', 'none'}


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def regular_files(root: Path) -> dict[str, Path]:
    files = {}
    for p in root.rglob('*'):
        if p.is_symlink():
            raise ValueError(f'symlink in artifact: {p}')
        if p.is_file():
            files[p.relative_to(root).as_posix()] = p
        elif not p.is_dir():
            raise ValueError(f'non-regular artifact entry: {p}')
    return files


def tree_hash(root: Path) -> tuple[int, str]:
    paths = regular_files(root)
    h = hashlib.sha256()
    for rel in sorted(paths):
        h.update(rel.encode() + b'\0' + paths[rel].read_bytes() + b'\0')
    return len(paths), h.hexdigest()


def verify_candidate(root: Path) -> dict:
    count, sha = tree_hash(root)
    if (count, sha) != (277, CANDIDATE_TREE):
        raise ValueError(f'wrong candidate artifact {count=} {sha=}')
    if digest(root/'assets/admin-v430.css') != CANDIDATE_CSS:
        raise ValueError('wrong candidate CSS')
    if digest(root/'admin/sw.js') != CANDIDATE_WORKER:
        raise ValueError('wrong candidate worker')
    if json.loads((root/'release.json').read_text())['build'] != 4426:
        raise ValueError('wrong candidate build')
    return {'head': CANDIDATE_HEAD, 'files': count, 'treeSha256': sha,
            'cssSha256': CANDIDATE_CSS, 'workerSha256': CANDIDATE_WORKER}


def extract_tar(tar_path: Path, root: Path) -> None:
    root.mkdir()
    with tarfile.open(tar_path, mode='r:*') as tar:
        seen = set()
        for member in tar.getmembers():
            raw = member.name.removeprefix('./')
            if raw in ('', '.'):
                if not member.isdir():
                    raise ValueError('non-directory root')
                continue
            rel = PurePosixPath(raw)
            if rel.is_absolute() or '..' in rel.parts or '\\' in raw or raw in seen:
                raise ValueError(f'unsafe tar path: {raw}')
            seen.add(raw)
            dest = root.joinpath(*rel.parts)
            if member.isdir():
                dest.mkdir(parents=True, exist_ok=True)
            elif member.isfile():
                dest.parent.mkdir(parents=True, exist_ok=True)
                with tar.extractfile(member) as src, dest.open('xb') as fd:
                    shutil.copyfileobj(src, fd)
            else:
                raise ValueError(f'non-regular tar entry: {raw}')


def prepare_copy(original: Path, out: Path) -> str:
    before = verify_candidate(original)
    shutil.copytree(original, out)
    worker = out/'admin/sw.js'
    source = worker.read_text(encoding='utf-8')
    if source.count(ORIGINAL_ACTIVATE) != 1:
        raise ValueError('activation instrumentation marker drift')
    worker.write_bytes(source.replace(ORIGINAL_ACTIVATE, INSTRUMENTED_ACTIVATE).encode('utf-8'))
    before_files = regular_files(original)
    after_files = regular_files(out)
    if set(before_files) != set(after_files):
        raise ValueError('diagnostic copy paths differ')
    changed = sorted(rel for rel in before_files if digest(before_files[rel]) != digest(after_files[rel]))
    if changed != ['admin/sw.js']:
        raise ValueError(f'wrong diagnostic differences: {changed}')
    if verify_candidate(original) != before:
        raise ValueError('immutable original changed')
    return digest(worker)


def run_migration(qa, stable: Path, instrumented: Path, scratch: Path, source_root: Path) -> int:
    from playwright.sync_api import sync_playwright
    config = json.loads((source_root/'config/vacleaner.json').read_text())
    checks = qa.smoke.Checks(scratch/'trace')
    records: list[dict] = []

    class Handler(qa.WorkerHandler):
        def do_GET(self):
            u = urlsplit(self.path)
            if u.path == '/__qa-sw-diag/':
                q = parse_qs(u.query)
                actor = q.get('actor', [''])[0]
                phase = q.get('phase', [''])[0]
                if ((actor == 'worker' and phase in WORKER_PHASES) or
                    (actor == 'page' and phase in PAGE_PHASES)):
                    record = {'receiveMonotonic': round(time.monotonic(), 6), 'actor': actor,
                              'phase': phase, 'build': q.get('build', [''])[0],
                              'ts': q.get('ts', [''])[0]}
                    for k in ('controller', 'target'):
                        value = q.get(k, ['none'])[0]
                        if value in STATES:
                            record[k] = value
                    if len(records) < 300 and all(len(str(v)) <= 40 for v in record.values()):
                        records.append(record)
                self.send_response(204)
                self.send_header('Cache-Control', 'no-store')
                self.send_header('Content-Length', '0')
                self.end_headers()
                return
            return super().do_GET()

    @contextmanager
    def server():
        http = ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=str(instrumented)))
        http.root = instrumented
        http.build = 4426
        http.next_build = None
        http.defer_activation = False
        http.disconnected = False
        http.reads = []
        http.api_calls = []
        http.api_actions = []
        http.api = qa.api_handler(config)
        thread = threading.Thread(target=http.serve_forever, daemon=True)
        thread.start()
        try:
            yield http, f'http://127.0.0.1:{http.server_port}'
        finally:
            http.shutdown()
            http.server_close()
            thread.join(timeout=5)

    # In-process diagnostic add-init-script only; original stable bytes remain exact.
    original_journal = qa.RELOAD_JOURNAL_JS
    qa.RELOAD_JOURNAL_JS = original_journal + PAGE_DIAGNOSTIC
    try:
        with server() as (http, base), sync_playwright() as playwright:
            browser = playwright.webkit.launch(headless=True)
            print('WEBKIT_ENGINE', browser.version, flush=True)
            try:
                # Exactly one 4346 -> 4426 -> 4346 migration. No full browser
                # matrix, canonical smoke, recovery suite, repeat or retry.
                qa.exercise_release_migration(browser, http, base, instrumented, stable,
                                               checks, 440, playwright.devices)
            finally:
                browser.close()
    finally:
        qa.RELOAD_JOURNAL_JS = original_journal
        print('DIAGNOSTIC_EVENTS', json.dumps(records, separators=(',', ':')), flush=True)
        for name in ('440-46-candidate-46-reloads.json',
                     '440-46-candidate-46-workers.json',
                     '440-46-candidate-46.json'):
            file = checks.artifacts/name
            if file.exists():
                print('TRACE_JSON', name, file.read_text(), flush=True)
        if not records:
            print('NO_TELEMETRY: absence of best-effort telemetry is not an observation of a settled or pending promise', flush=True)
    result = {'scope': 'instrumented-copy-not-release-acceptance', 'width': 440,
              'sequences': 1, 'passed': checks.passed, 'failed': checks.failed,
              'productGate': 'HOLD',
              'classification': 'REPRODUCED_OR_OTHER_FAILURE' if checks.failed else 'NOT_REPRODUCED_IN_DIAGNOSTIC_COPY'}
    print('DIAGNOSTIC_RESULT', json.dumps(result), flush=True)
    return int(bool(checks.failed))


def main() -> int:
    parser = argparse.ArgumentParser()
    inputs = parser.add_mutually_exclusive_group(required=True)
    inputs.add_argument('--artifact-tar', type=Path)
    inputs.add_argument('--candidate-root', type=Path)
    parser.add_argument('--stable-root', type=Path, required=True)
    parser.add_argument('--scratch', type=Path, required=True)
    parser.add_argument('--source-root', type=Path, default=Path(__file__).resolve().parent.parent)
    parser.add_argument('--validate-only', action='store_true')
    args = parser.parse_args()
    source_root = args.source_root.resolve()
    scratch = args.scratch.resolve()
    stable = args.stable_root.resolve()
    if scratch.exists():
        raise ValueError('fresh scratch directory required')
    if scratch == stable or stable in scratch.parents or scratch in stable.parents:
        raise ValueError('scratch must be isolated from immutable stable artifact')
    if args.candidate_root is not None:
        original_arg = args.candidate_root.resolve()
        if scratch == original_arg or original_arg in scratch.parents or scratch in original_arg.parents:
            raise ValueError('scratch must be isolated from immutable candidate artifact')
    scratch.mkdir(parents=True)
    original = scratch/'candidate-original'
    if args.artifact_tar:
        extract_tar(args.artifact_tar.resolve(), original)
    else:
        verify_candidate(original_arg)
        shutil.copytree(original_arg, original)
    hashes = verify_candidate(original)

    sys.path.insert(0, str(source_root/'scripts'))
    import pwa_cache_qa as qa
    if digest(source_root/'docs/stable-4346-manifest.json') != STABLE_MANIFEST:
        raise ValueError('immutable stable manifest hash mismatch')
    stable_info = qa.verify_stable_tree(stable)
    if stable_info != {'commit': STABLE_HEAD, 'files': 270, 'allFileHashesMatch': True}:
        raise ValueError(f'wrong stable artifact {stable_info}')
    print('INPUTS_VERIFIED', json.dumps({'candidate': hashes, 'stable': stable_info}), flush=True)
    instrumented = scratch/'candidate-diagnostic'
    instrumented_sha = prepare_copy(original, instrumented)
    print('DIAGNOSTIC_COPY', json.dumps({'workerSha256': instrumented_sha, 'changed': ['admin/sw.js'],
                                         'acceptance': False}), flush=True)
    if args.validate_only:
        print('VALIDATE_ONLY PASS — browser not launched', flush=True)
        return 0
    return run_migration(qa, stable, instrumented, scratch, source_root)


if __name__ == '__main__':
    raise SystemExit(main())
