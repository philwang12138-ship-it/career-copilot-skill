#!/usr/bin/env python3
"""Verify index counts, stable IDs and two-way links in the real interview question bank."""

from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
BANK = ROOT / 'references' / 'interview-question-bank'
INDEX = BANK / 'README.md'
ROLES = BANK / 'roles'
SESSIONS = BANK / 'sessions'
ANSWERS = BANK / 'reference-answers'
Q_ID = re.compile(r'IQ-\d{4}')
S_ID = re.compile(r'INT-\d{4}')
errors = []


def check(ok, msg):
    if not ok:
        errors.append(msg)


def read(path):
    try:
        return path.read_text(encoding='utf-8')
    except (FileNotFoundError, UnicodeDecodeError) as exc:
        errors.append(f'Cannot read {path}: {exc}')
        return ''


index = read(INDEX)
role_files = sorted(ROLES.glob('*.md'))
check(len(role_files) > 0, 'No role index files found')
question_to_role = {}
question_to_session = {}
role_count = 0

for role_file in role_files:
    content = read(role_file)
    matches = list(re.finditer(r'^### (IQ-\d{4})\s*[｜|]', content, re.MULTILINE))
    for i, match in enumerate(matches):
        qid = match.group(1)
        segment = content[match.start():matches[i + 1].start() if i + 1 < len(matches) else len(content)]
        check(qid not in question_to_role, f'Duplicate question ID: {qid}')
        question_to_role[qid] = role_file.name
        check(re.search(r'^- 问题原始回忆：\S', segment, re.MULTILINE) is not None,
              f'{qid}: missing original question wording')
        check(re.search(r'^- 归一化问法：\S', segment, re.MULTILINE) is not None,
              f'{qid}: missing normalized question wording')
        provenance = re.search(r'^- 出现场次：(.+)$', segment, re.MULTILINE)
        check(provenance is not None, f'{qid}: missing source interview reference')
        if provenance:
            sid_list = S_ID.findall(provenance.group(1))
            check(len(sid_list) > 0, f'{qid}: no valid INT source ID')
            question_to_session[qid] = set(sid_list)
        check(re.search(r'^- 记录状态：\S', segment, re.MULTILINE) is not None,
              f'{qid}: missing record status')
    expected = len(matches)
    role_count += expected
    countmatch = re.search(r'\*\*(\d+) 道已归档真实题\*\*', content)
    check(countmatch is not None, f'{role_file.name}: missing count indicator')
    if countmatch:
        check(int(countmatch.group(1)) == expected,
              f'{role_file.name}: count field {countmatch.group(1)} differs from {expected}')
    # Validate row presence, correct count in top-level role index.
    tab = re.search(r'^\|[^\n]*\]\(roles/' + re.escape(role_file.name) + r'\)\s*\|\s*(\d+)\s*\|\s*$', index, re.MULTILINE)
    check(tab is not None, f'Global index lacks table row for {role_file.name}')
    if tab:
        check(int(tab.group(1)) == expected,
              f'Global index count mismatch for {role_file.name}: {tab.group(1)} vs {expected}')

# Check unknown role page rows in top-level index.
for role_name in re.findall(r'\]\(roles/([^\)]+\.md)\)', index):
    check((ROLES / role_name).is_file(), f'Index role file does not exist: {role_name}')

session_files = sorted(SESSIONS.glob('INT-*.md'))
session_to_question = {}
for session_file in session_files:
    sid = session_file.stem
    check(S_ID.fullmatch(sid) is not None, f'Invalid interview ID filename: {session_file.name}')
    content = read(session_file)
    check(content.startswith(f'# {sid}｜') or content.startswith(f'# {sid}|'),
          f'{sid}: top heading must begin with the exact ID')
    refmatch = re.search(r'^- 对应题号：(.+)$', content, re.MULTILINE)
    check(refmatch is not None, f'{sid}: missing question ID list')
    if refmatch:
        qids = Q_ID.findall(refmatch.group(1))
        check(bool(qids), f'{sid}: question ID list has no valid entries')
        check(len(qids) == len(set(qids)), f'{sid}: repeated IQ in corresponding question IDs')
        session_to_question[sid] = set(qids)
        for qid in qids:
            check(qid in question_to_role, f'{sid}: unknown {qid} in interview record')
    for required in ['面试岗位方向：', '来源：', '原始题目顺序']:
        check(required in content, f'{sid}: missing field {required}')

for qid, sid_set in question_to_session.items():
    for sid in sid_set:
        check(sid in session_to_question, f'{qid}: source {sid} file missing')
        if sid in session_to_question:
            check(qid in session_to_question[sid], f'{qid}: {sid} does not point back to this question')
for sid, qids in session_to_question.items():
    for qid in qids:
        if qid in question_to_role:
            check(sid in question_to_session.get(qid, set()),
                  f'{sid}: {qid} role record does not point back to this session')

for note in ANSWERS.glob('IQ-*.md'):
    check(Q_ID.fullmatch(note.stem) is not None, f'Invalid answer file name: {note.name}')
    check(note.stem in question_to_role, f'Answer has no corresponding real question: {note.name}')
    txt = read(note)
    check('AI 建议' in txt, f'{note.name}: should label answer as AI-generated suggestion')

count = re.search(r'\*\*(\d+) 道真实题、(\d+) 场真实面试\*\*', index)
check(count is not None, 'Index needs total questions and sessions counts')
if count:
    check(int(count.group(1)) == role_count, f'Index question total {count.group(1)} differs from {role_count}')
    check(int(count.group(2)) == len(session_files),
          f'Index session total {count.group(2)} differs from {len(session_files)}')
session_index = read(SESSIONS / 'README.md')
session_count = re.search(r'\*\*(\d+) 场\*\*', session_index)
check(session_count is not None, 'Session index needs session count indicator')
if session_count:
    check(int(session_count.group(1)) == len(session_files),
          'Session index count differs from actual session files')

if errors:
    for err in errors:
        print('FAIL:', err, file=sys.stderr)
    raise SystemExit(1)
print(f'PASS: {role_count} real questions in {len(role_files)} role categories; '
      f'{len(session_files)} real interview sessions; IDs and index references consistent.')
