import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CartItem } from "@/hooks/swr/use-sales";
import type { Product } from "@/types";
import { PosProductGrid } from "../product-grid";

const product: Product = {
  // The catalog API serializes the PostgreSQL bigint ID as text.
  id: "42" as unknown as number,
  user_id: 1,
  name: "Café",
  description: null,
  sku: null,
  barcode: null,
  price: 100,
  image_url: null,
  is_active: true,
  created_at: "",
  updated_at: "",
  stock: 10,
  is_service: false,
  service_cost: 0,
  variants: [],
  variants_count: 0,
};

const cartItem: CartItem = {
  product_id: 42,
  variant_id: null,
  product_name: product.name,
  variant_name: null,
  image_url: null,
  quantity: 2,
  unit_price: 100,
  discount: 0,
};

function renderGrid(cart: CartItem[], catalogProduct = product) {
  return renderToStaticMarkup(
    createElement(PosProductGrid, {
      products: [catalogProduct],
      cart,
      onAdd: jest.fn(),
      onDecrease: jest.fn(),
      search: "",
    }),
  );
}

function cornerQuantity(markup: string) {
  return markup.match(/<div class="absolute right-1\.5 top-1\.5[^"]*">(\d+)<\/div>/)?.[1];
}

describe("PosProductGrid", () => {
  it("shows the saved base quantity and reflects additions and removal", () => {
    const saved = renderGrid([cartItem]);

    expect(cornerQuantity(saved)).toBe("2");
    expect(saved).toContain('aria-live="polite">2</span>');
    expect(cornerQuantity(renderGrid([{ ...cartItem, quantity: 3 }]))).toBe("3");
    expect(cornerQuantity(renderGrid([]))).toBeUndefined();
  });

  it("sums the selected variants for the product in the corner", () => {
    const variants = [1, 2].map((id) => ({
      id,
      user_id: product.user_id,
      product_id: cartItem.product_id,
      variant_name: `Variante ${id}`,
      sku: null,
      attributes: null,
      price_override: null,
      image_url: null,
      is_active: true,
      created_at: "",
      updated_at: "",
    }));
    const markup = renderGrid(
      [
        { ...cartItem, variant_id: 1 },
        { ...cartItem, variant_id: 2, quantity: 3 },
        { ...cartItem, product_id: 43, quantity: 10 },
      ],
      { ...product, variants, variants_count: variants.length },
    );

    expect(cornerQuantity(markup)).toBe("5");
  });
});
