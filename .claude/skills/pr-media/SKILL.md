---
name: pr-media
description: Use when opening or updating a PR that changes anything a user sees — a new or changed flow, a dialog, a layout or styling tweak. Explains how the PR gets its video and screenshots (CI records them from e2e specs; the agent records nothing), how to point the recorder at the right specs, and what to write in the PR body. Triggers on "PR video", "PR screenshot", "record the flow", "pr-media", or any frontend PR.
---

# PR media

Reviewers should see a UI change, not just read about it. **You don't record
anything.** `.github/workflows/pr-media.yml` reruns the relevant e2e specs on
CI with `E2E_MEDIA=1` (`frontend/playwright.config.ts` → `mediaUse`), which
saves a 1280×720 video and a final screenshot of every test. It then posts one
PR comment linking the zip and updates that comment on every push. Your job is
to make sure the right specs run and that they show the change.

## Which PRs need what

| Change | Media | What you do |
|---|---|---|
| New or changed flow (steps, dialogs, navigation, a write's feedback) | Video | The spec that drives the flow is in the diff or named in the body |
| Visual-only tweak (spacing, colour, copy, an icon) | Screenshot | Same, and the test ends on the changed screen |
| Backend, tests-only, docs, CI | None | Put `<!-- pr-media: none -->` in the body if the diff touches a spec |

## How specs are picked

The workflow records:
1. every `frontend/e2e/**/*.spec.ts` the PR adds or modifies, and
2. every spec named in the PR body, e.g.
   `<!-- pr-media: e2e/budget.spec.ts e2e/transactions.spec.ts -->`
   (paths relative to `frontend/`; one marker or several).

`<!-- pr-media: none -->` skips the run. Editing the body re-runs it.
A marker counts only **on a line of its own**; one quoted inline (in
backticks, mid-sentence) is ignored, so the body can talk about markers.

UI patches already have to add or extend an e2e spec (CLAUDE.md → "UI
Testing"), so (1) usually covers it. Name a spec in the body when the flow
you changed is driven by a spec you didn't need to edit.

## Make the recording worth watching

- A recorded run pauses 1 s before every action (`slowMo`, `E2E_SLOWMO` to
  change it) so a viewer can follow each click and keystroke. Only actions are
  slowed. A test that just opens a page and asserts is still a 2-second clip,
  so for that kind of change the screenshot is what reviewers look at, and the
  spec that shows a flow should *do* the flow.
- The final screenshot is taken when the test **ends**, so finish a journey
  block on the changed screen rather than navigating away afterwards.
- A journey test records everything it does. That is fine; say in the body
  where in the video the change appears ("second half, after the Budget tab
  opens").
- For phone-only UI, the spec must set a phone viewport itself.
  The recorder is fixed at 1280×720 and scales the page into it.

## In the PR body

Add a short **Screens** section: which specs show the change, where to look
in the video, and the `pr-media` marker if you need one. After pushing, check
that the "PR media" comment appeared. If its run failed, the comment says so
and the recordings show where. `ci.yml`'s e2e job is still the real gate.
