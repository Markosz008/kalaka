#!/usr/bin/env bash
set -euo pipefail

MSG="${1:-fix: ellenorzott frissites}"

if [ -n "$(git status --porcelain)" ]; then
  if git status --porcelain | grep -qE '^\?\? \.env'; then
    echo "HIBA: nem kovetett .env fajl talalhato!"
    exit 1
  fi
fi

echo "1/5: Leaflet ellenorzes..."
if grep -rnI "leaflet" src/ vite.config.js 2>/dev/null; then
  echo "HIBA: Regi leaflet hivatkozas maradt a kodban!"
  exit 1
fi

echo "2/5: Kodellenorzes (ESLint)..."
if [ ! -x node_modules/.bin/eslint ]; then
  echo "HIBA: az ESLint nincs telepitve. Futtasd egyszer:"
  echo "  npm install -D eslint@^9 @eslint/js@^9 globals eslint-plugin-react eslint-plugin-react-hooks"
  exit 1
fi
npm run lint

echo "3/5: Unit tesztek futtatasa..."
npm test

echo "4/5: Production build ellenorzese..."
npm run build

echo "5/5: Commit es push main-re (a CI/CD vegzi a deployt)..."
git add -A
git reset -- .env .env.local .env.production 2>/dev/null || true
if git diff --cached --quiet; then
  echo "Nincs commitolhato valtozas."
  exit 0
fi
echo "Ezek a fajlok kerulnek fel:"
git diff --cached --name-status
git commit -m "$MSG"
git push origin main
echo "Kesz! A GitHub Actions CI/CD elinditotta az elesitest."
