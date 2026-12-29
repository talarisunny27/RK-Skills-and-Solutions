"""End-to-end checks for Exam Programs v2 (hall sessions, verified email, one attempt, coordinators, reports).

Usage (LOCAL backend only — it registers test users, submits an attempt and adds/removes a coordinator):
  BACKEND_INTERNAL_KEY=... python -I e2e_programs_v2.py <base_url> <program_code> <roster.xlsx> <exam_id> [old_roster.xlsx]

<roster.xlsx> must have Roll Number / Name / email columns (the program's current roster source).
<old_roster.xlsx> (optional): an earlier roster with different name spellings, to test name aliases.
Prints the cleanup SQL at the end. Never prints student names or emails.
"""
import json
import os
import sys
import urllib.error
import urllib.request

import openpyxl

KEY = os.environ.get("BACKEND_INTERNAL_KEY", "")
RESULTS = []


def call(method, url, body=None, key=True, raw=False):
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/json"}
    if key and KEY:
        headers["X-Internal-Key"] = KEY
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            payload = r.read()
            if raw:
                return r.status, payload, dict(r.headers)
            return r.status, (json.loads(payload) if payload else None)
    except urllib.error.HTTPError as e:
        payload = e.read()
        if raw:
            return e.code, payload, dict(e.headers)
        try:
            return e.code, json.loads(payload)
        except ValueError:
            return e.code, payload.decode(errors="replace")


def check(name, ok, detail=""):
    RESULTS.append(bool(ok))
    print(f"[{'PASS' if ok else 'FAIL'}] {name}" + (f"  -> {detail}" if detail and not ok else ""))


def roster(path):
    ws = openpyxl.load_workbook(path, read_only=True, data_only=True).worksheets[0]
    rows = [r for r in ws.iter_rows(values_only=True) if any(c not in (None, "") for c in r)]
    hdr = [str(h or "").lower() for h in rows[0]]
    ri = next(i for i, h in enumerate(hdr) if "roll" in h)
    mi = next(i for i, h in enumerate(hdr) if "mail" in h)
    ni = next(i for i, h in enumerate(hdr) if "name" in h and i not in (ri, mi))
    out = {}
    for r in rows[1:]:
        roll = "".join(str(r[ri] or "").split()).upper()
        if roll:
            out[roll] = (" ".join(str(r[ni] or "").split()), str(r[mi] or "").strip().lower())
    return out


