import assert from "node:assert/strict";
import test from "node:test";
import {
  describePushChange,
  detectPositionChanges,
  positionChangeDirection,
} from "@/lib/hyperliquid/diff";
import type { PositionSnapshot } from "@/lib/hyperliquid/types";

function position(overrides: Partial<PositionSnapshot> = {}): PositionSnapshot {
  return {
    dex: "",
    coin: "BTC",
    size: "1.0",
    entryPrice: "100000.0",
    positionValue: "100000",
    unrealizedPnl: "0",
    returnOnEquity: "0",
    liquidationPrice: "80000",
    marginUsed: "10000",
    leverageType: "cross",
    leverageValue: 10,
    leverageRawUsd: null,
    maxLeverage: 40,
    ...overrides,
  };
}

test("首次仓位与平仓分别识别为 opened 和 closed", () => {
  assert.equal(detectPositionChanges([], [position()])[0]?.kind, "opened");
  assert.equal(detectPositionChanges([position()], [])[0]?.kind, "closed");
});

test("按 signed size 识别加仓、减仓和反向", () => {
  assert.equal(
    detectPositionChanges([position({ size: "1" })], [position({ size: "2.0" })])[0]?.kind,
    "increased",
  );
  assert.equal(
    detectPositionChanges([position({ size: "2" })], [position({ size: "1.0" })])[0]?.kind,
    "reduced",
  );
  assert.equal(
    detectPositionChanges([position({ size: "1" })], [position({ size: "-1" })])[0]?.kind,
    "flipped",
  );
});

test("行情字段变化不会触发仓位变动", () => {
  const changes = detectPositionChanges(
    [position()],
    [
      position({
        positionValue: "102000",
        unrealizedPnl: "2000",
        returnOnEquity: "0.2",
        liquidationPrice: "80500",
        marginUsed: "10200",
      }),
    ],
  );
  assert.deepEqual(changes, []);
});

test("等价小数格式不会误报，杠杆变化会触发", () => {
  assert.deepEqual(
    detectPositionChanges([position({ size: "1.0" })], [position({ size: "1.000" })]),
    [],
  );
  assert.equal(
    detectPositionChanges([position()], [position({ leverageValue: 20 })])[0]?.kind,
    "leverage_changed",
  );
  assert.deepEqual(
    detectPositionChanges(
      [position({ leverageType: "isolated", leverageRawUsd: "-95" })],
      [position({ leverageType: "isolated", leverageRawUsd: "-95.01" })],
    ),
    [],
  );
});

test("极高精度的仓位数量仍按精确小数判断加减仓", () => {
  assert.equal(
    detectPositionChanges(
      [position({ size: "9007199254740992.0000000000000001" })],
      [position({ size: "9007199254740992.0000000000000002" })],
    )[0]?.kind,
    "increased",
  );
});

test("同名币在不同 DEX 中独立比较", () => {
  const changes = detectPositionChanges(
    [position({ dex: "", coin: "ETH" })],
    [position({ dex: "xyz", coin: "ETH" })],
  );

  assert.deepEqual(
    changes.map((change) => [change.dex, change.kind]),
    [
      ["", "closed"],
      ["xyz", "opened"],
    ],
  );
  assert.match(changes[1]?.summary ?? "", /XYZ/);
});

test("变动方向取变动后的仓位方向，平仓则取原方向", () => {
  const long = position({ size: "1" });
  const short = position({ size: "-1" });

  assert.equal(positionChangeDirection({ before: null, after: long }), "long");
  assert.equal(positionChangeDirection({ before: null, after: short }), "short");
  assert.equal(positionChangeDirection({ before: short, after: null }), "short");
  assert.equal(positionChangeDirection({ before: long, after: short }), "short");
  assert.equal(positionChangeDirection({ before: short, after: long }), "long");
});

test("推送文案以正负号总量表示多空", () => {
  const push = (before: PositionSnapshot[], after: PositionSnapshot[]) =>
    detectPositionChanges(before, after).map(describePushChange);

  assert.deepEqual(push([], [position({ size: "1234.5" })]), ["BTC 开仓 · +1,234.5"]);
  assert.deepEqual(push([], [position({ size: "-0.25" })]), ["BTC 开仓 · -0.25"]);
  assert.deepEqual(push([position({ size: "-2" })], []), ["BTC 平仓 · -2 → 0"]);
  assert.deepEqual(
    push([position({ size: "1" })], [position({ size: "1.5" })]),
    ["BTC 加仓 · +1 → +1.5"],
  );
  assert.deepEqual(
    push([position({ size: "-3" })], [position({ size: "-1" })]),
    ["BTC 减仓 · -3 → -1"],
  );
  assert.deepEqual(
    push([position({ size: "0.5" })], [position({ size: "-0.3" })]),
    ["BTC 反向 · +0.5 → -0.3"],
  );
  assert.deepEqual(
    push([position({ size: "-1" })], [position({ size: "-1", leverageValue: 20 })]),
    ["BTC 杠杆调整 · 10x → 20x · 持仓 -1"],
  );
  assert.deepEqual(
    push([position()], [position({ entryPrice: "101000" })]),
    ["BTC 入场价更新 · 100000.0 → 101000 · 持仓 +1"],
  );
  assert.deepEqual(
    push([], [position({ dex: "xyz", coin: "xyz:TSLA", size: "-7" })]),
    ["XYZ · TSLA 开仓 · -7"],
  );
});

test("推送文案缺少快照时退回时间线摘要", () => {
  assert.equal(
    describePushChange({
      dex: "",
      coin: "BTC",
      kind: "increased",
      before: null,
      after: position(),
      summary: "BTC",
    }),
    "BTC",
  );
});
