import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PosProduct } from "@/lib/pos-products";
import { VariantPickerSheet } from "../variant-picker-sheet";

jest.mock("@/components/shared/responsive-modal", () => ({
  ResponsiveModal: ({ children }: { children: ReactNode }) => children,
}));
jest.mock("@/hooks/swr/use-currency", () => ({
  useCurrency: () => ({ format: (amount: number) => `L ${amount}` }),
}));

const product: PosProduct = {
  id: 1, name: "Café", sku: "CAF", image_url: null, price: 100,
  is_service: false, service_cost: null, stock: 2, base_stock: 0, base_avg_unit_cost: 0,
  variants: [
    { id: 11, variant_name: "Molido", sku: null, image_url: null, attributes: null, price_override: 135, stock: 2, avg_unit_cost: 22 },
    { id: 12, variant_name: "Grano", sku: null, image_url: null, attributes: null, price_override: null, stock: 0, avg_unit_cost: 0 },
  ],
};

function renderPicker(item: PosProduct) {
  return renderToStaticMarkup(createElement(VariantPickerSheet, {
    open: true, onOpenChange: jest.fn(), onSelect: jest.fn(), product: item,
  }));
}

it("muestra la existencia y precio de cada variante y deshabilita solo la agotada", () => {
  const html = renderPicker(product);
  const buttons = html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];

  expect(buttons.find((button) => button.includes("Molido"))).toContain("2 uds");
  expect(buttons.find((button) => button.includes("Molido"))).toContain("L 135");
  expect(buttons.find((button) => button.includes("Grano"))).toContain('disabled=""');
  expect(html).not.toContain("Café (base)");
  expect(renderPicker({ ...product, base_stock: 1 })).toContain("Café (base)");
});
