#!/usr/bin/env python3
"""Compile actual continuation source with isolated appended ownership cases."""
import argparse
import hashlib
import json
import pathlib
import subprocess
import tempfile

EXPECTED = "66a8be24c064c5d09c67266733042c7ffadc7c02"
PREFIX = """
#[test]
fn ownership_case() {
    let slot = Slot::new(8);
    let token = slot.admit(8, false).unwrap();
    let mut run = slot.start(&token).unwrap();
"""
CASES = {
    "positive_move": (None, """
    run.bytes()[0] = 42;
    let mut moved = run;
    assert_eq!(moved.bytes()[0], 42);
    let w = match moved.suspend() { Ok(w) => w, Err(_) => panic!("suspend") };
    let mut resumed = slot.resume(&w).unwrap();
    assert_eq!(resumed.bytes()[0], 42);
    drop(resumed);
    slot.check();
"""),
    "duplicate_move": ("E0382", """
    run.bytes()[0] = 42;
    let moved = run;
    drop(moved);
    drop(run);
"""),
    "duplicate_clone": ("E0599", """
    run.bytes()[0] = 42;
    let duplicate = run.clone();
    drop(duplicate);
"""),
    "borrow_across_suspend": ("E0505", """
    let borrowed = run.bytes();
    let result = run.suspend();
    assert_eq!(borrowed[0], 0);
    drop(result);
"""),
    "borrow_across_drop": ("E0505", """
    let borrowed = run.bytes();
    drop(run);
    assert_eq!(borrowed[0], 0);
"""),
    "borrow_alias": ("E0499", """
    let first = run.bytes();
    let second = run.bytes();
    first[0] = second[0];
"""),
}

def blob(data):
    return hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()

def validate_failure(returncode, stderr, path, first_line, expected):
    if returncode != 1:
        raise AssertionError(f"unexpected compiler exit {returncode}")
    errors = []
    for line in stderr.splitlines():
        record = json.loads(line)
        if record.get("$message_type") != "diagnostic" or record.get("level") != "error":
            continue
        code = record.get("code")
        if code is None:
            # rustc emits one uncoded summary after a coded error.
            if not record.get("message", "").startswith("aborting due to "):
                raise AssertionError(f"uncoded compiler error: {record}")
            continue
        errors.append(code["code"])
        if not any(s.get("is_primary") and pathlib.Path(s["file_name"]).resolve() == path
                   and s["line_start"] >= first_line for s in record.get("spans", [])):
            raise AssertionError(f"error outside appended regression: {record}")
    if errors != [expected]:
        raise AssertionError(f"expected exactly {expected}, got {errors}")

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=pathlib.Path)
    args = parser.parse_args()
    original = args.source.read_bytes()
    if blob(original) != EXPECTED:
        raise AssertionError("source identity mismatch")
    with tempfile.TemporaryDirectory() as td:
        root = pathlib.Path(td).resolve()
        for name, (expected, body) in CASES.items():
            path = root / (name + ".rs")
            path.write_bytes(original + (PREFIX + body + "}\n").encode())
            first_line = original.count(b"\n") + 1
            exe = root / name
            result = subprocess.run(
                ["rustc", "--edition=2021", "--test", "--error-format=json",
                 str(path), "-o", str(exe)],
                capture_output=True, text=True, timeout=60,
            )
            if expected is None:
                if result.returncode != 0 or not exe.is_file():
                    raise AssertionError(result.stderr)
                subprocess.run([str(exe), "--exact", "ownership_case"],
                               check=True, timeout=60)
            else:
                validate_failure(result.returncode, result.stderr, path, first_line, expected)
                if exe.exists():
                    raise AssertionError("unexpected executable on rejection")
            print(f"{name}: {expected or 'executed'}")
    print("OWNERSHIP_COMPILE_CONTRACT_PASS positive=1 negative=5")

if __name__ == "__main__":
    main()
