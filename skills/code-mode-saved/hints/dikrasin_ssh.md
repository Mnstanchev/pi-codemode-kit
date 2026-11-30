# dikrasin-ssh — running TS scripts inside the medusa prod container

Working invocation (2026-11-30, verified by the invoice-0200006483 regen):
- tsx is NOT installed at /server; deps live at /server/.medusa/server/node_modules
- Two patterns that work:
  1. symlink+tsx: `sudo docker exec dikrasin-medusa sh -c 'ln -sfn /server/.medusa/server/node_modules /server/node_modules && cp /tmp/regen.ts /server/src/scripts/x-run.ts && cd /server && npx --yes tsx src/scripts/x-run.ts'`
  2. esbuild bundle: `NODE_PATH=/server/.medusa/server/node_modules ./node_modules/.bin/esbuild --bundle --platform=node --external:pdf-lib --external:@pdf-lib/fontkit src/scripts/x.ts`
- Copy scripts in via `sudo cp /tmp/x.ts /app/docker/medusa/src/scripts/` (host mount) then they appear at /server/src/scripts/
- Do NOT burn turns on jiti CJS/ESM interop experiments — the two patterns above are the answer (11 turns were wasted on this once).
- Invoice PDF verification: pull with `SELECT encode(pdf_data,'base64')...` → base64 -d → pdftotext → grep the money figures.
