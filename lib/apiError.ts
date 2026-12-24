import 'server-only';

/** A JSON answer from `load`, or its error: messages with a status are for the visitor, others are logged. */
export async function answer(load: () => Promise<unknown>, cache: string | ((body: unknown) => string)) {
  try {
    const body = await load();
    return Response.json(body, { headers: { 'Cache-Control': typeof cache === 'string' ? cache : cache(body) } });
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (!status) console.error(err);
    return Response.json(
      { error: status ? (err as Error).message : 'Couldn’t load this just now. Try again shortly.' },
      { status: status ?? 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
