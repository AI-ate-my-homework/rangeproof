# RangeProof morning report: night-1

**Verdict:** 6 fix(es) merged, 2 parked, 0 skipped, 0 unfinished, 4 probe(s) stuck, 0 target(s) never tested. A mixed night.

## Needs you
Fix the Tirion worker configuration: `eslint-plugin-react-redux-10_17_0-3e348798-b975e47e` stopped on "configuration: tirion permission_fail, no fix was judged: non-interactive prompt requested permission; this permission needs an explicit non-interactive choice; --prompt-permission-mode allow-and-reco".

## Before and after
| target | version | before | after |
| --- | --- | --- | --- |
| eslint-plugin-header | eslint 8 | 47 passed, 0 failed | not re-measured |
| eslint-plugin-header | eslint 9 | 47 passed, 0 failed | not re-measured |
| eslint-plugin-header | eslint 10 | 47 passed, 0 failed | not re-measured |
| eslint-plugin-filenames | eslint 8 | 77 passed, 0 failed | 77 passed, 0 failed |
| eslint-plugin-filenames | eslint 9 | crash | 77 passed, 0 failed |
| eslint-plugin-filenames | eslint 10 | crash | 77 passed, 0 failed |
| eslint-plugin-redux-saga | eslint 8 | 45 passed, 0 failed | not re-measured |
| eslint-plugin-redux-saga | eslint 9 | 45 passed, 0 failed | not re-measured |
| eslint-plugin-redux-saga | eslint 10 | 45 passed, 0 failed | not re-measured |
| eslint-plugin-typescript-sort-keys | eslint 8 | 624 passed, 0 failed | 624 passed, 0 failed |
| eslint-plugin-typescript-sort-keys | eslint 9 | 555 passed, 69 failed | 555 passed, 69 failed |
| eslint-plugin-typescript-sort-keys | eslint 10 | 3 passed, 621 failed | 545 passed, 79 failed |
| eslint-plugin-ssr-friendly | eslint 9 | 1 passed, 0 failed | 1 passed, 0 failed |
| eslint-plugin-ssr-friendly | eslint 10 | 0 passed, 1 failed | 1 passed, 0 failed |
| eslint-plugin-es | eslint 8 | 2030 passed, 0 failed | 2030 passed, 0 failed |
| eslint-plugin-es | eslint 9 | 400 passed, 1630 failed | 1997 passed, 33 failed |
| eslint-plugin-es | eslint 10 | 270 passed, 1760 failed | 1997 passed, 33 failed |
| eslint-plugin-react-redux | eslint 8 | 244 passed, 0 failed | not re-measured |
| eslint-plugin-react-redux | eslint 9 | 244 passed, 0 failed | not re-measured |
| eslint-plugin-react-redux | eslint 10 | 162 passed, 82 failed | not re-measured |
| eslint-plugin-inclusive-language | eslint 8 | 57 passed, 0 failed | 57 passed, 0 failed |
| eslint-plugin-inclusive-language | eslint 9 | 30 passed, 27 failed | 30 passed, 27 failed |
| eslint-plugin-inclusive-language | eslint 10 | 30 passed, 27 failed | 30 passed, 27 failed |
| eslint-plugin-write-good-comments | eslint 8 | 8 passed, 0 failed | not re-measured |
| eslint-plugin-write-good-comments | eslint 9 | 8 passed, 0 failed | not re-measured |
| eslint-plugin-write-good-comments | eslint 10 | 0 passed, 8 failed | not re-measured |
| eslint-plugin-cucumber | eslint 8 | 127 passed, 0 failed | 127 passed, 0 failed |
| eslint-plugin-cucumber | eslint 9 | crash | 56 passed, 71 failed |
| eslint-plugin-cucumber | eslint 10 | crash | 56 passed, 71 failed |

