#!/bin/bash
# Create/update a program and import its roster through the local backend on the server.
# Usage (on server): bash -s <dir-with-program.json-and-roster.xlsx>  < seed_program.sh
# Removes the uploaded files afterwards.
set -euo pipefail
DIR="${1:?dir}"
B=http://localhost:8080/api/v1
CODE=$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["code"])' "$DIR/program.json")

echo "== upsert program $CODE"
curl -s -X POST "$B/programs/admin" -H 'Content-Type: application/json' --data-binary @"$DIR/program.json" \
  | python3 -I -c 'import sys,json; d=json.load(sys.stdin); print("  ", d.get("error") or {k: d.get(k) for k in ("code","name","rollPattern","rollExample","active","rosterSize")})'

echo "== import roster"
curl -s -X POST "$B/programs/admin/$CODE/roster" -F "file=@$DIR/roster.xlsx" \
  | python3 -I -c 'import sys,json; d=json.load(sys.stdin); print("  ", d.get("error") or {k: (len(v) if isinstance(v, list) else v) for k, v in d.items()})'

rm -rf "$DIR"
echo "== uploaded files removed: $([ -e "$DIR" ] && echo NO || echo yes)"
