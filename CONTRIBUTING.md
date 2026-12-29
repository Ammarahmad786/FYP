# Contributing to CreatorSync

Thanks for helping out. This page covers the basics for working on the project.

## Getting set up

Follow the [Quick start](README.md#quick-start-local-development) in the README. Never commit `.env`; copy `.env.example` instead.

## Workflow

1. Pull the latest `main`.
2. Create a branch for your change, for example `feature/caption-styles` or `fix/dubbing-timing`.
3. Make small, focused commits.
4. Run the checks below.
5. Open a pull request into `main` and ask a teammate to review it.

## Before you push

```bash
npm run typecheck
npm test
```

CI runs the same checks on every push.

## Commit messages

Write a short summary in the imperative mood that says what changed, for example `Fix caption spacing for Urdu`. Add a body if the reason isn't obvious.

## Docs

If your change affects behaviour, update the matching file in [`docs/`](docs/) or the relevant README.
