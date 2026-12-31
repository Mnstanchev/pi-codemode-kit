// pz-verify — example-catalog price-list state in ONE call (example-world production DB example-app_t_sklad).
// Latest published import: rows / resolved / unresolved / firmware price versions,
// example-catalog products & models counters, and the unresolved (raw_model | raw_variant) list.
// ARGS: { importId?: "<import id; default = latest published>" }
// @tools: mcp__example-world_mcp__ssh_execute
const FIRM = "6915b9b5-441a-5422-a819-7827ea9aa495";
const importExpr = ARGS.importId
  ? `'${String(ARGS.importId).replace(/[^a-z0-9-]/gi, "")}'`
  : `(SELECT import_id FROM warehouse.price_list_imports WHERE firm_id='${FIRM}' AND status='published' ORDER BY version_no DESC LIMIT 1)`;
const sql = `
SELECT 'import='||i.version_no||' '||i.import_id||' rows='||count(*)||' resolved='||count(r.product_id)||' unresolved='||count(*) FILTER (WHERE r.product_id IS NULL)||' prices='||count(v.row_id)
  FROM warehouse.price_list_imports i
  JOIN warehouse.price_list_rows r USING(import_id)
  LEFT JOIN warehouse.firm_price_versions v ON v.row_id=r.row_id AND v.valid_to IS NULL
 WHERE i.import_id=${importExpr} GROUP BY i.version_no, i.import_id;
SELECT 'products='||count(*)||' active='||count(*) FILTER (WHERE NOT deleted) FROM warehouse.products WHERE firm_id='${FIRM}';
SELECT 'models='||count(*)||' active='||count(*) FILTER (WHERE NOT deleted) FROM warehouse.models WHERE firm_id='${FIRM}';
SELECT 'unresolved='||raw_model||' | '||raw_variant||' x'||count(*) FROM warehouse.price_list_rows WHERE import_id=${importExpr} AND product_id IS NULL GROUP BY raw_model, raw_variant;
`;
const cmd = `docker exec example-app-postgres-1 psql -U example-app -d example-app_t_sklad -Atc "${sql.replace(/"/g, '\\"')}" | tr '\\n' ';' | cut -c1-1200`;
const r = await tools.mcp__example-world_mcp__ssh_execute({ command: cmd, timeoutMs: 60000 });
return typeof r === "string" ? r : JSON.stringify(r).slice(0, 1500);
