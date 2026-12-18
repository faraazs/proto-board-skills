---
name: copywriting
description: Use when writing, editing or reviewing the words of a website, landing or product page, app screen, email, ad or design variant — headlines, subheads, buttons, section copy, microcopy, sample content — or when copy reads generic, salesy or machine-written.
---

# Copywriting

Copy reads as generated when it has a shape and no facts behind it. Write from facts, in the voice of a real person who knows them, then check the draft against `reference/tells.md`. The `design-philosophy` skill and the project's own docs win where they say more (for a health or finance brand, the project's claim rules and never-lists come first).

## Before drafting
1. **Fact sheet.** List what is true and usable: what the product does and how, who it is for in their own words, prices and what they include, steps in order, names (people, partners, places), real proof with its source. Mark each gap `[NEED: …]`. Never fill a gap with an invented number, story, quote or name.
2. **Read the claim rules.** Check the project's docs (AGENTS.md, a brief, a claims or compliance doc) for words and claims it forbids, and treat them as bans. If the project has a rule pack (`docs/compliance/rules.json`), run it on every draft with the `copy-audit` skill before the self-check.
3. **Who is writing.** Pick the person whose page this is (the founder, the head roaster, the support lead). Decide what they know cold, which gets the most words, and what they'd cut first. Their opinions can be built; their experiences cannot.
4. **Reader's questions.** Shape the page from what the reader asks, in order (what is it, is it for me, what does it cost, who's behind it, what happens next), not from a section template.

## Drafting
- **Say each fact once per page**, in the one place the reader needs it. Before writing a section, list the facts earlier sections already stated and leave them out. Partner names, the price promise and the button's promise are the usual repeats.
- **No descriptor the context already gives:** no "certified" on every roaster, no "an independent roastery" after the roastery's name, no line under a heading that restates it.
- **Facts that are numbers, quantities, schedules or prices become a component, not a sentence.** "one bag every two weeks, three bags a plan, ships on Mondays" is a designed element (a bag grid, a cadence strip, a plan switch that updates them), drawn with the page's design skills; the copy around it only says what the component can't.
- Headlines are short sentences (about eight words or fewer) with a subject and a verb. No emphasis inside a heading: no italic or coloured word, no two-tone line.
- One idea per section. Spend words where the facts are; some sections are two lines.
- Make the reader or a named person the subject. Use is, has and real verbs.
- Repeat the reader's word for a thing; don't cycle synonyms.
- Buttons say what happens next ("Start your subscription"), the same words everywhere it repeats.
- Microcopy (errors, empty states, confirmation) gets the same care as the hero.
- Sample content in prototypes fits the product's real users and place; never the stock cast in `reference/tells.md`.

## Self-check (every draft, before it ships or goes on a board)
1. Search headlines, subheads and buttons for `<em>`, `<i>`, `<span`, "not ", "isn't", "no ", "without", "rather than", "instead of", "?", ":" and "—"; test each hit against the typographic and structural tells.
2. Read every heading alone. If it has the shape "Noun, adverb-ed." or "X, made Y.", rewrite it as a sentence.
3. Read the last line of every section for a tidy closer, and the footer for a sign-off.
4. **Swap test:** if a heading would work unchanged on a competitor's site, rewrite it from the fact sheet.
5. Count caps per section (threes, fragments, cap words). Two cap patterns in one paragraph means rewrite the paragraph.
6. Compare section lengths; if they're all alike, cut the weakest.
7. **Repeat check:** highlight every fact (a name, a number, a promise). Any fact printed twice on one page keeps only its most useful place. Any sentence that lists numbers becomes a component request.
8. **Cut check:** delete each sentence in turn; if the page still says everything the reader needs, leave it deleted.
9. Anything that needs a fact you don't have stays `[NEED: …]`, and you say so.

## Quick reference
| Draft says | Write instead |
|---|---|
| "Coffee, roasted *honestly*." | "We roast every bag the week it ships." |
| "Care you can *see through*." | "You see every charge before you pay." |
| "We hide nothing: not the farm, not the roast date, not the price." | The origin row, and a page that names the farm. |
| "HOW IT WORKS" over "How it works" | "How a delivery works" alone |
| "Join 10,000+ happy customers" | Nothing, or a real sourced count in a sentence |
| "A six-week plan: one bag every two weeks, three bags in all." | A plan component: three bags on a strip, the next ship date marked, a 2/4-week switch that updates both |
