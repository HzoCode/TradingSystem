#!/bin/zsh
cd "$(dirname "$0")" || exit 1
# Finder may not inherit Node installed by nvm in an interactive shell.
path+=(/opt/homebrew/bin /usr/local/bin "$HOME"/.nvm/versions/node/v*/bin(NOn))
if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 18 ? 1 : 0)'; then
  echo '需要 Node.js 18 或更高版本。'
  exit 1
fi
python3 research.py || exit 1
open "$(python3 -c 'from pathlib import Path;print(Path("index.html").resolve().as_uri())')#lab"
