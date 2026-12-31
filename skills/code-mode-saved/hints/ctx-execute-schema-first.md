# ctx_execute: schema-first JSON checks

When joining unfamiliar JSON exports, print root keys and one sample first; do not assume parallel files share field names. example-catalog `models-v3.json` uses `no`, while `price-import-plan.json` rows have both `no` and Excel `rowNumber`. Join on `no`; use `rowNumber` only for the physical Excel row. Use `.get()` for optional fields, keep generated Python at column zero, and make one assertion script print only mismatches and final counts.
