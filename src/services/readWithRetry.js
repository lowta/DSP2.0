// Only use for read-only requests (including the API's search POST).
export async function readWithRetry(url, options = {}, {read = r => r.text(), timeoutMs = 30000, retries = 1, fetcher = fetch} = {}) {
  const {signal, ...request} = options;
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError');
    const controller = new AbortController();
    let timedOut = false;
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, {once:true});
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    try {
      const response = await fetcher(url, {...request, signal:controller.signal});
      if ([502,503,504].includes(response.status) && attempt < retries) {
        await response.body?.cancel();
        continue;
      }
      const value = await read(response);
      if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError');
      return value;
    } catch (error) {
      if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError');
      if (attempt < retries && (timedOut || error instanceof TypeError)) continue;
      if (timedOut) throw new DOMException('Tiempo de espera agotado', 'TimeoutError');
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }
}