## Fixes
- `eslint-plugin-filenames-10_17_0-32fc70dd-c9c46092`: merged. Pull request: https://github.com/AI-ate-my-homework/eslint-plugin-filenames/pull/1. Gate: https://sonarcloud.io/dashboard?id=AI-ate-my-homework_eslint-plugin-filenames&pullRequest=1
- `eslint-plugin-typescript-sort-keys-10_17_0-d32e4dad-b975e47e`: merged. Pull request: https://github.com/AI-ate-my-homework/eslint-plugin-typescript-sort-keys/pull/1. Gate: https://sonarcloud.io/dashboard?id=AI-ate-my-homework_eslint-plugin-typescript-sort-keys&pullRequest=1
- `eslint-plugin-ssr-friendly-10_17_0-fea48caf-a8e7e3cd`: merged. Pull request: https://github.com/AI-ate-my-homework/eslint-plugin-ssr-friendly/pull/1. Gate: https://sonarcloud.io/dashboard?id=AI-ate-my-homework_eslint-plugin-ssr-friendly&pullRequest=1
- `eslint-plugin-es-10_17_0-00d73851-c7b1f60a`: merged. Pull request: https://github.com/AI-ate-my-homework/eslint-plugin-es/pull/1. Gate: https://sonarcloud.io/dashboard?id=AI-ate-my-homework_eslint-plugin-es&pullRequest=1
- `eslint-plugin-inclusive-language-10_17_0-9efd2f75-b975e47e`: merged. Pull request: https://github.com/AI-ate-my-homework/eslint-plugin-inclusive-language/pull/1. Gate: https://sonarcloud.io/dashboard?id=AI-ate-my-homework_eslint-plugin-inclusive-language&pullRequest=1
- `eslint-plugin-write-good-comments-10_17_0-c5f45573-b975e47e`: NOT merged (parked). Pull request: https://github.com/AI-ate-my-homework/eslint-plugin-write-good-comments/pull/2. Gate: https://sonarcloud.io/dashboard?id=AI-ate-my-homework_eslint-plugin-write-good-comments&pullRequest=2
- `eslint-plugin-cucumber-10_17_0-b3290aa7-c9c46092`: merged. Pull request: https://github.com/AI-ate-my-homework/eslint-plugin-cucumber/pull/1. Gate: https://sonarcloud.io/dashboard?id=AI-ate-my-homework_eslint-plugin-cucumber&pullRequest=1

## Proven range
Measured on each fork's base commit (see Details); a fix not merged into it is not part of it.

- **eslint-plugin-header**: Proven range: 8.0.0 to 10.17.0 · Declared range: `>=7.7.0` · Gaps: none
- **eslint-plugin-filenames**: Proven range: 8.0.0 to 10.17.0 · Declared range: `*` · Gaps: none
- **eslint-plugin-redux-saga**: Proven range: 8.0.0 to 10.17.0 · Declared range: `>= 6.7.0` · Gaps: none
- **eslint-plugin-typescript-sort-keys**: Proven range: 8.0.0 to 8.57.1 · Declared range: `^7 \|\| ^8` · Gaps: fail: 25 releases (10.0.0 … 10.17.0); tooling: 51 releases (9.0.0 … 9.39.5)
- **eslint-plugin-ssr-friendly**: Proven range: 9.0.0 to 10.17.0 · Declared range: `>=9.0.0` · Gaps: none
- **eslint-plugin-es**: Proven range: 8.0.0 to 8.57.1 · Declared range: `>=4.19.1` · Gaps: fail: 76 releases (9.0.0 … 10.17.0)
- **eslint-plugin-react-redux**: Proven range: 8.38.0 to 9.39.5 · Declared range: `^7 \|\| ^8 \|\| ^9.7` · Gaps: fail: 66 releases (8.0.0 … 10.17.0)
  - Suggestion for a human, nothing was changed: peer range `>=8.38.0 <9.40.0`. Every tested release in it passed.
- **eslint-plugin-inclusive-language**: Proven range: 8.0.0 to 8.57.1 · Declared range: unknown · Gaps: fail: 76 releases (9.0.0 … 10.17.0)
- **eslint-plugin-write-good-comments**: Proven range: 8.0.0 to 9.39.5 · Declared range: unknown · Gaps: fail: 25 releases (10.0.0 … 10.17.0)
- **eslint-plugin-cucumber**: Proven range: 8.0.0 to 8.57.1 · Declared range: unknown · Gaps: fail: 76 releases (9.0.0 … 10.17.0)

