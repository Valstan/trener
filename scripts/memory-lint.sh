#!/usr/bin/env bash
# memory-lint — гейт потолков файлов памяти (мандат Мозга 2026-11-30, решение владельца
# 30.11, brain docs/DECISIONS.md D-265).
#
# Зачем: у handoff не было потолка, и он вырос в журнал (73 КБ) вместо стикера о нитке.
# Потолки подняты решением владельца:
#   docs/PENDING_FOLLOWUPS.md — 100 КБ (индекс «что заделано и что отложено»)
#   docs/GOTCHAS.md           — 100 КБ (индекс грабель)
#   docs/COMPLETED.md         — 300 КБ (журнал выполненного)
#   docs/SESSION_HANDOFF.md   — 64 КБ (сетка) и ≤16 КБ как рабочий размер стикера
#
# Формат прежний (ADR-0013 «индекс + кучки»): handoff — стикер о нитке (что сделано, что
# дальше, что нужно от владельца); всё, что переживает две сессии, живёт в своём доме
# (PENDING / GOTCHAS / COMPLETED / письмо / git log), а в handoff остаётся ссылка.
#
# Запуск: bash scripts/memory-lint.sh   (из любого места внутри репо; exit 1 при превышении)

set -u
cd "$(git rev-parse --show-toplevel)"

fails=0
fail() { # $1 — что не так
  echo "== $1"
  fails=$((fails + 1))
}

check() { # $1 — файл, $2 — потолок в КБ, $3 — рабочий размер в КБ (мягкий) или пусто
  local file="$1" cap="$2" soft="${3:-}"
  if [ ! -f "$file" ]; then
    fail "нет файла памяти: $file"
    return
  fi
  local bytes
  bytes=$(wc -c < "$file")
  if [ "$bytes" -gt $((cap * 1024)) ]; then
    fail "$file: $((bytes / 1024)) КБ > потолка ${cap} КБ — файл стал журналом, а не стикером; выноси в свой дом (PENDING / GOTCHAS / COMPLETED / git log)"
  elif [ -n "$soft" ] && [ "$bytes" -gt $((soft * 1024)) ]; then
    echo "⚠️  $file: $((bytes / 1024)) КБ > рабочего размера ${soft} КБ — хandoff должен быть стикером, а не пересказом"
    echo "    (потолок ${cap} КБ держится, но читать такой файл дорого)"
  else
    echo "ok: $file — $((bytes / 1024)) КБ / потолок ${cap} КБ"
  fi
}

check docs/SESSION_HANDOFF.md 64 16
check docs/PENDING_FOLLOWUPS.md 100
check docs/GOTCHAS.md 100
check docs/COMPLETED.md 300

if [ "$fails" -gt 0 ]; then
  echo
  echo "memory-lint: $fails находок — потолки файлов памяти превышены (мандат 30.11, D-265)."
  exit 1
fi
echo "memory-lint: файлы памяти в потолках."
