import { z } from "zod";
import { resolveConnectionCredential } from "@/server/lib/connection-secrets";

type IntegrationRecord = {
  providerKey: string;
  credentialReference: string | null;
  credentials?: string | null;
};

async function credentials(connection: IntegrationRecord) {
  const [baseUrl, consumerKey, consumerSecret] = await Promise.all([
    resolveConnectionCredential(connection, "BASE_URL"),
    resolveConnectionCredential(connection, "CONSUMER_KEY"),
    resolveConnectionCredential(connection, "CONSUMER_SECRET"),
  ]);
  return { baseUrl, consumerKey, consumerSecret };
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  hellip: "\u2026",
  mdash: "\u2014",
  ndash: "\u2013",
  rsquo: "\u2019",
  lsquo: "\u2018",
  rdquo: "\u201d",
  ldquo: "\u201c",
};

/**
 * WooCommerce returns names, categories and descriptions as rendered HTML.
 * Stored verbatim they show up as literal <p> tags and &#8217; in the product
 * form and anywhere the assistant quotes them, so they are reduced to plain
 * text here, at the boundary, rather than in each place that displays them.
 */
export function plainText(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&#(\d+);/g, (_match, code: string) =>
      String.fromCodePoint(Number(code)),
    )
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 16)),
    )
    .replace(
      /&([a-z]+);/gi,
      (match, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? match,
    )
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * WooCommerce returns prices as decimal strings in major units. They are
 * converted to integer minor units here, at the boundary, so no float ever
 * reaches the database.
 */
export function toMinorUnits(value: string | null | undefined) {
  if (!value) return 0;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return 0;
  return Math.round(amount * 100);
}

const wooProductSchema = z.object({
  id: z.number(),
  name: z.string(),
  sku: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  short_description: z.string().nullable().optional(),
  price: z.string().nullable().optional(),
  regular_price: z.string().nullable().optional(),
  stock_quantity: z.number().nullable().optional(),
  manage_stock: z.boolean().optional(),
  type: z.string().optional(),
  status: z.string().optional(),
  permalink: z.string().nullable().optional(),
  categories: z
    .array(z.object({ name: z.string() }))
    .optional()
    .default([]),
});

const wooVariationSchema = z.object({
  id: z.number().int().positive(),
  sku: z.string().nullable().optional(),
  status: z.string(),
  price: z.string(),
  stock_status: z.string(),
  stock_quantity: z.number().nullable(),
  manage_stock: z.union([z.boolean(), z.literal("parent")]),
  attributes: z.array(z.object({ name: z.string(), option: z.string() })),
});

export async function fetchProductVariations(
  connection: IntegrationRecord,
  productId: number,
  fetcher: typeof fetch = fetch,
) {
  const variations: z.infer<typeof wooVariationSchema>[] = [];
  for (let page = 1; ; page += 1) {
    const response = await request(
      connection,
      `/wp-json/wc/v3/products/${productId}/variations`,
      new URLSearchParams({
        page: String(page),
        per_page: "100",
        orderby: "id",
        order: "asc",
      }),
      fetcher,
    );
    const rows = z.array(wooVariationSchema).parse(await response.json());
    variations.push(...rows);
    const totalPages = Number(response.headers.get("x-wp-totalpages"));
    if (rows.length < 100 || (totalPages > 0 && page >= totalPages))
      return variations;
  }
}

function storeUrl(baseUrl: string, path: string, params: URLSearchParams) {
  const url = new URL(path, baseUrl);
  // The credentials travel in a header, but a plaintext store would still
  // expose the catalogue and anything written later.
  if (url.protocol !== "https:") {
    throw new Error("WooCommerce base URL must use HTTPS.");
  }
  url.search = params.toString();
  return url;
}

async function request(
  connection: IntegrationRecord,
  path: string,
  params: URLSearchParams,
  fetcher: typeof fetch,
) {
  const { baseUrl, consumerKey, consumerSecret } =
    await credentials(connection);
  const url = storeUrl(baseUrl, path, params);
  const response = await fetcher(url.href, {
    headers: {
      Authorization: `Basic ${btoa(`${consumerKey}:${consumerSecret}`)}`,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `WooCommerce responded ${response.status}: ${body.slice(0, 200)}`,
    );
  }
  return response;
}

/**
 * A cheap call reporting how many products the store holds, for the connection
 * health line. WooCommerce returns the count in a header, so this asks for a
 * single row rather than the whole catalogue.
 */
export async function fetchStoreHealth(
  connection: IntegrationRecord,
  fetcher: typeof fetch = fetch,
) {
  const response = await request(
    connection,
    "/wp-json/wc/v3/products",
    new URLSearchParams({ per_page: "1" }),
    fetcher,
  );
  const total = Number(response.headers.get("x-wp-total") ?? "0");
  return { productCount: Number.isFinite(total) ? total : 0 };
}

/**
 * One page of products. The caller pages until a short page comes back, so a
 * large catalogue is walked rather than loaded at once.
 */
export async function fetchProductPage(
  connection: IntegrationRecord,
  page: number,
  perPage: number,
  modifiedAfter: string | null,
  fetcher: typeof fetch = fetch,
) {
  const params = new URLSearchParams({
    per_page: String(perPage),
    page: String(page),
    // Stable ordering, because a paged sync resumes across requests. On
    // WooCommerce's default date ordering a product added mid-sync shifts
    // every later page and the resume would skip real rows.
    orderby: "id",
    order: "asc",
    // Ask only for what changed since the last run when there is a marker.
    ...(modifiedAfter
      ? { modified_after: modifiedAfter, dates_are_gmt: "true" }
      : {}),
  });
  const response = await request(
    connection,
    "/wp-json/wc/v3/products",
    params,
    fetcher,
  );
  const body: unknown = await response.json();
  const parsed = z.array(wooProductSchema).safeParse(body);
  if (!parsed.success) {
    throw new Error("WooCommerce returned an unexpected product shape.");
  }
  return parsed.data;
}

/** Bounded, resumable order import using the existing read-only credentials. */
export async function fetchWooOrderPage(
  connection: IntegrationRecord,
  page: number,
  modifiedAfter: string | null,
  fetcher: typeof fetch = fetch,
) {
  const response = await request(
    connection,
    "/wp-json/wc/v3/orders",
    new URLSearchParams({
      per_page: "25",
      page: String(page),
      status: "any",
      orderby: "modified",
      order: "desc",
      dates_are_gmt: "true",
      ...(modifiedAfter
        ? { modified_after: modifiedAfter.replace(/Z$/, "") }
        : {}),
    }),
    fetcher,
  );
  const payload: unknown = await response.json();
  const totalPages = response.headers.get("x-wp-totalpages");
  return {
    payload,
    hasMore:
      totalPages !== null
        ? page < z.coerce.number().int().nonnegative().parse(totalPages)
        : Array.isArray(payload) && payload.length === 25,
  };
}
