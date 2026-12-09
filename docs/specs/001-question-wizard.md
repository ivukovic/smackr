# Spec 001 — Question wizard (AskUserQuestion, the official way)

| | |
|---|---|
| Status | Done in 3.3.0 |
| Target version | 3.3.0 |
| Owner | Claude Code (implementation), Igor (review) |
| Depends on | nothing |

## 1. Why

When Claude asks a multiple-choice question (`AskUserQuestion`), the Claude Code terminal shows a **wizard**: one
question per step with its `header` as a tab, the options with descriptions, an "Other" free-text choice, multi-select
where allowed, and a final **review step where all answers are submitted at once**. Smackr today shows all questions
stacked in one dock and sends the answers back as a **deny reason** ("The user already answered this question…").
That was a workaround: Claude sees a *denied tool call* plus prose, not real answers.

Since Claude Code **v2.1.85** a `PreToolUse` hook can answer `AskUserQuestion` properly: return
`permissionDecision: "allow"` together with `updatedInput` that echoes the original `questions` and adds an `answers`
object. Claude then gets a normal tool result with the user's answers, exactly as if they were picked in the terminal.

Goal: Smackr gets the same wizard as the terminal (on the computer and the phone) and answers the official way.

## 2. Facts from the Claude Code docs (verified 2026-12-09)

Sources: `https://code.claude.com/docs/en/hooks` (PreToolUse → AskUserQuestion, defer) and
`https://code.claude.com/docs/en/agent-sdk/user-input` (question and response format).

**Tool input** (`tool_input` of the PreToolUse event, `tool_name: "AskUserQuestion"`):

```json
{
  "questions": [
    {
      "question": "How should I format the output?",
      "header": "Format",
      "options": [
        { "label": "Summary", "description": "Brief overview" },
        { "label": "Detailed", "description": "Full explanation" }
      ],
      "multiSelect": false
    }
  ]
}
```

- 1–4 questions per call, 2–4 options per question, `header` max 12 characters.
- An option may carry `preview` (markdown: ASCII art / fenced code, or an HTML `<div>` fragment). The docs describe it
  for the Agent SDK (`toolConfig.askUserQuestion.previewFormat`); in hook events it may be absent — render it when present.
- `AskUserQuestion` is not available in subagents.

**Hook output that answers it:**

```json
{
  "hookSpecificOutput": {
    "hookEventName": "PreToolUse",
    "permissionDecision": "allow",
    "updatedInput": {
      "questions": [ /* the ORIGINAL questions array, unchanged */ ],
      "answers": {
        "How should I format the output?": "Summary",
        "Which sections should I include?": ["Introduction", "Conclusion"]
      }
    }
  }
}
```

- Keys of `answers` are the **exact** `question` text; values are the **exact** option `label`.
- Multi-select: an array of labels (a `", "`-joined string is also accepted — use the array).
- Free text ("Other"): the user's text itself is the value, not the word "Other".
- `"allow"` without `updatedInput` does **not** answer the question.
- The SDK response format also has an optional `response` (a freeform reply instead of answering; Claude then receives
  "The user responded: …"). Whether a PreToolUse hook may set it through `updatedInput` is **not documented** — see §6.
- **Verified 2026-12-09 on Claude Code 2.1.340 (Windows)** with a throwaway PreToolUse hook:
  - `answers: { "<question>": "SQLite" }` → Claude gets the tool result
    `Your questions have been answered: "<question>"="SQLite". You can now continue with these answers in mind.`
  - `answers: {}, response: "Use Postgres"` → Claude gets `The user did not answer the questions.` — **`response` is
    not honoured from a hook**, so `reply` is implemented as a deny with a reason (§6).
  - In `claude -p` (print mode) Claude has **no `AskUserQuestion` tool** at all; it exists with
    `--permission-prompt-tool stdio` (the SDK path, used for the check). Sessions Smackr launches with `claude -p`
    therefore never ask questions.
- **Decision (Igor, 2026-12-09): no compatibility mode.** Smackr requires Claude Code ≥ 2.1.85 for answering questions
  and says so in the README; older versions answer in the terminal.

## 3. User experience

### 3.1 Where the wizard appears

| Place | Behaviour |
|---|---|
| Session dock (desktop and phone) | Replaces today's stacked question dock |
| ⏳ Waiting for you | The card shows the first question; "Answer →" opens the session with the wizard |
| Mini window 📌 | Shows "❓ Claude asks: …" and an **Answer** button that focuses the main window on that session (no wizard in the mini window) |
| Notifications (Web Push, ntfy, desktop, later Telegram) | Text "asks: <first question>"; tapping opens the session with the wizard. No answer buttons in notifications |

### 3.2 Steps

