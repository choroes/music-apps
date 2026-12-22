# Making a change

1. Start a branch from `main`.
2. Make the change and try it in the app. For page files, reload with Ctrl+F5. For Python files, close the black window and run `start.bat` again.
3. Add a line to [CHANGELOG.md](CHANGELOG.md) if people using the app would notice the change.
4. Open a pull request. Say what you tested, and what you didn't.

`main` should always work. Read [docs/how-it-works.md](docs/how-it-works.md) first; it lists the rules that are easy to break.

## Never commit

- Recordings, videos, transcriptions, or scores of other people's music. Most songs are under copyright.
- Downloaded models, and Python environments.
- Personal details, such as a path with your user name in it.

`.gitignore` covers the usual folders, but check `git status` before you commit.

## Getting an update

Run `git pull` in the repository folder, then restart the app. Your songs and settings are not touched.
