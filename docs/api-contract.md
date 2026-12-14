# API contract (redesign)

Single source of truth for frontend and backend. Backend paths below are served
at the FastAPI root; the SPA calls them as `/api/<path>` (Vite proxy strips `/api`).
All bodies are JSON. Ids are UUID strings. Times are ISO-8601 UTC strings.

## Auth

Opaque tokens stored server-side (table `auth_token`, sha256 of the token is
stored, never the raw token). Header: `Authorization: Bearer <token>`.
Passwords hashed with stdlib `hashlib.scrypt` (format `scrypt$<salt_hex>$<hash_hex>`).
Tenant (institute) always comes from the token, never from a request field.
Errors: `{"detail": "<message>"}` with 400/401/403/404/409.

| Method | Path | Body | Returns |
|---|---|---|---|
| POST | /auth/login | {role: "student"\|"teacher", username, password} (teacher logs in with email as username) | {token, user: User} |
| POST | /auth/logout | - | {ok: true} (revokes token) |
| GET | /auth/me | - | User |

`User = {id, role: "student"|"teacher", name, institute_name, batch_name?: string|null, roll_number?: string|null, email?: string|null}`

Student endpoints require a student token, teacher endpoints a teacher (admin_user) token; wrong role -> 403.

## Exam patterns (data, never code branches)

`exam_pattern.part_definitions` shape:
```
{"parts": [
  {"ordinal": 1, "title": "Physics, Chemistry", "duration_seconds": 5400, "lock_on_exit": true,
   "subjects": [{"name": "Physics", "marks_correct": 1, "marks_wrong": 0, "answer_types": ["mcq_single"]}, ...]}
]}
```
`marking_rules`: {"negative_marking": bool}. Marks per question are copied onto
`test_question` when the question is added; grading reads `test_question` only.

## Student

