#!/usr/bin/env bash
# Usage: lab/gate/run.sh <path to a t8y2/dbx checkout>
# Compiles DBX's SQL classifier in a container and checks every adapter query.
set -euo pipefail
dbx="$(cd "$1" && pwd)"
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

mkdir -p "$work/harness" "$work/sql"
cp -r "$here/Cargo.toml" "$here/src" "$work/harness/"
cp "$dbx/Cargo.lock" "$work/harness/"
node "$here/dump-queries.ts" "$work/sql"

docker run --rm \
  -v "$work/harness:/work/harness" -v "$work/sql:/work/sql:ro" -v "$dbx:/work/dbx:ro" \
  -v dbx-gate-cargo:/usr/local/cargo/registry -v dbx-gate-target:/work/target \
  -e CARGO_TARGET_DIR=/work/target -w /work/harness \
  rust:1-slim sh -c 'cargo run --quiet -- /work/sql/*.sql; status=$?; rm -f Cargo.lock; exit $status'
