#!/usr/bin/env bash
# macOS ships Bash 3.2. Keep the launcher portable and never source a user .env.
set -euo pipefail
umask 077
root=$(cd -P -- "$(dirname -- "$0")" && pwd)
cd "$root"
fail() { printf '%s\n' "Pereplet · $*" >&2; exit 1; }
canonical_folder() {
  local p="$1" suffix="" name
  [[ "$p" = /* && "$p" != *","* && "$p" != *$'\t'* && "$p" != *$'\n'* ]] || fail "Укажите абсолютный путь без запятых."
  while [[ ! -d "$p" ]]; do
    [[ ! -L "$p" && ! -e "$p" && "$p" != / ]] || fail "Проверьте папку $p"
    name=$(basename -- "$p")
    [[ "$name" != "." && "$name" != ".." ]] || fail "Проверьте путь $p"
    suffix="/$name$suffix"
    p=$(dirname -- "$p")
  done
  printf '%s%s\n' "$(cd -P -- "$p" && pwd)" "$suffix"
}
overlaps() {
  local a b
  a=$(printf '%s/' "$1" | tr '[:upper:]' '[:lower:]')
  b=$(printf '%s/' "$2" | tr '[:upper:]' '[:lower:]')
  [[ "$a" = "$b"* || "$b" = "$a"* ]]
}
guard() {
  local p=$1
  [[ "$p" != / && "$p" != "$home" && "$home/" != "$p/"* ]] || fail "Нужна отдельная папка."
  if overlaps "$p" "$root" || overlaps "$p" "$source_dir"; then fail "Путь пересекается с репозиторием · $p"; fi
}
home=$(canonical_folder "$HOME")
source_dir=$(canonical_folder "${HSEDESIGN_AGENTS_DIR:-$(dirname "$root")/hsedesign-agents}")
config=$(canonical_folder "${PEREPLET_CONFIG:-$home/.config/pereplet}")
guard "$config"
[[ ! -L "$root/dist" ]] || fail "Проверьте dist."
[[ ! -L .env ]] || fail "Проверьте .env."
for file in "$config" "$config/keys" "$config/data" "$config/libraries.tsv" "$config/mounts.json" "$config/profile" "$config/browser.json" "$config/staging" "$config/clients" "$config/backups"; do
  [[ ! -L "$file" ]] || fail "Ссылки в настройках не поддерживаются · $file"
done
if [[ -f .env && -z "${PEREPLET_HOME:-}" ]]; then
  PEREPLET_HOME=$(sed -n 's/^PEREPLET_HOME=//p' .env | tail -1 | tr -d '\r')
  PEREPLET_HOME=${PEREPLET_HOME#\"}; PEREPLET_HOME=${PEREPLET_HOME%\"}
fi
args=()
if [[ -n "${PEREPLET_HOME:-}" ]]; then
  main=$(canonical_folder "$PEREPLET_HOME")
  args+=(--explicit)
else
  main=$(canonical_folder "$home/Pereplet")
  if overlaps "$main" "$root" || overlaps "$main" "$source_dir" || [[ -e "$main/.git" ]]; then
    main=$(canonical_folder "$home/Pereplet Projects")
  fi
fi
valid_library() {
  guard "$1"
  if overlaps "$1" "$config" || [[ -e "$1/.git" ]]; then fail "Проверьте папку библиотеки · $1"; fi
}
valid_library "$main"
default_start=0
if [[ $# -eq 0 ]]; then default_start=1; fi
action=${1:-start}
agent_action=""
agent_client=auto
case "$action" in
  start) ;;
  library)
    case "${2:-}" in
      add)
        [[ -n "${3:-}" ]] || fail "library add /path/to/folder"
        extra=$(canonical_folder "$3")
        valid_library "$extra"
        args+=(--add "$extra")
        ;;
      remove) args+=(--remove "${3:?Укажите ID библиотеки}") ;;
      list) if [[ -f "$config/libraries.tsv" ]]; then cat "$config/libraries.tsv"; exit; fi ;;
      *) fail "library add /path/to/folder | remove ID | list" ;;
    esac ;;
  browser)
    [[ "${2:-}" = on || "${2:-}" = local || "${2:-}" = off ]] || fail "browser local | on [https://site] | off"
    args+=(--browser "$2"); shift 2
    for origin in "$@"; do args+=(--origin "$origin"); done ;;
  agents)
    agent_action="${2:-install}"; agent_client="${3:-auto}"
    [[ "$agent_action" = install || "$agent_action" = remove ]] || fail "agents install | remove"
    [[ "$agent_client" = auto || "$agent_client" = codex || "$agent_client" = claude ]] || fail "agents install [codex|claude]"
    ;;
  stop) docker compose -p pereplet --profile browser stop; exit ;;
  *) fail "start | stop | library | browser | agents" ;;
esac
docker info >/dev/null 2>&1 || fail "Запустите Docker Desktop."
docker compose version >/dev/null || fail "Нужен Docker Compose v2."
run_as="$(id -u):$(id -g)"

if [[ -f "$config/libraries.tsv" ]]; then
  while IFS=$'\t' read -r lid path; do
    if [[ ! -d "$path" ]]; then args+=(--offline "$lid"); continue; fi
    [[ "$(canonical_folder "$path")" = "$path" ]] || fail "Путь изменён · $path"
    valid_library "$path"
  done < "$config/libraries.tsv"
fi
mkdir -p "$config" "$root/dist"
if [[ ! -f "$config/libraries.tsv" || -n "${PEREPLET_HOME:-}" ]]; then mkdir -p "$main"; fi
if [[ -n "${extra:-}" ]]; then mkdir -p "$extra"; fi
build=(docker build)
if [[ -f prebuilt/extension/manifest.json ]]; then
  build+=(--build-arg UI_SOURCE=prebuilt)
  args+=(--prebuilt)
fi
if [[ -n "${PEREPLET_BUILD_CA:-}" ]]; then
  build+=(--secret "id=proxy_ca,src=$PEREPLET_BUILD_CA")
  args+=(--ca "$PEREPLET_BUILD_CA")
fi
image=pereplet-local:0.1.1
if [[ -f prebuilt/extension/manifest.json && -d images ]]; then
  # A release for the local Docker engine already includes the full runtime.
  case "$(docker info --format '{{.Architecture}}')" in
    arm64|aarch64) arch=arm64 ;;
    amd64|x86_64) arch=amd64 ;;
    *) fail "Нет готового образа для этой платформы." ;;
  esac
  bundle="images/app-linux-$arch"
  [[ -f "$bundle.sha256" && -f "$bundle.tar.gz" && ! -L "$bundle.tar.gz" ]] ||
    fail "Нужна сборка Pereplet для $arch. Распакуйте ZIP для этой платформы целиком."
  read -r expected expected_id < "$bundle.sha256"
  [[ "$expected" =~ ^[0-9a-f]{64}$ && "$expected_id" =~ ^[0-9a-f]{64}$ ]] ||
    fail "Не удалось прочитать контрольную сумму сборки."
  tagged="$image-$arch"
  # A load can change the manifest ID between Docker's classic and containerd stores.
  if [[ "$(docker image inspect --format '{{.Config.Labels.pereplet_build}}' "$tagged" 2>/dev/null || true)" != "$expected_id" ]]; then
    if command -v sha256sum >/dev/null; then
      sum=$(sha256sum < "$bundle.tar.gz")
    else
      sum=$(shasum -a 256 < "$bundle.tar.gz")
    fi
    [[ "${sum%% *}" = "$expected" ]] || fail "Контрольная сумма образа Pereplet не совпала. Проверьте ZIP."
    docker image load --input "$bundle.tar.gz"
    [[ "$(docker image inspect --format '{{.Config.Labels.pereplet_build}}' "$tagged")" = "$expected_id" ]] ||
      fail "Проверьте версию образа Pereplet."
  fi
  docker image tag "$tagged" "$image"
else
  "${build[@]}" --target app -t "$image" .
fi
start_local_browser() {
  local private_node runner node_bin
  private_node=installed
  if ! command -v node >/dev/null || ! node -e 'process.exit(+process.versions.node.split(".")[0]>=22?0:1)'; then
    case "$(uname -s)-$(uname -m)" in
      Darwin-arm64) private_node=darwin-arm64 ;;
      Darwin-x86_64) private_node=darwin-x64 ;;
      Linux-x86_64) private_node=linux-x64 ;;
      Linux-aarch64|Linux-arm64) private_node=linux-arm64 ;;
      *) echo "Для этой платформы используйте browser on." >&2; return 1 ;;
    esac
    echo "Для модуля нужен Node.js 22 или новее. Pereplet загрузит свою копию в dist."
  fi
  runner="$root/dist/worker-$private_node"
  [[ ! -L "$runner" && "$runner" != *,* ]] || fail "Проверьте папку dist."
  "${build[@]}" --target native-worker --build-arg "HOST_NODE=$private_node" --output "type=local,dest=$runner" . || return 1
  node_bin=node
  if [[ "$private_node" != installed ]]; then node_bin="$runner/runtime/bin/node"; fi
  "$node_bin" "$runner/worker.mjs" --start-local "$config"
}
# Bind-mount IDs can differ under a rootless engine. Use the actual folder owner.
case "$(docker info --format '{{.SecurityOptions}}')" in
  *rootless*) run_as=$(docker run --rm --network none --cap-drop ALL --mount "type=bind,source=$config,target=/state,readonly" pereplet-local:0.1.1 stat -c '%u:%g' /state) ;;
esac
isolated=(docker run --rm --network none --user "$run_as" --cap-drop ALL --security-opt no-new-privileges
  --mount "type=bind,source=$config,target=/state")
echo "Библиотеки Pereplet"
"${isolated[@]}" --mount "type=bind,source=$root/dist,target=/output" pereplet-local:0.1.1 python -m scripts.manage \
  --user "$run_as" --home "$home" --code "$root" --config "$config" --main "$main" --source "$source_dir" ${args[@]+"${args[@]}"}
compose=(docker compose -p pereplet -f "$root/compose.yaml" -f "$config/mounts.json")
if [[ "$(cat "$config/profile")" = browser ]]; then
  "${compose[@]}" --profile browser build browser
  "${compose[@]}" --profile browser up -d --no-build --wait --wait-timeout 160
else
  if [[ -n "$("${compose[@]}" --profile browser ps -q browser)" ]]; then "${compose[@]}" --profile browser stop browser; fi
  "${compose[@]}" up -d --no-build --wait --wait-timeout 120 app
fi
printf '\nPereplet · http://127.0.0.1:8765\n%s\n%s\n%s\n' \
  "Расширение   $root/dist/extension/manifest.json" "Ключ         $config/keys/extension.key" \
  "MCP          http://127.0.0.1:8765/mcp"
# The core stays usable if dependencies cannot be built offline or the host
# has no supported browser. A direct browser command still reports failure.
if [[ "$(cat "$config/profile")" = local && ( "$action" = start || "$action" = browser ) ]]; then
  if ! start_local_browser; then
    [[ "$action" != browser ]] || fail "Не удалось подключить локальный браузер."
    echo "Pereplet запущен без проверки превью. Повторите ./start.sh browser local или выберите browser off." >&2
  fi
fi
if [[ -n "$agent_action" || ( -t 0 && "$default_start" = 1 ) ]]; then
  source "$root/scripts/agents.sh"
fi
