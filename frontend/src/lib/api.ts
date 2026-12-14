// Typed client for every endpoint in docs/api-contract.md. Do not add endpoints ad hoc.
import { request } from './http'

// ---------- Shared ----------
export type Role = 'student' | 'teacher'

export interface User {
  id: string
  role: Role
  name: string
  institute_name: string
  batch_name?: string | null
  roll_number?: string | null
  email?: string | null
}

export type AnswerType = 'mcq_single' | 'numeric'

export interface SubjectDef {
  name: string
  marks_correct: number
  marks_wrong: number
  answer_types: AnswerType[]
}

export interface PartDef {
  ordinal: number
  title: string
  duration_seconds: number
  lock_on_exit: boolean
  subjects: SubjectDef[]
}

// ---------- Student ----------
export type SessionStatus = 'assigned' | 'in_progress' | 'submitted' | 'graded' | 'reported'
export type PartStatus = 'pending' | 'active' | 'submitted' | 'locked'

export interface StudentTest {
  id: string
  title: string
  pattern_name: string
  window_open: string
  window_close: string
  total_questions: number
  total_marks: number
  parts: {
    ordinal: number
    title: string
    duration_seconds: number
    lock_on_exit: boolean
    question_count: number
    subjects: { name: string; marks_correct: number; marks_wrong: number }[]
  }[]
  session: null | { id: string; state: SessionStatus }
}

export interface PartState {
  ordinal: number
  part_id: string
  title: string
  state: PartStatus
  duration_seconds: number
  remaining_seconds: number | null
  lock_on_exit: boolean
  subjects: string[]
  question_count: number
}

export interface SessionState {
  session_id: string
  test_id: string
  test_title: string
  pattern_name: string
  state: SessionStatus
  current_part_ordinal: number
  lease_valid: boolean
  server_time: string
  parts: PartState[]
}

export interface BundleQuestion {
  question_id: string
  ordinal: number
  subject: string
  text: string
  image_url: string | null
  answer_type: AnswerType
  options: { ordinal: number; text: string }[]
  marks_correct: number
  marks_wrong: number
}

export interface Bundle {
  part_ordinal: number
  part_id: string
  title: string
  duration_seconds: number
  questions: BundleQuestion[]
}

export interface ClientEvent {
  client_seq: number
  part_id: string | null
  type: string
  client_ts: string
  payload: Record<string, unknown>
}

export interface SyncResponse {
  accepted: number
  acked_seq: number
  lease_valid: boolean
  state: SessionState
}

export interface Report {
  session_id: string
  test_title: string
  pattern_name: string
  negative_marking: boolean
  version: number
  generated_at: string
  total_marks: number
  max_marks: number
  accuracy: number
  attempt_rate: number
  correct: number
  incorrect: number
  unattempted: number
  by_subject: {
    subject: string
    marks: number
    max_marks: number
    correct: number
    incorrect: number
    unattempted: number
    time_ms: number
  }[]
  by_part: { ordinal: number; title: string; time_used_ms: number; duration_ms: number }[]
  strategy: {
    marks_lost_to_negative: number | null
    marks_forgone_unattempted: number | null
    wasted_time_ms: number
    changes_helped: number
    changes_hurt: number
    notes: string[]
  }
  rank_in_batch: { rank: number; of: number } | null
  flags: { type: string; at: string; detail: string }[]
}

export type Outcome = 'correct' | 'incorrect' | 'unattempted'

export interface ReviewQuestion {
  question_id: string
  ordinal: number
  part_ordinal: number
  subject: string
  text: string
  image_url: string | null
  answer_type: AnswerType
  options: { ordinal: number; text: string }[]
  selected_option: number | null
  entered_value: string | number | null
  correct_option: number | null
  correct_value: string | number | null
  outcome: Outcome
  marks_awarded: number
  time_ms: number
  solution_text: string | null
}

export interface Review {
  questions: ReviewQuestion[]
}

