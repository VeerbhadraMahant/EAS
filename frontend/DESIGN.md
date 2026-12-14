# Frontend design reference

Product name: Pariksha. Visual source: ../refero-design.md (cream paper, ink violet, butter yellow sticker buttons, teal bands). Radius is 0 everywhere. No gradients, no soft shadows.

Stylesheets load once from main.tsx: styles/tokens.css, base.css, components.css. Use classes, not inline styles, except for one-off sizing.

## Tokens (styles/tokens.css)

- Colour: --ink #0d0129 (text, 1px borders), --ink-soft (secondary text), --butter #fae59b (primary button, highlights), --teal #19615c (bands), --cream #fffcf7 (canvas), --white (lifted panels), --sunk (hover rows, skeletons). Status: --ok / --ok-tint, --bad / --bad-tint.
- Type: --font-sans (General Sans 400/500/600/700), --font-mono (JetBrains Mono, use for timers, scores, roll numbers, any number in a column). Sizes: --text-meta 13, --text-body 15, --text-lead 18, --text-h3 20, --text-h2 28, --text-h1 40, --text-display up to 64.
- Spacing: --space-1..9 = 4, 8, 12, 16, 24, 32, 40, 64, 96. Layout: --page-max 1200px, --gutter.
- Motion: --ease-out, --dur-fast 150ms, --dur 200ms. Animate only transform and opacity. Reduced motion is handled globally in base.css.
- Focus: 2px ink outline, 2px offset, set globally. Never remove it.

## Layout classes

- `.container` centred 1200px column. `.page` vertical padding for page content (AppShell's main already has both).
- `.stack` / `.stack-lg` vertical gap 16 / 32. `.row` horizontal wrap with gap. `.row-between` spaced ends.
- `.grid` auto-fill cards, min 260px. `.grid-stats` bordered strip holding `Stat` blocks.
- Text: `.meta` 13px secondary, `.lead`, `.display`, `.eyebrow`, `.mono` / `.num` tabular mono, `.error-text`.

## Components (classes)

- Top bar: rendered by AppShell (`.topbar`, `.wordmark`, `.role-label`, `.topnav`, `.topbar-user`, `.menu-toggle`). Do not rebuild it.
- Page header: `<PageHeader title subtitle actions />` (`.page-header`).
- Buttons: `<button className="btn">` yellow sticker (primary, one per view). `btn btn-ink` solid ink. `btn btn-ghost` outlined-on-hover quiet. `btn btn-danger`. Add `btn-sm`, `btn-block`, `btn-icon`. Works on <a> too. `disabled` dims it.
- Cards: `.card` cream bordered, `.card card-lift` white, `a.card.card-link` clickable. `.card-title`.
- Teal band: `<section className="band-teal"><div className="container">...</div></section>` full bleed, cream text. Use `.accent` for yellow text inside.
- Stat: `<div className="grid-stats"><Stat label="Accuracy" value="72%" hint="vs 65% last test" /></div>`.
- Forms: `.field` wraps `.label` + `.input` / `.select` / `.textarea` + `.hint`. Invalid: `aria-invalid="true"` plus `.error-text`. `.form-grid` for responsive columns. Checkbox/radio: `<label className="check"><input type="checkbox" /> Text</label>`.
- Segmented control: `<div className="segmented" role="group"><button aria-pressed="true">A</button>...</div>`, add `segmented-block` for full width.
- Table: `<div className="table-wrap"><table className="table">...</table></div>`. Header is sticky. Numeric cells and headers: `className="num"` (right aligned, mono). Rows highlight on hover.
- Badges: `<span className="badge badge-published">Published</span>`. Variants: draft, published, live, submitted, correct, incorrect, unattempted, warning. Always include the word, never colour alone.
- Tabs: `<div className="tabs" role="tablist"><button className="tab" aria-selected="true">` or `<Link className="tab" aria-current="page">`.
- Progress: `<div className="progress"><span style={{'--value': 0.6}} /></div>` (value 0..1). `progress-yellow` variant.
- Empty state: `<EmptyState title action>text</EmptyState>`.
- Skeleton: `<Skeleton height={20} width="40%" />`, `<SkeletonRows rows={5} />`.
- Dialog: `<Dialog open onClose title footer={<button className="btn">Save</button>}>body</Dialog>` (native <dialog>, modal).
- Toast: `const toast = useToast(); toast('Saved'); toast('Could not save', 'error')`. Provider is already in App.
- Definition list: `<dl className="dl"><dt>Roll number</dt><dd className="mono">24A017</dd></dl>`.
- Score bar: `<ScoreBar label="Physics" value={42} max={100} />`.

## Component APIs (src/components)

- AppShell {roleLabel, nav: {to,label}[], children}: top bar, responsive menu under 720px, user name and sign out. Longest matching nav path is highlighted.
- PageHeader {title, subtitle?, actions?}, Stat {label, value, hint?}, EmptyState {title, children?, action?}, Skeleton {width?, height?}, SkeletonRows {rows?, height?}, ScoreBar {label, value, max, format?}, Dialog {open, onClose, title, children, footer?}, ToastProvider + useToast().
- Illustrations: ExamIllustration (cream on teal), EmptyIllustration (ink on cream). Add new ones in the same flat line-art style: 1.5px strokes, yellow and teal fills only.

## Lib

- lib/http.ts: request<T>(path, {method?, body?}), ApiError {status, detail}, token helpers. 401 clears the token and fires window event 'eas:unauthorized'. status 0 means network failure.
- lib/api.ts: `api.auth`, `api.student`, `api.sessions`, `api.teacher`, plus every type from docs/api-contract.md. Do not edit it; if an endpoint is missing, report it.
- lib/auth.tsx: `useAuth()` gives {user, loading, login, logout}. AuthProvider is in App.
- lib/router.tsx: `useRoute()` gives {path, segments, query}; `navigate('/tests/abc?tab=x')`; `<Link to="/tests">`. Hash based, so links look like #/tests.

## Routing conventions

Home #/. Student: #/tests, #/tests/:testId (lobby), #/exam/:sessionId, #/report/:sessionId, #/review/:sessionId, #/progress.
Teacher: #/overview, #/tests, #/tests/new, #/tests/:id, #/tests/:id/monitor, #/tests/:id/results, #/students, #/students/:id, #/sessions/:id/report.
StudentApp and TeacherApp (src/student/StudentApp.tsx, src/teacher/TeacherApp.tsx) are stubs: each owns its route switch on useRoute().segments and renders inside AppShell. The exam route should render without AppShell (full screen). The student and teacher agents touch only their own folder.

## Copy rules

Sentence case. Plain words. No exclamation marks. No emojis, in code, comments or UI. Buttons say what they do ("Publish test", not "Submit"). Errors say what happened and what to do. Every statistic states its sample size.

## Exam player exception

The player keeps NTA CBT status colours for the question palette, because exam fidelity is the product: not visited grey, not answered red, answered green, marked for review violet, answered and marked violet with a green dot. Define them as player-scoped variables inside the student folder (for example --nta-not-visited), not in tokens.css, and do not reuse them elsewhere. The rest of the player chrome (buttons, dialogs, timer in mono) still uses these tokens.
