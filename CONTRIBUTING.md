# Contributing

## Start with an issue

Open an issue before you write code, and describe what you want and why. Small fixes such as typos can go straight to a pull request.

## Spec and acceptance criteria

The behavior of the tool is defined in `docs/spec/` (written in Japanese), one file per area. Each acceptance criterion has an ID such as `FETCH-001`. The rules for IDs are in `docs/spec/README.md`.

- Name each acceptance test so that it starts with the ID of the criterion it checks, for example `OPS-006: ...`. Several IDs are separated by spaces.
- `OPS-007` checks the names of all acceptance tests in `acceptance/`.
- If you change behavior, update the spec in the same pull request.

## Decisions

Record a design decision as an ADR in `docs/adr/` (written in Japanese). Do not rewrite an accepted ADR. Write a new one that supersedes it. See `docs/adr/README.md`, which also explains how the index is generated.

## Tests

```sh
npm ci
npm test
```

`npm test` needs Chrome and ffmpeg on your machine. VOICEVOX and the Gemini API are faked in the tests, so you do not need them or any account.

## Languages

- SPEC and ADR: Japanese
- README, SECURITY.md, CONTRIBUTING.md, and issue and pull request templates: English

## Secrets

Never commit secrets such as `.env`, tokens, or client secrets. Use `.env.example` for the names of variables.
