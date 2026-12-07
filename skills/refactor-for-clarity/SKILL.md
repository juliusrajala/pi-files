---
name: refactor-for-clarity
description: Find code that is hard to follow, or refactor a named module or behavior. Use for readability reviews, refactoring searches, and requests to simplify control flow, functions, or module boundaries.
---

# Refactor for clarity

Work on one behavior at a time. Start with a question about the code that a maintainer needs to answer. Use short sentences and active verbs. Use the same term for the same operation.

## Select the mode

- **Search:** Use this mode for “find a refactoring target in this folder.” Read the project guide. Trace candidate behaviors in the requested scope. Read callers and tests as needed. Do not edit files. Report up to three candidates. For each, cite a file and symbol, state the hard question, and name the smallest useful change. Recommend one candidate based on the reading problem and how you can test it. If none qualifies, say so. Stop after the recommendation.
- **Target:** Use this mode for “refactor this module” or “simplify this behavior.” Start at the named target. Follow one input from its caller to its result. A file is a starting point, not a requirement to rewrite every function in it. For review-only requests, stop after the plan.

## Plan the target

1. Show the current flow in execution order. Include the first external effect and one failure path. Cite the code. State what the reader must infer.
2. State the observable contract. Include outputs, effect order, and failure behavior. Distinguish a proposed bug fix from a change that preserves behavior. Do not silently include the fix.
3. Show the proposed flow. Name what stays in place. Start with deletion, a better name, or moving related statements together. Propose a split only if it answers the hard question.
4. Name a test at the caller that can observe the difference. For a non-trivial edit, use the project's planning process or the `plan-control-flow` skill. Wait for approval before editing.

## Apply these design rules

**Control flow**

- Put each check before the effect it protects. If each item can succeed independently, preserve that contract. If a batch must pass as a unit, check the whole batch before the first effect.
- Use an early return for a branch that ends the operation. Keep the main path in execution order. Preserve deliberate concurrency, cancellation, and cleanup.
- Make the failure path answer two questions: What has already happened? What will not run? Do not replace an error with an empty result unless the contract treats them alike.

**Modules**

- Split at a contract you can state in one sentence. Name the input, result, or effect that one module owns. Keep policy with its owner.
- Keep code together if the reader must open both pieces to understand one decision. Share a rule when callers need the same rule. Similar lines alone do not justify a shared module.

**Functions**

- Give each function one coherent task. Name it for a decision, a result, or an effect. Do not hide a write, send, or retry inside a function named as a check.
- Extract a function when its contract lets the caller omit a detail. Keep a condition inline when its test and consequence are clearer together.
- Remove helpers that only rename the next call without adding meaning. Do not set limits on line count or require a new file.

## Verify the change

Protect existing behavior with tests before moving code if coverage is missing. For an approved bug fix, first show a case that fails for the old behavior. Test observable results and effects, not calls to new private helpers. Run the affected component checks. Review the diff for changes outside the approved behavior.

Finish with three items: the original question, the code that now answers it, and the test that protects the answer. State which checks did not run. Stop when the question is easy to answer.

See [Worked examples](references/worked-examples.md) for two different design choices.