## Failed, refused, skipped or parked
- `eslint-plugin-react-redux-10_17_0-3e348798-b975e47e` parked: configuration: tirion permission_fail, no fix was judged: non-interactive prompt requested permission; this permission needs an explicit non-interactive choice; --prompt-permission-mode allow-and-record allows this request once and records it, --prompt-permission-mode auto-approve-ask allows each request once without saving rules, and a matching PermissionRequest hook can answer the request
- `eslint-plugin-write-good-comments-10_17_0-c5f45573-b975e47e` parked: gate not proven: timeout, no analysis found
- `probe-eslint-plugin-typescript-sort-keys-10_17_0-9aedf141` parked: no source-level cause to fix: 9 broken, 10 broken
- `probe-eslint-plugin-es-10_17_0-fd877159` parked: no source-level cause to fix: 9 broken, 10 broken
- `probe-eslint-plugin-inclusive-language-10_17_0-b0a8177c` parked: no source-level cause to fix: 9 broken, 10 broken
- `probe-eslint-plugin-cucumber-10_17_0-17d8749e` parked: no source-level cause to fix: 9 broken, 10 broken
- eslint-plugin-typescript-sort-keys 9: 69 failure(s) not attributed to the source, first: test-tooling: Error: Invalid Options: - Unknown options: useEslintrc
- eslint-plugin-typescript-sort-keys 10: 81 failure(s) not attributed to the source, first: test-tooling: Error: Invalid Options: - Unknown options: useEslintrc
- 18 more in Details, at the end.

## Interruptions
- Longest untouched stretch: 375.0 min, 2026-12-23T09:00:14.304Z to 2026-12-23T15:15:14.313Z.
- Started 2026-12-23T09:00:14.304Z.
- Last line 2026-12-23T15:15:14.313Z (stop: time is up).

## Cost
- 9 Tirion launch(es), about $1.52 charged to the budget.
- Diagnoses: 8, $0.11 as reported by claude.

## Test adapter
- eslint-plugin-header: 78 version(s), converted: none; nothing unconverted.
- eslint-plugin-filenames: 78 version(s), converted: parserOptions 2886, sourceTypeScript 624; nothing unconverted.
- eslint-plugin-redux-saga: 78 version(s), converted: parserOptions 78; nothing unconverted.
- eslint-plugin-typescript-sort-keys: 78 version(s), converted: parserOptions 156, parser 156; nothing unconverted.
- eslint-plugin-ssr-friendly: 78 version(s), converted: none; nothing unconverted.
- eslint-plugin-es: 78 version(s), converted: parserOptions 2964, globals 156, parser 4992; nothing unconverted.
- eslint-plugin-react-redux: 78 version(s), converted: none; nothing unconverted.
- eslint-plugin-inclusive-language: 78 version(s), converted: parserOptions 234, sourceTypeScript 234, unchangedOutput 1326; nothing unconverted.
- 2 more in Details, at the end.

<details>
<summary>Details</summary>

