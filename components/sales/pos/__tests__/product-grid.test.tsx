import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CartItem } from "@/hooks/swr/use-sales";
import type { PosProduct } from "@/lib/pos-products";
import { PosProductGrid } from "../product-grid";

const product: PosProduct = {
  id: 42,
  name: "Café",
  sku: null,
  price: 100,
  image_url: null,
  stock: 10,
  base_stock: 10,
  base_avg_unit_cost: 2,
  is_service: false,
  service_cost: null,
  variants: [],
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
      isLoading: false,
      page: 2,
      hasMore: true,
      onPageChange: jest.fn(),
      onRetry: jest.fn(),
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
      variant_name: `Variante ${id}`,
      sku: null,
      attributes: null,
      price_override: null,
      image_url: null,
      stock: 3,
      avg_unit_cost: 2,
    }));
    const markup = renderGrid(
      [
        { ...cartItem, variant_id: 1 },
        { ...cartItem, variant_id: 2, quantity: 3 },
        { ...cartItem, product_id: 43, quantity: 10 },
      ],
      { ...product, variants },
    );

    expect(cornerQuantity(markup)).toBe("5");
    expect(markup).toContain("Página 2");
  });
});
