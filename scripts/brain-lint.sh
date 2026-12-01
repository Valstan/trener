#!/usr/bin/env bash
# brain-lint — гейт правила «изменился проект — изменилась карта».
#
# Правило без гейта — пожелание (образец #460 из пула Мозга, п.4). Этот скрипт
# делает его проверяемым: он падает, если
#   1) обязательные документы системы мозга проекта отсутствуют;
#   2) правило «изменился проект — изменилась карта» не записано в правилах
#      проекта (AGENTS.md) или линза/реестр на него не ссылаются;
#   3) в реестре экспертов потерялась какая-либо из девяти ролей;
#   4) документ системы мозга ссылается на несуществующий путь (ссылка =
#      «каждый путь, названный в линзе, обязан существовать»);
#   5) линза называет путь в коде (web/src/..., docs/..., scripts/..., .claude/...),
#      которого в репозитории нет — то есть линза разошлась с кодом.
#
# Проверки 4 и 5 — это и есть «линза не расходится с кодом»: они ловят и битую
# ссылку, и переименованный модуль, о котором линза молчит.
#
# Запуск: bash scripts/brain-lint.sh   (из любого места внутри репо; exit 1 при находках)
#
# Ссылка на соседний репозиторий (brain_matrica) не проверяется: он read-only и может
# отсутствовать на этой машине — это не расхождение линзы с кодом.

set -u
cd "$(git rev-parse --show-toplevel)"

LENS="docs/project-lens.md"
POSTULATES="docs/project-postulates.md"
ROSTER="docs/expert-council.md"
MEMO=".claude/commands/council.md"
DRYRUN="docs/council-dry-run.md"
DOCS=("$LENS" "$POSTULATES" "$ROSTER" "$MEMO" "$DRYRUN")

fails=0

fail() { # $1 — что не так
  echo "== $1"
  fails=$((fails + 1))
}

# 1. Обязательные документы на месте.
for f in "${DOCS[@]}"; do
  [ -f "$f" ] || fail "нет обязательного документа системы мозга: $f"
done
if [ "$fails" -gt 0 ]; then
  echo
  echo "brain-lint: обязательные документы системы мозга отсутствуют — правило «изменился проект — изменилась карта» нечем исполнять."
  exit 1
fi

# 2. Правило записано в правилах проекта, и слои связаны ссылками.
grep -q 'изменился проект' AGENTS.md || fail "в AGENTS.md нет правила «изменился проект — изменилась карта»"
for target in "project-lens.md" "project-postulates.md" "expert-council.md"; do
  grep -q "$target" AGENTS.md || fail "AGENTS.md не ссылается на $target — система мозга не подключена к правилам проекта"
done
for target in "$POSTULATES" "$ROSTER" "$MEMO" "$DRYRUN"; do
  grep -q "$(basename "$target")" "$LENS" || fail "линза не ссылается на $(basename "$target") — слои системы не связаны"
done
grep -q 'project-lens.md' "$ROSTER" || fail "реестр экспертов не ссылается на линзу"
grep -q 'project-postulates.md' "$ROSTER" || fail "реестр экспертов не ссылается на постулаты"

# 3. Все девять ролей на месте.
for role in "Координатор" "Программист" "Разведчик" "Критик" "Тестер" "антропогенез" "Шут" "эффективности и дублям" "нужности"; do
  grep -q "$role" "$ROSTER" || fail "в реестре экспертов нет роли: $role"
done

# 4. Ссылки из документов системы мозга ведут в существующие файлы.
for f in "${DOCS[@]}"; do
  dir="$(dirname "$f")"
  links="$(grep -oE '\]\([^)]+\)' "$f" 2>/dev/null | sed -e 's/^](//' -e 's/)$//' || true)"
  while IFS= read -r link; do
    [ -z "$link" ] && continue
    case "$link" in
      http:*|https:*|mailto:*|'#'*) continue ;;
    esac
    case "$link" in
      *brain_matrica*) continue ;;   # соседний репозиторий — read-only, вне нашего контроля
    esac
    clean="${link%%#*}"
    [ -z "$clean" ] && continue
    if [ ! -e "$dir/$clean" ]; then
      fail "битая ссылка: $f -> $link"
    fi
  done <<< "$links"
done

# 5. Линза не расходится с кодом: названные в ней пути существуют.
paths="$(grep -oE '`[A-Za-z0-9_./()\-]+`' "$LENS" 2>/dev/null | tr -d '`' | sort -u || true)"
while IFS= read -r p; do
  [ -z "$p" ] && continue
  case "$p" in
    web/*|docs/*|scripts/*|.claude/*|.github/*|deploy/*|mailbox/*) ;;
    *) continue ;;
  esac
  case "$p" in
    *'*'*|*'<'*|*'>'*) continue ;;   # плейсхолдеры (например, docs/machines/<hostname>.md)
  esac
  if [ ! -e "$p" ]; then
    fail "линза ссылается на несуществующий путь: $p"
  fi
done <<< "$paths"

if [ "$fails" -gt 0 ]; then
  echo
  echo "brain-lint: $fails находок — система мозга разошлась с проектом (линза/реестр/правило)."
  exit 1
fi
echo "brain-lint: система мозга согласована (линза, постулаты, реестр, правило — на месте)."