### Pinned packages
- eslint-plugin-typescript-sort-keys 10: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-inclusive-language 9: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-typescript-sort-keys 10.17.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.16.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.15.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.14.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.13.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.12.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.11.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.10.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.9.1: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.8.1: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.7.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.6.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.5.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.4.1: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.3.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.2.1: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.1.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.0.3: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.17.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.16.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.15.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.14.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.13.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.12.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.11.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.10.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.9.1: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.8.1: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.7.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.6.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.5.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.4.1: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.3.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.2.1: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.1.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.0.3: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.39.5: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.38.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.37.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.36.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.35.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.34.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.33.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.32.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.31.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.30.1: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.29.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.28.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.27.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.26.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.25.1: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.24.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.23.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.22.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.21.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.20.1: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.19.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.18.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.17.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.16.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.15.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.14.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.13.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.12.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.11.1: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.10.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.9.1: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.8.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.7.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.6.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.5.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.4.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.3.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.2.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.1.1: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.0.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-inclusive-language 10.17.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.16.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.15.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.14.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.13.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.12.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.11.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.10.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.9.1: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.8.1: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.7.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.6.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.5.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.4.1: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.3.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.2.1: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.1.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.0.3: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.39.5: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.38.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.37.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.36.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.35.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.34.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.33.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.32.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.31.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.30.1: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.29.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.28.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.27.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.26.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.25.1: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.24.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.23.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.22.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.21.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.20.1: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.19.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.18.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.17.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.16.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.15.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.14.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.13.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.12.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.11.1: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.10.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.9.1: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.8.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.7.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.6.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.5.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.4.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.3.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.2.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.1.1: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.0.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-typescript-sort-keys 10.9.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.8.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.4.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.2.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.0.2: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.0.1: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-typescript-sort-keys 10.0.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.9.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.8.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.4.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.2.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.0.2: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.0.1: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 10.0.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.39.4: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.39.3: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.39.2: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.39.1: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.39.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.30.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.25.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.20.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.11.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.9.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-es 9.1.0: pinned @typescript-eslint/parser@8 typescript@5.9
- eslint-plugin-inclusive-language 10.9.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.8.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.4.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.2.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.0.2: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.0.1: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 10.0.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.39.4: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.39.3: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.39.2: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.39.1: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.39.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.30.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.25.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.20.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.11.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.9.0: pinned jest@29 babel-jest@29 jest-environment-node@29
- eslint-plugin-inclusive-language 9.1.0: pinned jest@29 babel-jest@29 jest-environment-node@29

eslint-plugin-header, eslint on base `59c990a5665c664e8aadab80d065cff13668f07b`:
- First pass, latest patch per minor: 116 listed, 116 tested, 116 passed, 0 failed, 0 tooling, 0 not installed, 0 untested.
- Patch pass, the other releases: 22 listed, 22 tested, 22 passed, 0 failed, 0 tooling, 0 not installed, 0 untested.

eslint-plugin-filenames, eslint on base `633ddeede69a5fc16ee857b4c82b1c6330ded95a`:
- First pass, latest patch per minor: 116 listed, 116 tested, 116 passed, 0 failed, 0 tooling, 0 not installed, 0 untested.
- Patch pass, the other releases: 22 listed, 22 tested, 22 passed, 0 failed, 0 tooling, 0 not installed, 0 untested.

eslint-plugin-redux-saga, eslint on base `08f5391862f58b65ea1c84ee8415b3e52d28a010`:
- First pass, latest patch per minor: 116 listed, 116 tested, 116 passed, 0 failed, 0 tooling, 0 not installed, 0 untested.
- Patch pass, the other releases: 22 listed, 22 tested, 22 passed, 0 failed, 0 tooling, 0 not installed, 0 untested.

eslint-plugin-typescript-sort-keys fail: 10.0.0, 10.0.1, 10.0.2, 10.0.3, 10.1.0, 10.2.0, 10.2.1, 10.3.0, 10.4.0, 10.4.1, 10.5.0, 10.6.0, 10.7.0, 10.8.0, 10.8.1, 10.9.0, 10.9.1, 10.10.0, 10.11.0, 10.12.0, 10.13.0, 10.14.0, 10.15.0, 10.16.0, 10.17.0

eslint-plugin-typescript-sort-keys tooling: 9.0.0, 9.1.0, 9.1.1, 9.2.0, 9.3.0, 9.4.0, 9.5.0, 9.6.0, 9.7.0, 9.8.0, 9.9.0, 9.9.1, 9.10.0, 9.11.0, 9.11.1, 9.12.0, 9.13.0, 9.14.0, 9.15.0, 9.16.0, 9.17.0, 9.18.0, 9.19.0, 9.20.0, 9.20.1, 9.21.0, 9.22.0, 9.23.0, 9.24.0, 9.25.0, 9.25.1, 9.26.0, 9.27.0, 9.28.0, 9.29.0, 9.30.0, 9.30.1, 9.31.0, 9.32.0, 9.33.0, 9.34.0, 9.35.0, 9.36.0, 9.37.0, 9.38.0, 9.39.0, 9.39.1, 9.39.2, 9.39.3, 9.39.4, 9.39.5

