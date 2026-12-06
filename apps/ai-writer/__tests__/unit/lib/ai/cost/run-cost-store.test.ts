/**
 * Layer 2: the Firestore side of the run costs, against a small in-memory Firestore.
 */
import { describe, expect, it } from '@jest/globals';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';

import { USD_TO_JPY_RATE } from '@/lib/ai/cost/model-pricing';
import type { RunCostRecord } from '@/lib/ai/cost/run-cost-record';
import { COST_MONTHS_COLLECTION, RUN_COSTS_COLLECTION, RunCostStore } from '@/lib/ai/cost/run-cost-store';

type Doc = Record<string, unknown>;

function fakeFirestore() {
  const collections = new Map<string, Map<string, Doc>>();
  const docsOf = (name: string) => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name) as Map<string, Doc>;
  };
  let autoId = 0;
  const db = {
    collection: (name: string) => {
      expect([RUN_COSTS_COLLECTION, COST_MONTHS_COLLECTION]).toContain(name);
      return {
        doc: (id?: string) => ({ collection: name, id: id ?? `auto-${++autoId}` }),
        where: (field: string, op: string, value: unknown) => {
          expect(op).toBe('==');
          return {
            get: async () => ({
              docs: [...docsOf(name).values()].filter(d => d[field] === value).map(d => ({ data: () => d })),
            }),
          };
        },
      };
    },
    runTransaction: async <T>(fn: (transaction: unknown) => Promise<T>) =>
      fn({
        get: async (ref: { collection: string; id: string }) => ({ data: () => docsOf(ref.collection).get(ref.id) }),
        set: (ref: { collection: string; id: string }, data: Doc) => {
          docsOf(ref.collection).set(ref.id, data);
        },
      }),
  };
  return { db: db as unknown as Firestore, docsOf };
}

const yenToUsd = (jpy: number) => jpy / USD_TO_JPY_RATE;

function record(jpy: number, overrides: Partial<RunCostRecord> = {}): RunCostRecord {
  return {
    at: new Date('2026-12-06T03:00:00Z'),
    month: '2026-12',
    mode: 'create',
    outcome: 'pr',
    runtime: 'local',
    sourceUrl: 'https://example.com/a',
    postId: 'post-1',
    totalUsd: yenToUsd(jpy),
    visionUsd: 0,
    usdToJpy: USD_TO_JPY_RATE,
    steps: [],
    ...overrides,
  };
}

describe('RunCostStore.record', () => {
  it('stores the run with a Timestamp and starts the month', async () => {
    const { db, docsOf } = fakeFirestore();
    const result = await new RunCostStore(db).record(record(30), [100, 200]);

    expect(result.crossedJpy).toEqual([]);
    expect(result.monthTotalUsd * USD_TO_JPY_RATE).toBeCloseTo(30);
    const [run] = [...docsOf(RUN_COSTS_COLLECTION).values()];
    expect(run.at).toBeInstanceOf(Timestamp);
    expect(run.postId).toBe('post-1');
    const month = docsOf(COST_MONTHS_COLLECTION).get('2026-12');
    expect(month).toMatchObject({ month: '2026-12', runCount: 1, notifiedThresholdsJpy: [] });
  });

  it('adds runs up and reports every threshold reached until it is marked as announced', async () => {
    const { db, docsOf } = fakeFirestore();
    const store = new RunCostStore(db);
    await store.record(record(90), [100, 200]);
    expect((await store.record(record(20), [100, 200])).crossedJpy).toEqual([100]);
    // Not marked yet (the notification did not arrive): the next run announces it again
    expect((await store.record(record(50), [100, 200])).crossedJpy).toEqual([100]);
    await store.markNotified('2026-12', [100]);
    expect((await store.record(record(10), [100, 200])).crossedJpy).toEqual([]);
    expect((await store.record(record(100), [100, 200])).crossedJpy).toEqual([200]);

    const month = docsOf(COST_MONTHS_COLLECTION).get('2026-12');
    expect(month?.runCount).toBe(5);
    expect(month?.notifiedThresholdsJpy).toEqual([100]);
    expect((month?.totalUsd as number) * USD_TO_JPY_RATE).toBeCloseTo(270);
  });

  it('counts a new month from zero', async () => {
    const { db } = fakeFirestore();
    const store = new RunCostStore(db);
    await store.record(record(150), [100]);
    const next = await store.record(record(150, { month: '2027-01' }), [100]);
    expect(next.crossedJpy).toEqual([100]);
    expect(next.monthTotalUsd * USD_TO_JPY_RATE).toBeCloseTo(150);
  });
});

describe('RunCostStore.markNotified', () => {
  it('adds the thresholds to the month and keeps its total', async () => {
    const { db, docsOf } = fakeFirestore();
    const store = new RunCostStore(db);
    await store.record(record(250), [100, 200]);
    await store.markNotified('2026-12', [200]);
    await store.markNotified('2026-12', [100, 200]);

    const month = docsOf(COST_MONTHS_COLLECTION).get('2026-12');
    expect(month?.notifiedThresholdsJpy).toEqual([100, 200]);
    expect(month?.runCount).toBe(1);
    expect((month?.totalUsd as number) * USD_TO_JPY_RATE).toBeCloseTo(250);
  });

  it('writes nothing when there is nothing to mark', async () => {
    const { db, docsOf } = fakeFirestore();
    await new RunCostStore(db).markNotified('2026-12', []);
    expect(docsOf(COST_MONTHS_COLLECTION).size).toBe(0);
  });
});

describe('RunCostStore lists', () => {
  it('lists a month and a post, oldest first, with dates back as Date', async () => {
    const { db } = fakeFirestore();
    const store = new RunCostStore(db);
    await store.record(record(10, { at: new Date('2026-12-07T00:00:00Z') }), []);
    await store.record(record(20, { at: new Date('2026-12-06T00:00:00Z'), mode: 'dry-run' }), []);
    await store.record(record(30, { postId: 'post-2' }), []);
    await store.record(record(40, { month: '2026-11', postId: 'post-3' }), []);

    const month = await store.listMonth('2026-12');
    expect(month).toHaveLength(3);
    expect(month[0].at).toEqual(new Date('2026-12-06T00:00:00Z'));

    const post = await store.listPost('post-1');
    expect(post.map(r => r.mode)).toEqual(['dry-run', 'create']);
    expect(post[1].at).toBeInstanceOf(Date);
  });
});
