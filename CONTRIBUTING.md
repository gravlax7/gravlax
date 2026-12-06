# Contributing to Gravlax

## Before you start

Open an issue before starting large features or design changes. Bug fixes and
small improvements can go straight to a pull request.

## Development

Gravlax targets Node.js 24 and uses Bun to run scripts. Runtime features and
integration tests also need `sox`, `flac` (1.5.0 or newer), `metaflac`, and
`lame` on `PATH` (see [README.md](README.md)).

```bash
bun install
bun run dev
bun run typecheck
bun run test
```

To generate a local synthetic FLAC release in `testfiles/` for manual testing,
run:

```bash
bun run fixture:tagging
```

## Rules

- Do not write tracker URLs in the codebase.
- Keep changes small and focused, and remove unused code.
- Use Conventional Commits for commit messages (`feat`, `fix`, `docs`, `style`,
  `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`).

## AI-assisted pull requests

AI-assisted pull requests are allowed if you disclose AI use in the PR
description and review, understand, and test every change yourself.

## License

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
