#!/usr/bin/env bash
# Diffs each file in src/portal/next against the file it replaces in src/portal.
#
#   scripts/diff-portal-next.sh                  every pair, without tests
#   scripts/diff-portal-next.sh --tests          tests too
#   scripts/diff-portal-next.sh Verify           only paths containing "Verify"
#   scripts/diff-portal-next.sh --stat           any other flag goes to git diff
set -euo pipefail
cd "$(dirname "$0")/../src/portal"

tests=false
filter=""
flags=()
for arg in "$@"; do
	case "$arg" in
		--tests) tests=true ;;
		-*) flags+=("$arg") ;;
		*) filter="$arg" ;;
	esac
done

show() {
	only_next=()
	while IFS= read -r file; do
		[[ "$file" == *"$filter"* ]] || continue
		[[ "$file" == *.test.* && "$tests" == false ]] && continue
		if [[ -f "$file" ]]; then
			# git diff exits 1 when the files differ.
			git --no-pager diff --no-index ${color:+"$color"} ${flags[@]+"${flags[@]}"} -- "$file" "next/$file" || [[ $? == 1 ]]
		else
			only_next+=("$file")
		fi
	done < <(cd next && find . -type f | sed 's|^\./||' | sort)

	if ((${#only_next[@]})); then
		printf '\nOnly in next:\n'
		printf '  %s\n' "${only_next[@]}"
	fi
}

color=""
if [[ -t 1 ]]; then
	color="--color=always"
	show | less --RAW-CONTROL-CHARS --quit-if-one-screen
else
	show
fi
