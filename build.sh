#!/bin/sh
# Node.js가 없는 컴퓨터용: 엔진은 여기서 만들고, 묶기는 도커의 Node.js로 한다.
set -e
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"
cargo build --quiet --offline --release --target wasm32-unknown-unknown
docker run --rm --network none -e SKIP_CARGO=1 -v "$PWD:/app" -w /app node:22-alpine node build.mjs