```text
[ Format ]─[ Sections ]─[ Review ]          2 / 3
────────────────────────────────────────────────────
Which sections should I include?      (choose any)
 ☑ Introduction     Opening context
 ☐ Conclusion       Final summary
 ☐ Other…           [ type your own answer       ]
────────────────────────────────────────────────────
[ ← Back ]                 [ Skip question? no ]  [ Next → ]
```

1. **Stepper** at the top: one chip per question using its `header` (fall back to "Q1", "Q2"…), then **Review**.
   Answered steps show ✓. Chips are clickable to jump back. Progress "n / total".
2. **One question per step**: the full `question` text, then the options as large tap targets with `description`
   underneath.
   - Single-select: tapping an option selects it **and moves to the next step** (like the terminal).
   - Multi-select: checkboxes plus a **Next** button (disabled until at least one choice or Other text).
   - **Other…** is always the last choice: selecting it reveals a text field (max 1000 characters); Enter / Next
     confirms. In multi-select, Other text is added to the selected labels.
3. **Preview**: if any option has `preview`, show it next to the options (desktop) or under the focused option (phone).
   - Markdown preview → render with the existing `md()` (code blocks keep monospace).
   - HTML preview → render inside `<iframe sandbox="" srcdoc="…">` (no scripts, no same-origin, no forms, no top
     navigation), fixed height with scrolling. Never inject preview HTML into the page DOM.
4. **Review step**: every question with its answer(s); each row has "Edit" that jumps to its step.
   Buttons: **Submit answers** (primary, enabled only when every question has an answer) · **Back**.
5. Secondary actions, available on every step, in a "⋯" menu or as text links:
   - **Skip — let Claude decide**: today's "Skip" (Claude gets "the user chose not to answer").
   - **Reply in your own words instead…**: a text field; sends a freeform reply instead of per-question answers (§6).
6. After submit: the dock shows "✓ Answer sent — Claude continues" (existing toast) and the conversation gets one
   decision item, e.g. `Answer · Format → Summary · Sections → Introduction, Conclusion`.

### 3.3 Behaviour details

- **Keyboard (desktop):** `1`–`4` pick an option, `5` / `o` focuses Other, `Space` toggles in multi-select,
  `Enter` = Next / Submit, `←` / `→` previous / next step, `Esc` goes back one step (never closes the wizard).
- **Draft:** answers in progress are kept per request id in memory and `sessionStorage`, so switching sessions, views
  or reloading does not lose them. A draft is dropped when the request is decided or expires.
- **Several devices:** if the request is decided elsewhere (another phone, the terminal, a timeout), the wizard closes
  and shows a small note "Answered elsewhere" / "Expired — Claude asked in the terminal" (existing texts where
  possible).
- **Shortcut for the simplest case:** when the call has exactly **one single-select question**, tapping an option
  submits right away, after a 3-second "Undo" toast. Every other case goes through the Review step.
- Long texts wrap; options never truncate their label (the label is what Claude receives).
- Accessibility: options are `role="radio"` / `role="checkbox"` inside a `role="radiogroup"`/`group` labelled by the
  question; focus moves to the question heading on each step.
- All new strings go through `t()` with Croatian in `src/ui/i18n/hr.json`.

## 4. Server and protocol

### 4.1 Keep the original questions

Today `core/state/events/control.js#askQuestion` shortens question text and labels (`short(…, 80)`) for display. The
answer keys and values must be **exact**, so:

- Store the **original, unmodified** `tool_input.questions` on the pending request in `control/approve.js`
  (`create({ …, questions: raw })`). Cap only by count (4 questions × 4 options as documented; ignore extras) and
  total size (reject the wizard and fall back to the terminal if the JSON is larger than 64 KB).
- The state/feed copy may stay shortened and redacted for display. Option previews are kept only on the pending request
  (not in `state.json`), and are delivered to the UI with the session feed for that request.

### 4.2 Decision API

`POST /api/decide` for `kind: "ask"` accepts the new shape (the old `answers: [{q, a}]` stays accepted for one release):

```json
{
  "id": "<request id>",
  "behavior": "answer",
  "picks": [
    { "q": 0, "options": [1], "other": "" },
    { "q": 1, "options": [0, 1], "other": "and a FAQ" }
  ]
}
```

- The UI sends **indexes**, never label text; the server maps indexes to the exact original labels. This avoids any
  escaping or truncation mismatch.
- Validation (400 with a translated error on failure): every question index present exactly once; single-select →
  exactly one of (one option index) or (non-empty `other`); multi-select → at least one option or `other`; indexes in
  range; `other` ≤ 1000 characters after trim.
- `behavior: "reply"` with `{ "text": "…" }` → freeform reply (§6). `behavior: "deny"` stays as Skip.
- One-time links in notifications do not answer questions (unchanged).

