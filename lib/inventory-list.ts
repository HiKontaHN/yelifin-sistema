// Use the same query in Next.js and Nest to keep filters and stock totals in sync.
const INVENTORY_LIST_SQL = `
WITH active_products AS MATERIALIZED (
  SELECT id, org_id, name, product_category_id, sku, is_service, image_url, price
  FROM products WHERE org_id = $1 AND is_active = TRUE
), scoped_batches AS NOT MATERIALIZED (
  SELECT product_id, variant_id, qty_available, unit_cost
  FROM inventory_batches
  WHERE org_id = $1 AND ($2::bigint IS NULL OR warehouse_id = $2)
    AND qty_available <> 0
), product_totals AS (
  SELECT ib.product_id, SUM(ib.qty_available)::numeric AS stock,
    SUM(ib.qty_available * ib.unit_cost) AS value,
    SUM(ib.qty_available) FILTER (WHERE ib.variant_id IS NULL)::numeric AS base_stock,
    SUM(ib.qty_available * ib.unit_cost) FILTER (WHERE ib.variant_id IS NULL) AS base_value,
    BOOL_OR(ib.qty_available > 0) AS has_stock
  FROM scoped_batches ib JOIN active_products p ON p.id = ib.product_id
  GROUP BY ib.product_id
), products_with_stock AS MATERIALIZED (
  SELECT p.*, COALESCE(t.stock, 0) AS stock, COALESCE(t.value, 0) AS value,
    COALESCE(t.base_stock, 0) AS base_stock, COALESCE(t.base_value, 0) AS base_value,
    COALESCE(t.has_stock, FALSE) AS has_stock
  FROM active_products p LEFT JOIN product_totals t ON t.product_id = p.id
), stats AS (
  SELECT COUNT(*)::int AS total_products,
    COUNT(*) FILTER (WHERE NOT is_service)::int AS total_physical,
    COALESCE(SUM(stock) FILTER (WHERE NOT is_service), 0) AS total_stock,
    COALESCE(SUM(value) FILTER (WHERE NOT is_service), 0) AS total_value,
    COUNT(*) FILTER (WHERE NOT is_service AND has_stock AND stock < 10)::int AS low_stock,
    COUNT(*) FILTER (WHERE NOT is_service AND stock = 0)::int AS out_of_stock
  FROM products_with_stock
), matching AS MATERIALIZED (
  SELECT p.* FROM products_with_stock p
  WHERE ($3::text IS NULL OR p.name ILIKE $3 OR p.sku ILIKE $3)
    AND CASE $4::text
      WHEN 'in_stock' THEN p.is_service OR p.stock >= 1
      WHEN 'services' THEN p.is_service
      WHEN 'ok' THEN p.is_service OR p.stock >= 10
      WHEN 'low' THEN NOT p.is_service AND p.stock > 0 AND p.stock < 10
      WHEN 'out' THEN NOT p.is_service AND p.stock = 0
      ELSE TRUE
    END
), page_products AS MATERIALIZED (
  SELECT * FROM matching ORDER BY name, id LIMIT $5 OFFSET $6
), variant_totals AS (
  SELECT ib.product_id, ib.variant_id, SUM(ib.qty_available)::numeric AS stock,
    SUM(ib.qty_available * ib.unit_cost) AS value
  FROM scoped_batches ib JOIN page_products p ON p.id = ib.product_id
  WHERE ib.variant_id IS NOT NULL
  GROUP BY ib.product_id, ib.variant_id
), variants AS (
  SELECT pv.product_id, jsonb_agg(jsonb_build_object(
    'variant_id', pv.id, 'variant_name', pv.variant_name, 'sku', pv.sku,
    'attributes', pv.attributes, 'price_override', pv.price_override, 'image_url', pv.image_url,
    'stock', COALESCE(vt.stock, 0),
    'avg_unit_cost', CASE WHEN vt.stock > 0 THEN ROUND(vt.value / vt.stock, 4) ELSE 0 END,
    'total_value', ROUND(COALESCE(vt.value, 0), 2)
  ) ORDER BY pv.id) AS variants_stock
  FROM page_products p JOIN product_variants pv
    ON pv.product_id = p.id AND pv.org_id = p.org_id AND pv.is_active = TRUE
  LEFT JOIN variant_totals vt ON vt.product_id = p.id AND vt.variant_id = pv.id
  GROUP BY pv.product_id
), page_rows AS (
  SELECT p.id AS product_id, p.name AS product_name, pc.name AS category_name, p.sku, p.is_service,
    p.image_url, p.price, p.stock, p.base_stock,
    CASE WHEN p.base_stock > 0 THEN ROUND(p.base_value / p.base_stock, 4) ELSE 0 END AS base_avg_unit_cost,
    ROUND(p.base_value, 2) AS base_total_value,
    CASE WHEN p.stock > 0 THEN ROUND(p.value / p.stock, 4) ELSE 0 END AS avg_unit_cost,
    ROUND(p.value, 2) AS total_value, COALESCE(v.variants_stock, '[]'::jsonb) AS variants_stock
  FROM page_products p
  LEFT JOIN product_categories pc ON pc.id = p.product_category_id AND pc.org_id = p.org_id
  LEFT JOIN variants v ON v.product_id = p.id
)
SELECT row_to_json(stats) AS stats, matches.total, page_rows.*
FROM stats
CROSS JOIN (SELECT COUNT(*)::int AS total FROM matching) matches
LEFT JOIN page_rows ON TRUE
ORDER BY page_rows.product_name, page_rows.product_id
`;

type InventoryQueryRow = {
  total: number;
  stats: {
    total_products: number;
    total_physical: number;
    total_stock: number;
    total_value: number;
    low_stock: number;
    out_of_stock: number;
  };
  product_id: number | string | null;
} & Record<string, unknown>;

type InventoryQuery = (
  sql: string,
  parameters: (string | number | null)[],
) => PromiseLike<Record<string, unknown>[]>;

export async function queryInventoryList(
  query: InventoryQuery,
  {
    orgId, warehouseId, search, stockFilter, page, limit,
  }: {
    orgId: number;
    warehouseId: number | null;
    search: string | null;
    stockFilter: string | null;
    page: number;
    limit: number;
  },
) {
  const rows = await query(INVENTORY_LIST_SQL, [
    orgId, warehouseId, search ? `%${search}%` : null, stockFilter, limit, (page - 1) * limit,
  ]) as InventoryQueryRow[];
  // The query always returns the summary, even when this page has no products.
  const { total, stats } = rows[0];
  const data = rows
    .filter((row) => row.product_id !== null)
    .map(({ total: _total, stats: _stats, ...item }) => item);

  return {
    data,
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    limit,
    stats,
  };
}
