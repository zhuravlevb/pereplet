# Called by start.sh, after the service is ready.
configure_client() {
  local name=$1 file=$2 skill=$3 answer action
  action=${agent_action:-install}
  if [[ -z "$agent_action" && -e "$config/clients/$name.json" ]]; then return; fi
  if [[ "$action" = remove && ! -f "$config/clients/$name.json" ]]; then return; fi
  [[ ! -L "$file" && ! -L "$skill" ]] || fail "Проверьте пути профиля"
  printf '\n%s · %s\n  %s\n  %s\n  %s\n' "$name" "$action" "$file" "$skill" "Копия · $config/backups"
  printf 'Изменить эти файлы? [y/N] '
  if ! read -r answer; then echo; return; fi
  case "$answer" in y|Y|yes|да|Да) ;; *) echo "Без изменений"; return ;; esac
  guard "$(canonical_folder "$(dirname -- "$file")")/$(basename -- "$file")"
  guard "$(canonical_folder "$skill")"
  mkdir -p "$config/staging" "$skill" "$(dirname "$file")"
  (
    stage=$(mktemp -d "$config/staging/client.XXXXXXXX")
    staged="$stage/$name"
    draft=""
    cleanup_client_stage() {
      if [[ -n "$draft" ]]; then rm -f -- "$draft"; fi
      rm -f -- "$staged" "$staged.before"
      rmdir "$stage"
    }
    trap cleanup_client_stage EXIT
    present=0
    if [[ -f "$file" ]]; then
      present=1
      cat "$file" > "$staged"
    else
      [[ ! -e "$file" ]] || fail "Проверьте файл настроек клиента."
      : > "$staged"
    fi
    cp "$staged" "$staged.before"
    "${isolated[@]}" --mount "type=bind,source=$skill,target=/skill" pereplet-local:0.1.1 python -m scripts.agents "$name" "$action" "${stage##*/}"
    if ! cmp -s "$staged" "$staged.before"; then
      if [[ -L "$file" || ( "$present" = 0 && -e "$file" ) ]] ||
         { [[ "$present" = 1 ]] && ! cmp -s "$file" "$staged.before"; }; then
        fail "Кто-то изменил профиль во время установки. Проверьте копию в $config/backups."
      fi
      draft=$(mktemp "$file.pereplet.XXXXXX")
      cat "$staged" > "$draft"
      chmod 600 "$draft"
      mv "$draft" "$file"
      draft=""
    fi
  )
}
codex_dir="${CODEX_HOME:-$home/.codex}"
claude_dir="${CLAUDE_CONFIG_DIR:-$home/.claude}"
claude_file="${CLAUDE_CONFIG_DIR:-$home}/.claude.json"
if [[ "$agent_client" = codex ]] || { [[ "$agent_client" = auto ]] && { [[ -d "$codex_dir" ]] || command -v codex >/dev/null; }; }; then
  configure_client codex "$codex_dir/config.toml" "$home/.agents/skills/pereplet"
fi
if [[ "$agent_client" = claude ]] || { [[ "$agent_client" = auto ]] && { [[ -d "$claude_dir" || -f "$claude_file" ]] || command -v claude >/dev/null; }; }; then
  configure_client claude "$claude_file" "$claude_dir/skills/pereplet"
fi
