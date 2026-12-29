// XG-v1: closed expression language. No dynamic JS evaluation.
const Lab = (() => {
  const base =
    "昨天绿柱 AND 今天红柱 AND 红柱高度 >= 绿柱高度 * 2 / 3 AND C >= ZXDKX AND ZXDQ > ZXDKX AND 上影线比例 <= 0.5 AND 下影线比例 <= 0.5 AND DIF >= 0";
  const seeds = [
    {
      id: "V1",
      name: "知行砖型反转",
      formula: base,
      parent: "",
      time: "生产基线",
      engine: 1,
    },
    {
      id: "V2",
      name: "四日强势反转",
      formula: base + " AND 强势短期",
      parent: "V1",
      time: "每日选股",
      memo: "满足知行砖型反转的全部条件，且最近四根有效日线收盘价均高于各自的双重 EMA10 短期线。",
      engine: 1,
    },
  ];
  // Stable IDs are separate from user-created V3, V4, ... in old backups.
  const notes = [
    {
      id: "pullback",
      name: "黄线缩量回踩",
      formula:
        "J < 13 AND 黄线向上 AND C >= ZXDKX * 0.97 AND C <= ZXDKX * 1.03 AND 量比 < 1",
      source: "b1建仓波",
      memo: "取 B1 的 J < 13 和回踩思路。将支撑量化为收盘距黄线不超过 3%，黄线不低于五个有效交易日前，成交量低于前日。",
    },
    {
      id: "surge",
      name: "低位放量长阳",
      formula: "放量确认",
      source: "b2战法",
      memo: "取 B2 的放量阳线和 J 值回升。此前五根日线至少一次 J < 13，今日 J 上升且低于 55，日涨幅至少 4%，收阳、量增，上影不超过振幅 25%。",
    },
    {
      id: "follow",
      name: "次日小阳接力",
      formula: "昨日放量确认 AND 小阳续涨",
      source: "b3买点",
      memo: "取 B3 的连续确认。上一交易日满足低位放量长阳，今天收阳且较前收涨幅大于 0、小于 4%，不另设成交量条件。",
    },
    {
      id: "resonance",
      name: "红砖双线共振",
      formula:
        "昨天绿柱 AND 今天红柱 AND DIF > 0 AND DIF > DEA AND 昨日红柱 AND C >= ZXDKX",
      source: "macd共振战法",
      memo: "取 MACD 多头与红砖共振。昨天和今天 MACD 柱均为正，今日 DIF 在零轴上，砖型由降转升且收盘不低于黄线。",
    },
  ].map((v) => ({ ...v, parent: "", engine: 1, time: "笔记实验" }));
  // Research-only rules have stable IDs and never alter live ranking or archives.
  const experiments = [
    {
      id: "calm",
      name: "低波趋势防守",
      memo: "沪深 300 在六十日均线上方。个股二十日均线高于六十日线，收盘位于二十日线至其上方 3%，近二十日平均振幅不超过 2.5%。",
      formula:
        "指数向好 AND 中均线 > 长均线 AND C >= 中均线 AND C <= 中均线 * 1.03 AND 平均振幅 <= 0.025",
    },
    {
      id: "retest",
      name: "顺势缩量企稳",
      memo: "中期均线多头，五日回落至二十日线附近，站稳六十日线。缩量收阳，收盘位于日内区间上半部。",
      formula:
        "中均线 > 长均线 AND C > 长均线 AND 五日涨幅 < 0 AND C >= 中均线 * 0.98 AND C <= 中均线 * 1.02 AND 均量比 < 1 AND C > O AND 收盘位置 >= 0.5",
    },
    {
      id: "washout",
      name: "急跌缩量承接",
      memo: "五日跌幅至少 5%，J 低于 20，成交量低于此前二十日均量且收盘回到日内区间上半部。",
      formula:
        "五日涨幅 <= -0.05 AND J < 20 AND 均量比 < 1 AND 收盘位置 >= 0.5",
    },
    {
      id: "breakout",
      name: "放量平台突破",
      memo: "收盘突破此前二十日最高价，成交量至少为此前二十日均量的 1.5 倍，收盘位于当日区间上四分之一。",
      formula: "C > 前期高点 AND 均量比 >= 1.5 AND 收盘位置 >= 0.75",
    },
    {
      id: "guard",
      name: "择时砖型反转",
      parent: "V1",
      memo: "在知行砖型反转上增加沪深 300 趋势过滤，并限制收盘价不超过黄线的 1.08 倍。",
      formula: base + " AND 指数向好 AND C <= ZXDKX * 1.08",
    },
  ].map((v) => ({ parent: "", ...v, engine: 1, time: "年度候选" }));
  const fields =
    "O H L C OPEN HIGH LOW CLOSE ZXDKX ZXDQ DIF 红柱高度 绿柱高度 今天红柱 昨天绿柱 强势短期 上影线比例 下影线比例 黄线达标 高度达标 多头 上影线 下影线 股票代码限制 沪市 深市 创业板 砖型图 DEA MACD J 量比 黄线向上 放量确认 昨日放量确认 小阳续涨 昨日红柱 指数向好 中均线 长均线 五日涨幅 收盘位置 平均振幅 均量比 前期高点".split(
      " ",
    );
  const ops = {
    OR: [1, (a, b) => a || b],
    AND: [2, (a, b) => a && b],
    ">": [3, (a, b) => a > b],
    "<": [3, (a, b) => a < b],
    ">=": [3, (a, b) => a >= b],
    "<=": [3, (a, b) => a <= b],
    "=": [3, (a, b) => a === b],
    "<>": [3, (a, b) => a !== b],
    "+": [4, (a, b) => a + b],
    "-": [4, (a, b) => a - b],
    "*": [5, (a, b) => a * b],
    "/": [5, (a, b) => (b ? a / b : NaN)],
  };
  function compile(text) {
    if (typeof text !== "string" || text.length > 800)
      throw Error("公式限 800 字符");
    const tokens =
      text
        .trim()
        .toUpperCase()
        .replace(/^XG\s*[:：]/, "")
        .replace(/;$/, "")
        .match(
          /(?:[0-9]+\.?[0-9]*|\.[0-9]+)|[A-Z]+|[\u4e00-\u9fff]+|>=|<=|<>|\S/g,
        ) || [];
    let i = 0;
    function parse(min = 1) {
      const token = tokens[i++];
      let left;
      if (token === "(") {
        left = parse();
        if (tokens[i++] !== ")") throw Error("括号未闭合");
      } else if (token === "-") {
        const sub = parse(6);
        left = (x) => -sub(x);
      } else if (fields.includes(token)) left = (x) => x[token];
      else if (Number.isFinite(Number(token))) left = () => Number(token);
      else throw Error("无法识别：" + (token || "缺少条件"));
      while (Object.hasOwn(ops, tokens[i]) && ops[tokens[i]][0] >= min) {
        const [priority, op] = ops[tokens[i++]],
          right = parse(priority + 1),
          prior = left;
        left = (x) => op(prior(x), right(x));
      }
      return left;
    }
    const fn = parse();
    if (i !== tokens.length) throw Error("请检查：" + tokens[i]);
    return fn;
  }
  function valid(v, i) {
    try {
      return (
        v.engine === 1 &&
        v.id === "V" + (i + 3) &&
        typeof v.name === "string" &&
        v.name.trim() &&
        typeof v.time === "string" &&
        ([...notes, ...experiments].some((n) => n.id === v.parent) ||
          (/^V[1-9]\d*$/.test(v.parent) &&
            Number(v.parent.slice(1)) < i + 3)) &&
        !!compile(v.formula)
      );
    } catch {
      return false;
    }
  }
  const periods = [1, 3, 5, 10, 20, 30];
  function bucket() {
    return {
      n: 0,
      pending: 0,
      gap: 0,
      total: 0,
      bm: 0,
      wins: 0,
      losses: 0,
      profit: 0,
      loss: 0,
      dd: 0,
    };
  }
  function summarize(s) {
    const n = s.n;
    return {
      ...s,
      avg: n ? s.total / n : null,
      win: n ? s.wins / n : null,
      ratio:
        s.wins && s.losses ? s.profit / s.wins / (s.loss / s.losses) : null,
      worst: n ? s.dd : null,
      benchmark: n ? s.bm / n : null,
      excess: n ? (s.total - s.bm) / n : null,
    };
  }
  function run(market, versions, from, to, onHit, signalsOnly = false) {
    const { stocks, dates, hs300 } = market;
    if (!dates.includes(from) || !dates.includes(to) || from > to)
      throw Error("请选择有效的起止交易日");
    const tests = versions.map((v) => compile(v.formula)),
      stats = versions.map(() => periods.map(bucket));
    const extra = versions.some((v) =>
      /指数向好|中均线|长均线|五日涨幅|收盘位置|平均振幅|均量比|前期高点/.test(
        v.formula,
      ),
    );
    const prior = market.prior300 || [];
    const index = [...prior, ...hs300];
    const regime = hs300.map((v, i) => {
      const end = prior.length + i + 1;
      return (
        end >= 60 &&
        v * 60 > index.slice(end - 60, end).reduce((s, p) => s + p, 0)
      );
    });
    const px = new Float64Array(dates.length);
    for (const [code, a, volumes = []] of stocks) {
      let K = 50,
        D = 50,
        J = 50,
        lowAt = -100,
        wasSurge = false,
        wasRed = false;
      const yellowHistory = new Float64Array(5);
      px.fill(0);
      for (let j = 0; j < a.length; j += 5) if (a[j] >= 0) px[a[j]] = a[j + 4];
      let ema = a[4],
        short = ema,
        fast = ema,
        slow = ema,
        dea = 0,
        streak = 0,
        sa,
        sb,
        sd,
        prev = 0,
        last = 0,
        brick = 0,
        seen = 0;
      const periodsMA = [14, 28, 57, 114],
        sums = [0, 0, 0, 0];
      const x = {
        沪市: code.startsWith("sh"),
        深市: code.startsWith("sz00"),
        创业板: code.startsWith("sz30"),
        股票代码限制: true,
      };
      for (let j = 0; j < a.length; j += 5) {
        const idx = a[j],
          o = a[j + 1],
          h = a[j + 2],
          l = a[j + 3],
          c = a[j + 4];
        if (idx >= 0 && dates[idx] > to) break;
        for (let k = 0; k < 4; k++) {
          const back = j - 5 * periodsMA[k];
          sums[k] += c - (back < 0 ? 0 : a[back + 4]);
        }
        ema += ((c - ema) * 2) / 11;
        short += ((ema - short) * 2) / 11;
        fast += ((c - fast) * 2) / 13;
        slow += ((c - slow) * 2) / 27;
        dea += ((fast - slow - dea) * 2) / 10;
        streak = c > short ? streak + 1 : 0;
        let hi = h,
          lo = l;
        for (let p = j - 5; p >= Math.max(0, j - 15); p -= 5) {
          hi = Math.max(hi, a[p + 2]);
          lo = Math.min(lo, a[p + 3]);
        }
        prev = last;
        last = brick;
        if (hi !== lo) {
          const v1 = ((hi - c) / (hi - lo)) * 100 - 90,
            v3 = ((c - lo) / (hi - lo)) * 100;
          sa = sa === undefined ? v1 : (v1 + 3 * sa) / 4;
          sb = sb === undefined ? v3 : (v3 + 5 * sb) / 6;
          sd = sd === undefined ? sb : (sb + 5 * sd) / 6;
          brick = Math.max(0, sd + 100 - (sa + 100) - 4);
        }
        if (sa !== undefined) seen++;

        const yellow =
          (sums[0] / 14 + sums[1] / 28 + sums[2] / 57 + sums[3] / 114) / 4;
        const pos = j / 5,
          vi = volumes.length - a.length / 5 + pos;
        let high9 = hi,
          low9 = lo;
        for (let p = j - 20; p >= Math.max(0, j - 40); p -= 5) {
          high9 = Math.max(high9, a[p + 2]);
          low9 = Math.min(low9, a[p + 3]);
        }
        const oldJ = J,
          prior = a[j - 1];
        if (high9 > low9) {
          K = (2 * K + (100 * (c - low9)) / (high9 - low9)) / 3;
          D = (2 * D + K) / 3;
          J = 3 * K - 2 * D;
        }
        x.J = J;
        x.量比 = vi > 0 ? volumes[vi] / volumes[vi - 1] : NaN;
        x.黄线向上 = pos >= 118 && yellow >= yellowHistory[pos % 5];
        yellowHistory[pos % 5] = yellow;
        x.昨日红柱 = wasRed;
        wasRed = fast - slow > dea;
        x.昨日放量确认 = wasSurge && idx >= 1 && a[j - 5] === idx - 1;
        x.小阳续涨 = c > o && c > prior && c * 100 < prior * 104;
        x.放量确认 = wasSurge =
          pos >= 113 &&
          pos - lowAt <= 5 &&
          J > oldJ &&
          J < 55 &&
          c > o &&
          c * 100 >= prior * 104 &&
          x.量比 > 1 &&
          (h - c) * 4 <= h - l;
        if (J < 13) lowAt = pos;
        if (idx < 0 || dates[idx] < from || j < 565 || h <= l || seen < 3)
          continue;
        x.O = x.OPEN = o / 100;
        x.H = x.HIGH = h / 100;
        x.L = x.LOW = l / 100;
        x.C = x.CLOSE = c / 100;
        x.ZXDKX = yellow / 100;
        x.ZXDQ = short / 100;
        x.DIF = (fast - slow) / 100;
        x.DEA = dea / 100;
        x.MACD = (x.DIF - x.DEA) * 2;
        x.砖型图 = brick;
        x.红柱高度 = brick - last;
        x.绿柱高度 = prev - last;
        x.今天红柱 = brick > last;
        x.昨天绿柱 = last < prev;
        x.强势短期 = streak >= 4;
        x.上影线比例 = (h - Math.max(o, c)) / (h - l);
        x.下影线比例 = (Math.min(o, c) - l) / (h - l);
        x.上影线 = x.上影线比例 <= 0.5;
        x.下影线 = x.下影线比例 <= 0.5;
        x.多头 = x.DIF >= 0;
        x.黄线达标 = c >= yellow;
        x.高度达标 = x.红柱高度 >= (x.绿柱高度 * 2) / 3;
        if (extra) {
          x.指数向好 = regime[idx];
          x.五日涨幅 = c / a[j - 21] - 1;
          x.收盘位置 = (c - l) / (h - l);
          let mid = 0,
            long = 0,
            vol = 0,
            priorHigh = 0,
            amplitude = 0;
          for (let k = 0; k < 60; k++) {
            const at = j - k * 5;
            long += a[at + 4];
            if (k >= 20) continue;
            mid += a[at + 4];
            priorHigh = Math.max(priorHigh, a[at - 3]);
            amplitude += (a[at + 2] - a[at + 3]) / a[at - 1];
            vol += volumes[vi - 1 - k];
          }
          x.中均线 = mid / 2000;
          x.长均线 = long / 6000;
          x.平均振幅 = amplitude / 20;
          x.均量比 = vol > 0 ? (volumes[vi] * 20) / vol : NaN;
          x.前期高点 = priorHigh / 100;
        }
        for (let v = 0; v < tests.length; v++) {
          if (!tests[v](x)) continue;
          if (onHit) onHit(v, dates[idx], code, x);
          if (signalsOnly) continue;
          let peak = c,
            dd = 0,
            gap = false,
            t = 0;
          for (let k = 0; k < periods.length; k++) {
            const end = idx + periods[k],
              s = stats[v][k];
            if (end >= dates.length) {
              s.pending++;
              continue;
            }
            while (t < periods[k]) {
              const price = px[idx + ++t];
              if (!price) gap = true;
              peak = Math.max(price, peak);
              dd = Math.min(dd, price / peak - 1);
            }
            if (gap) {
              s.gap++;
              continue;
            }
            const r = px[end] / c - 1;
            s.n++;
            s.total += r;
            s.dd = Math.min(dd, s.dd);
            s.bm += hs300[end] / hs300[idx] - 1;
            if (r > 0) {
              s.wins++;
              s.profit += r;
            }
            if (r < 0) {
              s.losses++;
              s.loss -= r;
            }
          }
        }
      }
    }
    return stats.map((group) => group.map(summarize));
  }
  return { run, compile, valid, fields, seeds, notes, experiments, periods };
})();
if (typeof module !== "undefined") module.exports = Lab;
