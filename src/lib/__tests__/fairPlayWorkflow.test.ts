import { describe, expect, it } from 'vitest';
import {
  describeFairPlayRun,
  fetchLatestFairPlayRun,
  parseFairPlayRun,
} from '../fairPlayWorkflow';

describe('fairPlayWorkflow', () => {
  it('parses a valid completed GitHub Actions workflow run', () => {
    const run = parseFairPlayRun({
      workflow_runs: [
        {
          id: 123456,
          status: 'completed',
          conclusion: 'success',
          updated_at: '2026-12-15T16:30:00Z',
          html_url: 'https://github.com/giordy/scacchi-and-chill/actions/runs/123456',
        },
      ],
    });
    expect(run).toEqual({
      id: 123456,
      status: 'completed',
      conclusion: 'success',
      at: '2026-12-15T16:30:00Z',
      url: 'https://github.com/giordy/scacchi-and-chill/actions/runs/123456',
    });
    const desc = describeFairPlayRun(run!);
    expect(desc.tone).toBe('ok');
    expect(desc.text).toContain('Ultima analisi su GitHub completata');
  });

  it('recognizes queued and in-progress runs as running', () => {
    for (const rawStatus of ['queued', 'waiting', 'in_progress']) {
      const run = parseFairPlayRun({
        workflow_runs: [
          {
            id: 42,
            status: rawStatus,
            conclusion: null,
            created_at: '2026-12-15T16:30:00Z',
            html_url: 'https://github.com/giordy/scacchi-and-chill/actions/runs/42',
          },
        ],
      });
      expect(run).not.toBeNull();
      const desc = describeFairPlayRun(run!);
      expect(desc.tone).toBe('running');
      expect(desc.text).toContain('in corso');
    }
  });

  it('reports failed and cancelled runs clearly', () => {
    const cancelled = describeFairPlayRun({
      id: 1,
      status: 'completed',
      conclusion: 'cancelled',
      at: '2026-12-15T16:30:00Z',
      url: 'https://github.com/giordy/scacchi-and-chill/actions/runs/1',
    });
    expect(cancelled.tone).toBe('err');
    expect(cancelled.text).toContain('annullata');

    const failed = describeFairPlayRun({
      id: 2,
      status: 'completed',
      conclusion: 'failure',
      at: 'invalid-date',
      url: 'https://github.com/giordy/scacchi-and-chill/actions/runs/2',
    });
    expect(failed.tone).toBe('err');
    expect(failed.text).toBe('Ultima analisi su GitHub non riuscita');
  });

  it('rejects empty, malformed, or untrusted-URL payloads', () => {
    expect(parseFairPlayRun(null)).toBeNull();
    expect(parseFairPlayRun({ workflow_runs: [] })).toBeNull();
    expect(
      parseFairPlayRun({
        workflow_runs: [
          {
            id: 7,
            status: 'completed',
            conclusion: 'success',
            updated_at: '2026-12-15T16:30:00Z',
            html_url: 'https://evil.example/actions/runs/7',
          },
        ],
      })
    ).toBeNull();
  });

  it('returns null silently on HTTP error or network failure', async () => {
    const httpErr = await fetchLatestFairPlayRun(async () => new Response('rate limit', { status: 403 }));
    expect(httpErr).toBeNull();

    const netErr = await fetchLatestFairPlayRun(async () => {
      throw new Error('offline');
    });
    expect(netErr).toBeNull();
  });
});