export interface Progress {
  tests: {
    session_id: string
    test_title: string
    pattern_name: string
    taken_at: string
    total_marks: number
    max_marks: number
    accuracy: number
  }[]
  by_subject: { subject: string; attempts: number; correct: number; accuracy: number; sample_tests: number }[]
  note: string
}

// ---------- Teacher ----------
export type TestState = 'draft' | 'published' | 'archived'

export interface TestSummary {
  id: string
  title: string
  pattern_name: string
  state: TestState
  window_open: string
  window_close: string
  question_count: number
  total_marks: number
  assigned_batches: string[]
  submitted_count: number
  assigned_count: number
}

export interface TestQuestion {
  test_question_id: string
  question_id: string
  ordinal: number
  subject: string
  text: string
  image_url: string | null
  answer_type: AnswerType
  options: string[]
  correct_option: number | null
  correct_value: string | number | null
  solution_text: string | null
  marks_correct: number
  marks_wrong: number
}

export interface TestDetail extends TestSummary {
  pattern_id: string
  negative_marking: boolean
  parts: {
    ordinal: number
    title: string
    duration_seconds: number
    lock_on_exit: boolean
    subjects: SubjectDef[]
    questions: TestQuestion[]
  }[]
}

export interface QuestionInput {
  part_ordinal: number
  subject: string
  text: string
  image_url?: string | null
  answer_type: AnswerType
  options: string[]
  correct_option?: number | null
  correct_value?: string | number | null
  solution_text?: string | null
}

export interface Pattern {
  id: string
  name: string
  negative_marking: boolean
  parts: PartDef[]
}

export interface Batch {
  id: string
  name: string
  student_count?: number
}

export interface StudentRow {
  id: string
  name: string
  roll_number: string
  username: string
  batch_id: string
  batch_name: string
  tests_taken: number
  last_pct: number | null
  prev_pct: number | null
  avg_pct: number | null
}

export interface Student {
  id: string
  name: string
  roll_number: string
  username: string
  batch_id: string
  batch_name?: string
}

export interface TeacherOverview {
  students: number
  batches: number
  tests_published: number
  tests_draft: number
  live_now: number
  recent_tests: TestSummary[]
  attention: { student_id: string; name: string; batch_name: string; last_pct: number; prev_pct: number }[]
}

export interface StudentHistory {
  student: Student
  history: {
    session_id: string
    test_title: string
    taken_at: string
    total_marks: number
    max_marks: number
    accuracy: number
  }[]
}

export type SittingState = 'not_started' | SessionStatus | 'voided'

export interface Sitting {
  session_id: string | null
  student_id: string
  name: string
  roll_number: string
  batch_name: string
  state: SittingState
  current_part_ordinal: number | null
  remaining_seconds: number | null
  last_seen_at: string | null
  flag_count: number
  online: boolean
}

export interface TestResults {
  test: TestSummary
  students: {
    session_id: string
    student_id: string
    name: string
    batch_name: string
    total_marks: number
    max_marks: number
    accuracy: number
    rank: number
  }[]
  subjects: { subject: string; avg_marks: number; max_marks: number }[]
  items: {
    test_question_id: string
    ordinal: number
    part_ordinal: number
    subject: string
    text: string
    accuracy: number
    attempt_rate: number
    correct_option: number | null
    correct_value: number | null
    most_common_wrong: number | null
  }[]
}

export type TeacherReport = Report & { student_name: string }

// ---------- Endpoints ----------
const post = <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body })
const seg = encodeURIComponent

