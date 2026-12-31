# A 股盘后任务

公开仓库只存放程序与测试。正式信号、评分、行业及择时快照、收益表和个人报告应保留在本机或独立私有仓库中。账户配置、持仓及实盘凭据不参与计算。

## 环境和数据

在项目根目录执行 `bash cloud/prepare.sh` 可检查 Python 3.9+、Node.js 18+ 和 curl 并运行离线测试。Codex Cloud 开发环境的安装命令也可使用此脚本。没有第三方依赖。

执行 `python3 -B cloud_run.py check` 可检查三个公开 HTTPS 接口。日线来自 `data.tdx.com.cn`，股票名称来自 `qt.gtimg.cn`，行业来自 `datacenter-web.eastmoney.com`。实跑需要下载完整日线包并留出临时存储空间。仅测试策略时无需授权访问私有归档。

## 一次运行

以下命令各自独立。首次迁移仅从已有正式记录创建副本，后续复核应读取该副本。每次运行必须指定一个尚不存在的输出目录。

```sh
python3 -B cloud_run.py seed --source results --history .cloud-private/history
python3 -B cloud_run.py verify --history .cloud-private/history --out .cloud-private/review
python3 -B cloud_run.py auto --history .cloud-private/history --out .cloud-private/run
```

- `seed` 核对六策略的日期、股票池、排名、冻结名单与择时记录。只复制白名单文件，并生成带 SHA-256 的清单。不要把整个 `results/` 上传。
- `verify` 重算最近一个已归档的交易日，核对名单后生成报告，不会写回档案。若行情已推进，先在临时目录剔除归档日以后的日线，再使用当时的行业与股票简称快照。也可加 `--zip /path/to/hsjday.zip` 使用已有日线包。遇到历史价格修订造成的差异会拒绝发布。
- `auto` 用于定时运行。按北京时间找到最近已过 17:30 的交易日，跨午夜或休市时回看上一交易日。若当日已到期且上一交易日缺档，先补算上一交易日。已登记的日期跳过。日线只保留至目标日，行业按补算时可查且公告日不晚于目标日的信息重建。补算用独立目录 `recovered/` 保存名单、评分及跟踪明细，不进入正式统计。两个来源的收益都会随新收盘更新。
- `today` 依据北京时间检查交易日和 17:30 时间门槛。未到时间、休市或已有归档时跳过。通达信日期、指数、行情覆盖或历史校验失败时不发布。第一次失败后等 10 分钟重试一次。缺少的历史交易日会列在报告里，禁止事后伪造正式批次。

交易日历参考上交所 [2026 年休市安排](https://www.sse.com.cn/disclosure/announcement/general/c/c_20251222_10802507.shtml) 和 [2027 年休市安排](https://www.sse.com.cn/disclosure/announcement/general/c/c_20261223_10841920.shtml)。每年以新公告更新 `cloud_run.py`。交易时点检查本身不会唤醒程序。

## 查看结果

成功后在输出目录中打开 `dashboard/index.html`。盘后选股可切换六套策略，信号跟踪可查看次日开盘、次日收盘和信号日收盘三种口径。解压下载的压缩包时要保留所有子目录。

- `dashboard/report.md` 汇总当日择时、前五、各观察期 TOP 1 对照和逐笔统计。
- `dashboard/results/top1-live.csv` 保留按信号日收盘观察的结果，`top1-entry.csv` 对比次日开盘与收盘。暂停新开仓时继续跟踪名单，所有收益均为模拟。
- 正式或补算运行成功才生成新的 `history/`。发布前检查旧数据校验值和日期，连同新清单一次提交到私有仓库。不要并行修改归档。

云端任务应锁定核验过的代码版本，限制在私有仓库主分支运行。公开分支更新后，先校验冻结名单兼容性，再手动更新版本指针。程序不读取交易账户，也不下单。
