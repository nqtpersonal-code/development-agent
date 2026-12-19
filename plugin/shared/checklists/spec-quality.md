# Spec quality checklist

Used by the spec-checker on `ticket-brief.md`, `screens.md` and `architecture.md` (if present). Every miss becomes one owner question with evidence; a clean pass writes `Verdict: complete`.

1. **Vague words** - wording that cannot be measured ("fast", "reasonable", "user-friendly", "as needed", "etc."). Ask for the number, the list or the example.
2. **Contradictions** - two sections (or the brief and a screen, or the brief and the architecture) that say different things about the same rule, field or screen.
3. **Edge cases** - for each input or list the ticket touches: empty, duplicate, too long, no permission, network or server error. Missing ones are a question, not an assumption.
4. **States** - for each screen that loads or shows data: empty, loading and error states are described.
5. **Data rules** - what is stored, what is required, what happens to existing rows, who owns a record, what deleted or inactive rows do.
6. **Permission rules** - who may see and who may change each thing; "everyone" is stated, not implied.
7. **Every requirement has a TC** - each requirement group in the brief is covered by at least one `TC<n>`; list the uncovered ones.
8. **Every TC is verifiable** - a person (or a script on real data) could say pass or fail from the TC's words alone; list the TCs that need a number, a name or a screen to be checkable.
