"""Prepare a local release kit. Only --publish X.Y.Z can write to GitHub."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parent
REPO = 'yyyyxh123/DuoRead'
SEMVER = r'(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)'


def output(*args):
    return subprocess.check_output(args, cwd=ROOT, text=True).strip()


def run(*args):
    subprocess.run(args, cwd=ROOT, check=True)


def require(condition, reason):
    if not condition:
        raise SystemExit(reason)


def check_new_version(version, tags):
    numbers = lambda value: tuple(map(int, value.split('.')))
    for tag in tags:
        if re.fullmatch('v' + SEMVER, tag):
            require(numbers(version) > numbers(tag[1:]),
                    f'已有版本 {tag}，请递增版本号，保留原标签和附件。')


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def preflight(version, commit):
    check_new_version(version, output('git', 'tag', '--list').splitlines())
    info = json.loads(output('gh', 'api', 'repos/' + REPO))
    require(info['id'] == 1513515313 and info['full_name'] == REPO
            and info['visibility'] == 'public' and not info['archived'],
            '请核对 DuoRead 发布仓库的身份、公开状态和归档状态。')
    head = output('gh', 'api', f'repos/{REPO}/commits/main', '--jq', '.sha')
    require(head == commit, '请先将准备发布的提交合入远端 main。')
    tags = output('gh', 'api', f'repos/{REPO}/tags', '--paginate', '--jq', '.[].name')
    check_new_version(version, tags.splitlines())
    releases = output('gh', 'api', f'repos/{REPO}/releases', '--paginate', '--jq', '.[].tag_name')
    check_new_version(version, releases.splitlines())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--publish', metavar='X.Y.Z', help='发布一个未使用过的新版本')
    opts = parser.parse_args()
    manifest = json.loads((ROOT / 'src/manifest.json').read_text())
    version = manifest['version']
    require(re.fullmatch(SEMVER, version), '稳定版清单需要使用三段数字版本号。')
    require(manifest['applications']['zotero']['id'] == 'duoread@local.reader', '插件标识有误。')
    require(not output('git', 'status', '--porcelain'), '请先提交拟发布的改动。')
    commit = output('git', 'rev-parse', 'HEAD')
    notes_file = (ROOT / 'CHANGELOG.md').read_text()
    marker = '\n## ' + version + '\n'
    require(notes_file.count(marker) == 1, '请在 CHANGELOG.md 中填写该版本的更新内容。')
    notes = notes_file.split(marker, 1)[1].split('\n## ', 1)[0].strip()
    require(notes, '版本说明为空。')
    if opts.publish is not None:
        require(opts.publish == version, '指定的版本号与插件清单不一致。')
        preflight(version, commit)

    run('node', '--test', *sorted((ROOT / 'tests').glob('*.test.cjs')))
    run(sys.executable, 'build.py')
    run('node', '--check', 'build/bootstrap.js')
    src = ROOT / 'build/DuoRead.xpi'
    with zipfile.ZipFile(src) as package:
        require(package.testzip() is None and json.loads(package.read('manifest.json')) == manifest,
                'XPI 校验失败。')
    name = 'DuoRead-' + version
    folder = ROOT / 'build' / name
    folder.mkdir(parents=True, exist_ok=True)
    installer = folder / (name + '.xpi')
    source = folder / (name + '-source.zip')
    sums = folder / 'SHA256SUMS.txt'
    shutil.copyfile(src, installer)
    run('git', 'archive', '--format=zip', '--prefix=' + name + '/', '--output=' + str(source),
        commit, '--', 'src', 'native', 'tests', 'docs', 'README.md', 'CHANGELOG.md',
        'build.py', 'release.py', '.gitignore')
    sums.write_text(''.join(f'{sha256(p)}  {p.name}\n' for p in (installer, source)))
    print(folder, flush=True)
    if opts.publish is None:
        return

    require(output('git', 'rev-parse', 'HEAD') == commit and not output('git', 'status', '--porcelain'),
            '构建期间源码发生变化，已停止发布。')
    assets = [installer, source, sums]
    tag = 'v' + version
    run('gh', 'release', 'create', tag, '--repo', REPO, '--target', commit, '--latest',
        '--title', 'DuoRead ' + tag, '--notes', notes, *assets)
    release = json.loads(output('gh', 'api', f'repos/{REPO}/releases/tags/{tag}'))
    uploaded = {a['name']: a['digest'] for a in release['assets'] if a['state'] == 'uploaded'}
    require(uploaded == {p.name: 'sha256:' + sha256(p) for p in assets},
            '附件与本机校验值不符，请检查该 Release。')
    require(output('gh', 'api', f'repos/{REPO}/commits/{tag}', '--jq', '.sha') == commit,
            '远端标签与发布提交不一致。')
    print('发布校验通过', release['html_url'])


if __name__ == '__main__':
    main()
