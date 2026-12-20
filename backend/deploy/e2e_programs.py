"""End-to-end checks for Exam Programs against a running Spring backend.

Usage:
  python -I e2e_programs.py <base_url> <roster.xlsx> [--readonly]

Full mode (LOCAL ONLY): uses synthetic user ids, registers a real roster roll number for a test user,
verifies all rules, then prints the SQL to clean up the test rows.
--readonly (production smoke): no writes except failed (rejected) registration attempts.
Never prints student names.
"""
import datetime
import json
import os
import sys
import urllib.error
import urllib.request

import openpyxl

PROGRAM = "ITCA"
RESULTS = []


INTERNAL_KEY = os.environ.get("BACKEND_INTERNAL_KEY", "")


def call(method, url, body=None, key=True):
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/json"}
    if key and INTERNAL_KEY:
        headers["X-Internal-Key"] = INTERNAL_KEY
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read().decode()
            return r.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, raw


def check(name, ok, detail=""):
    RESULTS.append(ok)
    print(f"[{'PASS' if ok else 'FAIL'}] {name}" + (f"  -> {detail}" if detail and not ok else ""))


def roster_sample(path):
    ws = openpyxl.load_workbook(path, read_only=True, data_only=True).worksheets[0]
    rows = list(ws.iter_rows(values_only=True))[1:]
    for r in rows:
        roll = "".join(str(r[2] or "").split()).upper()
        name = " ".join(str(r[1] or "").split())
        if len(roll) == 10 and len(name.split()) >= 2:
            return roll, name
    raise SystemExit("no usable roster row")


def main():
    base = sys.argv[1].rstrip("/") + "/api/v1"
    readonly = "--readonly" in sys.argv
    roll, name = roster_sample(sys.argv[2])
    a, b = "e2e_test_user_A", "e2e_test_user_B"

    s, _ = call("GET", f"{base}/programs?userId={a}", key=False)
    check("programs API without internal key -> 403", s == 403, s)
    s, _ = call("GET", f"{base}/programs/admin/all", key=False)
    check("admin programs API without internal key -> 403", s == 403, s)
    s, _ = call("POST", f"{base}/programs/{PROGRAM}/register", {"userId": a, "rollNumber": roll, "name": name}, key=False)
    check("register without internal key -> 403", s == 403, s)

    s, progs = call("GET", f"{base}/programs?userId={a}")
    check("program list returns ITCA", s == 200 and any(p["code"] == PROGRAM for p in progs), (s, progs))

    s, st = call("GET", f"{base}/programs/{PROGRAM}/status/{a}")
    check("status: unregistered user", s == 200 and st.get("registered") is False, (s, st))
    s, _ = call("GET", f"{base}/programs/NOPE_PROGRAM/status/{a}")
    check("status: unknown program -> 404", s == 404, s)

    s, body = call("POST", f"{base}/programs/{PROGRAM}/register", {"userId": a, "rollNumber": "abc", "name": "X Y"})
    check("register: bad format -> 400", s == 400 and "error" in body, (s, body))
    s, body = call("POST", f"{base}/programs/{PROGRAM}/register", {"userId": a, "rollNumber": "259XA09999", "name": "Some Body"})
    check("register: well-formed roll not on roster -> 403", s == 403, (s, body))
    s, body = call("POST", f"{base}/programs/{PROGRAM}/register", {"userId": a, "rollNumber": roll, "name": "Completely Different"})
    check("register: real roll + wrong name -> 403", s == 403, (s, body))
    leaked = name.split()[0].upper() in json.dumps(body).upper()
    check("register: error does not leak roster name", not leaked)

    s, body = call("GET", f"{base}/programs/{PROGRAM}/assessments/{a}")
    check("program exams: unregistered -> 403", s == 403, s)

    s, all_admin = call("GET", f"{base}/assessments/admin/all")
    itca_exams = [x for x in all_admin if x.get("college") == PROGRAM] if s == 200 else []
    if itca_exams:
        ex = itca_exams[0]
        s, _ = call("GET", f"{base}/exam/{ex['id']}/questions?college=ALL&userId={a}")
        check("questions: unregistered user -> 403", s == 403, s)
        s, _ = call("POST", f"{base}/exam/{ex['id']}/submit", {"userId": a, "answers": {}})
        check("submit: unregistered user -> 403", s == 403, s)
        s, _ = call("GET", f"{base}/exam/{ex['id']}/info?college=ALL&userId={a}")
        check("info: unregistered user -> 403", s == 403, s)
        s, normal = call("GET", f"{base}/assessments/{a}?college=ALL")
        check("program exam hidden from normal list", s == 200 and all(x["id"] != ex["id"] for x in normal), s)
    else:
        print("[SKIP] no assessment with college=ITCA yet; access-gate checks skipped")

    if readonly:
        return finish()

    # ---- writes (local only) ----
    variant = " ".join(reversed(name.upper().split()))  # reordered, upper-case
    s, st = call("POST", f"{base}/programs/{PROGRAM}/register", {"userId": a, "rollNumber": " " + roll.lower() + " ", "name": variant})
    check("register: real roll (lowercase, spaces) + reordered name -> 200", s == 200 and st.get("registered"), (s, st))
    s, st = call("POST", f"{base}/programs/{PROGRAM}/register", {"userId": a, "rollNumber": roll, "name": name})
    check("register again: idempotent 200", s == 200 and st.get("rollNumber") == roll, (s, st))
    s, body = call("POST", f"{base}/programs/{PROGRAM}/register", {"userId": b, "rollNumber": roll, "name": name})
    check("register: roll already claimed by other account -> 409", s == 409, (s, body))
    s, body = call("POST", f"{base}/programs/{PROGRAM}/register", {"userId": a, "rollNumber": "259XA09999", "name": name})
    check("register: account already has another roll -> 409", s == 409, (s, body))

    s, progs = call("GET", f"{base}/programs?userId={a}")
    check("program list shows registered=true", s == 200 and any(p["code"] == PROGRAM and p["registered"] for p in progs), progs)
    s, exams = call("GET", f"{base}/programs/{PROGRAM}/assessments/{a}")
    check("program exams: registered -> 200 list", s == 200 and isinstance(exams, list), (s, exams))
    if itca_exams:
        ex = itca_exams[0]
        check("program exams include the ITCA exam", any(x["id"] == ex["id"] for x in exams), exams)
        s, info = call("GET", f"{base}/exam/{ex['id']}/info?college=ALL&userId={a}")
        check("info: duration + programCode", s == 200 and info.get("duration") == ex["duration"] and info.get("programCode") == PROGRAM, (s, info))
        s, qs = call("GET", f"{base}/exam/{ex['id']}/questions?college=ALL&userId={a}")
        check("questions: registered -> 200", s == 200 and isinstance(qs, list), s)

    s, regs = call("GET", f"{base}/programs/admin/{PROGRAM}/registrations")
    check("admin registrations lists the test user", s == 200 and any(r["userId"] == a for r in regs), s)
    print("\nCleanup SQL: DELETE FROM program_registrations WHERE user_id LIKE 'e2e_test_user_%';")
    return finish()


def finish():
    passed = sum(RESULTS)
    print(f"\n{passed}/{len(RESULTS)} checks passed  ({datetime.datetime.now():%H:%M:%S})")
    sys.exit(0 if passed == len(RESULTS) else 1)


if __name__ == "__main__":
    main()
