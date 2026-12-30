// Rust를 WebAssembly로 빌드하고, 화면·글꼴·그림과 함께 HTML 파일 하나로 묶는다.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('./', import.meta.url);
const read = path => readFileSync(new URL(path, root));
const text = path => read(path).toString('utf8');
const base64 = path => read(path).toString('base64');

execFileSync('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown'], {
  cwd: fileURLToPath(root),
  stdio: 'inherit'
});

const parts = {
  STYLE: text('web/style.css').replace('{{FONT}}', () => `data:font/woff2;base64,${base64('assets/D2Coding.woff2')}`),
  LOGO_32: `data:image/png;base64,${base64('assets/logo-32.png')}`,
  LOGO_192: `data:image/png;base64,${base64('assets/logo-192.png')}`,
  FONT_LICENSE: text('assets/D2Coding-OFL.txt').replace(/&/g, '&amp;').replace(/</g, '&lt;'),
  ENGINE: text('web/engine.js'),
  WASM: base64('target/wasm32-unknown-unknown/release/my_tiny_lm.wasm'),
  MLP: text('web/mlp.html'),
  ATTENTION: text('web/attention.html'),
  AUTODIFF: text('web/autodiff.html'),
  WORKSHOP: text('web/workshop.html'),
  APP: ['common', 'bigram', 'net', 'mlp', 'attention', 'autodiff', 'workshop-model', 'workshop', 'terminal', 'app'].map(name => text(`web/${name}.js`)).join('\n')
};

const html = text('web/index.html').replace(/\{\{(\w+)\}\}/g, (_, key) => {
  if (!(key in parts)) throw new Error(`모르는 자리 표시: ${key}`);
  return parts[key];
});

mkdirSync(new URL('dist/', root), { recursive: true });
const out = new URL('dist/my-tiny-lm.html', root);
writeFileSync(out, html);
console.log(`${fileURLToPath(out)} (${(Buffer.byteLength(html) / 1e6).toFixed(1)} MB)`);