| Method | Path | Returns |
|---|---|---|
| GET | /student/tests | {tests: StudentTest[]} |
| POST | /student/tests/{test_id}/session | SessionState (get-or-create; 409 if outside window or not published) |
| GET | /sessions/{id}/state | SessionState |
| GET | /sessions/{id}/parts/{ord}/bundle | Bundle (403 if part is locked/submitted, or earlier part not submitted) |
| POST | /sessions/{id}/parts/{ord}/start | SessionState (starts that part's server clock; idempotent; same lock rules as bundle) |
| POST | /sessions/{id}/sync | SyncResponse. Body {client_instance_id, events: ClientEvent[] (<=200)} |
| POST | /sessions/{id}/parts/{ord}/submit | SessionState |
| GET | /sessions/{id}/report | Report (404 {"detail":"not_ready"} until reported) |
| GET | /sessions/{id}/review | Review (403 until graded/reported) |
| GET | /student/progress | Progress |

`StudentTest = {id, title, pattern_name, window_open, window_close, total_questions, total_marks, parts: [{ordinal, title, duration_seconds, lock_on_exit, question_count, subjects: [{name, marks_correct, marks_wrong}]}], session: null | {id, state}}`

`SessionState = {session_id, test_id, test_title, pattern_name, state: "assigned"|"in_progress"|"submitted"|"graded"|"reported", current_part_ordinal, lease_valid: bool, server_time, parts: PartState[]}`
`PartState = {ordinal, part_id, title, state: "pending"|"active"|"submitted"|"locked", duration_seconds, remaining_seconds: number|null, lock_on_exit, subjects: string[], question_count}`

Server rules: when a part's remaining time hits 0 on any request (state/sync/start/submit),
the server marks it submitted with auto_submitted=true. When every part is
submitted the session becomes `submitted` and a `grade_session` job is
inserted in the same transaction. A part can be started only if all earlier parts
are submitted. Submitting part N (with lock_on_exit) makes it unreachable.

`Bundle = {part_ordinal, part_id, title, duration_seconds, questions: BundleQuestion[]}` - never contains keys or solutions.
`BundleQuestion = {question_id, ordinal, subject, text, image_url: string|null, answer_type: "mcq_single"|"numeric", options: [{ordinal, text}], marks_correct, marks_wrong}`

`ClientEvent = {client_seq, part_id: string|null, type, client_ts, payload}` (client_instance_id is on the batch).
Event vocabulary (payload): session_started, resumed{reason}, part_preload_complete, part_clock_started,
question_viewed{question_id}, question_left{question_id}, subject_tab_switched{subject}, palette_jump{question_id},
option_selected{question_id, option}, option_changed{question_id, from, to}, numeric_entered{question_id, value},
answer_cleared{question_id}, marked_for_review{question_id}, unmarked_for_review{question_id},
part_submitted, visibility_changed{hidden}, fullscreen_changed{fullscreen}, window_blurred, window_focused,
connection_state_changed{online}, client_error{message}.
Server-only events: extra_time_granted{part_ordinal, seconds, admin_id}, part_auto_submitted, session_reset{admin_id}.

`SyncResponse = {accepted, acked_seq (highest client_seq stored for this instance), lease_valid, state: SessionState}`
The sync endpoint is ONE multi-row INSERT ... ON CONFLICT DO NOTHING. Lease: the
most recent client_instance_id to sync or start becomes the active lease;
older instances get lease_valid=false (their events are still stored).

`Report = {session_id, test_title, pattern_name, negative_marking, version, generated_at, total_marks, max_marks, accuracy (0-1), attempt_rate (0-1), correct, incorrect, unattempted,
 by_subject: [{subject, marks, max_marks, correct, incorrect, unattempted, time_ms}],
 by_part: [{ordinal, title, time_used_ms, duration_ms}],
 strategy: {marks_lost_to_negative: number|null, marks_forgone_unattempted: number|null, wasted_time_ms (time on questions left blank), changes_helped, changes_hurt, notes: string[]},
 rank_in_batch: {rank, of} | null,
 flags: [{type, at, detail}] (proctor log: visibility, fullscreen, blur, connection)}`
Strategy notes branch on `negative_marking` data, not on pattern name: with negative marking, marks lost to wrong answers; without it, marks forgone by leaving questions blank.

`Review = {questions: [{question_id, ordinal, part_ordinal, subject, text, image_url, answer_type, options, selected_option, entered_value, correct_option, correct_value, outcome: "correct"|"incorrect"|"unattempted", marks_awarded, time_ms, solution_text: string|null}]}`

`Progress = {tests: [{session_id, test_title, pattern_name, taken_at, total_marks, max_marks, accuracy}], by_subject: [{subject, attempts, correct, accuracy, sample_tests}], note}`
Every claim states its sample size (`sample_tests`); `note` says e.g. "Based on 2 tests. Patterns firm up after 4."

## Sitting rules added after the first end-to-end run

- Grading: events are replayed in (server_received_ts, client_seq) order, never client_ts. An answer event counts only if its client_ts <= part deadline + 60s and it arrived <= 30 min after the part was submitted. Later ones stay stored, never graded.
- `grade_session` is queued with run_after = now + 45s on the final submit. A sync that stores answer events for an already submitted/graded/reported session queues a re-grade (new Report version) unless one is pending.
- /sync ignores events whose part_id is not one of the session's parts (the rest are kept) and rejects bodies over 256 KB with 413.
- /parts/{ord}/start for a part of a session that has not started any part is 409 after test.window_close; a started session may continue.
- Sync responses 409 `session_voided` mean the teacher reset the attempt; the client stops and shows a terminal screen.
- The worker sweeps sessions whose active part passed its deadline every poll (auto-submit, enqueue grading); the teacher monitor does the same lazily. Failed jobs retry up to 3 times with backoff; jobs stuck in running over 10 minutes are reclaimed.
- New student passwords: at least 8 characters. Duplicate username: 409 `could not create student`.

## Teacher

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | /teacher/overview | - | {students, batches, tests_published, tests_draft, live_now, recent_tests: TestSummary[], attention: [{student_id, name, batch_name, last_pct, prev_pct}] (largest decline first)} |
| GET | /teacher/patterns | - | {patterns: [{id, name, negative_marking, parts: PartDef[]}]} |
| GET | /teacher/batches | - | {batches: [{id, name, student_count}]} |
| POST | /teacher/batches | {name} | Batch |
| GET | /teacher/students | ?batch_id= | {students: [{id, name, roll_number, username, batch_id, batch_name, tests_taken, last_pct, prev_pct, avg_pct}]} |
| POST | /teacher/students | {name, roll_number, username, password, batch_id} | Student (409 on duplicate username) |
| GET | /teacher/students/{id} | - | {student, history: [{session_id, test_title, taken_at, total_marks, max_marks, accuracy}]} |
| GET | /teacher/tests | - | {tests: TestSummary[]} |
| POST | /teacher/tests | {title, pattern_id, window_open, window_close} | TestDetail (parts created from the pattern) |
| GET | /teacher/tests/{id} | - | TestDetail (includes keys; teacher only) |
| PATCH | /teacher/tests/{id} | {title?, window_open?, window_close?} | TestDetail (draft only for structural edits) |
| POST | /teacher/tests/{id}/questions | {part_ordinal, subject, text, image_url?, answer_type, options: string[], correct_option?, correct_value?, solution_text?} | TestDetail |
| POST | /teacher/tests/{id}/questions/import | {questions: same shape as above[]} | {imported, test: TestDetail} |
| DELETE | /teacher/tests/{id}/questions/{test_question_id} | - | TestDetail (draft only) |
| POST | /teacher/tests/{id}/publish | - | TestDetail (400 if any part has 0 questions) |
| POST | /teacher/tests/{id}/assign | {batch_ids} | TestDetail |
| GET | /teacher/tests/{id}/monitor | - | {test, sittings: [{session_id\|null, student_id, name, roll_number, batch_name, state ("not_started" if no session), current_part_ordinal, remaining_seconds, last_seen_at, flag_count, online (last event < 30s)}]} |
| POST | /teacher/sessions/{id}/extra-time | {part_ordinal, seconds} | {ok} (records extra_time_granted event) |
| POST | /teacher/sessions/{id}/reset | - | {ok} (old session -> state "voided", records session_reset event; student starts fresh) |
| GET | /teacher/tests/{id}/results | - | {test, students: [{session_id, student_id, name, batch_name, total_marks, max_marks, accuracy, rank}], subjects: [{subject, avg_marks, max_marks}], items: [{test_question_id, ordinal, part_ordinal, subject, text, accuracy, attempt_rate, correct_option, correct_value (numeric items), most_common_wrong: number|null}] (sorted lowest accuracy first = "re-teach Monday")} |
| GET | /teacher/sessions/{id}/report | - | Report + {student_name} |

`TestSummary = {id, title, pattern_name, state: "draft"|"published"|"archived", window_open, window_close, question_count, total_marks, assigned_batches: string[], submitted_count, assigned_count}`
`TestDetail = TestSummary + {pattern_id, negative_marking, parts: [{ordinal, title, duration_seconds, lock_on_exit, subjects: SubjectDef[], questions: [{test_question_id, question_id, ordinal, subject, text, image_url, answer_type, options: string[], correct_option, correct_value, solution_text, marks_correct, marks_wrong}]}]}`

## Security property (tested)
No student-callable endpoint returns correct_option, correct_value or solution
text for a session that is not graded/reported. A pytest asserts this.
