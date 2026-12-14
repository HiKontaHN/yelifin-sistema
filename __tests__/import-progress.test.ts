import { readImportProgress } from "@/lib/import-progress";

it("lee eventos separados o agrupados por la red, incluso cuando se corta un carácter UTF-8", async () => {
  const headers = { type: "complete", importBatchId: "batch", nextOffset: 2, totalRows: 4 };
  const row = { type: "row", result: { rowNumber: 2, productName: "Piñata", status: "ok" } };
  const bytes = new TextEncoder().encode(JSON.stringify(row) + "\n" + JSON.stringify(headers) + "\n");
  const splitAt = bytes.indexOf(0xc3) + 1;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.slice(0, splitAt));
      controller.enqueue(bytes.slice(splitAt));
      controller.close();
    },
  });

  const received = jest.fn();
  await expect(readImportProgress(stream, received)).resolves.toBe(2);
  expect(received).toHaveBeenCalledWith(row.result);
});

it("conserva el resultado de la fila anterior al detectar una respuesta interrumpida", async () => {
  const row = { type: "row", result: { rowNumber: 2, status: "failed", error: "Cantidad inválida" } };
  const body = new Response(JSON.stringify(row) + "\n").body;
  const received = jest.fn();
  await expect(readImportProgress(body, received)).rejects.toThrow("Se interrumpió la conexión");
  expect(received).toHaveBeenCalledWith(row.result);
});
