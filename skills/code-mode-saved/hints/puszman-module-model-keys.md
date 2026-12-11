# Puszman module model keys

In `build-full-seed.py`, family models use `uuid5("model:" + family)`, but module models use `uuid5(f"module:{family}:{code}")`. Price-row `moduleModelKeys` must use the module form and be checked against `seed-plan.json` model `data.modelId` values.