export const api = {
  auth: {
    login: (role: Role, username: string, password: string) =>
      post<{ token: string; user: User }>('/auth/login', { role, username, password }),
    logout: () => post<{ ok: true }>('/auth/logout'),
    me: () => request<User>('/auth/me'),
  },

  student: {
    tests: () => request<{ tests: StudentTest[] }>('/student/tests'),
    /** Get-or-create. 409 if outside the window or not published. */
    startSession: (testId: string) => post<SessionState>('/student/tests/' + seg(testId) + '/session'),
    progress: () => request<Progress>('/student/progress'),
  },

  sessions: {
    state: (id: string) => request<SessionState>('/sessions/' + seg(id) + '/state'),
    bundle: (id: string, ordinal: number) =>
      request<Bundle>('/sessions/' + seg(id) + '/parts/' + ordinal + '/bundle'),
    startPart: (id: string, ordinal: number) =>
      post<SessionState>('/sessions/' + seg(id) + '/parts/' + ordinal + '/start'),
    /** At most 200 events per call. */
    sync: (id: string, clientInstanceId: string, events: ClientEvent[]) =>
      post<SyncResponse>('/sessions/' + seg(id) + '/sync', { client_instance_id: clientInstanceId, events }),
    submitPart: (id: string, ordinal: number) =>
      post<SessionState>('/sessions/' + seg(id) + '/parts/' + ordinal + '/submit'),
    /** 404 with detail "not_ready" until the report is generated. */
    report: (id: string) => request<Report>('/sessions/' + seg(id) + '/report'),
    /** 403 until graded or reported. */
    review: (id: string) => request<Review>('/sessions/' + seg(id) + '/review'),
  },

  teacher: {
    overview: () => request<TeacherOverview>('/teacher/overview'),
    patterns: () => request<{ patterns: Pattern[] }>('/teacher/patterns'),

    batches: () => request<{ batches: Batch[] }>('/teacher/batches'),
    createBatch: (name: string) => post<Batch>('/teacher/batches', { name }),

    students: (batchId?: string) =>
      request<{ students: StudentRow[] }>('/teacher/students' + (batchId ? '?batch_id=' + seg(batchId) : '')),
    /** 409 on duplicate username. */
    createStudent: (b: { name: string; roll_number: string; username: string; password: string; batch_id: string }) =>
      post<Student>('/teacher/students', b),
    student: (id: string) => request<StudentHistory>('/teacher/students/' + seg(id)),

    tests: () => request<{ tests: TestSummary[] }>('/teacher/tests'),
    createTest: (b: { title: string; pattern_id: string; window_open: string; window_close: string }) =>
      post<TestDetail>('/teacher/tests', b),
    test: (id: string) => request<TestDetail>('/teacher/tests/' + seg(id)),
    /** Structural edits are draft only. */
    updateTest: (id: string, b: { title?: string; window_open?: string; window_close?: string }) =>
      request<TestDetail>('/teacher/tests/' + seg(id), { method: 'PATCH', body: b }),
    addQuestion: (id: string, q: QuestionInput) => post<TestDetail>('/teacher/tests/' + seg(id) + '/questions', q),
    importQuestions: (id: string, questions: QuestionInput[]) =>
      post<{ imported: number; test: TestDetail }>('/teacher/tests/' + seg(id) + '/questions/import', { questions }),
    deleteQuestion: (id: string, testQuestionId: string) =>
      request<TestDetail>('/teacher/tests/' + seg(id) + '/questions/' + seg(testQuestionId), { method: 'DELETE' }),
    /** 400 if any part has no questions. */
    publish: (id: string) => post<TestDetail>('/teacher/tests/' + seg(id) + '/publish'),
    assign: (id: string, batchIds: string[]) =>
      post<TestDetail>('/teacher/tests/' + seg(id) + '/assign', { batch_ids: batchIds }),
    monitor: (id: string) =>
      request<{ test: TestSummary; sittings: Sitting[] }>('/teacher/tests/' + seg(id) + '/monitor'),
    results: (id: string) => request<TestResults>('/teacher/tests/' + seg(id) + '/results'),

    grantExtraTime: (sessionId: string, partOrdinal: number, seconds: number) =>
      post<{ ok: true }>('/teacher/sessions/' + seg(sessionId) + '/extra-time', { part_ordinal: partOrdinal, seconds }),
    resetSession: (sessionId: string) => post<{ ok: true }>('/teacher/sessions/' + seg(sessionId) + '/reset'),
    sessionReport: (sessionId: string) => request<TeacherReport>('/teacher/sessions/' + seg(sessionId) + '/report'),
  },
}
