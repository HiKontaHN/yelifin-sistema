import type { Product, ProductVariant } from "@/types";

export const POS_PRODUCTS_PAGE_SIZE = 36;

export type PosVariant = Pick<ProductVariant, "id" | "variant_name" | "sku" | "attributes" | "price_override" | "image_url"> & {
  stock: number;
  avg_unit_cost: number | null;
};

export type PosProduct = Pick<Product, "id" | "name" | "sku" | "price" | "image_url" | "is_service" | "stock"> & {
  service_cost: number | null;
  base_stock: number;
  base_avg_unit_cost: number | null;
  variants: PosVariant[];
};

export type PosProductsResponse = {
  data: PosProduct[];
  saleProducts: PosProduct[];
  hasMore: boolean;
};

export function posVariantStock(product: PosProduct, variantId: number | null | undefined) {
  return variantId == null ? product.base_stock : product.variants.find((variant) => variant.id === variantId)?.stock ?? 0;
}