### 4.3 Hook output (`control/approve.js#hookOutput` for `kind: "ask"`)

- **answer** →
  `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"allow","updatedInput":{"questions":<original>,"answers":{…}}}}`
  with single-select values as strings, multi-select values as arrays of strings (labels in the option order, then
  the Other text last).
- **deny (Skip)** → unchanged deny with the English reason.
- **reply** → see §6.
- ~~Compatibility mode (Claude Code < 2.1.85)~~ — **dropped** (Igor, 2026-12-09): no version detection, no `askMode`;
  the README states the requirement (Claude Code ≥ 2.1.85).

### 4.4 Conversation feed

- Decision item text: `Answer · <header or question> → <value>` joined with ` · `, values redacted with
  `core/redact.js` (free text may contain secrets), max 400 characters.
- The feed keeps showing the questions as they were asked (unchanged).

### 4.5 Other surfaces

- Launched sessions (`claude -p` from Smackr): same output; no change in `control/gate.js` other than passing the raw
  questions through.
- `waitMsg`, notifications: unchanged ("asks: <first question>").

## 5. Tests (all must pass on Windows, macOS, Linux — use `stop()` / `cleanup()` from `test/helpers.js`)

E2E through the real hook (style of `test/control.test.js`):

1. Single-select answer → hook prints `allow` + `updatedInput.questions` deep-equal to the original +
   `answers[q] === "<exact label>"`.
2. Multi-select with two options and Other text → array value in option order with the Other text last.
3. Labels with quotes, `→`, emoji and 80+ characters come back byte-identical.
4. Validation: missing question, two picks for single-select, index out of range, empty Other, 1001-character Other →
   400 and the hook keeps waiting.
5. Skip → deny output unchanged. Reply → §6 output.
6. ~~Compatibility mode~~ — dropped with the compatibility mode.
7. Old API shape `answers: [{q,a}]` still works for one release (maps by question text; a value that does not match a
   label is free text).
8. Decided elsewhere: a second `/api/decide` → 409 "already decided".
9. i18n: new strings present in `hr.json` (existing `test/i18n.test.js` covers it).

UI (Playwright smoke, run locally like the screenshot scripts, not in CI): wizard renders for 1/2/4 questions, single
tap advances, review shows all answers, Submit sends the index payload, keyboard shortcuts, HTML preview is inside a
sandboxed iframe, no console errors, English and Croatian, desktop 1360×820 and phone 390×844.

## 6. Open point to verify on a real Claude Code (do this first, before building §3.2 item 5)

Whether `updatedInput.response` (freeform reply) is honoured by `AskUserQuestion` when set from a PreToolUse hook is not
documented. Procedure:

1. Write a throwaway hook that returns `allow` with `updatedInput: { questions, answers: {}, response: "Use Postgres" }`.
2. In a real Claude Code session ask Claude to use AskUserQuestion; check the transcript/tool result.
3. If Claude receives "The user responded: Use Postgres" → implement `reply` that way.
   Otherwise → implement `reply` as a deny with the reason
   `"The user answered in their own words instead of picking an option:\n<text>"`.
4. Record the result in this spec (§2) and in `CHANGELOG.md`.

Also verify once on real Claude Code that the official answer shows in the terminal as answered (no second prompt)
and that `/rewind` / resume of that session still shows the answers.

**Result (2026-12-09, Claude Code 2.1.340):** `response` is ignored → `reply` = deny with the reason above (see §2).
The official answer reaches Claude as a normal tool result. The interactive terminal (no second prompt, `/rewind`,
resume) is **not yet checked** — it needs a person at an interactive `claude` session.

## 7. Small fixes to include

- `control/approve.js#decide` returns the untranslated Croatian error `'krivi odgovor'` for an invalid behaviour —
  replace with `t('invalid answer')` and add the Croatian entry.
- `types.js`: extend `Question` with `preview?` and `PendingDecision` with `questionsRaw` (no `askMode` — see §4.3).

## 8. Acceptance criteria

- [x] Answering 1–4 questions in Smackr gives Claude a normal AskUserQuestion result (official mode), verified once on a
      real Claude Code ≥ 2.1.85 on Windows (hook output checked on 2.1.340; the Smackr → interactive terminal round trip
      is still to be done by Igor).
- [x] The wizard works with mouse, touch and keyboard, in English and Croatian, on desktop and phone (Playwright smoke,
      1360×820 and 390×844).
- [x] ~~Older Claude Code keeps working through compatibility mode~~ — dropped; the README states Claude Code ≥ 2.1.85.
- [x] `npm run check` passes; CHANGELOG 3.3.0, README "Controlling Claude from Smackr" and `docs/ARCHITECTURE.md`
      updated; screenshot `docs/images/question-wizard.png` (phone) added to the README.
