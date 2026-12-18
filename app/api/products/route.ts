import { monitorRoute } from "@/lib/monitoring";
// app/api/products/route.ts
import { NextRequest } from "next/server";
import { neon } from "@neondatabase/serverless";
import { verifyAuthAndSubscription, createErrorResponse, isAuthSuccess, requireFeature, requireModule, verifyResourceLimit } from "@/lib/auth";
import { nextProductSkus, isProductSkuAvailable, skuPrefixFromName } from "@/lib/sku";
import { isProductCategoryReferenceError, productCategoryId } from "@/lib/product-categories";

const sql = neon(process.env.DATABASE_URL!);

export const GET = monitorRoute("GET /api/products", handleGET);
export const POST = monitorRoute("POST /api/products", handlePOST);

async function handleGET(request: NextRequest) {
  const auth = await verifyAuthAndSubscription(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "inventory.view");
  if (feature) return feature;
  const deny = await requireModule(auth.data, 'PRODUCTS', 'canView');
  if (deny) return deny;

  try {
    const { orgId } = auth.data;
    const includeStock = request.nextUrl.searchParams.get("include_stock") !== "false";

    const products = await sql`
      WITH product_stock AS (
        SELECT product_id, SUM(qty_available) AS stock
        FROM inventory_batches
        WHERE org_id = ${orgId} AND ${includeStock}::boolean AND qty_available <> 0
        GROUP BY product_id
      ), active_variants AS (
        SELECT pv.product_id, jsonb_agg(
          jsonb_build_object(
            'id',             pv.id,
            'variant_name',   pv.variant_name,
            'sku',            pv.sku,
            'attributes',     pv.attributes,
            'price_override', pv.price_override,
            'image_url',      pv.image_url,
            'is_active',      pv.is_active,
            'created_at',     pv.created_at,
            'updated_at',     pv.updated_at
          ) ORDER BY pv.id
        ) AS variants
        FROM product_variants pv
        WHERE pv.org_id = ${orgId} AND pv.is_active = TRUE
        GROUP BY pv.product_id
      )
      SELECT
        p.id,
        p.org_id,
        p.name,
        p.product_category_id,
        p.description,
        p.is_service,
        p.service_cost,
        p.sku,
        p.barcode,
        p.price,
        p.image_url,
        p.is_active,
        p.created_at,
        p.updated_at,
        COALESCE(ps.stock, 0) AS stock,
        COALESCE(av.variants, '[]'::jsonb) AS variants
      FROM products p
      LEFT JOIN product_stock ps ON ps.product_id = p.id
      LEFT JOIN active_variants av ON av.product_id = p.id
      WHERE p.org_id    = ${orgId}
        AND p.is_active = TRUE
      ORDER BY p.created_at DESC
    `;

    return Response.json({
      data: products,
      total: products.length,
    });
  } catch (error) {
    console.error("GET /api/products:", error);
    return createErrorResponse("Error al obtener productos", 500);
  }
}

async function handlePOST(request: NextRequest) {
  const auth = await verifyAuthAndSubscription(request);
  if (!isAuthSuccess(auth)) return createErrorResponse(auth.error, auth.status);
  const feature = await requireFeature(auth.data.orgId, "products.create");
  if (feature) return feature;
  const deny = await requireModule(auth.data, 'PRODUCTS', 'canEdit');
  if (deny) return deny;

  const limit = await verifyResourceLimit(auth.data.orgId, "products");
  if (!limit.withinLimit) {
    return createErrorResponse(limit.error ?? "Límite alcanzado", limit.status, "needsUpgrade" in limit ? !!limit.needsUpgrade : false);
  }

  try {
    const { userId, orgId } = auth.data;
    const body = await request.json();
    const { name, description, sku, price, image_url, is_service, service_cost } = body;
    const category = productCategoryId.nullish().safeParse(body.product_category_id);
    if (!category.success) return createErrorResponse("Categoría de producto inválida", 400);

    if (!name || typeof name !== "string" || name.trim().length < 1) {
      return createErrorResponse("El nombre del producto es requerido", 400);
    }

    if (price === undefined || isNaN(Number(price)) || Number(price) < 0) {
      return createErrorResponse(
        "El precio debe ser un número mayor o igual a 0",
        400
      );
    }

    if (service_cost !== undefined && (isNaN(Number(service_cost)) || Number(service_cost) < 0)) {
      return createErrorResponse(
        "El costo del servicio debe ser un número mayor o igual a 0",
        400
      );
    }

    // SKU: el enviado (verificado) o el siguiente disponible.
    // Productos: iniciales del nombre (PHK-001, PHK-002...). Servicios: prefijo
    // fijo "SERV" (SERV-001, SERV-002...) — el nombre de un servicio no forma
    // un acrónimo útil y da igual, ningún flujo de inventario lo usa.
    let finalSku = sku?.trim() || null;
    if (finalSku) {
      if (!(await isProductSkuAvailable(sql, orgId, finalSku))) {
        return createErrorResponse("Ya existe un producto con este SKU", 409);
      }
    } else {
      const prefix = is_service ? "SERV" : skuPrefixFromName(name);
      [finalSku] = await nextProductSkus(sql, orgId, prefix, 1);
    }

    const [product] = await sql`
      INSERT INTO products (org_id, created_by, name, description, sku, barcode, price, image_url, is_service, service_cost, product_category_id)
      VALUES (
        ${orgId},
        ${userId},
        ${name.trim()},
        ${description  ?? null},
        ${finalSku},
        ${null},
        ${Number(price)},
        ${image_url    ?? null},
        ${is_service   ?? false},
        ${service_cost !== undefined ? Number(service_cost) : 0},
        ${category.data ?? null}
      )
      RETURNING *
    `;

    // Punto inicial del historial de costo — solo para servicios, que no
    // tienen lotes de inventario de donde sacar una gráfica de evolución.
    if (product.is_service) {
      await sql`
        INSERT INTO service_cost_history (org_id, product_id, cost, changed_by)
        VALUES (${orgId}, ${product.id}, ${Number(product.service_cost)}, ${userId})
      `;
    }

    // Devolver con variants vacío para consistencia de shape
    return Response.json(
      { data: { ...product, variants: [] } },
      { status: 201 }
    );
  } catch (error) {
    if (isProductCategoryReferenceError(error)) {
      return createErrorResponse("La categoría no existe en este negocio", 400);
    }
    console.error("POST /api/products:", error);
    return createErrorResponse("Error al crear producto", 500);
  }
}
