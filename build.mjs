// Rust를 WebAssembly로 빌드하고, 화면·글꼴·그림과 함께 HTML 파일 하나로 묶는다.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('./', import.meta.url);
const read = path => readFileSync(new URL(path, root));
const text = path => read(path).toString('utf8');
const base64 = path => read(path).toString('base64');

// 엔진을 이미 만들었으면 SKIP_CARGO=1로 건너뛴다(build.sh).
if (!process.env.SKIP_CARGO) {
  execFileSync('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown'], {
    cwd: fileURLToPath(root),
    stdio: 'inherit'
  });
}

const fill = (html, parts) => html.replace(/\{\{(\w+)\}\}/g, (_, key) => {
  if (!(key in parts)) throw new Error(`모르는 자리 표시: ${key}`);
  return parts[key];
});

const assets = {
  LOGO_32: `data:image/png;base64,${base64('assets/logo-32.png')}`,
  LOGO_192: `data:image/png;base64,${base64('assets/logo-192.png')}`,
  FONT_LICENSE: text('assets/D2Coding-OFL.txt').replace(/&/g, '&amp;').replace(/</g, '&lt;')
};
const page = folder => fill(text(`${folder}page.html`), {
  ...assets,
  MLP: text(`${folder}mlp.html`),
  ATTENTION: text(`${folder}attention.html`),
  AUTODIFF: text(`${folder}autodiff.html`),
  WORKSHOP: text(`${folder}workshop.html`)
});

const html = fill(text('web/index.html'), {
  ...assets,
  STYLE: text('web/style.css').replace('{{FONT}}', () => `data:font/woff2;base64,${base64('assets/D2Coding.woff2')}`),
  LANG: text('web/lang.js'),
  PAGE: page('web/'),
  PAGE_EN: page('web/en/'),
  ENGINE: text('web/engine.js'),
  WASM: base64('target/wasm32-unknown-unknown/release/my_tiny_lm.wasm'),
  APP: ['common', 'bigram', 'net', 'mlp', 'attention', 'autodiff', 'workshop-model', 'workshop', 'terminal', 'app'].map(name => text(`web/${name}.js`)).join('\n')
});

mkdirSync(new URL('dist/', root), { recursive: true });
const out = new URL('dist/my-tiny-lm.html', root);
writeFileSync(out, html);
console.log(`${fileURLToPath(out)} (${(Buffer.byteLength(html) / 1e6).toFixed(1)} MB)`);
