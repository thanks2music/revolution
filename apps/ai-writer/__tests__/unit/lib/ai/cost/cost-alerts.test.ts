/**
 * Layer 1: the cost alert file and the threshold crossing. The amounts live in the private templates;
 * the tests use made-up ones
 */
import { describe, expect, it } from '@jest/globals';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadCostAlerts, parseCostAlerts, pendingThresholds } from '@/lib/ai/cost/cost-alerts';

describe('parseCostAlerts', () => {
  it('reads the amounts, sorting the thresholds and dropping duplicates', () => {
    expect(parseCostAlerts('monthly_thresholds_jpy: [300, 100, 300]\nrun_warning_jpy: 50\n')).toEqual({
      monthlyThresholdsJpy: [100, 300],
      runWarningJpy: 50,
    });
  });

  it('reads the monthly cap on Vision when there is one', () => {
    expect(
      parseCostAlerts('monthly_thresholds_jpy: [100]\nrun_warning_jpy: 50\nmonthly_vision_cap_jpy: 300\n').monthlyVisionCapJpy,
    ).toBe(300);
    expect(parseCostAlerts('monthly_thresholds_jpy: [100]\nrun_warning_jpy: 50\n')).not.toHaveProperty('monthlyVisionCapJpy');
  });

  it('accepts an empty list (no monthly notice)', () => {
    expect(parseCostAlerts('monthly_thresholds_jpy: []\nrun_warning_jpy: 50\n').monthlyThresholdsJpy).toEqual([]);
  });

  it.each([
    ['a missing key', 'monthly_thresholds_jpy: [100]\n'],
    ['zero', 'monthly_thresholds_jpy: [0]\nrun_warning_jpy: 50\n'],
    ['a negative amount', 'monthly_thresholds_jpy: [100]\nrun_warning_jpy: -1\n'],
    ['an unknown key', 'monthly_thresholds_jpy: [100]\nrun_warning_jpy: 50\nextra: 1\n'],
    ['a string', 'monthly_thresholds_jpy: ["100"]\nrun_warning_jpy: 50\n'],
    ['a Vision cap of zero', 'monthly_thresholds_jpy: [100]\nrun_warning_jpy: 50\nmonthly_vision_cap_jpy: 0\n'],
  ])('rejects %s', (_, yaml) => {
    expect(() => parseCostAlerts(yaml)).toThrow();
  });
});

describe('loadCostAlerts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cost-alerts-'));

  it('reads a file', () => {
    const file = path.join(dir, 'ok.yaml');
    fs.writeFileSync(file, 'monthly_thresholds_jpy: [100]\nrun_warning_jpy: 50\n');
    expect(loadCostAlerts(file)).toEqual({ monthlyThresholdsJpy: [100], runWarningJpy: 50 });
  });

  it('fails when the file is missing', () => {
    expect(() => loadCostAlerts(path.join(dir, 'none.yaml'))).toThrow('The cost alerts file is missing');
  });

  it('names the file when it is malformed', () => {
    const file = path.join(dir, 'bad.yaml');
    fs.writeFileSync(file, 'run_warning_jpy: 50\n');
    expect(() => loadCostAlerts(file)).toThrow(`Failed to load the cost alerts from ${file}`);
  });
});

describe('pendingThresholds', () => {
  const thresholds = [100, 200, 300];

  it('returns the thresholds the month total has reached', () => {
    expect(pendingThresholds(210, thresholds, [])).toEqual([100, 200]);
    expect(pendingThresholds(100, thresholds, [])).toEqual([100]);
    expect(pendingThresholds(90, thresholds, [])).toEqual([]);
  });

  it('leaves out thresholds already announced this month', () => {
    expect(pendingThresholds(210, thresholds, [100])).toEqual([200]);
    expect(pendingThresholds(210, thresholds, [100, 200])).toEqual([]);
  });
});
