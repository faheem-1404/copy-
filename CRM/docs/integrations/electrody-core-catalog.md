# ELECTRODY Core catalog lookup

CRM calls the read-only `POST /api/crm-catalog` endpoint. Core derives products from its deployed catalog and applies its bundled and Firestore `catalogControls/overrides` and `catalogControls/blocklist` state. CRM must send only approved, enabled website product IDs from `crm_website_product_mappings`.

## Authentication and limits

- Server-to-server `Authorization: Bearer <shared secret>`; configure the same random value as Core `CRM_CATALOG_API_SECRET` and CRM `ELECTRODY_CATALOG_API_SECRET`.
- Never expose either variable to a browser. The secret is separate from the voice/ElevenLabs tool credential.
- Request body accepts `websiteProductIds` and/or `skus`, with 1–50 total strings, each at most 120 characters.
- Core applies a best-effort limit of 60 requests per client IP per minute per warm serverless instance and returns `429 rate_limited` with `Retry-After: 60`. This in-memory limit does not coordinate across serverless instances.
- Core returns `Cache-Control: no-store`. CRM applies a 3.5 second timeout and at most one retry for Core `503` responses. Non-success responses fail closed.
- Send `X-Correlation-ID`; Core echoes it. Core returns `400 invalid_request`, `401 unauthorized`, `405 method_not_allowed`, `429 rate_limited`, `503 integration_not_configured`, or `503 catalog_unavailable`.

## Request

```json
{"websiteProductIds":["core-product-id"]}
```

## Success response

```json
{
  "ok": true,
  "correlationId": "request-correlation-id",
  "matches": [{
    "websiteProductId": "core-product-id",
    "sku": "SKU-1",
    "name": "Current Core product name",
    "enabled": true,
    "price": 125,
    "stockStatus": "in_stock",
    "stockQuantity": 3,
    "retrievedAt": "2026-12-09T00:00:00.000Z",
    "source": "electrody_core_catalog"
  }]
}
```

An absent product is not found; a disabled product is returned with `enabled: false` so CRM can explain and omit it from a quote. If Firestore controls cannot be read, Core returns an error instead of relying on stale control data. CRM treats missing `price` as unavailable and missing stock as unknown.

## Operational notes

This endpoint is read-only and does not create orders, change Firestore, or send messages. Configure secret rotation through both deployment environments. A distributed rate limit is not currently implemented; Core bounds each request to 50 lookups and the endpoint is protected by a dedicated server secret.
