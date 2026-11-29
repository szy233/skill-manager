---
name: reading-notes
description: >-
  Turn a research paper into a one-page structured note the reader can reuse
  months later. Use when the user shares a paper, a preprint link or a PDF and
  asks to "take notes", "summarize this paper", "what is the contribution", or
  wants to compare it with papers already noted.
---
# Reading notes

A note is written for the reader's future self: someone who has forgotten the paper and has two minutes. It records what the paper claims, what supports the claim, and what the reader should do about it. It is not a summary of every section.

## When to use

- The user shares one paper and wants it captured.
- The user is building a reading list and wants each entry in the same shape.
- The user asks how a new paper relates to ones already in the log.

Do not use it for a literature survey across many papers at once. That needs a comparison table first, and a note per paper afterwards.

## Steps

1. Read `references/note-template.md` before writing anything, and keep its headings in the same order.
2. Find the single claim the paper would be remembered for. Write it as one sentence a sceptic could test.
3. List the evidence for that claim: the experiment, the dataset, the number. Copy numbers exactly, with their units.
4. Write what would have to be true for the claim to fail, and whether the paper checks it.
5. Keep the note inside the length set in `references/limits.md` §1. If it does not fit, the claim in step 2 is still too broad.
6. Quote the paper only where wording matters, and stay within the quote count in `limits.md` §2.
7. End with one line on what the reader should do next: reproduce, cite, ignore, or wait for a follow-up.
8. Save the note as NOTES.md in the project folder, newest entry on top, and add one line to the reading log.

## House rules

- **Claims before praise.** Never write that a paper is "interesting" or "solid". Say what it shows.
- **One paper, one claim.** A second claim goes under "Also in the paper", in a single line.
- **Numbers carry their conditions.** "Improves accuracy by 3 points" is incomplete without the baseline, the dataset and the metric.
- **Unknown stays unknown.** When the paper does not report something the note needs, write "not reported". Do not estimate it.
- **Venue is context, not evidence.** The table in `references/venues.md` is a starting point for where a paper sits, not a ranking of how far to trust it.
- **Plain words.** Write the note so that a first-year student in the field can follow it without opening the paper.
