// 把 Tauri 构建产物 + 运行期资源打成一个 brotli 压缩的 tar（payload.tar.br），
// 由安装器内嵌进 setup exe，安装时解到目标目录。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import tar from 'tar-stream';

const here = import.meta.dirname;
const repoRoot = path.resolve(here, '..', '..');
const outDir = path.resolve(here, '..', 'src-tauri', 'payload');
const outFile = path.join(outDir, 'payload.tar.br');

const ocrDir = path.join(repoRoot, 'resources', 'ocr');

const entries = [];
const push = (src, name) => entries.push({ src, name });

push(path.join(repoRoot, 'src-tauri', 'target', 'release', 'AutoLogin.exe'), 'AutoLogin.exe');
push(path.join(repoRoot, 'dist-backend', 'backend.cjs'), 'backend/backend.cjs');
push(path.join(repoRoot, 'src-tauri', 'resources', 'bin', 'node.exe'), 'bin/node.exe');
for (const name of fs.readdirSync(ocrDir)) {
  push(path.join(ocrDir, name), 'ocr/' + name);
}
push(path.join(repoRoot, 'resources', 'icon.ico'), 'icon.ico');
push(path.join(repoRoot, 'resources', 'icon.png'), 'icon.png');
push(path.join(repoRoot, 'resources', 'icon-database.ico'), 'icon-database.ico');
push(path.join(repoRoot, 'resources', 'update-config.json'), 'update-config.json');
push(path.join(repoRoot, 'PRIVACY.md'), 'PRIVACY.md');

const missing = entries.filter((e) => !fs.existsSync(e.src));
if (missing.length) {
  console.error('缺少这些文件，先跑 npm run build：');
  for (const m of missing) console.error('  ' + m.src);
  process.exit(1);
}

const pack = tar.pack();
const chunks = [];
pack.on('data', (c) => chunks.push(c));
const done = new Promise((resolve, reject) => {
  pack.on('end', resolve);
  pack.on('error', reject);
});

let total = 0;
for (const entry of entries) {
  const stat = fs.statSync(entry.src);
  total += stat.size;
  const buf = fs.readFileSync(entry.src);
  await new Promise((resolve, reject) => {
    pack.entry({ name: entry.name, size: buf.length, mode: 0o644 }, buf, (err) =>
      err ? reject(err) : resolve(),
    );
  });
}
pack.finalize();
await done;

const tarBuf = Buffer.concat(chunks);
const compressed = zlib.brotliCompressSync(tarBuf, {
  params: {
    [zlib.constants.BROTLI_PARAM_QUALITY]: 6,
    [zlib.constants.BROTLI_PARAM_SIZE_HINT]: tarBuf.length,
  },
});

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outFile, compressed);

const mb = (n) => (n / 1024 / 1024).toFixed(2) + ' MB';
console.log('文件数 ' + entries.length + '，原始 ' + mb(total) + '，tar ' + mb(tarBuf.length) + '，brotli ' + mb(compressed.length));
console.log('输出 ' + outFile);
