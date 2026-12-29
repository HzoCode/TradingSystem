#!/bin/zsh
cd "$(dirname "$0")" || exit 1
python3 markets.py
result=$?
echo "请刷新交易系统网页查看结果。"
exit $result
