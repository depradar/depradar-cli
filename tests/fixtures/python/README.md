# Python fixtures

Lockfiles written by the real tools, for `tests/python.test.ts`. To write one again, run the command in its folder:

| Folder | Command |
| --- | --- |
| `uv` | `uv lock` |
| `poetry` | `poetry lock` |
| `compiled/requirements` | `uv pip compile base.in -o base.txt` and `uv pip compile dev.in -o dev.txt --annotation-style line` |
| `pylock` | `uv pip compile requirements.in --format pylock.toml -o pylock.toml`, with `requests==2.32.3` in `requirements.in` |

`pinned` is written by hand.
