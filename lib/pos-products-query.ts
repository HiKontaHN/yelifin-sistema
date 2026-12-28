import { POS_PRODUCTS_PAGE_SIZE, type PosProduct, type PosProductsResponse } from "@/lib/pos-products";

const POS_PRODUCTS_SQL = `
WITH page_products AS MATERIALIZED (
  SELECT p.id
  FROM products p
  WHERE p.org_id = $1 AND p.is_active = TRUE
    AND ($3::text IS NULL OR strpos(lower(p.name), lower($3)) > 0 OR strpos(lower(p.sku), lower($3)) > 0)
    AND (p.is_service OR p.id IN (
      SELECT b.product_id FROM inventory_batches b
      WHERE b.org_id = $1 AND b.warehouse_id = $2 AND b.qty_available > 0
    ))
  ORDER BY p.created_at DESC, p.id DESC
  LIMIT $4 OFFSET $5
), sale_products AS MATERIALIZED (
  SELECT DISTINCT si.product_id AS id
  FROM sale_items si
  WHERE si.org_id = $1 AND si.sale_id = $6
), requested AS MATERIALIZED (
  SELECT id FROM page_products UNION SELECT id FROM sale_products
), batch_totals AS MATERIALIZED (
  SELECT b.product_id, b.variant_id, SUM(b.qty_available) AS stock,
    CASE WHEN $7::boolean THEN SUM(b.qty_available * b.unit_cost) END AS value
  FROM inventory_batches b JOIN requested r ON r.id = b.product_id
  WHERE b.org_id = $1 AND b.warehouse_id = $2 AND b.qty_available > 0
  GROUP BY b.product_id, b.variant_id
), product_stock AS (
  SELECT product_id, SUM(stock)::float8 AS stock
  FROM batch_totals GROUP BY product_id
), variants AS (
  SELECT v.product_id, jsonb_agg(jsonb_build_object(
    'id', v.id, 'variant_name', v.variant_name, 'sku', v.sku, 'attributes', v.attributes,
    'price_override', v.price_override, 'image_url', v.image_url, 'stock', COALESCE(b.stock, 0),
    'avg_unit_cost', CASE WHEN $7 THEN COALESCE(ROUND(b.value / NULLIF(b.stock, 0), 4), 0) END
  ) ORDER BY v.id) AS variants
  FROM product_variants v JOIN requested r ON r.id = v.product_id
  LEFT JOIN batch_totals b ON b.product_id = v.product_id AND b.variant_id = v.id
  WHERE v.org_id = $1 AND v.is_active = TRUE
  GROUP BY v.product_id
)
SELECT p.id, p.name, p.sku, p.price::float8, p.image_url, p.is_service, p.service_cost::float8,
  COALESCE(s.stock, 0) AS stock, COALESCE(b.stock, 0)::float8 AS base_stock,
  CASE WHEN $7 THEN COALESCE(ROUND(b.value / NULLIF(b.stock, 0), 4), 0)::float8 END AS base_avg_unit_cost,
  COALESCE(v.variants, '[]'::jsonb) AS variants,
  page.id IS NOT NULL AS in_page, sale.id IS NOT NULL AS in_sale
FROM requested r
JOIN products p ON p.id = r.id AND p.org_id = $1 AND p.is_active = TRUE
LEFT JOIN page_products page ON page.id = p.id
LEFT JOIN sale_products sale ON sale.id = p.id
LEFT JOIN product_stock s ON s.product_id = p.id
LEFT JOIN batch_totals b ON b.product_id = p.id AND b.variant_id IS NULL
LEFT JOIN variants v ON v.product_id = p.id
ORDER BY p.created_at DESC, p.id DESC
`;

type PosQuery = (sql: string, parameters: (string | number | boolean | null)[]) => PromiseLike<Record<string, unknown>[]>;

export async function queryPosProducts(
  query: PosQuery,
  { orgId, warehouseId, search, page, saleId, showCosts }: {
    orgId: number;
    warehouseId: number | null;
    search: string | null;
    page: number;
    saleId: number | null;
    showCosts: boolean;
  },
): Promise<PosProductsResponse> {
  const rows = await query(POS_PRODUCTS_SQL, [
    orgId, warehouseId, search, POS_PRODUCTS_PAGE_SIZE + 1, (page - 1) * POS_PRODUCTS_PAGE_SIZE, saleId, showCosts,
  ]) as (Omit<PosProduct, "id"> & { id: string | number; in_page: boolean; in_sale: boolean })[];

  const data: PosProduct[] = [];
  const saleProducts: PosProduct[] = [];
  for (const { in_page, in_sale, id, ...row } of rows) {
    const product = { ...row, id: Number(id) };
    if (in_page) data.push(product);
    if (in_sale) saleProducts.push(product);
  }
  return { data: data.slice(0, POS_PRODUCTS_PAGE_SIZE), saleProducts, hasMore: data.length > POS_PRODUCTS_PAGE_SIZE };
}