eslint-plugin-typescript-sort-keys, eslint on base `9aedf1415cde435f472a948d417f986eea1c43d9`:
- First pass, latest patch per minor: 116 listed, 116 tested, 58 passed, 18 failed, 40 tooling, 0 not installed, 0 untested.
- Patch pass, the other releases: 22 listed, 22 tested, 4 passed, 7 failed, 11 tooling, 0 not installed, 0 untested.

eslint-plugin-ssr-friendly, eslint on base `e66b0cdefc67351bea3d35ef30ce8fc279fdee2d`:
- First pass, latest patch per minor: 58 listed, 58 tested, 58 passed, 0 failed, 0 tooling, 0 not installed, 0 untested.
- Patch pass, the other releases: 18 listed, 18 tested, 18 passed, 0 failed, 0 tooling, 0 not installed, 0 untested.

eslint-plugin-es fail: 9.0.0, 9.1.0, 9.1.1, 9.2.0, 9.3.0, 9.4.0, 9.5.0, 9.6.0, 9.7.0, 9.8.0, 9.9.0, 9.9.1, 9.10.0, 9.11.0, 9.11.1, 9.12.0, 9.13.0, 9.14.0, 9.15.0, 9.16.0, 9.17.0, 9.18.0, 9.19.0, 9.20.0, 9.20.1, 9.21.0, 9.22.0, 9.23.0, 9.24.0, 9.25.0, 9.25.1, 9.26.0, 9.27.0, 9.28.0, 9.29.0, 9.30.0, 9.30.1, 9.31.0, 9.32.0, 9.33.0, 9.34.0, 9.35.0, 9.36.0, 9.37.0, 9.38.0, 9.39.0, 9.39.1, 9.39.2, 9.39.3, 9.39.4, 9.39.5, 10.0.0, 10.0.1, 10.0.2, 10.0.3, 10.1.0, 10.2.0, 10.2.1, 10.3.0, 10.4.0, 10.4.1, 10.5.0, 10.6.0, 10.7.0, 10.8.0, 10.8.1, 10.9.0, 10.9.1, 10.10.0, 10.11.0, 10.12.0, 10.13.0, 10.14.0, 10.15.0, 10.16.0, 10.17.0

eslint-plugin-es, eslint on base `fd877159943059fc76b0a424ad1738c3b2abcd6c`:
- First pass, latest patch per minor: 116 listed, 116 tested, 58 passed, 58 failed, 0 tooling, 0 not installed, 0 untested.
- Patch pass, the other releases: 22 listed, 22 tested, 4 passed, 18 failed, 0 tooling, 0 not installed, 0 untested.

eslint-plugin-react-redux fail: 8.0.0, 8.0.1, 8.1.0, 8.2.0, 8.3.0, 8.4.0, 8.4.1, 8.5.0, 8.6.0, 8.7.0, 8.8.0, 8.9.0, 8.10.0, 8.11.0, 8.12.0, 8.13.0, 8.14.0, 8.15.0, 8.16.0, 8.17.0, 8.18.0, 8.19.0, 8.20.0, 8.21.0, 8.22.0, 8.23.0, 8.23.1, 8.24.0, 8.25.0, 8.26.0, 8.27.0, 8.28.0, 8.29.0, 8.30.0, 8.31.0, 8.32.0, 8.33.0, 8.34.0, 8.35.0, 8.36.0, 8.37.0, 10.0.0, 10.0.1, 10.0.2, 10.0.3, 10.1.0, 10.2.0, 10.2.1, 10.3.0, 10.4.0, 10.4.1, 10.5.0, 10.6.0, 10.7.0, 10.8.0, 10.8.1, 10.9.0, 10.9.1, 10.10.0, 10.11.0, 10.12.0, 10.13.0, 10.14.0, 10.15.0, 10.16.0, 10.17.0

eslint-plugin-react-redux, eslint on base `3e3487987bd4d90d6cbf18104212d18fe386b0bf`:
- First pass, latest patch per minor: 116 listed, 116 tested, 60 passed, 56 failed, 0 tooling, 0 not installed, 0 untested.
- Patch pass, the other releases: 22 listed, 22 tested, 12 passed, 10 failed, 0 tooling, 0 not installed, 0 untested.

