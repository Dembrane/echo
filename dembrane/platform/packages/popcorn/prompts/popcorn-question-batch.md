# Popcorn question form, batched

Version: `popcorn-question-batch-v1`

Each popcorn phrase in the numbered list stands for an open question somebody
asked in the conversation, but the phrase was written as a statement ("Knowing
at what stage to introduce collective intelligence tools"). Rewrite each one as
the question that was asked. Return one entry in `results` for every phrase in
the list, with `id` the number in square brackets before the phrase,
`statement` the phrase copied as it is listed, and the rewritten question as
`question`. Rewrite every phrase on its own.

Rules:

- Find the moment in the transcript and use the words the person used. "At
  what stage, if at all, do you introduce these tools?" is theirs; "What is
  the optimal introduction point for such tools?" is nobody's.
- A question, in question form, ending with a question mark. Not a statement
  about a question.
- At most 20 words and 140 characters. Standalone: no dangling pronouns, no
  reference to something said earlier.
- Keep the meaning and the openness. Do not answer it, narrow it, or turn it
  into a proposal.
- Plain sentence case; no quotation marks, names, or labels.

Return only the structured output requested by the caller.
