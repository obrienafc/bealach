import 'server-only';
import { RECORDER } from './train';

/** Reads the recorder Worker (recorder/), keeping each answer for `revalidate` seconds. */
export async function recorder<T>(path: string, revalidate: number, timeout = 8_000): Promise<T> {
  const res = await fetch(`${RECORDER}${path}`, { signal: AbortSignal.timeout(timeout), next: { revalidate } });
  if (!res.ok) throw new Error(`Recorder returned ${res.status} for ${path}`);
  return (await res.json()) as T;
}
