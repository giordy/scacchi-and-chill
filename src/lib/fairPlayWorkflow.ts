// Latest run status for the public "Controllo fair play" GitHub Actions workflow.
// Read via GitHub's public REST API (no token needed): the workflow itself prints only counts
// and takes no player inputs, so reading its run status exposes nothing private.

export const FAIR_PLAY_RUNS_API =
  'https://api.github.com/repos/giordy/scacchi-and-chill/actions/workflows/fair-play.yml/runs?per_page=1';

export interface FairPlayRun {
  id: number;
  status: 'queued' | 'in_progress' | 'completed' | 'other';
  conclusion: string | null;
  at: string;
  url: string;
}

const VALID_RUN_URL = /^https:\/\/github\.com\/giordy\/scacchi-and-chill\/actions\/runs\/\d+$/;

export function parseFairPlayRun(payload: unknown): FairPlayRun | null {
  if (!payload || typeof payload !== 'object') return null;
  const runs = (payload as { workflow_runs?: unknown }).workflow_runs;
  if (!Array.isArray(runs) || runs.length === 0) return null;
  const r = runs[0];
  if (!r || typeof r !== 'object') return null;
  const rec = r as Record<string, unknown>;
  const id = typeof rec.id === 'number' && Number.isFinite(rec.id) ? rec.id : null;
  const url = typeof rec.html_url === 'string' && VALID_RUN_URL.test(rec.html_url) ? rec.html_url : null;
  const at =
    typeof rec.updated_at === 'string' && rec.updated_at
      ? rec.updated_at
      : typeof rec.created_at === 'string' && rec.created_at
        ? rec.created_at
        : null;
  if (id === null || !url || !at) return null;
  const rawStatus = typeof rec.status === 'string' ? rec.status : '';
  const status: FairPlayRun['status'] =
    rawStatus === 'queued' || rawStatus === 'waiting' || rawStatus === 'pending' || rawStatus === 'requested'
      ? 'queued'
      : rawStatus === 'in_progress'
        ? 'in_progress'
        : rawStatus === 'completed'
          ? 'completed'
          : 'other';
  const conclusion = typeof rec.conclusion === 'string' ? rec.conclusion : null;
  return { id, status, conclusion, at, url };
}

export async function fetchLatestFairPlayRun(
  fetcher: typeof fetch = fetch
): Promise<FairPlayRun | null> {
  try {
    const res = await fetcher(FAIR_PLAY_RUNS_API, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(8000) : undefined,
    });
    if (!res.ok) return null;
    return parseFairPlayRun(await res.json());
  } catch {
    return null;
  }
}

function formatRunDate(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toLocaleString('it-IT', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function describeFairPlayRun(run: FairPlayRun): { tone: 'running' | 'ok' | 'err'; text: string } {
  if (run.status === 'queued' || run.status === 'in_progress') {
    return { tone: 'running', text: 'Analisi su GitHub in corso…' };
  }
  const when = formatRunDate(run.at);
  if (run.status === 'completed' && run.conclusion === 'success') {
    return {
      tone: 'ok',
      text: when ? `Ultima analisi su GitHub completata (${when})` : 'Ultima analisi su GitHub completata',
    };
  }
  if (run.status === 'completed' && run.conclusion === 'cancelled') {
    return {
      tone: 'err',
      text: when ? `Ultima analisi su GitHub annullata (${when})` : 'Ultima analisi su GitHub annullata',
    };
  }
  return {
    tone: 'err',
    text: when ? `Ultima analisi su GitHub non riuscita (${when})` : 'Ultima analisi su GitHub non riuscita',
  };
}
