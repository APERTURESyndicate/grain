# Changelog

## 1.3.1

- Two more event participles in the vocabulary: `released` and `scheduled`.

## 1.3.0

Severity, a ratchet on the debt and a stricter standard. GRAIN 1.3 has been enforced on the APERTURESyndicate platform since 2026-09-28.

- Severity: a rule listed in `rules_warn` is shown but does not fail the gate and is not written into the debt, so a new rule can enter a project without stopping work. `rules_new_only` asks a rule only of new files.
- Ratchet: `grain --ratchet` (the pre-commit hook) lowers `baseline.synx` for every fully checked file whose violations went down, so repaid debt cannot come back.
- `grain:allow` now really silences a finding on its line or the line above; before 1.3 only its form was checked.
- New rules: `collection-contract` (`list*` returns a collection, `count*` a number), `promise-unhandled`, `switch-exhaustive` (warning, new files only), `secret-literal` (vendor key signatures from `secret_patterns`, every language), `sql-unsafe`, `raw-html` (warning).
- `grain --fix`: ESLint autofixes and the rename of unambiguous banned verbs together with every reference, through the TypeScript language service (`typescript` is an optional peer dependency).
- `grain --status` prints a per-unit summary; `grain --json` marks each finding with its severity and is no longer truncated in a pipe.
- Kotlin and Swift: names dictated by Apple protocols (AppIntents, WidgetKit, WebKit and UIKit delegates, SwiftUI `Shape` and `Layout`) and XCTest `test*` methods are not judged; a Gradle module root named like a banned directory is not a dumping ground; `///` and `//!` doc comments carry tags like any other comment.

## 1.2.1

- Every message the checker prints — findings, rule descriptions, the report, the baseline header — is in English. The standard text in `docs/` stays in Russian; the English version is on the docs site.

## 1.2.0

First public release. The standard and its checker were extracted from the APERTURESyndicate platform, where GRAIN 1.2 has been enforced on every commit since 2026-09-05.

- Checker for TypeScript, JavaScript, Rust, SQL, Kotlin, Swift and SYNX; 17 AST rules run through ESLint as a library, no project ESLint config required.
- Debt ledger (`baseline.synx`): the gate passes recorded violations and fails anything new.
- Levels L1/L2/L3 and `grain --audit`, which refuses a declared level the repository does not hold.
- Project configuration: a `grain.synx` at the repository root overrides any key of the shipped vocabulary; `adopt` left empty covers the whole repository.
- `grain:allow <rule> — <reason>` covers the named rule on its own line and the next one, for every check.
- The checker runs from any directory of the repository; paths are resolved against the git root.
