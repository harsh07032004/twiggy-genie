/** Streams events to the browser as Server-Sent Events. `work` stops when the browser goes away. */
export function sseResponse<T>(requestSignal: AbortSignal, work: (send: (event: T) => void, signal: AbortSignal) => Promise<void>): Response {
  const stop = new AbortController();
  requestSignal.addEventListener("abort", () => stop.abort(), { once: true });
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: T) => {
        if (!stop.signal.aborted) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      try {
        await work(send, stop.signal);
      } catch (error) {
        if (!stop.signal.aborted) console.error(error);
      } finally {
        if (!stop.signal.aborted) controller.close();
      }
    },
    cancel: () => stop.abort(),
  });
  return new Response(body, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" } });
}