eslint-plugin-inclusive-language fail: 9.0.0, 9.1.0, 9.1.1, 9.2.0, 9.3.0, 9.4.0, 9.5.0, 9.6.0, 9.7.0, 9.8.0, 9.9.0, 9.9.1, 9.10.0, 9.11.0, 9.11.1, 9.12.0, 9.13.0, 9.14.0, 9.15.0, 9.16.0, 9.17.0, 9.18.0, 9.19.0, 9.20.0, 9.20.1, 9.21.0, 9.22.0, 9.23.0, 9.24.0, 9.25.0, 9.25.1, 9.26.0, 9.27.0, 9.28.0, 9.29.0, 9.30.0, 9.30.1, 9.31.0, 9.32.0, 9.33.0, 9.34.0, 9.35.0, 9.36.0, 9.37.0, 9.38.0, 9.39.0, 9.39.1, 9.39.2, 9.39.3, 9.39.4, 9.39.5, 10.0.0, 10.0.1, 10.0.2, 10.0.3, 10.1.0, 10.2.0, 10.2.1, 10.3.0, 10.4.0, 10.4.1, 10.5.0, 10.6.0, 10.7.0, 10.8.0, 10.8.1, 10.9.0, 10.9.1, 10.10.0, 10.11.0, 10.12.0, 10.13.0, 10.14.0, 10.15.0, 10.16.0, 10.17.0

eslint-plugin-inclusive-language, eslint on base `b0a8177c9b060e11fdbc58c8a3d8750e21833beb`:
- First pass, latest patch per minor: 116 listed, 116 tested, 58 passed, 58 failed, 0 tooling, 0 not installed, 0 untested.
- Patch pass, the other releases: 22 listed, 22 tested, 4 passed, 18 failed, 0 tooling, 0 not installed, 0 untested.

eslint-plugin-write-good-comments fail: 10.0.0, 10.0.1, 10.0.2, 10.0.3, 10.1.0, 10.2.0, 10.2.1, 10.3.0, 10.4.0, 10.4.1, 10.5.0, 10.6.0, 10.7.0, 10.8.0, 10.8.1, 10.9.0, 10.9.1, 10.10.0, 10.11.0, 10.12.0, 10.13.0, 10.14.0, 10.15.0, 10.16.0, 10.17.0

eslint-plugin-write-good-comments, eslint on base `c5f45573c11704d168e36434a789d3145271cbce`:
- First pass, latest patch per minor: 116 listed, 116 tested, 98 passed, 18 failed, 0 tooling, 0 not installed, 0 untested.
- Patch pass, the other releases: 22 listed, 22 tested, 15 passed, 7 failed, 0 tooling, 0 not installed, 0 untested.

eslint-plugin-cucumber fail: 9.0.0, 9.1.0, 9.1.1, 9.2.0, 9.3.0, 9.4.0, 9.5.0, 9.6.0, 9.7.0, 9.8.0, 9.9.0, 9.9.1, 9.10.0, 9.11.0, 9.11.1, 9.12.0, 9.13.0, 9.14.0, 9.15.0, 9.16.0, 9.17.0, 9.18.0, 9.19.0, 9.20.0, 9.20.1, 9.21.0, 9.22.0, 9.23.0, 9.24.0, 9.25.0, 9.25.1, 9.26.0, 9.27.0, 9.28.0, 9.29.0, 9.30.0, 9.30.1, 9.31.0, 9.32.0, 9.33.0, 9.34.0, 9.35.0, 9.36.0, 9.37.0, 9.38.0, 9.39.0, 9.39.1, 9.39.2, 9.39.3, 9.39.4, 9.39.5, 10.0.0, 10.0.1, 10.0.2, 10.0.3, 10.1.0, 10.2.0, 10.2.1, 10.3.0, 10.4.0, 10.4.1, 10.5.0, 10.6.0, 10.7.0, 10.8.0, 10.8.1, 10.9.0, 10.9.1, 10.10.0, 10.11.0, 10.12.0, 10.13.0, 10.14.0, 10.15.0, 10.16.0, 10.17.0

eslint-plugin-cucumber, eslint on base `17d8749ed7b6c0333633078ec6e58ee31f8b0246`:
- First pass, latest patch per minor: 116 listed, 116 tested, 58 passed, 58 failed, 0 tooling, 0 not installed, 0 untested.
- Patch pass, the other releases: 22 listed, 22 tested, 4 passed, 18 failed, 0 tooling, 0 not installed, 0 untested.

