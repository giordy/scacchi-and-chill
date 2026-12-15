import { describe, expect, it } from 'vitest';
import { cronacaPushDevicesText, pushDevicesText } from '../pushDevices';
// @ts-expect-error a Node script without types
import { aggregateCount } from '../../../scripts/sync-results.mjs';

const NOW = Date.parse('2026-12-02T20:00:00Z');

describe('the devices subscribed to the notifications of the moves', () => {
  it('reads the number from the answer of a count query', () => {
    expect(aggregateCount([{ result: { aggregateFields: { n: { integerValue: '7' } } }, readTime: '2026-12-02T20:00:00Z' }])).toBe(7);
    expect(aggregateCount([{ result: { aggregateFields: { n: { integerValue: '0' } } } }])).toBe(0);
    // Something else than a count: an error, not a number made up
    expect(() => aggregateCount([])).toThrow();
    expect(() => aggregateCount({ error: 'x' })).toThrow();
    expect(() => aggregateCount([{ result: { aggregateFields: {} } }])).toThrow();
    expect(() => aggregateCount([{ result: { aggregateFields: { n: { integerValue: '-1' } } } }])).toThrow();
  });

  it('says how many, and when they were counted', () => {
    const at = new Date(NOW - 8 * 60 * 1000).toISOString();
    expect(pushDevicesText({ pushDevices: 7, pushDevicesAt: at }, NOW)).toBe('7 dispositivi iscritti (contati 8 minuti fa).');
    expect(pushDevicesText({ pushDevices: 1, pushDevicesAt: at }, NOW)).toBe('1 dispositivo iscritto (contati 8 minuti fa).');
    expect(pushDevicesText({ pushDevices: 0, pushDevicesAt: at }, NOW)).toBe('Nessun dispositivo iscritto (contati 8 minuti fa).');
    expect(pushDevicesText({ pushDevices: 3 }, NOW)).toBe('3 dispositivi iscritti.');
  });

  it('says where the number comes from before the first count', () => {
    expect(pushDevicesText(null, NOW)).toContain('VAPID_PRIVATE_KEY');
    expect(pushDevicesText({ at: new Date(NOW).toISOString() }, NOW)).toContain("finora non c'è");
  });

  it('formats the Cronaca subscriber count alongside Partite', () => {
    const at = new Date(NOW - 8 * 60 * 1000).toISOString();
    expect(cronacaPushDevicesText({ cronacaPushDevices: 4, pushDevicesAt: at }, NOW)).toBe('4 dispositivi iscritti (contati 8 minuti fa).');
    expect(cronacaPushDevicesText({ cronacaPushDevices: 1, pushDevicesAt: at }, NOW)).toBe('1 dispositivo iscritto (contati 8 minuti fa).');
    expect(cronacaPushDevicesText({ cronacaPushDevices: 0, pushDevicesAt: at }, NOW)).toBe('Nessun dispositivo iscritto (contati 8 minuti fa).');
    expect(cronacaPushDevicesText(null, NOW)).toBe('Non ancora contati.');
  });
});
