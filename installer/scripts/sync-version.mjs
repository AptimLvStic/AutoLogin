// 发布时把根 package.json 的版本号同步到安装器的两处：
// installer.config.json（界面显示）与 src-tauri/tauri.conf.json（exe 版本）。
import fs from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname;
const repoRoot = path.resolve(here, '..', '..');
const version = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;

if (!/^\d+\.\d+\.\d+/.test(version)) {
  console.error('根 package.json 的版本号看起来不对：' + version);
  process.exit(1);
}

const targets = [
  {
    file: path.join(repoRoot, 'installer', 'installer.config.json'),
    pattern: /("appVersion"\s*:\s*")[^"]*(")/,
  },
  {
    file: path.join(repoRoot, 'installer', 'src-tauri', 'tauri.conf.json'),
    pattern: /("version"\s*:\s*")[^"]*(")/,
  },
];

for (const target of targets) {
  const before = fs.readFileSync(target.file, 'utf8');
  if (!target.pattern.test(before)) {
    console.error('找不到版本号字段：' + target.file);
    process.exit(1);
  }
  const after = before.replace(target.pattern, '$1' + version + '$2');
  if (after !== before) {
    fs.writeFileSync(target.file, after, 'utf8');
    console.log('已更新 ' + path.relative(repoRoot, target.file) + ' → ' + version);
  } else {
    console.log('无需修改 ' + path.relative(repoRoot, target.file));
  }
}
console.log('安装器版本：' + version);