def main():
    base, code, roster_path, exam_id = sys.argv[1].rstrip("/") + "/api/v1", sys.argv[2], sys.argv[3], int(sys.argv[4])
    old = roster(sys.argv[5]) if len(sys.argv) > 5 else {}
    cur = roster(roster_path)
    rolls = [r for r, (n, e) in cur.items() if len(n.split()) >= 2 and "@" in e]
    a_roll, b_roll = rolls[0], rolls[1]
    a_name, a_email = cur[a_roll]
    b_name, b_email = cur[b_roll]
    A, B = "e2e_v2_user_A", "e2e_v2_user_B"
    P = f"{base}/programs/{code}"

    # --- key protection
    s, _ = call("POST", f"{P}/enter", {"userId": A, "rollNumber": a_roll, "name": a_name, "verifiedEmails": [a_email]}, key=False)
    check("enter without internal key -> 403", s == 403, s)
    s, _, _ = call("POST", f"{base}/exam/{exam_id}/upload", key=False, raw=True)
    check("question upload without internal key -> 403", s == 403, s)
    s, _ = call("GET", f"{base}/exam/{exam_id}/settings", key=False)
    check("exam settings without internal key -> 403", s == 403, s)
    s, _ = call("GET", f"{base}/exam/{exam_id}/my-result?userId={A}", key=False)
    check("my-result without internal key -> 403", s == 403, s)
    if os.environ.get("EXPECT_PROTECT_EXAM") == "1":
        s, _ = call("POST", f"{base}/exam/{exam_id}/submit", {"userId": A, "answers": {}}, key=False)
        check("PROTECT_EXAM_ENDPOINTS: submit without internal key -> 403", s == 403, s)
        s, _ = call("GET", f"{base}/exam/{exam_id}/questions?college=ALL&userId={A}", key=False)
        check("PROTECT_EXAM_ENDPOINTS: questions without internal key -> 403", s == 403, s)

    # --- per-exam settings
    s, orig_settings = call("GET", f"{base}/exam/{exam_id}/settings")
    check("settings GET -> 200 with 4 fields", s == 200 and set(orig_settings) >= {"cameraProctoring", "fullscreenLockdown",
          "minSecondsPerQuestion", "showSolutions"}, (s, orig_settings))
    s, b = call("PUT", f"{base}/exam/{exam_id}/settings", {**orig_settings, "minSecondsPerQuestion": 500})
    check("settings PUT minSecondsPerQuestion=500 -> 400", s == 400, (s, b))
    hidden_settings = {"cameraProctoring": False, "fullscreenLockdown": True, "minSecondsPerQuestion": 0, "showSolutions": False}
    s, b = call("PUT", f"{base}/exam/{exam_id}/settings", hidden_settings)
    check("settings PUT (solutions hidden) -> 200 echoes values", s == 200 and b == hidden_settings, (s, b))

    # --- identity: roll + name are not enough
    s, b = call("POST", f"{P}/enter", {"userId": A, "rollNumber": a_roll, "name": a_name, "verifiedEmails": []})
    check("enter: right roll+name, no verified email -> 403 EMAIL_VERIFICATION_REQUIRED",
          s == 403 and isinstance(b, dict) and b.get("code") == "EMAIL_VERIFICATION_REQUIRED", (s, b))
    masked = (b or {}).get("maskedEmail", "") if isinstance(b, dict) else ""
    check("maskedEmail is masked (not the full address) and keeps the domain",
          masked and masked != a_email and masked.endswith(a_email.split("@")[1]) and "*" in masked, masked)
    s, b = call("POST", f"{P}/enter", {"userId": B, "rollNumber": a_roll, "name": a_name, "verifiedEmails": [b_email]})
    check("IMPOSTOR: B enters A's roll + A's name with B's own email -> 403",
          s == 403 and isinstance(b, dict) and b.get("code") == "EMAIL_VERIFICATION_REQUIRED", (s, b))
    s, b = call("POST", f"{P}/enter", {"userId": B, "rollNumber": "999ZZ99999", "name": a_name, "verifiedEmails": [b_email]})
    check("enter: roll number not on the roster -> 403 (roll message)", s == 403 and "roll number" in (b or {}).get("error", ""), (s, b))
    leaked = isinstance(b, dict) and (a_email in json.dumps(b).lower() or a_name.split()[0].upper() in json.dumps(b).upper())
    check("errors never leak the roster email or name", not leaked)
    s, b = call("POST", f"{P}/enter", {"userId": A, "rollNumber": a_roll, "name": "Completely Different", "verifiedEmails": [a_email]})
    check("enter: right roll + verified email, mistyped name -> 200 (name is not checked)", s == 200 and b.get("hallOpen"), (s, b))
    call("POST", f"{P}/leave", {"userId": A})

    # --- enter / leave
    s, st = call("POST", f"{P}/enter", {"userId": A, "rollNumber": " " + a_roll.lower(), "name": a_name.upper(),
                                        "verifiedEmails": ["someone@gmail.com", a_email.upper()]})
    check("enter: roll + name + verified college email -> 200, hallOpen", s == 200 and st.get("hallOpen") and st.get("registered"), (s, st))
    s, progs = call("GET", f"{base}/programs?userId={A}")
    check("program list shows hallOpen=true", s == 200 and any(p["code"] == code and p.get("hallOpen") for p in progs), progs)
    s, exams = call("GET", f"{P}/assessments/{A}")
    check("hall open: exam list 200 includes the exam", s == 200 and any(x["id"] == exam_id for x in exams), s)
    s, st = call("POST", f"{P}/leave", {"userId": A})
    check("leave -> 200, hallOpen=false, still registered", s == 200 and st.get("hallOpen") is False and st.get("registered"), (s, st))
    s, b = call("GET", f"{P}/assessments/{A}")
    check("after leave: exam list -> 403 HALL_LOCKED", s == 403 and (b or {}).get("code") == "HALL_LOCKED", (s, b))
    s, b = call("GET", f"{base}/exam/{exam_id}/questions?college=ALL&userId={A}")
    check("after leave: questions -> 403 HALL_LOCKED", s == 403 and (b or {}).get("code") == "HALL_LOCKED", (s, b))
    s, b = call("POST", f"{P}/enter", {"userId": A, "rollNumber": a_roll, "name": a_name, "verifiedEmails": [a_email]})
    check("re-enter with roll + name -> 200", s == 200 and b.get("hallOpen"), (s, b))
    s, b = call("POST", f"{P}/register", {"userId": A, "rollNumber": a_roll, "name": a_name, "verifiedEmails": [a_email]})
    check("/register alias behaves like /enter", s == 200 and b.get("hallOpen"), (s, b))

    # --- one attempt, answer key per settings, stored answers, rank analysis
    s, qs = call("GET", f"{base}/exam/{exam_id}/questions?college=ALL&userId={A}")
    check("questions while inside hall -> 200", s == 200 and isinstance(qs, list) and len(qs) > 0, s)
    answers = {str(q["id"]): "A" for q in qs[:3]} if isinstance(qs, list) else {}
    s, info = call("GET", f"{base}/exam/{exam_id}/info?userId={A}&college=ALL")
    check("info includes the effective settings", s == 200 and info.get("settings") == hidden_settings, (s, info))
    s, b = call("GET", f"{base}/exam/{exam_id}/my-result?userId={A}")
    check("my-result before submitting -> 404", s == 404, (s, b))
    s, res = call("POST", f"{base}/exam/{exam_id}/submit", {"userId": A, "answers": answers})
    check("submit -> 200 with a score", s == 200 and "score" in res, (s, res))
    hidden = s == 200 and all(r.get("correctAnswer") is None and r.get("solution") is None for r in res.get("results", []))
    check("showSolutions=false: no answer key or solutions in the submit response", hidden, res.get("results", [])[:2] if s == 200 else res)
    secs = res.get("sections") or [] if s == 200 else []
    check("submit response: sections add up, unanswered, attemptId",
          s == 200 and sum(x["total"] for x in secs) == len(qs) and res.get("unanswered") == len(qs) - len(answers)
          and isinstance(res.get("attemptId"), int) and sum(x["correct"] for x in secs) == res["rightAnswers"], (s, secs))
    ra = res.get("rankAnalysis") if isinstance(res, dict) else None
    check("submit response: rankAnalysis present (rank >= 1, sections, no other students' ids)",
          isinstance(ra, dict) and ra.get("rank", 0) >= 1 and ra.get("totalAttempted", 0) >= 1
          and ra.get("yourScore") == res.get("score") and len(ra.get("sections", [])) == len(secs)
          and "userId" not in json.dumps(ra), ra)
    s, mr = call("GET", f"{base}/exam/{exam_id}/my-result?userId={A}")
    mine_answers = {str(r["questionId"]): r["userAnswer"] for r in (mr.get("results") or [])} if s == 200 else {}
    check("my-result: stored answers come back, questions included, key still hidden",
          s == 200 and mr.get("answersAvailable") is True and len(mr.get("questions", [])) == len(qs)
          and all(mine_answers.get(k) == v for k, v in answers.items())
          and sum(1 for v in mine_answers.values() if v) == len(answers)
          and all(r.get("correctAnswer") is None for r in mr["results"])
          and all("correctAnswer" not in q for q in mr["questions"]), (s, {k: mr.get(k) for k in ("answersAvailable", "score")} if s == 200 else mr))
    check("my-result: rankAnalysis present", s == 200 and isinstance(mr.get("rankAnalysis"), dict), (s, mr.get("rankAnalysis") if s == 200 else mr))
    shown_settings = {**hidden_settings, "showSolutions": True}
    call("PUT", f"{base}/exam/{exam_id}/settings", shown_settings)
    s, mr = call("GET", f"{base}/exam/{exam_id}/my-result?userId={A}")
    with_sol = [r for r in (mr.get("results") or []) if r.get("solution")] if s == 200 else []
    check("showSolutions=true: my-result has the answer key and solutions",
          s == 200 and all(r.get("correctAnswer") in ("A", "B", "C", "D") for r in mr["results"]) and len(with_sol) == len(qs),
          (s, len(with_sol)))
    s, b = call("POST", f"{base}/exam/{exam_id}/submit", {"userId": A, "answers": answers})
    check("second submit -> 409 ALREADY_SUBMITTED", s == 409 and (b or {}).get("code") == "ALREADY_SUBMITTED", (s, b))
    s, b = call("GET", f"{base}/exam/{exam_id}/questions?college=ALL&userId={A}")
    check("questions after submitting -> 409 ALREADY_SUBMITTED", s == 409 and (b or {}).get("code") == "ALREADY_SUBMITTED", (s, b))
    s, b = call("POST", f"{base}/exam/{exam_id}/submit", {"userId": B, "answers": {}})
    check("submit by unregistered user -> 403", s == 403, (s, b))

    # --- name aliases (roll in both rosters with a different spelling)
    alias_rolls = [r for r in old if r in cur and old[r][0].upper() != cur[r][0].upper()
                   and len(old[r][0].split()) >= 2 and r not in (a_roll, b_roll)]
    if alias_rolls:
        r = alias_rolls[0]
        s, b = call("POST", f"{P}/enter", {"userId": B, "rollNumber": r, "name": old[r][0], "verifiedEmails": [cur[r][1]]})
        check("old roster spelling of the name is accepted (alias)", s == 200, (s, b))
    else:
        print("[SKIP] alias check (no old roster given or no differing spellings)")

    # --- roll number moves to the account that proves the roster email; admin can free a roll
    c_roll = rolls[2]
    c_name, c_email = cur[c_roll]
    C1, C2 = "e2e_v2_user_C1", "e2e_v2_user_C2"
    s, b = call("POST", f"{P}/enter", {"userId": C1, "rollNumber": c_roll, "name": c_name, "verifiedEmails": [c_email]})
    check("C1 enters with roll + name + verified email -> 200", s == 200, (s, b))
    s, b = call("POST", f"{P}/enter", {"userId": C2, "rollNumber": c_roll, "name": c_name, "verifiedEmails": ["other@example.com"]})
    check("C2 with the same roll but without the roster email -> 403", s == 403, (s, b))
    s, b = call("POST", f"{P}/enter", {"userId": C2, "rollNumber": c_roll, "name": c_name, "verifiedEmails": [c_email]})
    check("C2 proving the roster email takes the roll over -> 200", s == 200 and b.get("hallOpen"), (s, b))
    s, b = call("GET", f"{P}/status/{C1}")
    check("C1 is no longer registered", s == 200 and not b.get("registered"), (s, b))
    s, b = call("DELETE", f"{base}/programs/admin/{code}/registrations?rollNumber={c_roll.lower()}")
    check("admin removes a registration -> 200", s == 200 and b.get("removed") is True, (s, b))
    s, b = call("DELETE", f"{base}/programs/admin/{code}/registrations?rollNumber={c_roll}")
    check("removing it again -> 404", s == 404, (s, b))

    # --- coordinators
    s, b = call("POST", f"{base}/programs/admin/{code}/coordinators", {"email": "not-an-email"})
    check("coordinator: invalid email -> 400", s == 400, (s, b))
    s, b = call("POST", f"{base}/programs/admin/{code}/coordinators", {"email": "  E2E.Coordinator@Example.COM "})
    check("coordinator: add (normalised to lowercase)", s == 200 and any(c["email"] == "e2e.coordinator@example.com" for c in b), (s, b))
    s, b = call("GET", f"{base}/programs/coordinator/mine?email=E2E.Coordinator@example.com&email=other@x.com")
    check("coordinator/mine returns the program", s == 200 and any(p["code"] == code for p in b), (s, b))
    s, b = call("GET", f"{base}/programs/coordinator/mine?email=nobody@example.com")
    check("coordinator/mine for a non-coordinator -> []", s == 200 and b == [], (s, b))

    # --- reports
    s, ex = call("GET", f"{base}/programs/admin/{code}/assessments")
    check("program exams list includes the exam with attempts >= 1",
          s == 200 and any(x["id"] == exam_id and x["attempts"] >= 1 and x["questionCount"] > 0 for x in ex), (s, ex))
    s, rep = call("GET", f"{base}/programs/admin/{code}/results?assessmentId={exam_id}")
    rows = rep.get("rows", []) if s == 200 else []
    me = next((r for r in rows if r["rollNumber"] == a_roll), None)
    check("results: section marks, question stats and new summary fields",
          s == 200 and rep.get("sectionNames") and me and sum(x["total"] for x in me.get("sections", [])) == len(qs)
          and len(rep.get("questionStats", [])) == len(qs) and "lowestScore" in rep["summary"] and "passCount" in rep["summary"],
          (s, {k: rep.get(k) for k in ("sectionNames",)} if s == 200 else rep))
    check("results: one row per roster student", s == 200 and len(rows) == rep["summary"]["rosterSize"] and len(rows) >= len(cur), (s, len(rows)))
    check("results: test student attempted, first attempt counted, attempts=1",
          me is not None and me["attempted"] and me["registered"] and me["attempts"] == 1 and me["totalQuestions"] == len(qs), me)
    s, body, hdrs = call("GET", f"{base}/programs/admin/{code}/reports/results.xlsx?assessmentId={exam_id}", raw=True)
    ctype = {k.lower(): v for k, v in hdrs.items()}
    check("results.xlsx: 200, Excel content type, attachment, valid zip",
          s == 200 and "spreadsheetml" in ctype.get("content-type", "") and "attachment" in ctype.get("content-disposition", "")
          and body[:2] == b"PK", (s, ctype.get("content-type")))
    s, body, hdrs = call("GET", f"{base}/programs/admin/{code}/reports/registrations.xlsx", raw=True)
    check("registrations.xlsx: 200 valid Excel", s == 200 and body[:2] == b"PK", s)
    s, b = call("GET", f"{base}/programs/admin/{code}/results?assessmentId=999999")
    check("results for an exam not in the program -> 404", s == 404, s)

    s, b = call("DELETE", f"{base}/programs/admin/{code}/coordinators?email=e2e.coordinator@example.com")
    check("coordinator: remove", s == 200 and all(c["email"] != "e2e.coordinator@example.com" for c in b), (s, b))

    call("PUT", f"{base}/exam/{exam_id}/settings", orig_settings)  # restore the exam's own rules
    passed = sum(RESULTS)
    print(f"\n{passed}/{len(RESULTS)} checks passed")
    print("Cleanup SQL:\n  DELETE FROM user_attempts WHERE user_id LIKE 'e2e_v2_user_%';\n"
          "  DELETE FROM program_hall_access WHERE user_id LIKE 'e2e_v2_user_%';\n"
          "  DELETE FROM program_registrations WHERE user_id LIKE 'e2e_v2_user_%';\n"
          "  DELETE FROM users WHERE id LIKE 'e2e_v2_user_%';")
    sys.exit(0 if passed == len(RESULTS) else 1)


if __name__ == "__main__":
    main()
