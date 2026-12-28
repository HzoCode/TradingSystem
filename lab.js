// XG-v1: closed expression language. No dynamic JS evaluation.
const Lab = (() => {
  const base =
    "昨天绿柱 AND 今天红柱 AND 红柱高度 >= 绿柱高度 * 2 / 3 AND C >= ZXDKX AND ZXDQ > ZXDKX AND 上影线比例 <= 0.5 AND 下影线比例 <= 0.5 AND DIF >= 0";
  const seeds = [
    {
      id: "V1",
      name: "原始公式",
      formula: base,
      parent: "",
      time: "生产基线",
      engine: 1,
    },
    {
      id: "V2",
      name: "连续四日强势",
      formula: base + " AND 强势短期",
      parent: "V1",
      time: "实验示例",
      engine: 1,
    },
  ];
  const fields =
    "O H L C OPEN HIGH LOW CLOSE ZXDKX ZXDQ DIF 红柱高度 绿柱高度 今天红柱 昨天绿柱 强势短期 上影线比例 下影线比例 黄线达标 高度达标 多头 上影线 下影线 股票代码限制 沪市 深市 创业板 砖型图 DEA MACD".split(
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
        /^V[1-9]\d*$/.test(v.parent) &&
        Number(v.parent.slice(1)) < i + 3 &&
        !!compile(v.formula)
      );
    } catch {
      return false;
    }
  }
  const periods = [1, 3, 5, 10, 20];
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
  function run(market, versions, from, to, onHit) {
    const { stocks, dates, hs300 } = market;
    if (!dates.includes(from) || !dates.includes(to) || from > to)
      throw Error("请选择有效的起止交易日");
    const tests = versions.map((v) => compile(v.formula)),
      stats = versions.map(() => periods.map(bucket));
    const px = new Float64Array(dates.length);
    for (const [code, a] of stocks) {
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
        if (idx < 0 || dates[idx] < from || j < 565 || h <= l || seen < 3)
          continue;
        const yellow =
          (sums[0] / 14 + sums[1] / 28 + sums[2] / 57 + sums[3] / 114) / 4;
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
        for (let v = 0; v < tests.length; v++) {
          if (!tests[v](x)) continue;
          if (onHit) onHit(v, dates[idx], code);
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
  return { run, compile, valid, fields, seeds, periods };
})();
if (typeof module !== "undefined") module.exports = Lab;
