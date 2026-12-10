/* =========================================================================
   ARC / FIELDNOTES — data source
   The single place that knows where health/catalog/event JSON comes from.

   window.ARC_CONFIG (set synchronously by ./site-config.js in <head>) selects:
     - "api"    -> the local Python server, /api/<resource>
     - "static" -> pre-exported JSON beside this module, data/<resource>.json

   Every URL is resolved against this module (import.meta.url), never the
   document root, so the static edition keeps working under a nested project
   path such as /ARC_vis1/ with no root-relative data URLs.

   Resources: "health", "catalog", "event/<dataset>/<id>".
   ========================================================================= */

const config = (typeof window !== 'undefined' && window.ARC_CONFIG) || {};
const mode = config.mode === 'static' ? 'static' : 'api';

/** True when running as the exported, serverless browser edition. */
export const isStaticSite = mode === 'static';

/**
 * Resolve a data resource to a fetchable URL.
 * @param {string} resource - 'health' | 'catalog' | 'event/<dataset>/<id>'
 * @returns {string} absolute URL derived from this module's location
 */
export function apiUrl(resource) {
  const clean = String(resource == null ? '' : resource).replace(/^\/+|\/+$/g, '');
  if (isStaticSite) {
    // Exported data lives in data/ next to this module: data/<resource>.json
    return new URL(`data/${clean}.json`, import.meta.url).href;
  }
  // Local Python server: /api/<resource> on this module's origin.
  return new URL(`/api/${clean}`, import.meta.url).href;
}
