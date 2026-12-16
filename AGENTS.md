# Repository Collaboration Guidelines

## Git Workflow & Commit Discipline
- **Small, granular commits**: Make a focused commit after each independent, verified feature, refactor, or bug fix.
- **Conventional Commits**: Use standard prefixes (`feat:`, `fix:`, `refactor:`, `chore:`, `docs:`, `test:`) with clear, concise subjects.
- **No unapproved destructive commands**: Never run destructive Git commands (`git reset --hard`, `git checkout -- .`, `git clean -fd`, `git push --force`) without explicit user permission.
- **No unapproved pushes**: Never push to any remote repository unless explicitly instructed by the user.
- **Zero secrets in Git**: Never commit API keys, tokens, passwords, `.env` files, private keys, or local credentials.

## Workspace & Verification Guidelines
- **Read-only directories**: Do not modify sibling directories `../Noita/`, `../Noita_beta_data/`, or `../WandDBG/`.
- **Output & scratch isolation**: Place generated videos, screenshots, and temporary test outputs in `../Gemini Playground/` outside this Git repository.
- **Pre-commit verification**: Run `npm run typecheck`, `npm run build`, and `npm test` to confirm everything passes before committing code changes.
