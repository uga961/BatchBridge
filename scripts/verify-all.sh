#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "=== 1. Building @batchbridge/shared ==="
npm run build --workspace=@batchbridge/shared

echo "=== 2. Running TypeScript checks ==="
npm run typecheck

echo "=== 3. Running Backend & Shared tests ==="
npm test

if command -v flutter >/dev/null 2>&1 && [ -d "$ROOT_DIR/apps/mobile" ]; then
  echo "=== 4. Running Flutter analyze & tests ==="
  cd "$ROOT_DIR/apps/mobile"
  flutter pub get
  flutter analyze
  flutter test
else
  echo "=== 4. Skipping Flutter checks (SDK or apps/mobile missing) ==="
fi

echo "=== All configured checks passed ==="