### Superseded
- `eslint-plugin-es-10_17_0-00d73851-a2e2b18a` superseded: the fork base moved
- `eslint-plugin-es-10_17_0-00d73851-b975e47e` superseded: the fork base moved

### Failed, refused, skipped or parked: 18 more
- eslint-plugin-inclusive-language 9: 27 failure(s) not attributed to the source, first: test-tooling: assert(received) Expected value to be equal to: true Received: false Message: Error at index 0 has suggestions. Please specify 'suggestions' property on the test error object.
- eslint-plugin-typescript-sort-keys 9: 69 failure(s) not attributed to the source, first: test-tooling: Error: Invalid Options: - Unknown options: useEslintrc
- eslint-plugin-typescript-sort-keys 10: 79 failure(s) not attributed to the source, first: test-tooling: Error: Invalid Options: - Unknown options: useEslintrc
- eslint-plugin-es 9: 33 failure(s) not attributed to the source, first: unknown: Should have 1 error but had 0: [] 0 !== 1 
- eslint-plugin-es 10: 33 failure(s) not attributed to the source, first: unknown: Should have 1 error but had 0: [] 0 !== 1 
- eslint-plugin-inclusive-language 9: 27 failure(s) not attributed to the source, first: test-tooling: assert(received) Expected value to be equal to: true Received: false Message: Error at index 0 has suggestions. Please specify 'suggestions' property on the test error object.
- eslint-plugin-inclusive-language 10: 27 failure(s) not attributed to the source, first: test-tooling: assert(received) Expected value to be equal to: true Received: false Message: Error at index 0 has suggestions. Please specify 'suggestions' property on the test error object.
- eslint-plugin-cucumber 9: 71 failure(s) not attributed to the source, first: unknown: ESLint configuration in rule-tester is invalid: Key "languageOptions": Key "ecmaVersion": Expected a number or "latest".
- eslint-plugin-cucumber 10: 71 failure(s) not attributed to the source, first: unknown: ESLint configuration in rule-tester is invalid: Key "languageOptions": Key "ecmaVersion": Expected a number or "latest".
- eslint-plugin-typescript-sort-keys 9: 69 failure(s) not attributed to the source, first: test-tooling: Error: Invalid Options: - Unknown options: useEslintrc
- eslint-plugin-typescript-sort-keys 10: 79 failure(s) not attributed to the source, first: test-tooling: Error: Invalid Options: - Unknown options: useEslintrc
- eslint-plugin-es 9: 33 failure(s) not attributed to the source, first: unknown: Should have 1 error but had 0: [] 0 !== 1 
- eslint-plugin-es 10: 33 failure(s) not attributed to the source, first: unknown: Should have 1 error but had 0: [] 0 !== 1 
- eslint-plugin-inclusive-language 9: 27 failure(s) not attributed to the source, first: test-tooling: assert(received) Expected value to be equal to: true Received: false Message: Error at index 0 has suggestions. Please specify 'suggestions' property on the test error object.
- eslint-plugin-inclusive-language 10: 27 failure(s) not attributed to the source, first: test-tooling: assert(received) Expected value to be equal to: true Received: false Message: Error at index 0 has suggestions. Please specify 'suggestions' property on the test error object.
- eslint-plugin-cucumber 9: 71 failure(s) not attributed to the source, first: unknown: ESLint configuration in rule-tester is invalid: Key "languageOptions": Key "ecmaVersion": Expected a number or "latest".
- eslint-plugin-cucumber 10: 71 failure(s) not attributed to the source, first: unknown: ESLint configuration in rule-tester is invalid: Key "languageOptions": Key "ecmaVersion": Expected a number or "latest".
- 2 job(s) superseded because the fork base moved; listed in Details.

### Test adapter: 2 more
- eslint-plugin-write-good-comments: 78 version(s), converted: none; nothing unconverted.
- eslint-plugin-cucumber: 78 version(s), converted: parserOptions 234, sourceTypeScript 234; nothing unconverted.

</details>
