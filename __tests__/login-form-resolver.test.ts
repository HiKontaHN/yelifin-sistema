import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";

it("returns the short-password validation error as a form field error", async () => {
  const message = "La contraseña debe tener al menos 6 caracteres";
  const schema = z.object({ password: z.string().min(6, message) });
  const resolve = zodResolver(schema);
  const options = { fields: {}, shouldUseNativeValidation: false };

  await expect(resolve({ password: "12345" }, undefined, options)).resolves.toMatchObject({
    errors: { password: { message, type: "too_small" } },
    values: {},
  });
  await expect(resolve({ password: "123456" }, undefined, options)).resolves.toEqual({
    errors: {},
    values: { password: "123456" },
  });
});
