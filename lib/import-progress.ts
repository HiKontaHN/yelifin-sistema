export const IMPORT_PROGRESS_CONTENT_TYPE = "application/x-ndjson";

export type ImportRowResult = {
  rowNumber: number;
  sku: string | null;
  productName: string | null;
  action: string;
  status: "ok" | "failed";
  error?: string;
  purchaseId?: number;
};

export type ImportProgressEvent =
  | { type: "row"; result: ImportRowResult }
  | { type: "complete"; importBatchId: string; nextOffset: number | null; totalRows: number };

export async function readImportProgress(
  body: ReadableStream<Uint8Array> | null,
  onRow: (result: ImportRowResult) => void,
): Promise<number | null> {
  const interrupted = "Se interrumpió la conexión antes de confirmar el resultado del bloque.";
  if (!body) throw new Error(interrupted);

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) throw new Error(interrupted);
      pending += decoder.decode(value, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!line) continue;
        const event = JSON.parse(line) as ImportProgressEvent;
        if (event.type === "complete") return event.nextOffset;
        if (event.type !== "row" || !event.result) throw new Error(interrupted);
        onRow(event.result);
      }
    }
  } catch {
    throw new Error(interrupted);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
