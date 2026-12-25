// Bounded newline framing for MCP stdio (Mia PR#36 P3): a single line is
// capped so a giant/garbage line cannot OOM the local MCP process before
// any package-size check runs. Oversized lines are discarded up to their
// newline and reported once as { tooLarge: true }; following lines parse
// normally. Works on raw bytes so multibyte UTF-8 split across chunks and
// the byte cap are both exact.
export const MAX_STDIO_LINE_BYTES = 256 * 1024;

export async function* boundedLines(input, maxBytes = MAX_STDIO_LINE_BYTES) {
  let buffer = Buffer.alloc(0);
  let discarding = false;
  for await (const chunk of input) {
    let data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    while (data.length) {
      const newline = data.indexOf(0x0a);
      const segment = newline === -1 ? data : data.subarray(0, newline);
      if (!discarding) {
        if (buffer.length + segment.length > maxBytes) {
          discarding = true;
          buffer = Buffer.alloc(0);
        } else {
          buffer = buffer.length ? Buffer.concat([buffer, segment]) : Buffer.from(segment);
        }
      }
      if (newline === -1) break;
      if (discarding) {
        discarding = false;
        yield { tooLarge: true };
      } else {
        const line = buffer.toString('utf8').replace(/\r$/, '');
        buffer = Buffer.alloc(0);
        yield { line };
      }
      data = data.subarray(newline + 1);
    }
  }
  if (discarding) yield { tooLarge: true };
  else if (buffer.length) yield { line: buffer.toString('utf8').replace(/\r$/, '') };
}
