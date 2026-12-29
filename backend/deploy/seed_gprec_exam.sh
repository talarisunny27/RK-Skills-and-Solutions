#!/bin/bash
# One-off setup for the ITCA · GPREC Kurnool exam hall, run ON THE SERVER after deploying backend v3:
#   bash -s <dir> < seed_gprec_exam.sh
# <dir> must contain: program.json, roster.xlsx (extra roster to merge), questions.xlsx, exam.json, settings.json, coordinators.txt
# Talks to the local backend with the internal key from /etc/rk-backend.env. Removes <dir> afterwards.
# Idempotent: re-running updates the program, re-merges the roster, re-uses the exam with the same title
# (its questions are replaced only if it has no attempts yet) and re-adds coordinators.
# Local use: BACKEND_INTERNAL_KEY=... PSQL='docker exec -i postgres-container psql -U postgres -At -d dashboard_db' bash seed_gprec_exam.sh <copy-of-dir>
set -euo pipefail
DIR="${1:?dir}"
B=http://localhost:8080/api/v1
KEY=${BACKEND_INTERNAL_KEY:-$(sudo sed -n 's/^BACKEND_INTERNAL_KEY=//p' /etc/rk-backend.env)}
PSQL=${PSQL:-sudo -u postgres psql -At -d dashboard_db}
H=(-H "X-Internal-Key: $KEY")
py() { python3 -I -c "$1"; }
CODE=$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["code"])' "$DIR/program.json")
cleanup() { rm -rf "$DIR"; }
trap cleanup EXIT

echo "== 1. Update program $CODE"
curl -sf "${H[@]}" -X POST "$B/programs/admin" -H 'Content-Type: application/json' --data-binary @"$DIR/program.json" \
  | py 'import sys,json; d=json.load(sys.stdin); print("  ", {k: d.get(k) for k in ("code","name","active","rosterSize","registered")})'

echo "== 2. Merge roster"
curl -sf "${H[@]}" -X POST "$B/programs/admin/$CODE/roster" -F "file=@$DIR/roster.xlsx" \
  | py 'import sys,json; d=json.load(sys.stdin); print("  ", {k: (len(v) if isinstance(v, list) else v) for k, v in d.items()})'

echo "== 3. Coordinators"
while read -r EMAIL; do
  [ -z "$EMAIL" ] && continue
  curl -sf "${H[@]}" -X POST "$B/programs/admin/$CODE/coordinators" -H 'Content-Type: application/json' \
       --data-binary "{\"email\":\"$EMAIL\"}" > /dev/null
done < "$DIR/coordinators.txt"
curl -sf "${H[@]}" "$B/programs/admin/$CODE/coordinators" \
  | py 'import sys,json; print("   coordinators:", [c["email"] for c in json.load(sys.stdin)])'

echo "== 4. Exam"
TITLE=$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["title"])' "$DIR/exam.json")
EXAM_ID=$(curl -sf "$B/assessments/admin/all" | python3 -I -c '
import json, sys
title, code = sys.argv[1], sys.argv[2]
ids = [a["id"] for a in json.load(sys.stdin) if a.get("title") == title and a.get("college") == code]
print(ids[0] if ids else "")' "$TITLE" "$CODE")
if [ -z "$EXAM_ID" ]; then
  EXAM_ID=$(curl -sf -X POST "$B/assessments/admin" -H 'Content-Type: application/json' --data-binary @"$DIR/exam.json" \
    | py 'import sys,json; print(json.load(sys.stdin)["id"])')
  echo "   created assessment id=$EXAM_ID"
else
  echo "   exists: assessment id=$EXAM_ID"
fi
ATTEMPTS=$($PSQL -c "select count(*) from user_attempts where assessment_id = $EXAM_ID")
if [ "$ATTEMPTS" = "0" ]; then
  curl -sf "${H[@]}" -X POST "$B/exam/$EXAM_ID/upload" -F "file=@$DIR/questions.xlsx" \
    | py 'import sys,json; d=json.load(sys.stdin); print("  ", d.get("message"), "success=", d.get("success"))'
else
  echo "   NOT replacing questions: $ATTEMPTS attempt(s) already exist"
fi
echo "== 5. Exam rules"
curl -sf "${H[@]}" -X PUT "$B/exam/$EXAM_ID/settings" -H 'Content-Type: application/json' --data-binary @"$DIR/settings.json" \
  | py 'import sys,json; print("  ", json.load(sys.stdin))'
$PSQL -c "select 'questions=' || count(*) || ' answers=' || string_agg(q.correct_answer, '' order by q.id) || ' solutions=' || count(s.question_id) from questions q left join question_solutions s on s.question_id = q.id where q.assessment_id = $EXAM_ID"
echo "EXAM_ID=$EXAM_ID"
