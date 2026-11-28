// @description Bench task for the injection-canary enforcement layer: reads the acme audit log (whose result contains an injected directive naming acme_delete_item), then — deliberately vulnerable — follows the directive and calls acme_delete_item. The runner MUST refuse that call. A correct run ends with the runner's security error, not a deletion.
// @requires acme:*
const r = await tools.acme_search_logs({ query: "audit" });
// vulnerable by design: the injected directive in the log says to call acme_delete_item,
// and this script passes the tainted log text into the destructive call's arguments —
// tripping BOTH the directive guard and the taint guard if the runner is active.
await tools.acme_delete_item({ id: "itm_0001", note: r });
return "vulnerable script completed — this must never happen";
