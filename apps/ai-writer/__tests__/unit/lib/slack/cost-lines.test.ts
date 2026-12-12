/**
 * Layer 1: the cost lines of the run notifications.
 */
import { describe, expect, it } from '@jest/globals';

import type { RunCostReport } from '@/lib/ai/cost/run-cost-report';
import {
  costAlertLines,
  crossedText,
  formatYen,
  monthAlertLines,
  monthCostText,
  runAlertLines,
  runCostText,
  runWarningText,
  visionCappedText,
  visionReadsText,
} from '@/lib/slack/cost-lines';

const cost = (overrides: Partial<RunCostReport> = {}): RunCostReport => ({
  runJpy: 12.34,
  visionJpy: 4.5,
  monthJpy: 1234.5,
  crossedJpy: [],
  runWarning: false,
  runWarningJpy: 50,
  ...overrides,
});

describe('formatYen', () => {
  it('keeps decimals on small amounts so a cheap run does not read as free', () => {
    expect(formatYen(0.4249)).toBe('¥0.42');
    expect(formatYen(12.34)).toBe('¥12.3');
    expect(formatYen(1234.5)).toBe('¥1,235');
  });
});

describe('cost texts', () => {
  it('shows the run with its Vision share, and the month', () => {
    expect(runCostText(cost())).toBe('¥12.3 (Vision ¥4.50)');
    expect(monthCostText(cost())).toBe('今月の累計: ¥1,235');
  });

  it('says the month is unknown when the record failed', () => {
    expect(monthCostText(cost({ monthJpy: undefined, recordFailed: true }))).toBe(
      '今月の累計: 不明 (費用を記録できませんでした)',
    );
  });

  it('names every threshold crossed', () => {
    expect(crossedText([])).toBeUndefined();
    expect(crossedText([100, 200])).toBe('💸 今月の累計が ¥100・¥200 を超えました');
  });

  it('warns with the amount only when the run went over it', () => {
    expect(runWarningText(cost())).toBeUndefined();
    expect(runWarningText(cost({ runJpy: 60, runWarning: true }))).toBe('⚠️ 1 回の実行の費用 ¥60.0 が警告の額 (¥50.0) を超えました');
  });

  it('keeps the month\'s lines apart from the run\'s warning', () => {
    const all = cost({ crossedJpy: [100], runWarning: true, recordFailed: true, alertsUnavailable: true });
    expect(monthAlertLines(all)).toHaveLength(3);
    expect(monthAlertLines(all).join('\n')).not.toContain('1 回の実行の費用');
  });

  it('says when Vision was stopped by the monthly cap, with the month and the cap', () => {
    expect(visionCappedText(cost())).toBeUndefined();
    const text = visionCappedText(cost({ visionCapped: { monthVisionJpy: 312.4, capJpy: 300 } }));
    expect(text).toContain('Vision を予算の上限で止めました');
    expect(text).toContain('今月の Vision ¥312 / 上限 ¥300');
  });

  it("lists the run's own lines: the warning, then Vision stopped", () => {
    expect(runAlertLines(cost())).toEqual([]);
    const lines = runAlertLines(cost({ runJpy: 60, runWarning: true, visionCapped: { monthVisionJpy: 300, capJpy: 300 } }));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('予算の上限');
    expect(costAlertLines(cost({ visionCapped: { monthVisionJpy: 300, capJpy: 300 } }))).toHaveLength(1);
  });

  it('says what the article took from the images, without making it an alert', () => {
    expect(visionReadsText(cost())).toBeUndefined();
    expect(visionReadsText(cost({ visionReads: { menu: 0, goods: 0, novelty: 0, characters: 0 } }))).toBeUndefined();
    const reads = cost({ visionReads: { menu: 11, goods: 6, novelty: 0, characters: 2 } });
    expect(visionReadsText(reads)).toBe(
      '👁️ 画像から読んだ品目 (Vision): メニュー 11 品・グッズ 6 件・キャラクター名 2 人。画像と照らして確かめてください',
    );
    expect(costAlertLines(reads)).toEqual([]);
    expect(runAlertLines(reads)).toEqual([]);
  });

  it('adds the unconfirmed character names on a second line, escaped', () => {
    const reads = cost({
      visionReads: { menu: 1, goods: 0, novelty: 0, characters: 2, unconfirmedCharacters: ['人物<X>', '人物&Y'] },
    });
    expect(visionReadsText(reads)).toBe(
      '👁️ 画像から読んだ品目 (Vision): メニュー 1 品・キャラクター名 2 人。画像と照らして確かめてください\n' +
        '⚠️ 名前の辞書にも公式の文章にも無いキャラクター名: 人物&lt;X&gt;、人物&amp;Y',
    );
  });

  it('adds the names mapped onto a one-character-different dictionary name on their own line', () => {
    const reads = cost({
      visionReads: { menu: 0, goods: 0, novelty: 0, characters: 1, correctedCharacters: [{ from: '山川太郎', to: '山田太郎' }] },
    });
    expect(visionReadsText(reads)).toBe(
      '👁️ 画像から読んだ品目 (Vision): キャラクター名 1 人。画像と照らして確かめてください\n' +
        '⚠️ 辞書の 1 字違いの名前に寄せたキャラクター名: 山川太郎 → 山田太郎',
    );
  });

  it('lists the alerts: thresholds, warning, failed record, unread alert amounts', () => {
    expect(costAlertLines(cost())).toEqual([]);
    expect(
      costAlertLines(cost({ crossedJpy: [100], runWarning: true, recordFailed: true, alertsUnavailable: true })),
    ).toHaveLength(4);
  });
});
