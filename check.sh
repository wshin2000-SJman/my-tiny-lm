#!/bin/sh
# 빌드하고 모든 시험을 돌린다. 사용: ./check.sh. 브라우저 시험은 도커의 메모리가 모자라지 않게 둘씩 함께 돌린다.
cd "$(dirname "$0")" || exit 1
log=$(mktemp -d)
trap 'rm -r "$log"' EXIT
./build.sh || exit 1
bad=0
together() {
  n=0; jobs_=""
  for one in "$@"; do n=$((n + 1)); $one > "$log/$n" 2>&1 & jobs_="$jobs_ $!"; done
  for job in $jobs_; do wait "$job" || bad=1; done
  for i in $(seq $n); do cat "$log/$i"; done
}
engine() { PATH="$HOME/.cargo/bin:$PATH" cargo test --offline --quiet; }
code() { docker run --rm --network none -v "$PWD:/app:ro" -w /app node:22-alpine sh -c 'node --test --test-reporter=dot tests/*.test.mjs'; }
ui() { docker run --rm --network none -v "$PWD:/app:ro" --entrypoint python sj-monolith-test:py312-node "/app/tests/$1.py"; }
together engine code
together "ui ui_check" "ui ui_stages"
together "ui ui_workshop" "ui ui_english"
[ $bad = 0 ] && echo "모두 통과" || { echo "실패한 시험이 있어요"; exit 1; }
