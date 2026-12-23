/** Is this call from our own database? It sends a random key only it and the server can read. */
export async function internalCall(request: Request, db: { rpcService: (fn: string, args: Record<string, unknown>) => Promise<unknown> }): Promise<boolean> {
  const key = request.headers.get('x-internal-key') ?? '';
  if (key.length !== 64) return false;
  return (await db.rpcService('internal_key_ok', { p_key: key }).catch(() => false)) === true;
}
