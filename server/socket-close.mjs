/** Flush pending console data and send FIN before using a bounded cleanup fallback. */
export function finishSocket(socket, timeoutMs = 2000) {
  if (!socket || socket.destroyed) return;
  if (!socket.writableEnded) socket.end();
  const timer = setTimeout(() => { if (!socket.destroyed) socket.destroy(); }, timeoutMs);
  timer.unref();
  socket.once('close', () => clearTimeout(timer));
}
