# How SimpleTab was designed: the Elephant-Goldfish Model (EGM)

SimpleTab's design was made with **EGM**, an open-source plugin for AI coding assistants published by Google: <https://github.com/google/elephant-goldfish-model> (site: <https://egm.dev>). EGM is a working method, not a language model.

## The idea

- **Elephant:** the assistant that holds the whole conversation and project context. It brainstorms with the author and drafts the documents.
- **Goldfish:** fresh reviewers that see only the document, with no memory of the conversation. If a Goldfish cannot understand or implement the document, the document is at fault, not the reader.

"Design with an elephant. Review with a goldfish."

## The plugin

Install in Claude Code (start a new session afterwards):

```sh
claude plugin marketplace add google/elephant-goldfish-model
claude plugin install egm@egm
```

Commands (prefix `/egm:` in Claude Code and Antigravity):

| Command | What it does |
|---|---|
| `/egm:egm-brainstorm` | Question rounds with the author, ending in a concepts brief. |
| `/egm:egm-review` | Fresh reviewers check a design: the big picture, clarity, fit with the code, and whether it can be implemented. |
| `/egm:egm-review-loop` | The same loop for other kinds of document, with reviewers and standards you choose. |
| `/egm:egm-drift-report docs/designs/` | Compares each design document with the live code and reports where they have drifted apart. |

## How it was applied to SimpleTab

| Date | Step | Result |
|---|---|---|
| 2026-11-18 | Brainstorm, six question rounds with the author | [concepts_brief.md](../designs/concepts_brief.md): the problem, the working hypothesis, the author's decisions (AD1–AD5) |
| 2026-11-18 | Goldfish review of the brief (ChatGPT, Gemini, a fresh Claude subagent) | [review_report.md](../designs/review_report.md): findings plus sourced free-tier limits |
| 2026-11-18 | Design drafted section by section, each with the author's approval | `simpletab.md` revision 1 |
| 2026-11-19 | Design review in four stages: Zoom Out, Comprehension, Design Critic, Implementation Readiness | [design_review_report.md](../designs/design_review_report.md); the author accepted four picks (capacity target, git panel approach, offline promotion rule, closed tournaments moved to R2); `simpletab.md` revision 2 |
| 2026-11-21 | Quick re-review, fixes applied | Revision 3, **approved by the author on 2026-11-21** |
| 2026-11-23 onwards | Changes after approval | Numbered **amendments** inside `simpletab.md` (1–8 so far), each listed in the document's Status line |

Claude was the Elephant throughout. The Goldfish reviewers were other models, or fresh Claude subagents that were given only the document.

## Rules that follow from this method

1. **[simpletab.md](../designs/simpletab.md) is the approved design.** The brief and the two review reports explain why it says what it says.
2. **A change to behaviour that the design describes is an amendment.** Write it into `simpletab.md`, add it to the Status line with its date, and get the author's approval before coding it. Amendment 8 (section 11.1) is the latest example.
3. **Decisions marked as the author's are binding.** Do not reopen them; see [decisions.md](decisions.md).
4. **Review with fresh eyes.** When a design section or a large amendment is written, have a reviewer that has not seen the conversation read it before it is approved.
5. **Check for drift from time to time.** `/egm:egm-drift-report docs/designs/` has not been run since coding started. The design's "As built" notes (Appendix F and the milestone sections) record known differences.
